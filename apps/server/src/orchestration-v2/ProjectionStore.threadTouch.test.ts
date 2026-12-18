import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  type ModelSelection,
  NodeId,
  OrchestrationV2AppThreadJson,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layerTest = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
  SqlitePersistence.layerMemory,
);
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const codec = Schema.fromJsonString(OrchestrationV2AppThreadJson);
const decodeThread = Schema.decodeUnknownSync(codec);
const encodeThread = Schema.encodeSync(codec);

const readRow = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly updated_at: string; readonly payload_json: string }>`
      SELECT updated_at, payload_json FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId}
    `;
    return rows[0]!;
  });

it.layer(layerTest)("thread row touch on non-thread events", (it) => {
  it.effect("writes the bytes a full payload decode and encode wrote", () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const createdAt = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
      const threadId = ThreadId.make("thread:touch");
      const runId = RunId.make("run:touch");
      const nodeId = NodeId.make("node:touch");
      yield* store.apply({
        id: EventId.make("event:touch:thread"),
        type: "thread.created",
        threadId,
        occurredAt: createdAt,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:touch"),
          // Escapes and non-ASCII text must survive the in-SQL edit unchanged.
          title: 'Quote " back\\slash été \u{1f600} tab\t newline\n',
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt,
          updatedAt: createdAt,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      });
      const before = yield* readRow(threadId);
      const occurredAt = DateTime.makeUnsafe("2026-12-01T10:05:07.123Z");
      const run = {
        id: runId,
        threadId,
        ordinal: 1,
        providerInstanceId: modelSelection.instanceId,
        modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make("message:touch"),
        rootNodeId: nodeId,
        activeAttemptId: null,
        status: "running" as const,
        requestedAt: occurredAt,
        startedAt: occurredAt,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      };
      yield* store.apply({
        id: EventId.make("event:touch:run"),
        type: "run.created",
        threadId,
        runId,
        nodeId,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: modelSelection.instanceId,
        occurredAt,
        payload: run,
      });
      const after = yield* readRow(threadId);
      // What the previous code stored: decode, set updatedAt, encode.
      const expected = encodeThread({
        ...decodeThread(before.payload_json),
        updatedAt: occurredAt,
      });
      assert.strictEqual(after.payload_json, expected);
      assert.strictEqual(after.updated_at, "2026-12-01T10:05:07.123Z");
      assert.deepEqual((yield* store.getThreadShell(threadId))?.updatedAt, occurredAt);

      // A second event at the same time changes nothing.
      yield* store.apply({
        id: EventId.make("event:touch:run-again"),
        type: "run.updated",
        threadId,
        runId,
        nodeId,
        driver: ProviderDriverKind.make("codex"),
        occurredAt,
        payload: run,
      });
      assert.deepEqual(yield* readRow(threadId), after);
    }),
  );
});
