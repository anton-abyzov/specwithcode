import { SCREEN_SHARE_RECORD } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { frame, live, makeDevice, rig, SID, type Rig } from "./screenShareSession.testkit.ts";
import {
  isUnknownActionName,
  parseAction,
  parseHelperApps,
  sameDisplays,
} from "./screenShareActions.logic.ts";

/** A live view whose person at the machine then allowed control for good. */
async function controlling(r: Rig) {
  const viewer = await live(r, await makeDevice());
  await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
  await r.sessions.answerPrompt(SID, "always");
  await viewer.drain();
  return viewer;
}

describe("named actions and open apps (1519 AC-36, AC-49, AC-50)", () => {
  it("reads only listed actions, and activate only with an app", () => {
    expect(parseAction({ name: "show_dock" })).toEqual({ name: "show_dock" });
    expect(parseAction({ name: "activate", bundleId: "com.apple.Notes" })).toEqual({
      name: "activate",
      bundleId: "com.apple.Notes",
    });
    expect(parseAction({ name: "activate" })).toBeNull();
    expect(parseAction({ name: "activate", bundleId: "a b; rm" })).toBeNull();
    expect(parseAction({ name: "show_dock", bundleId: "com.apple.Notes" })).toBeNull();
    expect(parseAction({ name: "run", command: "ls" })).toBeNull();
    // A known name with anything more is not one a viewer sends.
    expect(parseAction({ name: "show_dock", extra: true })).toBeNull();
    // An unknown name is ignored only when its bundle id is a bundle id.
    expect(isUnknownActionName({ name: "show_widgets", bundleId: "com.apple.Notes" })).toBe(true);
    expect(isUnknownActionName({ name: "show_widgets", bundleId: "a b; rm" })).toBe(false);
  });

  it("keeps a helper's app list to apps, names and icons of bounded size", () => {
    const apps = parseHelperApps([
      { bundleId: "com.apple.Notes", name: "Notes", active: true, hidden: false, icon: "iVBOR" },
      { bundleId: "bad id", name: "x" },
      { bundleId: "com.google.Chrome", name: "Chrome".repeat(40), icon: "<script>" },
      { bundleId: "com.apple.Notes", name: "Notes again" },
      ...Array.from({ length: 60 }, (_, index) => ({ bundleId: `app.n${index}`, name: "n" })),
    ]);
    expect(apps?.[0]).toEqual({
      bundleId: "com.apple.Notes",
      name: "Notes",
      active: true,
      hidden: false,
      icon: "iVBOR",
    });
    expect(apps?.[1]).toEqual({
      bundleId: "com.google.Chrome",
      name: "Chrome".repeat(40).slice(0, 80),
      active: false,
      hidden: false,
    });
    // One row per bundle id, at most 40.
    expect(apps).toHaveLength(40);
    expect(apps?.filter((app) => app.bundleId === "com.apple.Notes")).toHaveLength(1);
  });

  it("passes an action to the helper and sends apps and results only once the viewer asked", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    // Before any action the viewer may be one that reads no apps: nothing is sent.
    r.control.onApps?.([
      { bundleId: "com.apple.Notes", name: "Notes", active: true, hidden: false },
    ]);
    await viewer.drain();
    expect(viewer.replies).toEqual([]);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "apps" });
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "show_dock" });
    expect(r.control.actions).toEqual([{ name: "apps" }, { name: "show_dock" }]);
    r.control.onApps?.([
      { bundleId: "com.apple.Notes", name: "Notes", active: true, hidden: false },
    ]);
    r.control.onActionDone?.({ name: "show_dock", ok: true });
    await viewer.drain();
    expect(viewer.replies).toEqual([
      {
        type: SCREEN_SHARE_RECORD.apps,
        body: {
          apps: [{ bundleId: "com.apple.Notes", name: "Notes", active: true, hidden: false }],
        },
      },
      { type: SCREEN_SHARE_RECORD.actionResult, body: { name: "show_dock", ok: true } },
    ]);
    expect(r.closes).toEqual([]);
  });

  it("runs nothing while the machine is locked, but still lets go of held keys", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "key", code: "ShiftLeft", down: true }],
    });
    r.state.grabs.push({ kind: "locked" });
    await r.advance(400);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "spotlight" });
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "release_keys" });
    expect(r.control.actions).toEqual([]);
    expect(viewer.replies).toContainEqual({
      type: SCREEN_SHARE_RECORD.actionResult,
      body: { name: "spotlight", ok: false },
    });
    expect(r.control.releases.length).toBeGreaterThan(0);
  });

  it("runs nothing while the helper reads the machine locked, before the picture does (AC-36)", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    r.control.onBlocked?.("locked");
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "spotlight" });
    expect(r.control.actions).toEqual([]);
    expect(viewer.replies).toContainEqual({
      type: SCREEN_SHARE_RECORD.actionResult,
      body: { name: "spotlight", ok: false },
    });
    // Unlocked again: the next action runs.
    r.control.onBlocked?.(null);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "spotlight" });
    expect(r.control.actions).toEqual([{ name: "spotlight" }]);
  });

  it("release_keys with nothing held still drops an edge push's remaining moves", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "release_keys" });
    expect(r.control.releases).toEqual([]);
    expect(r.control.posted.at(-1)).toEqual([]);
  });

  it("ends the session on an action that is not one, or from a viewer that never asked for control", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "open_url", url: "x" });
    expect(r.closes.at(-1)?.reason).toBe("protocol_error");
    const s = rig({ control: true });
    const viewing = await live(s, await makeDevice());
    await viewing.tell(SCREEN_SHARE_RECORD.action, { name: "show_dock" });
    expect(s.closes.at(-1)?.reason).toBe("protocol_error");
  });

  it("ignores an action name this machine does not know, as a newer viewer may send (AC-50)", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "show_widgets" });
    expect(r.closes).toEqual([]);
    expect(r.control.actions).toEqual([]);
    expect(isUnknownActionName({ name: "show_widgets" })).toBe(true);
    expect(isUnknownActionName({ name: "show_dock" })).toBe(false);
    expect(isUnknownActionName({ name: "open_url", url: "x" })).toBe(false);
    expect(isUnknownActionName({ name: "Bad Name" })).toBe(false);
  });

  it("answers not done when the helper was built before actions", async () => {
    const r = rig({ control: true });
    r.control.helperActions = false;
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.action, { name: "show_dock" });
    await viewer.drain();
    expect(r.control.actions).toEqual([]);
    expect(viewer.replies.at(-1)).toEqual({
      type: SCREEN_SHARE_RECORD.actionResult,
      body: { name: "show_dock", ok: false },
    });
  });

  it("posts a pointer pushed past the bottom edge as a push", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "move", x: 0.5, y: 1.05 }],
    });
    expect(r.control.posted.at(-1)).toEqual([{ t: "move", x: 756, y: 981, push: true }]);
  });
});

