import {
  DEVICE_PLATFORM_SETUP_CODES,
  DEVICE_SETUP_TARGETS,
  type DevicePlatformSetupCode,
  type DeviceServiceState,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { anyLocalPlatformReady, localPlatformSetup, XCODE_SELECT_COMMAND } from "./setupSteps";

type Host = DeviceServiceState["hosts"][number];
type Availability = Host["platforms"][number];

const host = (kind: Host["kind"], platforms: ReadonlyArray<Availability>): Host =>
  ({ id: kind === "local" ? "local" : "remote-mac", kind, label: kind, platforms }) as Host;
const stateOf = (...hosts: Host[]) => ({ hosts, hostStatuses: {} }) as never;
const ios = (extra: Partial<Availability>): Availability => ({
  platform: "ios",
  available: false,
  ...extra,
});
const android = (extra: Partial<Availability>): Availability => ({
  platform: "android",
  available: false,
  ...extra,
});
const platformOf = (code: DevicePlatformSetupCode) =>
  code.startsWith("android") ? ("android" as const) : ("ios" as const);

describe("device setup steps", () => {
  it("has one step per code, with a title, one sentence and at least one action", () => {
    for (const code of DEVICE_PLATFORM_SETUP_CODES) {
      const platform = platformOf(code);
      const setup = localPlatformSetup(
        stateOf(host("local", [{ platform, available: false, code, reason: "raw output" }])),
        platform,
      );
      expect(setup.ready, code).toBe(false);
      expect(setup.step?.code, code).toBe(code);
      expect(setup.step?.title.length, code).toBeGreaterThan(5);
      expect(setup.step?.sentence.text.length, code).toBeGreaterThan(10);
      expect(setup.step?.actions.length, code).toBeGreaterThan(0);
      // What the tool printed never becomes the step's own words.
      expect(JSON.stringify(setup.step), code).not.toContain("raw output");
      expect(setup.details, code).toBe("raw output");
    }
  });

  it("matches the accepted table of titles and actions", () => {
    const row = (code: DevicePlatformSetupCode, extra: Partial<Availability> = {}) => {
      const platform = platformOf(code);
      const step = localPlatformSetup(
        stateOf(host("local", [{ platform, available: false, code, ...extra }])),
        platform,
      ).step!;
      return [
        step.title,
        step.path ?? null,
        step.actions.map((action) =>
          action.kind === "open" ? `${action.label} -> ${action.target}` : action.kind,
        ),
      ];
    };
    expect(row("not_mac")).toEqual(["iOS Simulator needs a Mac", null, ["add-host"]]);
    expect(row("xcode_missing")).toEqual([
      "Install Xcode",
      null,
      ["Open App Store -> xcode_app_store"],
    ]);
    expect(row("xcode_not_selected")).toEqual([
      "Point the developer tools at Xcode",
      null,
      ["copy"],
    ]);
    expect(row("xcode_setup_unfinished")).toEqual([
      "Open Xcode once",
      null,
      ["Open Xcode -> xcode"],
    ]);
    expect(row("ios_runtime_missing")).toEqual([
      "Add an iOS Simulator",
      "Xcode > Settings > Components > iOS > Get",
      ["Open Xcode -> xcode"],
    ]);
    expect(row("ios_simulator_missing")).toEqual([
      "Create a simulator",
      "Xcode > Window > Devices and Simulators > Simulators > +",
      ["Open Xcode -> xcode"],
    ]);
    expect(row("android_studio_missing")).toEqual([
      "Install Android Studio",
      null,
      ["Get Android Studio -> android_studio_download"],
    ]);
    expect(row("android_sdk_missing", { androidStudioFound: true })).toEqual([
      "Tell SpecWithCode where the Android SDK is",
      null,
      ["sdk-folder"],
    ]);
    expect(row("android_tools_missing")).toEqual([
      "Add the missing SDK tools",
      "Android Studio > Settings > Languages & Frameworks > Android SDK > SDK Tools",
      ["Open Android Studio -> android_studio", "sdk-folder"],
    ]);
    expect(row("android_avd_missing")).toEqual([
      "Create a virtual device",
      "Android Studio > More Actions > Virtual Device Manager > +",
      ["Open Android Studio -> android_studio"],
    ]);
  });

  it("only opens targets on the fixed list", () => {
    for (const code of DEVICE_PLATFORM_SETUP_CODES) {
      const platform = platformOf(code);
      const step = localPlatformSetup(
        stateOf(host("local", [{ platform, available: false, code }])),
        platform,
      ).step!;
      for (const action of step.actions)
        if (action.kind === "open") expect(DEVICE_SETUP_TARGETS).toContain(action.target);
    }
  });

  it("never says Xcode is installed while its simctl has not answered", () => {
    const sentence = (extra: Partial<Availability>) =>
      localPlatformSetup(
        stateOf(host("local", [ios({ code: "xcode_not_selected", ...extra })])),
        "ios",
      ).step!.sentence.text;
    // A found app is not an installed Xcode: it may be a beta that was never selected.
    expect(sentence({ xcodeAppFound: true })).not.toContain("is installed");
    expect(sentence({ xcodeAppFound: false })).not.toContain("is installed");
    expect(sentence({})).not.toContain("is installed");
    for (const code of DEVICE_PLATFORM_SETUP_CODES.filter(
      (item) => item !== "xcode_not_selected",
    )) {
      const platform = platformOf(code);
      const step = localPlatformSetup(
        stateOf(host("local", [{ platform, available: true, code }])),
        platform,
      ).step!;
      expect(`${step.title} ${step.sentence.text}`, code).not.toContain("Xcode is installed");
    }
    expect(
      localPlatformSetup(stateOf(host("local", [ios({ code: "xcode_not_selected" })])), "ios").step!
        .actions,
    ).toEqual([{ kind: "copy", command: XCODE_SELECT_COMMAND }]);
    const command = (xcodeAppPath: string) =>
      localPlatformSetup(
        stateOf(host("local", [ios({ code: "xcode_not_selected", xcodeAppPath })])),
        "ios",
      ).step!.actions;
    expect(command("/Applications/Xcode-beta.app")).toEqual([
      { kind: "copy", command: "sudo xcode-select -s /Applications/Xcode-beta.app" },
    ]);
    expect(command("/Applications/Xcode 26.app")).toEqual([
      { kind: "copy", command: 'sudo xcode-select -s "/Applications/Xcode 26.app"' },
    ]);
    // A path that is not plain words never reaches a command to paste.
    expect(command("/Applications/$(id).app")).toEqual([
      { kind: "copy", command: XCODE_SELECT_COMMAND },
    ]);
  });

  it("calls iOS ready only once simctl answered", () => {
    const setup = (extra: Partial<Availability>) =>
      localPlatformSetup(stateOf(host("local", [ios({ available: true, ...extra })])), "ios");
    expect(setup({ xcodeAppFound: true, simctlAnswered: true }).ready).toBe(true);
    expect(setup({ xcodeAppFound: true, simctlAnswered: false }).ready).toBe(false);
    // Not checked yet: no claim either way.
    expect(setup({}).step?.code).toBe("checking");
  });

  it("lists every missing SDK part by name", () => {
    const step = localPlatformSetup(
      stateOf(
        host("local", [
          android({ code: "android_tools_missing", missing: ["platform_tools", "cmdline_tools"] }),
        ]),
      ),
      "android",
    ).step!;
    expect(step.sentence).toEqual({
      text: "Missing: {parts}.",
      values: {
        parts: "Android SDK Platform-Tools, Android SDK Command-line Tools (latest)",
      },
    });
  });

  it("offers both ways forward when Android Studio cannot be detected", () => {
    const actions = (found: boolean | undefined) =>
      localPlatformSetup(
        stateOf(
          host("local", [
            android({
              code: "android_sdk_missing",
              ...(found === undefined ? {} : { androidStudioFound: found }),
            }),
          ]),
        ),
        "android",
      ).step!.actions.map((action) => (action.kind === "open" ? action.target : action.kind));
    expect(actions(true)).toEqual(["sdk-folder"]);
    expect(actions(undefined)).toEqual(["sdk-folder", "android_studio_download"]);
  });

  it("is never changed by a remote device host", () => {
    const local = host("local", [
      ios({ code: "xcode_missing" }),
      android({ code: "android_studio_missing" }),
    ]);
    const remoteReady = host("ssh", [
      ios({ available: true, simctlAnswered: true, xcodeAppFound: true }),
      android({ available: true }),
    ]);
    const remoteBroken = host("ssh", [
      ios({ code: "ios_runtime_missing", available: true }),
      android({ code: "android_avd_missing", available: true }),
    ]);
    for (const platform of ["ios", "android"] as const) {
      const alone = localPlatformSetup(stateOf(local), platform);
      expect(localPlatformSetup(stateOf(remoteReady, local), platform)).toEqual(alone);
      expect(localPlatformSetup(stateOf(local, remoteBroken), platform)).toEqual(alone);
    }
    expect(anyLocalPlatformReady(stateOf(remoteReady, local))).toBe(false);
    // With no local host at all, a remote one still does not stand in for it.
    expect(localPlatformSetup(stateOf(remoteReady), "ios").ready).toBe(false);
  });

  it("points an older machine at an update and keeps its text under Details", () => {
    const setup = localPlatformSetup(
      stateOf(host("local", [android({ reason: "Android SDK was not found." })])),
      "android",
    );
    expect(setup.step?.code).toBe("update_needed");
    expect(setup.step?.sentence.text).not.toContain("Android SDK was not found");
    expect(setup.details).toBe("Android SDK was not found.");
    // A code from a newer machine that this build does not know is treated the same way.
    expect(
      localPlatformSetup(
        stateOf(host("local", [android({ code: "android_license_missing" })])),
        "android",
      ).step?.code,
    ).toBe("update_needed");
  });
});
