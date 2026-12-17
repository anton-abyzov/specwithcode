// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  type ModelSelection,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShellSnapshot,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS } from "./ShellSnapshotCache.ts";

/*
 * A sweep snapshot brought up to date from the event log must equal what a
 * full read of the database returns at that moment, through every kind of
 * write that changes a shell or the list. The oracle is a second projection
 * store on the same database (its own cache, so its exact reads never feed
 * the store under test). Writes go through the event log and the projection
 * in one transaction, as EventSink commits them.
 */

const fileLayer = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "shell-refresh-"));
  return Layer.mergeAll(ProjectionStore.layer, OrchestrationEventStore.layer).pipe(
    Layer.provideMerge(
      SqlitePersistence.layerFromPath(NodePath.join(dir, "state.sqlite")).pipe(
        Layer.provide(NodeServices.layer),
      ),
    ),
  );
};

const instance = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const modelSelection = { instanceId: instance, model: "gpt-5.4" } satisfies ModelSelection;
const projectId = ProjectId.make("project:shell-refresh");
const base = DateTime.makeUnsafe("2026-12-01T10:00:00Z");
let clockStep = 0;
/** A new time per write, except where a test reuses one on purpose. */
const nextTime = () => DateTime.add(base, { seconds: (clockStep += 1) });

const threadPayload = (
  id: ThreadId,
  overrides: Partial<OrchestrationV2AppThread> = {},
): OrchestrationV2AppThread => ({
  createdBy: "user",
  creationSource: "web",
  id,
  projectId,
  title: `Thread ${id}`,
  providerInstanceId: instance,
  modelSelection,
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
  forkedFrom: null,
  createdAt: base,
  updatedAt: base,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
  ...overrides,
});

let eventCount = 0;
const eventId = () => EventId.make(`event:shell-refresh:${(eventCount += 1)}`);

const threadEvent = (
  type:
    | "thread.created"
    | "thread.archived"
    | "thread.unarchived"
    | "thread.deleted"
    | "thread.settled"
    | "thread.unsettled"
    | "thread.metadata-updated"
    | "thread.visited",
  thread: OrchestrationV2AppThread,
  occurredAt = nextTime(),
): OrchestrationV2DomainEvent =>
  ({ id: eventId(), type, threadId: thread.id, occurredAt, payload: thread }) as never;

const run = (
  threadId: ThreadId,
  name: string,
  ordinal: number,
  status: string,
  at: DateTime.Utc,
) => ({
  id: RunId.make(`run:${name}`),
  threadId,
  ordinal,
  providerInstanceId: instance,
  modelSelection,
  providerThreadId: null,
  userMessageId: MessageId.make(`message:${name}`),
  rootNodeId: NodeId.make(`node:${name}`),
  activeAttemptId: null,
  status,
  requestedAt: at,
  startedAt: at,
  completedAt: status === "running" ? null : at,
  checkpointId: null,
  contextHandoffId: null,
});

const runEvent = (
  threadId: ThreadId,
  name: string,
  ordinal: number,
  status: "running" | "completed" | "failed",
  streamId: ThreadId = threadId,
): OrchestrationV2DomainEvent => {
  const at = nextTime();
  const payload = run(threadId, name, ordinal, status, at);
  return {
    id: eventId(),
    type: "run.updated",
    threadId: streamId,
    runId: payload.id,
    nodeId: payload.rootNodeId,
    providerInstanceId: instance,
    occurredAt: at,
    payload,
  } as never;
};

const errorItemEvent = (
  threadId: ThreadId,
  name: string,
  message: string,
  failureClass: "usage_limit" | "provider_error",
): OrchestrationV2DomainEvent => {
  const at = nextTime();
  return {
    id: eventId(),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(`item:${name}:error`),
      threadId,
      runId: RunId.make(`run:${name}`),
      nodeId: NodeId.make(`node:${name}`),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 2,
      status: "failed",
      title: "Failed",
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "error",
      failure: {
        class: failureClass,
        message,
        resetAt: failureClass === "usage_limit" ? "2099-01-01T00:00:00.000Z" : null,
        code: null,
        retryable: null,
      },
    },
  } as never;
};

