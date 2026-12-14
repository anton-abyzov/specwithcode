import { assert, it } from "@effect/vitest";
import {
  ORCHESTRATION_PROTOCOL_VERSION,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2ThreadShell,
  type ServerConfig,
  type ServerConfigStreamEvent,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";

import { OrchestratorProjectionError } from "./orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
import * as OrchestrationEventStore from "./persistence/OrchestrationEventStore.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as ProjectEnrichmentService from "./project/ProjectEnrichmentService.ts";
import * as ProjectService from "./project/ProjectService.ts";
import {
  hasCompatibleOrchestrationProtocol,
  resolveConfigTargets,
  resolveInitialEditorConfig,
  resolveTeamRulesFolder,
  shouldUseBoundedThreadSnapshot,
  subscribeOrchestrationV2Shell,
  withInitialEditorConfig,
  withLateEditorConfig,
} from "./ws.ts";

it("accepts only the current orchestration protocol before websocket RPC setup", () => {
  assert.isTrue(
    hasCompatibleOrchestrationProtocol(
      new URL(`https://host.test/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}`),
    ),
  );
  assert.isFalse(hasCompatibleOrchestrationProtocol(new URL("https://host.test/ws")));
  assert.isFalse(
    hasCompatibleOrchestrationProtocol(
      new URL(`https://host.test/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION - 1}`),
    ),
  );
});

it("keeps full thread snapshot fallback unless the client opts into bounded history", () => {
  assert.isFalse(shouldUseBoundedThreadSnapshot({}));
  assert.isFalse(shouldUseBoundedThreadSnapshot({ acceptBoundedSnapshot: false }));
  assert.isTrue(shouldUseBoundedThreadSnapshot({ acceptBoundedSnapshot: true }));
});

it.effect("does not block server config when target discovery never resolves", () =>
  Effect.gen(function* () {
    const discoveryInterrupted = yield* Deferred.make<void>();
    const responseFiber = yield* resolveConfigTargets(
      Effect.never.pipe(
        Effect.onInterrupt(() => Deferred.succeed(discoveryInterrupted, undefined)),
      ),
    ).pipe(Effect.forkChild);

    yield* TestClock.adjust(Duration.seconds(5));

    const availableEditors = yield* Fiber.join(responseFiber);
    yield* Deferred.await(discoveryInterrupted);
    assert.deepEqual(availableEditors, []);
  }),
);

// Only the fields the late-editor fold reads or rewrites.
const snapshotConfig = (fields: Partial<ServerConfig>) =>
  ({ availableEditors: [], settings: {}, ...fields }) as unknown as ServerConfig;

const settingsUpdated = (settings: object): ServerConfigStreamEvent => ({
  version: 1,
  type: "settingsUpdated",
  payload: { settings: settings as ServerConfig["settings"] },
});

it.effect("resends late editors without rolling back updates already sent", () =>
  Effect.gen(function* () {
    const settingsSent = yield* Deferred.make<void>();
    const events = yield* withLateEditorConfig(
      snapshotConfig({ settings: { enableProviderUpdateChecks: true } as never }),
      Stream.make(settingsUpdated({ enableProviderUpdateChecks: false })),
      {
        resolveAvailableEditors: () => Effect.succeed(["file-manager"]),
        // Holds the late snapshot until the settings change has gone out.
        resolveFileManagerRevealKind: () =>
          Deferred.await(settingsSent).pipe(Effect.as("file-explorer" as const)),
      },
    ).pipe(
      Stream.tap((event) =>
        event.type === "settingsUpdated" ? Deferred.succeed(settingsSent, undefined) : Effect.void,
      ),
      Stream.runCollect,
    );

    const [first, second] = Array.from(events);
    assert.equal(events.length, 2);
    assert.equal(first?.type, "settingsUpdated");
    assert.equal(second?.type, "snapshot");
    if (second?.type === "snapshot") {
      assert.deepEqual(second.config.availableEditors, ["file-manager"]);
      assert.equal(second.config.shellRevealInFileManagerKind, "file-explorer");
      assert.deepEqual(second.config.settings, { enableProviderUpdateChecks: false } as never);
    }
  }),
);

it.effect("keeps team rules added or cleared before the late editor snapshot", () =>
  Effect.gen(function* () {
    const hold = { status: "hold" } as const;
    for (const clear of [false, true]) {
      const sent = yield* Deferred.make<void>();
      const updates: ServerConfigStreamEvent = {
        version: 1,
        type: "providerStatuses",
        payload: { providers: [], ...(clear ? {} : { teamRules: hold }) },
      };
      const events = yield* withLateEditorConfig(
        snapshotConfig(clear ? { teamRules: hold } : {}),
        Stream.make(updates),
        {
          resolveAvailableEditors: () => Deferred.await(sent).pipe(Effect.as(["vscode"] as const)),
          resolveFileManagerRevealKind: () => Effect.succeed(undefined),
        },
      ).pipe(
        Stream.tap((event) =>
          event.type === "providerStatuses" ? Deferred.succeed(sent, undefined) : Effect.void,
        ),
        Stream.runCollect,
      );
      const [update, late] = Array.from(events);
      assert.equal(update?.type, "providerStatuses");
      assert.equal(late?.type, "snapshot");
      if (late?.type === "snapshot") {
        assert.equal("teamRules" in late.config, !clear);
        assert.deepEqual(late.config.teamRules, clear ? undefined : hold);
      }
    }
  }),
);

const storage = (level: "ok" | "low" | "critical", freeBytes: number) => ({
  level,
  freeBytes,
  totalBytes: 994_000_000_000,
  checkedAt: "2026-10-18T12:00:00.000Z",
});
const noEditorChange = {
  resolveAvailableEditors: () => Effect.succeed([]),
  resolveFileManagerRevealKind: () => Effect.succeed(undefined),
};

it.effect("resends the snapshot only when the storage status reads differently", () =>
  Effect.gen(function* () {
    const settingsSent = yield* Deferred.make<void>();
    const events = yield* withLateEditorConfig(
      snapshotConfig({ storage: storage("ok", 80_000_000_000) }),
      Stream.make(settingsUpdated({ enableProviderUpdateChecks: false })),
      noEditorChange,
      // Waits for the settings change, so the resent snapshot must carry it.
      Stream.fromEffect(Deferred.await(settingsSent)).pipe(
        Stream.flatMap(() =>
          Stream.make(
            // The current status, as the monitor replays it on subscribe.
            storage("ok", 80_000_000_000),
            storage("ok", 70_000_000_000),
            storage("low", 3_210_000_000),
            storage("low", 3_240_000_000),
            storage("low", 2_900_000_000),
            storage("critical", 600_000_000),
          ),
        ),
      ),
    ).pipe(
      Stream.tap((event) =>
        event.type === "settingsUpdated" ? Deferred.succeed(settingsSent, undefined) : Effect.void,
      ),
      Stream.runCollect,
    );

    const snapshots = Array.from(events).flatMap((event) =>
      event.type === "snapshot" ? [event.config] : [],
    );
    assert.deepEqual(
      snapshots.map((config) => [config.storage?.level, config.storage?.freeBytes]),
      [
        ["low", 3_210_000_000],
        ["low", 2_900_000_000],
        ["critical", 600_000_000],
      ],
    );
    for (const config of snapshots) {
      assert.deepEqual(config.settings, { enableProviderUpdateChecks: false } as never);
    }
  }),
);

it.effect("sends the first storage status a snapshot went out without", () =>
  Effect.gen(function* () {
    const events = yield* withLateEditorConfig(
      snapshotConfig({}),
      Stream.empty,
      noEditorChange,
      Stream.make(storage("ok", 80_000_000_000)),
    ).pipe(Stream.runCollect);

    const [late] = Array.from(events);
    assert.equal(events.length, 1);
    assert.equal(late?.type, "snapshot");
    if (late?.type === "snapshot") {
      assert.deepEqual(late.config.storage, storage("ok", 80_000_000_000));
    }
  }),
);

it.effect("sends no late snapshot when the scan matches the snapshot", () =>
  Effect.gen(function* () {
    const events = yield* withLateEditorConfig(
      snapshotConfig({ availableEditors: ["vscode"] }),
      Stream.empty,
      {
        resolveAvailableEditors: () => Effect.succeed(["vscode"]),
        resolveFileManagerRevealKind: () => Effect.succeed(undefined),
      },
    ).pipe(Stream.runCollect);

    assert.equal(events.length, 0);
  }),
);

it.effect("resends a file manager reveal kind that missed the snapshot", () =>
  Effect.gen(function* () {
    const events = yield* withLateEditorConfig(
      snapshotConfig({ availableEditors: ["file-manager"] }),
      Stream.empty,
      {
        resolveAvailableEditors: () => Effect.succeed(["file-manager"]),
        resolveFileManagerRevealKind: () => Effect.succeed("file-explorer"),
      },
    ).pipe(Stream.runCollect);

    const [late] = Array.from(events);
    assert.equal(events.length, 1);
    assert.equal(late?.type, "snapshot");
    if (late?.type === "snapshot") {
      assert.equal(late.config.shellRevealInFileManagerKind, "file-explorer");
    }
  }),
);

// The real launcher on Windows over a filesystem whose probes park until
// released, like a host too busy to finish discovery inside the snapshot timeout.
const makeParkedWindowsLauncher = Effect.gen(function* () {
  const parkedProbes = yield* Queue.unbounded<void>();
  let probes = 0;
  const release = yield* Deferred.make<void>();
  const launcher = yield* ExternalLauncher.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        FileSystem.layerNoop({
          stat: () =>
            Effect.sync(() => {
              probes += 1;
            }).pipe(
              Effect.andThen(Queue.offer(parkedProbes, undefined)),
              Effect.andThen(Deferred.await(release)),
              Effect.as({ type: "File" } as FileSystem.File.Info),
            ),
        }),
        Path.layer,
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(() => Effect.die("unexpected spawn")),
        ),
      ),
    ),
  );
  const onWindows = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(HostProcessPlatform, "win32"),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromEnv({
            env: { PATH: "C:\\studio-late-editors-test", PATHEXT: ".EXE" },
          }),
        ),
      ),
    );
  return {
    editors: {
      resolveAvailableEditors: () => onWindows(launcher.resolveAvailableEditors()),
      resolveFileManagerRevealKind: () => onWindows(launcher.resolveFileManagerRevealKind()),
    },
    probeParked: Queue.take(parkedProbes),
    probeCount: () => probes,
    releaseProbes: Deferred.succeed(release, undefined),
  };
});

