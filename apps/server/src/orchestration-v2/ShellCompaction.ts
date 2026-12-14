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

type ShellLineage = Pick<OrchestrationV2ThreadShell, "projectId" | "purpose"> & {
  readonly lineage: Pick<
    OrchestrationV2ThreadShell["lineage"],
    "parentThreadId" | "relationshipToParent"
  >;
};

/**
 * Pure lineage predicate: true for a thread that belongs inside its parent
 * thread rather than in the project thread list (non-coordinator subagents and
 * advisor children). Matches client `isNestedSubagentThread` independently of
 * pin or activity retention so ancestor chains are never skipped for pinned
 * nested children.
 */
export function isNestedSubagentShell(
  shell: ShellLineage,
  projectsById: ReadonlyMap<string, OrchestrationProjectShell>,
): boolean {
  const parentId = shell.lineage.parentThreadId;
  if (parentId === null) return false;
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
 * pins, delegation state, or pending user action and must stay in a compact
 * snapshot (together with its full ancestor chain).
 */
export function shouldRetainNestedSubagent(
  shell: OrchestrationV2ThreadShell,
  parent: OrchestrationV2ThreadShell | undefined,
  activeSubagentChildIds?: ReadonlySet<string>,
): boolean {
  if (shell.pinnedAt !== null && shell.pinnedAt !== undefined) return true;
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
 * pinned/active/attention/unread nested subagents, and their full ancestor
 * chains, then strip stale `limitRecovery` and non-essential `routing`.
 */
export function compactActiveThreadShells(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly activeSubagentChildIds?: ReadonlySet<string>;
  readonly extraThreads?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;
}): ReadonlyArray<OrchestrationV2ThreadShell> {
  const projectsById = indexProjectsById(input.projects);
  const byId = new Map(input.threads.map((thread) => [thread.id, thread] as const));
  const lookup = (id: ThreadId) => byId.get(id) ?? input.extraThreads?.get(id);
  const retainedIds = new Set<ThreadId>();
  const retainedExtra: Array<OrchestrationV2ThreadShell> = [];

  for (const thread of input.threads) {
    if (!isNestedSubagentShell(thread, projectsById)) {
      retainedIds.add(thread.id);
      continue;
    }
    const parent =
      thread.lineage.parentThreadId === null ? undefined : lookup(thread.lineage.parentThreadId);
    if (!shouldRetainNestedSubagent(thread, parent, input.activeSubagentChildIds)) {
      continue;
    }
    retainedIds.add(thread.id);
    // Keep every non-deleted ancestor (including archived bridge parents) up to
    // the host thread so subtree rollups and nested popover hierarchy stay intact.
    let currentParentId = thread.lineage.parentThreadId;
    for (let depth = 0; currentParentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
      if (retainedIds.has(currentParentId)) break;
      const ancestor = lookup(currentParentId);
      if (ancestor === undefined || ancestor.deletedAt !== null) break;
      retainedIds.add(ancestor.id);
      if (!byId.has(ancestor.id)) {
        retainedExtra.push(ancestor);
      }
      if (!isNestedSubagentShell(ancestor, projectsById)) break;
      currentParentId = ancestor.lineage.parentThreadId;
    }
  }

  const result: Array<OrchestrationV2ThreadShell> = [];
  for (const thread of input.threads) {
    if (!retainedIds.has(thread.id)) continue;
    result.push(compactThreadShellForWire(thread));
  }
  for (const thread of retainedExtra) {
    result.push(compactThreadShellForWire(thread));
  }
  return result;
}

/**
 * Compact active thread shells while resolving any cross-archive bridge
 * ancestors (e.g., an active running/pinned grandchild whose intermediate
 * parent is archived). Issues zero extra reads when all active chains stay
 * inside the active snapshot.
 */
export function compactActiveThreadShellsWithAncestors<E, R>(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly activeSubagentChildIds?: ReadonlySet<string>;
  readonly loadThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E, R>;
}): Effect.Effect<ReadonlyArray<OrchestrationV2ThreadShell>, E, R> {
  return Effect.gen(function* () {
    const projectsById = indexProjectsById(input.projects);
    const byId = new Map(input.threads.map((thread) => [thread.id, thread] as const));
    const extraThreads = new Map<ThreadId, OrchestrationV2ThreadShell>();
    const missingChecked = new Set<ThreadId>();

    const loadMissingChain = (startParentId: ThreadId | null) =>
      Effect.gen(function* () {
        let currentId = startParentId;
        for (let depth = 0; currentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
          if (byId.has(currentId) || extraThreads.has(currentId) || missingChecked.has(currentId)) {
            const known = byId.get(currentId) ?? extraThreads.get(currentId);
            if (known === undefined || !isNestedSubagentShell(known, projectsById)) break;
            currentId = known.lineage.parentThreadId;
            continue;
          }
          missingChecked.add(currentId);
          const loaded = yield* input.loadThreadShell(currentId);
          if (loaded === null || loaded.deletedAt !== null) break;
          extraThreads.set(loaded.id, loaded);
          if (!isNestedSubagentShell(loaded, projectsById)) break;
          currentId = loaded.lineage.parentThreadId;
        }
      });

    for (const thread of input.threads) {
      if (!isNestedSubagentShell(thread, projectsById)) continue;
      const parentId = thread.lineage.parentThreadId;
      if (parentId === null) continue;
      // Only fetch an archived direct parent when this child may be retained
      // (either already retained on its own, or its archived parent could be active).
      const directParent = byId.get(parentId);
      if (
        directParent === undefined &&
        !shouldRetainNestedSubagent(thread, undefined, input.activeSubagentChildIds)
      ) {
        continue;
      }
      if (
        directParent !== undefined &&
        !shouldRetainNestedSubagent(thread, directParent, input.activeSubagentChildIds)
      ) {
        continue;
      }
      // Walk up from this retained child and load any missing archived ancestors.
      let walkId: ThreadId | null = parentId;
      for (let depth = 0; walkId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
        const active = byId.get(walkId);
        if (active !== undefined) {
          if (!isNestedSubagentShell(active, projectsById)) break;
          walkId = active.lineage.parentThreadId;
          continue;
        }
        yield* loadMissingChain(walkId);
        break;
      }
    }

    return compactActiveThreadShells({
      threads: input.threads,
      projects: input.projects,
      ...(input.activeSubagentChildIds === undefined
        ? {}
        : { activeSubagentChildIds: input.activeSubagentChildIds }),
      ...(extraThreads.size === 0 ? {} : { extraThreads }),
    });
  });
}

