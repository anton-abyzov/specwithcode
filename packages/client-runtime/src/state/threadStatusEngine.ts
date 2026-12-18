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

export const CANONICAL_THREAD_GROUPS = [
  "Needs you",
  "Working",
  "Waiting",
  "Offline",
  "Idle",
  "Resolved",
] as const;

export type CanonicalThreadGroup = (typeof CANONICAL_THREAD_GROUPS)[number];

export type IdleReasonKind =
  | "failed"
  | "limited"
  | "stalled"
  | "held"
  | "stopped"
  | "ready_to_resolve"
  | "unread_results"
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
}

export interface CanonicalThreadStatus {
  readonly group: CanonicalThreadGroup;
  /** Non-null when `group === "Idle"`, explaining why the thread sits in Idle. */
  readonly idleReason: IdleReasonDetail | null;
  /** Non-null when `group === "Waiting"`, naming the primary dependency wait. */
  readonly waitLabel: string | null;
  /** True when the thread's own run is actively generating/executing (not merely waiting). */
  readonly ownWorking: boolean;
  /** True when the thread waits on another thread, subagent, workflow, CI, or PR watch. */
  readonly waitingOnDependencies: boolean;
}

const MAX_DEPENDENCY_DEPTH = 8;

const EXPLICIT_OOM_PATTERN =
  /\b(?:ENOMEM|OOM(?:Killed)?|out of memory|exit(?:ed with)? code 137|heap out of memory|(?:heap|memory|js|v8|wasm)\s+allocation failed|memory limit(?: exceeded)?)\b/iu;
const SIGKILL_OOM_CONTEXT_PATTERN =
  /(?:\b(?:oom|memory|ram|heap)\b.*\b(?:SIGKILL|killed by signal 9|signal 9)\b|\b(?:SIGKILL|killed by signal 9|signal 9)\b.*\b(?:oom|memory|ram|heap)\b)/iu;
const TIMEOUT_ERROR_PATTERN = /\b(?:timeout|timed out|deadline exceeded)\b/iu;

/** True when a provider/runtime error message indicates an out-of-memory / RAM crash. */
export function detectOomFailure(lastError: string | null | undefined): boolean {
  if (typeof lastError !== "string") return false;
  if (EXPLICIT_OOM_PATTERN.test(lastError)) return true;
  return SIGKILL_OOM_CONTEXT_PATTERN.test(lastError) && !TIMEOUT_ERROR_PATTERN.test(lastError);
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
  const status = thread.latestRun?.status;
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
  return { kind: "quiet", label: "Idle", detail: null };
}

function firstPrWatchLabel(links: readonly ThreadPullRequestLink[]): string | null {
  const first = links[0];
  if (!first) return null;
  if (links.length === 1) return `Waiting on PR #${first.number}`;
  return `Waiting on ${links.length} PRs`;
}

/**
 * Single canonical classifier for all Persi surfaces.
 *
 * Precedence:
 * 1. Archived -> Resolved
 * 2. Host unreachable/offline -> Resolved (if settled) else Offline
 * 3. Owner-only attention actions (or lifted subagent person-asks) -> Needs you
 * 4. Settled override -> Resolved
 * 5. Failed run (non-usage_limit) -> Idle (failed)
 * 6. Active own turn (`preparing`/`queued`/`starting`/`running`) -> Working
 *    (note: `runtime.status === "waiting"` is waiting on a dependency, so it goes to Waiting)
 * 7. Active dependency wait (subagents, peer thread, workflow, background work,
 *    reportedWait, watched open PR) -> Waiting
 * 8. Otherwise -> Idle (with specific idleReason: stalled, held, stopped,
 *    unread_results, ready_to_resolve, or quiet)
 */
