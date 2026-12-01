import type { DesktopBridge } from "@specweave-studio/contracts";

import { onDesktopMenuAction } from "../components/studio/guidedTour/desktopMenuActions";

export const DESKTOP_PASTE_AS_TEXT_EVENT = "specweave-studio:paste-as-text";

/** Arm composer paste handling before Electron delivers the native clipboard event. */
export function installDesktopPasteAsText(
  bridge: Pick<DesktopBridge, "onMenuAction" | "pasteAsText"> | undefined,
  target: EventTarget,
): (() => void) | undefined {
  return onDesktopMenuAction(bridge, (action) => {
    if (action !== "paste-as-text") return;
    target.dispatchEvent(new Event(DESKTOP_PASTE_AS_TEXT_EVENT));
    void bridge?.pasteAsText?.();
  });
}
