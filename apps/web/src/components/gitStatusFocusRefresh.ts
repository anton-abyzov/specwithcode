/**
 * A window coming back fires `focus` and `visibilitychange`, focus can flap
 * while windows are rearranged, and more than one source control button can
 * show the same repository. Each asks the machine to run `git status`, so a
 * refresh for one repository on one machine goes out at once, and any further
 * ask within this interval is folded into one trailing refresh at its end: a
 * change made in a terminal just before a quick return still shows. Clicks
 * that need a fresh status (opening the menu) do not pass through here (1902).
 */
export const GIT_STATUS_FOCUS_REFRESH_REPEAT_MS = 2_000;
/**
 * Asks this close to the refresh just sent come from the same event: every
 * button showing the repository hears one focus and asks in the same tick.
 * They share that refresh instead of folding into a trailing one.
 */
export const GIT_STATUS_FOCUS_REFRESH_BURST_MS = 100;

export function createFocusRefreshGate(
  options: {
    readonly repeatMs?: number;
    readonly now?: () => number;
    readonly schedule?: (run: () => void, delayMs: number) => void;
  } = {},
): (environmentId: string, cwd: string, refresh: () => void) => void {
  const repeatMs = options.repeatMs ?? GIT_STATUS_FOCUS_REFRESH_REPEAT_MS;
  const now = options.now ?? Date.now;
  const schedule =
    options.schedule ??
    ((run: () => void, delayMs: number) => {
      setTimeout(run, delayMs);
    });
  const lastAt = new Map<string, number>();
  const trailing = new Set<string>();
  return (environmentId, cwd, refresh) => {
    const key = `${environmentId}\u0000${cwd}`;
    const at = now();
    const last = lastAt.get(key);
    if (last === undefined || at < last || at - last >= repeatMs) {
      lastAt.set(key, at);
      refresh();
      return;
    }
    if (at - last < GIT_STATUS_FOCUS_REFRESH_BURST_MS) return;
    if (trailing.has(key)) return;
    trailing.add(key);
    schedule(
      () => {
        trailing.delete(key);
        lastAt.set(key, now());
        refresh();
      },
      last + repeatMs - at,
    );
  };
}

/** Shared by every source control button in this window. */
export const requestGitStatusFocusRefresh = createFocusRefreshGate();
