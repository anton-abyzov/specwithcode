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
  app: "SpecWithCode",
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
