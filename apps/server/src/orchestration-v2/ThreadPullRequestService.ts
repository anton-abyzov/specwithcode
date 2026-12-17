import {
  canonicalRepositoryKey,
  sourceControlRepositorySelector,
} from "@specweave-studio/shared/sourceControl";
import {
  CommandId,
  type OrchestrationProjectShell,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type ThreadId,
  type ThreadLinkedPullRequest,
} from "@specweave-studio/contracts";
import { makeDrainableWorker } from "@specweave-studio/shared/DrainableWorker";
import * as Cache from "effect/Cache";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as GitManager from "../git/GitManager.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import * as Orchestrator from "./Orchestrator.ts";
import { SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS } from "./ShellSnapshotCache.ts";

class ThreadPullRequestServiceV2 extends Context.Service<
  ThreadPullRequestServiceV2,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("specweave-studio/orchestration-v2/ThreadPullRequestService/ThreadPullRequestServiceV2") {}

function samePullRequest(
  left: ThreadLinkedPullRequest | null | undefined,
  right: ThreadLinkedPullRequest | null,
): boolean {
  if (left == null || right === null) return left == null && right === null;
  return (
    left.projectId === right.projectId &&
    left.repository.toLowerCase() === right.repository.toLowerCase() &&
    left.number === right.number &&
    left.url === right.url
  );
}

function pullRequestMatchesProject(
  pullRequest: GitManager.GitBranchPullRequest,
  project: OrchestrationProjectShell,
): boolean {
  return (
    pullRequest.repositoryKey !== null &&
    project.repositoryIdentity != null &&
    canonicalRepositoryKey(pullRequest.repositoryKey) ===
      canonicalRepositoryKey(project.repositoryIdentity.canonicalKey)
  );
}

export const resolveProjectForPullRequestDiscovery = Effect.fn(
  "ThreadPullRequestServiceV2.resolveProject",
)(function* (
  project: OrchestrationProjectShell & { readonly workspaceRoot: string },
  repositoryIdentities: RepositoryIdentityResolver.RepositoryIdentityResolver["Service"],
  options?: { readonly refresh?: boolean },
) {
  // Identities stay cached for 15 minutes. A finished turn may have added the
  // remote its pull request lives on, so post-turn discovery refreshes.
  const repositoryIdentity = yield* repositoryIdentities.resolve(project.workspaceRoot, {
    refresh: options?.refresh ?? false,
  });
  return {
    project: { ...project, repositoryIdentity },
    repository: sourceControlRepositorySelector(repositoryIdentity),
  };
});

export function projectWorkspaceMatchesSnapshot(
  currentProject: Option.Option<Pick<OrchestrationProjectShell, "workspaceRoot">>,
  expectedWorkspaceRoot: string,
): boolean {
  return (
    Option.isSome(currentProject) && currentProject.value.workspaceRoot === expectedWorkspaceRoot
  );
}

const BACKFILL_ATTEMPTS = 5;

/**
 * A folder git does not recognize (a deleted worktree left on disk, a moved
 * clone) fails every lookup the same way. Periodic passes wait this long after
 * the first failure, doubling to the cap; an event for one of its threads
 * still looks it up at once.
 */
const MISSING_REPOSITORY_BASE_RETRY_MS = 60_000;
const MISSING_REPOSITORY_MAX_RETRY_MS = 30 * 60_000;

export function missingRepositoryRetryMs(failures: number): number {
  return Math.min(
    MISSING_REPOSITORY_BASE_RETRY_MS * 2 ** Math.max(0, failures - 1),
    MISSING_REPOSITORY_MAX_RETRY_MS,
  );
}

/** Git's own words, the same in every locale the server runs git with. */
export function isNotARepositoryCause(cause: Cause.Cause<unknown>): boolean {
  return Cause.prettyErrors(cause).some(
    (error) =>
      (typeof error === "object" &&
        error !== null &&
        "reason" in error &&
        error.reason === "not_a_repository") ||
      /not a git repository|\(not_a_repository\)/i.test(error.message),
  );
}

