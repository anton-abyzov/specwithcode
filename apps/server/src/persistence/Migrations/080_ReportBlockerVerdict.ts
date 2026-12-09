import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  REPORT_BLOCKER_CARRY_SINCE,
  storedBlockerVerdict,
} from "../../orchestration-v2/reportedBlockerState.ts";

/**
 * Whether a finished assistant message has a Blockers part, and what it says
 * (1737): `open`, `none`, or NULL for a message without one.
 *
 * A thread's open decision is its newest report with a verdict, not its
 * newest report, so the answer to a side question no longer hides a decision
 * nobody answered. Reading that needs the Markdown parser, which a list query
 * cannot run, so the verdict is stored when the message is.
 *
 * Only messages since the carry began are filled in here. An older report
 * keeps the rule it was written under and is read from the newest message.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('orchestration_v2_projection_messages')
  `;
  if (!columns.some((column) => column.name === "blocker_verdict")) {
    yield* sql`ALTER TABLE orchestration_v2_projection_messages ADD COLUMN blocker_verdict TEXT`;
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_messages_blocker_verdict_idx
    ON orchestration_v2_projection_messages (thread_id, created_at DESC, message_id DESC)
    WHERE blocker_verdict IS NOT NULL
  `;
  // Only threads touched since the carry began can hold such a message, and
  // each is read through the (thread_id, created_at) index, so a large
  // database is not scanned and its texts are never all in memory at once.
  // A row whose payload is not JSON is left without a verdict rather than
  // stopping the migration, and with it the server's start.
  const threads = yield* sql<{ readonly thread_id: string }>`
    SELECT thread_id FROM orchestration_v2_projection_threads
    WHERE updated_at >= ${REPORT_BLOCKER_CARRY_SINCE}
  `;
  for (const thread of threads) {
    const recent = yield* sql<{ readonly message_id: string; readonly text: string | null }>`
      SELECT message_id,
        CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.text') END AS text
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${thread.thread_id}
        AND created_at >= ${REPORT_BLOCKER_CARRY_SINCE}
        AND role = 'assistant' AND streaming = 0
    `;
    for (const row of recent) {
      if (typeof row.text !== "string") continue;
      const verdict = storedBlockerVerdict({ role: "assistant", streaming: false, text: row.text });
      if (verdict === null) continue;
      yield* sql`
        UPDATE orchestration_v2_projection_messages
        SET blocker_verdict = ${verdict}
        WHERE message_id = ${row.message_id}
      `;
    }
  }
});
