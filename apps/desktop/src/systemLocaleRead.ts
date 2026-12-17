import { coalescedRead, type CoalescedRead } from "./coalescedRead.ts";

/**
 * The renderer formats every date in a transcript with the system locale, and
 * each uncached read is a `sendSync` that blocks its main thread on the main
 * process. Electron reads the OS locale once per app run, so one read lasts
 * until the window regains focus: a locale changed in System Settings happens
 * while another window has focus, and the next read after coming back sees it.
 */
export function systemLocaleRead(input: {
  readonly read: () => unknown;
  readonly focusTarget: Pick<EventTarget, "addEventListener">;
}): CoalescedRead<string | null> {
  const shared = coalescedRead({
    read: () => {
      const result = input.read();
      return typeof result === "string" ? result : null;
    },
    windowMs: Number.POSITIVE_INFINITY,
    now: () => 0,
  });
  input.focusTarget.addEventListener("focus", () => shared.clear());
  return shared;
}