const itemEvent = (
  threadId: ThreadId,
  name: string,
  ordinal: number,
): OrchestrationV2DomainEvent => {
  const at = nextTime();
  return {
    id: eventId(),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(`item:${name}:${ordinal}`),
      threadId,
      runId: RunId.make(`run:${name}`),
      nodeId: NodeId.make(`node:${name}`),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed",
      title: "command",
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "command_execution",
      input: `echo ${ordinal}`,
    },
  } as never;
};

const session = (lastError: string | null) => ({
  id: ProviderSessionId.make("session:shell-refresh:shared"),
  driver,
  providerInstanceId: instance,
  status: lastError === null ? ("ready" as const) : ("error" as const),
  cwd: "/workspace",
  model: modelSelection.model,
  capabilities: CodexProviderCapabilitiesV2,
  createdAt: base,
  updatedAt: base,
  lastError,
});

const sessionEvent = (
  type: "provider-session.attached" | "provider-session.updated",
  streamId: ThreadId,
  lastError: string | null,
): OrchestrationV2DomainEvent =>
  ({
    id: eventId(),
    type,
    threadId: streamId,
    driver,
    providerInstanceId: instance,
    occurredAt: nextTime(),
    payload: session(lastError),
  }) as never;

const subagentEvent = (
  parent: ThreadId,
  child: ThreadId,
  status: "running" | "completed",
): OrchestrationV2DomainEvent => {
  const at = nextTime();
  return {
    id: eventId(),
    type: "subagent.updated",
    threadId: parent,
    runId: RunId.make("run:parent"),
    nodeId: NodeId.make("node:subagent"),
    driver,
    providerInstanceId: instance,
    occurredAt: at,
    payload: {
      id: NodeId.make("node:subagent"),
      threadId: parent,
      runId: RunId.make("run:parent"),
      parentNodeId: NodeId.make("node:parent"),
      origin: "provider_native",
      createdBy: "agent",
      driver,
      providerInstanceId: instance,
      providerThreadId: null,
      childThreadId: child,
      nativeTaskRef: null,
      prompt: "Look around.",
      title: null,
      model: null,
      status,
      result: null,
      startedAt: at,
      completedAt: status === "completed" ? at : null,
      updatedAt: at,
    },
  } as never;
};

const providerThreadEvent = (
  streamId: ThreadId,
  appThreadId: ThreadId,
): OrchestrationV2DomainEvent => {
  const at = nextTime();
  return {
    id: eventId(),
    type: "provider-thread.updated",
    threadId: streamId,
    driver,
    occurredAt: at,
    payload: {
      id: ProviderThreadId.make(`provider-thread:shell-refresh:${appThreadId}`),
      driver,
      providerInstanceId: instance,
      providerSessionId: null,
      appThreadId,
      ownerNodeId: null,
      nativeThreadRef: null,
      nativeConversationHeadRef: null,
      status: "active",
      firstRunOrdinal: null,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      createdAt: at,
      updatedAt: at,
    },
  } as never;
};

/** Stores events and applies them in one transaction, as EventSink does. */
const commit = (...events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const log = yield* OrchestrationEventStore.OrchestrationEventStore;
    const store = yield* ProjectionStore.ProjectionStoreV2;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const stored = yield* log.appendAgentEvents({ events });
        for (const entry of stored) yield* store.apply(entry.event);
      }),
    );
  });

const sweep = { maxAgeMs: SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS } as const;

/**
 * A deleted thread, in no list. A write to it counts as a projection write,
 * so the next sweep past its age reads (refreshes) instead of reusing a
 * snapshot no write has touched, and changes no shell.
 */
const ghost = ThreadId.make("thread:shell-refresh:ghost");
const ghostWrite = () =>
  commit(
    threadEvent(
      "thread.metadata-updated",
      threadPayload(ghost, { title: `Ghost ${(clockStep += 1)}`, deletedAt: base }),
    ),
  );
const locations = ["active", "archive", undefined] as const;
const optionsOf = (location: (typeof locations)[number]) =>
  location === undefined ? {} : { location };

const ids = (snapshot: OrchestrationV2ThreadShellSnapshot) => [
  ...snapshot.threads.map((thread) => thread.id),
  ...snapshot.archivedThreads.map((thread) => thread.id),
];

