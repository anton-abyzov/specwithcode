import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EventId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadShell,
  type ServerSettings as ContractServerSettings,
} from "@specweave-studio/contracts";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as GitManager from "../git/GitManager.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerActivation from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadSettlementService from "./ThreadSettlementService.ts";

const NOW = "2026-08-21T12:00:00.000Z";
const PROJECT_ID = ProjectId.make("project-1");

type SettlementShell = OrchestrationV2ThreadShell &
  Pick<
    ProjectionStore.ProjectionSettlementCandidate,
    "latestUserAuthoredMessageAt" | "lifecycleReceipt"
  >;

const testCrypto = Crypto.make({
  randomBytes: (size) => new Uint8Array(size).fill(1),
  digest: (_algorithm, data) => Effect.succeed(data),
});

function makeProject(
  id: ProjectId,
  workspaceRoot: string,
  repositoryIdentity?: OrchestrationProjectShell["repositoryIdentity"],
): OrchestrationProjectShell {
  return {
    id,
    title: `Project ${id}`,
    workspaceRoot,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: NOW,
    ...(repositoryIdentity ? { repositoryIdentity } : {}),
  };
}

function makeThread(id: string, overrides: Partial<SettlementShell> = {}): SettlementShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: PROJECT_ID,
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: DateTime.makeUnsafe("2026-08-20T00:00:00.000Z"),
    latestUserAuthoredMessageAt: DateTime.makeUnsafe("2026-08-20T00:00:00.000Z"),
    createdAt: DateTime.makeUnsafe("2026-08-01T00:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-08-20T00:00:00.000Z"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

function makeBranchPullRequest(state: "open" | "closed" | "merged") {
  return {
    number: 42,
    title: "Pull request",
    url: "https://example.test/owner/repository/pull/42",
    baseRef: "main",
    headRef: "feature",
    state,
    repositoryKey: "example.test/owner/repository",
    updatedAt: NOW,
    closedAt: state === "closed" ? NOW : null,
    mergedAt: state === "merged" ? NOW : null,
  } satisfies GitManager.GitBranchPullRequest;
}

const makeHarness = Effect.fn("makeThreadSettlementCooldownHarness")(function* (options: {
  readonly threads: ReadonlyArray<SettlementShell>;
  readonly projects?: ReadonlyArray<OrchestrationProjectShell>;
  readonly branchPullRequest?: GitManager.GitManager["Service"]["branchPullRequest"];
  readonly settings?: ContractServerSettings;
}) {
  const activation = yield* Deferred.make<void>();
  const snapshot: Omit<OrchestrationV2ShellSnapshot, "threads"> & {
    readonly threads: ReadonlyArray<SettlementShell>;
  } = {
    schemaVersion: 1,
    snapshotSequence: 1,
    projects: options.projects ?? [makeProject(PROJECT_ID, "/workspace/project")],
    threads: options.threads,
    archivedThreads: [],
  };
  const snapshotReads = yield* Queue.unbounded<number>();
  const snapshotReadCount = yield* Ref.make(0);
  const settings = options.settings ?? {
    ...DEFAULT_SERVER_SETTINGS,
    sidebarAutoSettleAfterDays: null,
    sidebarAutoSettleOnMerge: true,
  };
  const settingsChanges = yield* PubSub.unbounded<ContractServerSettings>();
  const mergedPullRequests = yield* PubSub.unbounded<PullRequestService.PullRequestMergeEvent>();
  const branchCalls = yield* Ref.make<
    ReadonlyArray<{ readonly cwd: string; readonly branch: string }>
  >([]);
  const invalidatedCwds = yield* Ref.make<ReadonlyArray<string>>([]);
  const domainEvents = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();

  const branchPullRequest: GitManager.GitManager["Service"]["branchPullRequest"] = (input) =>
    Ref.update(branchCalls, (calls) => [...calls, input]).pipe(
      Effect.andThen(options.branchPullRequest?.(input) ?? Effect.succeed(null)),
    );

  const serverSettings = ServerSettings.ServerSettingsService.of({
    start: Effect.void,
    ready: Effect.void,
    getSettings: Effect.succeed(settings),
    updateSettings: () => Effect.die("Unexpected settings mutation"),
    updateProviderInstance: () => Effect.die("Unexpected provider mutation"),
    withSettingsSnapshot: (use) => use(settings),
    streamChanges: Stream.fromPubSub(settingsChanges),
    subscribeChanges: PubSub.subscribe(settingsChanges).pipe(
      Effect.map((subscription) => Stream.fromSubscription(subscription)),
    ),
  });

  const layerDependencies = Layer.mergeAll(
    Layer.mock(ProjectStore.ProjectStoreV2)({
      listShells: () => Effect.succeed(snapshot.projects),
    }),
    Layer.mock(ProjectionStore.ProjectionStoreV2)({
      getSettlementCandidates: (threadId) =>
        Ref.updateAndGet(snapshotReadCount, (count) => count + 1).pipe(
          Effect.tap((count) => Queue.offer(snapshotReads, count)),
          Effect.as(
            threadId === undefined
              ? snapshot.threads
              : snapshot.threads.filter((thread) => thread.id === threadId),
          ),
        ),
    }),
    Layer.mock(EventSink.EventSinkV2)({ latestSequence: () => Effect.succeed(10) }),
    Layer.mock(Orchestrator.OrchestratorV2)({
      getThreadEventSequence: () => Effect.succeed(10),
      streamDomainEvents: Stream.fromPubSub(domainEvents),
      dispatch: () => Effect.succeed({ sequence: 1, storedEvents: [] }),
    }),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      namedProjectsRoot: "/projects",
      isScratch: () => Effect.succeed(false),
    }),
    Layer.mock(TerminalManager.TerminalManager)({
      closeIdle: () => Effect.succeed([]),
      close: () => Effect.void,
    }),
    Layer.mock(GitManager.GitManager)({
      branchPullRequest,
      invalidateStatus: (cwd) => Ref.update(invalidatedCwds, (cwds) => [...cwds, cwd]),
    }),
    Layer.mock(PullRequestService.PullRequestService)({
      summary: () => Effect.die("Unexpected summary call"),
      invalidate: () => Effect.void,
      subscribeMerges: PubSub.subscribe(mergedPullRequests).pipe(
        Effect.map((subscription) => Stream.fromSubscription(subscription)),
      ),
    }),
    Layer.succeed(ServerSettings.ServerSettingsService, serverSettings),
    Layer.succeed(ServerActivation.ServerActivation, Deferred.await(activation)),
    Layer.succeed(Crypto.Crypto, testCrypto),
    FileSystem.layerNoop({ exists: () => Effect.succeed(false) }),
  );

  return {
    activation,
    snapshotReads,
    branchCalls,
    invalidatedCwds,
    publishEvent: (event: OrchestrationV2DomainEvent) => PubSub.publish(domainEvents, event),
    publishMerge: PubSub.publish(mergedPullRequests, {
      projectId: PROJECT_ID,
      repository: "owner/repository",
      number: 42,
      mergedAt: NOW,
    }),
    layer: ThreadSettlementService.layer.pipe(Layer.provide(layerDependencies)),
  };
});

