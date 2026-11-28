/**
 * The next step for each platform on a machine's own device host, from the
 * code its check reports. Pure, so every code is tested without a page.
 * Remote device hosts never enter here: their status belongs to the Device
 * hosts list.
 */
import {
  isDevicePlatformSetupCode,
  type DevicePlatform,
  type DevicePlatformSetupCode,
  type DeviceServiceState,
  type DeviceSetupTarget,
} from "@specweave-studio/contracts";

export interface StepPhrase {
  readonly text: string;
  readonly values?: Record<string, string>;
}

export type SetupAction =
  /** Opens a named place on the machine being set up. */
  | {
      readonly kind: "open";
      readonly target: DeviceSetupTarget;
      readonly label: string;
      /** The same words from another machine, with `{machine}`. */
      readonly remoteLabel: string;
    }
  | { readonly kind: "copy"; readonly command: string }
  | { readonly kind: "sdk-folder" }
  | { readonly kind: "add-host" };

export interface SetupStep {
  readonly code: DevicePlatformSetupCode | "checking" | "update_needed";
  readonly title: string;
  readonly sentence: StepPhrase;
  /** Where to click in the tool, written as its menus. */
  readonly path?: string;
  readonly actions: ReadonlyArray<SetupAction>;
}

export interface PlatformSetup {
  readonly platform: DevicePlatform;
  readonly ready: boolean;
  /** Null when the platform is ready. */
  readonly step: SetupStep | null;
  /** What the tools printed, shown only under Details. */
  readonly details: string | null;
}

export const XCODE_SELECT_COMMAND = "sudo xcode-select -s /Applications/Xcode.app";
/** The command that selects the Xcode the machine found, which may be a beta under another name. */
export function xcodeSelectCommand(appPath: string | undefined): string {
  if (!appPath || appPath === "/Applications/Xcode.app") return XCODE_SELECT_COMMAND;
  // Only a path that is one plain shell word, quoted or not, is put in a command to paste.
  if (/^\/[\w./-]+\.app$/.test(appPath)) return `sudo xcode-select -s ${appPath}`;
  return /^\/[\w ./-]+\.app$/.test(appPath)
    ? `sudo xcode-select -s "${appPath}"`
    : XCODE_SELECT_COMMAND;
}

const SDK_PARTS: Record<string, string> = {
  platform_tools: "Android SDK Platform-Tools",
  emulator: "Android Emulator",
  cmdline_tools: "Android SDK Command-line Tools (latest)",
};

const openXcode: SetupAction = {
  kind: "open",
  target: "xcode",
  label: "Open Xcode",
  remoteLabel: "Open Xcode on {machine}",
};
const openAndroidStudio: SetupAction = {
  kind: "open",
  target: "android_studio",
  label: "Open Android Studio",
  remoteLabel: "Open Android Studio on {machine}",
};
const getAndroidStudio: SetupAction = {
  kind: "open",
  target: "android_studio_download",
  label: "Get Android Studio",
  remoteLabel: "Get Android Studio on {machine}",
};

type Availability = DeviceServiceState["hosts"][number]["platforms"][number];

