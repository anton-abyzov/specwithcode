import {
  isProjectCoordinatorThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

const COORDINATOR_THREAD_PREFIX = "project-coordinator:";
const MAX_SUBAGENT_DEPTH = 16;

const ACTIVE_SHELL_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

const ACTIVE_NATIVE_SUBAGENT_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "starting",
  "running",
  "waiting",
]);

const RESULT_SHELL_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "completed",
  "failed",
]);

function isThreadShellActive(shell: OrchestrationV2ThreadShell): boolean {
  return shell.activeRunId !== null || ACTIVE_SHELL_STATUSES.has(shell.status);
}

function isCoordinatorParentId(
  parentThreadId: string,
  projectsById: ReadonlyMap<string, OrchestrationProjectShell>,
  projectId: string,
): boolean {
  const project = projectsById.get(projectId);
  if (project !== undefined && isProjectCoordinatorThreadId(parentThreadId, project)) {
    return true;
  }
  return parentThreadId.startsWith(COORDINATOR_THREAD_PREFIX);
}

/**
 * True for a thread that lives inside its parent thread rather than in the
 * project thread list: non-coordinator subagents and advisor children.
 * Pinned threads are never omitted so explicit user pins remain reachable.
 */
export function isNestedSubagentShell(
  shell: OrchestrationV2ThreadShell,
  projectsById: ReadonlyMap<string, OrchestrationProjectShell>,
): boolean {
  const parentId = shell.lineage.parentThreadId;
  if (parentId === null) return false;
  if (shell.pinnedAt !== null && shell.pinnedAt !== undefined) return false;
  if (shell.purpose === "advisor") return true;
  if (shell.lineage.relationshipToParent !== "subagent") return false;
  return !isCoordinatorParentId(parentId, projectsById, shell.projectId);
}

/**
 * Keep `routing` on compact wire shells only when list/pre-hydration callers
 * need it (review thread classification or failed-thread fallback lane). Open
 * threads hydrate the full `TaskRoutingDecision` from their thread projection.
 */
export function shouldKeepRoutingInCompactShell(shell: OrchestrationV2ThreadShell): boolean {
  const routing = shell.routing;
  if (routing === undefined || routing === null) return false;
  if (
    routing.taskClass === "review" ||
    routing.reviewFamily !== undefined ||
    routing.reviewAuthorFamily !== undefined
  ) {
    return true;
  }
  return shell.archivedAt === null && shell.deletedAt === null && shell.status === "failed";
}

/**
 * Keep `limitRecovery` on compact wire shells only while it still applies to
 * the thread's current latest run on an active thread. Stale records from
 * superseded runs or archived/deleted threads are dropped on the wire.
 */
export function shouldKeepLimitRecoveryInCompactShell(shell: OrchestrationV2ThreadShell): boolean {
  const recovery = shell.limitRecovery;
  if (recovery === undefined || recovery === null) return false;
  if (shell.archivedAt !== null || shell.deletedAt !== null) return false;
  return shell.latestRunId !== null && recovery.runId === shell.latestRunId;
}

/** Strip stale `limitRecovery` and non-essential `routing` from a compact wire shell. */
export function compactThreadShellForWire(
  shell: OrchestrationV2ThreadShell,
): OrchestrationV2ThreadShell {
  const dropRouting =
    shell.routing !== undefined &&
    shell.routing !== null &&
    !shouldKeepRoutingInCompactShell(shell);
  const dropLimitRecovery =
    shell.limitRecovery !== undefined &&
    shell.limitRecovery !== null &&
    !shouldKeepLimitRecoveryInCompactShell(shell);
  if (!dropRouting && !dropLimitRecovery) return shell;
  return {
    ...shell,
    ...(dropRouting ? { routing: null } : {}),
    ...(dropLimitRecovery ? { limitRecovery: null } : {}),
  };
}

function hasUnreadResultForParent(
  shell: OrchestrationV2ThreadShell,
  parent: OrchestrationV2ThreadShell | undefined,
): boolean {
  if (
    parent === undefined ||
    parent.archivedAt !== null ||
    parent.deletedAt !== null ||
    shell.archivedAt !== null ||
    shell.deletedAt !== null ||
    shell.settledOverride === "settled"
  ) {
    return false;
  }
  if (isThreadShellActive(parent)) return false;
  if (!RESULT_SHELL_STATUSES.has(shell.status)) return false;
  const parentEndedAt =
    parent.latestRunCompletedAt ?? parent.latestRunStartedAt ?? parent.latestRunRequestedAt;
  const childCompletedAt = shell.latestRunCompletedAt;
  if (parentEndedAt == null || childCompletedAt == null) return false;
  return DateTime.toEpochMillis(childCompletedAt) > DateTime.toEpochMillis(parentEndedAt);
}

