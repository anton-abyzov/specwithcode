import {
  EventId,
  GitCommandError,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as GitManager from "../git/GitManager.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerActivation from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadPullRequestService from "./ThreadPullRequestService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Duration from "effect/Duration";
import * as Ref from "effect/Ref";
import * as Hold from "../serviceUpdate/ServiceUpdateHold.ts";
import { awaitGateOpen, makeGatedHold } from "../serviceUpdate/UpdateInstallGate.testkit.ts";
import { SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS } from "./ShellSnapshotCache.ts";

describe("ThreadPullRequestServiceV2 project guard", () => {
  it.effect("discovers a repository from a project shell without enrichment", () =>
    Effect.gen(function* () {
      const project: OrchestrationProjectShell & { readonly workspaceRoot: string } = {
        id: ProjectId.make("project-1"),
        title: "Project",
        workspaceRoot: "/workspace/project",
        defaultModelSelection: null,
        scripts: [],
        repositoryIdentity: null,
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-01T00:00:00.000Z",
      };
      let resolvedRoot: string | null = null;
      const result = yield* ThreadPullRequestService.resolveProjectForPullRequestDiscovery(
        project,
        {
          resolve: (root) => {
            resolvedRoot = root;
            return Effect.succeed({
              canonicalKey: "github.com/anton-abyzov/specwithcode",
              locator: {
                source: "git-remote" as const,
                remoteName: "origin",
                remoteUrl: "git@github.com:anton-abyzov/specwithcode.git",
              },
              provider: "github" as const,
              displayName: "anton-abyzov/specwithcode",
              owner: "anton-abyzov",
              name: "specweave-studio",
            });
          },
        },
      );
      expect(resolvedRoot).toBe("/workspace/project");
      expect(result.repository).toBe("anton-abyzov/specwithcode");
      expect(result.project.repositoryIdentity?.canonicalKey).toBe(
        "github.com/anton-abyzov/specwithcode",
      );
    }),
  );

  it.effect("refreshes the cached repository identity only when asked", () =>
    Effect.gen(function* () {
      const project: OrchestrationProjectShell & { readonly workspaceRoot: string } = {
        id: ProjectId.make("project-1"),
        title: "Project",
        workspaceRoot: "/workspace/project",
        defaultModelSelection: null,
        scripts: [],
        repositoryIdentity: null,
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-01T00:00:00.000Z",
      };
      const refreshes: Array<boolean | undefined> = [];
      const resolver = {
        resolve: (_root: string, options?: { readonly refresh?: boolean }) => {
          refreshes.push(options?.refresh);
          return Effect.succeed(null);
        },
      };
      yield* ThreadPullRequestService.resolveProjectForPullRequestDiscovery(project, resolver);
      yield* ThreadPullRequestService.resolveProjectForPullRequestDiscovery(project, resolver, {
        refresh: true,
      });
      expect(refreshes).toEqual([false, true]);
    }),
  );

  it("rejects a pull-request result when the project root changes before dispatch", () => {
    const currentProject = Option.some({
      workspaceRoot: "/workspace/replaced",
    } satisfies Pick<OrchestrationProjectShell, "workspaceRoot">);

    expect(
      ThreadPullRequestService.projectWorkspaceMatchesSnapshot(
        currentProject,
        "/workspace/original",
      ),
    ).toBe(false);
  });

  it("rejects a pull-request result when the project was deleted before dispatch", () => {
    expect(
      ThreadPullRequestService.projectWorkspaceMatchesSnapshot(
        Option.none<Pick<OrchestrationProjectShell, "workspaceRoot">>(),
        "/workspace/original",
      ),
    ).toBe(false);
  });

  it("accepts a pull-request result while the project root is unchanged", () => {
    const currentProject = Option.some({
      workspaceRoot: "/workspace/original",
    } satisfies Pick<OrchestrationProjectShell, "workspaceRoot">);

    expect(
      ThreadPullRequestService.projectWorkspaceMatchesSnapshot(
        currentProject,
        "/workspace/original",
      ),
    ).toBe(true);
  });
});

describe("ThreadPullRequestServiceV2 reads", () => {
  const NOW = DateTime.makeUnsafe("2026-09-20T00:00:00.000Z");
  const threadShell = (id: string): OrchestrationV2ThreadShell => {
    const threadId = ThreadId.make(id);
    return {
      id: threadId,
      projectId: ProjectId.make("project-1"),
      title: id,
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      activeRunId: null,
      latestRunId: null,
      status: "idle",
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: null,
      hasActionableProposedPlan: false,
      itemCount: 0,
      visibleItemCount: 0,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    };
  };

  it.effect("an event for one thread reads that thread's shell, not every thread's", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const thread = threadShell("updated-thread");
        const other = threadShell("other-thread");
        const activation = yield* Deferred.make<void>();
        const events = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();
        // Each read: the thread id for a one-thread read, or the full read's options.
        const reads = yield* Queue.unbounded<
          ThreadId | { readonly location?: string; readonly unsettledOnly?: boolean }
        >();
        const layerDependencies = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromPubSub(events),
            getShellSnapshot: (options) =>
              Queue.offer(reads, options ?? {}).pipe(
                Effect.as({
                  schemaVersion: 2,
                  snapshotSequence: 1,
                  threads: [thread, other],
                  archivedThreads: [],
                }),
              ),
            getThreadEventSequence: () => Effect.succeed(1),
            getThreadShell: (threadId) =>
              Queue.offer(reads, threadId).pipe(
                Effect.as([thread, other].find((candidate) => candidate.id === threadId) ?? null),
              ),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            listShells: () => Effect.succeed([]),
          }),
          Layer.mock(GitManager.GitManager)({}),
          Layer.mock(PullRequestService.PullRequestService)({}),
          Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
          Layer.succeed(ServerActivation.ServerActivation, Deferred.await(activation)),
          Layer.succeed(
            Crypto.Crypto,
            Crypto.make({
              randomBytes: (size) => new Uint8Array(size).fill(1),
              digest: (_algorithm, data) => Effect.succeed(data),
            }),
          ),
          FileSystem.layerNoop({}),
        );

        yield* Effect.gen(function* () {
          const service = yield* ThreadPullRequestService.make;
          yield* service.start();
          yield* Deferred.succeed(activation, undefined);
          // Startup backfill reads every active thread.
          expect(yield* Queue.take(reads)).toEqual({
            location: "active",
            unsettledOnly: false,
            maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS,
          });
          yield* service.drain;
          yield* PubSub.publish(events, {
            type: "thread.metadata-updated",
            id: EventId.make("event:metadata"),
            threadId: thread.id,
            occurredAt: NOW,
            payload: {
              createdBy: thread.createdBy,
              creationSource: thread.creationSource,
              id: thread.id,
              projectId: thread.projectId,
              title: thread.title,
              providerInstanceId: thread.providerInstanceId,
              modelSelection: thread.modelSelection,
              runtimeMode: thread.runtimeMode,
              interactionMode: thread.interactionMode,
              branch: thread.branch,
              worktreePath: thread.worktreePath,
              activeProviderThreadId: thread.activeProviderThreadId,
              lineage: thread.lineage,
              forkedFrom: null,
              createdAt: thread.createdAt,
              updatedAt: thread.updatedAt,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              lastVisitedAt: null,
              deletedAt: null,
            },
          });
          expect(yield* Queue.take(reads)).toBe(thread.id);
          yield* service.drain;
          expect(yield* Queue.size(reads)).toBe(0);
        }).pipe(Effect.provide(layerDependencies));
      }),
    ),
  );

  it.effect("periodic sweeps read only unsettled threads once backfill is done", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const settled = {
          ...threadShell("settled-thread"),
          branch: "feature/settled",
          settledOverride: "settled" as const,
          settledAt: NOW,
        };
        const activation = yield* Deferred.make<void>();
        const reads = yield* Queue.unbounded<{
          readonly location?: string;
          readonly unsettledOnly?: boolean;
        }>();
        const layerDependencies = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.never,
            getShellSnapshot: (options) =>
              Queue.offer(reads, options ?? {}).pipe(
                Effect.as({
                  schemaVersion: 2,
                  snapshotSequence: 1,
                  // The fake honors unsettledOnly like the store does.
                  threads: options?.unsettledOnly ? [] : [settled],
                  archivedThreads: [],
                }),
              ),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            listShells: () => Effect.succeed([]),
          }),
          Layer.mock(GitManager.GitManager)({}),
          Layer.mock(PullRequestService.PullRequestService)({}),
          Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
          Layer.succeed(ServerActivation.ServerActivation, Deferred.await(activation)),
          Layer.succeed(
            Crypto.Crypto,
            Crypto.make({
              randomBytes: (size) => new Uint8Array(size).fill(1),
              digest: (_algorithm, data) => Effect.succeed(data),
            }),
          ),
          FileSystem.layerNoop({}),
        );

        yield* Effect.gen(function* () {
          const service = yield* ThreadPullRequestService.make;
          yield* service.start();
          yield* Deferred.succeed(activation, undefined);
          // Backfill finds the settled branch thread and must read it again.
          expect(yield* Queue.take(reads)).toEqual({
            location: "active",
            unsettledOnly: false,
            maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS,
          });
          yield* service.drain;
          // Its project is gone, so backfill finishes it on the first pass.
          yield* TestClock.adjust("1 minute");
          expect(yield* Queue.take(reads)).toEqual({
            location: "active",
            unsettledOnly: true,
            maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS,
          });
          yield* service.drain;
        }).pipe(Effect.provide(layerDependencies));
      }),
    ),
  );

  it.effect("runs no backfill or sweep while an install's gate is live", () =>
    Effect.scoped(
      Effect.gen(function* () {
        // A one-second poll keeps the test minutes below to a few file reads.
        const pollMs = 1_000;
        const gated = yield* makeGatedHold({ pollMs }).pipe(Effect.provide(NodeServices.layer));
        const activation = yield* Deferred.make<void>();
        const readCount = yield* Ref.make(0);
        const reads = yield* Queue.unbounded<{
          readonly location?: string;
          readonly unsettledOnly?: boolean;
        }>();
        const layerDependencies = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.never,
            getShellSnapshot: (options) =>
              Ref.update(readCount, (count) => count + 1).pipe(
                Effect.andThen(Queue.offer(reads, options ?? {})),
                Effect.as({
                  schemaVersion: 2,
                  snapshotSequence: 1,
                  threads: [],
                  archivedThreads: [],
                }),
              ),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            listShells: () => Effect.succeed([]),
          }),
          Layer.mock(GitManager.GitManager)({}),
          Layer.mock(PullRequestService.PullRequestService)({}),
          Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
          Layer.succeed(ServerActivation.ServerActivation, Deferred.await(activation)),
          Layer.succeed(
            Crypto.Crypto,
            Crypto.make({
              randomBytes: (size) => new Uint8Array(size).fill(1),
              digest: (_algorithm, data) => Effect.succeed(data),
            }),
          ),
          FileSystem.layerNoop({}),
        );

        yield* Effect.gen(function* () {
          const service = yield* ThreadPullRequestService.make;
          yield* service.start();
          yield* Deferred.succeed(activation, undefined);
          yield* TestClock.adjust("3 minutes");
          yield* TestClock.withLive(Effect.sleep(Duration.millis(20)));
          expect(yield* Ref.get(readCount)).toBe(0);

          yield* gated.clear.pipe(Effect.provide(NodeServices.layer));
          expect(yield* awaitGateOpen(gated.hold, pollMs)).toBe(true);
          yield* TestClock.adjust(Duration.millis(pollMs));
          // The activation backfill runs first, once the gate is gone.
          expect(yield* Queue.take(reads)).toEqual({
            location: "active",
            unsettledOnly: false,
            maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS,
          });
          yield* service.drain;
        }).pipe(
          Effect.provide(layerDependencies),
          Effect.provideService(Hold.ServiceUpdateHold, gated.hold),
        );
      }),
    ),
  );
});