function stepFor(code: DevicePlatformSetupCode, availability: Availability): SetupStep {
  switch (code) {
    case "not_mac":
      return {
        code,
        title: "iOS Simulator needs a Mac",
        sentence: { text: "Use a Mac from your machines as a device host." },
        actions: [{ kind: "add-host" }],
      };
    case "xcode_missing":
      return {
        code,
        title: "Install Xcode",
        sentence: {
          text: "The iOS Simulator comes with Xcode, a free download from the App Store.",
        },
        actions: [
          {
            kind: "open",
            target: "xcode_app_store",
            label: "Open App Store",
            remoteLabel: "Open App Store on {machine}",
          },
        ],
      };
    case "xcode_not_selected":
      return {
        code,
        title: "Point the developer tools at Xcode",
        // Its simctl has not answered, so nothing here calls Xcode installed.
        sentence: {
          text: "The command line tools are selected instead of Xcode. Run this in Terminal:",
        },
        actions: [{ kind: "copy", command: xcodeSelectCommand(availability.xcodeAppPath) }],
      };
    case "xcode_setup_unfinished":
      return {
        code,
        title: "Open Xcode once",
        sentence: {
          text: "Xcode has to finish installing its parts and ask you to accept its license.",
        },
        actions: [openXcode],
      };
    case "ios_runtime_missing":
      return {
        code,
        title: "Add an iOS Simulator",
        sentence: { text: "Xcode has no iOS Simulator to run yet." },
        path: "Xcode > Settings > Components > iOS > Get",
        actions: [openXcode],
      };
    case "ios_simulator_missing":
      return {
        code,
        title: "Create a simulator",
        sentence: { text: "No simulator has been created yet." },
        path: "Xcode > Window > Devices and Simulators > Simulators > +",
        actions: [openXcode],
      };
    case "android_studio_missing":
      return {
        code,
        title: "Install Android Studio",
        sentence: {
          text: "The emulator comes with Android Studio, a free download from Google. Run it once and finish its setup.",
        },
        actions: [getAndroidStudio],
      };
    case "android_sdk_missing":
      return {
        code,
        title: "Tell SpecWithCode where the Android SDK is",
        sentence: {
          text:
            availability.androidStudioFound === true
              ? "Android Studio is installed, but its SDK was not found in the usual place."
              : "The Android SDK was not found in the usual place.",
        },
        // Where Android Studio cannot be detected either way, both ways forward are offered.
        actions:
          availability.androidStudioFound === undefined
            ? [{ kind: "sdk-folder" }, getAndroidStudio]
            : [{ kind: "sdk-folder" }],
      };
    case "android_tools_missing": {
      const parts = (availability.missing ?? []).map((part) => SDK_PARTS[part] ?? part);
      return {
        code,
        title: "Add the missing SDK tools",
        sentence:
          parts.length > 0
            ? { text: "Missing: {parts}.", values: { parts: parts.join(", ") } }
            : { text: "Some Android SDK tools are missing." },
        path: "Android Studio > Settings > Languages & Frameworks > Android SDK > SDK Tools",
        // The folder stays changeable: the one in use may be the wrong SDK.
        actions: [openAndroidStudio, { kind: "sdk-folder" }],
      };
    }
    case "android_avd_missing":
      return {
        code,
        title: "Create a virtual device",
        sentence: { text: "No Android virtual device has been created yet." },
        path: "Android Studio > More Actions > Virtual Device Manager > +",
        actions: [openAndroidStudio],
      };
  }
}

/** One platform on the machine's own host: ready, or the one step to take next. */
export function localPlatformSetup(
  state: Pick<DeviceServiceState, "hosts" | "hostStatuses">,
  platform: DevicePlatform,
): PlatformSetup {
  const local = state.hosts.find((host) => host.kind === "local");
  const availability = local?.platforms.find((entry) => entry.platform === platform);
  if (!availability) {
    return {
      platform,
      ready: false,
      step: {
        code: "checking",
        title: platform === "ios" ? "Checking iOS" : "Checking Android",
        sentence: { text: "Press Check again to see what this machine has." },
        actions: [],
      },
      details: null,
    };
  }
  const details = availability.reason?.trim() || null;
  if (isDevicePlatformSetupCode(availability.code)) {
    return { platform, ready: false, step: stepFor(availability.code, availability), details };
  }
  if (!availability.available) {
    // A machine that predates the codes, or a newer one with a code this build does not know.
    return {
      platform,
      ready: false,
      step: {
        code: "update_needed",
        title: platform === "ios" ? "iOS is not ready" : "Android is not ready",
        sentence: {
          text: "This machine did not say which step is next. Update SpecWithCode there, or open Details.",
        },
        actions: [],
      },
      details,
    };
  }
  // iOS is called ready only once the selected Xcode's simctl answered.
  if (platform === "ios" && availability.simctlAnswered !== true) {
    return {
      platform,
      ready: false,
      step: {
        code: "checking",
        title: "Checking iOS",
        sentence: { text: "Press Check again to see what this machine has." },
        actions: [],
      },
      details,
    };
  }
  return { platform, ready: true, step: null, details };
}

/** True when a simulator or emulator on the machine's own host is ready to use. */
export const anyLocalPlatformReady = (state: Pick<DeviceServiceState, "hosts" | "hostStatuses">) =>
  localPlatformSetup(state, "ios").ready || localPlatformSetup(state, "android").ready;

/** The action's words, naming the machine when it is not the one in front of the person. */
export const actionLabel = (
  action: Extract<SetupAction, { kind: "open" }>,
  machine: string,
  here: boolean,
): StepPhrase =>
  here ? { text: action.label } : { text: action.remoteLabel, values: { machine } };
