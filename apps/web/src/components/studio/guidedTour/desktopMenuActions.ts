/**
 * Desktop menu actions arrive over IPC, so the tour's key handler never sees their shortcuts.
 * While the tour is open a menu item does nothing (1486 AC-04). An action that can also come from
 * outside the window, the tray's Away items and a screen sharing notice, ends the tour first.
 */
import {
  DESKTOP_AWAY_BACK_ACTION,
  DESKTOP_AWAY_START_ACTION,
  type DesktopBridge,
} from "@specweave-studio/contracts";

import { getGuidedTourState, leaveGuidedTour } from "./guidedTourStore";

const FROM_OUTSIDE: ReadonlySet<string> = new Set([
  DESKTOP_AWAY_START_ACTION,
  DESKTOP_AWAY_BACK_ACTION,
  "open-screen-share-settings",
  "open-jarvis-preferences",
  "open-appearance-settings",
]);

export function onDesktopMenuAction(
  bridge: Pick<DesktopBridge, "onMenuAction"> | undefined,
  listener: (action: string) => void,
): (() => void) | undefined {
  if (typeof bridge?.onMenuAction !== "function") return undefined;
  return bridge.onMenuAction((action) => {
    if (getGuidedTourState().open) {
      if (!FROM_OUTSIDE.has(action)) return;
      leaveGuidedTour();
    }
    listener(action);
  });
}
