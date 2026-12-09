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
  const recent = yield* sql<{ readonly message_id: string; readonly text: string | null }>`
    SELECT message_id, json_extract(payload_json, '$.text') AS text
    FROM orchestration_v2_projection_messages
    WHERE role = 'assistant' AND streaming = 0
      AND created_at >= ${REPORT_BLOCKER_CARRY_SINCE}
  `;
  for (const row of recent) {
    const verdict = storedBlockerVerdict({
      role: "assistant",
      streaming: false,
      text: row.text ?? "",
    });
    if (verdict === null) continue;
    yield* sql`
      UPDATE orchestration_v2_projection_messages
      SET blocker_verdict = ${verdict}
      WHERE message_id = ${row.message_id}
    `;
  }
});