/**
 * Past the sweep age, every location's sweep snapshot (and its unsettled
 * view) equals the oracle's full read, and came from a refresh, not a full
 * read, with nothing the refresh check had to correct.
 */
const expectRefreshedEqualsFull = (
  oracle: ProjectionStore.ProjectionStoreV2["Service"],
  label: string,
) =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    yield* TestClock.adjust(SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS + 1_000);
    for (const location of locations) {
      const before = yield* store.shellSnapshotReadCounts!;
      const swept = yield* store.getShellSnapshot({ ...optionsOf(location), ...sweep });
      const after = yield* store.shellSnapshotReadCounts!;
      const exact = yield* oracle.getShellSnapshot(optionsOf(location));
      assert.deepStrictEqual(swept, exact, `${label} (${location ?? "all"})`);
      assert.equal(after.full, before.full, `${label} (${location ?? "all"}): no full read`);
      assert.equal(after.refreshed, before.refreshed + 1, `${label}: refreshed`);
      assert.equal(after.drifted, 0, `${label}: nothing to correct`);
      assert.deepStrictEqual(
        yield* store.getShellSnapshot({ ...optionsOf(location), unsettledOnly: true, ...sweep }),
        yield* oracle.getShellSnapshot({ ...optionsOf(location), unsettledOnly: true }),
        `${label} (${location ?? "all"}, unsettled)`,
      );
    }
    return yield* store.getShellSnapshot({ ...sweep });
  });

const shellOf = (snapshot: OrchestrationV2ThreadShellSnapshot, id: ThreadId) =>
  [...snapshot.threads, ...snapshot.archivedThreads].find((thread) => thread.id === id);

