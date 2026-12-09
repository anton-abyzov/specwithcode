import { SYSTEM_SETTINGS_PANE_URLS } from "@specweave-studio/shared/systemSettingsLinks";

export const MAC_PERMISSION_SETTINGS_URLS = {
  "screen-recording": SYSTEM_SETTINGS_PANE_URLS["screen-recording"],
  accessibility: SYSTEM_SETTINGS_PANE_URLS.accessibility,
  "full-disk-access": SYSTEM_SETTINGS_PANE_URLS["full-disk-access"],
  "app-data": SYSTEM_SETTINGS_PANE_URLS["app-data"],
  automation: SYSTEM_SETTINGS_PANE_URLS.automation,
};

export type MacPermission = keyof typeof MAC_PERMISSION_SETTINGS_URLS;

export function isMacPermission(pane: string): pane is MacPermission {
  return Object.prototype.hasOwnProperty.call(MAC_PERMISSION_SETTINGS_URLS, pane);
}

export const MAC_PERMISSION_TITLES: Record<MacPermission, string> = {
  "screen-recording": "Screen Recording",
  accessibility: "Accessibility",
  "full-disk-access": "Full Disk Access",
  "app-data": "App Data",
  automation: "Automation",
};

/**
 * Panes whose list takes a dragged item. Automation has no "+" and no drop
 * target: its rows appear only after macOS's own prompt, then the user turns
 * the switch on, so the helper shows an instruction there instead.
 */
export const MAC_PERMISSION_ACCEPTS_DRAG: Record<MacPermission, boolean> = {
  "screen-recording": true,
  accessibility: true,
  "full-disk-access": true,
  "app-data": true,
  automation: false,
};
