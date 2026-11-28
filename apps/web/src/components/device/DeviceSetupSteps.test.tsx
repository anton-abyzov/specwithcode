import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  DEVICE_PLATFORM_SETUP_CODES,
  DEVICE_SETUP_TARGETS,
  EnvironmentId,
  type DevicePlatformSetupCode,
  type DeviceServiceState,
} from "@specweave-studio/contracts";

import { DeviceSetupSteps } from "./DeviceSetupSteps";

const environmentId = EnvironmentId.make("workstation");
const state = vi.hoisted(() => ({
  scopes: new Set<string>(),
  list: vi.fn(),
  open: vi.fn(),
  configure: vi.fn(),
  copied: [] as string[],
}));
vi.mock("~/state/device", () => ({
  deviceEnvironment: { list: "list", openSetupTarget: "open", configure: "configure" },
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: "list" | "open" | "configure") => state[command],
}));
vi.mock("~/state/session", () => ({
  useEnvironmentScope: (_id: string, scope: string) => state.scopes.has(scope),
}));
vi.mock("~/components/studio/RemoteFolderBrowser", () => ({
  RemoteFolderBrowser: (props: { machine: string; start: string; onPick: (p: string) => void }) => (
    <button type="button" data-machine={props.machine} onClick={() => props.onPick("/sdk/android")}>
      folder browser at {props.start}
    </button>
  ),
}));

let renderer: ReactTestRenderer;
const platformOf = (code: DevicePlatformSetupCode) =>
  code.startsWith("android") ? ("android" as const) : ("ios" as const);
const device = (
  code: DevicePlatformSetupCode,
  extra: Partial<DeviceServiceState> = {},
): DeviceServiceState =>
  ({
    supportsToolInspection: true,
    hosts: [
      {
        id: "local",
        kind: "local",
        label: "Workstation",
        platforms: [
          {
            platform: platformOf(code),
            available: false,
            code,
            reason: "[apple-utils] Failed to run `xcrun simctl list devices --json`",
            xcodeAppFound: true,
            androidStudioFound: true,
          },
        ],
      },
    ],
    hostStatuses: {},
    setupTargets: [...DEVICE_SETUP_TARGETS],
    ...extra,
  }) as never;
const render = async (value: DeviceServiceState, here = true, onAddHost?: () => void) => {
  await act(() => {
    renderer = create(
      <DeviceSetupSteps
        environmentId={environmentId}
        state={value}
        machine="Workstation"
        here={here}
        onAddHost={onAddHost}
      />,
    );
  });
};
/** The text a rendered node shows, through every component under it. */
const words = (node: unknown): string =>
  typeof node === "string"
    ? node
    : ((node as { children?: unknown[] } | null)?.children ?? []).map(words).join("");
const step = (code: DevicePlatformSetupCode) =>
  renderer.root.findByProps({ "data-testid": `device-step-${platformOf(code)}` });
const buttons = (code: DevicePlatformSetupCode) =>
  step(code)
    .findAllByType("button")
    .map((button) => words(button));
const press = async (code: DevicePlatformSetupCode, name: string) => {
  const button = step(code)
    .findAllByType("button")
    .find((item) => words(item) === name);
  if (!button) throw new Error(`No button "${name}" among ${buttons(code).join(" | ")}`);
  await act(async () => {
    await button.props.onClick();
  });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.copied = [];
  state.scopes = new Set([
    AuthFilesystemReadScope,
    AuthSettingsWriteScope,
    AuthTerminalOperateScope,
  ]);
  state.list.mockResolvedValue({ _tag: "Success", value: {} });
  state.open.mockResolvedValue({ _tag: "Success", value: { opened: true } });
  state.configure.mockResolvedValue({ _tag: "Success", value: {} });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: async (text: string) => void state.copied.push(text) },
  });
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

const OPENS: Partial<Record<DevicePlatformSetupCode, readonly [string, string]>> = {
  xcode_missing: ["Open App Store", "xcode_app_store"],
  xcode_setup_unfinished: ["Open Xcode", "xcode"],
  ios_runtime_missing: ["Open Xcode", "xcode"],
  ios_simulator_missing: ["Open Xcode", "xcode"],
  android_studio_missing: ["Get Android Studio", "android_studio_download"],
  android_tools_missing: ["Open Android Studio", "android_studio"],
  android_avd_missing: ["Open Android Studio", "android_studio"],
};

