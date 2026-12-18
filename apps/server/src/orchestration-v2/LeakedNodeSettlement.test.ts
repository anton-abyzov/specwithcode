import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as IdAllocator from "./IdAllocator.ts";
import * as LeakedNodeSettlement from "./LeakedNodeSettlement.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const LOCAL = EnvironmentId.make("env-local");
const REMOTE = EnvironmentId.make("env-remote");
const providerInstanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "gpt-5.4" };
const at = (clock: string) => DateTime.makeUnsafe(`2026-12-10T${clock}.000Z`);
const NOW_MS = DateTime.toEpochMillis(at("22:00:00"));
/** Every seed event happens then, so it is each thread's updated time. */
const SEEDED = at("20:30:00");
const ENDED = at("20:00:00");

const layerStores = Layer.mergeAll(EventStore.layer, ProjectionStore.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);
const layerBase = Layer.mergeAll(
  layerStores,
  EventSink.layer.pipe(Layer.provide(layerStores)),
  IdAllocator.layer,
  Layer.mock(ServerEnvironment.ServerEnvironment)({ getEnvironmentId: Effect.succeed(LOCAL) }),
);
const holdLayer = (held: () => boolean) =>
  Layer.mock(ServiceUpdateHold.ServiceUpdateHold)({
    isHeld: Effect.sync(held),
    awaitReleased: Effect.void,
    current: Effect.succeedNone,
    installGated: Effect.succeed(false),
    recordRefusal: () => Effect.void,
  });

let eventCounter = 0;
const eventId = () => EventId.make(`event:leaked:${(eventCounter += 1)}`);

function threadOf(id: ThreadId, extra: Partial<OrchestrationV2AppThread> = {}) {
  return {
    createdBy: "user",
    creationSource: "web",
    id,
    projectId: ProjectId.make("project:leaked"),
    title: `Thread ${id}`,
    providerInstanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    createdAt: SEEDED,
    updatedAt: SEEDED,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...extra,
  } as OrchestrationV2AppThread;
}