/**
 * Compact archived thread shells for the wire: omit unpinned archived nested
 * subagents unless they bridge a retained archived descendant (such as a pinned
 * grandchild) or an explicitly required ancestor ID, and strip stale
 * `limitRecovery` and non-essential `routing`.
 */
export function compactArchivedThreadShells(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly requiredAncestorIds?: ReadonlySet<ThreadId>;
  readonly extraThreads?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;
}): ReadonlyArray<OrchestrationV2ThreadShell> {
  const { archived, bridges } = selectArchivedThreads(input);
  return [...archived, ...bridges].map(compactThreadShellForWire);
}

// The database can determine membership from lineage and pin state before
// reading runs, messages or tools. Keep the exact same policy on the wire.
type ArchiveLink = ShellLineage &
  Pick<OrchestrationV2ThreadShell, "id" | "deletedAt"> & {
    readonly pinnedAt?: string | OrchestrationV2ThreadShell["pinnedAt"];
  };

export function selectArchivedThreads<T extends ArchiveLink>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly requiredAncestorIds?: ReadonlySet<ThreadId>;
  readonly extraThreads?: ReadonlyMap<ThreadId, T>;
}) {
  const projectsById = indexProjectsById(input.projects);
  const byId = new Map(input.threads.map((thread) => [thread.id, thread] as const));
  const lookup = (id: ThreadId) => byId.get(id) ?? input.extraThreads?.get(id);
  const retainedIds = new Set<ThreadId>();
  const retainedExtra: Array<T> = [];

  const retainAncestors = (startParentId: ThreadId | null) => {
    let currentParentId = startParentId;
    for (let depth = 0; currentParentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
      if (retainedIds.has(currentParentId)) break;
      const ancestor = lookup(currentParentId);
      if (ancestor === undefined || ancestor.deletedAt !== null) break;
      if (!byId.has(ancestor.id)) {
        // Active host threads are never omitted from the active snapshot, so
        // only omitted active nested subagents need to ride as bridge rows.
        if (!isNestedSubagentShell(ancestor, projectsById)) break;
        retainedIds.add(ancestor.id);
        retainedExtra.push(ancestor);
      } else {
        retainedIds.add(ancestor.id);
      }
      if (!isNestedSubagentShell(ancestor, projectsById)) break;
      currentParentId = ancestor.lineage.parentThreadId;
    }
  };

  for (const thread of input.threads) {
    const nested = isNestedSubagentShell(thread, projectsById);
    const pinned = thread.pinnedAt !== null && thread.pinnedAt !== undefined;
    const required = input.requiredAncestorIds?.has(thread.id) === true;
    if (nested && !pinned && !required) {
      continue;
    }
    retainedIds.add(thread.id);
    if (nested) {
      retainAncestors(thread.lineage.parentThreadId);
    }
  }

  return {
    archived: input.threads.filter((thread) => retainedIds.has(thread.id)),
    bridges: retainedExtra,
  };
}

