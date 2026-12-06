/**
 * The quick pop-up's shortcut rules (1678): what a saved chord registers as, and what a
 * desktop that cannot register one says instead.
 */
import type { ClientSettings, SnapShotKeyChord } from "@specweave-studio/contracts";

import { toElectronAccelerator } from "../snapShot/snapShot.ts";

export const QUICK_ASK_WAYLAND_MESSAGE =
  "No shortcut is active. A Wayland session gives an app no shortcut that works in every app. Open Quick ask from the app menu or the tray icon.";
export const QUICK_ASK_NO_SHORTCUT_MESSAGE = "No shortcut is active.";

/** The accelerator a saved chord registers, or null when it has no modifier to hold. */
export function quickAskAccelerator(shortcut: SnapShotKeyChord): string | null {
  const modifiers = [shortcut.modKey, shortcut.metaKey, shortcut.ctrlKey, shortcut.altKey].filter(
    Boolean,
  ).length;
  // Shift alone with a key is ordinary typing.
  if (modifiers === 0) return null;
  return toElectronAccelerator(shortcut);
}

/** The fields that decide the shortcut; a change in any other setting leaves it registered. */
export function quickAskShortcutKey(settings: ClientSettings): string {
  return `${settings.quickAskEnabled ? "on" : "off"}:${quickAskAccelerator(settings.quickAskShortcut) ?? ""}`;
}
