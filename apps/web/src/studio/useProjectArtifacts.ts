/**
 * The project's artifacts for the shelf above Threads and the Library's
 * Artifacts view: the Library snapshot, designs and what this device's thread
 * artifact lists recorded, with the person's pins. Pins live on this device,
 * per project, as a thread's artifact pins do.
 */
import type {
  DesignSummary,
  EnvironmentId,
  ProjectId,
  ProjectLibrarySnapshot,
  ThreadId,
} from "@specweave-studio/contracts";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import * as Schema from "effect/Schema";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  artifactShelfStorageKey,
  readOriginSnapshot,
  SNAPSHOT_INDEX_KEY,
} from "../components/chat/useArtifactShelfState";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useEnvironmentQuery } from "../state/query";
import {
  collectProjectArtifacts,
  type ProjectArtifact,
  type ProjectArtifactThread,
  type ProjectThreadArtifacts,
} from "./projectArtifacts";
import { projectWorkspace } from "./projectWorkspace";
import { useProjectArtifactApps } from "./useInstalledArtifactApps";

/** Prefix of the per-thread artifact list snapshots `readOriginSnapshot` reads. */
const THREAD_SNAPSHOT_PREFIX = "studio:artifact-shelf:v2:";

/** Collect the few localStorage keys that actually hold a per-thread artifact snapshot. */
function listStoredArtifactShelfKeys(): ReadonlySet<string> {
  const keys = new Set<string>();
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(THREAD_SNAPSHOT_PREFIX) && key !== SNAPSHOT_INDEX_KEY) {
        keys.add(key);
      }
    }
  } catch {
    /* storage unavailable */
  }
  return keys;
}

/**
 * Bumps when a thread's artifact list snapshot is written, here or in another
 * window, so the shelf picks up files a thread makes while it is open.
 */
function useThreadSnapshotVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = (key: string | null | undefined) => {
      if (key == null || key.startsWith(THREAD_SNAPSHOT_PREFIX)) setVersion((n) => n + 1);
    };
    const onLocal = (event: Event) => bump((event as CustomEvent<{ key?: string }>).detail?.key);
    const onStorage = (event: StorageEvent) => bump(event.key);
    window.addEventListener("studio:local_storage_change", onLocal);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("studio:local_storage_change", onLocal);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return version;
}

const PinsSchema = Schema.Array(Schema.String);
const NO_PINS: ReadonlyArray<string> = [];
/** Enough for any project; the oldest pin drops first past it. */
const PIN_LIMIT = 200;

export function projectArtifactPinsKey(environmentId: EnvironmentId, projectId: ProjectId) {
  return `studio:project-artifacts:v1:${environmentId}:${projectId}`;
}

export function useProjectArtifactPins(environmentId: EnvironmentId, projectId: ProjectId) {
  const [stored, setStored] = useLocalStorage(
    projectArtifactPinsKey(environmentId, projectId),
    NO_PINS,
    PinsSchema,
  );
  const pinned = useMemo(() => new Set(stored), [stored]);
  const setPinned = useCallback(
    (id: string, on: boolean) =>
      setStored((current) => {
        const rest = current.filter((entry) => entry !== id);
        return on ? [...rest, id].slice(-PIN_LIMIT) : rest;
      }),
    [setStored],
  );
  return { pinned, setPinned };
}

function toProjectArtifactThread(thread: EnvironmentThreadShell): ProjectArtifactThread {
  return {
    environmentId: thread.environmentId,
    threadId: thread.id,
    title: thread.title || "Untitled thread",
    root: thread.worktreePath,
  };
}

export interface ProjectArtifacts {
  readonly artifacts: ReadonlyArray<ProjectArtifact>;
  readonly library: ProjectLibrarySnapshot | null;
  readonly loaded: boolean;
  /** Why the project's files could not be read, when they could not. */
  readonly error: string | null;
  readonly setPinned: (id: string, on: boolean) => void;
  readonly refresh: () => void;
}

