/**
 * Canonical cross-surface thread status engine and cycle-safe multi-hop
 * dependency graph. One pure rule set shared by ThreadsPane, Board, Sidebar,
 * Overview, Chat banners, and Mobile so every surface agrees on whether a
 * thread needs the user, is actively working, is waiting on other threads or
 * external dependencies, is offline, is idle (and why), or is resolved.
 */
import { isOrchestrationV2WorkActive } from "@specweave-studio/contracts";
import type { EnvironmentId, ThreadId, ThreadPullRequestLink } from "@specweave-studio/contracts";
import { classifyProjectActions } from "@specweave-studio/shared/projectAttention";
import { isNoBlockerText, reportWaitReason } from "@specweave-studio/shared/reportDocument";

import {
  subagentExecutionStatus,
  threadAwaitingPerson,
  threadRunHealth,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "./models.ts";
import {
  observeProjectThread,
  reportsToParentAgent,
  subagentQuestionWait,
  threadBackgroundWait,
  threadDependencyWait,
  type AttentionRoot,
} from "./projectAttention.ts";
import { threadLostWork, type ThreadDelegationState } from "./threadDelegation.ts";
import {
  evaluateLifecycleSummary,
  extractLifecycleThreadRefs,
  formatObligationDetail,
  formatObligationWaitLabel,
  GATE_LABELS,
  isThreadPaused,
} from "./threadLifecycleStatus.ts";

export {
  evaluateLifecycleSummary,
  extractLifecycleThreadRefs,
  formatObligationDetail,
  formatObligationWaitLabel,
  GATE_LABELS,
  isThreadPaused,
} from "./threadLifecycleStatus.ts";

export const CANONICAL_THREAD_STATES = [
  "needs_you",
  "working",
  "waiting",
  "failed",
  "stopped",
  "planned",
  "paused",
  "unknown",
  "finished",
  "resolved",
] as const;

export type CanonicalThreadState = (typeof CANONICAL_THREAD_STATES)[number];

export const CANONICAL_THREAD_GROUPS = [
  "Needs you",
  "Working",
  "Waiting",
  "Failed",
  "Stopped",
  "Planned",
  "Unknown",
  "Finished",
  "Resolved",
] as const;

export type CanonicalThreadGroup = (typeof CANONICAL_THREAD_GROUPS)[number];

export function canonicalStateToGroup(state: CanonicalThreadState): CanonicalThreadGroup {
  switch (state) {
    case "needs_you":
      return "Needs you";
    case "working":
      return "Working";
    case "waiting":
      return "Waiting";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    case "planned":
    case "paused":
      return "Planned";
    case "unknown":
      return "Unknown";
    case "finished":
      return "Finished";
    case "resolved":
      return "Resolved";
  }
}

export type IdleReasonKind =
  | "failed"
  | "limited"
  | "stalled"
  | "held"
  | "stopped"
  | "planned"
  | "paused"
  | "unknown"
  | "expired_receipt"
  | "superseded_receipt"
  | "ready_to_resolve"
  | "unread_results"
  | "unverified_finished"
  | "quiet";

export interface IdleReasonDetail {
  readonly kind: IdleReasonKind;
  /** Short badge/status copy shown on the row. */
  readonly label: string;
  /** Longer tooltip/hover explanation when available. */
  readonly detail: string | null;
  /** True when the failure message indicates an OOM/RAM crash. */
  readonly isOom?: boolean;
}

export type DependencyEdgeKind =
  | "subagent"
  | "thread_wait"
  | "workflow"
  | "background_task"
  | "pr_watch"
  | "external_wait";

export type DependencyNodeStatus =
  | "working"
  | "waiting"
  | "needs_you"
  | "failed"
  | "stalled"
  | "stopped"
  | "completed"
  | "unknown";

export interface ThreadDependencyNode {
  readonly key: string;
  readonly kind: DependencyEdgeKind;
  readonly label: string;
  readonly status: DependencyNodeStatus;
  readonly depth: number;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly parentKey: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly detail: string | null;
}

export interface ThreadDependencySummary {
  /** All discovered dependencies below this thread, in DFS order, cycle-safe. */
  readonly nodes: readonly ThreadDependencyNode[];
  /** Currently active/waiting/stalled/needs-you dependencies holding this thread. */
  readonly activeNodes: readonly ThreadDependencyNode[];
  /** Representative multi-hop chain for compact inline display (e.g. [Worker B, Subagent C]). */
  readonly primaryChain: readonly ThreadDependencyNode[];
  /** Count of live dependencies (excluding completed/stopped/failed ones). */
  readonly activeCount: number;
  /** Concise summary label naming the active dependency chain, or null if none. */
  readonly summaryLabel: string | null;
}

export interface CanonicalThreadStatusInput {
  readonly thread: EnvironmentThreadShell;
  readonly hostOffline?: boolean | undefined;
  readonly lead?: EnvironmentThreadShell | undefined;
  readonly coordinatorThreadId?: string | null | undefined;
  readonly attentionRoot?: AttentionRoot | undefined;
  readonly delegation?: ThreadDelegationState | undefined;
  readonly runningSubagents?: number | undefined;
  readonly dependencies?: ThreadDependencySummary | undefined;
  /** Clock timestamp for evaluating snooze and receipt freshness (defaults to Date.now()). */
  readonly nowMs?: number | undefined;
}

export interface CanonicalThreadStatus {
  readonly state: CanonicalThreadState;
  readonly group: CanonicalThreadGroup;
  /** Concise human-readable status label shared across Threads, Board, Sidebar, Overview, and Mobile. */
  readonly label: string;
  /** Longer tooltip/hover explanation when available. */
  readonly detail: string | null;
  /** Recorded owner for an open obligation or pending gate, if any. */
  readonly owner: string | null;
  /** Recorded root cause / reason for an open obligation or pending gate, if any. */
  readonly rootCause: string | null;
  /** True when finished with verified/merged/all-done/scoped-exempt evidence ready for explicit Resolve. */
  readonly readyToResolve: boolean;
  /** Non-null for non-working states carrying a structured reason/detail badge. */
  readonly idleReason: IdleReasonDetail | null;
  /** Non-null when waiting (or working with dependencies), naming the primary dependency wait. */
  readonly waitLabel: string | null;
  /** True when the thread's own run is actively generating/executing (not merely waiting). */
  readonly ownWorking: boolean;
  /** True when the thread waits on another thread, subagent, workflow, CI, PR watch, or recorded obligation. */
  readonly waitingOnDependencies: boolean;
}

const MAX_DEPENDENCY_DEPTH = 8;

const EXPLICIT_OOM_PATTERN =
  /\b(?:ENOMEM|OOM(?:Killed)?|out of memory|exit(?:ed with)? code 137|heap out of memory|(?:heap|memory|js|v8|wasm)\s+allocation failed|memory limit(?: exceeded)?)\b/iu;
const OOM_CONTEXT_TERM =
  /(?:\boom(?:[-_\s]?kill(?:er|ed)?)?\b|\b(?:out of|insufficient|low|exhausted|exceeded)\s+(?:memory|ram|heap)\b|\b(?:memory|ram|heap)\s+(?:exhausted|exceeded|limit|pressure|shortage|full|cap|killer)\b|\bcgroup\b.*\b(?:memory|oom)\b)/iu;
const SIGKILL_PATTERN = /\b(?:SIGKILL|killed by signal 9|signal 9)\b/iu;
const TIMEOUT_ERROR_PATTERN = /\b(?:timeout|timed out|deadline exceeded)\b/iu;

/** True when a provider/runtime error message indicates an out-of-memory / RAM crash. */
export function detectOomFailure(lastError: string | null | undefined): boolean {
  if (typeof lastError !== "string") return false;
  if (EXPLICIT_OOM_PATTERN.test(lastError)) return true;
  return (
    SIGKILL_PATTERN.test(lastError) &&
    OOM_CONTEXT_TERM.test(lastError) &&
    !TIMEOUT_ERROR_PATTERN.test(lastError)
  );
}

/**
 * Concise, human-readable failure reason for tooltips and error cues.
 * Surfaces expired sign-in and out-of-memory crashes clearly.
 */
export function formatRunFailureReason(lastError: string | null | undefined): string | null {
  const text = lastError?.replace(/\s+/gu, " ").trim();
  if (!text) return null;
  if (/token_expired|token is expired|401 Unauthorized/iu.test(text))
    return "The provider's sign-in expired. Sign in again on that machine.";
  if (detectOomFailure(text))
    return "Out of memory (RAM limit). Close unused sessions or retry on a machine with more memory.";
  const sentence = text.replace(/^Provider error after \d+\/\d+ retries:\s*/iu, "");
  return sentence.length > 140 ? `${sentence.slice(0, 139).trimEnd()}…` : sentence;
}

/** True when the thread's latest run was explicitly stopped/cancelled/interrupted and is not active. */
export function isThreadStopped(
  thread: Pick<EnvironmentThreadShell, "runtime" | "latestRun">,
): boolean {
  if (threadRuntimeIsActive(thread.runtime)) return false;
  if (thread.runtime?.status === "failed") return false;
  const status = thread.latestRun?.status ?? thread.runtime?.status;
  return status === "cancelled" || status === "interrupted";
}

/** True when a thread has a held queue and is not actively running its own turn. */
function isThreadHeldIdle(
  thread: Pick<EnvironmentThreadShell, "runtime"> & {
    readonly heldQueuedCount?: EnvironmentThreadShell["heldQueuedCount"] | undefined;
  },
): boolean {
  if ((thread.heldQueuedCount ?? 0) <= 0) return false;
  return !(threadRuntimeIsActive(thread.runtime) && thread.runtime?.status !== "waiting");
}

/** Active PR watches on an open, non-failed, non-stopped, non-held thread. */
export function activeWatchedPullRequests(
  thread: Pick<
    EnvironmentThreadShell,
    "pullRequests" | "archivedAt" | "deletedAt" | "settledOverride" | "runtime" | "latestRun"
  > & {
    readonly heldQueuedCount?: EnvironmentThreadShell["heldQueuedCount"] | undefined;
  },
): readonly ThreadPullRequestLink[] {
  if (
    thread.archivedAt != null ||
    thread.deletedAt != null ||
    thread.settledOverride === "settled" ||
    thread.runtime?.status === "failed" ||
    isThreadStopped(thread) ||
    isThreadHeldIdle(thread)
  )
    return [];
  return (thread.pullRequests ?? []).filter(
    (link) =>
      link.watch !== undefined && (link.snapshot === null || link.snapshot.state === "open"),
  );
}

/** Peer thread ID that this thread's active work is explicitly waiting on, if any. */
export function threadWaitTargetId(thread: {
  readonly activeWork?: EnvironmentThreadShell["activeWork"] | undefined;
  readonly source?: EnvironmentThreadShell["source"] | undefined;
  readonly runtime?: EnvironmentThreadShell["runtime"] | undefined;
}): string | null {
  if (!threadRuntimeIsActive(thread.runtime)) return null;
  const id = thread.activeWork?.waitThreadId ?? thread.source?.activeWork?.waitThreadId ?? null;
  return typeof id === "string" && id.trim().length > 0 ? id.trim() : null;
}

/**
 * True when an active run is currently blocked inside a peer-thread wait tool
 * (`studio_thread_wait`). The server leaves `runtime.status === "running"` while
 * the tool call is open and populates `activeWork.kind === "thread"` and/or
 * `activeWork.waitThreadId`.
 */
export function isThreadWaitingOnPeerTool(thread: {
  readonly activeWork?: EnvironmentThreadShell["activeWork"] | undefined;
  readonly source?: EnvironmentThreadShell["source"] | undefined;
  readonly runtime?: EnvironmentThreadShell["runtime"] | undefined;
}): boolean {
  if (!threadRuntimeIsActive(thread.runtime)) return false;
  const work = thread.activeWork ?? thread.source?.activeWork ?? null;
  if (work === null) return false;
  if (work.kind === "thread") return true;
  return typeof work.waitThreadId === "string" && work.waitThreadId.trim().length > 0;
}

/** True when a thread's latest report names an external dependency wait (CI, review, merge). */
export function hasReportedDependencyWait(thread: {
  readonly reportedWait?: EnvironmentThreadShell["reportedWait"] | undefined;
  readonly reportedBlocker?: EnvironmentThreadShell["reportedBlocker"] | undefined;
  readonly lineage?: EnvironmentThreadShell["lineage"] | undefined;
  readonly source?: EnvironmentThreadShell["source"] | undefined;
  readonly runtime?: EnvironmentThreadShell["runtime"] | undefined;
  readonly latestRun?:
    | Pick<NonNullable<EnvironmentThreadShell["latestRun"]>, "status">
    | null
    | undefined;
  readonly coordinatorThreadId?: string | null | undefined;
}): boolean {
  if (reportsToParentAgent(thread, thread.coordinatorThreadId ?? null)) {
    return false;
  }
  if (
    thread.lineage?.relationshipToParent === "subagent" &&
    !threadRuntimeIsActive(thread.runtime)
  ) {
    return false;
  }
  if (
    thread.reportedBlocker &&
    !isNoBlockerText(thread.reportedBlocker) &&
    !reportWaitReason(thread.reportedBlocker)
  ) {
    return false;
  }
  return Boolean(thread.reportedWait?.trim() || reportWaitReason(thread.reportedBlocker ?? ""));
}

/**
 * Explains why an open, non-working, non-waiting, non-attention thread sits in
 * Idle. Never mutates or auto-resolves unverified threads; surfaces clear cues
 * for failed (including OOM), stalled, held, stopped, merged/all-done ready-to-resolve,
 * unread delegated results, and genuinely quiet threads.
 */
export function resolveIdleReason(
  thread: EnvironmentThreadShell,
  delegation?: ThreadDelegationState,
  // @effect-diagnostics-next-line globalDate:off
  nowMs: number = Date.now(),
): IdleReasonDetail {
  if (thread.runtime?.status === "failed") {
    if (thread.runtime.lastErrorClass === "usage_limit") {
      return {
        kind: "limited",
        label: "Usage limit reached",
        detail: formatRunFailureReason(thread.runtime.lastError),
      };
    }
    const isOom = detectOomFailure(thread.runtime.lastError);
    return {
      kind: "failed",
      label: isOom ? "Out of memory" : "Run failed",
      detail: formatRunFailureReason(thread.runtime.lastError),
      ...(isOom ? { isOom: true } : {}),
    };
  }
  const stalled = delegation?.stalled ?? [];
  if (stalled.length > 0) {
    return {
      kind: "stalled",
      label:
        stalled.length === 1
          ? `Stalled: ${stalled[0]!.title}`
          : `${stalled.length} threads stalled`,
      detail: stalled.map((entry) => entry.title).join(", "),
    };
  }
  const lost = threadLostWork(thread);
  if (lost !== null) {
    return {
      kind: "stalled",
      label: `Stalled: lost ${lost}`,
      detail: `Background work (${lost}) was interrupted by a restart or update.`,
    };
  }
  const heldCount = thread.heldQueuedCount ?? 0;
  if (heldCount > 0) {
    return {
      kind: "held",
      label: "Queue held",
      detail: `${heldCount} queued message${heldCount === 1 ? "" : "s"} held. Open the thread to resume or discard them.`,
    };
  }
  if (isThreadStopped(thread)) {
    const label = thread.latestRun?.status === "interrupted" ? "Interrupted" : "Stopped";
    return {
      kind: "stopped",
      label,
      detail: "Run was stopped before completion. Continue or resolve when ready.",
    };
  }
  if (isThreadPaused(thread, nowMs)) {
    return {
      kind: "paused",
      label: "Paused",
      detail: "Thread is snoozed until its scheduled wake time.",
    };
  }
  if (thread.latestRun === null) {
    return {
      kind: "planned",
      label: "Planned",
      detail: "Thread has not run yet.",
    };
  }
  const unread = delegation?.unread ?? [];
  if (unread.length > 0) {
    return {
      kind: "unread_results",
      label:
        unread.length === 1
          ? `Result not read: ${unread[0]!.title}`
          : `${unread.length} results not read`,
      detail: unread.map((entry) => entry.title).join(", "),
    };
  }
  const lifecycle = evaluateLifecycleSummary(thread, nowMs);
  if (lifecycle?.kind === "scoped_ready") {
    return {
      kind: "ready_to_resolve",
      label: "Ready to resolve · deployment N/A",
      detail:
        "Push, merge, deliverable, and verification are verified; deployment is marked not applicable for this thread's scope. Resolve when ready.",
    };
  }
  if (lifecycle?.kind === "verified_unsettled") {
    return {
      kind: "ready_to_resolve",
      label: "Ready to resolve",
      detail: `Delivery verified: ${lifecycle.summary.scope}. Resolve when ready.`,
    };
  }
  if (thread.latestRun?.status === "completed") {
    const prs = thread.pullRequests ?? [];
    const hasOpenPr = prs.some((pr) => pr.snapshot === null || pr.snapshot.state === "open");
    const mergedPr = prs.find((pr) => pr.snapshot?.state === "merged");
    if (mergedPr && !hasOpenPr) {
      return {
        kind: "ready_to_resolve",
        label: `PR #${mergedPr.number} merged`,
        detail: `Pull request #${mergedPr.number} is merged and the run completed. Resolve when verified.`,
      };
    }
    const plan = thread.planProgress;
    if (plan && plan.total > 0 && plan.completed >= plan.total && !hasOpenPr) {
      return {
        kind: "ready_to_resolve",
        label: `${plan.completed}/${plan.total} done`,
        detail: `All ${plan.total} tracked tasks completed. Resolve when verified.`,
      };
    }
  }
  return {
    kind: "unverified_finished",
    label: "Finished, not resolved",
    detail: "Latest run finished with no recorded delivery receipt. Review or resolve when ready.",
  };
}

function firstPrWatchLabel(links: readonly ThreadPullRequestLink[]): string | null {
  const first = links[0];
  if (!first) return null;
  if (links.length === 1) return `Waiting on PR #${first.number}`;
  return `Waiting on ${links.length} PRs`;
}

function makeStatus(
  state: CanonicalThreadState,
  fields: {
    readonly label: string;
    readonly detail?: string | null;
    readonly owner?: string | null;
    readonly rootCause?: string | null;
    readonly readyToResolve?: boolean;
    readonly idleReason?: IdleReasonDetail | null;
    readonly waitLabel?: string | null;
    readonly ownWorking?: boolean;
    readonly waitingOnDependencies?: boolean;
  },
): CanonicalThreadStatus {
  return {
    state,
    group: canonicalStateToGroup(state),
    label: fields.label,
    detail: fields.detail ?? null,
    owner: fields.owner ?? null,
    rootCause: fields.rootCause ?? null,
    readyToResolve: fields.readyToResolve ?? false,
    idleReason: fields.idleReason ?? null,
    waitLabel: fields.waitLabel ?? null,
    ownWorking: fields.ownWorking ?? false,
    waitingOnDependencies: fields.waitingOnDependencies ?? false,
  };
}

/**
 * Single canonical classifier for all Persi surfaces.
 *
 * Precedence:
 * 1. Archived -> resolved
 * 2. Host unreachable/offline -> resolved (if settled) else unknown (Offline / Sign-in required)
 * 3. Live owner-only attention actions (or lifted subagent person-asks) -> needs_you
 * 4. Settled override -> resolved
 * 5. Failed run -> failed
 * 6. Held queue -> stopped
 * 7. Active own turn -> working
 * 8. Stopped/interrupted run (without live background/child wait) -> stopped (Stop preserved)
 * 9. Persisted lifecycleSummary (goal obligations, current receipt obligations/gates,
 *    expired/superseded receipts) -> needs_you (strictly needsUserOutput === true),
 *    stopped, unknown, or waiting (with owner, rootCause, waitLabel)
 * 10. Live dependencies or recorded lifecycle waits -> waiting
 * 11. Stalled delegation / lost background work -> failed
 * 12. Snoozed -> paused (group Planned)
 * 13. Never started (latestRun === null) -> planned (group Planned)
 * 14. Completed / unread results / ready_to_resolve (incl. scoped deployment N/A) -> finished
 */
export function classifyCanonicalThreadStatus(
  input: CanonicalThreadStatusInput,
): CanonicalThreadStatus {
  const { thread, attentionRoot, delegation, dependencies } = input;
  // @effect-diagnostics-next-line globalDate:off
  const nowMs = input.nowMs ?? Date.now();
  if (thread.archivedAt !== null) {
    return makeStatus("resolved", { label: "Resolved" });
  }
  const offline =
    input.hostOffline === true ||
    (attentionRoot !== undefined &&
      (attentionRoot.freshness === "offline" || attentionRoot.freshness === "unauthorized"));
  if (offline) {
    if (thread.settledOverride === "settled") {
      return makeStatus("resolved", { label: "Resolved" });
    }
    const label = attentionRoot?.freshness === "unauthorized" ? "Sign-in required" : "Offline";
    const detail =
      attentionRoot?.freshness === "unauthorized"
        ? "Host requires sign-in before status can be refreshed."
        : "Host is currently unreachable.";
    return makeStatus("unknown", {
      label,
      detail,
      idleReason: { kind: "unknown", label, detail },
    });
  }

  const coordinatorThreadId = input.coordinatorThreadId ?? null;
  const question = subagentQuestionWait(thread, input.lead, coordinatorThreadId);
  const ownNeedsYou =
    classifyProjectActions(
      observeProjectThread(thread, "live", question !== null, coordinatorThreadId),
    ).length > 0;
  if (ownNeedsYou || (attentionRoot?.actions.length ?? 0) > 0) {
    return makeStatus("needs_you", { label: "Needs you" });
  }

  if (thread.settledOverride === "settled") {
    return makeStatus("resolved", { label: "Resolved" });
  }

  if (thread.runtime?.status === "failed") {
    const reason = resolveIdleReason(thread, delegation, nowMs);
    return makeStatus("failed", {
      label: reason.label,
      detail: reason.detail,
      idleReason: reason,
    });
  }

  if (isThreadHeldIdle(thread)) {
    const reason = resolveIdleReason(thread, delegation, nowMs);
    return makeStatus("stopped", {
      label: reason.label,
      detail: reason.detail,
      idleReason: reason,
    });
  }

  const runtimeStatus = thread.runtime?.status ?? null;
  const waitingOnPeerTool = isThreadWaitingOnPeerTool(thread);
  const isWaitingStep = runtimeStatus === "waiting" || waitingOnPeerTool;
  const isOwnActiveRun = threadRuntimeIsActive(thread.runtime) && !isWaitingStep;
  const stopped = isThreadStopped(thread);
  const depWait = stopped ? threadBackgroundWait(thread) : threadDependencyWait(thread);
  const prWatches = activeWatchedPullRequests(thread);
  const childWorkingCount =
    delegation !== undefined
      ? delegation.working.length
      : (input.runningSubagents ?? (attentionRoot?.descendantWorking ? 1 : 0));
  const hasActiveDependencyNodes = (dependencies?.activeCount ?? 0) > 0;
  const attentionWait =
    !stopped && (attentionRoot?.waits?.length ?? 0) > 0 ? attentionRoot!.waits!.join(" · ") : null;

  const liveWaiting =
    isWaitingStep ||
    childWorkingCount > 0 ||
    depWait !== null ||
    attentionWait !== null ||
    prWatches.length > 0 ||
    hasActiveDependencyNodes;

  if (isOwnActiveRun) {
    return makeStatus("working", {
      label: "Working",
      waitLabel: dependencies?.summaryLabel ?? depWait ?? null,
      ownWorking: true,
      waitingOnDependencies: liveWaiting,
    });
  }

  // Stop is preserved unless live child/background work is still running.
  if (stopped && childWorkingCount === 0 && depWait === null) {
    const reason = resolveIdleReason(thread, delegation, nowMs);
    return makeStatus("stopped", {
      label: reason.label,
      detail: reason.detail,
      idleReason: reason,
    });
  }

  const lifecycle = stopped ? null : evaluateLifecycleSummary(thread, nowMs);
  if (lifecycle?.kind === "stopped") {
    const detail = formatObligationDetail(lifecycle.obligation);
    return makeStatus("stopped", {
      label: "Stopped",
      detail,
      owner: lifecycle.obligation.owner,
      rootCause: lifecycle.obligation.reason,
      idleReason: { kind: "stopped", label: "Stopped", detail },
    });
  }
  if (lifecycle?.kind === "needs_you") {
    return makeStatus("needs_you", {
      label: "Needs you",
      detail: formatObligationDetail(lifecycle.obligation),
      owner: lifecycle.obligation.owner,
      rootCause: lifecycle.obligation.reason,
    });
  }
  if (lifecycle?.kind === "unknown") {
    const detail = formatObligationDetail(lifecycle.obligation);
    return makeStatus("unknown", {
      label: "Unknown",
      detail,
      owner: lifecycle.obligation.owner,
      rootCause: lifecycle.obligation.reason,
      idleReason: { kind: "unknown", label: "Unknown", detail },
    });
  }
  if (lifecycle?.kind === "expired") {
    const detail = `Recorded by ${lifecycle.summary.reportedBy}. Delivery evidence expired and needs a fresh check.`;
    return makeStatus("unknown", {
      label: "Receipt expired",
      detail,
      owner: lifecycle.summary.reportedBy,
      idleReason: { kind: "expired_receipt", label: "Receipt expired", detail },
    });
  }
  if (lifecycle?.kind === "superseded") {
    const detail = `Recorded for an earlier turn by ${lifecycle.summary.reportedBy}. Record fresh evidence or resolve when verified.`;
    return makeStatus("unknown", {
      label: "Receipt superseded",
      detail,
      owner: lifecycle.summary.reportedBy,
      idleReason: { kind: "superseded_receipt", label: "Receipt superseded", detail },
    });
  }

  const hasRecordedWait =
    lifecycle?.kind === "waiting_obligation" || lifecycle?.kind === "waiting_gate";

  if (liveWaiting || hasRecordedWait) {
    const recordedWaitLabel =
      lifecycle?.kind === "waiting_obligation"
        ? formatObligationWaitLabel(lifecycle.obligation, lifecycle.count)
        : lifecycle?.kind === "waiting_gate"
          ? `Waiting on ${GATE_LABELS[lifecycle.gate.gate]}: ${lifecycle.gate.reason}`
          : null;
    const owner =
      lifecycle?.kind === "waiting_obligation"
        ? lifecycle.obligation.owner
        : lifecycle?.kind === "waiting_gate"
          ? lifecycle.reportedBy
          : null;
    const rootCause =
      lifecycle?.kind === "waiting_obligation"
        ? lifecycle.obligation.reason
        : lifecycle?.kind === "waiting_gate"
          ? lifecycle.gate.reason
          : null;
    const detail =
      lifecycle?.kind === "waiting_obligation"
        ? formatObligationDetail(lifecycle.obligation)
        : lifecycle?.kind === "waiting_gate"
          ? `${GATE_LABELS[lifecycle.gate.gate]} gate pending: ${lifecycle.gate.reason}`
          : null;
    const waitLabel =
      dependencies?.summaryLabel ??
      (childWorkingCount > 0
        ? childWorkingCount === 1
          ? `Waiting on ${delegation?.working[0]?.title ?? "1 thread"}`
          : `Waiting on ${childWorkingCount} threads`
        : null) ??
      recordedWaitLabel ??
      depWait ??
      attentionWait ??
      firstPrWatchLabel(prWatches) ??
      (waitingOnPeerTool
        ? (thread.activeWork?.label ??
          thread.source?.activeWork?.label ??
          "Waiting on another thread")
        : null) ??
      "Waiting for background work";
    return makeStatus("waiting", {
      label: waitLabel,
      detail,
      owner,
      rootCause,
      waitLabel,
      waitingOnDependencies: true,
    });
  }

  if ((delegation?.stalled.length ?? 0) > 0 || threadLostWork(thread) !== null) {
    const reason = resolveIdleReason(thread, delegation, nowMs);
    return makeStatus("failed", {
      label: reason.label,
      detail: reason.detail,
      idleReason: reason,
    });
  }

  if (isThreadPaused(thread, nowMs)) {
    const reason = resolveIdleReason(thread, delegation, nowMs);
    return makeStatus("paused", {
      label: reason.label,
      detail: reason.detail,
      idleReason: reason,
    });
  }

  if (thread.latestRun === null) {
    const reason = resolveIdleReason(thread, delegation, nowMs);
    return makeStatus("planned", {
      label: reason.label,
      detail: reason.detail,
      idleReason: reason,
    });
  }

  const reason = resolveIdleReason(thread, delegation, nowMs);
  return makeStatus("finished", {
    label: reason.label,
    detail: reason.detail,
    readyToResolve: reason.kind === "ready_to_resolve",
    idleReason: reason,
  });
}

// ── Multi-hop Dependency Graph ───────────────────────────────────────────────

function shellKey(environmentId: string, threadId: string): string {
  return `${environmentId}:${threadId}`;
}

function classifyDependencyShellStatus(
  thread: EnvironmentThreadShell,
  parent: EnvironmentThreadShell | undefined,
  unreachable: ReadonlySet<string> | undefined,
  nowMs: number | undefined,
  coordinatorThreadId: string | null = null,
): DependencyNodeStatus {
  if (unreachable?.has(thread.environmentId)) return "unknown";
  if (thread.archivedAt != null || thread.settledOverride === "settled") return "completed";
  const subStatus = subagentExecutionStatus({ thread, parent, unreachable });
  if (subStatus === "unknown") return "unknown";
  const questionWait = subagentQuestionWait(thread, parent, coordinatorThreadId);
  if (threadAwaitingPerson(thread) !== null && questionWait !== "settled") {
    if (
      questionWait === "lead" ||
      (thread.runtime?.status !== "failed" &&
        !isThreadStopped(thread) &&
        subStatus !== "failed" &&
        subStatus !== "cancelled" &&
        subStatus !== "interrupted")
    ) {
      return "needs_you";
    }
  }
  if (thread.runtime?.status === "failed" || subStatus === "failed") return "failed";
  if (threadRuntimeIsActive(thread.runtime) && isOrchestrationV2WorkActive(subStatus)) {
    if (nowMs !== undefined && threadRunHealth(thread, nowMs)?.state === "stalled")
      return "stalled";
    return thread.runtime?.status === "waiting" || isThreadWaitingOnPeerTool(thread)
      ? "waiting"
      : "working";
  }
  if (threadLostWork(thread) !== null) return "stalled";
  if (isThreadStopped(thread) || subStatus === "cancelled" || subStatus === "interrupted")
    return "stopped";
  if (
    !isThreadHeldIdle(thread) &&
    (threadDependencyWait(thread) !== null || activeWatchedPullRequests(thread).length > 0)
  )
    return "waiting";
  if (!isThreadHeldIdle(thread) && nowMs !== undefined) {
    const lifecycle = evaluateLifecycleSummary(thread, nowMs);
    if (lifecycle?.kind === "needs_you") return "needs_you";
    if (lifecycle?.kind === "stopped") return "stopped";
    if (
      lifecycle?.kind === "unknown" ||
      lifecycle?.kind === "expired" ||
      lifecycle?.kind === "superseded"
    ) {
      return "unknown";
    }
    if (lifecycle?.kind === "waiting_obligation" || lifecycle?.kind === "waiting_gate") {
      return "waiting";
    }
  }
  return "completed";
}

function isDependencyStatusActive(status: DependencyNodeStatus): boolean {
  return status === "working" || status === "waiting" || status === "needs_you";
}

function dependencyTargetDetail(
  target: EnvironmentThreadShell,
  rawStatus: DependencyNodeStatus,
  unreachable: ReadonlySet<string> | undefined,
  nowMs: number,
): string | null {
  switch (rawStatus) {
    case "failed":
      return target.runtime?.lastError
        ? formatRunFailureReason(target.runtime.lastError)
        : "Run failed.";
    case "stopped": {
      const targetLifecycle = evaluateLifecycleSummary(target, nowMs);
      if (targetLifecycle?.kind === "stopped") {
        return formatObligationDetail(targetLifecycle.obligation);
      }
      if (target.runtime?.lastError) {
        return formatRunFailureReason(target.runtime.lastError);
      }
      return resolveIdleReason(target, undefined, nowMs).detail;
    }
    case "stalled": {
      const lost = threadLostWork(target);
      if (lost !== null) {
        return `Background work (${lost}) was interrupted by a restart or update.`;
      }
      const health = threadRunHealth(target, nowMs);
      return health?.state === "stalled"
        ? `No activity for ${Math.max(1, Math.round(health.idleMs / 60_000))}m.`
        : "Run stalled.";
    }
    case "unknown": {
      if (unreachable?.has(target.environmentId)) {
        return "Machine offline.";
      }
      const targetLifecycle = evaluateLifecycleSummary(target, nowMs);
      if (targetLifecycle?.kind === "unknown") {
        return formatObligationDetail(targetLifecycle.obligation);
      }
      if (targetLifecycle?.kind === "expired") {
        return "Delivery evidence expired.";
      }
      if (targetLifecycle?.kind === "superseded") {
        return "Delivery evidence superseded by a newer turn.";
      }
      return "Status unknown.";
    }
    case "completed":
      if (target.archivedAt !== null) return "Archived.";
      if (target.settledOverride === "settled") return "Resolved.";
      return "Completed.";
    default:
      return null;
  }
}

function defaultIsSubagent(
  shell: EnvironmentThreadShell,
  coordinatorIds: ReadonlySet<string>,
): boolean {
  const parent = shell.lineage?.parentThreadId ?? null;
  if (parent === null) return false;
  if (shell.source?.purpose === "advisor") return true;
  if (shell.lineage?.relationshipToParent !== "subagent") return false;
  return !parent.startsWith("project-coordinator:") && !coordinatorIds.has(parent);
}

const EMPTY_COORDINATORS: ReadonlySet<string> = new Set();

export const EMPTY_DEPENDENCY_SUMMARY: ThreadDependencySummary = Object.freeze({
  nodes: [],
  activeNodes: [],
  primaryChain: [],
  activeCount: 0,
  summaryLabel: null,
});

/**
 * Builds a cycle-safe multi-hop dependency graph for each listed root thread
 * across all loaded shells:
 * - parent -> nested subagent -> sub-subagent
 * - thread -> peer thread (`activeWork.waitThreadId`) -> its children/waits
 * - thread -> pending workflows & background tasks
 * - thread -> active watched pull requests
 * - thread -> explicit reported waits (CI, review, merge)
 */
export function buildThreadDependencyGraph(input: {
  readonly roots: readonly EnvironmentThreadShell[];
  readonly shells: readonly EnvironmentThreadShell[];
  readonly coordinatorIds?: ReadonlySet<string> | undefined;
  readonly unreachable?: ReadonlySet<string> | undefined;
  readonly nowMs: number;
}): Map<string, ThreadDependencySummary> {
  const coordinatorIds = input.coordinatorIds ?? EMPTY_COORDINATORS;
  const byEnvAndId = new Map<string, EnvironmentThreadShell>();
  const byIdUnique = new Map<string, EnvironmentThreadShell | null>();
  const childrenByParent = new Map<string, EnvironmentThreadShell[]>();

  for (const shell of input.shells) {
    if (shell.deletedAt !== null) continue;
    const key = shellKey(shell.environmentId, shell.id);
    byEnvAndId.set(key, shell);
    if (byIdUnique.has(shell.id)) byIdUnique.set(shell.id, null);
    else byIdUnique.set(shell.id, shell);

    if (defaultIsSubagent(shell, coordinatorIds)) {
      const parentId = shell.lineage.parentThreadId!;
      const pKey = shellKey(shell.environmentId, parentId);
      const list = childrenByParent.get(pKey);
      if (list) list.push(shell);
      else childrenByParent.set(pKey, [shell]);
    }
  }

  const resolvePeerShell = (
    from: EnvironmentThreadShell,
    waitThreadId: string,
  ): EnvironmentThreadShell | undefined => {
    const sameEnv = byEnvAndId.get(shellKey(from.environmentId, waitThreadId));
    if (sameEnv) return sameEnv;
    return byIdUnique.get(waitThreadId) ?? undefined;
  };

  const result = new Map<string, ThreadDependencySummary>();

  for (const root of input.roots) {
    const rootKey = shellKey(root.environmentId, root.id);
    if (input.unreachable?.has(root.environmentId)) {
      result.set(rootKey, EMPTY_DEPENDENCY_SUMMARY);
      continue;
    }

    const nodes: ThreadDependencyNode[] = [];
    const visitedThreads = new Set<string>([rootKey]);
    const preserveInactiveNodeKeys = new Set<string>();

    const walk = (current: EnvironmentThreadShell, parentNodeKey: string, depth: number) => {
      if (depth > MAX_DEPENDENCY_DEPTH) return;
      const currentKey = shellKey(current.environmentId, current.id);
      const representedChildIds = new Set<string>();

      // 1. Explicit peer-thread wait (`activeWork.waitThreadId`)
      const waitTargetId = threadWaitTargetId(current);
      if (waitTargetId !== null) {
        const target = resolvePeerShell(current, waitTargetId);
        const targetKey = target
          ? shellKey(target.environmentId, target.id)
          : `${current.environmentId}:${waitTargetId}`;
        if (!visitedThreads.has(targetKey)) {
          visitedThreads.add(targetKey);
          representedChildIds.add(waitTargetId);
          const status = target
            ? classifyDependencyShellStatus(target, undefined, input.unreachable, input.nowMs)
            : "waiting";
          const nodeKey = `wait:${targetKey}`;
          nodes.push({
            key: nodeKey,
            kind: "thread_wait",
            label:
              target?.title ||
              current.activeWork?.label ||
              current.source?.activeWork?.label ||
              "another thread",
            status,
            depth,
            environmentId: target?.environmentId ?? current.environmentId,
            threadId: (target?.id ?? waitTargetId) as ThreadId,
            parentKey: parentNodeKey,
            startedAt: target?.latestRun?.startedAt ?? target?.createdAt ?? null,
            completedAt:
              target && !isDependencyStatusActive(status)
                ? (target.latestRun?.completedAt ?? null)
                : null,
            detail: target
              ? null
              : (current.activeWork?.label ?? current.source?.activeWork?.label ?? null),
          });
          if (target) walk(target, nodeKey, depth + 1);
        }
      }

      // 2. Direct nested subagents on the same environment
      const children = childrenByParent.get(currentKey) ?? [];
      for (const child of children) {
        const childKey = shellKey(child.environmentId, child.id);
        if (visitedThreads.has(childKey)) continue;
        visitedThreads.add(childKey);
        representedChildIds.add(child.id);
        const status = classifyDependencyShellStatus(
          child,
          current,
          input.unreachable,
          input.nowMs,
          coordinatorIds.has(current.id) ? current.id : null,
        );
        const nodeKey = `subagent:${childKey}`;
        nodes.push({
          key: nodeKey,
          kind: "subagent",
          label: child.title || "Subagent",
          status,
          depth,
          environmentId: child.environmentId,
          threadId: child.id,
          parentKey: parentNodeKey,
          startedAt: child.latestRun?.startedAt ?? child.createdAt,
          completedAt: isDependencyStatusActive(status)
            ? null
            : (child.latestRun?.completedAt ?? null),
          detail: child.runtime?.lastError ? formatRunFailureReason(child.runtime.lastError) : null,
        });
        walk(child, nodeKey, depth + 1);
      }

      // 3. Pending background tasks (workflows, monitors, commands, unlinked subagents)
      if (
        current.archivedAt === null &&
        current.settledOverride !== "settled" &&
        current.runtime?.status !== "failed" &&
        !isThreadHeldIdle(current)
      ) {
        for (const task of current.pendingBackgroundTasks ?? []) {
          if (
            task.kind === "subagent" &&
            "childThreadId" in task &&
            task.childThreadId &&
            representedChildIds.has(task.childThreadId)
          ) {
            continue;
          }
          const kind: DependencyEdgeKind =
            task.kind === "workflow"
              ? "workflow"
              : task.kind === "subagent"
                ? "subagent"
                : "background_task";
          const childThreadId =
            "childThreadId" in task && typeof task.childThreadId === "string"
              ? (task.childThreadId as ThreadId)
              : null;
          const label =
            task.description?.trim() ||
            (kind === "workflow"
              ? "Workflow"
              : kind === "subagent"
                ? "Subagent"
                : task.kind === "command"
                  ? "Background command"
                  : "Background task");
          nodes.push({
            key: `task:${currentKey}:${task.taskId}`,
            kind,
            label,
            status: "working",
            depth,
            environmentId: childThreadId ? current.environmentId : null,
            threadId: childThreadId,
            parentKey: parentNodeKey,
            startedAt: current.latestRun?.startedAt ?? current.updatedAt,
            completedAt: null,
            detail: "progress" in task && typeof task.progress === "string" ? task.progress : null,
          });
        }
      }

      // 4. Active PR watches
      for (const link of activeWatchedPullRequests(current)) {
        const failed = link.watch?.failedChecks ?? [];
        const detail = link.watch?.conflicting
          ? "Merge conflict"
          : failed.length > 0
            ? `${failed.length} failed check${failed.length === 1 ? "" : "s"}`
            : link.watch?.passed
              ? "Checks passed · watching review"
              : "Watching CI & review";
        nodes.push({
          key: `pr:${currentKey}:${link.host ?? ""}:${link.repository ?? link.url ?? ""}:${link.number}`,
          kind: "pr_watch",
          label: `PR #${link.number}`,
          status: "waiting",
          depth,
          environmentId: null,
          threadId: null,
          parentKey: parentNodeKey,
          startedAt: link.watch?.startedAt ?? current.updatedAt,
          completedAt: null,
          detail,
        });
      }

      // 4b. Recorded lifecycle obligations & pending gates (parsing thread refs into the chain)
      if (
        current.archivedAt === null &&
        current.deletedAt === null &&
        current.settledOverride !== "settled" &&
        !isThreadStopped(current) &&
        !isThreadHeldIdle(current) &&
        current.runtime?.status !== "failed" &&
        !threadRuntimeIsActive(current.runtime)
      ) {
        const lifecycle = evaluateLifecycleSummary(current, input.nowMs);
        if (lifecycle?.kind === "waiting_obligation" || lifecycle?.kind === "needs_you") {
          for (const [idx, obligation] of lifecycle.obligations.entries()) {
            if (
              obligation.kind === "stopped" ||
              obligation.kind === "unknown" ||
              obligation.needsUserOutput === true
            ) {
              continue;
            }
            const refs = [
              ...extractLifecycleThreadRefs(obligation.owner),
              ...extractLifecycleThreadRefs(obligation.nextEvent),
            ];
            const directOwnerTarget = resolvePeerShell(current, obligation.owner.trim());
            const matchedRef =
              directOwnerTarget?.id ??
              refs.find((ref) => resolvePeerShell(current, ref) !== undefined) ??
              refs[0] ??
              null;
            const target =
              directOwnerTarget ?? (matchedRef ? resolvePeerShell(current, matchedRef) : undefined);
            if (target) {
              const targetKey = shellKey(target.environmentId, target.id);
              const rawStatus = classifyDependencyShellStatus(
                target,
                undefined,
                input.unreachable,
                input.nowMs,
              );
              if (isDependencyStatusActive(rawStatus)) {
                if (!visitedThreads.has(targetKey)) {
                  visitedThreads.add(targetKey);
                  const nodeKey = `obligation-thread:${currentKey}:${idx}:${targetKey}`;
                  nodes.push({
                    key: nodeKey,
                    kind: "thread_wait",
                    label: target.title || obligation.owner,
                    status: rawStatus,
                    depth,
                    environmentId: target.environmentId,
                    threadId: target.id,
                    parentKey: parentNodeKey,
                    startedAt:
                      target.latestRun?.startedAt ??
                      current.latestRun?.completedAt ??
                      current.updatedAt,
                    completedAt: null,
                    detail: formatObligationDetail(obligation),
                  });
                  walk(target, nodeKey, depth + 1);
                }
              } else {
                // Keep the source obligation open while preserving the peer's
                // actual inactive status and root cause instead of rewriting it
                // to "waiting".
                const obligationNodeKey = `obligation-ext:${currentKey}:${idx}`;
                nodes.push({
                  key: obligationNodeKey,
                  kind: "external_wait",
                  label: `${obligation.owner}: ${obligation.reason}`,
                  status: "waiting",
                  depth,
                  environmentId: null,
                  threadId: null,
                  parentKey: parentNodeKey,
                  startedAt: current.latestRun?.completedAt ?? current.updatedAt,
                  completedAt: null,
                  detail: formatObligationDetail(obligation),
                });
                if (!visitedThreads.has(targetKey)) {
                  visitedThreads.add(targetKey);
                  const targetNodeKey = `obligation-thread:${currentKey}:${idx}:${targetKey}`;
                  preserveInactiveNodeKeys.add(targetNodeKey);
                  nodes.push({
                    key: targetNodeKey,
                    kind: "thread_wait",
                    label: target.title || obligation.owner,
                    status: rawStatus,
                    depth: depth + 1,
                    environmentId: target.environmentId,
                    threadId: target.id,
                    parentKey: obligationNodeKey,
                    startedAt:
                      target.latestRun?.startedAt ??
                      current.latestRun?.completedAt ??
                      current.updatedAt,
                    completedAt:
                      target.latestRun?.completedAt ??
                      target.settledAt ??
                      target.archivedAt ??
                      null,
                    detail: dependencyTargetDetail(
                      target,
                      rawStatus,
                      input.unreachable,
                      input.nowMs,
                    ),
                  });
                  walk(target, targetNodeKey, depth + 2);
                }
              }
            } else if (matchedRef) {
              const nodeKey = `obligation-ref:${currentKey}:${idx}:${matchedRef}`;
              nodes.push({
                key: nodeKey,
                kind: "thread_wait",
                label: obligation.owner,
                status: "waiting",
                depth,
                environmentId: null,
                threadId: matchedRef as ThreadId,
                parentKey: parentNodeKey,
                startedAt: current.latestRun?.completedAt ?? current.updatedAt,
                completedAt: null,
                detail: formatObligationDetail(obligation),
              });
            } else {
              nodes.push({
                key: `obligation-ext:${currentKey}:${idx}`,
                kind: "external_wait",
                label: `${obligation.owner}: ${obligation.reason}`,
                status: "waiting",
                depth,
                environmentId: null,
                threadId: null,
                parentKey: parentNodeKey,
                startedAt: current.latestRun?.completedAt ?? current.updatedAt,
                completedAt: null,
                detail: `Owner: ${obligation.owner}. Next: ${obligation.nextEvent}.`,
              });
            }
          }
        } else if (lifecycle?.kind === "waiting_gate") {
          nodes.push({
            key: `gate:${currentKey}:${lifecycle.gate.gate}`,
            kind: "external_wait",
            label: `${GATE_LABELS[lifecycle.gate.gate]}: ${lifecycle.gate.reason}`,
            status: "waiting",
            depth,
            environmentId: null,
            threadId: null,
            parentKey: parentNodeKey,
            startedAt: current.latestRun?.completedAt ?? current.updatedAt,
            completedAt: null,
            detail: lifecycle.gate.reason,
          });
        }
      }

      // 5. Explicit reported wait (only when open, non-held, not stopped/failed/active,
      // not a terminal subagent, and no child/task already explains it)
      const isTerminalSubagent =
        current.lineage?.relationshipToParent === "subagent" &&
        ["completed", "cancelled", "failed", "interrupted"].includes(
          subagentExecutionStatus({ thread: current }),
        );
      if (
        current.archivedAt === null &&
        current.deletedAt === null &&
        current.settledOverride !== "settled" &&
        !isThreadStopped(current) &&
        !isThreadHeldIdle(current) &&
        current.runtime?.status !== "failed" &&
        !threadRuntimeIsActive(current.runtime) &&
        !isTerminalSubagent
      ) {
        const reported =
          current.reportedWait?.trim() ||
          (current.reportedBlocker && !isNoBlockerText(current.reportedBlocker)
            ? reportWaitReason(current.reportedBlocker)
            : null);
        if (
          reported &&
          nodes.every(
            (node) => node.parentKey !== parentNodeKey || !isDependencyStatusActive(node.status),
          )
        ) {
          nodes.push({
            key: `wait-note:${currentKey}`,
            kind: "external_wait",
            label: reported,
            status: "waiting",
            depth,
            environmentId: null,
            threadId: null,
            parentKey: parentNodeKey,
            startedAt: current.latestRun?.completedAt ?? current.updatedAt,
            completedAt: null,
            detail: null,
          });
        }
      }
    };

    walk(root, rootKey, 1);

    if (nodes.length === 0) {
      result.set(rootKey, EMPTY_DEPENDENCY_SUMMARY);
      continue;
    }

    // Promote intermediate nodes whose descendants are still active so
    // multi-hop chains (Root -> Worker B -> Subagent C) preserve every hop.
    const activeParentKeys = new Set<string>();
    const nodeByKey = new Map(nodes.map((node) => [node.key, node]));
    for (const node of nodes) {
      if (!isDependencyStatusActive(node.status)) continue;
      let parentKey = node.parentKey;
      const seenParents = new Set<string>();
      while (parentKey && parentKey !== rootKey && !seenParents.has(parentKey)) {
        seenParents.add(parentKey);
        activeParentKeys.add(parentKey);
        parentKey = nodeByKey.get(parentKey)?.parentKey ?? "";
      }
    }
    const normalizedNodes =
      activeParentKeys.size === 0
        ? nodes
        : nodes.map((node) =>
            node.status === "completed" &&
            activeParentKeys.has(node.key) &&
            !preserveInactiveNodeKeys.has(node.key)
              ? { ...node, status: "waiting" as const, completedAt: null }
              : node,
          );

    const activeNodes = normalizedNodes.filter((node) => isDependencyStatusActive(node.status));
    const primaryChain = buildPrimaryChain(activeNodes, normalizedNodes, rootKey);
    const summaryLabel = formatDependencySummary(activeNodes, primaryChain);

    result.set(rootKey, {
      nodes: normalizedNodes,
      activeNodes,
      primaryChain,
      activeCount: activeNodes.length,
      summaryLabel,
    });
  }

  return result;
}

/**
 * Picks the deepest active chain starting from `rootKey` so rows can render
 * `Worker B → Subagent C` cleanly in a single line.
 */
function buildPrimaryChain(
  activeNodes: readonly ThreadDependencyNode[],
  allNodes: readonly ThreadDependencyNode[],
  rootKey: string,
): ThreadDependencyNode[] {
  if (activeNodes.length === 0) return [];
  const byKey = new Map(allNodes.map((node) => [node.key, node]));
  // Pick the deepest active node (preferring earliest in DFS order on ties).
  let deepest = activeNodes[0]!;
  for (const node of activeNodes) {
    if (node.depth > deepest.depth) deepest = node;
  }
  const chain: ThreadDependencyNode[] = [];
  const seen = new Set<string>();
  let cursor: ThreadDependencyNode | undefined = deepest;
  while (cursor && !seen.has(cursor.key)) {
    seen.add(cursor.key);
    chain.unshift(cursor);
    if (cursor.parentKey === rootKey) break;
    cursor = byKey.get(cursor.parentKey);
  }
  return chain;
}

function formatDependencySummary(
  activeNodes: readonly ThreadDependencyNode[],
  primaryChain: readonly ThreadDependencyNode[],
): string | null {
  if (activeNodes.length === 0) return null;
  if (primaryChain.length > 1) {
    const path = primaryChain.map((node) => node.label).join(" → ");
    return `Waiting on ${path}`;
  }
  const direct = activeNodes.filter((node) => node.depth === 1);
  if (direct.length === 1) {
    const only = direct[0]!;
    if (only.kind === "external_wait" && /^Waiting\b/iu.test(only.label)) return only.label;
    return `Waiting on ${only.label}`;
  }
  if (direct.length > 1) {
    const allWorkflows = direct.every((node) => node.kind === "workflow");
    if (allWorkflows) return `Waiting on ${direct.length} workflows`;
    const allThreads = direct.every(
      (node) => node.kind === "subagent" || node.kind === "thread_wait",
    );
    if (allThreads) return `Waiting on ${direct.length} threads`;
    return `Waiting on ${direct.length} dependencies`;
  }
  return `Waiting on ${activeNodes[0]!.label}`;
}

/**
 * Computes the set of parent thread keys (`environmentId:threadId`) that have at
 * least one active delegated subagent anywhere in their lineage subtree. Shared
 * by Sidebar and Mobile so parents waiting on running workers read as `waiting`
 * rather than `ready`.
 */
export function activeDelegatedParentKeys(
  shells: readonly EnvironmentThreadShell[],
  options: {
    readonly coordinatorIds?: ReadonlySet<string> | undefined;
    readonly unreachable?: ReadonlySet<string> | undefined;
    readonly nowMs?: number | undefined;
  } = {},
): ReadonlySet<string> {
  const coordinatorIds = options.coordinatorIds ?? EMPTY_COORDINATORS;
  const nowMs = options.nowMs;
  const byKey = new Map<string, EnvironmentThreadShell>();
  for (const shell of shells) {
    if (shell.deletedAt !== null) continue;
    byKey.set(shellKey(shell.environmentId, shell.id), shell);
  }
  const activeParents = new Set<string>();
  for (const shell of shells) {
    if (shell.deletedAt !== null || !defaultIsSubagent(shell, coordinatorIds)) continue;
    const parentId = shell.lineage.parentThreadId;
    if (!parentId) continue;
    const parent = byKey.get(shellKey(shell.environmentId, parentId));
    const status = classifyDependencyShellStatus(
      shell,
      parent,
      options.unreachable,
      nowMs,
      coordinatorIds.has(parentId) ? parentId : null,
    );
    if (!isDependencyStatusActive(status)) continue;
    let cursorParentId: string | null = parentId;
    const visited = new Set<string>([shellKey(shell.environmentId, shell.id)]);
    let hops = 0;
    while (cursorParentId && hops < MAX_DEPENDENCY_DEPTH) {
      const pKey = shellKey(shell.environmentId, cursorParentId);
      if (visited.has(pKey)) break;
      visited.add(pKey);
      activeParents.add(pKey);
      const ancestor = byKey.get(pKey);
      if (!ancestor || !defaultIsSubagent(ancestor, coordinatorIds)) break;
      cursorParentId = ancestor.lineage.parentThreadId ?? null;
      hops += 1;
    }
  }
  return activeParents;
}

export {
  buildDependencyTimeline,
  type DependencyTimelineEdge,
  type DependencyTimelineModel,
  type DependencyTimelineRow,
  type DependencyTimelineTick,
} from "./threadStatusTimeline.ts";
