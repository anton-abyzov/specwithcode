import {
  ThreadId,
  type ThreadActivity,
  type ThreadActivitySource,
  type ThreadSkillUser,
} from "@specweave-studio/contracts";
import { isReviewThread } from "@specweave-studio/shared/adversarialReview";
import { canonicalReviewFamily } from "@specweave-studio/shared/reviewPolicy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { fallbackMove } from "../orchestration-v2/providerOpenFailure.ts";

/** Bound the synchronous projection read, including workers in very long-lived threads. */
const MAX_RUNS = 10_000;
const encodeIdList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export interface TreeRow {
  readonly rootId: string;
  readonly threadId: string;
  readonly parentId: string | null;
  readonly usedBy: ThreadSkillUser;
  readonly depth: number;
}

interface SourceRow {
  threadId: string;
  title: string;
  imported: number;
  hasItems: number;
  taskStatus: string | null;
  reviewOf: string | null;
  relationship: string | null;
  purpose: string | null;
  taskClass: string | null;
  reviewFamily: string | null;
  authorFamily: string | null;
  launchFallback: string | null;
  origin: string | null;
  nativeModel: string | null;
  nativeProvider: string | null;
}

interface RunRow {
  priorAttempt: string | null;
  attemptOrdinal: number;
  threadId: string;
  ordinal: number;
  provider: string;
  model: string | null;
  messageId: string | null;
  started: string | null;
  status: string;
}

function sourceRole(row: SourceRow, parent: ThreadActivitySource["role"] | undefined) {
  if (row.purpose === "advisor" || parent === "advisor") return "advisor";
  if (
    parent === "review" ||
    isReviewThread({
      title: row.title,
      reviewOf: row.reviewOf ?? undefined,
      routing: {
        reviewFamily: row.reviewFamily ?? undefined,
        reviewAuthorFamily: row.authorFamily ?? undefined,
        taskClass: row.taskClass,
      },
      lineage: {
        relationshipToParent: row.relationship ?? (row.origin === "app_owned" ? "subagent" : null),
      },
    })
  )
    return "review";
  return "implementation";
}

function summarize(
  row: SourceRow,
  runs: readonly RunRow[],
  role: ThreadActivitySource["role"],
): ThreadActivitySource {
  const models = new Map<
    string,
    {
      provider: string;
      model: string;
      family: string | null;
      runs: number;
      fallbackRuns: number;
      nativeTasks: number;
    }
  >();
  let missing =
    Boolean(row.imported) ||
    (runs.length === 0 &&
      row.origin !== "provider_native" &&
      (Boolean(row.hasItems) || row.taskStatus === "completed"));
  function record(provider: string, model: string, kind: "run" | "fallback" | "native") {
    const key = JSON.stringify([provider, model]);
    const entry = models.get(key) ?? {
      provider,
      model,
      family: canonicalReviewFamily(model),
      runs: 0,
      fallbackRuns: 0,
      nativeTasks: 0,
    };
    if (kind === "native") entry.nativeTasks++;
    else entry.runs++;
    if (kind === "fallback") entry.fallbackRuns++;
    models.set(key, entry);
  }
  const counted = new Set<string>();
  for (const run of runs) {
    if (!run.started) {
      if (["running", "waiting", "completed", "interrupted", "rolled_back"].includes(run.status))
        missing = true;
      continue;
    }
    if (!run.model?.trim() || !run.provider?.trim()) {
      missing = true;
      continue;
    }
    // Count each model once per run, including when a retry reuses it.
    const key = JSON.stringify([run.ordinal, run.provider, run.model]);
    if (counted.has(key)) continue;
    counted.add(key);
    const fallback =
      fallbackMove(row.threadId, run.messageId ?? "") !== null ||
      (run.ordinal === 1 && run.attemptOrdinal === 1 && row.launchFallback !== null);
    record(run.provider, run.model.trim(), fallback ? "fallback" : "run");
  }
  // Native children may be represented only by the provider task. An app-owned
  // delegation's requested model is never evidence that its child ran.
  if (row.origin === "provider_native" && runs.length === 0) {
    if (row.nativeModel?.trim() && row.nativeProvider)
      record(row.nativeProvider, row.nativeModel.trim(), "native");
    else missing = true;
  }
  return {
    threadId: ThreadId.make(row.threadId),
    role,
    history: !missing ? "complete" : models.size ? "partial" : "unrecorded",
    models: [...models.values()],
  };
}

