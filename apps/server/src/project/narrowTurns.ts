/**
 * Which runs started with the no-shell policy (1687 AC-05), kept in memory.
 * The policy is fixed when a turn starts: turning narrow mode on mid-turn
 * leaves that turn's shell in place until the next one. All-projects reach
 * (AC-06, AC-08) is therefore granted only to a run recorded here as narrow,
 * never from the live setting alone. Lost on restart, which fails closed:
 * an unrecorded run gets no reach until its next turn starts.
 */
const MAX_RUNS = 2_048;

const narrowRuns = new Map<string, boolean>();

const key = (threadId: string, runId: string) => `${threadId}\u0000${runId}`;

export function noteTurnPolicy(threadId: string, runId: string, noShell: boolean): void {
  const id = key(threadId, runId);
  narrowRuns.delete(id);
  narrowRuns.set(id, noShell);
  while (narrowRuns.size > MAX_RUNS) {
    const oldest = narrowRuns.keys().next().value;
    if (oldest === undefined) break;
    narrowRuns.delete(oldest);
  }
}

/** True only when `runId` of `threadId` started with the no-shell policy. */
export function turnStartedNarrow(threadId: string, runId: string | null | undefined): boolean {
  if (runId === null || runId === undefined) return false;
  return narrowRuns.get(key(threadId, runId)) === true;
}

/**
 * A turn that drains output a live provider process already produced (a
 * background result waking it). It keeps that process and its policy, so it
 * is never recorded as narrow.
 */
export function isProviderContinuationMessage(message: {
  readonly createdBy: string;
  readonly creationSource?: string | undefined;
}): boolean {
  return message.createdBy === "agent" && message.creationSource === "provider";
}

/** Tests only. */
export function clearNarrowTurns(): void {
  narrowRuns.clear();
}
