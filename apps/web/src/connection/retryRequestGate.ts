/**
 * Coalesces requests from pages showing a machine offline (their "Try again"
 * button and a slow timer while the notice shows) to at most one per
 * interval, so notices mounting together ask once. A request inside the
 * interval is delayed to its end, never dropped: a click right after the
 * timer still gets its attempt.
 */
export function createRetryRequestGate(options: {
  readonly intervalMs: number;
  readonly send: () => void;
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, delayMs: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}) {
  const now = options.now ?? Date.now;
  const setTimer =
    options.setTimer ?? ((callback: () => void, delayMs: number) => setTimeout(callback, delayMs));
  const clearTimer =
    options.clearTimer ??
    ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let lastSentAt: number | null = null;
  let timer: unknown = null;
  const send = () => {
    lastSentAt = now();
    options.send();
  };
  return {
    request(): void {
      // One delayed request already covers this one.
      if (timer !== null) return;
      const at = now();
      if (lastSentAt === null || at - lastSentAt >= options.intervalMs) {
        send();
        return;
      }
      timer = setTimer(
        () => {
          timer = null;
          send();
        },
        lastSentAt + options.intervalMs - at,
      );
    },
    dispose(): void {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