describe("displays connected during a session (1519 AC-51)", () => {
  it("compares display lists by id, name and primary", () => {
    const one = [{ id: "1", label: "Built-in", primary: true }];
    expect(sameDisplays(one, [{ ...one[0]! }])).toBe(true);
    expect(sameDisplays(one, [{ ...one[0]!, label: "Other" }])).toBe(false);
    expect(sameDisplays(one, [])).toBe(false);
  });

  it("tells the viewer within about a second, and moves off a display that went away", async () => {
    const r = rig({ control: true });
    const viewer = await live(r, await makeDevice());
    r.state.displays = [
      { id: "1", label: "Built-in display", primary: true },
      { id: "2", label: "Studio Display", primary: false },
      { id: "3", label: "Projector", primary: false },
    ];
    await r.advance(1_500);
    await viewer.drain();
    const last = viewer.states.findLast((state) => state.phase === "live");
    expect(last?.phase === "live" ? last.displays.map((display) => display.id) : []).toEqual([
      "1",
      "2",
      "3",
    ]);
    await viewer.tell(SCREEN_SHARE_RECORD.showDisplay, { displayId: "3" });
    r.state.displays = [{ id: "1", label: "Built-in display", primary: true }];
    await r.advance(1_500);
    await viewer.drain();
    const after = viewer.states.findLast((state) => state.phase === "live");
    expect(after?.phase === "live" ? [after.displayId, after.displays.length] : []).toEqual([
      "1",
      1,
    ]);
  });

  it("follows a display removed while locked, and answers a pick of a removed display with the list", async () => {
    const r = rig({ control: true });
    const viewer = await live(r, await makeDevice());
    r.state.displays = [
      { id: "1", label: "Built-in display", primary: true },
      { id: "2", label: "Studio Display", primary: false },
    ];
    await r.advance(1_500);
    await viewer.tell(SCREEN_SHARE_RECORD.showDisplay, { displayId: "2" });
    r.state.grabs.push({ kind: "locked" });
    await r.advance(1_500);
    r.state.displays = [{ id: "1", label: "Built-in display", primary: true }];
    await r.advance(1_500);
    // Still locked: the viewer hears nothing of the change yet.
    await viewer.drain();
    expect(viewer.states.at(-1)?.phase).toBe("locked");
    r.state.grabs.push(frame("unlocked"));
    await r.advance(1_500);
    await viewer.drain();
    const unlocked = viewer.states.findLast((state) => state.phase === "live");
    expect(unlocked?.phase === "live" ? unlocked.displayId : null).toBe("1");
    expect(viewer.states.at(-1)?.phase).toBe("live");
    // Picking a display just removed does not end the session: the list comes again.
    const before = viewer.states.length;
    await viewer.tell(SCREEN_SHARE_RECORD.showDisplay, { displayId: "2" });
    await viewer.drain();
    expect(r.closes).toEqual([]);
    expect(viewer.states.length).toBeGreaterThan(before);
  });
});
