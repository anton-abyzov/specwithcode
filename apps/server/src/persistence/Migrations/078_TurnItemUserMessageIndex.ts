import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Partial index for bounded thread snapshot turn-anchor lookups.
 *
 * `ProjectionStore.readCanonicalProjection` walks user-message rows in
 * descending ordinal order to locate the newest N user turns. Without a
 * partial index on `type = 'user_message'`, threads with thousands of tool
 * calls between user prompts must scan every intervening turn item.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_user_message_idx
    ON orchestration_v2_projection_turn_items(thread_id, ordinal DESC, turn_item_id DESC)
    WHERE type = 'user_message'
  `;
});
