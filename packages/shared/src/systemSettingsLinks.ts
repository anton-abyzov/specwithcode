import type { SystemSettingsPane } from "@specweave-studio/contracts";

/**
 * Exact allowlist of macOS System Settings deep links that SpecWithCode opens.
 * Never accept arbitrary `x-apple.systempreferences:` URLs or query anchors from
 * untrusted markdown; every link must resolve to one of these known panes.
 */
export const SYSTEM_SETTINGS_PANE_URLS: Readonly<Record<SystemSettingsPane, string>> = {
  "screen-recording":
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  "full-disk-access":
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles",
  "app-data":
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AppData",
  automation: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
  sharing: "x-apple.systempreferences:com.apple.Sharing-Settings.extension",
};

export interface SystemSettingsLinkDescriptor {
  readonly pane: SystemSettingsPane;
  readonly url: string;
  readonly title: string;
  readonly macPath: string;
}

export const SYSTEM_SETTINGS_PANE_DESCRIPTORS: Readonly<
  Record<SystemSettingsPane, SystemSettingsLinkDescriptor>
> = {
  "screen-recording": {
    pane: "screen-recording",
    url: SYSTEM_SETTINGS_PANE_URLS["screen-recording"],
    title: "Screen Recording",
    macPath: "System Settings > Privacy & Security > Screen & System Audio Recording",
  },
  accessibility: {
    pane: "accessibility",
    url: SYSTEM_SETTINGS_PANE_URLS.accessibility,
    title: "Accessibility",
    macPath: "System Settings > Privacy & Security > Accessibility",
  },
  "full-disk-access": {
    pane: "full-disk-access",
    url: SYSTEM_SETTINGS_PANE_URLS["full-disk-access"],
    title: "Full Disk Access",
    macPath: "System Settings > Privacy & Security > Full Disk Access",
  },
  "app-data": {
    pane: "app-data",
    url: SYSTEM_SETTINGS_PANE_URLS["app-data"],
    title: "App Data",
    macPath: "System Settings > Privacy & Security > Files & Folders",
  },
  automation: {
    pane: "automation",
    url: SYSTEM_SETTINGS_PANE_URLS.automation,
    title: "Automation",
    macPath: "System Settings > Privacy & Security > Automation",
  },
  sharing: {
    pane: "sharing",
    url: SYSTEM_SETTINGS_PANE_URLS.sharing,
    title: "Sharing",
    macPath: "System Settings > General > Sharing",
  },
};

const ALLOWLISTED_URL_TO_DESCRIPTOR = new Map<string, SystemSettingsLinkDescriptor>([
  ...(Object.values(SYSTEM_SETTINGS_PANE_DESCRIPTORS).map((descriptor) => [
    descriptor.url,
    descriptor,
  ]) as Array<[string, SystemSettingsLinkDescriptor]>),
  // Legacy macOS Ventura/Sonoma Sharing pane URLs map to the same canonical pane.
  [
    "x-apple.systempreferences:com.apple.preferences.sharing",
    SYSTEM_SETTINGS_PANE_DESCRIPTORS.sharing,
  ],
  [
    "x-apple.systempreferences:com.apple.preferences.sharing?Services_RemoteLogin",
    SYSTEM_SETTINGS_PANE_DESCRIPTORS.sharing,
  ],
]);

/**
 * Resolves an exact allowlisted `x-apple.systempreferences:` URL to its known
 * pane descriptor. Returns `null` for any unknown pane, extra query parameter,
 * fragment, or non-matching scheme.
 */
export function parseAllowlistedSystemSettingsHref(
  rawHref: string | null | undefined,
): SystemSettingsLinkDescriptor | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed.startsWith("x-apple.systempreferences:")) return null;
  return ALLOWLISTED_URL_TO_DESCRIPTOR.get(trimmed) ?? null;
}
