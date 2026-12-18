import { reportsToParentAgent } from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { isSoleNoBlockerText, reportWaitReason } from "@specweave-studio/shared/reportDocument";

type DecisionThread = Pick<
  EnvironmentThreadShell,
  "reportedBlocker" | "archivedAt" | "settledOverride" | "lineage" | "source"
>;

/**
 * The decision a thread still waits on the person for, for the notice above
 * its composer. Unlike a row's "Reply needed", it is shown while a later turn
 * runs: a message that arrives at a waiting thread runs, and the decision
 * stays in view until a report settles it or the person dismisses it. A wait
 * on something else, a resolved or archived thread, and a report that goes to
 * a parent agent show nothing.
 */
export function threadOpenDecision(thread: DecisionThread | null | undefined): string | null {
  const blocker = thread?.reportedBlocker?.trim();
  if (!thread || !blocker || isSoleNoBlockerText(blocker)) return null;
  if (thread.archivedAt != null || thread.settledOverride === "settled") return null;
  if (reportsToParentAgent(thread) || reportWaitReason(blocker) !== null) return null;
  return blocker;
}