it.effect("recovers editors after a real scan outlasts the config timeout", () =>
  Effect.gen(function* () {
    const { editors, probeParked, releaseProbes } = yield* makeParkedWindowsLauncher;

    const snapshotFiber = yield* withInitialEditorConfig(
      editors,
      "subscription",
      Effect.succeed({}),
    ).pipe(Effect.forkChild);
    yield* probeParked;
    const request = yield* resolveInitialEditorConfig(editors, "request").pipe(Effect.forkChild);
    yield* TestClock.adjust(Duration.millis(100));
    assert.isDefined(snapshotFiber.pollUnsafe());
    assert.isUndefined(request.pollUnsafe());
    const initial = yield* Fiber.join(snapshotFiber);
    assert.deepEqual(initial, { availableEditors: [] });

    const lateFiber = yield* withLateEditorConfig(
      snapshotConfig(initial),
      Stream.empty,
      editors,
    ).pipe(Stream.runCollect, Effect.forkChild);
    yield* releaseProbes;

    const [late] = Array.from(yield* Fiber.join(lateFiber));
    assert.equal(late?.type, "snapshot");
    if (late?.type === "snapshot") {
      assert.equal(late.config.availableEditors.includes("vscode"), true);
      const full = yield* Fiber.join(request);
      assert.deepEqual(late.config.availableEditors, full.availableEditors);
      assert.deepEqual(yield* resolveInitialEditorConfig(editors, "subscription"), full);
    }
  }).pipe(Effect.scoped),
);

