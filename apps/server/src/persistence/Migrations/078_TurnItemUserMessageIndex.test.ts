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

    // Finding 3 regression: shared/multi-thread tables (provider_session_bindings,
    // provider_sessions fan-out via bindings, provider_threads with NULL/moved thread_id,
    // and context_transfers) must bump every affected thread's revision.
    const revFor = (tid: string) =>
      sql<{ readonly revision: number }>`
        SELECT revision FROM orchestration_v2_thread_projection_revisions WHERE thread_id = ${tid}
      `.pipe(Effect.map((rows) => rows[0]?.revision ?? 0));

    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        active_provider_thread_id, created_at, updated_at, archived_at, deleted_at, payload_json
      ) VALUES (
        'thread-2', 'proj-1', 'T2', 'codex', 'full-access', 'default',
        NULL, ${now}, ${now}, NULL, NULL, '{}'
      )
    `;

    // Bind a shared provider_session with NULL thread_id to both thread-1 and thread-2
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_sessions (
        provider_session_id, thread_id, provider, status, model, updated_at, payload_json
      ) VALUES (
        'ps-shared', NULL, 'codex', 'running', 'gpt-5', ${now}, '{"status":"running"}'
      )
    `;
    const t1BeforeBind = yield* revFor("thread-1");
    const t2BeforeBind = yield* revFor("thread-2");
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_session_bindings (provider_session_id, thread_id)
      VALUES ('ps-shared', 'thread-1'), ('ps-shared', 'thread-2')
    `;
    const t1AfterBind = yield* revFor("thread-1");
    const t2AfterBind = yield* revFor("thread-2");
    assert.isAbove(t1AfterBind, t1BeforeBind);
    assert.isAbove(t2AfterBind, t2BeforeBind);

    // Updating the shared provider_session (thread_id IS NULL) must fan out to both bound threads
    yield* sql`
      UPDATE orchestration_v2_projection_provider_sessions
      SET status = 'waiting', payload_json = '{"status":"waiting"}'
      WHERE provider_session_id = 'ps-shared'
    `;
    const t1AfterSessionUpdate = yield* revFor("thread-1");
    const t2AfterSessionUpdate = yield* revFor("thread-2");
    assert.isAbove(t1AfterSessionUpdate, t1AfterBind);
    assert.isAbove(t2AfterSessionUpdate, t2AfterBind);

    // Deleting a binding must bump the unbound thread
    yield* sql`
      DELETE FROM orchestration_v2_projection_provider_session_bindings
      WHERE provider_session_id = 'ps-shared' AND thread_id = 'thread-2'
    `;
    assert.isAbove(yield* revFor("thread-2"), t2AfterSessionUpdate);

    // provider_threads insert/update/delete (including NULL -> thread-1 -> thread-2 reassignment)
    const t1BeforePt = yield* revFor("thread-1");
    const t2BeforePt = yield* revFor("thread-2");
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_threads (
        provider_thread_id, thread_id, owner_node_id, provider, provider_session_id,
        status, first_run_ordinal, last_run_ordinal, updated_at, payload_json
      ) VALUES (
        'pt-1', 'thread-1', NULL, 'codex', 'ps-shared', 'active', 1, 1, ${now}, '{}'
      )
    `;
    const t1AfterPtInsert = yield* revFor("thread-1");
    assert.isAbove(t1AfterPtInsert, t1BeforePt);
    yield* sql`
      UPDATE orchestration_v2_projection_provider_threads
      SET thread_id = 'thread-2'
      WHERE provider_thread_id = 'pt-1'
    `;
    assert.isAbove(yield* revFor("thread-1"), t1AfterPtInsert);
    assert.isAbove(yield* revFor("thread-2"), t2BeforePt);

    // context_transfers insert/update/delete must bump both source_thread_id and target_thread_id
    const t1BeforeCt = yield* revFor("thread-1");
    const t2BeforeCt = yield* revFor("thread-2");
    yield* sql`
      INSERT INTO orchestration_v2_projection_context_transfers (
        context_transfer_id, source_thread_id, target_thread_id, target_run_id,
        type, status, source_provider, target_provider, updated_at, payload_json
      ) VALUES (
        'ct-1', 'thread-1', 'thread-2', NULL, 'handoff', 'pending', 'codex', 'claude', ${now}, '{}'
      )
    `;
    const t1AfterCtInsert = yield* revFor("thread-1");
    const t2AfterCtInsert = yield* revFor("thread-2");
    assert.isAbove(t1AfterCtInsert, t1BeforeCt);
    assert.isAbove(t2AfterCtInsert, t2BeforeCt);

    yield* sql`
      UPDATE orchestration_v2_projection_context_transfers
      SET status = 'completed'
      WHERE context_transfer_id = 'ct-1'
    `;
    assert.isAbove(yield* revFor("thread-1"), t1AfterCtInsert);
    assert.isAbove(yield* revFor("thread-2"), t2AfterCtInsert);
  }).pipe(Effect.provide(makeLayer())),
);
