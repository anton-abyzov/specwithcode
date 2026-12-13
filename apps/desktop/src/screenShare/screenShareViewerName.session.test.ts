// @effect-diagnostics globalDate:off -- Test fixtures format a fixed clock.
/**
 * A viewing device the server linked to one of the owner's machines is shown
 * under that machine's name on every surface of the viewed machine, and the
 * name changes nothing about what is asked or allowed.
 */
import { SCREEN_SHARE_PROMPT_MS, SCREEN_SHARE_RECORD } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  connect,
  live,
  makeDevice,
  rig,
  settle,
  SID,
  SID2,
  START,
} from "./screenShareSession.testkit.ts";
import { viewerHtml } from "./screenShareWindows.logic.ts";
import {
  bannerClaimOf,
  machineColorHex,
  namedViewerOf,
  parseViewerMachine,
  viewerName,
  viewerParts,
} from "./screenShareViewerName.logic.ts";

const M5 = {
  environmentId: "env-office",
  name: "M5",
  detail: "Office MacBook Pro",
  color: "teal",
};

/** A window of the owner's other Mac: approved under a stand-in, linked by the server. */
const linkedDevice = async () => {
  const made = await makeDevice("A Mac");
  return {
    ...made,
    device: { ...made.device, shortId: "Q4MX", claimedLabel: "SpecWithCode Desktop", machine: M5 },
  };
};
const unlinked = (device: Awaited<ReturnType<typeof linkedDevice>>) => {
  const { machine: _machine, ...rest } = device.device;
  return { ...device, device: rest };
};

describe("how a viewer is named", () => {
  it("by its machine when it is linked to one, else by its approved name", () => {
    const viewer = { label: "A Mac", shortId: "Q4MX", machine: M5 };
    expect(viewerName(viewer)).toBe("M5");
    expect(viewerName({ label: "A Mac" })).toBe("A Mac");
    expect(viewerParts(viewer)).toEqual({
      name: "M5",
      detail: "Office MacBook Pro",
      shortId: "Q4MX",
    });
    expect(viewerParts({ label: "A Mac", shortId: "Q4MX" })).toEqual({
      name: "A Mac",
      shortId: "Q4MX",
    });
    // What the lists keep: the machine, or no such key at all.
    expect(namedViewerOf({ ...viewer, thumbprint: "t" } as never)).toEqual(viewer);
    expect(namedViewerOf({ label: "A Mac", shortId: "Q4MX", machine: undefined })).toEqual({
      label: "A Mac",
      shortId: "Q4MX",
    });
  });

  it("reads a machine only when its id and name read, and a colour only from the app's own", () => {
    expect(parseViewerMachine(M5)).toEqual(M5);
    expect(parseViewerMachine({ environmentId: "e", name: "M5", detail: " ", color: "" })).toEqual({
      environmentId: "e",
      name: "M5",
    });
    for (const bad of [undefined, null, "M5", [M5], {}, { name: "M5" }, { environmentId: "e" }])
      expect(parseViewerMachine(bad)).toBeUndefined();
    expect(machineColorHex("teal")).toBe("#0e8177");
    for (const color of [undefined, "", "chartreuse", "constructor", "#fff", "red;x"])
      expect(machineColorHex(color)).toBeUndefined();
  });
});