it("shows one step per code on the machine itself, with Check again and the raw output under Details", async () => {
  for (const code of DEVICE_PLATFORM_SETUP_CODES) {
    await render(device(code), true, () => {});
    const section = step(code);
    expect(section.props["data-code"], code).toBe(code);
    expect(buttons(code), code).toContain("Check again");
    // The raw line is inside Details and nowhere else.
    const details = section.findByProps({ "data-testid": "device-step-details" });
    expect(words(details), code).toContain("xcrun simctl list");
    const outside = words(section).replace(words(details), "");
    expect(outside, code).not.toContain("xcrun simctl");
    const opens = OPENS[code];
    if (opens) {
      await press(code, opens[0]);
      expect(state.open, code).toHaveBeenLastCalledWith({
        environmentId,
        input: { target: opens[1] },
      });
    }
    await act(() => renderer.unmount());
  }
  // The client sends a target's name and nothing else.
  for (const [call] of state.open.mock.calls)
    expect(Object.keys((call as { input: object }).input)).toEqual(["target"]);
});

it("names the machine on the action from another machine", async () => {
  for (const [code, [label, target]] of Object.entries(OPENS) as Array<
    [DevicePlatformSetupCode, readonly [string, string]]
  >) {
    await render(device(code), false);
    expect(buttons(code), code).toContain(`${label} on Workstation`);
    expect(buttons(code), code).not.toContain(label);
    await press(code, `${label} on Workstation`);
    expect(state.open).toHaveBeenLastCalledWith({ environmentId, input: { target } });
    await act(() => renderer.unmount());
  }
  await render(device("android_sdk_missing"), false);
  expect(buttons("android_sdk_missing")).toContain("Choose SDK folder on Workstation");
});

it('reads "Do this on <machine>" with Copy link where the machine cannot open a window', async () => {
  for (const code of Object.keys(OPENS) as DevicePlatformSetupCode[]) {
    await render(device(code, { setupTargets: [] }), false);
    const elsewhere = step(code).findByProps({ "data-testid": "device-step-elsewhere" });
    expect(words(elsewhere), code).toContain("Do this on Workstation");
    expect(buttons(code).some((name) => name.startsWith("Open ") || name.startsWith("Get "))).toBe(
      false,
    );
    await act(() => renderer.unmount());
  }
  expect(state.open).not.toHaveBeenCalled();

  await render(device("xcode_missing", { setupTargets: [] }), false);
  await press("xcode_missing", "Copy link");
  await render(device("android_studio_missing", { setupTargets: [] }), false);
  await press("android_studio_missing", "Copy link");
  expect(state.copied).toEqual([
    "https://apps.apple.com/app/xcode/id497799835",
    "https://developer.android.com/studio",
  ]);
  // Opening Xcode has no page to link to, so there is nothing to copy.
  await render(device("ios_runtime_missing", { setupTargets: [] }), false);
  expect(buttons("ios_runtime_missing")).toEqual(["Check again"]);
});

it("does the same when the sign-in may not start things there, or the machine is older", async () => {
  state.scopes.delete(AuthTerminalOperateScope);
  await render(device("xcode_missing"));
  expect(buttons("xcode_missing")).toEqual(["Copy link", "Check again"]);
  await act(() => renderer.unmount());
  state.scopes.add(AuthTerminalOperateScope);
  const { setupTargets: _none, ...older } = device("xcode_missing");
  await render(older as DeviceServiceState);
  expect(buttons("xcode_missing")).toEqual(["Copy link", "Check again"]);
  expect(state.open).not.toHaveBeenCalled();
});

it("says so when the machine could not open the target", async () => {
  state.open.mockResolvedValue({ _tag: "Success", value: { opened: false, refused: "failed" } });
  await render(device("xcode_setup_unfinished"));
  await press("xcode_setup_unfinished", "Open Xcode");
  expect(words(step("xcode_setup_unfinished").findByProps({ role: "alert" }))).toBe(
    "Could not open it on Workstation. Open it there yourself.",
  );
  // The button that did not work gives way to the by-hand step.
  expect(buttons("xcode_setup_unfinished")).toEqual(["Check again"]);
  expect(
    words(step("xcode_setup_unfinished").findByProps({ "data-testid": "device-step-elsewhere" })),
  ).toContain("Do this on Workstation");
});

it("copies the command for the developer folder and never runs it", async () => {
  await render(device("xcode_not_selected"));
  await press("xcode_not_selected", "Copy command");
  expect(state.copied).toEqual(["sudo xcode-select -s /Applications/Xcode.app"]);
  expect(state.open).not.toHaveBeenCalled();
});

it("Check again always asks for a fresh check", async () => {
  await render(device("ios_simulator_missing"));
  await press("ios_simulator_missing", "Check again");
  // The fresh check first, then the list that starts helpers and finds new devices.
  expect(state.list.mock.calls.map(([call]) => call.input)).toEqual([{ inspectOnly: true }, {}]);
});

