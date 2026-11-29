import { Cause } from "effect";
import { DEFAULT_SERVER_SETTINGS, type DeviceServiceState } from "@specweave-studio/contracts";

import { useAtomCommand as baseAtomCommand } from "../integrations-tabs/mocks";

export * from "../integrations-tabs/mocks";

/** A machine with one step open on each platform, the longest ones the page shows. */
const deviceState = {
  supportsToolInspection: true,
  hostStatus: "ready",
  hosts: [
    {
      id: "local",
      kind: "local",
      label: "Desk",
      platforms: [
        {
          platform: "ios",
          available: false,
          code: "xcode_not_selected",
          reason: 'xcrun: error: unable to find utility "simctl", not a developer tool or in PATH',
          xcodeAppFound: true,
          xcodeAppPath: "/Applications/Xcode.app",
        },
        {
          platform: "android",
          available: false,
          code: "android_tools_missing",
          missing: ["platform_tools", "emulator", "cmdline_tools"],
          reason: "Android SDK Platform-Tools are missing from /home/dev/Android/Sdk.",
        },
      ],
    },
  ],
  hostStatuses: {},
  setupTargets: ["xcode_app_store", "xcode", "android_studio", "android_studio_download"],
  devices: [],
  sessions: [],
} as unknown as DeviceServiceState;

/** The Devices tab reads the machine's device state; the fixture has the one above. */
export const useDeviceState = () => ({ loaded: true, state: deviceState });

/** The folder list of a machine needs that machine; the layout only needs its box. */
export function RemoteFolderBrowser({ start }: { readonly start: string }) {
  return (
    <div className="rounded-md border border-border/60 px-3 py-2 text-xs text-muted-foreground">
      {start}
    </div>
  );
}

/** Read by the real tabs' rows; the fixture has no projects, nicknames or overrides. */
export const useProjects = () => [];
export const resolveMachineNickname = (_names: unknown, id: string, label?: string | null) =>
  label ?? id;
export const useMachineNameSources = () => ({ nicknames: {}, labels: new Map() });
export const useKnownMachineSources = () => ({ saved: new Map(), removed: new Set() });
export const useScopedSettingSource = () => "environment";
/** Device hub on, so the Devices tab shows its setup steps. */
const machineSettings = { ...DEFAULT_SERVER_SETTINGS, enableDeviceSupport: true };
export const useScopedSettings = () => machineSettings;
export const formatEnvironmentQueryError = (error: unknown) => String(error);

/** Nothing is sent anywhere: every command fails the way a refused one does. */
const refused = { _tag: "Failure" as const, cause: Cause.fail(new Error("Fixture is read-only")) };
export const useAtomCommand = (command?: unknown) =>
  typeof command === "string" ? baseAtomCommand(command) : async () => refused;
