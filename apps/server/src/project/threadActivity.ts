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

import {
  API_CREDIT_MESSAGE_PREFIX,
  continuedRun,
  fallbackMove,
} from "../orchestration-v2/providerOpenFailure.ts";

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
  launchModel: string | null;
  launchProvider: string | null;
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
      continuedRun(run.messageId ?? "", `${API_CREDIT_MESSAGE_PREFIX}${row.threadId}:`) !== null ||
      (run.ordinal === 1 &&
        run.attemptOrdinal === 1 &&
        row.launchModel === run.model &&
        row.launchProvider === run.provider);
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

interface StartRow {
  sequence: number;
  attempt: string | null;
  model: string | null;
  messageId: string | null;
}

// A steer can replace the model in the run projection. The attempt retains
// its provider but only the immutable start event still names its model.
const readPriorStarts = (sql: SqlClient.SqlClient, runs: readonly RunRow[]) =>
  Effect.gen(function* () {
    const pending = new Map<string, Set<string>>();
    for (const run of runs) {
      if (!run.started || !run.priorAttempt) continue;
      const attempts = pending.get(run.threadId) ?? new Set<string>();
      attempts.add(run.priorAttempt);
      pending.set(run.threadId, attempts);
    }
    const found = new Map<string, StartRow>();
    // Walk only restarted threads, newest first. Always return the last
    // sequence in a page, even if it held no starts. A busy thread cannot
    // consume a sibling's window. Pruned starts remain unknown.
    for (const [threadId, attempts] of pending) {
      let before = Number.MAX_SAFE_INTEGER;
      while (attempts.size) {
        const page = yield* sql<StartRow>`
          WITH events AS MATERIALIZED (
            SELECT sequence, CASE WHEN event_type = 'run.updated'
              AND json_extract(payload_json, '$.status') = 'running'
              AND json_extract(payload_json, '$.startedAt') = occurred_at
              THEN payload_json END AS start
            FROM orchestration_events
            WHERE aggregate_kind = 'thread' AND application_event_version = 2
              AND stream_id = ${threadId} AND sequence < ${before}
            ORDER BY sequence DESC LIMIT 1024
          )
          SELECT sequence, json_extract(start, '$.activeAttemptId') AS attempt,
            json_extract(start, '$.modelSelection.model') AS model,
            coalesce(json_extract(start, '$.startMessageId'), json_extract(start, '$.userMessageId')) AS "messageId"
          FROM events WHERE start IS NOT NULL OR sequence = (SELECT min(sequence) FROM events)
        `;
        if (!page.length) break;
        for (const row of page) {
          before = Math.min(before, row.sequence);
          if (row.attempt && attempts.delete(row.attempt)) found.set(row.attempt, row);
        }
        if (attempts.size) yield* Effect.yieldNow;
      }
    }
    return found;
  });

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
      CASE WHEN json_extract(created.payload_json, '$.launchFallbackFrom.model') IS NOT NULL
        THEN json_extract(created.payload_json, '$.modelSelection.model') END AS "launchModel",
      json_extract(created.payload_json, '$.modelSelection.instanceId') AS "launchProvider",
      s.origin, s.status AS "taskStatus",
      EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items item WHERE item.thread_id = t.thread_id) AS "hasItems",
      CASE WHEN s.started_at IS NOT NULL THEN json_extract(s.payload_json, '$.model') END AS "nativeModel",
      coalesce(json_extract(s.payload_json, '$.providerInstanceId'), s.provider) AS "nativeProvider"
    FROM orchestration_v2_projection_threads t
    LEFT JOIN orchestration_events created ON created.sequence = (
      SELECT sequence FROM orchestration_events
      WHERE aggregate_kind = 'thread' AND application_event_version = 2
        AND event_type = 'thread.created' AND stream_id = t.thread_id ORDER BY sequence LIMIT 1
    )
    LEFT JOIN orchestration_v2_projection_subagents s ON s.subagent_id = (
      SELECT subagent_id FROM orchestration_v2_projection_subagents
      WHERE child_thread_id = t.thread_id ORDER BY updated_at DESC, subagent_id DESC LIMIT 1
    )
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
          -- previous_turn_active requeues the same node without offering the prompt.
          WHEN a.status = 'cancelled' AND a.provider_turn_id IS NULL AND EXISTS (
            SELECT 1 FROM orchestration_v2_projection_run_attempts retry
            WHERE retry.run_id = a.run_id AND retry.attempt_ordinal = a.attempt_ordinal + 1
              AND retry.root_node_id = a.root_node_id
          ) THEN NULL
          ELSE json_extract(a.payload_json, '$.startedAt') END AS started,
        CASE WHEN a.attempt_id IS NOT json_extract(r.payload_json, '$.activeAttemptId')
          THEN a.attempt_id END AS "priorAttempt",
        coalesce(json_extract(r.payload_json, '$.startMessageId'), json_extract(r.payload_json, '$.userMessageId')) AS "messageId"
      FROM orchestration_v2_projection_runs r
      LEFT JOIN orchestration_v2_projection_run_attempts a ON a.run_id = r.run_id
      WHERE r.thread_id IN (SELECT value FROM json_each(${ids}))
      ORDER BY r.thread_id, r.ordinal, a.attempt_ordinal LIMIT ${MAX_RUNS + 1}
    `;
    const retained = runs.slice(0, MAX_RUNS);
    const prior = yield* readPriorStarts(sql, retained);
    const byThread = new Map<string, RunRow[]>();
    for (const run of retained) {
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
