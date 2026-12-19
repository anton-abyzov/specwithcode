import type { ScreenShareLocalState } from "@specweave-studio/contracts";
import type {
  ConnectDevice,
  ConnectDevicesSnapshot,
} from "@specweave-studio/contracts/connectDevices";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ScreenShareSettingsView } from "../screenShare/ScreenShareSettings";
import { ConnectDevicesList, type ConnectDevicesListActions } from "./ConnectDeviceViews";
import { DeviceName, deviceNameText, knownMachineColor } from "./DeviceName";

const M5 = {
  environmentId: "env-office",
  name: "M5",
  detail: "Office MacBook Pro",
  color: "teal",
};

describe("a device's name where this machine lists it", () => {
  it("is the approved name for a device linked to no machine", () => {
    const html = renderToStaticMarkup(<DeviceName label="A Mac" />);
    expect(html).toBe('<span class="min-w-0 truncate">A Mac</span>');
    expect(deviceNameText("A Mac", undefined)).toBe("A Mac");
  });

  it("is the machine's name in its colour, with the fleet label after it", () => {
    const html = renderToStaticMarkup(<DeviceName label="A Mac" machine={M5} />);
    expect(html).toContain('data-device-machine="env-office"');
    expect(html).toContain('data-machine-color="teal"');
    // The colour is the app's own variable for that machine, never text from the list.
    expect(html).toContain("background:var(--machine)");
    expect(html).toContain(">M5</span>");
    expect(html).toContain(">Office MacBook Pro</span>");
    // The stand-in it was approved under is not what the row says.
    expect(html).not.toContain("A Mac");
    expect(deviceNameText("A Mac", M5)).toBe("M5 (Office MacBook Pro)");
    expect(deviceNameText("A Mac", { environmentId: "e", name: "M5" })).toBe("M5");
  });

  it("shows no colour for one this build does not know, and still the name", () => {
    const html = renderToStaticMarkup(
      <DeviceName label="A Mac" machine={{ ...M5, color: 'red" onmouseover="x' }} />,
    );
    expect(html).not.toContain("data-machine-color");
    expect(html).not.toContain("var(--machine)");
    expect(html).not.toContain("onmouseover");
    expect(html).toContain(">M5</span>");
    expect(knownMachineColor("teal")).toBe("teal");
    for (const color of [undefined, "", "chartreuse", "constructor"])
      expect(knownMachineColor(color)).toBeUndefined();
  });
});

const device = (over: Partial<ConnectDevice>): ConnectDevice => ({
  key: "jkt:mac",
  kind: "connect",
  label: "A Mac",
  named: false,
  deviceType: "desktop",
  system: "macOS",
  app: "Persi",
  shortId: "Q4MX",
  approvedAt: "2026-11-18T08:30:00.000Z",
  approvedBy: "this machine",
  keptByUpdate: false,
  ...over,
});
const snapshot = (devices: ReadonlyArray<ConnectDevice>): ConnectDevicesSnapshot => ({
  machine: "This Mac",
  health: "ok",
  devices,
  pending: [],
  needsReview: false,
  notices: [],
  canApprove: true,
  canRepair: true,
});
const actions: ConnectDevicesListActions = {
  onApprove: () => Promise.resolve(null),
  onDeny: () => Promise.resolve(),
  onRemove: () => Promise.resolve(),
  onConfirmReview: () => Promise.resolve(),
  onRepair: () => Promise.resolve(),
};

describe("the devices that can use this machine", () => {
  it("lists a device linked to one of the owner's machines under that machine's name and ID", () => {
    const html = renderToStaticMarkup(
      <ConnectDevicesList
        snapshot={snapshot([
          device({ machine: M5 }),
          device({ key: "jkt:phone", shortId: "K2P9" }),
        ])}
        actions={actions}
        allowedOpenAtStart
      />,
    );
    expect(html).toContain('data-device-machine="env-office"');
    expect(html).toContain(">M5</span>");
    expect(html).toContain(">Office MacBook Pro</span>");
    expect(html).toContain("Q4MX");
    // The device beside it has no machine and reads as it was approved.
    expect(html.match(/data-device-machine=/g)).toHaveLength(1);
    expect(html).toContain("K2P9");
  });
});

const sharing = (over: Partial<ScreenShareLocalState>): ScreenShareLocalState => ({
  supported: true,
  enabled: true,
  link: "attached",
  screenRecording: true,
  storeHealthy: true,
  storeWritable: true,
  grants: [],
  audit: [],
  active: null,
  ...over,
});
const settings = (state: ScreenShareLocalState) =>
  renderToStaticMarkup(
    <ScreenShareSettingsView
      place="here"
      state={state}
      busy={false}
      onSetEnabled={() => undefined}
      onRemoveGrant={() => undefined}
    />,
  );