function runOf(
  threadId: ThreadId,
  ordinal: number,
  status: OrchestrationV2Run["status"],
  completedAt: DateTime.Utc | null = ENDED,
): OrchestrationV2Run {
  return {
    id: RunId.make(`run:${threadId}:${ordinal}`),
    threadId,
    ordinal,
    providerInstanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message:${threadId}:${ordinal}`),
    rootNodeId: NodeId.make(`root:${threadId}:${ordinal}`),
    activeAttemptId: null,
    status,
    requestedAt: at("19:00:00"),
    startedAt: at("19:00:00"),
    completedAt: ["queued", "preparing", "starting", "running", "waiting"].includes(status)
      ? null
      : completedAt,
    checkpointId: null,
    contextHandoffId: null,
  } as OrchestrationV2Run;
}

function nodeOf(input: {
  readonly threadId: ThreadId;
  readonly id: string;
  readonly runId: RunId | null;
  readonly rootNodeId: NodeId;
  readonly kind: OrchestrationV2ExecutionNode["kind"];
  readonly status: OrchestrationV2ExecutionNode["status"];
  readonly completedAt?: DateTime.Utc | null;
}): OrchestrationV2ExecutionNode {
  const id = NodeId.make(input.id);
  return {
    id,
    threadId: input.threadId,
    runId: input.runId,
    parentNodeId: id === input.rootNodeId ? null : input.rootNodeId,
    rootNodeId: input.rootNodeId,
    kind: input.kind,
    status: input.status,
    countsForRun: false,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: at("19:00:00"),
    completedAt: input.completedAt ?? null,
  };
}

function itemOf(
  node: OrchestrationV2ExecutionNode,
  id: string,
  status: OrchestrationV2TurnItem["status"],
  body: Record<string, unknown>,
): OrchestrationV2TurnItem {
  return {
    id: TurnItemId.make(id),
    threadId: node.threadId,
    runId: node.runId,
    nodeId: node.id,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: (eventCounter += 1),
    status,
    title: null,
    startedAt: at("19:00:00"),
    completedAt: null,
    updatedAt: at("19:30:00"),
    ...body,
  } as OrchestrationV2TurnItem;
}

const todo = { type: "todo_list", planId: PlanId.make("plan:leaked"), steps: [] };
const reasoning = { type: "reasoning", text: "Thinking", streaming: true };
const webSearch = { type: "web_search", patterns: ["leaks"] };
const command = { type: "command_execution", input: "sleep 999" };
const secretCard = {
  type: "secret_request",
  label: "API key",
  reason: "Need token",
  secretStatus: "pending",
};
const accessCard = {
  type: "access_request",
  accessTitle: "Use Chrome",
  reason: "Open tab",
  subjects: [{ kind: "app", key: "app:chrome", label: "Chrome", detail: "Read tab" }],
  accessStatus: "pending",
};

const base = (threadId: ThreadId) => ({ threadId, occurredAt: SEEDED });
const created = (thread: OrchestrationV2AppThread): OrchestrationV2DomainEvent => ({
  ...base(thread.id),
  id: eventId(),
  type: "thread.created",
  payload: thread,
});
const run = (value: OrchestrationV2Run): OrchestrationV2DomainEvent => ({
  ...base(value.threadId),
  id: eventId(),
  type: "run.created",
  runId: value.id,
  nodeId: value.rootNodeId!,
  driver,
  providerInstanceId,
  payload: value,
});
const node = (value: OrchestrationV2ExecutionNode): OrchestrationV2DomainEvent => ({
  ...base(value.threadId),
  id: eventId(),
  type: "node.updated",
  ...(value.runId === null ? {} : { runId: value.runId }),
  nodeId: value.id,
  payload: value,
});
const item = (value: OrchestrationV2TurnItem): OrchestrationV2DomainEvent => ({
  ...base(value.threadId),
  id: eventId(),
  type: "turn-item.updated",
  ...(value.runId === null ? {} : { runId: value.runId }),
  ...(value.nodeId === null ? {} : { nodeId: value.nodeId }),
  payload: value,
});

/** A thread with one ended run and its closed root turn. */
function endedThread(
  name: string,
  status: OrchestrationV2Run["status"] = "completed",
  extra: Partial<OrchestrationV2AppThread> = {},
  completedAt: DateTime.Utc = ENDED,
) {
  const threadId = ThreadId.make(`thread:${name}`);
  const ended = runOf(threadId, 1, status, completedAt);
  const root = nodeOf({
    threadId,
    id: ended.rootNodeId!,
    runId: ended.id,
    rootNodeId: ended.rootNodeId!,
    kind: "root_turn",
    status: status === "failed" ? "failed" : status === "completed" ? "completed" : "interrupted",
    completedAt,
  });
  const child = (id: string, kind: OrchestrationV2ExecutionNode["kind"]) =>
    nodeOf({
      threadId,
      id: `${name}:${id}`,
      runId: ended.id,
      rootNodeId: root.id,
      kind,
      status: "running",
    });
  return {
    threadId,
    run: ended,
    root,
    child,
    events: [created(threadOf(threadId, extra)), run(ended), node(root)],
  };
}

const sqlRow = <A>(
  query: (sql: SqlClient.SqlClient) => Effect.Effect<ReadonlyArray<A>, SqlError.SqlError>,
) =>
  Effect.gen(function* () {
    return yield* query(yield* SqlClient.SqlClient);
  }).pipe(
    Effect.map((rows) => rows[0]),
    Effect.orDie,
  );
const nodeStatus = (id: NodeId) =>
  sqlRow<{ readonly status: string }>(
    (sql) => sql`SELECT status FROM orchestration_v2_projection_nodes WHERE node_id = ${id}`,
  ).pipe(Effect.map((row) => row?.status));
const itemRow = (id: TurnItemId) =>
  sqlRow<{ readonly status: string; readonly payload_json: string }>(
    (sql) =>
      sql`SELECT status, payload_json FROM orchestration_v2_projection_turn_items WHERE turn_item_id = ${id}`,
  ).pipe(Effect.map((row) => ({ status: row?.status, payload: JSON.parse(row!.payload_json) })));
const threadUpdatedAt = (id: ThreadId) =>
  sqlRow<{ readonly updated_at: string }>(
    (sql) =>
      sql`SELECT updated_at FROM orchestration_v2_projection_threads WHERE thread_id = ${id}`,
  ).pipe(Effect.map((row) => row?.updated_at));

const seed = (events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  Effect.gen(function* () {
    return yield* (yield* EventSink.EventSinkV2).write({ events });
  }).pipe(Effect.orDie);
const latestSequence = Effect.gen(function* () {
  return yield* (yield* EventSink.EventSinkV2).latestSequence();
}).pipe(Effect.orDie);

describe("LeakedNodeSettlement", () => {
  it.effect("settles leaked nodes and items once, and keeps each thread's updated time", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      // A completed Codex run whose to-do list was never closed.
      const codex = endedThread("codex");
      const todoNode = codex.child("todo", "todo_list");
      const todoItem = itemOf(todoNode, "codex:todo-item", "running", todo);
      // A failed run: an open reasoning step, and a tool whose item already failed.
      const failed = endedThread("failed", "failed");
      const thinking = failed.child("thinking", "reasoning");
      const thinkingItem = itemOf(thinking, "failed:thinking-item", "running", reasoning);
      const tool = failed.child("tool", "tool_call");
      const toolItem = itemOf(tool, "failed:tool-item", "failed", webSearch);
      // A native child: a runless tool under a root turn that ended.
      const nativeId = ThreadId.make("thread:native");
      const nativeRoot = nodeOf({
        threadId: nativeId,
        id: "native:root",
        runId: null,
        rootNodeId: NodeId.make("native:root"),
        kind: "root_turn",
        status: "interrupted",
        completedAt: ENDED,
      });
      const nativeTool = nodeOf({
        threadId: nativeId,
        id: "native:tool",
        runId: null,
        rootNodeId: nativeRoot.id,
        kind: "tool_call",
        status: "running",
      });
      const nativeItem = itemOf(nativeTool, "native:search", "running", webSearch);
      yield* seed([
        ...codex.events,
        node(todoNode),
        item(todoItem),
        ...failed.events,
        node(thinking),
        item(thinkingItem),
        node(tool),
        item(toolItem),
        created(threadOf(nativeId)),
        node(nativeRoot),
        node(nativeTool),
        item(nativeItem),
      ]);
      const before = {
        codex: yield* threadUpdatedAt(codex.threadId),
        failed: yield* threadUpdatedAt(failed.threadId),
        native: yield* threadUpdatedAt(nativeId),
      };
      assert.equal(before.codex, DateTime.formatIso(SEEDED));

      const sweeper = yield* LeakedNodeSettlement.make;
      assert.equal(yield* sweeper.sweep(), 3);

      assert.equal(yield* nodeStatus(todoNode.id), "completed");
      assert.equal((yield* itemRow(todoItem.id)).status, "completed");
      // A failed run reads as interrupted, not failed, on its steps.
      assert.equal(yield* nodeStatus(thinking.id), "interrupted");
      const settledThinking = yield* itemRow(thinkingItem.id);
      assert.equal(settledThinking.status, "interrupted");
      assert.equal(settledThinking.payload.streaming, false);
      assert.equal(settledThinking.payload.completedAt, DateTime.formatIso(ENDED));
      assert.equal(settledThinking.payload.text, "Thinking");
      // The node follows its item that already ended.
      assert.equal(yield* nodeStatus(tool.id), "failed");
      assert.equal(yield* nodeStatus(nativeTool.id), "interrupted");
      assert.equal((yield* itemRow(nativeItem.id)).status, "interrupted");

      // The list keeps each thread where it was.
      assert.deepEqual(
        {
          codex: yield* threadUpdatedAt(codex.threadId),
          failed: yield* threadUpdatedAt(failed.threadId),
          native: yield* threadUpdatedAt(nativeId),
        },
        before,
      );

      // A second pass over the same data writes nothing.
      const sequence = yield* latestSequence;
      assert.equal(yield* sweeper.sweep(), 0);
      assert.equal(yield* latestSequence, sequence);
    }).pipe(Effect.provide(layerBase)),
  );

  it.effect("leaves live and owned work alone", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      // A live delegated child: the parent's run completed while the child works.
      const delegating = endedThread("delegating");
      const taskNode = delegating.child("task", "subagent");
      const childThreadId = ThreadId.make("thread:delegated-child");
      const task: OrchestrationV2DomainEvent = {
        ...base(delegating.threadId),
        id: eventId(),
        type: "subagent.updated",
        runId: delegating.run.id,
        nodeId: taskNode.id,
        driver,
        providerInstanceId,
        payload: {
          id: taskNode.id,
          threadId: delegating.threadId,
          runId: delegating.run.id,
          parentNodeId: delegating.root.id,
          origin: "app_owned",
          createdBy: "agent",
          driver,
          providerInstanceId,
          providerThreadId: null,
          childThreadId,
          nativeTaskRef: null,
          prompt: "Review the change.",
          title: null,
          model: null,
          completionWake: "always",
          status: "running",
          result: null,
          startedAt: SEEDED,
          completedAt: null,
          updatedAt: SEEDED,
        } as never,
      };
      // Background work still owned by its run.
      const background = endedThread("background");
      const shell = background.child("shell", "tool_call");
      const shellItem = itemOf(shell, "background:shell-item", "running", command);
      const backgroundThinking = background.child("thinking", "reasoning");
      // A run that ended five minutes ago.
      const young = endedThread("young", "completed", {}, at("21:55:00"));
      const youngTodo = young.child("todo", "todo_list");
      // A thread whose newer run is still going.
      const busy = endedThread("busy");
      const busyTodo = busy.child("todo", "todo_list");
      // A thread with a question still waiting.
      const asking = endedThread("asking");
      const askingTodo = asking.child("todo", "todo_list");
      const question: OrchestrationV2DomainEvent = {
        ...base(asking.threadId),
        id: eventId(),
        type: "runtime-request.updated",
        runId: asking.run.id,
        nodeId: asking.root.id,
        payload: {
          id: RuntimeRequestId.make("request:asking"),
          nodeId: asking.root.id,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: SEEDED,
          resolvedAt: null,
        },
      };
      // A deleted thread, and one another machine runs.
      const deleted = endedThread("deleted", "completed", { deletedAt: SEEDED });
      const deletedTodo = deleted.child("todo", "todo_list");
      const remote = endedThread("remote", "completed", {
        execution: { ownerMachineId: REMOTE, executionMachineId: REMOTE, epoch: 1, history: [] },
      });
      const remoteTodo = remote.child("todo", "todo_list");
      // A provider-native child whose parent another machine runs.
      const nativeId = ThreadId.make("thread:native-of-remote");
      const nativeRoot = nodeOf({
        threadId: nativeId,
        id: "native-of-remote:root",
        runId: null,
        rootNodeId: NodeId.make("native-of-remote:root"),
        kind: "root_turn",
        status: "interrupted",
        completedAt: ENDED,
      });
      const nativeTool = nodeOf({
        threadId: nativeId,
        id: "native-of-remote:tool",
        runId: null,
        rootNodeId: nativeRoot.id,
        kind: "tool_call",
        status: "running",
      });
      const nativeChild = threadOf(nativeId, {
        creationSource: "provider",
        lineage: {
          parentThreadId: remote.threadId,
          relationshipToParent: "subagent",
          rootThreadId: remote.threadId,
        },
      });
      // Each list also has its open item, so both selections are checked.
      const todoItems = [youngTodo, busyTodo, askingTodo, deletedTodo, remoteTodo].map((open) =>
        itemOf(open, `${open.id}:item`, "running", todo),
      );
      const nativeItem = itemOf(nativeTool, "native-of-remote:search", "running", webSearch);
      yield* seed([
        ...delegating.events,
        node(taskNode),
        task,
        ...background.events,
        node(shell),
        item(shellItem),
        node(backgroundThinking),
        ...young.events,
        node(youngTodo),
        ...busy.events,
        node(busyTodo),
        run(runOf(busy.threadId, 2, "running")),
        ...asking.events,
        node(askingTodo),
        question,
        ...deleted.events,
        node(deletedTodo),
        ...remote.events,
        node(remoteTodo),
        ...todoItems.map(item),
        created(nativeChild),
        node(nativeRoot),
        node(nativeTool),
        item(nativeItem),
      ]);

      const sql = yield* SqlClient.SqlClient;
      const olderThan = DateTime.formatIso(
        DateTime.subtractDuration(
          DateTime.makeUnsafe(NOW_MS),
          LeakedNodeSettlement.LEAKED_NODE_MIN_AGE,
        ),
      );
      const [statement, params] = LeakedNodeSettlement.selectLeakedOpenItems(sql, {
        olderThan,
        limit: 50,
        environmentId: LOCAL,
      }).compile();
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${statement}`,
        params,
      );
      assert.isTrue(
        plan.some((row) =>
          row.detail.includes("orchestration_v2_projection_turn_items_active_ordinal_idx"),
        ),
      );
      const selectedThreads = (environmentId: EnvironmentId) =>
        Effect.all([
          LeakedNodeSettlement.selectLeakedOpenNodes(sql, { olderThan, limit: 50, environmentId }),
          LeakedNodeSettlement.selectLeakedOpenItems(sql, { olderThan, limit: 50, environmentId }),
        ]).pipe(
          Effect.map(([nodes, items]) => ({
            nodes: nodes.map((row) => row.thread_id),
            items: items.map((row) => row.thread_id),
          })),
          Effect.orDie,
        );
      assert.deepEqual(yield* selectedThreads(LOCAL), { nodes: [], items: [] });
      // Only ownership keeps the remote thread and its native child out.
      assert.deepEqual(yield* selectedThreads(REMOTE), {
        nodes: [nativeId, remote.threadId],
        items: [nativeId, remote.threadId],
      });

      const sweeper = yield* LeakedNodeSettlement.make;
      assert.equal(yield* sweeper.sweep(), 0);
      for (const open of [
        taskNode,
        shell,
        backgroundThinking,
        youngTodo,
        busyTodo,
        askingTodo,
        deletedTodo,
        remoteTodo,
        nativeTool,
      ]) {
        assert.equal(yield* nodeStatus(open.id), "running", open.id);
      }
      for (const open of [shellItem, nativeItem, ...todoItems]) {
        assert.equal((yield* itemRow(open.id)).status, "running", open.id);
      }
    }).pipe(Effect.provide(layerBase)),
  );

  it.effect("closes a secret or access card once its run has ended", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      // The run ended long ago, but its cards still wait on the person.
      const secret = endedThread("secret");
      const secretNode = secret.child("secret-node", "tool_call");
      const secretItem = itemOf(secretNode, "secret:req", "waiting", secretCard);
      const access = endedThread("access");
      const accessNode = access.child("access-node", "tool_call");
      const accessItem = itemOf(accessNode, "access:req", "waiting", accessCard);
      // A rolled-back run never answers its card either.
      const rolled = endedThread("rolled-back", "rolled_back");
      const rolledNode = rolled.child("access-node", "tool_call");
      const rolledItem = itemOf(rolledNode, "rolled-back:req", "waiting", accessCard);
      // A run that ended five minutes ago.
      const young = endedThread("young-card", "completed", {}, at("21:55:00"));
      const youngNode = young.child("access-node", "tool_call");
      const youngItem = itemOf(youngNode, "young-card:req", "waiting", accessCard);
      // A card on a run that is still going.
      const liveId = ThreadId.make("thread:live-card");
      const liveRun = runOf(liveId, 1, "running");
      const liveRoot = nodeOf({
        threadId: liveId,
        id: liveRun.rootNodeId!,
        runId: liveRun.id,
        rootNodeId: liveRun.rootNodeId!,
        kind: "root_turn",
        status: "running",
      });
      const liveNode = nodeOf({
        threadId: liveId,
        id: "live-card:access-node",
        runId: liveRun.id,
        rootNodeId: liveRoot.id,
        kind: "tool_call",
        status: "running",
      });
      const liveItem = itemOf(liveNode, "live-card:req", "waiting", accessCard);
      yield* seed([
        ...secret.events,
        node(secretNode),
        item(secretItem),
        ...access.events,
        node(accessNode),
        item(accessItem),
        ...rolled.events,
        node(rolledNode),
        item(rolledItem),
        ...young.events,
        node(youngNode),
        item(youngItem),
        created(threadOf(liveId)),
        run(liveRun),
        node(liveRoot),
        node(liveNode),
        item(liveItem),
      ]);

      const sql = yield* SqlClient.SqlClient;
      const olderThan = DateTime.formatIso(
        DateTime.subtractDuration(
          DateTime.makeUnsafe(NOW_MS),
          LeakedNodeSettlement.LEAKED_NODE_MIN_AGE,
        ),
      );
      const query = { olderThan, limit: 50, environmentId: LOCAL };
      const selected = yield* LeakedNodeSettlement.selectLeakedOpenItems(sql, query).pipe(
        Effect.orDie,
      );
      assert.deepEqual(
        selected.map((row) => row.thread_id),
        [access.threadId, rolled.threadId, secret.threadId],
      );

      const sweeper = yield* LeakedNodeSettlement.make;
      assert.equal(yield* sweeper.sweep(), 3);
      const closedSecret = yield* itemRow(secretItem.id);
      assert.equal(closedSecret.status, "cancelled");
      assert.equal(closedSecret.payload.secretStatus, "cancelled");
      assert.equal(closedSecret.payload.completedAt, DateTime.formatIso(ENDED));
      const closedAccess = yield* itemRow(accessItem.id);
      assert.equal(closedAccess.status, "cancelled");
      assert.equal(closedAccess.payload.accessStatus, "cancelled");
      assert.equal(closedAccess.payload.completedAt, DateTime.formatIso(ENDED));
      const closedRolled = yield* itemRow(rolledItem.id);
      assert.equal(closedRolled.status, "cancelled");
      assert.equal(closedRolled.payload.accessStatus, "cancelled");
      assert.equal(yield* nodeStatus(secretNode.id), "completed");
      assert.equal(yield* nodeStatus(accessNode.id), "completed");

      // A card whose run is live or ended only just now keeps waiting.
      for (const open of [youngItem, liveItem]) {
        const row = yield* itemRow(open.id);
        assert.equal(row.status, "waiting", open.id);
        assert.equal(row.payload.accessStatus, "pending", open.id);
      }
      assert.equal(yield* sweeper.sweep(), 0);
    }).pipe(Effect.provide(layerBase)),
  );

  it.effect("does nothing while an update holds the service", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const held = endedThread("held");
      const todoNode = held.child("todo", "todo_list");
      yield* seed([...held.events, node(todoNode)]);
      let isHeld = true;
      const sweeper = yield* LeakedNodeSettlement.make.pipe(
        Effect.provide(holdLayer(() => isHeld)),
      );
      assert.equal(yield* sweeper.sweep(), 0);
      assert.equal(yield* nodeStatus(todoNode.id), "running");
      isHeld = false;
      assert.equal(yield* sweeper.sweep(), 1);
      assert.equal(yield* nodeStatus(todoNode.id), "completed");
    }).pipe(Effect.provide(layerBase)),
  );

  it.effect("a thread that changes during the sweep is refused alone and settled next time", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const changing = endedThread("changing");
      const changingTodo = changing.child("todo", "todo_list");
      const steady = endedThread("steady");
      const steadyTodo = steady.child("todo", "todo_list");
      yield* seed([...changing.events, node(changingTodo), ...steady.events, node(steadyTodo)]);
      const real = yield* EventSink.EventSinkV2;
      let interfere = true;
      const commandIds: Array<string> = [];
      const wrapped = EventSink.EventSinkV2.of({
        ...real,
        commitCommand: (input) =>
          Effect.gen(function* () {
            if (input.threadId === changing.threadId) commandIds.push(input.commandId);
            if (interfere && input.threadId === changing.threadId) {
              // A provider write lands between the sweep's read and its commit.
              yield* real.write({
                events: [{ ...node(changing.root), occurredAt: at("21:59:00") }],
              });
            }
            return yield* real.commitCommand(input);
          }),
      });
      const sweeper = yield* LeakedNodeSettlement.make.pipe(
        Effect.provideService(EventSink.EventSinkV2, wrapped),
      );
      assert.equal(yield* sweeper.sweep(), 1);
      assert.equal(yield* nodeStatus(changingTodo.id), "running");
      assert.equal(yield* nodeStatus(steadyTodo.id), "completed");

      interfere = false;
      assert.equal(yield* sweeper.sweep(), 1);
      assert.equal(yield* nodeStatus(changingTodo.id), "completed");
      assert.equal(yield* threadUpdatedAt(changing.threadId), DateTime.formatIso(at("21:59:00")));
      // The retry is a new command: the thread's time is part of its id.
      assert.lengthOf(commandIds, 2);
      assert.notEqual(commandIds[0], commandIds[1]);
    }).pipe(Effect.provide(layerBase)),
  );

  it.effect("a refused write keeps its command id free for a later sweep", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const refused = endedThread("refused");
      const todoNode = refused.child("todo", "todo_list");
      yield* seed([...refused.events, node(todoNode)]);
      const sink = yield* EventSink.EventSinkV2;
      const commit = (precondition: string | null) =>
        Effect.exit(
          sink.commitCommand({
            commandId: CommandId.make("command:leaked-nodes:refused"),
            threadId: refused.threadId,
            commandType: "leaked-nodes.settle",
            acceptedAt: at("22:00:00"),
            precondition: Effect.succeed(precondition),
            events: [{ ...node({ ...todoNode, status: "completed" }) }],
            effects: [],
          }),
        );
      assert.isTrue(Exit.isFailure(yield* commit("The thread changed.")));
      assert.equal(yield* nodeStatus(todoNode.id), "running");
      const allowed = yield* commit(null);
      assert.isTrue(Exit.isSuccess(allowed) && allowed.value.committed);
      assert.equal(yield* nodeStatus(todoNode.id), "completed");
    }).pipe(Effect.provide(layerBase)),
  );
});