it.effect(
  "a refreshed sweep snapshot equals a full read through every kind of change",
  () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const oracle = Context.get(
        yield* Layer.build(ProjectionStore.layer),
        ProjectionStore.ProjectionStoreV2,
      );
      const t = (name: string) => ThreadId.make(`thread:shell-refresh:${name}`);

      // 150 plain threads, every fifth settled, every seventh archived, every
      // eleventh settled by hand.
      const plain = Array.from({ length: 150 }, (_, index) => t(`plain-${index}`));
      yield* commit(
        ...plain.map((id, index) =>
          threadEvent(
            "thread.created",
            threadPayload(id, {
              settledAt: index % 5 === 0 ? base : null,
              settledOverride: index % 11 === 0 ? "settled" : null,
              archivedAt: index % 7 === 0 ? base : null,
            }),
          ),
        ),
      );
      const failed = t("failed");
      const limited = t("limited");
      const source = t("fork-source");
      const fork = t("fork");
      const archivedSource = t("archived-source");
      const forkOfArchived = t("fork-of-archived");
      const forkOfFork = t("fork-of-fork");
      const parent = t("parent");
      const child = t("child");
      const bound = [t("bound-0"), t("bound-1"), t("bound-2")];
      const delegate = t("delegate");
      const deleted = t("to-delete");
      yield* commit(
        threadEvent("thread.created", threadPayload(failed)),
        threadEvent("thread.created", threadPayload(limited)),
        threadEvent("thread.created", threadPayload(source)),
        threadEvent("thread.created", threadPayload(archivedSource, { archivedAt: base })),
        threadEvent("thread.created", threadPayload(parent)),
        threadEvent(
          "thread.created",
          threadPayload(child, {
            creationSource: "provider",
            lineage: {
              parentThreadId: parent,
              relationshipToParent: "subagent",
              rootThreadId: parent,
            },
          }),
        ),
        ...bound.map((id) => threadEvent("thread.created", threadPayload(id))),
        threadEvent("thread.created", threadPayload(delegate)),
        threadEvent("thread.created", threadPayload(deleted)),
        runEvent(source, "source-1", 1, "completed"),
        itemEvent(source, "source-1", 1),
        itemEvent(source, "source-1", 2),
        runEvent(archivedSource, "archived-1", 1, "completed"),
        itemEvent(archivedSource, "archived-1", 1),
      );
      yield* commit(
        threadEvent(
          "thread.created",
          threadPayload(fork, {
            forkedFrom: { type: "run", threadId: source, runId: RunId.make("run:source-1") },
          }),
        ),
        threadEvent(
          "thread.created",
          threadPayload(forkOfArchived, {
            forkedFrom: {
              type: "run",
              threadId: archivedSource,
              runId: RunId.make("run:archived-1"),
            },
          }),
        ),
      );
      yield* commit(
        threadEvent(
          "thread.created",
          threadPayload(forkOfFork, {
            forkedFrom: { type: "run", threadId: fork, runId: RunId.make("run:fork-1") },
          }),
        ),
        runEvent(fork, "fork-1", 1, "completed"),
        itemEvent(fork, "fork-1", 1),
        ...bound.map((id) => sessionEvent("provider-session.attached", id, null)),
      );

      yield* commit(threadEvent("thread.created", threadPayload(ghost, { deletedAt: base })));

      // The first sweep reads in full; every later one refreshes.
      yield* store.getShellSnapshot({ ...sweep });
      for (const location of locations) {
        yield* store.getShellSnapshot({ ...optionsOf(location), ...sweep });
      }
      assert.equal((yield* store.shellSnapshotReadCounts!).refreshed, 0);
      yield* ghostWrite();
      let latest = yield* expectRefreshedEqualsFull(oracle, "no listed thread changed");

      // A run fails, and one stops on the plan limit.
      yield* commit(runEvent(failed, "failed-1", 1, "running"));
      latest = yield* expectRefreshedEqualsFull(oracle, "run started");
      assert.equal(shellOf(latest, failed)?.status, "running");
      yield* commit(
        runEvent(failed, "failed-1", 1, "failed"),
        errorItemEvent(failed, "failed-1", "Provider crashed.", "provider_error"),
        runEvent(limited, "limited-1", 1, "failed"),
        errorItemEvent(limited, "limited-1", "Plan limit reached.", "usage_limit"),
      );
      latest = yield* expectRefreshedEqualsFull(oracle, "runs failed");
      assert.equal(shellOf(latest, failed)?.status, "failed");
      assert.equal(shellOf(latest, limited)?.lastErrorClass, "usage_limit");

      // The fork source gains items: the fork, and the fork of the fork, count them.
      const forkCount = shellOf(latest, fork)?.visibleItemCount;
      yield* commit(runEvent(source, "source-2", 2, "completed"), itemEvent(source, "source-1", 3));
      latest = yield* expectRefreshedEqualsFull(oracle, "fork source grew");
      assert.notEqual(shellOf(latest, fork)?.visibleItemCount, forkCount);

      // A source outside the active list (archived) gains an item, then is deleted.
      const archivedForkCount = shellOf(latest, forkOfArchived)?.visibleItemCount;
      yield* commit(itemEvent(archivedSource, "archived-1", 2));
      latest = yield* expectRefreshedEqualsFull(oracle, "archived source grew");
      assert.notEqual(shellOf(latest, forkOfArchived)?.visibleItemCount, archivedForkCount);
      yield* commit(
        threadEvent(
          "thread.deleted",
          threadPayload(archivedSource, { archivedAt: base, deletedAt: nextTime() }),
        ),
      );
      latest = yield* expectRefreshedEqualsFull(oracle, "fork source deleted");

      // A shared provider session fails, written on one bound thread's stream:
      // every thread bound to it shows the error.
      yield* commit(
        sessionEvent("provider-session.updated", bound[0]!, "Provider process exited."),
      );
      latest = yield* expectRefreshedEqualsFull(oracle, "shared session failed");
      for (const id of bound)
        assert.equal(shellOf(latest, id)?.lastError, "Provider process exited.");
      yield* commit(sessionEvent("provider-session.updated", bound[1]!, null));
      latest = yield* expectRefreshedEqualsFull(oracle, "shared session recovered");
      for (const id of bound) assert.equal(shellOf(latest, id)?.lastError, null);

      // The parent's stream writes the child's subagent row.
      yield* commit(subagentEvent(parent, child, "running"));
      latest = yield* expectRefreshedEqualsFull(oracle, "native subagent running");
      assert.equal(shellOf(latest, child)?.nativeSubagentStatus, "running");
      yield* commit(subagentEvent(parent, child, "completed"));
      latest = yield* expectRefreshedEqualsFull(oracle, "native subagent completed");
      assert.equal(shellOf(latest, child)?.nativeSubagentStatus, "completed");

      // A provider thread set on another thread than the event's stream.
      yield* commit(providerThreadEvent(parent, delegate));
      latest = yield* expectRefreshedEqualsFull(oracle, "provider thread on another thread");
      assert.isNotNull(shellOf(latest, delegate)?.activeProviderThreadId);

      // Membership: archive, unarchive, settle, unsettle, delete, create.
      const plainActive = plain.filter((_, index) => index % 7 !== 0);
      const plainArchived = plain.filter((_, index) => index % 7 === 0);
      yield* commit(
        threadEvent("thread.archived", threadPayload(plainActive[0]!, { archivedAt: nextTime() })),
        threadEvent("thread.unarchived", threadPayload(plainArchived[1]!)),
        threadEvent("thread.settled", threadPayload(plainActive[2]!, { settledAt: nextTime() })),
        threadEvent(
          "thread.unsettled",
          threadPayload(plainActive[4]!, { settledAt: null, settledOverride: "active" }),
        ),
        threadEvent("thread.deleted", threadPayload(deleted, { deletedAt: nextTime() })),
        threadEvent("thread.created", threadPayload(t("late"))),
      );
      latest = yield* expectRefreshedEqualsFull(oracle, "membership changed");
      assert.isFalse(ids(latest).includes(deleted));
      assert.isTrue(ids(latest).includes(t("late")));
      assert.isNotNull(shellOf(latest, plainActive[0]!)?.archivedAt);

      // Reorder: a visit and a title change move threads in the list, two of
      // them at the very same time.
      const same = nextTime();
      yield* commit(
        threadEvent(
          "thread.visited",
          threadPayload(plainActive[10]!, { updatedAt: same, lastVisitedAt: same }),
          same,
        ),
        threadEvent(
          "thread.metadata-updated",
          threadPayload(plainActive[11]!, { title: "Renamed", updatedAt: same }),
          same,
        ),
        itemEvent(plainActive[12]!, "plain-12", 1),
      );
      latest = yield* expectRefreshedEqualsFull(oracle, "reordered");

      // A write that lands while a refresh runs is seen by the next one.
      yield* TestClock.adjust(SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS + 1_000);
      const [during] = yield* Effect.all(
        [
          store.getShellSnapshot({ ...sweep }),
          commit(runEvent(plainActive[20]!, "plain-20", 1, "running")),
        ],
        { concurrency: "unbounded" },
      );
      assert.isDefined(during);
      latest = yield* expectRefreshedEqualsFull(oracle, "write during refresh");
      assert.equal(shellOf(latest, plainActive[20]!)?.status, "running");
    }).pipe(Effect.scoped, Effect.provide(fileLayer())),
  60_000,
);

