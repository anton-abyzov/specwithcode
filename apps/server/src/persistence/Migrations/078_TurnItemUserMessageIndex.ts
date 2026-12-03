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
 *    `payload_json` blobs, `ThreadHistoryRetention`, or shared-session fan-out)
 *    can modify a thread's projection without advancing `snapshot_sequence` or
 *    `updated_at`. Tracking a monotonic per-thread revision in this rowid table
 *    keeps bounded snapshot ETags and in-process caches exact while preserving
 *    fast additive page-continuity updates.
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
    )
  `;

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