describe("planLeakedNodeSettlement", () => {
  const threadId = ThreadId.make("thread:plan");
  const ended = runOf(threadId, 1, "completed");
  const root = NodeId.make("root:plan");
  const todoNode = nodeOf({
    threadId,
    id: "plan:todo",
    runId: ended.id,
    rootNodeId: root,
    kind: "todo_list",
    status: "running",
  });
  let counter = 0;
  const eventIds = () => EventId.make(`event:plan:${(counter += 1)}`);

  it("stamps every event with the thread's updated time and maps each outcome", () => {
    const events = planLeakedNodeSettlementFor("cancelled");
    assert.deepEqual(
      events.map((event) => [event.type, DateTime.formatIso(event.occurredAt)]),
      [
        ["node.updated", DateTime.formatIso(SEEDED)],
        ["turn-item.updated", DateTime.formatIso(SEEDED)],
      ],
    );
    assert.deepEqual(
      events.map((event) => (event.payload as { status: string }).status),
      ["cancelled", "cancelled"],
    );
    assert.equal(LeakedNodeSettlement.endedOwnerOutcome("failed"), "interrupted");
    assert.equal(LeakedNodeSettlement.endedOwnerOutcome("completed"), "completed");
    assert.equal(LeakedNodeSettlement.endedOwnerOutcome("rolled_back"), "cancelled");
  });

  it("keeps an item's later update time", () => {
    const late = itemOf(todoNode, "plan:late", "running", todo);
    const [kept, settled] = LeakedNodeSettlement.planLeakedNodeSettlement({
      thread: { id: threadId, updatedAt: SEEDED },
      nodes: [],
      items: [
        {
          item: { ...late, updatedAt: at("20:10:00") },
          ownerStatus: "completed",
          ownerCompletedAt: ENDED,
        },
        {
          item: { ...late, id: TurnItemId.make("plan:early") },
          ownerStatus: "completed",
          ownerCompletedAt: ENDED,
        },
      ],
      eventIds,
    });
    // An item updated after its run ended keeps that time; an older one takes the run's end.
    assert.equal(
      DateTime.formatIso((kept!.payload as OrchestrationV2TurnItem).updatedAt),
      DateTime.formatIso(at("20:10:00")),
    );
    assert.equal(
      DateTime.formatIso((settled!.payload as OrchestrationV2TurnItem).updatedAt),
      DateTime.formatIso(ENDED),
    );
  });

  it("clears streaming on settled proposed_plan items", () => {
    const planItem = itemOf(todoNode, "plan:proposed", "running", {
      type: "proposed_plan",
      planId: PlanId.make("plan:p1"),
      markdown: "Steps",
      streaming: true,
    });
    const [event] = LeakedNodeSettlement.planLeakedNodeSettlement({
      thread: { id: threadId, updatedAt: SEEDED },
      nodes: [],
      items: [{ item: planItem, ownerStatus: "interrupted", ownerCompletedAt: ENDED }],
      eventIds,
    });
    assert.equal((event!.payload as { streaming?: boolean }).streaming, false);
  });

  function planLeakedNodeSettlementFor(status: "cancelled") {
    return LeakedNodeSettlement.planLeakedNodeSettlement({
      thread: { id: threadId, updatedAt: SEEDED },
      nodes: [
        { node: todoNode, ownerStatus: status, ownerCompletedAt: ENDED, settledItemStatus: null },
      ],
      items: [
        {
          item: itemOf(todoNode, "plan:item", "running", todo),
          ownerStatus: status,
          ownerCompletedAt: ENDED,
        },
      ],
      eventIds,
    });
  }
});