describe("ThreadPullRequestServiceV2 sweep cost", () => {
  const NOW = DateTime.makeUnsafe("2026-09-20T00:00:00.000Z");
  const project: OrchestrationProjectShell = {
    id: ProjectId.make("project-1"),
    title: "Project",
    workspaceRoot: "/workspace/project",
    defaultModelSelection: null,
    scripts: [],
    repositoryIdentity: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
  };
  const branchThread = (
    index: number,
    overrides: Partial<OrchestrationV2ThreadShell> = {},
  ): OrchestrationV2ThreadShell => {
    const threadId = ThreadId.make(`thread-${index}`);
    return {
      id: threadId,
      projectId: project.id,
      title: `thread ${index}`,
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: `feature/${index}`,
      worktreePath: `/workspace/worktrees/${index}`,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      activeRunId: null,
      latestRunId: null,
      status: "idle",
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: null,
      hasActionableProposedPlan: false,
      itemCount: 0,
      visibleItemCount: 0,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
      ...overrides,
    };
  };

  /**
   * Runs the activation backfill and `rounds` minute sweeps over `threads`,
   * counting each branch lookup by its folder. Folders in `notRepositories`
   * fail the way git fails in a folder with no repository.
   */
  const countLookups = (input: {
    readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
    readonly notRepositories: ReadonlySet<string>;
    readonly rounds: number;
    readonly startAt?: DateTime.Utc;
    /** Worktree folders deleted from disk. */
    readonly gone?: ReadonlySet<string>;
  }) =>
    Effect.scoped(
      Effect.gen(function* () {
        if (input.startAt !== undefined) {
          yield* TestClock.setTime(DateTime.toEpochMillis(input.startAt));
        }
        const activation = yield* Deferred.make<void>();
        const reads = yield* Queue.unbounded<void>();
        const lookups = new Map<string, number>();
        const lookupsByBranch = new Map<string, number>();
        const layerDependencies = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.never,
            getShellSnapshot: () =>
              Queue.offer(reads, undefined).pipe(
                Effect.as({
                  schemaVersion: 2,
                  snapshotSequence: 1,
                  threads: input.threads,
                  archivedThreads: [],
                }),
              ),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            listShells: () => Effect.succeed([project]),
          }),
          Layer.mock(GitManager.GitManager)({
            branchPullRequest: ({ cwd, branch }) =>
              Effect.suspend(() => {
                lookups.set(cwd, (lookups.get(cwd) ?? 0) + 1);
                lookupsByBranch.set(
                  `${cwd} ${branch}`,
                  (lookupsByBranch.get(`${cwd} ${branch}`) ?? 0) + 1,
                );
                // Git answers later, as a real lookup does: a pass's other
                // lookups start before this one fails.
                return input.notRepositories.has(cwd)
                  ? Effect.andThen(
                      Effect.yieldNow,
                      Effect.fail(
                        new GitCommandError({
                          operation: "GitVcsDriver.listRemoteNames",
                          command: "git",
                          cwd,
                          detail: "fatal: not a git repository",
                          reason: "not_a_repository",
                        }),
                      ),
                    )
                  : Effect.succeed(null);
              }),
          }),
          Layer.mock(PullRequestService.PullRequestService)({}),
          Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({
            resolve: () =>
              Effect.succeed({
                canonicalKey: "github.com/example/project",
                locator: {
                  source: "git-remote" as const,
                  remoteName: "origin",
                  remoteUrl: "git@github.com:example/project.git",
                },
                provider: "github" as const,
                displayName: "example/project",
                owner: "example",
                name: "project",
              }),
          }),
          Layer.succeed(ServerActivation.ServerActivation, Deferred.await(activation)),
          Layer.succeed(
            Crypto.Crypto,
            Crypto.make({
              randomBytes: (size) => new Uint8Array(size).fill(1),
              digest: (_algorithm, data) => Effect.succeed(data),
            }),
          ),
          FileSystem.layerNoop({
            exists: (path) => Effect.succeed(!(input.gone?.has(path) ?? false)),
          }),
        );
        yield* Effect.gen(function* () {
          const service = yield* ThreadPullRequestService.make;
          yield* service.start();
          yield* Deferred.succeed(activation, undefined);
          yield* Queue.take(reads);
          yield* service.drain;
          for (let round = 0; round < input.rounds; round++) {
            yield* TestClock.adjust("1 minute");
            yield* Queue.take(reads);
            yield* service.drain;
          }
        }).pipe(Effect.provide(layerDependencies));
        return Object.assign(lookups, { byBranch: lookupsByBranch });
      }),
    );
  const total = (
    lookups: ReadonlyMap<string, number>,
    keep: (cwd: string) => boolean = () => true,
  ) => [...lookups].reduce((sum, [cwd, count]) => (keep(cwd) ? sum + count : sum), 0);

  it.effect("backs off folders git finds no repository in", () =>
    Effect.gen(function* () {
      // 164 branch groups, 25 of them in deleted worktrees left on disk. All
      // visited recently, so each would be looked up on every minute pass.
      const visitedAt = DateTime.subtract(NOW, { minutes: 1 });
      const threads = Array.from({ length: 164 }, (_, index) =>
        branchThread(index, { lastVisitedAt: visitedAt }),
      );
      const notRepositories = new Set(threads.slice(0, 25).map((thread) => thread.worktreePath!));
      const missing = (cwd: string) => notRepositories.has(cwd);
      const lookups = yield* countLookups({ threads, notRepositories, rounds: 30, startAt: NOW });
      // Before: each of the 25 failed on the backfill and on all 30 minute sweeps (775).
      // Now: at minutes 0, 1, 3, 7 and 15, then not again before minute 31.
      expect(total(lookups, missing)).toBe(25 * 5);
      // Healthy folders are still looked up on every pass.
      expect(total(lookups, (cwd) => !missing(cwd))).toBe(139 * 31);
    }),
  );

  it.effect("looks up idle branches in turn and recent ones every minute", () =>
    Effect.gen(function* () {
      const recentAt = DateTime.subtract(NOW, { minutes: 10 });
      const idleAt = DateTime.subtract(NOW, { days: 3 });
      // 164 branch groups: 20 with recent work or a recent visit, 144 idle for days.
      const threads = Array.from({ length: 164 }, (_, index) =>
        index < 20
          ? branchThread(index, {
              createdAt: idleAt,
              updatedAt: idleAt,
              ...(index % 2 === 0
                ? { latestRunCompletedAt: recentAt }
                : { lastVisitedAt: recentAt }),
            })
          : branchThread(index, { createdAt: idleAt, updatedAt: idleAt }),
      );
      const recent = new Set(threads.slice(0, 20).map((thread) => thread.worktreePath!));
      const lookups = yield* countLookups({
        threads,
        notRepositories: new Set(),
        rounds: 6,
        startAt: NOW,
      });
      // Before: all 164 on the backfill and on each of the 6 minute sweeps (1,148).
      expect(total(lookups, (cwd) => recent.has(cwd))).toBe(20 * 7);
      // Each idle branch once on the backfill and once in 6 sweeps, a sixth per sweep.
      for (const thread of threads.slice(20)) expect(lookups.get(thread.worktreePath!)).toBe(2);
      expect(total(lookups)).toBe(20 * 7 + 144 * 2);
    }),
  );

  it.effect("looks a branch up once per pass in a folder several groups fall back to", () =>
    Effect.gen(function* () {
      const visitedAt = DateTime.subtract(NOW, { minutes: 1 });
      // 20 branches each worked on from the project folder by one thread and
      // from a since-deleted worktree by another: both look up the project folder.
      const threads = Array.from({ length: 20 }, (_, index) => [
        branchThread(index, { worktreePath: null, lastVisitedAt: visitedAt }),
        branchThread(100 + index, { branch: `feature/${index}`, lastVisitedAt: visitedAt }),
      ]).flat();
      const gone = new Set(threads.flatMap((thread) => thread.worktreePath ?? []));
      const lookups = yield* countLookups({
        threads,
        notRepositories: new Set(),
        rounds: 5,
        startAt: NOW,
        gone,
      });
      // Before: 40 lookups per pass, two per branch (240 over the backfill and 5 passes).
      expect([...lookups.byBranch.values()]).toEqual(Array.from({ length: 20 }, () => 6));
      expect(total(lookups)).toBe(20 * 6);
    }),
  );

  it.effect("backs a missing folder off once per pass however many branches it holds", () =>
    Effect.gen(function* () {
      const visitedAt = DateTime.subtract(NOW, { minutes: 1 });
      // Six branches whose worktrees are gone, all falling back to a project
      // folder git no longer finds a repository in.
      const threads = Array.from({ length: 6 }, (_, index) =>
        branchThread(index, { lastVisitedAt: visitedAt }),
      );
      const lookups = yield* countLookups({
        threads,
        notRepositories: new Set(["/workspace/project"]),
        rounds: 30,
        startAt: NOW,
        gone: new Set(threads.flatMap((thread) => thread.worktreePath ?? [])),
      });
      // Before: six failures in the first pass jumped straight to the 30-minute cap.
      // Now: the 1, 2, 4 and 8 minute steps, so minutes 0, 1, 3, 7 and 15.
      expect([...lookups.byBranch.values()]).toEqual(Array.from({ length: 6 }, () => 5));
    }),
  );
});
