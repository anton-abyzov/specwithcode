/**
 * A window coming back fires `visibilitychange` and `focus` close together,
 * and focus can flap while windows are rearranged. One check of the open
 * composers covers every trigger within this interval (1902).
 */
export const OPEN_COMPOSER_RECHECK_MS = 2_000;
/** The longest the check waits for the page to go idle after the window comes back. */
export const OPEN_COMPOSER_RECHECK_IDLE_TIMEOUT_MS = 500;

function whenPageIdle(run: () => void): void {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: OPEN_COMPOSER_RECHECK_IDLE_TIMEOUT_MS });
  } else {
    setTimeout(run, 0);
  }
}

/**
 * Returns a trigger that runs `run` once the page is idle, merging triggers
 * that arrive while one waits and dropping those within `minIntervalMs` of the
 * last run. A send never waits on this: it asks the host itself
 * (`durableThreadDraftSentElsewhere`), and an edit made while a check runs wins.
 */
export function createOpenComposerRecheck(options: {
  readonly run: () => void;
  readonly now?: () => number;
  readonly whenIdle?: (run: () => void) => void;
  readonly minIntervalMs?: number;
}): () => boolean {
  const now = options.now ?? Date.now;
  const whenIdle = options.whenIdle ?? whenPageIdle;
  const minIntervalMs = options.minIntervalMs ?? OPEN_COMPOSER_RECHECK_MS;
  let lastRunAt: number | null = null;
  let waiting = false;
  return () => {
    if (waiting) return false;
    const at = now();
    if (lastRunAt !== null && at >= lastRunAt && at - lastRunAt < minIntervalMs) return false;
    waiting = true;
    whenIdle(() => {
      waiting = false;
      lastRunAt = now();
      options.run();
    });
    return true;
  };
}
