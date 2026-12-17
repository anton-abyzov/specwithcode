/**
 * A window coming back fires `focus` and `visibilitychange`, focus can flap
 * while windows are rearranged, and more than one source control button can
 * show the same repository. Each asks the machine to run `git status`, so a
 * refresh for one repository on one machine goes out at most once in this
 * interval. Clicks that need a fresh status (opening the menu) do not pass
 * through here (1902).
 */
export const GIT_STATUS_FOCUS_REFRESH_REPEAT_MS = 2_000;

export function createFocusRefreshGate(
  repeatMs: number = GIT_STATUS_FOCUS_REFRESH_REPEAT_MS,
  now: () => number = Date.now,
): (environmentId: string, cwd: string) => boolean {
  const lastAt = new Map<string, number>();
  return (environmentId, cwd) => {
    const key = `${environmentId}\u0000${cwd}`;
    const at = now();
    const last = lastAt.get(key);
    if (last !== undefined && at >= last && at - last < repeatMs) return false;
    lastAt.set(key, at);
    return true;
  };
}

/** Shared by every source control button in this window. */
export const shouldRefreshGitStatusOnFocus = createFocusRefreshGate();