it.effect("recovers a reveal kind whose real probe outlasts the config timeout", () =>
  Effect.gen(function* () {
    const { editors, probeParked, probeCount, releaseProbes } = yield* makeParkedWindowsLauncher;

    const revealOnly = {
      resolveAvailableEditors: () => Effect.succeed(["file-manager"] as const),
      resolveFileManagerRevealKind: editors.resolveFileManagerRevealKind,
    };
    const snapshot = yield* withInitialEditorConfig(
      revealOnly,
      "subscription",
      Effect.succeed({}),
    ).pipe(Effect.forkChild);
    yield* probeParked;
    yield* TestClock.adjust(Duration.millis(100));
    assert.isDefined(snapshot.pollUnsafe());
    const initial = yield* Fiber.join(snapshot);
    assert.deepEqual(initial, { availableEditors: ["file-manager"] });
    const lateFiber = yield* withLateEditorConfig(
      snapshotConfig(initial),
      Stream.empty,
      revealOnly,
    ).pipe(Stream.runCollect, Effect.forkChild);
    const reconnect = yield* withInitialEditorConfig(
      revealOnly,
      "subscription",
      Effect.succeed({}),
    ).pipe(Effect.forkChild);
    yield* TestClock.adjust(Duration.seconds(6));
    assert.deepEqual(yield* Fiber.join(reconnect), initial);
    assert.equal(probeCount(), 1);
    yield* releaseProbes;

    const [late] = Array.from(yield* Fiber.join(lateFiber));
    assert.equal(late?.type, "snapshot");
    if (late?.type === "snapshot") {
      assert.equal(late.config.shellRevealInFileManagerKind, "file-explorer");
      const cached = yield* withInitialEditorConfig(revealOnly, "subscription", Effect.succeed({}));
      assert.equal(cached.shellRevealInFileManagerKind, "file-explorer");
      assert.equal(probeCount(), 1);
      const replay = yield* withLateEditorConfig(
        snapshotConfig(cached),
        Stream.empty,
        revealOnly,
      ).pipe(Stream.runCollect);
      assert.equal(replay.length, 0);
      yield* TestClock.adjust(Duration.seconds(61));
      yield* resolveInitialEditorConfig(revealOnly, "subscription");
      assert.equal(probeCount(), 2);
    }
  }).pipe(Effect.scoped),
);

