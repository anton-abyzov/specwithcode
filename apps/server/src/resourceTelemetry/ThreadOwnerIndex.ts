/**
 * Thread id to title, project, worktree and working state, for every active thread of every
 * project on this machine. The machine resource leaderboard reads it on each sample, so it is
 * kept in memory: `refresh` reads the shared shell snapshot (the one background sweeps already
 * cache, so a refresh usually costs no query) at most every 10 s, and project titles about
 * once a minute. Nothing runs on its own: the caller refreshes only while someone watches.
 */
import type {
  OrchestrationProjectShell,
  OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS } from "../orchestration-v2/ShellSnapshotCache.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";

export interface ThreadOwnerInfo {
  readonly threadId: string;
  readonly title: string;
  readonly projectId: string;
  readonly projectTitle?: string;
  /** The thread's own worktree; null when it works in the project folder. */
  readonly worktreePath: string | null;
  /** A run is active or starting. */
  readonly working: boolean;
  readonly activeRunId?: string;
}

const REFRESH_MS = 10_000;
/** Project titles change rarely; a rename shows within a minute. */
const PROJECT_REFRESH_MS = 60_000;

const WORKING_ACTIVITY = new Set(["preparing", "starting", "running", "waiting"]);

type ThreadShellFields = Pick<
  OrchestrationV2ThreadShell,
  "id" | "projectId" | "title" | "worktreePath" | "activeRunId" | "deletedAt"
> & { readonly activityRunStatus?: string | null | undefined };

type ProjectShellFields = Pick<OrchestrationProjectShell, "id" | "title">;

/** Where the index reads from; the layer wires the server's services. */
export interface ThreadOwnerSources {
  readonly readThreads: Effect.Effect<ReadonlyArray<ThreadShellFields> | undefined>;
  readonly readProjects: Effect.Effect<ReadonlyArray<ProjectShellFields> | undefined>;
}

function buildThreadOwnerIndex(
  threads: ReadonlyArray<ThreadShellFields>,
  projectTitles: ReadonlyMap<string, string>,
): ReadonlyMap<string, ThreadOwnerInfo> {
  const index = new Map<string, ThreadOwnerInfo>();
  for (const thread of threads) {
    if (thread.deletedAt !== null) continue;
    const projectTitle = projectTitles.get(thread.projectId);
    index.set(thread.id, {
      threadId: thread.id,
      title: thread.title,
      projectId: thread.projectId,
      ...(projectTitle === undefined ? {} : { projectTitle }),
      worktreePath: thread.worktreePath,
      ...(thread.activeRunId == null ? {} : { activeRunId: thread.activeRunId }),
      working:
        thread.activeRunId !== null ||
        (thread.activityRunStatus != null && WORKING_ACTIVITY.has(thread.activityRunStatus)),
    });
  }
  return index;
}

export class ThreadOwnerIndex extends Context.Service<
  ThreadOwnerIndex,
  {
    /** Re-reads when the last read is 10 s old or more; otherwise does nothing. */
    readonly refresh: Effect.Effect<void>;
    /** The index as of the last refresh; empty before the first. */
    readonly get: Effect.Effect<ReadonlyMap<string, ThreadOwnerInfo>>;
  }
>()("specweave-studio/resourceTelemetry/ThreadOwnerIndex") {}

export const makeWithSources = (sources: ThreadOwnerSources) =>
  Effect.sync(() => {
    let index: ReadonlyMap<string, ThreadOwnerInfo> = new Map();
    let indexedThreads: ReadonlyArray<ThreadShellFields> | undefined;
    let projectTitles: ReadonlyMap<string, string> = new Map();
    // Project ids the last project read did not list (deleted or archived projects), so
    // they do not cause a read on every refresh.
    let unlistedProjects: ReadonlySet<string> = new Set();
    let lastReadAtMs: number | undefined;
    let projectsReadAtMs: number | undefined;

    const refresh = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (lastReadAtMs !== undefined && now - lastReadAtMs < REFRESH_MS) return;
      lastReadAtMs = now;
      const threads = yield* sources.readThreads;
      if (threads === undefined) return;
      // The shell cache returns the same immutable array while the projection is unchanged.
      if (
        threads === indexedThreads &&
        projectsReadAtMs !== undefined &&
        now - projectsReadAtMs < PROJECT_REFRESH_MS
      )
        return;
      const newProject = threads.some(
        (thread) => !projectTitles.has(thread.projectId) && !unlistedProjects.has(thread.projectId),
      );
      if (
        newProject ||
        projectsReadAtMs === undefined ||
        now - projectsReadAtMs >= PROJECT_REFRESH_MS
      ) {
        const projects = yield* sources.readProjects;
        if (projects !== undefined) {
          projectsReadAtMs = now;
          projectTitles = new Map(projects.map((project) => [project.id, project.title]));
          unlistedProjects = new Set(
            threads
              .map((thread) => thread.projectId as string)
              .filter((projectId) => !projectTitles.has(projectId)),
          );
        }
      }
      index = buildThreadOwnerIndex(threads, projectTitles);
      indexedThreads = threads;
    });

    return ThreadOwnerIndex.of({ refresh, get: Effect.sync(() => index) });
  });

export const layer = Layer.effect(
  ThreadOwnerIndex,
  Effect.gen(function* () {
    const threads = yield* Effect.serviceOption(ThreadManagementService);
    // Reading project titles must not trigger repository enrichment or spawn git.
    const projects = yield* ProjectStoreV2;
    return yield* makeWithSources({
      readThreads: Option.isNone(threads)
        ? Effect.succeed(undefined)
        : threads.value
            .getShellSnapshot({ location: "active", maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS })
            .pipe(
              Effect.map((snapshot) => snapshot.threads),
              Effect.catchCause(() => Effect.succeed(undefined)),
            ),
      readProjects: projects.listShells().pipe(Effect.catchCause(() => Effect.succeed(undefined))),
    });
  }),
);