export function useProjectArtifacts(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Null when the project has no folder attached. */
  readonly workspaceRoot: string | null;
  readonly enabled: boolean;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly designs: ReadonlyArray<DesignSummary>;
}): ProjectArtifacts {
  const { environmentId, projectId, workspaceRoot, threads, designs } = input;
  const query = useEnvironmentQuery(
    input.enabled ? projectWorkspace.library({ environmentId, input: { projectId } }) : null,
  );
  const library = query.data ?? null;
  const { pinned, setPinned } = useProjectArtifactPins(environmentId, projectId);

  const snapshotVersion = useThreadSnapshotVersion();
  const storedShelfKeys = useMemo(() => {
    void snapshotVersion;
    return listStoredArtifactShelfKeys();
  }, [snapshotVersion]);

  // Only threads with a persisted shelf snapshot on this device contribute entries,
  // so avoid serializing thousands of historical threads on every live shell tick.
  const threadKey =
    storedShelfKeys.size === 0
      ? ""
      : (() => {
          const matched: string[] = [];
          for (const thread of threads) {
            if (thread.deletedAt !== null) continue;
            if (
              !storedShelfKeys.has(
                artifactShelfStorageKey({
                  environmentId: thread.environmentId,
                  threadId: thread.id,
                }),
              )
            ) {
              continue;
            }
            matched.push(
              `${thread.environmentId}\u0000${thread.id}\u0000${thread.title}\u0000${thread.worktreePath ?? ""}`,
            );
          }
          return matched.join("\u0001");
        })();
  const threadArtifacts = useMemo(() => {
    // Read again whenever a snapshot is written.
    void snapshotVersion;
    if (threadKey === "") return [] as ProjectThreadArtifacts[];
    const result: ProjectThreadArtifacts[] = [];
    for (const line of threadKey.split("\u0001")) {
      const [threadEnvironment, threadId, title, root] = line.split("\u0000") as [
        string,
        string,
        string,
        string,
      ];
      const thread = {
        environmentId: threadEnvironment,
        threadId,
        title: title || "Untitled thread",
        root: root || null,
      } as ProjectArtifactThread;
      const entries = readOriginSnapshot(thread);
      if (entries.length > 0) result.push({ thread, entries });
    }
    return result;
  }, [threadKey, snapshotVersion]);

  const rawThreadsById = useMemo(() => {
    const map = new Map<string, EnvironmentThreadShell>();
    for (const thread of threads) {
      map.set(thread.id, thread);
    }
    return map;
  }, [threads]);

  // A report names a thread on the Library's own machine; a deleted shell or a
  // same-id thread elsewhere must not stand in for it.
  const { rawReportThreadsById, deletedReportThreadIds } = useMemo(() => {
    const map = new Map<string, EnvironmentThreadShell>();
    const deleted = new Set<string>();
    for (const thread of threads) {
      if (thread.environmentId !== environmentId) continue;
      if (thread.deletedAt !== null) {
        deleted.add(thread.id);
        continue;
      }
      map.set(thread.id, thread);
    }
    return { rawReportThreadsById: map, deletedReportThreadIds: deleted };
  }, [threads, environmentId]);

  // Server-verified report ownership metadata keeps archived-thread reports visible
  // before archived shells are loaded on demand.
  const fallbackReportThreadTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const report of library?.reports ?? []) {
      if (report.threadTitle !== undefined && !map.has(report.threadId)) {
        map.set(report.threadId, report.threadTitle);
      }
    }
    return map;
  }, [library?.reports]);

  const appMatchThreads = useMemo<
    ReadonlyArray<{ readonly environmentId: string; readonly id: string }>
  >(() => {
    if (fallbackReportThreadTitles.size === 0) return threads;
    let extra: Array<{ readonly environmentId: string; readonly id: string }> | null = null;
    for (const threadId of fallbackReportThreadTitles.keys()) {
      if (rawReportThreadsById.has(threadId) || deletedReportThreadIds.has(threadId)) continue;
      if (extra === null) extra = [...threads];
      extra.push({ environmentId, id: threadId });
    }
    return extra ?? threads;
  }, [
    deletedReportThreadIds,
    environmentId,
    fallbackReportThreadTitles,
    rawReportThreadsById,
    threads,
  ]);
  const apps = useProjectArtifactApps(appMatchThreads, { environmentId, projectId });
  const artifactRoot = library?.workspaceRoot ?? workspaceRoot;
  const artifacts = useMemo(
    () =>
      // A project with no folder, and no library folder from its machine, lists nothing yet.
      artifactRoot === null
        ? []
        : collectProjectArtifacts({
            workspaceRoot: artifactRoot,
            library,
            designs,
            threadArtifacts,
            threadOf: (threadId) => {
              const thread = rawThreadsById.get(threadId);
              return thread ? toProjectArtifactThread(thread) : null;
            },
            reportThreadOf: (threadId) => {
              const thread = rawReportThreadsById.get(threadId);
              if (thread) return toProjectArtifactThread(thread);
              if (deletedReportThreadIds.has(threadId)) return null;
              const fallbackTitle = fallbackReportThreadTitles.get(threadId);
              if (fallbackTitle === undefined) return null;
              return {
                environmentId,
                threadId: threadId as ThreadId,
                title: fallbackTitle || "Untitled thread",
                root: null,
              };
            },
            pinned,
            apps,
          }),
    [
      library,
      artifactRoot,
      designs,
      threadArtifacts,
      rawThreadsById,
      rawReportThreadsById,
      deletedReportThreadIds,
      fallbackReportThreadTitles,
      environmentId,
      pinned,
      apps,
    ],
  );

  return {
    artifacts,
    library,
    // Disconnected, there is nothing to wait for: show what this device has.
    loaded: !input.enabled || library !== null || query.error !== null || !query.isPending,
    error: query.error,
    setPinned,
    refresh: query.refresh,
  };
}
