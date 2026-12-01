/* The viewer's entry point, recorded instead of opened: the fixture shows what the app would open. */
import type { ViewerFileTarget } from "../../../src/viewerOverlayStore";

declare global {
  interface Window {
    __opened?: ViewerFileTarget[];
  }
}

export function openFileInFront(target: ViewerFileTarget): void {
  window.__opened = [...(window.__opened ?? []), target];
  window.dispatchEvent(new CustomEvent("fixture-opened", { detail: target }));
}
