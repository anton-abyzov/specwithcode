import { useMemo } from "react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { ThreadLinkTarget } from "@specweave-studio/client-runtime/state/threads";
import { presentArchivedSnapshot, useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import {
  useThreadLinkTargets,
  useThreadShells,
  useThreadShellsForProjectRefs,
} from "../state/entities";
import { departedLinkSeats, projectExecutionScopes, logicalProjectThreads } from "./projectDomain";

const NO_PROJECTS: readonly EnvironmentProject[] = [];
const NO_ARCHIVED_ENVIRONMENTS: readonly EnvironmentId[] = [];

/** Archived rows first, live rows replacing them: a reopened thread shows its live state. */
function mergeShells(
  archived: readonly EnvironmentThreadShell[],
  live: readonly EnvironmentThreadShell[],
): EnvironmentThreadShell[] {
  const rows = new Map<string, EnvironmentThreadShell>();
  for (const row of archived) rows.set(`${row.environmentId}:${row.id}`, row);
  for (const row of live) rows.set(`${row.environmentId}:${row.id}`, row);
  return [...rows.values()];
}

const mergedShellsCache = new WeakMap<
  readonly EnvironmentThreadShell[],
  WeakMap<readonly EnvironmentThreadShell[], readonly EnvironmentThreadShell[]>
>();

function mergeShellsShared(
  archived: readonly EnvironmentThreadShell[],
  live: readonly EnvironmentThreadShell[],
): readonly EnvironmentThreadShell[] {
  let byLive = mergedShellsCache.get(archived);
  if (!byLive) {
    byLive = new WeakMap();
    mergedShellsCache.set(archived, byLive);
  }
  let merged = byLive.get(live);
  if (!merged) {
    merged = mergeShells(archived, live);
    byLive.set(live, merged);
  }
  return merged;
}

const mergedLinkTargetsCache = new WeakMap<
  readonly EnvironmentThreadShell[],
  WeakMap<readonly ThreadLinkTarget[], Map<string, readonly ThreadLinkTarget[]>>
>();

function mergeLinkTargetsShared(
  archived: readonly EnvironmentThreadShell[],
  liveLinkTargets: readonly ThreadLinkTarget[],
  environmentId: string,
): readonly ThreadLinkTarget[] {
  if (archived.length === 0) return liveLinkTargets;
  let byLive = mergedLinkTargetsCache.get(archived);
  if (!byLive) {
    byLive = new WeakMap();
    mergedLinkTargetsCache.set(archived, byLive);
  }
  let byEnv = byLive.get(liveLinkTargets);
  if (!byEnv) {
    byEnv = new Map();
    byLive.set(liveLinkTargets, byEnv);
  }
  let cached = byEnv.get(environmentId);
  if (cached) return cached;
  const rows = new Map<string, ThreadLinkTarget>();
  for (const row of archived) if (row.environmentId === environmentId) rows.set(row.id, row);
  if (rows.size === 0) {
    byEnv.set(environmentId, liveLinkTargets);
    return liveLinkTargets;
  }
  for (const row of liveLinkTargets) rows.set(row.id, row);
  cached = [...rows.values()];
  byEnv.set(environmentId, cached);
  return cached;
}

/**
 * Only the threads that belong to one of the project's own scopes, archived or live.
 * The right panel's every-host list is for placing an open thread; anything counted
 * as the project's own, such as its artifacts, reads this instead.
 */
export function ownProjectShells(
  shells: readonly EnvironmentThreadShell[],
  refs: readonly { readonly environmentId: string; readonly projectId: string }[],
): EnvironmentThreadShell[] {
  const own = new Set(refs.map((ref) => `${ref.environmentId}:${ref.projectId}`));
  return shells.filter((shell) => own.has(`${shell.environmentId}:${shell.projectId}`));
}

/**
 * A project's threads. Live rows come from the project's own shell list, so an
 * update to another project's thread renders nothing here. Every host's threads
 * are read only while `withEveryThread` is set: the right panel needs them to
 * place an open thread, a subagent or a fork, whatever project it names.
 * Archived snapshots are fetched lazily only when `includeArchived` is true.
 */
export function useProjectThreadInventory(
  project: EnvironmentProject,
  iconCheckouts: readonly EnvironmentProject[],
  mainCoordinatorId: ThreadId | null,
  withEveryThread = true,
  /** Every project the window has loaded: a linked seat's own view of the link. */
  loadedProjects: readonly EnvironmentProject[] = NO_PROJECTS,
  /** Load archived snapshots on demand (Resolved expanded, searching, or missing deep link). */
  includeArchived = false,
) {
  // A string, so an unrelated project's update keeps the scopes as they are.
  const departedKey = useMemo(
    () => departedLinkSeats(project, iconCheckouts, loadedProjects).join("\n"),
    [project, iconCheckouts, loadedProjects],
  );
  const executionScopes = useMemo(() => {
    const departed = new Set(departedKey.split("\n"));
    return projectExecutionScopes(project, iconCheckouts).filter(
      (scope) => !departed.has(`${scope.environmentId}:${scope.projectId}`),
    );
  }, [project, iconCheckouts, departedKey]);
  const archivedEnvironmentIds = useMemo(
    () =>
      includeArchived
        ? [...new Set(executionScopes.map((scope) => scope.environmentId))]
        : NO_ARCHIVED_ENVIRONMENTS,
    [executionScopes, includeArchived],
  );
  const archived = useArchivedThreadSnapshots(archivedEnvironmentIds);
  // Presented once globally per archive answer and shared across kept project views.
  const archivedRows = useMemo(() => {
    if (!includeArchived || archived.snapshots.length === 0) {
      return [] as readonly EnvironmentThreadShell[];
    }
    if (archived.snapshots.length === 1) {
      const entry = archived.snapshots[0]!;
      return presentArchivedSnapshot(entry.environmentId, entry.snapshot);
    }
    return archived.snapshots.flatMap((entry) =>
      presentArchivedSnapshot(entry.environmentId, entry.snapshot),
    );
  }, [archived.snapshots, includeArchived]);
  const projectRefs = useMemo(
    () =>
      executionScopes.map((scope) => ({
        environmentId: scope.environmentId,
        projectId: scope.projectId,
      })),
    [executionScopes],
  );
  const projectLive = useThreadShellsForProjectRefs(projectRefs);
  const everyLive = useThreadShells(withEveryThread);
  // Narrow archived rows to this project before merging so we never build a full-host Map per project.
  const projectShells = useMemo(() => {
    const ownArchived =
      archivedRows.length === 0 ? archivedRows : ownProjectShells(archivedRows, projectRefs);
    if (ownArchived.length === 0) return projectLive;
    return mergeShells(ownArchived, projectLive);
  }, [archivedRows, projectLive, projectRefs]);
  const shells = useMemo(() => {
    if (!withEveryThread) return projectShells;
    if (archivedRows.length === 0) return everyLive;
    return mergeShellsShared(archivedRows, everyLive);
  }, [withEveryThread, archivedRows, everyLive, projectShells]);
  const workers = useMemo(
    () =>
      logicalProjectThreads(
        projectShells,
        executionScopes.map((scope) =>
          scope.environmentId === project.environmentId && scope.projectId === project.id
            ? { ...scope, coordinatorThreadId: mainCoordinatorId }
            : scope,
        ),
        Boolean(project.workspaceSettings?.logicalProject),
      ),
    [projectShells, executionScopes, project, mainCoordinatorId],
  );
  // What a link in the project's messages may name: any thread of its host, live or not.
  const liveLinkTargets = useThreadLinkTargets(project.environmentId);
  const linkTargets = useMemo(
    () => mergeLinkTargetsShared(archivedRows, liveLinkTargets, project.environmentId),
    [archivedRows, liveLinkTargets, project.environmentId],
  );
  return { executionScopes, archived, shells, projectShells, workers, linkTargets };
}
