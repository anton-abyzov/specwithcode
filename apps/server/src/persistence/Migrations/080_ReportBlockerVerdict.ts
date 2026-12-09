import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether a finished assistant message has a Blockers part, and what it says
 * (1737): `open`, `none`, or NULL for a message without one.
 *
 * A thread's open decision is its newest report with a verdict, not its
 * newest report, so the answer to a side question no longer hides a decision
 * nobody answered. Reading that needs the Markdown parser, which a list query
 * cannot run, so the verdict is stored when the message is.
 *
 * The verdicts live in their own table, not in a column of the messages
 * table: a release that only creates tables and indexes keeps the update's
 * page proof, where an altered table makes every machine read its whole
 * database (scripts/studio-fleet/additive_migrations.py).
 *
 * Nothing is filled in here, for the same reason: such a migration may only
 * create. A report written before this ran has no row and is read from the
 * newest message under the rule it was written under (reportedBlockerState).
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS orchestration_v2_projection_blocker_verdicts (
      message_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      verdict TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_blocker_verdicts_thread_idx
    ON orchestration_v2_projection_blocker_verdicts (thread_id, created_at DESC, message_id DESC)
  `;
});