/**
 * Compact archived thread shells while resolving any omitted active nested
 * bridge ancestors (e.g., an archived pinned grandchild whose intermediate
 * parent is an idle, unpinned active subagent omitted from the active snapshot).
 * Issues zero extra reads when all retained archived chains stay in the archive.
 */
export function compactArchivedThreadShellsWithAncestors<E, R>(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly requiredAncestorIds?: ReadonlySet<ThreadId>;
  readonly loadThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E, R>;
}): Effect.Effect<ReadonlyArray<OrchestrationV2ThreadShell>, E, R> {
  return Effect.gen(function* () {
    const projectsById = indexProjectsById(input.projects);
    const byId = new Map(input.threads.map((thread) => [thread.id, thread] as const));
    const extraThreads = new Map<ThreadId, OrchestrationV2ThreadShell>();
    const missingChecked = new Set<ThreadId>();

    const loadMissingChain = (startParentId: ThreadId | null) =>
      Effect.gen(function* () {
        let currentId = startParentId;
        for (let depth = 0; currentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
          if (byId.has(currentId) || extraThreads.has(currentId) || missingChecked.has(currentId)) {
            const known = byId.get(currentId) ?? extraThreads.get(currentId);
            if (known === undefined || !isNestedSubagentShell(known, projectsById)) break;
            currentId = known.lineage.parentThreadId;
            continue;
          }
          missingChecked.add(currentId);
          const loaded = yield* input.loadThreadShell(currentId);
          if (loaded === null || loaded.deletedAt !== null) break;
          if (!isNestedSubagentShell(loaded, projectsById)) break;
          extraThreads.set(loaded.id, loaded);
          currentId = loaded.lineage.parentThreadId;
        }
      });

    for (const thread of input.threads) {
      const nested = isNestedSubagentShell(thread, projectsById);
      const pinned = thread.pinnedAt !== null && thread.pinnedAt !== undefined;
      const required = input.requiredAncestorIds?.has(thread.id) === true;
      if (!nested || (!pinned && !required)) continue;
      let walkId = thread.lineage.parentThreadId;
      for (let depth = 0; walkId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
        const archived = byId.get(walkId);
        if (archived !== undefined) {
          if (!isNestedSubagentShell(archived, projectsById)) break;
          walkId = archived.lineage.parentThreadId;
          continue;
        }
        yield* loadMissingChain(walkId);
        break;
      }
    }

    return compactArchivedThreadShells({
      threads: input.threads,
      projects: input.projects,
      ...(input.requiredAncestorIds === undefined
        ? {}
        : { requiredAncestorIds: input.requiredAncestorIds }),
      ...(extraThreads.size === 0 ? {} : { extraThreads }),
    });
  });
}

/**
 * Resolve omitted nested-subagent ancestors for a live shell batch in strict
 * delivery order. Callers may load per-event shells concurrently first, then
 * run this helper sequentially so `knownThreadIds` advances in exact stream
 * order and the first sibling to reference an omitted parent always carries it.
 */
export function hasKnownChild(
  knownParents: ReadonlyMap<ThreadId, ThreadId | null> | undefined,
  parentId: ThreadId,
): boolean {
  if (knownParents === undefined) return false;
  for (const value of knownParents.values()) {
    if (value === parentId) return true;
  }
  return false;
}

function hasBatchActiveChild(
  entries: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly shell: OrchestrationV2ThreadShell | null;
  }>,
  parentId: ThreadId,
  projectsById: ReadonlyMap<string, OrchestrationProjectShell>,
): boolean {
  return entries.some(
    (entry) =>
      entry.shell !== null &&
      entry.shell.deletedAt === null &&
      entry.shell.archivedAt === null &&
      isNestedSubagentShell(entry.shell, projectsById) &&
      entry.shell.lineage.parentThreadId === parentId,
  );
}