it.effect("a write that bypasses the event log makes the next sweep read in full", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const id = ThreadId.make("thread:shell-refresh:direct");
    yield* commit(threadEvent("thread.created", threadPayload(id)));
    yield* store.getShellSnapshot({ location: "active", ...sweep });
    const before = yield* store.shellSnapshotReadCounts!;
    // Applied without a stored event, as a rebuild replays the log.
    yield* store.apply(
      threadEvent("thread.metadata-updated", threadPayload(id, { title: "Direct" })),
    );
    yield* TestClock.adjust(SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS + 1_000);
    const swept = yield* store.getShellSnapshot({ location: "active", ...sweep });
    const after = yield* store.shellSnapshotReadCounts!;
    assert.equal(after.full, before.full + 1);
    assert.equal(after.refreshed, before.refreshed);
    assert.equal(shellOf(swept, id)?.title, "Direct");
  }).pipe(Effect.scoped, Effect.provide(fileLayer())),
);

it.effect("the refresh check finds and replaces a shell changed outside the log", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const threadIds = Array.from({ length: 100 }, (_, index) =>
      ThreadId.make(`thread:shell-refresh:check-${index}`),
    );
    yield* commit(
      ...threadIds.map((id) => threadEvent("thread.created", threadPayload(id))),
      threadEvent("thread.created", threadPayload(ghost, { deletedAt: base })),
    );
    yield* store.getShellSnapshot({ location: "active", ...sweep });
    // No event, no projection apply: a row edited behind the store's back.
    yield* sql`
      UPDATE orchestration_v2_projection_threads
      SET payload_json = json_set(payload_json, '$.title', 'Edited')
      WHERE thread_id = ${threadIds[70]!}
    `;
    let swept = yield* store.getShellSnapshot({ location: "active", ...sweep });
    for (let round = 0; round < 3; round += 1) {
      yield* ghostWrite();
      yield* TestClock.adjust(SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS + 1_000);
      swept = yield* store.getShellSnapshot({ location: "active", ...sweep });
    }
    assert.equal(shellOf(swept, threadIds[70]!)?.title, "Edited");
    assert.equal((yield* store.shellSnapshotReadCounts!).drifted, 1);
  }).pipe(Effect.scoped, Effect.provide(fileLayer())),
);