it("keeps Check again on a ready platform, whose helpers can still fail to start", async () => {
  const value = device("android_sdk_missing");
  const ready = {
    ...value,
    hosts: [
      {
        ...value.hosts[0]!,
        platforms: [
          { platform: "ios", available: true, simctlAnswered: true, xcodeAppFound: true },
          value.hosts[0]!.platforms[0]!,
        ],
      },
    ],
  } as DeviceServiceState;
  await render(ready);
  const ios = renderer.root.findByProps({ "data-testid": "device-step-ios" });
  expect(ios.props["data-code"]).toBe("ready");
  expect(ios.findAllByType("button").map((button) => words(button))).toEqual(["Check again"]);
});

it("says when the check did not finish, and does not list after it", async () => {
  state.list.mockResolvedValue({ _tag: "Failure", cause: {} });
  await render(device("ios_simulator_missing"));
  await press("ios_simulator_missing", "Check again");
  expect(state.list).toHaveBeenCalledTimes(1);
  expect(words(renderer.root.findByProps({ role: "alert" }))).toBe(
    "The check did not finish on Workstation. Try again.",
  );
});

it("runs one check at a time", async () => {
  let finish: (value: unknown) => void = () => {};
  state.list.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  await render(device("ios_simulator_missing"));
  const button = step("ios_simulator_missing")
    .findAllByType("button")
    .find((item) => words(item) === "Check again")!;
  await act(async () => {
    void button.props.onClick();
    void button.props.onClick();
  });
  expect(state.list).toHaveBeenCalledTimes(1);
  await act(async () => finish({ _tag: "Success", value: {} }));
  expect(state.list).toHaveBeenCalledTimes(2);
});

it("says when a saved SDK folder waits for the open device to close", async () => {
  await render(device("android_sdk_missing", { androidSdkPending: true }));
  expect(words(renderer.root.findByProps({ "data-testid": "device-sdk-pending" }))).toBe(
    "The new SDK folder is used once the open device is closed.",
  );
});

it("Check again starts nothing while the hub is off", async () => {
  await render({ ...device("ios_simulator_missing"), hostStatus: "disabled" });
  await press("ios_simulator_missing", "Check again");
  expect(state.list.mock.calls.map(([call]) => call.input)).toEqual([{ inspectOnly: true }]);
});

it("saves the chosen SDK folder for that machine from its own folder browser, then checks again", async () => {
  await render(device("android_sdk_missing", { androidSdkPath: "/old/sdk" }), false);
  await press("android_sdk_missing", "Choose SDK folder on Workstation");
  const browser = step("android_sdk_missing").findByProps({ "data-machine": environmentId });
  expect(words(browser)).toBe("folder browser at /old/sdk");
  await act(() => browser.props.onClick());
  await press("android_sdk_missing", "Use this folder");
  expect(state.configure).toHaveBeenCalledWith({
    environmentId,
    input: { androidSdkPath: "/sdk/android" },
  });
  expect(state.list.mock.calls.map(([call]) => call.input)).toEqual([{ inspectOnly: true }, {}]);
});

it("offers the SDK folder only where it can be listed, saved and used", async () => {
  for (const scope of [AuthFilesystemReadScope, AuthTerminalOperateScope]) {
    state.scopes.delete(scope);
    await render(device("android_sdk_missing"), false);
    expect(buttons("android_sdk_missing"), scope).toEqual(["Check again"]);
    await act(() => renderer.unmount());
    state.scopes.add(scope);
  }
  // A machine that predates the saved folder would drop it without saying so.
  const { setupTargets: _none, ...older } = device("android_sdk_missing");
  await render(older as DeviceServiceState, false);
  expect(buttons("android_sdk_missing")).toEqual(["Check again"]);
});

it("does not offer the SDK folder to a sign-in that cannot change settings there", async () => {
  state.scopes.delete(AuthSettingsWriteScope);
  await render(device("android_sdk_missing"), false);
  expect(buttons("android_sdk_missing")).toEqual(["Check again"]);
  expect(
    words(
      step("android_sdk_missing").findByProps({ "data-testid": "device-step-elsewhere" }).props
        .children,
    ),
  ).toBe("Do this on Workstation");
});

it("keeps a remote device host out of the machine's steps", async () => {
  const value = device("xcode_missing");
  const withRemote = {
    ...value,
    hosts: [
      {
        id: "remote",
        kind: "ssh",
        label: "Lab Mac",
        platforms: [
          { platform: "ios", available: true, simctlAnswered: true, xcodeAppFound: true },
          { platform: "android", available: true },
        ],
      },
      ...value.hosts,
    ],
    hostStatuses: { remote: { status: "ready" } },
  } as never;
  await render(withRemote);
  expect(step("xcode_missing").props["data-code"]).toBe("xcode_missing");
  expect(words(step("xcode_missing"))).not.toContain("Ready");
});
