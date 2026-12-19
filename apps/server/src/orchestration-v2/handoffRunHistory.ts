import type { OrchestrationV2Run, RunId } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

// Queued runs get their ordinals when submitted. A start-immediately run can
// execute between two queued runs. The ordinal range is only a recovery hint.
export function executedHistory(runs: readonly OrchestrationV2Run[], current?: RunId) {
  const at = (r: OrchestrationV2Run) =>
    DateTime.toEpochMillis(r.completedAt ?? r.startedAt ?? r.requestedAt);
  return runs
    .filter(
      (r) =>
        r.id !== current &&
        (r.status === "completed" || r.status === "interrupted" || r.status === "failed"),
    )
    .sort((a, b) => at(a) - at(b) || a.ordinal - b.ordinal);
}

export function historyAfter(
  history: readonly OrchestrationV2Run[],
  delivered?: OrchestrationV2Run,
) {
  return delivered === undefined
    ? history
    : history.slice(history.findIndex((r) => r.id === delivered.id) + 1);
}

export function historyRange(history: readonly OrchestrationV2Run[]) {
  let from = history[0]?.ordinal ?? 1;
  let to = from;
  for (const run of history) {
    from = Math.min(from, run.ordinal);
    to = Math.max(to, run.ordinal);
  }
  return { from, to };
}