export function classifyCanonicalThreadStatus(
  input: CanonicalThreadStatusInput,
): CanonicalThreadStatus {
  const { thread, attentionRoot, delegation, dependencies } = input;
  if (thread.archivedAt !== null) {
    return {
      group: "Resolved",
      idleReason: null,
      waitLabel: null,
      ownWorking: false,
      waitingOnDependencies: false,
    };
  }
  const offline =
    input.hostOffline === true ||
    (attentionRoot !== undefined &&
      (attentionRoot.freshness === "offline" || attentionRoot.freshness === "unauthorized"));
  if (offline) {
    return {
      group: thread.settledOverride === "settled" ? "Resolved" : "Offline",
      idleReason: null,
      waitLabel: null,
      ownWorking: false,
      waitingOnDependencies: false,
    };
  }

  const coordinatorThreadId = input.coordinatorThreadId ?? null;
  const question = subagentQuestionWait(thread, input.lead, coordinatorThreadId);
  const ownNeedsYou =
    classifyProjectActions(
      observeProjectThread(thread, "live", question !== null, coordinatorThreadId),
    ).length > 0;
  if (ownNeedsYou || (attentionRoot?.actions.length ?? 0) > 0) {
    return {
      group: "Needs you",
      idleReason: null,
      waitLabel: null,
      ownWorking: false,
      waitingOnDependencies: false,
    };
  }

  if (thread.settledOverride === "settled") {
    return {
      group: "Resolved",
      idleReason: null,
      waitLabel: null,
      ownWorking: false,
      waitingOnDependencies: false,
    };
  }

  // Non-usage_limit failures stay out of Working/Waiting/Needs you and carry an explicit failure reason.
  if (thread.runtime?.status === "failed") {
    return {
      group: "Idle",
      idleReason: resolveIdleReason(thread, delegation),
      waitLabel: null,
      ownWorking: false,
      waitingOnDependencies: false,
    };
  }

  const runtimeStatus = thread.runtime?.status ?? null;
  const waitingOnPeerTool = isThreadWaitingOnPeerTool(thread);
  const isWaitingStep = runtimeStatus === "waiting" || waitingOnPeerTool;
  const isOwnActiveRun = threadRuntimeIsActive(thread.runtime) && !isWaitingStep;
  if (isThreadHeldIdle(thread)) {
    return {
      group: "Idle",
      idleReason: resolveIdleReason(thread, delegation),
      waitLabel: null,
      ownWorking: false,
      waitingOnDependencies: false,
    };
  }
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

  const waitingOnDependencies =
    isWaitingStep ||
    childWorkingCount > 0 ||
    depWait !== null ||
    attentionWait !== null ||
    prWatches.length > 0 ||
    hasActiveDependencyNodes;

  if (isOwnActiveRun) {
    return {
      group: "Working",
      idleReason: null,
      waitLabel: dependencies?.summaryLabel ?? depWait ?? null,
      ownWorking: true,
      waitingOnDependencies,
    };
  }

  if (waitingOnDependencies) {
    const waitLabel =
      dependencies?.summaryLabel ??
      (childWorkingCount > 0
        ? childWorkingCount === 1
          ? `Waiting on ${delegation?.working[0]?.title ?? "1 thread"}`
          : `Waiting on ${childWorkingCount} threads`
        : null) ??
      depWait ??
      attentionWait ??
      firstPrWatchLabel(prWatches) ??
      (waitingOnPeerTool
        ? (thread.activeWork?.label ?? thread.source?.activeWork?.label ?? "Waiting on thread")
        : null) ??
      "Waiting for background work";
    return {
      group: "Waiting",
      idleReason: null,
      waitLabel,
      ownWorking: false,
      waitingOnDependencies: true,
    };
  }

  return {
    group: "Idle",
    idleReason: resolveIdleReason(thread, delegation),
    waitLabel: null,
    ownWorking: false,
    waitingOnDependencies: false,
  };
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
  return "completed";
}

