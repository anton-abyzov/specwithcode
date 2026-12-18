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
  splitProjectArtifacts,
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
  /** This project's: what every count, the shelf and the tab list by default. */
  readonly artifacts: ReadonlyArray<ProjectArtifact>;
  /**
   * Files in the project's folder that only other projects' threads worked on.
   * Pinning one moves it to `artifacts`.
   */
  readonly others: ReadonlyArray<ProjectArtifact>;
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
  const rawReportThreadsById = useMemo(() => {
    const map = new Map<string, EnvironmentThreadShell>();
    for (const thread of threads) {
      if (thread.environmentId !== environmentId || thread.deletedAt !== null) continue;
      map.set(thread.id, thread);
    }
    return map;
  }, [threads, environmentId]);

  const apps = useProjectArtifactApps(threads, { environmentId, projectId });
  const artifactRoot = library?.workspaceRoot ?? workspaceRoot;
  const { artifacts, others } = useMemo(
    () =>
      // A project with no folder, and no library folder from its machine, lists nothing yet.
      artifactRoot === null
        ? { artifacts: [], others: [] }
        : splitProjectArtifacts(
            collectProjectArtifacts({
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
                return thread ? toProjectArtifactThread(thread) : null;
              },
              pinned,
              apps,
            }),
          ),
    [
      library,
      artifactRoot,
      designs,
      threadArtifacts,
      rawThreadsById,
      rawReportThreadsById,
      pinned,
      apps,
    ],
  );

  return {
    artifacts,
    others,
    library,
    // Disconnected, there is nothing to wait for: show what this device has.
    loaded: !input.enabled || library !== null || query.error !== null || !query.isPending,
    error: query.error,
    setPinned,
    refresh: query.refresh,
  };
}