it.effect("a native subagent moved to another child thread leaves the old child's shell", () =>
  Effect.gen(function* () {
    const oracle = Context.get(
      yield* Layer.build(ProjectionStore.layer),
      ProjectionStore.ProjectionStoreV2,
    );
    const parent = ThreadId.make("thread:shell-refresh:move-parent");
    const before = ThreadId.make("thread:shell-refresh:move-before");
    const after = ThreadId.make("thread:shell-refresh:move-after");
    yield* commit(
      ...[parent, before, after].map((id) => threadEvent("thread.created", threadPayload(id))),
      threadEvent("thread.created", threadPayload(ghost, { deletedAt: base })),
    );
    yield* commit(subagentEvent(parent, before, "running"));
    const store = yield* ProjectionStore.ProjectionStoreV2;
    for (const location of locations) {
      yield* store.getShellSnapshot({ ...optionsOf(location), ...sweep });
    }
    // The same subagent row, now naming another child.
    yield* commit(subagentEvent(parent, after, "running"));
    const latest = yield* expectRefreshedEqualsFull(oracle, "subagent moved");
    assert.isNull(shellOf(latest, before)?.nativeSubagentStatus);
    assert.equal(shellOf(latest, after)?.nativeSubagentStatus, "running");
  }).pipe(Effect.scoped, Effect.provide(fileLayer())),
);

it.effect("a sweep read while an event sink write is uncommitted is not kept as current", () => {
  let gate: Effect.Effect<void> = Effect.void;
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "shell-refresh-commit-"));
  const layerStores = Layer.mergeAll(ProjectionStore.layer, EventStore.layer).pipe(
    Layer.provideMerge(
      SqlitePersistence.layerFromPath(NodePath.join(dir, "state.sqlite")).pipe(
        Layer.provide(NodeServices.layer),
      ),
    ),
  );
  // The sink's projection applies wait on the gate, inside its transaction.
  const layerGatedStore = Layer.effect(
    ProjectionStore.ProjectionStoreV2,
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      return {
        ...store,
        apply: (event: OrchestrationV2DomainEvent) =>
          store.apply(event).pipe(Effect.andThen(Effect.suspend(() => gate))),
      };
    }),
  );
  const layerTest = Layer.mergeAll(
    layerStores,
    EventSink.layer.pipe(Layer.provide(layerGatedStore), Layer.provide(layerStores)),
  );
  return Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const id = ThreadId.make("thread:shell-refresh:uncommitted");
    yield* sink.write({ events: [threadEvent("thread.created", threadPayload(id))] });
    yield* store.getShellSnapshot({ location: "active", ...sweep });

    const applied = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    gate = Effect.andThen(Deferred.succeed(applied, undefined), Deferred.await(release));
    const writer = yield* Effect.forkChild(
      sink.write({
        events: [
          threadEvent("thread.metadata-updated", threadPayload(id, { title: "Committed" })),
        ],
      }),
    );
    yield* Deferred.await(applied);
    // Past the sweep age, while the write is applied but not committed: this
    // read sees the database as it was before the write.
    yield* TestClock.adjust(SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS + 1_000);
    const during = yield* store.getShellSnapshot({ location: "active", ...sweep });
    assert.equal(shellOf(during, id)?.title, `Thread ${id}`);
    gate = Effect.void;
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(writer);

    yield* TestClock.adjust(SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS + 1_000);
    const swept = yield* store.getShellSnapshot({ location: "active", ...sweep });
    assert.equal(shellOf(swept, id)?.title, "Committed");
  }).pipe(Effect.scoped, Effect.provide(layerTest));
});