function isDependencyStatusActive(status: DependencyNodeStatus): boolean {
  return status === "working" || status === "waiting" || status === "needs_you";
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
            node.status === "completed" && activeParentKeys.has(node.key)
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

// ── Optional Dependency Timeline (Gantt) Data Model ──────────────────────────

export interface DependencyTimelineRow {
  readonly id: string;
  readonly kind: "root" | DependencyEdgeKind;
  readonly title: string;
  readonly group: CanonicalThreadGroup;
  readonly statusLabel: string;
  readonly tone: "waiting" | "working" | "background" | "failed" | "resolved" | "idle" | "unknown";
  readonly depth: number;
  readonly parentRowId: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly startMs: number;
  readonly endMs: number;
  readonly isActive: boolean;
}

export interface DependencyTimelineEdge {
  readonly fromRowId: string;
  readonly toRowId: string;
  readonly kind: DependencyEdgeKind;
}

export interface DependencyTimelineTick {
  readonly ms: number;
  readonly percent: number;
  readonly label: string;
}

export interface DependencyTimelineModel {
  readonly minMs: number;
  readonly maxMs: number;
  readonly totalRoots: number;
  readonly hiddenRoots: number;
  readonly rows: readonly DependencyTimelineRow[];
  readonly edges: readonly DependencyTimelineEdge[];
  readonly ticks: readonly DependencyTimelineTick[];
}

function parseMs(iso: string | null | undefined, fallback: number): number {
  if (!iso) return fallback;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nodeTone(status: DependencyNodeStatus): DependencyTimelineRow["tone"] {
  switch (status) {
    case "working":
      return "working";
    case "waiting":
      return "background";
    case "needs_you":
      return "waiting";
    case "failed":
    case "stalled":
      return "failed";
    case "completed":
      return "resolved";
    case "unknown":
      return "unknown";
    case "stopped":
      return "idle";
  }
}

function nodeStatusLabel(node: ThreadDependencyNode): string {
  switch (node.status) {
    case "working":
      return node.kind === "workflow" ? "Workflow running" : "Working";
    case "waiting":
      return node.detail ?? "Waiting";
    case "needs_you":
      return "Needs you";
    case "failed":
      return "Failed";
    case "stalled":
      return "Stalled";
    case "stopped":
      return "Stopped";
    case "completed":
      return "Done";
    case "unknown":
      return "Offline";
  }
}

function groupTone(status: CanonicalThreadStatus): DependencyTimelineRow["tone"] {
  switch (status.group) {
    case "Needs you":
      return "waiting";
    case "Working":
      return "working";
    case "Waiting":
      return "background";
    case "Offline":
      return "unknown";
    case "Resolved":
      return "resolved";
    case "Idle":
      return status.idleReason?.kind === "failed" || status.idleReason?.kind === "stalled"
        ? "failed"
        : "idle";
  }
}

function formatTickOffset(ms: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 45) return "Now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `-${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `-${hours}h`;
  return `-${Math.round(hours / 24)}d`;
}

/**
 * Builds a compact Gantt / dependency timeline model for the opt-in Timeline
 * view in ThreadsPane. Orders active, waiting, and needs-you chains first,
 * keeps nested dependencies attached under their root, and normalizes all bar
 * coordinates into `[minMs, maxMs]`.
 */
export function buildDependencyTimeline(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly statuses: ReadonlyMap<string, CanonicalThreadStatus>;
  readonly dependencies: ReadonlyMap<string, ThreadDependencySummary>;
  readonly nowMs: number;
  readonly maxRoots?: number;
}): DependencyTimelineModel {
  const maxRoots = input.maxRoots ?? 40;
  const groupRank: Record<CanonicalThreadGroup, number> = {
    "Needs you": 0,
    Working: 1,
    Waiting: 2,
    Offline: 3,
    Idle: 4,
    Resolved: 5,
  };

  const orderedRoots = [...input.threads]
    .sort((a, b) => {
      const sa = input.statuses.get(shellKey(a.environmentId, a.id));
      const sb = input.statuses.get(shellKey(b.environmentId, b.id));
      const ra = sa ? groupRank[sa.group] : 4;
      const rb = sb ? groupRank[sb.group] : 4;
      if (ra !== rb) return ra - rb;
      const da = input.dependencies.get(shellKey(a.environmentId, a.id))?.activeCount ?? 0;
      const db = input.dependencies.get(shellKey(b.environmentId, b.id))?.activeCount ?? 0;
      if (da !== db) return db - da;
      return parseMs(b.updatedAt, 0) - parseMs(a.updatedAt, 0);
    })
    .slice(0, maxRoots);

  const totalRoots = input.threads.length;
  const hiddenRoots = Math.max(0, totalRoots - orderedRoots.length);
  const rows: DependencyTimelineRow[] = [];
  const edges: DependencyTimelineEdge[] = [];
  const rowIdByNodeKey = new Map<string, string>();
  let liveMinMs = Number.POSITIVE_INFINITY;
  let activeMinMs = Number.POSITIVE_INFINITY;
  let allMinMs = Number.POSITIVE_INFINITY;
  let maxMs = input.nowMs;

  for (const thread of orderedRoots) {
    const key = shellKey(thread.environmentId, thread.id);
    const status = input.statuses.get(key) ?? classifyCanonicalThreadStatus({ thread });
    const deps = input.dependencies.get(key) ?? EMPTY_DEPENDENCY_SUMMARY;
    const isActive =
      status.group === "Working" || status.group === "Waiting" || status.group === "Needs you";
    const hasLiveExecution =
      status.group === "Working" ||
      status.group === "Needs you" ||
      deps.activeNodes.some(
        (node) =>
          node.kind === "subagent" ||
          node.kind === "thread_wait" ||
          node.kind === "workflow" ||
          node.kind === "background_task",
      );
    const startMs = parseMs(
      thread.latestRun?.startedAt ?? thread.latestRun?.requestedAt ?? thread.createdAt,
      input.nowMs - 5 * 60_000,
    );
    const rawEndMs = isActive
      ? input.nowMs
      : parseMs(thread.latestRun?.completedAt ?? thread.updatedAt, startMs + 60_000);
    const endMs = Math.max(startMs + 15_000, Math.min(rawEndMs, input.nowMs));

    if (startMs < allMinMs) allMinMs = startMs;
    if (isActive && startMs < activeMinMs) activeMinMs = startMs;
    if (hasLiveExecution && startMs < liveMinMs) liveMinMs = startMs;
    if (endMs > maxMs) maxMs = endMs;

    const rootRowId = `row:${key}`;
    rowIdByNodeKey.set(key, rootRowId);
    rows.push({
      id: rootRowId,
      kind: "root",
      title: thread.title || "Untitled thread",
      group: status.group,
      statusLabel: status.waitLabel ?? status.idleReason?.label ?? status.group,
      tone: groupTone(status),
      depth: 0,
      parentRowId: null,
      environmentId: thread.environmentId,
      threadId: thread.id,
      startMs,
      endMs,
      isActive,
    });

    for (const node of deps.nodes) {
      const nodeRowId = `row:${key}:${node.key}`;
      const parentRowId = rowIdByNodeKey.get(node.parentKey) ?? rootRowId;
      rowIdByNodeKey.set(node.key, nodeRowId);

      const nodeActive = isDependencyStatusActive(node.status);
      const nodeStartMs = parseMs(node.startedAt, startMs);
      const nodeRawEndMs = nodeActive
        ? input.nowMs
        : parseMs(node.completedAt, Math.max(nodeStartMs + 30_000, endMs));
      const nodeEndMs = Math.max(nodeStartMs + 10_000, Math.min(nodeRawEndMs, input.nowMs));

      if (nodeStartMs < allMinMs) allMinMs = nodeStartMs;
      if (nodeActive && nodeStartMs < activeMinMs) activeMinMs = nodeStartMs;
      if (
        nodeActive &&
        node.kind !== "pr_watch" &&
        node.kind !== "external_wait" &&
        nodeStartMs < liveMinMs
      ) {
        liveMinMs = nodeStartMs;
      }
      if (nodeEndMs > maxMs) maxMs = nodeEndMs;

      rows.push({
        id: nodeRowId,
        kind: node.kind,
        title: node.label,
        group: nodeActive
          ? node.status === "needs_you"
            ? "Needs you"
            : node.status === "working"
              ? "Working"
              : "Waiting"
          : node.status === "completed"
            ? "Resolved"
            : "Idle",
        statusLabel: nodeStatusLabel(node),
        tone: nodeTone(node.status),
        depth: node.depth,
        parentRowId,
        environmentId: node.environmentId,
        threadId: node.threadId,
        startMs: nodeStartMs,
        endMs: nodeEndMs,
        isActive: nodeActive,
      });

      edges.push({
        fromRowId: parentRowId,
        toRowId: nodeRowId,
        kind: node.kind,
      });
    }
  }

  let minMs = Number.isFinite(liveMinMs)
    ? liveMinMs
    : Number.isFinite(activeMinMs)
      ? activeMinMs
      : allMinMs;
  if (!Number.isFinite(minMs) || minMs >= maxMs) {
    minMs = input.nowMs - 30 * 60_000;
    maxMs = input.nowMs;
  }

  const span = Math.max(60_000, maxMs - minMs);
  const ticks: DependencyTimelineTick[] = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
    const ms = Math.round(minMs + span * fraction);
    return {
      ms,
      percent: Math.round(fraction * 100),
      label: formatTickOffset(ms, input.nowMs),
    };
  });

  return { minMs, maxMs, totalRoots, hiddenRoots, rows, edges, ticks };
}