const startHarness = Effect.fn("startCooldownHarness")(function* (
  service: ThreadSettlementService.ThreadSettlementServiceV2["Service"],
  activation: Deferred.Deferred<void>,
  snapshotReads: Queue.Queue<number>,
) {
  yield* service.start();
  yield* Deferred.succeed(activation, undefined);
  yield* Queue.take(snapshotReads);
  yield* service.drain;
});

describe("ThreadSettlementServiceV2 cooldown and merge invalidation", () => {
  it.effect(
    "throttles unchanged periodic branch lookups by recency while letting domain events bypass cooldown",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const nowMs = Date.parse(NOW);
          yield* TestClock.setTime(nowMs);
          const recentThread = makeThread("recent-branch", {
            branch: "feature/recent",
            updatedAt: DateTime.makeUnsafe(nowMs - 10 * 60 * 1_000),
          });
          const idleThread = makeThread("idle-branch", {
            branch: "feature/idle",
            updatedAt: DateTime.makeUnsafe(nowMs - 2 * 60 * 60 * 1_000),
          });
          const fixture = yield* makeHarness({
            threads: [recentThread, idleThread],
            branchPullRequest: () => Effect.succeed(makeBranchPullRequest("open")),
          });

          yield* Effect.gen(function* () {
            const service = yield* ThreadSettlementService.ThreadSettlementServiceV2;
            yield* startHarness(service, fixture.activation, fixture.snapshotReads);
            expect((yield* Ref.get(fixture.branchCalls)).map((c) => c.branch).sort()).toEqual([
              "feature/idle",
              "feature/recent",
            ]);

            // Periodic ticks inside the 5-minute window skip both unchanged branches.
            yield* TestClock.adjust("4 minutes");
            yield* service.drain;
            expect(yield* Ref.get(fixture.branchCalls)).toHaveLength(2);

            // At 5 minutes, the recent thread (<1h old) re-checks; the idle thread (>1h old) waits until 10 minutes.
            yield* TestClock.adjust("1 minute");
            yield* service.drain;
            expect((yield* Ref.get(fixture.branchCalls)).map((c) => c.branch)).toEqual([
              "feature/recent",
              "feature/idle",
              "feature/recent",
            ]);

            // At 9 minutes, the idle thread is still cooled down; at 10 minutes it re-checks.
            yield* TestClock.adjust("4 minutes");
            yield* service.drain;
            expect(
              (yield* Ref.get(fixture.branchCalls)).filter((c) => c.branch === "feature/idle"),
            ).toHaveLength(1);
            yield* TestClock.adjust("1 minute");
            yield* service.drain;
            expect(
              (yield* Ref.get(fixture.branchCalls)).filter((c) => c.branch === "feature/idle"),
            ).toHaveLength(2);

            // A thread domain event bypasses the periodic cooldown immediately.
            yield* fixture.publishEvent({
              type: "provider-session.detached",
              id: EventId.make("event:detached:idle"),
              threadId: idleThread.id,
              occurredAt: DateTime.makeUnsafe(nowMs + 10 * 60 * 1_000),
              payload: {
                providerSessionId: ProviderSessionId.make("provider-session:idle"),
                detachedAt: DateTime.makeUnsafe(nowMs + 10 * 60 * 1_000),
              },
            });
            yield* Queue.take(fixture.snapshotReads);
            yield* service.drain;
            expect(
              (yield* Ref.get(fixture.branchCalls)).filter((c) => c.branch === "feature/idle"),
            ).toHaveLength(3);
          }).pipe(Effect.provide(fixture.layer));
        }),
      ),
  );

  it.effect("applies the periodic cooldown after failing branch lookups as well", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const nowMs = Date.parse(NOW);
        yield* TestClock.setTime(nowMs);
        const recentThread = makeThread("failing-branch", {
          branch: "feature/failing",
          updatedAt: DateTime.makeUnsafe(nowMs - 10 * 60 * 1_000),
        });
        const fixture = yield* makeHarness({
          threads: [recentThread],
          branchPullRequest: () => Effect.fail(new Error("gh rate limited") as never),
        });

        yield* Effect.gen(function* () {
          const service = yield* ThreadSettlementService.ThreadSettlementServiceV2;
          yield* startHarness(service, fixture.activation, fixture.snapshotReads);
          expect(yield* Ref.get(fixture.branchCalls)).toHaveLength(1);

          // Failing lookups must not retry every minute during an outage.
          yield* TestClock.adjust("4 minutes");
          yield* service.drain;
          expect(yield* Ref.get(fixture.branchCalls)).toHaveLength(1);

          // Once the 5-minute cooldown expires, periodic sweep retries once.
          yield* TestClock.adjust("1 minute");
          yield* service.drain;
          expect(yield* Ref.get(fixture.branchCalls)).toHaveLength(2);
        }).pipe(Effect.provide(fixture.layer));
      }),
    ),
  );

  it.effect(
    "invalidates git status only for the merged pull request's project even when another project shares the same repository",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* TestClock.setTime(Date.parse(NOW));
          const otherProjectId = ProjectId.make("project-other");
          const sharedRepoIdentity: NonNullable<OrchestrationProjectShell["repositoryIdentity"]> = {
            canonicalKey: "github.com/owner/repository",
            rootPath: "/workspace/shared",
            displayName: "owner/repository",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "https://github.com/owner/repository.git",
            },
          };
          const fixture = yield* makeHarness({
            threads: [
              makeThread("same-project", { projectId: PROJECT_ID, branch: "feature/one" }),
              makeThread("other-project", { projectId: otherProjectId, branch: "feature/two" }),
            ],
            projects: [
              makeProject(PROJECT_ID, "/workspace/project-one", sharedRepoIdentity),
              makeProject(otherProjectId, "/workspace/project-two", sharedRepoIdentity),
            ],
            branchPullRequest: () => Effect.succeed(makeBranchPullRequest("open")),
          });

          yield* Effect.gen(function* () {
            const service = yield* ThreadSettlementService.ThreadSettlementServiceV2;
            yield* startHarness(service, fixture.activation, fixture.snapshotReads);
            yield* fixture.publishMerge;
            yield* Queue.take(fixture.snapshotReads);
            yield* service.drain;
            expect(yield* Ref.get(fixture.invalidatedCwds)).toEqual(["/workspace/project-one"]);
          }).pipe(Effect.provide(fixture.layer));
        }),
      ),
  );
});