/** Only stored starts count. Never substitute today's thread selection or a routing lock. */
export const readThreadActivity = (
  sql: SqlClient.SqlClient,
  threadIds: readonly string[],
  sourcesOf: ReadonlyMap<string, ReadonlyMap<string, TreeRow>>,
  maxDepth: number,
) =>
  Effect.gen(function* () {
    const ids = encodeIdList(threadIds);
    const rows = yield* sql<SourceRow>`
    SELECT t.thread_id AS "threadId", t.title,
      json_extract(t.payload_json, '$.historyOrigin') IS NOT NULL AS imported,
      json_extract(t.payload_json, '$.reviewOf.threadId') AS "reviewOf",
      json_extract(t.payload_json, '$.lineage.relationshipToParent') AS relationship,
      coalesce(json_extract(s.payload_json, '$.purpose'), json_extract(t.payload_json, '$.purpose')) AS purpose,
      coalesce(json_extract(s.payload_json, '$.routing.taskClass'), json_extract(t.payload_json, '$.routing.taskClass')) AS "taskClass",
      coalesce(json_extract(s.payload_json, '$.routing.reviewFamily'), json_extract(t.payload_json, '$.routing.reviewFamily')) AS "reviewFamily",
      json_extract(t.payload_json, '$.routing.reviewAuthorFamily') AS "authorFamily",
      coalesce(json_extract(t.payload_json, '$.launchFallbackFrom.model'), (
        SELECT json_extract(created.payload_json, '$.launchFallbackFrom.model')
        FROM orchestration_events created
        WHERE created.aggregate_kind = 'thread' AND created.application_event_version = 2
          AND created.event_type = 'thread.created' AND created.stream_id = t.thread_id LIMIT 1
      )) AS "launchFallback",
      s.origin, s.status AS "taskStatus",
      EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items item WHERE item.thread_id = t.thread_id) AS "hasItems",
      CASE WHEN s.started_at IS NOT NULL THEN json_extract(s.payload_json, '$.model') END AS "nativeModel",
      coalesce(json_extract(s.payload_json, '$.providerInstanceId'), s.provider) AS "nativeProvider"
    FROM orchestration_v2_projection_threads t
    LEFT JOIN orchestration_v2_projection_subagents s ON s.child_thread_id = t.thread_id
    WHERE t.thread_id IN (SELECT value FROM json_each(${ids})) AND t.deleted_at IS NULL
  `;
    const metadata = new Map(rows.map((row) => [row.threadId, row]));
    // Steering can replace the selection on a run before the replacement
    // starts. When attempts exist, each attempt owns its own start time.
    const runs = yield* sql<RunRow>`
      SELECT r.thread_id AS "threadId", r.ordinal, coalesce(a.status, r.status) AS status,
        coalesce(a.attempt_ordinal, 1) AS "attemptOrdinal",
        coalesce(a.provider_instance_id, a.provider, r.provider_instance_id, r.provider) AS provider,
        json_extract(r.payload_json, '$.modelSelection.model') AS model,
        CASE WHEN a.attempt_id IS NULL THEN json_extract(r.payload_json, '$.startedAt')
          ELSE json_extract(a.payload_json, '$.startedAt') END AS started,
        CASE WHEN a.attempt_id IS NOT json_extract(r.payload_json, '$.activeAttemptId')
          THEN a.attempt_id END AS "priorAttempt",
        coalesce(json_extract(r.payload_json, '$.startMessageId'), json_extract(r.payload_json, '$.userMessageId')) AS "messageId"
      FROM orchestration_v2_projection_runs r
      LEFT JOIN orchestration_v2_projection_run_attempts a ON a.run_id = r.run_id
      WHERE r.thread_id IN (SELECT value FROM json_each(${ids}))
      ORDER BY r.thread_id, r.ordinal, a.attempt_ordinal LIMIT ${MAX_RUNS + 1}
    `;
    const priorThreads = new Set(
      runs.filter((run) => run.started && run.priorAttempt).map((run) => run.threadId),
    );
    // The attempt stores its provider but not its model. Only restarted runs
    // need the immutable start event. Bound the index walk before reading
    // payloads. A pruned or older start is unknown, never today's selection.
    const starts =
      priorThreads.size === 0
        ? []
        : yield* sql<{
            attempt: string;
            model: string | null;
            messageId: string | null;
          }>`
      WITH recent AS MATERIALIZED (
        SELECT sequence FROM orchestration_events
        WHERE aggregate_kind = 'thread' AND stream_id IN (SELECT value FROM json_each(${encodeIdList([...priorThreads])}))
        ORDER BY stream_id DESC, sequence DESC LIMIT 4096
      )
      SELECT json_extract(e.payload_json, '$.activeAttemptId') AS attempt,
        json_extract(e.payload_json, '$.modelSelection.model') AS model,
        coalesce(json_extract(e.payload_json, '$.startMessageId'), json_extract(e.payload_json, '$.userMessageId')) AS "messageId"
      FROM recent JOIN orchestration_events e ON e.sequence = recent.sequence
      WHERE e.event_type = 'run.updated' AND e.application_event_version = 2
        AND json_extract(e.payload_json, '$.status') = 'running'
        AND json_extract(e.payload_json, '$.startedAt') = e.occurred_at
    `;
    const prior = new Map(starts.map((start) => [start.attempt, start]));
    const byThread = new Map<string, RunRow[]>();
    for (const run of runs.slice(0, MAX_RUNS)) {
      const group = byThread.get(run.threadId) ?? [];
      if (run.priorAttempt) {
        const start = prior.get(run.priorAttempt);
        group.push({ ...run, model: start?.model ?? null, messageId: start?.messageId ?? null });
      } else group.push(run);
      byThread.set(run.threadId, group);
    }
    const result = new Map<string, ThreadActivity>();
    for (const [rootId, tree] of sourcesOf) {
      const sources = new Map<string, ThreadActivitySource>();
      let complete = runs.length <= MAX_RUNS;
      for (const edge of [...tree.values()].toSorted((a, b) => a.depth - b.depth)) {
        const row = metadata.get(edge.threadId);
        if (!row || edge.depth >= maxDepth) complete = false;
        if (!row) continue;
        const parent = edge.parentId === null ? undefined : sources.get(edge.parentId)?.role;
        sources.set(
          row.threadId,
          summarize(row, byThread.get(row.threadId) ?? [], sourceRole(row, parent)),
        );
      }
      result.set(rootId, { complete, sources: [...sources.values()] });
    }
    return result;
  });