/**
 * A thread's own events (a finished run, a checkpoint, a branch change) look
 * its branch up at once, so the minute pass only catches what happens outside
 * the app: a pull request opened or replaced on the host. Branches with work
 * or a visit in this window keep the minute pass; the rest are looked up in
 * turn, a sixth per pass, so each still gets one lookup every 6 minutes and
 * the passes stay even instead of bursting.
 */
export const PULL_REQUEST_DISCOVERY_RECENT_MS = 2 * 60 * 60_000;
export const IDLE_PULL_REQUEST_DISCOVERY_SLICES = 6;

const recentlyActive = (thread: OrchestrationV2ThreadShell, nowMs: number) =>
  thread.activeRunId !== null ||
  [
    thread.latestRunCompletedAt,
    thread.latestRunStartedAt,
    thread.latestUserMessageAt,
    thread.lastVisitedAt,
  ].some(
    (at) =>
      at != null && nowMs - DateTime.toEpochMillis(at) < PULL_REQUEST_DISCOVERY_RECENT_MS,
  );

/** A periodic pass left this lookup for later; see MISSING_REPOSITORY_BASE_RETRY_MS. */
const SKIPPED_LOOKUP = Symbol("SkippedLookup");

interface RefreshRequest {
  readonly threadId: ThreadId | null;
  readonly refresh: boolean;
  readonly backfill?: boolean;
}

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const git = yield* GitManager.GitManager;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const repositoryIdentities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const crypto = yield* Crypto.Crypto;
  const fileSystem = yield* FileSystem.FileSystem;
  const updateHold = yield* ServiceUpdateHold.optional;
  const pendingBackfill = new Map<ThreadId, number>();
  // Each idle branch group's turn among the minute passes, handed out in order
  // of first sight so the turns stay even.
  const idleSlots = new Map<string, number>();
  let nextIdleSlot = 0;
  let periodicPass = 0;
  // Folders whose last lookup failed because git found no repository there.
  const missingRepositories = new Map<
    string,
    { readonly failures: number; readonly retryAtMs: number }
  >();

  // A folder nothing looked up for a full backoff step after its retry time
  // is no longer in use (an idle group's turn comes every few minutes).
  const pruneMissingRepositories = (nowMs: number) => {
    for (const [cwd, missing] of missingRepositories) {
      if (nowMs - missing.retryAtMs > MISSING_REPOSITORY_MAX_RETRY_MS) {
        missingRepositories.delete(cwd);
      }
    }
  };

  const lookupBranchPullRequest = (
    cwd: string,
    branch: string,
    request: RefreshRequest,
    // Folders this pass already counted a failure for: its lookups of other
    // branches there fail for the same reason, and count once.
    failedThisPass: Set<string>,
  ) =>
    Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      const missing = missingRepositories.get(cwd);
      if (request.threadId === null && missing !== undefined && nowMs < missing.retryAtMs) {
        return SKIPPED_LOOKUP as typeof SKIPPED_LOOKUP;
      }
      return yield* git.branchPullRequest({ cwd, branch }, { refresh: request.refresh }).pipe(
        Effect.tap(() => Effect.sync(() => missingRepositories.delete(cwd))),
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            if (!isNotARepositoryCause(cause) || failedThisPass.has(cwd)) return;
            failedThisPass.add(cwd);
            const failures = (missingRepositories.get(cwd)?.failures ?? 0) + 1;
            missingRepositories.set(cwd, {
              failures,
              retryAtMs: nowMs + missingRepositoryRetryMs(failures),
            });
          }),
        ),
      );
    });

  const finishBackfill = (threads: ReadonlyArray<Pick<OrchestrationV2ThreadShell, "id">>) => {
    for (const thread of threads) pendingBackfill.delete(thread.id);
  };
  const failBackfill = (threads: ReadonlyArray<Pick<OrchestrationV2ThreadShell, "id">>) => {
    for (const thread of threads) {
      const remaining = pendingBackfill.get(thread.id);
      if (remaining === undefined) continue;
      if (remaining <= 1) pendingBackfill.delete(thread.id);
      else pendingBackfill.set(thread.id, remaining - 1);
    }
  };

  /**
   * A sweep for one thread reads only that thread's shell, not every thread's.
   * Finished runs and checkpoints queue one of these each. A sweep over all
   * threads reads only active, unsettled ones, since discovery skips the rest;
   * backfill looks up settled threads, so its passes read every active thread.
   */
  const readThreadSnapshot = ({ threadId, backfill }: RefreshRequest) =>
    threadId === null
      ? orchestrator.getShellSnapshot({
          location: "active",
          unsettledOnly: !(backfill || pendingBackfill.size > 0),
          // The snapshot's own sequence guards each sync, so a shared copy is safe.
          maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS,
        })
      : Effect.gen(function* () {
          // Read the sequence first. The thread is then at least this new, so a
          // sync guarded by the sequence is rejected rather than missing a change.
          const snapshotSequence = yield* orchestrator.getThreadEventSequence(threadId);
          const thread = yield* orchestrator.getThreadShell(threadId);
          return { snapshotSequence, threads: thread === null ? [] : [thread] };
        });

  const synchronize = Effect.fn("ThreadPullRequestServiceV2.synchronize")(function* (
    request: RefreshRequest,
  ) {
    const [threadSnapshot, projectShells] = yield* Effect.all([
      readThreadSnapshot(request),
      projectStore.listShells(),
    ]);
    const projects = new Map(projectShells.map((project) => [project.id, project]));
    const nowMs = yield* Clock.currentTimeMillis;
    if (request.backfill) {
      for (const thread of threadSnapshot.threads) {
        if (
          (thread.settledOverride === "settled" || thread.settledAt !== null) &&
          thread.branchPullRequest == null
        ) {
          pendingBackfill.set(thread.id, BACKFILL_ATTEMPTS);
        }
      }
    }
    // A single-thread read only shows whether its own thread is gone. A thread
    // with no branch has nothing to look up, and its entry would keep every
    // periodic pass on the full read.
    const visibleThreadIds = new Set(
      threadSnapshot.threads.filter((thread) => thread.branch !== null).map((thread) => thread.id),
    );
    const checkedIds = request.threadId === null ? [...pendingBackfill.keys()] : [request.threadId];
    for (const threadId of checkedIds) {
      if (!visibleThreadIds.has(threadId)) pendingBackfill.delete(threadId);
    }
    const threads = threadSnapshot.threads.filter(
      (thread) =>
        thread.archivedAt === null &&
        ((thread.settledOverride !== "settled" && thread.settledAt === null) ||
          request.threadId !== null ||
          pendingBackfill.has(thread.id)) &&
        (thread.branch !== null || thread.branchPullRequest != null),
    );
    const allGroups = Map.groupBy(threads, (thread) =>
      JSON.stringify([thread.projectId, thread.worktreePath, thread.branch]),
    );
    // Only the minute pass takes turns: a thread's own request and the
    // backfill look up everything they read.
    const groups =
      request.threadId === null && !request.backfill
        ? yield* Effect.sync(() => {
            const pass = periodicPass++ % IDLE_PULL_REQUEST_DISCOVERY_SLICES;
            for (const key of idleSlots.keys()) if (!allGroups.has(key)) idleSlots.delete(key);
            return new Map(
              [...allGroups].filter(([key, group]) => {
                if (group.some((thread) => pendingBackfill.has(thread.id))) return true;
                if (group.some((thread) => recentlyActive(thread, nowMs))) return true;
                let slot = idleSlots.get(key);
                if (slot === undefined) {
                  slot = nextIdleSlot++ % IDLE_PULL_REQUEST_DISCOVERY_SLICES;
                  idleSlots.set(key, slot);
                }
                return slot === pass;
              }),
            );
          })
        : allGroups;

    // Groups whose worktrees are gone fall back to the project folder, so two
    // can ask the same folder for the same branch: one lookup serves both.
    // Same folder means same refs and remotes, so the answer is the same.
    if (request.threadId === null) pruneMissingRepositories(nowMs);
    const failedThisPass = new Set<string>();
    const passLookups = yield* Cache.make({
      // Keyed by folder and branch, split on a NUL neither can contain.
      lookup: (key: string) => {
        const split = key.indexOf("\u0000");
        return lookupBranchPullRequest(
          key.slice(0, split),
          key.slice(split + 1),
          request,
          failedThisPass,
        );
      },
      capacity: Number.MAX_SAFE_INTEGER,
    });

    yield* Effect.forEach(
      groups.values(),
      (group) =>
        Effect.gen(function* () {
          const first = group[0]!;
          const shell = projects.get(first.projectId);
          // A project with no folder has no checkout, so it has no branch pull request to find.
          if (shell === undefined || shell.workspaceRoot === null) return finishBackfill(group);
          const project = { ...shell, workspaceRoot: shell.workspaceRoot };
          const { project: resolvedProject, repository } =
            yield* resolveProjectForPullRequestDiscovery(project, repositoryIdentities, {
              refresh: request.refresh,
            });
          if (first.branch !== null && repository === null) return finishBackfill(group);
          const worktreeExists =
            first.worktreePath !== null && (yield* fileSystem.exists(first.worktreePath));
          const cwd =
            worktreeExists && first.worktreePath !== null
              ? first.worktreePath
              : project.workspaceRoot;
          const detected =
            first.branch === null
              ? null
              : yield* Cache.get(passLookups, `${cwd}\u0000${first.branch}`);
          // Counted like the failure it stands in for, so backfill still ends.
          if (detected === SKIPPED_LOOKUP) return failBackfill(group);
          if (detected !== null && !pullRequestMatchesProject(detected, resolvedProject)) {
            return finishBackfill(group);
          }
          const detectedReference =
            detected !== null && repository !== null
              ? {
                  projectId: project.id,
                  repository,
                  number: detected.number,
                  url: detected.url,
                }
              : null;

          const plans = yield* Effect.forEach(group, (thread) =>
            Effect.gen(function* () {
              let branchPullRequest = detectedReference;
              if (
                branchPullRequest === null &&
                thread.branch !== null &&
                thread.worktreePath === null &&
                thread.branchPullRequest != null
              ) {
                const previous = yield* pullRequests.summary(thread.branchPullRequest, {
                  recoverTransientFailure: false,
                });
                if (previous.state === "merged" || previous.state === "closed") {
                  branchPullRequest = thread.branchPullRequest;
                }
              }

              let replacement: ThreadLinkedPullRequest | undefined;
              if (
                (thread.pullRequests ?? []).length === 0 &&
                thread.linkedPullRequest != null &&
                detected?.state === "open" &&
                detectedReference !== null &&
                !samePullRequest(thread.linkedPullRequest, detectedReference)
              ) {
                const linked = yield* pullRequests.summary(thread.linkedPullRequest, {
                  recoverTransientFailure: false,
                });
                if (linked.state === "merged" || linked.state === "closed") {
                  replacement = detectedReference;
                }
              }
              if (
                samePullRequest(thread.branchPullRequest, branchPullRequest) &&
                replacement === undefined
              ) {
                pendingBackfill.delete(thread.id);
                return null;
              }
              return { thread, branchPullRequest, replacement };
            }).pipe(
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) =>
                  Effect.logWarning("thread pull request discovery failed", {
                    threadId: thread.id,
                    cause: Cause.pretty(cause),
                  }).pipe(
                    Effect.tap(() => Effect.sync(() => failBackfill([thread]))),
                    Effect.as(null),
                  ),
              ),
            ),
          );
          const updates = plans.filter((plan) => plan !== null);
          if (updates.length === 0) return;

          if (detected !== null && first.branch !== null) {
            const current = yield* git.branchPullRequest({ cwd, branch: first.branch });
            const currentIdentity = yield* repositoryIdentities.resolve(project.workspaceRoot, {
              refresh: true,
            });
            if (
              current === null ||
              current.number !== detected.number ||
              current.url !== detected.url ||
              current.state !== detected.state ||
              current.repositoryKey !== detected.repositoryKey ||
              !pullRequestMatchesProject(current, {
                ...project,
                repositoryIdentity: currentIdentity,
              })
            ) {
              return failBackfill(updates.map((update) => update.thread));
            }
          }

          yield* Effect.forEach(
            updates,
            ({ thread, branchPullRequest, replacement }) =>
              Effect.gen(function* () {
                // Discovery can perform network I/O. Re-read the project at
                // the transaction boundary so a deleted project or changed
                // workspace root cannot apply a result from the old checkout.
                const currentProject = yield* projectStore.getShell(project.id);
                if (!projectWorkspaceMatchesSnapshot(currentProject, project.workspaceRoot)) {
                  return failBackfill([thread]);
                }
                const uuid = yield* crypto.randomUUIDv4;
                yield* orchestrator.dispatch({
                  type: "thread.pull-request.sync",
                  commandId: CommandId.make(`server:thread-pull-request:${thread.id}:${uuid}`),
                  threadId: thread.id,
                  projectId: project.id,
                  snapshotSequence: threadSnapshot.snapshotSequence,
                  expected: {
                    workspaceRoot: project.workspaceRoot,
                    branch: thread.branch,
                    worktreePath: thread.worktreePath,
                    linkedPullRequest: thread.linkedPullRequest ?? null,
                    branchPullRequest: thread.branchPullRequest ?? null,
                  },
                  branchPullRequest,
                  ...(replacement === undefined ? {} : { linkedPullRequest: replacement }),
                });
                pendingBackfill.delete(thread.id);
              }).pipe(
                Effect.catchCause((cause) =>
                  Cause.hasInterruptsOnly(cause)
                    ? Effect.failCause(cause)
                    : Effect.logWarning("thread pull request update failed", {
                        threadId: thread.id,
                        cause: Cause.pretty(cause),
                      }).pipe(Effect.tap(() => Effect.sync(() => failBackfill([thread])))),
                ),
              ),
            { discard: true },
          );
        }).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning("thread branch pull request lookup failed", {
                threadIds: group.map((thread) => thread.id),
                cause: Cause.pretty(cause),
              }).pipe(Effect.tap(() => Effect.sync(() => failBackfill(group)))),
          ),
        ),
      // Wide enough that a sweep's GitHub branch lookups reach GitHubCli together and share one
      // GraphQL document, instead of one `gh pr list` per branch.
      { concurrency: 32, discard: true },
    );
  });

  // Each lookup runs git (and gh) as child processes of the service: the backfill at
  // activation, the minute sweeps and event refreshes all wait while an update is held or
  // its install gate is live, so the helper finds the service idle.
  const worker = yield* makeDrainableWorker((request: RefreshRequest) =>
    updateHold.awaitReleased.pipe(Effect.andThen(synchronize(request))).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.logWarning("thread pull request refresh failed", {
            cause: Cause.pretty(cause),
          }),
      ),
    ),
  );

  const processEvent = (event: OrchestrationV2DomainEvent) => {
    switch (event.type) {
      case "thread.created":
      case "thread.unarchived":
      case "thread.metadata-updated":
        return worker.enqueue({ threadId: event.threadId, refresh: false });
      case "thread.unsettled":
      case "checkpoint.captured":
        return worker.enqueue({ threadId: event.threadId, refresh: true });
      case "run.updated":
        if (
          event.payload.status === "completed" ||
          event.payload.status === "failed" ||
          event.payload.status === "cancelled" ||
          event.payload.status === "interrupted"
        ) {
          return worker.enqueue({ threadId: event.threadId, refresh: true });
        }
        break;
    }
    return Effect.void;
  };

  const start: ThreadPullRequestServiceV2["Service"]["start"] = Effect.fn(
    "ThreadPullRequestServiceV2.start",
  )(function* () {
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, processEvent));
    yield* forkParked(
      Effect.gen(function* () {
        yield* worker.enqueue({ threadId: null, refresh: false, backfill: true });
        yield* worker.drain;
        yield* Effect.gen(function* () {
          yield* worker.enqueue({ threadId: null, refresh: false });
          yield* worker.drain;
        }).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.delay("1 minute"));
      }).pipe(Effect.asVoid),
    );
  });

  return { start, drain: worker.drain } satisfies ThreadPullRequestServiceV2["Service"];
});

const layer = Layer.effect(ThreadPullRequestServiceV2, make);
