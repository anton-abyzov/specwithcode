/**
 * A page in a frame keeps every key pressed in it, so the window around it
 * never sees Escape. A frame that runs the app's code posts this notification
 * for an Escape nothing in it used: an agent's HTML render (its bootstrap), a
 * project HTML file (the locked link script) and the whiteboard editor.
 */
export const FRAME_ESCAPE_METHOD = "ui/notifications/report-escape";

/**
 * Set on a frame whose own host answers its Escape report (`HtmlRenderDocument`
 * with `onEscape`), so the viewer or reader around it does not answer it too.
 */
export const FRAME_ESCAPE_OWN_ATTRIBUTE = "data-frame-escape-own";

/**
 * Set on a frame that cannot report: Chromium's PDF viewer, which keeps every
 * key from the page and runs none of the app's code. The desktop window sends
 * each plain Escape instead (`desktopBridge.onFrameEscape`), answered only while
 * focus is in such a frame, where the page never saw the key.
 */
export const FRAME_ESCAPE_SHELL_ATTRIBUTE = "data-frame-escape-shell";

/** The focused frame inside `container` that only the desktop window reports for, or null. */
export function shellFrameEscape(container: Element | null): HTMLIFrameElement | null {
  const frame = document.activeElement;
  if (!(frame instanceof HTMLIFrameElement) || !frame.hasAttribute(FRAME_ESCAPE_SHELL_ATTRIBUTE)) {
    return null;
  }
  return container !== null && container.contains(frame) ? frame : null;
}

export function isFrameEscapeReport(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const message = data as { readonly jsonrpc?: unknown; readonly method?: unknown };
  return message.jsonrpc === "2.0" && message.method === FRAME_ESCAPE_METHOD;
}

/**
 * The frame inside `container` that reported an unused Escape while it had
 * focus, or null. A frame that is not focused, not inside, or whose own host
 * answers the report is not one: only the page the reader is using closes.
 */
export function reportedFrameEscape(
  event: MessageEvent,
  container: Element | null,
): HTMLIFrameElement | null {
  const frame = document.activeElement;
  if (!(frame instanceof HTMLIFrameElement)) return null;
  if (event.source === null || event.source !== frame.contentWindow) return null;
  if (container === null || !container.contains(frame)) return null;
  if (frame.hasAttribute(FRAME_ESCAPE_OWN_ATTRIBUTE)) return null;
  return isFrameEscapeReport(event.data) ? frame : null;
}
