import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";

const layer = () => it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

layer()("080_ReportBlockerVerdict", (it) => {
  it.effect("creates the verdicts table and the index the list queries read it through", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 79 });
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('a-earlier', 'thread:a', NULL, NULL, 'assistant', 0,
          '2026-12-10T08:00:00.000Z', '2026-12-10T08:00:00.000Z', '{"text":"x"}')
      `;
      yield* runMigrations({ toMigrationInclusive: 80 });
      // A migration that only creates keeps the update's page proof, so it
      // fills nothing in: an earlier report has no row.
      assert.deepEqual(
        yield* sql`SELECT message_id FROM orchestration_v2_projection_blocker_verdicts`,
        [],
      );
      assert.deepEqual(
        (yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_table_info('orchestration_v2_projection_messages')
        `).filter((column) => column.name === "blocker_verdict"),
        [],
      );
      const plan = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT message.updated_at
        FROM orchestration_v2_projection_blocker_verdicts verdict
        JOIN orchestration_v2_projection_messages message
          ON message.message_id = verdict.message_id
        WHERE verdict.thread_id = 'thread:a'
          AND message.role = 'assistant' AND message.streaming = 0
          AND verdict.created_at >= '2026-12-10T00:00:00.000Z'
        ORDER BY verdict.created_at DESC, verdict.message_id DESC
        LIMIT 1
      `;
      const steps = plan.map((row) => row.detail).join("\n");
      assert.include(steps, "blocker_verdicts_thread_idx");
      assert.notInclude(steps, "TEMP B-TREE");
    }),
  );
});
