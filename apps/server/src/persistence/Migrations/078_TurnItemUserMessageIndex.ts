import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Partial index for bounded thread snapshot turn-anchor lookups and
 * per-thread projection revision tracking for HTTP ETag / cache invalidation.
 *
 * 1. `ProjectionStore.readCanonicalProjection` walks user-message rows in
 *    descending ordinal order to locate the newest N user turns. Without a
 *    partial index on `type = 'user_message'`, threads with thousands of tool
 *    calls between user prompts must scan every intervening turn item.
 * 2. In-place projection writes (such as `TurnItemBodyRecap` capping old
 *    `payload_json` blobs) can modify a thread's projection without advancing
 *    `snapshot_sequence` or `updated_at`. Tracking a monotonic per-thread
 *    revision via lightweight triggers guarantees bounded snapshot ETags and
 *    in-process caches invalidate on every projection change.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_user_message_idx
    ON orchestration_v2_projection_turn_items(thread_id, ordinal DESC, turn_item_id DESC)
    WHERE type = 'user_message'
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS orchestration_v2_thread_projection_revisions (
      thread_id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID
  `;

  const childTables = [
    "orchestration_v2_projection_turn_items",
    "orchestration_v2_projection_runs",
    "orchestration_v2_projection_run_attempts",
    "orchestration_v2_projection_nodes",
    "orchestration_v2_projection_provider_turns",
    "orchestration_v2_projection_messages",
    "orchestration_v2_projection_plans",
    "orchestration_v2_projection_runtime_requests",
    "orchestration_v2_projection_checkpoint_scopes",
    "orchestration_v2_projection_checkpoints",
    "orchestration_v2_projection_context_handoffs",
    "orchestration_v2_projection_subagents",
  ] as const;

  for (const table of childTables) {
    yield* sql.unsafe(`
      CREATE TRIGGER IF NOT EXISTS ${table}_rev_ai
      AFTER INSERT ON ${table}
      BEGIN
        INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
        VALUES (NEW.thread_id, 1)
        ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
      END
    `);
    yield* sql.unsafe(`
      CREATE TRIGGER IF NOT EXISTS ${table}_rev_au
      AFTER UPDATE ON ${table}
      BEGIN
        INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
        VALUES (NEW.thread_id, 1)
        ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
      END
    `);
    yield* sql.unsafe(`
      CREATE TRIGGER IF NOT EXISTS ${table}_rev_ad
      AFTER DELETE ON ${table}
      BEGIN
        INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
        VALUES (OLD.thread_id, 1)
        ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
      END
    `);
  }

  // Shared provider sessions can be read by any thread listed in
  // orchestration_v2_projection_provider_session_bindings, not only NEW.thread_id.
  // Fan out session mutations across every bound thread and track binding changes.
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_sessions_rev_ai
    AFTER INSERT ON orchestration_v2_projection_provider_sessions
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.thread_id AS thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_provider_session_bindings
        WHERE provider_session_id = NEW.provider_session_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_sessions_rev_au
    AFTER UPDATE ON orchestration_v2_projection_provider_sessions
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.thread_id AS thread_id
        UNION
        SELECT OLD.thread_id AS thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_provider_session_bindings
        WHERE provider_session_id = NEW.provider_session_id
           OR provider_session_id = OLD.provider_session_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_sessions_rev_ad
    AFTER DELETE ON orchestration_v2_projection_provider_sessions
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT OLD.thread_id AS thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_provider_session_bindings
        WHERE provider_session_id = OLD.provider_session_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);

  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_session_bindings_rev_ai
    AFTER INSERT ON orchestration_v2_projection_provider_session_bindings
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      VALUES (NEW.thread_id, 1)
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_session_bindings_rev_au
    AFTER UPDATE ON orchestration_v2_projection_provider_session_bindings
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.thread_id AS thread_id
        UNION
        SELECT OLD.thread_id AS thread_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_session_bindings_rev_ad
    AFTER DELETE ON orchestration_v2_projection_provider_session_bindings
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      VALUES (OLD.thread_id, 1)
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);

  // Provider threads can belong to a thread directly, via an owner node, via a
  // subagent reference, or via a shared provider session binding.
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_threads_rev_ai
    AFTER INSERT ON orchestration_v2_projection_provider_threads
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.thread_id AS thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_nodes
        WHERE NEW.owner_node_id IS NOT NULL AND node_id = NEW.owner_node_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_subagents
        WHERE provider_thread_id = NEW.provider_thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_provider_session_bindings
        WHERE NEW.provider_session_id IS NOT NULL AND provider_session_id = NEW.provider_session_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_threads_rev_au
    AFTER UPDATE ON orchestration_v2_projection_provider_threads
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.thread_id AS thread_id
        UNION
        SELECT OLD.thread_id AS thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_nodes
        WHERE (NEW.owner_node_id IS NOT NULL AND node_id = NEW.owner_node_id)
           OR (OLD.owner_node_id IS NOT NULL AND node_id = OLD.owner_node_id)
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_subagents
        WHERE provider_thread_id = NEW.provider_thread_id
           OR provider_thread_id = OLD.provider_thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_provider_session_bindings
        WHERE (NEW.provider_session_id IS NOT NULL AND provider_session_id = NEW.provider_session_id)
           OR (OLD.provider_session_id IS NOT NULL AND provider_session_id = OLD.provider_session_id)
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_provider_threads_rev_ad
    AFTER DELETE ON orchestration_v2_projection_provider_threads
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT OLD.thread_id AS thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_nodes
        WHERE OLD.owner_node_id IS NOT NULL AND node_id = OLD.owner_node_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_subagents
        WHERE provider_thread_id = OLD.provider_thread_id
        UNION
        SELECT thread_id
        FROM orchestration_v2_projection_provider_session_bindings
        WHERE OLD.provider_session_id IS NOT NULL AND provider_session_id = OLD.provider_session_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);

  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_context_transfers_rev_ai
    AFTER INSERT ON orchestration_v2_projection_context_transfers
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.source_thread_id AS thread_id
        UNION
        SELECT NEW.target_thread_id AS thread_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_context_transfers_rev_au
    AFTER UPDATE ON orchestration_v2_projection_context_transfers
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT NEW.source_thread_id AS thread_id
        UNION
        SELECT NEW.target_thread_id AS thread_id
        UNION
        SELECT OLD.source_thread_id AS thread_id
        UNION
        SELECT OLD.target_thread_id AS thread_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_context_transfers_rev_ad
    AFTER DELETE ON orchestration_v2_projection_context_transfers
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      SELECT thread_id, 1
      FROM (
        SELECT OLD.source_thread_id AS thread_id
        UNION
        SELECT OLD.target_thread_id AS thread_id
      )
      WHERE thread_id IS NOT NULL
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);

  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS orchestration_v2_projection_threads_rev_au
    AFTER UPDATE ON orchestration_v2_projection_threads
    WHEN OLD.payload_json IS NOT NEW.payload_json
      OR OLD.updated_at IS NOT NEW.updated_at
      OR OLD.archived_at IS NOT NEW.archived_at
      OR OLD.deleted_at IS NOT NEW.deleted_at
    BEGIN
      INSERT INTO orchestration_v2_thread_projection_revisions (thread_id, revision)
      VALUES (NEW.thread_id, 1)
      ON CONFLICT(thread_id) DO UPDATE SET revision = revision + 1;
    END
  `);
});