it.effect("includes both editor probes when they finish while loading the other fields", () =>
  Effect.gen(function* () {
    const response = yield* withInitialEditorConfig(
      {
        resolveAvailableEditors: () =>
          Effect.sleep("70 millis").pipe(Effect.as(["file-manager"] as const)),
        resolveFileManagerRevealKind: () =>
          Effect.sleep("60 millis").pipe(Effect.as("files" as const)),
      },
      "subscription",
      Effect.sleep("160 millis").pipe(Effect.as({ providers: [] })),
    ).pipe(Effect.forkChild);
    yield* TestClock.adjust(Duration.millis(160));
    assert.isDefined(response.pollUnsafe());
    assert.deepEqual(yield* Fiber.join(response), {
      providers: [],
      availableEditors: ["file-manager"],
      shellRevealInFileManager: true,
      shellRevealInFileManagerKind: "files",
    });
  }),
);

it.effect("preserves the five-second one-shot deadline for each stalled probe", () =>
  Effect.gen(function* () {
    for (const reveal of [false, true]) {
      const request = yield* resolveInitialEditorConfig(
        {
          resolveAvailableEditors: () =>
            reveal ? Effect.succeed(["file-manager"] as const) : Effect.never,
          resolveFileManagerRevealKind: () => Effect.never,
        },
        "request",
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(Duration.millis(4999));
      assert.isUndefined(request.pollUnsafe());
      yield* TestClock.adjust(Duration.millis(1));
      assert.deepEqual(yield* Fiber.join(request), {
        availableEditors: reveal ? ["file-manager"] : [],
      });
    }
  }),
);

function makeWsShellFixtures() {
  const now = DateTime.makeUnsafe("2026-10-01T01:00:00.000Z");
  const archivedAt = DateTime.makeUnsafe("2026-10-01T02:00:00.000Z");
  const projectId = ProjectId.make("project-1");
  const coordinatorId = ThreadId.make("project-coordinator:project-1");
  const project: OrchestrationProjectShell = {
    id: projectId,
    title: "Demo",
    workspaceRoot: null,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-10-01T01:00:00.000Z",
    updatedAt: "2026-10-01T01:00:00.000Z",
  };
  const makeShell = (
    id: string,
    parentThreadId: ThreadId | null,
    overrides: Partial<OrchestrationV2ThreadShell> = {},
  ): OrchestrationV2ThreadShell => {
    const threadId = ThreadId.make(id);
    return {
      id: threadId,
      projectId,
      title: id,
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: {
        rootThreadId: parentThreadId === null ? threadId : coordinatorId,
        parentThreadId,
        relationshipToParent: parentThreadId === null ? null : "subagent",
      },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      activeRunId: null,
      latestVisibleMessage: null,
      hasActionableProposedPlan: false,
      itemCount: 1,
      visibleItemCount: 1,
      branch: null,
      status: "completed",
      pendingRuntimeRequest: null,
      pendingBackgroundTasks: [],
      providerInstanceHistory: [],
      latestRunId: RunId.make(`${id}:run:1`),
      latestRunCompletedAt: now,
      latestUserMessageAt: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      deletedAt: null,
      ...overrides,
    };
  };
  return { now, archivedAt, projectId, coordinatorId, project, makeShell };
}

it.effect(
  "only a selected active thread in the requested project can choose the rules worktree",
  () =>
    Effect.gen(function* () {
      const { projectId, makeShell, archivedAt } = makeWsShellFixtures();
      const thread = makeShell("local", null, { worktreePath: "/project/worktree" });
      const resolve = (row: OrchestrationV2ThreadShell | null) =>
        resolveTeamRulesFolder({ projectId, threadId: thread.id, workspaceRoot: "/project" }, () =>
          Effect.succeed(row),
        );
      assert.equal(yield* resolve(thread), thread.worktreePath);
      for (const row of [
        null,
        { ...thread, id: ThreadId.make("unrelated") },
        { ...thread, projectId: ProjectId.make("other") },
        { ...thread, archivedAt },
        { ...thread, deletedAt: archivedAt },
        { ...thread, worktreePath: null },
      ]) {
        assert.equal(yield* resolve(row), "/project");
      }
      const failure = new OrchestratorProjectionError({ threadId: thread.id });
      assert.strictEqual(
        yield* Effect.flip(
          resolveTeamRulesFolder(
            { projectId, threadId: thread.id, workspaceRoot: "/project" },
            () => Effect.fail(failure),
          ),
        ),
        failure,
      );
      assert.isUndefined(
        yield* resolveTeamRulesFolder(
          { projectId, threadId: thread.id, workspaceRoot: undefined },
          () => Effect.die("A missing project cannot read an orphaned thread"),
        ),
      );
      assert.equal(
        yield* resolveTeamRulesFolder({ projectId, threadId: thread.id, workspaceRoot: null }, () =>
          Effect.succeed(thread),
        ),
        thread.worktreePath,
      );
      assert.equal(
        yield* resolveTeamRulesFolder({ projectId, threadId: undefined, workspaceRoot: null }, () =>
          Effect.die("A project-only request cannot read thread history"),
        ),
        null,
      );
    }),
);

it.effect(
  "preserves an archived bridge parent on compact afterSequence archive-only replay after HTTP bootstrap",
  () =>
    Effect.gen(function* () {
      const { archivedAt, coordinatorId, project, makeShell } = makeWsShellFixtures();
      const host = makeShell("worker-host", coordinatorId);
      const archivedMiddle = makeShell("archived-middle", host.id, { archivedAt });
      const runningGrandchild = makeShell("running-grandchild", archivedMiddle.id, {
        status: "running",
      });
      const unrelatedArchived = makeShell("unrelated-archived", host.id, { archivedAt });
      const allShells = new Map<ThreadId, OrchestrationV2ThreadShell>([
        [host.id, host],
        [archivedMiddle.id, archivedMiddle],
        [runningGrandchild.id, runningGrandchild],
        [unrelatedArchived.id, unrelatedArchived],
      ]);

      const stream = yield* subscribeOrchestrationV2Shell({
        afterSequence: 10,
        compact: true,
        requestCompletionMarker: true,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, (() => Effect.succeed([])) as never),
        Effect.provideService(ThreadManagementService.ThreadManagementService, {
          getShellSnapshot: () =>
            Effect.succeed({
              schemaVersion: 2,
              threads: [host, runningGrandchild],
              archivedThreads: [],
            }),
          getThreadShell: (threadId: ThreadId) => Effect.succeed(allShells.get(threadId) ?? null),
        } as never),
        Effect.provideService(OrchestrationEventStore.OrchestrationEventStore, {
          latestApplicationSequence: Effect.succeed(12),
          getReplayStats: () => Effect.succeed({ eventCount: 2, oldestRetainedSequence: 1 }),
          historyCompactedAfter: () => Effect.succeed(false),
          readApplicationEvents: () =>
            Stream.fromIterable([
              { sequence: 11, event: { threadId: archivedMiddle.id } },
              { sequence: 12, event: { threadId: unrelatedArchived.id } },
            ]),
          streamProjectedApplicationEvents: () => Stream.never,
        } as never),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([project]),
        } as never),
        Effect.provideService(ProjectService.ProjectService, {} as never),
        Effect.provideService(ProjectEnrichmentService.ProjectEnrichmentService, {
          subscribeChanges: PubSub.unbounded().pipe(Effect.flatMap(PubSub.subscribe)),
          getAvailable: () => Effect.succeed({ repositoryIdentity: null }),
        } as never),
      );

      const items = yield* stream.pipe(
        Stream.takeUntil((item) => item.kind === "synchronized"),
        Stream.runCollect,
      );
      const list = Array.from(items);
      const middleItems = list.filter(
        (item) =>
          (item.kind === "thread.updated" && item.thread.id === archivedMiddle.id) ||
          (item.kind === "thread.removed" && item.threadId === archivedMiddle.id),
      );
      assert.equal(middleItems.length, 1);
      assert.equal(middleItems[0]?.kind, "thread.updated");

      const unrelatedItems = list.filter(
        (item) =>
          (item.kind === "thread.updated" && item.thread.id === unrelatedArchived.id) ||
          (item.kind === "thread.removed" && item.threadId === unrelatedArchived.id),
      );
      assert.equal(unrelatedItems.length, 1);
      assert.equal(unrelatedItems[0]?.kind, "thread.removed");
    }).pipe(Effect.scoped),
);

