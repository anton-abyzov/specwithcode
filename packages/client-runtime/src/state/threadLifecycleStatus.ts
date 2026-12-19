import type {
  LifecycleGateName,
  ThreadLifecycleObligationSummary,
  ThreadLifecyclePendingGateSummary,
  ThreadLifecycleSummary,
} from "@specweave-studio/contracts";

import type { EnvironmentThreadShell } from "./models.ts";

const LIFECYCLE_THREAD_REF_PATTERN = /\b(?:mcp|thread|project-coordinator):[A-Za-z0-9._:-]+/gu;
export const GATE_LABELS: Record<LifecycleGateName, string> = {
  push: "Push",
  merge: "Merge",
  deployment: "Deployment",
  deliverable: "Deliverable",
  verification: "Verification",
};

/** Extracts referenced thread IDs (`mcp:...`, `thread:...`, `project-coordinator:...`) from recorded obligation fields. */
export function extractLifecycleThreadRefs(text: string | null | undefined): readonly string[] {
  if (!text) return [];
  const matches = text.match(LIFECYCLE_THREAD_REF_PATTERN);
  if (!matches) return [];
  const unique: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:)]+$/u, "");
    if (cleaned.length > 0 && !unique.includes(cleaned)) unique.push(cleaned);
  }
  return unique;
}

export type LifecycleSummaryEvaluation =
  | {
      readonly kind: "needs_you" | "stopped" | "unknown";
      readonly obligation: ThreadLifecycleObligationSummary;
      readonly obligations: readonly ThreadLifecycleObligationSummary[];
      readonly isGoal: boolean;
      readonly count: number;
    }
  | {
      readonly kind: "waiting_obligation";
      readonly obligation: ThreadLifecycleObligationSummary;
      readonly obligations: readonly ThreadLifecycleObligationSummary[];
      readonly isGoal: boolean;
      readonly count: number;
    }
  | {
      readonly kind: "waiting_gate";
      readonly gate: ThreadLifecyclePendingGateSummary;
      readonly count: number;
      readonly reportedBy: string;
    }
  | { readonly kind: "expired"; readonly summary: ThreadLifecycleSummary }
  | { readonly kind: "superseded"; readonly summary: ThreadLifecycleSummary }
  | { readonly kind: "scoped_ready"; readonly summary: ThreadLifecycleSummary }
  | { readonly kind: "verified_unsettled"; readonly summary: ThreadLifecycleSummary };

export function evaluateLifecycleSummary(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "lifecycleSummary"> & {
    readonly source?: EnvironmentThreadShell["source"] | null | undefined;
  },
  nowMs: number,
): LifecycleSummaryEvaluation | null {
  const summary = thread.lifecycleSummary ?? thread.source?.lifecycleSummary ?? null;
  if (summary == null) return null;

  const latestCompleted = thread.latestRun !== null && thread.latestRun.status === "completed";
  const expectedRevision = summary.threadLifecycleRevision ?? thread.latestRun?.runId;
  const matchesCurrentRun =
    latestCompleted &&
    summary.runId === thread.latestRun!.runId &&
    summary.acceptanceRevision === expectedRevision;
  const requestedMs = Date.parse(summary.requestedAt);
  const recordedMs = Date.parse(summary.recordedAt);
  const validUntilMs = Date.parse(summary.validUntil);
  const hasCurrentWindow =
    [requestedMs, recordedMs, validUntilMs, nowMs].every(Number.isFinite) &&
    recordedMs >= requestedMs &&
    recordedMs <= nowMs &&
    validUntilMs > nowMs &&
    validUntilMs > recordedMs;
  const isCurrentReceipt = matchesCurrentRun && hasCurrentWindow;

  // Keep unresolved goal work visible across turns, and when the latest receipt
  // is current combine both goal and turn obligations so a pending operational
  // goal never hides a concrete current-turn user action or stop hold.
  const activeGoalObligations = summary.goalObligations;
  const activeReceiptObligations = isCurrentReceipt ? summary.obligations : [];
  if (activeGoalObligations.length > 0 || activeReceiptObligations.length > 0) {
    const receiptEntries = activeReceiptObligations.map((obligation) => ({
      obligation,
      isGoal: false,
    }));
    const goalEntries = activeGoalObligations.map((obligation) => ({
      obligation,
      isGoal: true,
    }));
    const prioritizedEntries = [...receiptEntries, ...goalEntries];
    const allObligations = [...activeGoalObligations, ...activeReceiptObligations];
    const totalCount =
      summary.goalObligationCount + (isCurrentReceipt ? summary.obligationCount : 0);

    const stoppedEntry = prioritizedEntries.find((entry) => entry.obligation.kind === "stopped");
    if (stoppedEntry) {
      return {
        kind: "stopped",
        obligation: stoppedEntry.obligation,
        obligations: allObligations,
        isGoal: stoppedEntry.isGoal,
        count: totalCount,
      };
    }
    // Require current evidence before promoting any obligation into Needs you.
    if (isCurrentReceipt) {
      const needsYouEntry = prioritizedEntries.find(
        (entry) => entry.obligation.needsUserOutput === true,
      );
      if (needsYouEntry) {
        return {
          kind: "needs_you",
          obligation: needsYouEntry.obligation,
          obligations: allObligations,
          isGoal: needsYouEntry.isGoal,
          count: totalCount,
        };
      }
    }
    const unknownEntry = prioritizedEntries.find((entry) => entry.obligation.kind === "unknown");
    if (unknownEntry) {
      return {
        kind: "unknown",
        obligation: unknownEntry.obligation,
        obligations: allObligations,
        isGoal: unknownEntry.isGoal,
        count: totalCount,
      };
    }
    const primaryEntry = goalEntries[0] ?? receiptEntries[0]!;
    return {
      kind: "waiting_obligation",
      obligation: primaryEntry.obligation,
      obligations: allObligations,
      isGoal: primaryEntry.isGoal,
      count: totalCount,
    };
  }

  if (!latestCompleted) {
    return null;
  }

  if (!matchesCurrentRun) {
    return { kind: "superseded", summary };
  }

  if (!hasCurrentWindow) {
    return { kind: "expired", summary };
  }

  if (summary.pendingGates.length > 0) {
    return {
      kind: "waiting_gate",
      gate: summary.pendingGates[0]!,
      count: summary.pendingGates.length,
      reportedBy: summary.reportedBy,
    };
  }

  if (summary.scopedDeploymentExempt === true) {
    return { kind: "scoped_ready", summary };
  }

  return { kind: "verified_unsettled", summary };
}

export function formatObligationDetail(obligation: ThreadLifecycleObligationSummary): string {
  return `${obligation.reason} Owner: ${obligation.owner}. Next: ${obligation.nextEvent}.`;
}

export function formatObligationWaitLabel(
  obligation: ThreadLifecycleObligationSummary,
  count: number,
): string {
  const suffix = count > 1 ? ` (+${count - 1} more)` : "";
  const reason =
    obligation.reason.length > 90
      ? `${obligation.reason.slice(0, 89).trimEnd()}…`
      : obligation.reason;
  return `Waiting (${obligation.owner}): ${reason}${suffix}`;
}

export function isThreadPaused(
  thread: Pick<EnvironmentThreadShell, "snoozedUntil"> & {
    readonly goal?: EnvironmentThreadShell["goal"] | undefined;
  },
  nowMs: number,
): boolean {
  if (thread.goal?.status === "paused") return true;
  if (!thread.snoozedUntil) return false;
  const untilMs = Date.parse(thread.snoozedUntil);
  return Number.isFinite(untilMs) && untilMs > nowMs;
}
