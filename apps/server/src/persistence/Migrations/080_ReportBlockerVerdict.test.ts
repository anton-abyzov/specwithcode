import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";

const layer = () => it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

const insertMessage = (input: {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly streaming?: boolean;
  readonly createdAt: string;
  readonly text: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
      VALUES
        (${input.id}, 'thread:a', NULL, NULL, ${input.role}, ${input.streaming ? 1 : 0},
         ${input.createdAt}, ${input.createdAt}, ${JSON.stringify({ text: input.text })})
    `;
  });

const insertThread = (id: string, updatedAt: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const columns = yield* sql<{
      readonly name: string;
      readonly notnull: number;
      readonly dflt_value: string | null;
    }>`
      SELECT name, "notnull", dflt_value FROM pragma_table_info('orchestration_v2_projection_threads')
    `;
    const values: Record<string, string> = { thread_id: id, updated_at: updatedAt };
    const names = columns
      .filter(
        (column) => column.name in values || (column.notnull === 1 && column.dflt_value === null),
      )
      .map((column) => column.name);
    yield* sql.unsafe(
      `INSERT INTO orchestration_v2_projection_threads (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      names.map(
        (name) => values[name] ?? (name === "payload_json" ? "{}" : "2026-12-01T00:00:00.000Z"),
      ),
    );
  });

const verdicts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly message_id: string; readonly blocker_verdict: string | null }>`
    SELECT message_id, blocker_verdict FROM orchestration_v2_projection_messages ORDER BY message_id
  `;
  return Object.fromEntries(rows.map((row) => [row.message_id, row.blocker_verdict]));
});

const asks = "Built.\n\n**Blockers:** Ship today, or wait?";

layer()("080_ReportBlockerVerdict", (it) => {
  it.effect("stores the verdict of finished assistant messages since the carry began", () =>
    Effect.gen(function* () {
      yield* runMigrations({ toMigrationInclusive: 79 });
      yield* insertMessage({
        id: "a-old",
        role: "assistant",
        createdAt: "2026-12-09T23:59:59.999Z",
        text: asks,
      });
      yield* insertMessage({
        id: "b-open",
        role: "assistant",
        createdAt: "2026-12-10T00:00:00.000Z",
        text: asks,
      });
      yield* insertMessage({
        id: "c-none",
        role: "assistant",
        createdAt: "2026-12-10T08:00:00.000Z",
        text: "Shipped.\n\n**Blockers:** none",
      });
      yield* insertMessage({
        id: "d-silent",
        role: "assistant",
        createdAt: "2026-12-10T09:00:00.000Z",
        text: "It is called persi-hero.",
      });
      yield* insertMessage({
        id: "e-streaming",
        role: "assistant",
        streaming: true,
        createdAt: "2026-12-10T10:00:00.000Z",
        text: asks,
      });
      yield* insertMessage({
        id: "f-user",
        role: "user",
        createdAt: "2026-12-10T11:00:00.000Z",
        text: asks,
      });
      // A payload that is not JSON must not stop the migration.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('g-broken', 'thread:a', NULL, NULL, 'assistant', 0,
          '2026-12-10T12:00:00.000Z', '2026-12-10T12:00:00.000Z', '{not json')
      `;
      yield* insertThread("thread:a", "2026-12-10T12:00:00.000Z");
      // A thread nothing touched since the carry began is not read at all.
      yield* insertThread("thread:quiet", "2026-12-01T00:00:00.000Z");
      yield* runMigrations({ toMigrationInclusive: 80 });
      assert.deepEqual(yield* verdicts, {
        "a-old": null,
        "b-open": "open",
        "c-none": "none",
        "d-silent": null,
        "e-streaming": null,
        "f-user": null,
        "g-broken": null,
      });
      const plan = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT message.updated_at FROM orchestration_v2_projection_messages message
        WHERE message.thread_id = 'thread:a'
          AND message.role = 'assistant' AND message.streaming = 0
          AND message.blocker_verdict IS NOT NULL
          AND message.created_at >= '2026-12-10T00:00:00.000Z'
        ORDER BY message.created_at DESC, message.message_id DESC
        LIMIT 1
      `;
      assert.include(plan.map((row) => row.detail).join("\n"), "blocker_verdict_idx");
    }),
  );
});
