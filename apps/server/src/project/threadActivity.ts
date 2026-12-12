import {
  ThreadId,
  type ThreadActivity,
  type ThreadActivitySource,
  type ThreadSkillUser,
} from "@specweave-studio/contracts";
import { isReviewThread } from "@specweave-studio/shared/adversarialReview";
import { canonicalReviewFamily } from "@specweave-studio/shared/reviewPolicy";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { fallbackMove } from "../orchestration-v2/providerOpenFailure.ts";

/** Bound the synchronous projection read, including workers in very long-lived threads. */
const MAX_RUNS = 10_000;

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
    const fallback =
      fallbackMove(row.threadId, run.messageId ?? "") !== null ||
      (run.ordinal === 1 && row.launchFallback !== null);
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
    const ids = JSON.stringify(threadIds);
    const rows = yield* sql<SourceRow>`
    SELECT t.thread_id AS "threadId", t.title,
      json_extract(t.payload_json, '$.historyOrigin') IS NOT NULL AS imported,
      json_extract(t.payload_json, '$.reviewOf.threadId') AS "reviewOf",
      json_extract(t.payload_json, '$.lineage.relationshipToParent') AS relationship,
      coalesce(json_extract(s.payload_json, '$.purpose'), json_extract(t.payload_json, '$.purpose')) AS purpose,
      coalesce(json_extract(s.payload_json, '$.routing.taskClass'), json_extract(t.payload_json, '$.routing.taskClass')) AS "taskClass",
      coalesce(json_extract(s.payload_json, '$.routing.reviewFamily'), json_extract(t.payload_json, '$.routing.reviewFamily')) AS "reviewFamily",
      json_extract(t.payload_json, '$.routing.reviewAuthorFamily') AS "authorFamily",
      json_extract(t.payload_json, '$.launchFallbackFrom.model') AS "launchFallback",
      s.origin, s.status AS "taskStatus",
      EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items item WHERE item.thread_id = t.thread_id) AS "hasItems",
      CASE WHEN s.started_at IS NOT NULL THEN json_extract(s.payload_json, '$.model') END AS "nativeModel",
      coalesce(json_extract(s.payload_json, '$.providerInstanceId'), s.provider) AS "nativeProvider"
    FROM orchestration_v2_projection_threads t
    LEFT JOIN orchestration_v2_projection_subagents s ON s.child_thread_id = t.thread_id
    WHERE t.thread_id IN (SELECT value FROM json_each(${ids})) AND t.deleted_at IS NULL
  `;
    const metadata = new Map(rows.map((row) => [row.threadId, row]));
    const runs = yield* sql<RunRow>`
    SELECT thread_id AS "threadId", ordinal, status,
      coalesce(provider_instance_id, provider) AS provider,
      json_extract(payload_json, '$.modelSelection.model') AS model,
      json_extract(payload_json, '$.startedAt') AS started,
      coalesce(json_extract(payload_json, '$.startMessageId'), json_extract(payload_json, '$.userMessageId')) AS "messageId"
    FROM orchestration_v2_projection_runs
    WHERE thread_id IN (SELECT value FROM json_each(${ids}))
    ORDER BY thread_id, ordinal LIMIT ${MAX_RUNS + 1}
  `;
    const byThread = new Map<string, RunRow[]>();
    for (const run of runs.slice(0, MAX_RUNS)) {
      const group = byThread.get(run.threadId) ?? [];
      group.push(run);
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