export function resolveCompactBatchThreadShells<E1, R1, E2, R2, E3 = never, R3 = never>(input: {
  readonly entries: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly shell: OrchestrationV2ThreadShell | null;
  }>;
  readonly knownThreadIds: Set<ThreadId>;
  readonly knownParents?: Map<ThreadId, ThreadId | null>;
  readonly getProjectsById: () => Effect.Effect<
    ReadonlyMap<string, OrchestrationProjectShell>,
    E1,
    R1
  >;
  readonly loadThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E2, R2>;
  readonly hasRetainedDescendant?: (threadId: ThreadId) => Effect.Effect<boolean, E3, R3>;
}): Effect.Effect<
  ReadonlyArray<{
    readonly shell: OrchestrationV2ThreadShell | null;
    readonly ancestors?: ReadonlyArray<OrchestrationV2ThreadShell>;
    readonly keepArchivedBridge?: boolean;
  }>,
  E1 | E2 | E3,
  R1 | R2 | R3
> {
  return Effect.gen(function* () {
    const ancestorCache = new Map<ThreadId, OrchestrationV2ThreadShell | null>();
    const recordKnownParent = (
      thread: OrchestrationV2ThreadShell,
      projectsById: ReadonlyMap<string, OrchestrationProjectShell>,
    ) => {
      if (input.knownParents === undefined) return;
      if (isNestedSubagentShell(thread, projectsById)) {
        input.knownParents.set(thread.id, thread.lineage.parentThreadId);
      } else {
        input.knownParents.delete(thread.id);
      }
    };
    const results: Array<{
      readonly shell: OrchestrationV2ThreadShell | null;
      readonly ancestors?: ReadonlyArray<OrchestrationV2ThreadShell>;
      readonly keepArchivedBridge?: boolean;
    }> = [];
    for (const entry of input.entries) {
      const shell = entry.shell;
      if (shell === null) {
        input.knownThreadIds.delete(entry.threadId);
        input.knownParents?.delete(entry.threadId);
        results.push({ shell });
        continue;
      }
      const projectsById = yield* input.getProjectsById();
      let keepArchivedBridge = false;
      if (shell.archivedAt !== null) {
        // When a host or intermediate nested subagent is archived while a
        // retained active nested descendant is still live (either known on this
        // stream, present in this batch, or verified via fallback after an
        // `afterSequence` resume), keep it as a bridge shell and restore any
        // omitted ancestors above it so a later child update never stops at an
        // incomplete chain.
        keepArchivedBridge =
          shell.deletedAt === null &&
          (hasKnownChild(input.knownParents, shell.id) ||
            hasBatchActiveChild(input.entries, shell.id, projectsById) ||
            (input.hasRetainedDescendant !== undefined &&
              (yield* input.hasRetainedDescendant(shell.id))));
        if (!keepArchivedBridge) {
          input.knownThreadIds.delete(entry.threadId);
          input.knownParents?.delete(entry.threadId);
          results.push({ shell });
          continue;
        }
      }
      let ancestors: Array<OrchestrationV2ThreadShell> | undefined;
      if (isNestedSubagentShell(shell, projectsById)) {
        const missing: Array<OrchestrationV2ThreadShell> = [];
        const seen = new Set<ThreadId>([shell.id]);
        let parentId = shell.lineage.parentThreadId;
        for (let depth = 0; parentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
          if (seen.has(parentId) || input.knownThreadIds.has(parentId)) break;
          seen.add(parentId);
          let parentShell: OrchestrationV2ThreadShell | null;
          if (ancestorCache.has(parentId)) {
            parentShell = ancestorCache.get(parentId) ?? null;
          } else {
            parentShell = yield* input.loadThreadShell(parentId);
            ancestorCache.set(parentId, parentShell);
          }
          if (parentShell === null || parentShell.deletedAt !== null) {
            break;
          }
          input.knownThreadIds.add(parentShell.id);
          recordKnownParent(parentShell, projectsById);
          if (!isNestedSubagentShell(parentShell, projectsById)) {
            // Host threads are only attached when archived; active hosts are never omitted.
            if (parentShell.archivedAt !== null) {
              missing.unshift(compactThreadShellForWire(parentShell));
            }
            break;
          }
          missing.unshift(compactThreadShellForWire(parentShell));
          parentId = parentShell.lineage.parentThreadId;
        }
        if (missing.length > 0) ancestors = missing;
      }
      input.knownThreadIds.add(shell.id);
      recordKnownParent(shell, projectsById);
      results.push({
        shell: compactThreadShellForWire(shell),
        ...(ancestors === undefined ? {} : { ancestors }),
        ...(keepArchivedBridge ? { keepArchivedBridge: true } : {}),
      });
    }
    return results;
  });
}

