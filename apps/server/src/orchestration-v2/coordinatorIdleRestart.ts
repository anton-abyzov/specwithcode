/**
 * A project coordinator that wakes after its prompt cache lapsed starts a
 * fresh native session instead of resuming. Resuming re-writes its whole
 * context into the cache (often 200K tokens or more) on the first request;
 * a fresh session reads the project context the coordinator gets every
 * turn (role, goal, memory) plus the thread's capped summary handoff
 * (`full_thread_summary`, at most the handoff token cap). Only Claude,
 * whose cache Persi asks to keep for an hour, and only when the old
 * session has no native work still reporting into it.
 *
 * @module coordinatorIdleRestart
 */

/** Claude's 1-hour prompt cache; past it a resume writes the whole context again. */
export const COORDINATOR_IDLE_RESTART_AFTER_MS = 60 * 60_000;

/** Below this a cold resume is cheap enough to keep the full history. */
export const COORDINATOR_IDLE_RESTART_MIN_TOKENS = 100_000;

export interface CoordinatorIdleRestartInput {
  readonly isCoordinator: boolean | undefined;
  /** An ordinary idle return that can rebuild from a full thread handoff. */
  readonly fallbackReturn?: boolean;
  readonly driver: string;
  /** The native session's latest measured context and when its last request ran. */
  readonly usage: { readonly usedTokens: number; readonly reportedAt: string } | null | undefined;
  /** Background tasks and native subagents still reporting into the old session. */
  readonly pendingNativeWork: number;
  /**
   * Output the old native session holds that no turn has delivered yet: this
   * turn or a queued one is a provider-buffered wake (a background task that
   * finished while the thread was idle), or the adapter still buffers one.
   * Replacing the session would drop it.
   */
  readonly undeliveredNativeOutput: boolean;
  readonly nowMs: number;
}

/** Whether this turn should start the coordinator in a fresh native session. */
export function coordinatorIdleRestart(input: CoordinatorIdleRestartInput): boolean {
  if ((input.isCoordinator !== true && !input.fallbackReturn) || input.driver !== "claudeAgent")
    return false;
  if (input.pendingNativeWork > 0 || input.undeliveredNativeOutput) return false;
  const usage = input.usage;
  if (usage === null || usage === undefined) return false;
  if (!Number.isFinite(usage.usedTokens) || usage.usedTokens < COORDINATOR_IDLE_RESTART_MIN_TOKENS)
    return false;
  const lastRequestAt = Date.parse(usage.reportedAt);
  if (!Number.isFinite(lastRequestAt)) return false;
  return input.nowMs - lastRequestAt >= COORDINATOR_IDLE_RESTART_AFTER_MS;
}
