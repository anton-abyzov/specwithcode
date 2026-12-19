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

  if (summary.goalObligations.length > 0) {
    const primary = summary.goalObligations[0]!;
    if (primary.kind === "stopped") {
      return {
        kind: "stopped",
        obligation: primary,
        isGoal: true,
        count: summary.goalObligationCount,
      };
    }
    if (primary.kind === "unknown") {
      return {
        kind: "unknown",
        obligation: primary,
        isGoal: true,
        count: summary.goalObligationCount,
      };
    }
    // Keep unresolved goal work visible across turns, but require current
    // evidence before promoting a goal obligation into Needs you.
    if (primary.needsUserOutput === true && isCurrentReceipt) {
      return {
        kind: "needs_you",
        obligation: primary,
        isGoal: true,
        count: summary.goalObligationCount,
      };
    }
    return {
      kind: "waiting_obligation",
      obligation: primary,
      obligations: summary.goalObligations,
      isGoal: true,
      count: summary.goalObligationCount,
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

  if (summary.obligations.length > 0) {
    const primary = summary.obligations[0]!;
    if (primary.kind === "stopped") {
      return {
        kind: "stopped",
        obligation: primary,
        isGoal: false,
        count: summary.obligationCount,
      };
    }
    if (primary.kind === "unknown") {
      return {
        kind: "unknown",
        obligation: primary,
        isGoal: false,
        count: summary.obligationCount,
      };
    }
    if (primary.needsUserOutput === true) {
      return {
        kind: "needs_you",
        obligation: primary,
        isGoal: false,
        count: summary.obligationCount,
      };
    }
    return {
      kind: "waiting_obligation",
      obligation: primary,
      obligations: summary.obligations,
      isGoal: false,
      count: summary.obligationCount,
    };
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