/**
 * Resolve archived live stream items in compact mode: keep unpinned archived
 * nested subagents (or active nested bridges) when they bridge a known archived
 * descendant, and emit any omitted nested ancestors (archived or active) before
 * a newly retained pinned grandchild.
 */
export function resolveCompactArchivedBatchThreadShells<E, R>(input: {
  readonly entries: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly shell: OrchestrationV2ThreadShell | null;
  }>;
  readonly projectsById: ReadonlyMap<string, OrchestrationProjectShell>;
  readonly knownArchivedParents: Map<ThreadId, ThreadId | null>;
  readonly loadThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E, R>;
}): Effect.Effect<
  ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly shell: OrchestrationV2ThreadShell | null;
    readonly omit?: boolean;
    readonly ancestors?: ReadonlyArray<OrchestrationV2ThreadShell>;
    readonly keepActiveBridge?: boolean;
  }>,
  E,
  R
> {
  return Effect.gen(function* () {
    const ancestorCache = new Map<ThreadId, OrchestrationV2ThreadShell | null>();
    const results: Array<{
      readonly threadId: ThreadId;
      readonly shell: OrchestrationV2ThreadShell | null;
      readonly omit?: boolean;
      readonly ancestors?: ReadonlyArray<OrchestrationV2ThreadShell>;
      readonly keepActiveBridge?: boolean;
    }> = [];
    for (const entry of input.entries) {
      const shell = entry.shell;
      if (shell === null) {
        input.knownArchivedParents.delete(entry.threadId);
        results.push({ threadId: entry.threadId, shell });
        continue;
      }
      const nested = isNestedSubagentShell(shell, input.projectsById);
      let keepActiveBridge = false;
      if (shell.archivedAt === null) {
        keepActiveBridge =
          shell.deletedAt === null && nested && hasKnownChild(input.knownArchivedParents, shell.id);
        if (!keepActiveBridge) {
          input.knownArchivedParents.delete(entry.threadId);
          results.push({ threadId: entry.threadId, shell });
          continue;
        }
      }
      const pinned = shell.pinnedAt !== null && shell.pinnedAt !== undefined;
      if (
        !keepActiveBridge &&
        nested &&
        !pinned &&
        !hasKnownChild(input.knownArchivedParents, shell.id)
      ) {
        results.push({ threadId: entry.threadId, shell, omit: true });
        continue;
      }
      let ancestors: Array<OrchestrationV2ThreadShell> | undefined;
      if (nested) {
        const missing: Array<OrchestrationV2ThreadShell> = [];
        const seen = new Set<ThreadId>([shell.id]);
        let parentId = shell.lineage.parentThreadId;
        for (let depth = 0; parentId !== null && depth < MAX_SUBAGENT_DEPTH; depth += 1) {
          if (seen.has(parentId) || input.knownArchivedParents.has(parentId)) break;
          seen.add(parentId);
          let parentShell: OrchestrationV2ThreadShell | null;
          if (ancestorCache.has(parentId)) {
            parentShell = ancestorCache.get(parentId) ?? null;
          } else {
            parentShell = yield* input.loadThreadShell(parentId);
            ancestorCache.set(parentId, parentShell);
          }
          if (parentShell === null || parentShell.deletedAt !== null) {
            break;
          }
          if (!isNestedSubagentShell(parentShell, input.projectsById)) {
            break;
          }
          input.knownArchivedParents.set(parentShell.id, parentShell.lineage.parentThreadId);
          missing.unshift(compactThreadShellForWire(parentShell));
          parentId = parentShell.lineage.parentThreadId;
        }
        if (missing.length > 0) ancestors = missing;
      }
      if (nested) {
        input.knownArchivedParents.set(shell.id, shell.lineage.parentThreadId);
      } else {
        input.knownArchivedParents.delete(shell.id);
      }
      results.push({
        threadId: entry.threadId,
        shell: compactThreadShellForWire(shell),
        ...(ancestors === undefined ? {} : { ancestors }),
        ...(keepActiveBridge ? { keepActiveBridge: true } : {}),
      });
    }
    return results;
  });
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
