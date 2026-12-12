import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Only possible person waits need checking. A live subagent or a provider's
 * pending background task means a restart would interrupt work on that thread.
 *
 * Pin migration 074's partial index. SQLite 3.53 can otherwise order the UNION
 * by walking every historical node through the (thread_id, run_id) index.
 * Keep the kind and status predicates identical to the partial index.
 */
export const selectBackgroundBusyThreads = (
  sql: SqlClient.SqlClient,
  candidates: ReadonlySet<string>,
) =>
  sql<{ readonly thread_id: string }>`
    WITH candidates(thread_id) AS (SELECT value FROM json_each(${JSON.stringify([...candidates])}))
    SELECT n.thread_id AS thread_id FROM orchestration_v2_projection_nodes n
      INDEXED BY orchestration_v2_projection_nodes_live_subagent_idx
      JOIN orchestration_v2_projection_runs r ON r.run_id = n.run_id
     WHERE n.kind = 'subagent' AND n.status IN ('pending', 'running', 'waiting')
       AND r.status IN ('preparing', 'starting', 'running', 'waiting')
       AND n.thread_id IN candidates
    UNION
    SELECT thread_id FROM orchestration_v2_projection_provider_threads
     WHERE thread_id IN candidates
       AND json_array_length(payload_json, '$.pendingBackgroundTasks') > 0
  `;

export const readBackgroundBusy = (sql: SqlClient.SqlClient, candidates: ReadonlySet<string>) =>
  candidates.size === 0
    ? Effect.succeed(candidates)
    : selectBackgroundBusyThreads(sql, candidates).pipe(
        Effect.map((found) => new Set(found.map((row) => row.thread_id))),
        // If work cannot be read, no candidate is safe to mark as waiting only on a person.
        Effect.orElseSucceed(() => candidates),
      );
