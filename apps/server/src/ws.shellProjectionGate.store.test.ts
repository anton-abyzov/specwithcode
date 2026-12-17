import { assert, it } from "@effect/vitest";
import {
  type ApplicationStoredEvent,
  EventId,
  MessageId,
  type ModelSelection,
  NodeId,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import { makeShellProjectionGate, toGatedShellApplicationEvent } from "./ws.shellProjectionGate.ts";

// The gate's whitelist checked against the real shell query: every update it
// lets skip the read must leave the shell equal apart from the two activity
// times it may hold back.
const layerTest = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
  SqlitePersistence.layerMemory,
);
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const driver = ProviderDriverKind.make("codex");
const threadId = ThreadId.make("thread:gate-store");
const runId = RunId.make("run:gate-store");
const nodeId = NodeId.make("node:gate-store");
const at = (second: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, 1, 10, 0, second));

const itemBase = (id: string, ordinal: number, second: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "running" as const,
  title: null,
  startedAt: at(1),
  completedAt: null,
  updatedAt: at(second),
});

const deltas = (second: number) => {
  const text = "streamed ".repeat(second);
  const item = (payload: Record<string, unknown>) =>
    ({
      id: EventId.make(`event:gate-store:${String(payload.id)}:${second}`),
      type: "turn-item.updated",
      threadId,
      runId,
      nodeId,
      driver,
      occurredAt: at(second),
      payload,
    }) as OrchestrationV2DomainEvent;
  return [
    item({
      ...itemBase("item:assistant", 1, second),
      type: "assistant_message",
      messageId: MessageId.make("message:assistant"),
      text,
      streaming: true,
    }),
    item({ ...itemBase("item:reasoning", 2, second), type: "reasoning", text, streaming: true }),
    item({
      ...itemBase("item:file", 3, second),
      type: "file_change",
      fileName: "src/index.ts",
      diffStr: text,
    }),
    {
      id: EventId.make(`event:gate-store:message:${second}`),
      type: "message.updated",
      threadId,
      runId,
      nodeId,
      driver,
      occurredAt: at(second),
      payload: {
        createdBy: "agent",
        creationSource: "provider",
        id: MessageId.make("message:assistant"),
        threadId,
        runId,
        nodeId,
        role: "assistant",
        text,
        attachments: [],
        streaming: true,
        createdAt: at(1),
        updatedAt: at(second),
      },
    } as OrchestrationV2DomainEvent,
  ];
};

it.layer(layerTest)("shell projection gate against the shell query", (it) => {
  it.effect("skips only updates that leave every other shell field unchanged", () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      yield* store.apply({
        id: EventId.make("event:gate-store:thread"),
        type: "thread.created",
        threadId,
        occurredAt: at(0),
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:gate-store"),
          title: "Gate",
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: at(0),
          updatedAt: at(0),
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      });
      yield* store.apply({
        id: EventId.make("event:gate-store:run"),
        type: "run.created",
        threadId,
        runId,
        nodeId,
        driver,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: at(1),
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make("message:user"),
          rootNodeId: nodeId,
          activeAttemptId: null,
          status: "running",
          requestedAt: at(1),
          startedAt: at(1),
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      });
      const gate = makeShellProjectionGate();
      let sequence = 0;
      const gated = (event: OrchestrationV2DomainEvent) =>
        toGatedShellApplicationEvent({
          sequence: ++sequence,
          commandId: null,
          event,
        } as ApplicationStoredEvent);
      // First sight: the gate reads the shell.
      const first = deltas(2);
      for (const event of first) yield* store.apply(event);
      assert.isTrue(gate.shouldProject(threadId, first.map(gated), 2_000));
      gate.recordProjected(threadId, 2_000);
      const before = yield* store.getThreadShell(threadId);

      for (const second of [3, 4]) {
        const repeat = deltas(second);
        for (const event of repeat) yield* store.apply(event);
        assert.isFalse(gate.shouldProject(threadId, repeat.map(gated), second * 1_000));
        const after = yield* store.getThreadShell(threadId);
        assert.isNotNull(after);
        assert.notDeepEqual(after!.updatedAt, before!.updatedAt);
        assert.deepEqual(
          {
            ...after!,
            updatedAt: before!.updatedAt,
            activeRunActivityAt: before!.activeRunActivityAt,
          },
          before,
        );
      }
    }),
  );
});