it.effect(
  "preserves an archived host bridging a pinned nested descendant while removing ordinary, fork-only, and coordinator-only archives on resumed compact streams",
  () =>
    Effect.gen(function* () {
      const { now, archivedAt, coordinatorId, project, makeShell } = makeWsShellFixtures();
      const archivedHost = makeShell("worker-host", coordinatorId, { archivedAt });
      const activeMiddle = makeShell("active-middle", archivedHost.id);
      const pinnedLeaf = makeShell("pinned-leaf", activeMiddle.id, { pinnedAt: now });

      const archivedForkParent = makeShell("fork-parent", coordinatorId, { archivedAt });
      const activeForkChild = makeShell("fork-child", archivedForkParent.id, {
        lineage: {
          rootThreadId: archivedForkParent.id,
          parentThreadId: archivedForkParent.id,
          relationshipToParent: "fork",
        },
      });
      const archivedOrdinaryHost = makeShell("ordinary-host", coordinatorId, { archivedAt });
      const archivedCoordinator = makeShell(coordinatorId, null, { archivedAt });
      const directWorker = makeShell("direct-worker", coordinatorId);

      const allShells = new Map<ThreadId, OrchestrationV2ThreadShell>([
        [archivedHost.id, archivedHost],
        [activeMiddle.id, activeMiddle],
        [pinnedLeaf.id, pinnedLeaf],
        [archivedForkParent.id, archivedForkParent],
        [activeForkChild.id, activeForkChild],
        [archivedOrdinaryHost.id, archivedOrdinaryHost],
        [archivedCoordinator.id, archivedCoordinator],
        [directWorker.id, directWorker],
      ]);

      const stream = yield* subscribeOrchestrationV2Shell({
        afterSequence: 10,
        compact: true,
        requestCompletionMarker: true,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, (() => Effect.succeed([])) as never),
        Effect.provideService(ThreadManagementService.ThreadManagementService, {
          getShellSnapshot: () =>
            Effect.succeed({
              schemaVersion: 2,
              threads: [activeMiddle, pinnedLeaf, activeForkChild, directWorker],
              archivedThreads: [],
            }),
          getThreadShell: (threadId: ThreadId) => Effect.succeed(allShells.get(threadId) ?? null),
        } as never),
        Effect.provideService(OrchestrationEventStore.OrchestrationEventStore, {
          latestApplicationSequence: Effect.succeed(14),
          getReplayStats: () => Effect.succeed({ eventCount: 4, oldestRetainedSequence: 1 }),
          historyCompactedAfter: () => Effect.succeed(false),
          readApplicationEvents: () =>
            Stream.fromIterable([
              { sequence: 11, event: { threadId: archivedHost.id } },
              { sequence: 12, event: { threadId: archivedForkParent.id } },
              { sequence: 13, event: { threadId: archivedOrdinaryHost.id } },
              { sequence: 14, event: { threadId: archivedCoordinator.id } },
            ]),
          streamProjectedApplicationEvents: () => Stream.never,
        } as never),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([project]),
        } as never),
        Effect.provideService(ProjectService.ProjectService, {} as never),
        Effect.provideService(ProjectEnrichmentService.ProjectEnrichmentService, {
          subscribeChanges: PubSub.unbounded().pipe(Effect.flatMap(PubSub.subscribe)),
          getAvailable: () => Effect.succeed({ repositoryIdentity: null }),
        } as never),
      );

      const items = yield* stream.pipe(
        Stream.takeUntil((item) => item.kind === "synchronized"),
        Stream.runCollect,
      );
      const list = Array.from(items);
      const outcomeFor = (id: ThreadId) =>
        list
          .filter(
            (item) =>
              (item.kind === "thread.updated" && item.thread.id === id) ||
              (item.kind === "thread.removed" && item.threadId === id),
          )
          .map((item) => item.kind);

      assert.deepEqual(outcomeFor(archivedHost.id), ["thread.updated"]);
      assert.deepEqual(outcomeFor(archivedForkParent.id), ["thread.removed"]);
      assert.deepEqual(outcomeFor(archivedOrdinaryHost.id), ["thread.removed"]);
      assert.deepEqual(outcomeFor(archivedCoordinator.id), ["thread.removed"]);
    }).pipe(Effect.scoped),
);