describe("Settings, Screen sharing", () => {
  const grant = {
    thumbprint: "t1",
    label: "A Mac",
    shortId: "Q4MX",
    grantedAt: "2026-11-20T10:00:00.000Z",
    lastUsedAt: "2026-11-24T10:00:00.000Z",
  };
  const session = {
    id: "s1",
    at: "2026-11-24T10:00:00.000Z",
    label: "A Mac",
    shortId: "Q4MX",
    mode: "view" as const,
    outcome: "allowed_by_grant" as const,
  };

  it("names always-allowed devices and recent sessions by their machine, with the ID", () => {
    const html = settings(
      sharing({
        grants: [{ ...grant, machine: M5 }],
        audit: [{ ...session, machine: M5 }],
        active: {
          label: "A Mac",
          shortId: "Q4MX",
          machine: M5,
          startedAt: "2026-11-25T12:00:00.000Z",
        },
      }),
    );
    expect(html.match(/data-device-machine="env-office"/g)).toHaveLength(2);
    expect(html.match(/data-machine-color="teal"/g)).toHaveLength(2);
    expect(html).toContain("M5 (Office MacBook Pro) is viewing this screen");
    expect(html).toContain("Q4MX");
    expect(html).not.toContain("A Mac");
  });

  it("keeps the approved name for a device with no machine", () => {
    const html = settings(
      sharing({
        grants: [grant],
        audit: [session],
        active: { label: "A Mac", shortId: "Q4MX", startedAt: "2026-11-25T12:00:00.000Z" },
      }),
    );
    expect(html).not.toContain("data-device-machine");
    expect(html).toContain("A Mac is viewing this screen");
    expect(html.match(/A Mac/g)!.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Settings, Screen sharing, Can unlock (1958, AC-75, AC-76)", () => {
  const SENTENCE =
    "It can also type this Mac's login password at the lock screen to unlock it. That password also opens the keychain and FileVault. Persi never keeps it.";
  const grant = (thumbprint: string, shortId: string) => ({
    thumbprint,
    label: `Mac ${shortId}`,
    shortId,
    grantedAt: "2026-11-20T10:00:00.000Z",
    lastUsedAt: "2026-11-24T10:00:00.000Z",
  });
  const viewOnly = grant("t1", "Q4MX");
  const controlled = grant("t2", "K2P9");
  const unlockable = grant("t3", "Z7RT");
  const rowOf = (html: string, shortId: string) =>
    html.split("<li").find((item) => item.includes(`data-screen-share-grant="${shortId}"`)) ?? "";
  const render = (onSetUnlock?: (thumbprint: string, on: boolean) => void) =>
    renderToStaticMarkup(
      <ScreenShareSettingsView
        place="here"
        state={sharing({
          grants: [viewOnly, controlled],
          controlGrants: [controlled, unlockable],
          unlockGrants: [
            {
              thumbprint: "t3",
              grantedAt: "2026-11-21T10:00:00.000Z",
              lastUsedAt: "2026-11-23T10:00:00.000Z",
            },
          ],
        })}
        busy={false}
        onSetEnabled={() => undefined}
        onRemoveGrant={() => undefined}
        onSetUnlock={onSetUnlock}
      />,
    );

  it("shows the Can unlock switch, with the dialog's sentence, only on rows that have control", () => {
    const html = render(() => undefined);
    expect(rowOf(html, "Q4MX")).not.toContain("data-screen-share-unlock-grant");
    expect(rowOf(html, "Q4MX")).not.toContain("Can unlock");
    for (const id of ["K2P9", "Z7RT"]) {
      const row = rowOf(html, id);
      expect(row).toContain("data-screen-share-unlock-grant");
      expect(row).toContain(">Can unlock this Mac<");
      // React escapes the apostrophes; the words are the dialog's own.
      expect(row.replaceAll("&#x27;", "'")).toContain(SENTENCE);
    }
  });

  it("reads on from unlockGrants, with when it was last used, and off otherwise", () => {
    const html = render(() => undefined);
    const on = rowOf(html, "Z7RT");
    const off = rowOf(html, "K2P9");
    expect(on).toMatch(/data-screen-share-unlock-grant=""[^>]*/);
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain("data-screen-share-unlock-used");
    expect(on).toContain("Ends after 30 days unused.");
    expect(off).not.toContain("data-screen-share-unlock-used");
    expect(off).not.toContain('aria-checked="true"');
  });

  it("keeps the switch disabled on an app without the call", () => {
    const disabled = /data-disabled=""|aria-disabled="true"/;
    const row = rowOf(render(undefined), "Z7RT");
    expect(row).toMatch(/data-screen-share-unlock-grant=""/);
    expect(row).toMatch(disabled);
    expect(
      rowOf(
        render(() => undefined),
        "Z7RT",
      ),
    ).not.toMatch(disabled);
  });

  it("lists lock-screen events in the session list, kinds only", () => {
    const base = {
      at: "2026-11-24T10:00:00.000Z",
      label: "A Mac",
      shortId: "Q4MX",
      mode: "view" as const,
    };
    const html = settings(
      sharing({
        audit: [
          {
            ...base,
            id: "s1",
            outcome: "allowed_by_grant",
            lock: [
              { event: "unlock_tried", at: base.at },
              { event: "unlock_ok", at: base.at },
              { event: "relock_failed", at: base.at },
            ],
          },
          {
            ...base,
            id: "unlock-grant-2026-11-24T11:00:00.000Z",
            outcome: "allowed_always",
            lock: [{ event: "unlock_grant_added", at: base.at }],
          },
          {
            ...base,
            id: "unlock-grant-2026-11-24T12:00:00.000Z",
            outcome: "refused",
            lock: [{ event: "unlock_grant_removed", at: base.at }],
          },
          { ...base, id: "s2", outcome: "allowed_by_grant" },
        ],
      }),
    );
    expect(html).toContain("unlocked this Mac, could not lock this Mac again");
    expect(html).toContain("Can unlock turned on here");
    expect(html).toContain("Can unlock turned off here");
    expect(html.match(/data-screen-share-lock=""/g)).toHaveLength(1);
    // A grant change is not shown as a session someone was allowed into.
    expect(html.match(/Allowed, now always/g)).toBeNull();
    expect(html.match(/Not shown/g)).toBeNull();
  });
});
