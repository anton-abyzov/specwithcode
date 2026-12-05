import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import { bumpThreadProjectionRevision } from "../../orchestration-v2/ProjectionStore.ts";
import { runMigrations } from "../Migrations.ts";

const makeLayer = () => NodeSqliteClient.layer({ filename: ":memory:" }).pipe(Layer.fresh);

it.effect("upgrades from 78 preserving rows, creates partial index and rowid revisions table", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 78 });

    const now = "2026-12-03T10:00:00.000Z";
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        active_provider_thread_id, created_at, updated_at, archived_at, deleted_at, payload_json
      ) VALUES (
        'thread-1', 'proj-1', 'T1', 'codex', 'full-access', 'default',
        NULL, ${now}, ${now}, NULL, NULL, '{}'
      )
    `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id,
        parent_item_id, ordinal, type, status, updated_at, payload_json
      ) VALUES (
        'item-1', 'thread-1', NULL, NULL, NULL, NULL, NULL, 1,
        'user_message', 'completed', ${now}, '{"text":"hello"}'
      )
    `;

    const beforeObjects = yield* sql<{ readonly type: string; readonly name: string }>`
      SELECT type, name FROM sqlite_master ORDER BY type, name
    `;
    const beforeSet = new Set(beforeObjects.map((row) => `${row.type}:${row.name}`));

    const executed = yield* runMigrations();
    assert.deepStrictEqual(executed, [[79, "TurnItemUserMessageIndex"]]);

    const afterObjects = yield* sql<{ readonly type: string; readonly name: string }>`
      SELECT type, name FROM sqlite_master ORDER BY type, name
    `;
    const addedObjects = afterObjects
      .map((row) => `${row.type}:${row.name}`)
      .filter((key) => !beforeSet.has(key));
    assert.deepStrictEqual(addedObjects, [
      "index:orchestration_v2_projection_turn_items_user_message_idx",
      "index:sqlite_autoindex_orchestration_v2_thread_projection_revisions_1",
      "table:orchestration_v2_thread_projection_revisions",
    ]);

    // Populated turn items survive migration 79 intact.
    const surviving = yield* sql<{ readonly turn_item_id: string; readonly payload_json: string }>`
      SELECT turn_item_id, payload_json FROM orchestration_v2_projection_turn_items
    `;
    assert.deepStrictEqual(surviving, [
      { turn_item_id: "item-1", payload_json: '{"text":"hello"}' },
    ]);

    const indexes = yield* sql<{ readonly name: string }>`
      SELECT name
      FROM sqlite_master
      WHERE type = 'index'
        AND name = 'orchestration_v2_projection_turn_items_user_message_idx'
    `;
    assert.deepEqual(
      indexes.map((row) => row.name),
      ["orchestration_v2_projection_turn_items_user_message_idx"],
    );

    const plan = yield* sql<{ readonly detail: string }>`
      EXPLAIN QUERY PLAN
      SELECT ordinal, turn_item_id
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = 'thread-1'
        AND type = 'user_message'
      ORDER BY ordinal DESC, turn_item_id DESC
      LIMIT 6
    `;
    const planText = plan.map((row) => row.detail).join("\n");
    assert.include(planText, "orchestration_v2_projection_turn_items_user_message_idx");

    // Revisions table must be a regular rowid table (page-continuity requirement) and support bumping.
    yield* bumpThreadProjectionRevision(sql, "thread-1");
    yield* bumpThreadProjectionRevision(sql, "thread-1");
    const revRows = yield* sql<{ readonly rowid: number; readonly revision: number }>`
      SELECT rowid, revision
      FROM orchestration_v2_thread_projection_revisions
      WHERE thread_id = 'thread-1'
    `;
    assert.equal(revRows.length, 1);
    assert.isAbove(revRows[0]!.rowid, 0);
    assert.equal(revRows[0]!.revision, 2);
  }).pipe(Effect.provide(makeLayer())),
);
