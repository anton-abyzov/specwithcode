import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../Sqlite.ts";
import { runMigrations } from "../Migrations.ts";

const makeLayer = () => SqlitePersistence.layerMemory.pipe(Layer.fresh);

it.effect("creates the partial user_message index and uses it for turn_anchors lookups", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    const sql = yield* SqlClient.SqlClient;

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

    // Verify revision counter increments on in-place projection updates (e.g. body recap).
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
        'assistant_message', 'completed', ${now}, '{"text":"v1"}'
      )
    `;
    const revAfterInsert = yield* sql<{ readonly revision: number }>`
      SELECT revision FROM orchestration_v2_thread_projection_revisions WHERE thread_id = 'thread-1'
    `;
    assert.equal(revAfterInsert[0]?.revision, 1);

    yield* sql`
      UPDATE orchestration_v2_projection_turn_items
      SET payload_json = '{"text":"v2-recap"}'
      WHERE turn_item_id = 'item-1'
    `;
    const revAfterUpdate = yield* sql<{ readonly revision: number }>`
      SELECT revision FROM orchestration_v2_thread_projection_revisions WHERE thread_id = 'thread-1'
    `;
    assert.equal(revAfterUpdate[0]?.revision, 2);

    yield* sql`
      DELETE FROM orchestration_v2_projection_turn_items WHERE turn_item_id = 'item-1'
    `;
    const revAfterDelete = yield* sql<{ readonly revision: number }>`
      SELECT revision FROM orchestration_v2_thread_projection_revisions WHERE thread_id = 'thread-1'
    `;
    assert.equal(revAfterDelete[0]?.revision, 3);
  }).pipe(Effect.provide(makeLayer())),
);
