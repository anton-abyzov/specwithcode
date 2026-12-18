import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layerTest = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
  SqlitePersistence.layerMemory,
);
const threadId = ThreadId.make("thread:guarded");
const runId = RunId.make("run:guarded");
const nodeId = NodeId.make("node:guarded");
const driver = ProviderDriverKind.make("codex");
const at = (second: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, 1, 10, 0, second));

const itemEvent = (input: {
  readonly n: number;
  readonly text: string;
  readonly status: "running" | "completed";
  readonly runId: RunId | null;
}) => ({
  id: EventId.make(`event:guarded:item:${input.n}`),
  type: "turn-item.updated" as const,
  threadId,
  ...(input.runId === null ? {} : { runId: input.runId }),
  nodeId,
  driver,
  occurredAt: at(input.n),
  payload: {
    id: TurnItemId.make("item:guarded"),
    threadId,
    runId: input.runId,
    nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 3,
    status: input.status,
    title: null,
    startedAt: at(0),
    completedAt: input.status === "completed" ? at(input.n) : null,
    updatedAt: at(input.n),
    type: "assistant_message" as const,
    messageId: MessageId.make("message:guarded"),
    text: input.text,
    streaming: input.status === "running",
  },
});

const messageEvent = (input: {
  readonly n: number;
  readonly text: string;
  readonly streaming: boolean;
}) => ({
  id: EventId.make(`event:guarded:message:${input.n}`),
  type: "message.updated" as const,
  threadId,
  runId,
  nodeId,
  driver,
  occurredAt: at(input.n),
  payload: {
    createdBy: "agent" as const,
    creationSource: "provider" as const,
    id: MessageId.make("message:guarded"),
    threadId,
    runId,
    nodeId,
    role: "assistant" as const,
    text: input.text,
    attachments: [],
    streaming: input.streaming,
    createdAt: at(0),
    updatedAt: at(input.n),
  },
});

const rowsOf = (table: "turn_items" | "messages") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.unsafe<Record<string, unknown>>(
      `SELECT * FROM orchestration_v2_projection_${table}`,
    );
  });

const clear = (table: "turn_items" | "messages") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.unsafe(`DELETE FROM orchestration_v2_projection_${table}`);
  });

it.layer(layerTest)("guarded streaming upserts", (it) => {
  it.effect("leave the row a single full upsert of the last update leaves", () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const items = [
        itemEvent({ n: 1, text: "a", status: "running", runId }),
        // Same key columns: the guarded path.
        itemEvent({ n: 2, text: "ab", status: "running", runId }),
        // A changed status and run: the full upsert.
        itemEvent({ n: 3, text: "abc", status: "completed", runId: null }),
        itemEvent({ n: 4, text: "abcd", status: "completed", runId: null }),
      ];
      const messages = [
        messageEvent({ n: 1, text: "a", streaming: true }),
        messageEvent({ n: 2, text: "ab", streaming: true }),
        messageEvent({ n: 3, text: "abc", streaming: false }),
      ];
      for (let index = 0; index < items.length; index += 1) {
        yield* store.apply(items[index]!);
        const stepped = yield* rowsOf("turn_items");
        yield* clear("turn_items");
        yield* store.apply(items[index]!);
        assert.deepEqual(yield* rowsOf("turn_items"), stepped, `item update ${index + 1}`);
      }
      for (let index = 0; index < messages.length; index += 1) {
        yield* store.apply(messages[index]!);
        const stepped = yield* rowsOf("messages");
        yield* clear("messages");
        yield* store.apply(messages[index]!);
        assert.deepEqual(yield* rowsOf("messages"), stepped, `message update ${index + 1}`);
      }
    }),
  );
});
