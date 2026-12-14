import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Partial indexes on `orchestration_v2_projection_threads` so active and
 * archived shell queries walk the exact subset in wire order
 * `(updated_at ASC, thread_id ASC)` without scanning every thread row or
 * building a temporary B-tree.
 *
 * `live_updated_idx` is created BEFORE the narrower active/archived partial
 * indexes so SQLite's planner prefers the narrower partial index even before
 * `ANALYZE` populates `sqlite_stat1`. Uses the persisted `archived_at` column
 * rather than `json_extract(payload_json, ...)` so building the index never
 * fails on malformed JSON payloads. Keep the WHERE predicates identical to
 * `shellThreadLocationFilter` in ProjectionStore.ts.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_live_updated_idx
    ON orchestration_v2_projection_threads(updated_at ASC, thread_id ASC)
    WHERE deleted_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_active_updated_idx
    ON orchestration_v2_projection_threads(updated_at ASC, thread_id ASC)
    WHERE deleted_at IS NULL AND archived_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_archived_updated_idx
    ON orchestration_v2_projection_threads(updated_at ASC, thread_id ASC)
    WHERE deleted_at IS NULL AND archived_at IS NOT NULL
  `;
});
