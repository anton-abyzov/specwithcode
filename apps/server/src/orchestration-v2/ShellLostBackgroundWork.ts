import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
  OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";

/** Run statuses that mean something will still run the thread. */
const BUSY_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

/**
 * The shell's `lostBackgroundWork`: labels of the background work the
 * thread's newest run lost to a restart or update, while nothing has run or
 * waits to run since. The list query computes the same from the newest run's
 * row (`lost_background_work_json`); keep the two in step.
 */
export function lostBackgroundWorkField(input: {
  readonly thread: Pick<OrchestrationV2AppThread, "archivedAt" | "deletedAt">;
  /** Labels of the newest run's lost work, or null when another run is queued or active. */
  readonly labels: ReadonlyArray<string> | null;
}): Pick<OrchestrationV2ThreadShell, "lostBackgroundWork"> {
  if (input.thread.archivedAt !== null || input.thread.deletedAt !== null) return {};
  return input.labels === null || input.labels.length === 0
    ? {}
    : { lostBackgroundWork: [...input.labels] };
}

/** The projection side: the highest-ordinal run of any status, and no busy run. */
export function lostBackgroundWorkLabels(
  runs: ReadonlyArray<
    Pick<OrchestrationV2Run, "ordinal" | "status" | "restartCancelledBackgroundWork">
  >,
): ReadonlyArray<string> | null {
  if (runs.some((run) => BUSY_RUN_STATUSES.has(run.status))) return null;
  const latest = runs.reduce<(typeof runs)[number] | undefined>(
    (found, run) => (found === undefined || run.ordinal > found.ordinal ? run : found),
    undefined,
  );
  return latest?.restartCancelledBackgroundWork?.map((work) => work.label) ?? null;
}
