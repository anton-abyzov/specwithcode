import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** A queued message already accepted by the thread. Only used in in-memory tests. */
export const seedRoutineMessage = (
  threadId: string,
  projectId: string,
  messageId: string,
  policy: object = {},
  selection = { instanceId: "codex", model: "gpt-5" },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-10-21T00:00:00.000Z";
    yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
      task_id: "routine:nightly",
      title: "Guard",
      prompt: "Check",
      enabled: 1,
      schedule_json: '{"type":"interval","everyMs":300000}',
      project_id: projectId,
      thread_id: threadId,
      workspace_strategy_json: '{"type":"root"}',
      model_selection_json: encode(selection),
      runtime_mode: "full-access",
      interaction_mode: "default",
      created_by: "user",
      creation_source: "web",
      created_at: at,
      updated_at: at,
      last_run_status: "succeeded",
      run_count: 1,
      run_policy_json: encode(policy),
    })}`;
    yield* sql`INSERT INTO orchestration_v2_projection_messages ${sql.insert({
      message_id: messageId,
      thread_id: threadId,
      role: "user",
      streaming: 0,
      created_at: at,
      updated_at: at,
      payload_json: encode({ id: messageId, scheduledTaskId: "routine:nightly" }),
    })}`;
  });