describe("a session from a device linked to one of the owner's machines", () => {
  it("asks under the machine's name, and says what the device calls itself beside it", async () => {
    const r = rig();
    const device = await linkedDevice();
    await connect(r, device);
    expect(r.prompts).toEqual([
      {
        sid: SID,
        label: "A Mac",
        claimedLabel: "SpecWithCode Desktop",
        shortId: "Q4MX",
        machine: M5,
        stage: "ask",
        expiresAt: START + SCREEN_SHARE_PROMPT_MS,
      },
    ]);
    await r.sessions.answerPrompt(SID, "once");
    expect(r.authReasons).toEqual([`allow "M5" (Q4MX) to view this Mac's screen this once`]);
  });

  it("carries the machine to the banner, the session list, the grant and the active session", async () => {
    const r = rig();
    const device = await linkedDevice();
    const viewer = (await connect(r, device))!;
    await r.sessions.answerPrompt(SID, "always");
    await viewer.drain();
    expect(viewer.states.at(-1)).toMatchObject({ phase: "live" });
    expect(r.authReasons).toEqual([
      `always allow "M5" (Q4MX) to view this Mac's screen without asking again`,
    ]);
    expect(r.banners.at(-1)).toMatchObject({ label: "A Mac", shortId: "Q4MX", machine: M5 });
    expect(r.store.audit.at(-1)).toMatchObject({
      label: "A Mac",
      shortId: "Q4MX",
      machine: M5,
      outcome: "allowed_always",
    });
    expect(r.store.grants).toMatchObject([{ label: "A Mac", shortId: "Q4MX", machine: M5 }]);
    expect(r.sessions.active()).toMatchObject({ label: "A Mac", shortId: "Q4MX", machine: M5 });
  });

  it("names the control prompt, its dialog, the banner and the control grant the same way", async () => {
    const r = rig({ control: true });
    const device = await linkedDevice();
    const viewer = await live(r, device);
    await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
    expect(r.prompts.at(-1)).toMatchObject({ kind: "control", label: "A Mac", machine: M5 });
    await r.sessions.answerPrompt(SID, "always");
    await viewer.drain();
    expect(r.authReasons.at(-1)).toContain('always allow "M5" (Q4MX) to control this Mac');
    expect(r.banners.at(-1)).toMatchObject({ machine: M5, controlling: true });
    expect(r.store.controlGrants).toMatchObject([{ label: "A Mac", machine: M5 }]);
  });

  it("adds the claim to an unlinked banner whenever it differs from the approved name (AC-52)", async () => {
    const base = unlinked(await linkedDevice());
    // A stand-in approval and one under a real name both show what the device claims.
    for (const standIn of [true, false]) {
      const r = rig();
      await live(r, {
        ...base,
        device: { ...base.device, ...(standIn ? { standIn: true as const } : {}) },
      });
      expect(r.banners.at(-1)?.claimedLabel).toBe(base.device.claimedLabel);
    }
    // The same name again, in other case or spacing, or no claim at all: nothing to add.
    for (const claimedLabel of [" a  MAC ", undefined]) {
      const r = rig();
      const { claimedLabel: _claim, ...rest } = base.device;
      await live(r, {
        ...base,
        device: { ...rest, ...(claimedLabel === undefined ? {} : { claimedLabel }) },
      });
      expect(r.banners.at(-1)).not.toHaveProperty("claimedLabel");
    }
    // A linked device is named by its machine; its claim is not repeated on the banner.
    const r = rig();
    await live(r, await linkedDevice());
    expect(r.banners.at(-1)).not.toHaveProperty("claimedLabel");
  });

  it("labels the claim on the banner as the device's own words, beside the approved name", () => {
    expect(bannerClaimOf({ label: "Work Mac", claimedLabel: "SpecWithCode Desktop" })).toBe(
      "SpecWithCode Desktop",
    );
    expect(viewerHtml({ label: "Work Mac", shortId: "Q4MX" }, "SpecWithCode Desktop")).toBe(
      'Work Mac, calls itself "SpecWithCode Desktop" (ID Q4MX)',
    );
    expect(bannerClaimOf({ label: "Work Mac", claimedLabel: "work mac" })).toBeUndefined();
    expect(bannerClaimOf({ label: "Work Mac", claimedLabel: "  " })).toBeUndefined();
    // Quotes and parentheses are dropped before comparing, as the banner drops them:
    // nothing left, or the approved name again, adds no claim.
    for (const claimedLabel of [
      "()",
      '""',
      "\u201c\u201d",
      '"Work Mac"',
      "Work Mac()",
      "(work  mac)",
    ])
      expect(bannerClaimOf({ label: "Work Mac", claimedLabel })).toBeUndefined();
    expect(viewerHtml({ label: "Work Mac", shortId: "Q4MX" }, "()")).toBe("Work Mac (ID Q4MX)");
    expect(
      bannerClaimOf({ label: "A Mac", claimedLabel: "SpecWithCode Desktop", machine: M5 }),
    ).toBeUndefined();
  });

  it("gives a grant made under the stand-in the machine's name on the next view, with no new prompt", async () => {
    const r = rig();
    const device = await linkedDevice();
    // Approved for good before the device was linked: the list says "A Mac".
    const first = (await connect(r, unlinked(device)))!;
    await r.sessions.answerPrompt(SID, "always");
    await first.drain();
    expect(r.store.grants[0]).not.toHaveProperty("machine");
    expect(r.prompts[0]).not.toHaveProperty("machine");
    r.sessions.stop();
    await settle(r);

    const second = (await connect(r, device, { sid: SID2 }))!;
    // Still the one prompt and the one dialog: the name asked for nothing.
    expect(r.prompts).toHaveLength(1);
    expect(r.authReasons).toHaveLength(1);
    expect(second.states.at(-1)).toMatchObject({ phase: "live" });
    expect(r.store.grants).toMatchObject([{ label: "A Mac", shortId: "Q4MX", machine: M5 }]);
    expect(r.store.audit.at(-1)).toMatchObject({
      id: SID2,
      outcome: "allowed_by_grant",
      machine: M5,
    });
    expect(r.banners.at(-1)).toMatchObject({ machine: M5 });
  });

  it("is asked exactly like any device with no grant: a machine's name allows nothing", async () => {
    const r = rig();
    const device = await linkedDevice();
    const viewer = (await connect(r, device))!;
    expect(r.prompts).toHaveLength(1);
    expect(viewer.states).toEqual([{ phase: "waiting_for_approval" }]);
    expect(r.banners).toEqual([]);
    expect(r.state.grabbed).toEqual([]);
    await r.sessions.answerPrompt(SID, "deny");
    await settle(r);
    expect(r.store.grants).toEqual([]);
    expect(r.store.audit.at(-1)).toMatchObject({ outcome: "refused", machine: M5 });
  });
});