/**
 * Whether an active nested subagent still affects parent attention, counts,
 * delegation state, or pending user action and must stay in a compact snapshot.
 */
export function shouldRetainNestedSubagent(
  shell: OrchestrationV2ThreadShell,
  parent: OrchestrationV2ThreadShell | undefined,
  activeSubagentChildIds?: ReadonlySet<string>,
): boolean {
  if (isThreadShellActive(shell)) return true;
  if (
    shell.nativeSubagentStatus !== undefined &&
    shell.nativeSubagentStatus !== null &&
    ACTIVE_NATIVE_SUBAGENT_STATUSES.has(shell.nativeSubagentStatus)
  ) {
    return true;
  }
  if (activeSubagentChildIds?.has(shell.id) === true) return true;
  if (shell.pendingRuntimeRequest !== null) return true;
  if (shell.hasActionableProposedPlan) return true;
  if ((shell.heldQueuedCount ?? 0) > 0) return true;
  if ((shell.reportedBlocker?.trim().length ?? 0) > 0) return true;
  if ((shell.reportedWait?.trim().length ?? 0) > 0) return true;
  if ((shell.pendingBackgroundTasks?.length ?? 0) > 0) return true;
  if ((shell.lostBackgroundWork?.length ?? 0) > 0) return true;
  if (shell.snoozedUntil !== null && shell.snoozedUntil !== undefined) return true;
  if (hasUnreadResultForParent(shell, parent)) return true;
  return false;
}

export function indexProjectsById(
  projects: ReadonlyArray<OrchestrationProjectShell>,
): ReadonlyMap<string, OrchestrationProjectShell> {
  return new Map(projects.map((project) => [project.id, project] as const));
}

/**
 * Compact active thread shells for the wire: keep all listed threads, all
 * active/attention/unread nested subagents, and their full ancestor chains,
 * then strip stale `limitRecovery` and non-essential `routing`.
 */
export function compactActiveThreadShells(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly activeSubagentChildIds?: ReadonlySet<string>;
}): ReadonlyArray<OrchestrationV2ThreadShell> {
  const projectsById = indexProjectsById(input.projects);
  const byId = new Map(input.threads.map((thread) => [thread.id, thread] as const));
  const retainedIds = new Set<ThreadId>();

  for (const thread of input.threads) {
    if (!isNestedSubagentShell(thread, projectsById)) {
      retainedIds.add(thread.id);
      continue;
    }
    const parent =
      thread.lineage.parentThreadId === null ? undefined : byId.get(thread.lineage.parentThreadId);
    if (!shouldRetainNestedSubagent(thread, parent, input.activeSubagentChildIds)) {
      continue;
    }
    retainedIds.add(thread.id);
    // Keep every active ancestor up to the host thread so subtree rollups and
    // nested popover hierarchy stay intact.
    let currentParentId = thread.lineage.parentThreadId;
    for (let depth = 0; currentParentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
      if (retainedIds.has(currentParentId)) break;
      const ancestor = byId.get(currentParentId);
      if (ancestor === undefined) break;
      retainedIds.add(ancestor.id);
      currentParentId = ancestor.lineage.parentThreadId;
    }
  }

  const result: Array<OrchestrationV2ThreadShell> = [];
  for (const thread of input.threads) {
    if (!retainedIds.has(thread.id)) continue;
    result.push(compactThreadShellForWire(thread));
  }
  return result;
}

/**
 * Compact archived thread shells for the wire: omit archived nested subagents
 * (they are never listed in Resolved and hydrate on demand when peeked) and
 * strip stale `limitRecovery` and non-essential `routing`.
 */
export function compactArchivedThreadShells(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
}): ReadonlyArray<OrchestrationV2ThreadShell> {
  const projectsById = indexProjectsById(input.projects);
  const result: Array<OrchestrationV2ThreadShell> = [];
  for (const thread of input.threads) {
    if (isNestedSubagentShell(thread, projectsById)) continue;
    result.push(compactThreadShellForWire(thread));
  }
  return result;
}

/**
 * Child thread IDs whose parent subagent projection row is still non-terminal.
 * Retaining those children prevents a stale parent record from ever displaying
 * as permanently running without its child shell to reconcile against.
 */
export function loadActiveSubagentChildIds(
  sql: SqlClient.SqlClient,
): Effect.Effect<ReadonlySet<string>> {
  return sql<{ readonly child_thread_id: string }>`
    SELECT DISTINCT child_thread_id
    FROM orchestration_v2_projection_subagents
    WHERE child_thread_id IS NOT NULL
      AND status IN ('pending', 'starting', 'running', 'waiting')
  `.pipe(
    Effect.map((rows) => new Set(rows.map((row) => row.child_thread_id))),
    Effect.orElseSucceed(() => new Set<string>()),
  );
}
