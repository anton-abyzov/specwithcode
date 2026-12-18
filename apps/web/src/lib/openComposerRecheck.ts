/**
 * A window coming back fires `visibilitychange` and `focus` close together,
 * and focus can flap while windows are rearranged. One check of the open
 * composers covers every trigger within this interval (1902).
 */
export const OPEN_COMPOSER_RECHECK_MS = 2_000;
/** The longest the check waits for the page to go idle after the window comes back. */
export const OPEN_COMPOSER_RECHECK_IDLE_TIMEOUT_MS = 500;
/**
 * A trigger this soon after a check is the same window return: `focus` lands
 * a few milliseconds after `visibilitychange`, sometimes after its check ran.
 */
export const OPEN_COMPOSER_RECHECK_BURST_MS = 100;

function whenPageIdle(run: () => void): void {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: OPEN_COMPOSER_RECHECK_IDLE_TIMEOUT_MS });
  } else {
    setTimeout(run, 0);
  }
}

/**
 * Returns a trigger that runs `run` once the page is idle. Triggers that
 * arrive while one waits join it. Triggers within `minIntervalMs` of the last
 * run fold into one trailing run at the end of the interval, so a draft sent
 * from another window just before a quick return is still noticed. A send
 * never waits on this: it asks the host itself
 * (`durableThreadDraftSentElsewhere`), and an edit made while a check runs wins.
 */
export function createOpenComposerRecheck(options: {
  readonly run: () => void;
  readonly now?: () => number;
  readonly whenIdle?: (run: () => void) => void;
  readonly schedule?: (run: () => void, delayMs: number) => void;
  readonly minIntervalMs?: number;
}): () => void {
  const now = options.now ?? Date.now;
  const whenIdle = options.whenIdle ?? whenPageIdle;
  const schedule =
    options.schedule ??
    ((run: () => void, delayMs: number) => {
      setTimeout(run, delayMs);
    });
  const minIntervalMs = options.minIntervalMs ?? OPEN_COMPOSER_RECHECK_MS;
  let lastRunAt: number | null = null;
  let waiting = false;
  const runWhenIdle = () => {
    waiting = true;
    whenIdle(() => {
      waiting = false;
      lastRunAt = now();
      options.run();
    });
  };
  return () => {
    if (waiting) return;
    const at = now();
    if (lastRunAt !== null && at >= lastRunAt && at - lastRunAt < minIntervalMs) {
      if (at - lastRunAt < OPEN_COMPOSER_RECHECK_BURST_MS) return;
      waiting = true;
      schedule(runWhenIdle, lastRunAt + minIntervalMs - at);
      return;
    }
    runWhenIdle();
  };
}
