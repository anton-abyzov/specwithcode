#!/usr/bin/env node
// Real-data SQL bench for increment 1902 (thread switch latency).
//
// Opens a SQLite snapshot READ-ONLY with node:sqlite, using the server reader's
// PRAGMAs (packages/shared/src/nodeSqliteClient.ts READ_CONNECTION_PRAGMAS), and
// times the statements behind thread open, the shell, resume, unbounded reads,
// search and maintenance on the 5 largest and 5 median threads (by turn items).
//
// The SQL of the ProjectionStore, OrchestrationEventStore and ThreadSearch reads
// was captured from the real server code (compiled statement text and bound
// parameters) and is frozen below. Maintenance statements are transcribed from
// their source files (named next to each).
//
// Never run it on a live database: take a copy with `specweave-studio db snapshot`.
// Output holds no payload text; thread ids are hashed.
//
// Usage:
//   node sql-snapshot-bench.mjs --db <snapshot> --out <dir> [--reps 7]
//     [--suite baseline|candidates|pragmas|maintenance|all] [--only id,id]
//     [--groups largest,median]  limit --cold to these thread groups
//     [--variants server,mmap2g,...]  PRAGMA variants for --cold
//     [--cold]  run each statement once in a fresh process on a fresh APFS clone
//               (cp -c) of the snapshot, whose pages are not in the OS cache.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--"))
      acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]);
    return acc;
  }, []),
);
const DB = args.db;
const OUT = args.out ?? "/tmp/persi-bench/sql";
const REPS = Number(args.reps ?? 7);
const SUITE = args.suite ?? "baseline";
const ONLY = args.only ? new Set(args.only.split(",")) : null;
if (!DB) {
  console.error("--db <snapshot> is required");
  process.exit(2);
}
NodeFS.mkdirSync(OUT, { recursive: true });

export const READER_PRAGMAS = {
  query_only: "ON",
  busy_timeout: 5000,
  temp_store: "MEMORY",
  cache_size: -65536,
  mmap_size: 268435456,
};
const PRAGMA_VARIANTS = {
  server: {},
  mmap2g: { mmap_size: 2147483648 },
  cache256m: { cache_size: -262144 },
  cache1g: { cache_size: -1048576 },
  mmap2g_cache256m: { mmap_size: 2147483648, cache_size: -262144 },
};
const open = (path, variant = "server") => {
  const db = new NodeSqlite.DatabaseSync(path, { readOnly: true });
  const pragmas = { ...READER_PRAGMAS, ...PRAGMA_VARIANTS[variant] };
  for (const [k, v] of Object.entries(pragmas)) db.exec(`PRAGMA ${k} = ${v};`);
  return db;
};
const hashId = (id) =>
  "t_" + NodeCrypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 10);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const hashRows = (rows) => {
  const h = NodeCrypto.createHash("sha256");
  for (const row of rows) h.update(JSON.stringify(Object.values(row)) + "\n");
  return h.digest("hex").slice(0, 16);
};
const bytesOf = (rows) =>
  rows.reduce(
    (a, r) => a + Object.values(r).reduce((b, v) => b + (typeof v === "string" ? v.length : 8), 0),
    0,
  );

// ---------------------------------------------------------------------------
// Captured statements (compiled SQL text exactly as the server prepares it).
const CAPTURED = {
  thread_row: {
    sql: "\n          SELECT payload_json\n          FROM orchestration_v2_projection_threads\n          WHERE thread_id = ?\n          LIMIT 1\n        ",
    params: ["<threadId>"],
  },
  window_cte: {
    sql: "\n                WITH eligible AS NOT MATERIALIZED (\n                  SELECT item.payload_json, item.ordinal, item.turn_item_id,\n                    item.run_id, item.node_id, item.type\n                  FROM orchestration_v2_projection_turn_items AS item\n                  LEFT JOIN orchestration_v2_projection_runs AS run\n                    ON run.run_id = item.run_id\n                  WHERE item.thread_id = ?\n                    AND item.ordinal <= COALESCE(\n                      (\n                        SELECT ordinal\n                        FROM orchestration_v2_projection_turn_items\n                        WHERE thread_id = ?\n                          AND turn_item_id = ?\n                        LIMIT 1\n                      ),\n                      9223372036854775807\n                    )\n                    AND (\n                      ? IS NOT NULL\n                      OR (\n                        (run.status IS NULL OR run.status <> 'rolled_back')\n                        AND NOT (\n                          item.type = 'user_message'\n                          AND json_extract(item.payload_json, '$.inputIntent') = 'queued_turn'\n                          AND run.status IS 'cancelled'\n                        )\n                      )\n                    )\n                    AND (\n                      ? IS NULL\n                      OR (\n                        item.run_id IS NULL\n                        AND EXISTS (\n                          SELECT 1\n                          FROM orchestration_v2_projection_threads AS source_thread\n                          WHERE source_thread.thread_id = item.thread_id\n                            AND (\n                              json_extract(source_thread.payload_json, '$.historyOrigin') = 'v1_import'\n                              OR json_extract(source_thread.payload_json, '$.continuationOrigin') = 'personal_continuation'\n                            )\n                        )\n                      )\n                      OR run.ordinal <= (\n                        SELECT required_run.ordinal\n                        FROM orchestration_v2_projection_runs AS required_run\n                        WHERE required_run.thread_id = item.thread_id\n                          AND required_run.run_id = ?\n                        LIMIT 1\n                      )\n                    )\n                    AND NOT (\n                      item.type = 'run_interrupt_result'\n                      AND EXISTS (\n                        SELECT 1\n                        FROM orchestration_v2_projection_run_attempts AS attempt\n                        WHERE attempt.run_id = item.run_id\n                          AND attempt.root_node_id = item.node_id\n                          AND attempt.status = 'superseded'\n                      )\n                      AND NOT EXISTS (\n                        SELECT 1\n                        FROM orchestration_v2_projection_turn_items AS request\n                        WHERE request.thread_id = item.thread_id\n                          AND request.run_id = item.run_id\n                          AND request.type = 'run_interrupt_request'\n                      )\n                    )\n                ), turn_anchors AS (\n                  SELECT ordinal, payload_json\n                  FROM eligible\n                  WHERE type = 'user_message'\n                    AND json_extract(payload_json, '$.inputIntent') IN ('turn_start', 'queued_turn')\n                    AND ? IS NOT NULL\n                  ORDER BY ordinal DESC\n                  LIMIT ?\n                ), user_anchors AS (\n                  SELECT ordinal\n                  FROM turn_anchors\n                  WHERE json_extract(payload_json, '$.createdBy') = 'user'\n                  ORDER BY ordinal DESC\n                  LIMIT ?\n                ), boundary AS (\n                  SELECT CASE\n                    WHEN COUNT(*) >= ? THEN MIN(ordinal)\n                    WHEN (SELECT COUNT(*) FROM turn_anchors) >= ?\n                      THEN (SELECT MIN(ordinal) FROM turn_anchors)\n                    ELSE 0\n                  END AS ordinal\n                  FROM user_anchors\n                ), latest_user_turn AS (\n                  -- Mirrors selectOlderTimelinePage: whole turns while the\n                  -- newest user turn fits the turn row budget; otherwise the\n                  -- window pages from inside that turn with the row limit.\n                  SELECT COUNT(*) AS row_count\n                  FROM (\n                    SELECT 1\n                    FROM eligible\n                    WHERE ordinal >= (SELECT MAX(ordinal) FROM user_anchors)\n                    LIMIT ?\n                  )\n                ), selected AS (\n                  SELECT payload_json, ordinal, turn_item_id, run_id, type\n                  FROM eligible\n                  WHERE ordinal >= (SELECT ordinal FROM boundary)\n                  ORDER BY ordinal DESC, turn_item_id DESC\n                  LIMIT CASE\n                    WHEN ? = 0 THEN 0\n                    -- Older clients keep whole user turns.\n                    WHEN ? = 1\n                      AND (SELECT COUNT(*) FROM user_anchors) > 0 THEN -1\n                    WHEN (SELECT row_count FROM latest_user_turn)\n                      BETWEEN 1 AND ?\n                      THEN ?\n                    ELSE ?\n                  END\n                ), oldest_selected AS (\n                  SELECT ordinal, turn_item_id\n                  FROM selected\n                  ORDER BY ordinal ASC, turn_item_id ASC\n                  LIMIT 1\n                ), retained AS (\n                  SELECT payload_json, ordinal, turn_item_id, 0 AS dependency_only\n                  FROM selected\n                  UNION\n                  -- A visible result needs its run's requests, which can sit\n                  -- far outside the window. They are turn items only, never\n                  -- window rows, so paging still starts at the window's edge.\n                  SELECT request.payload_json, request.ordinal, request.turn_item_id, 1\n                  FROM orchestration_v2_projection_turn_items AS request\n                  WHERE request.run_id IN (\n                      SELECT run_id FROM selected\n                      WHERE type = 'run_interrupt_result' AND run_id IS NOT NULL\n                    )\n                    AND request.type = 'run_interrupt_request'\n                    AND request.turn_item_id NOT IN (SELECT turn_item_id FROM selected)\n                  UNION\n                  -- Pending controls are live dependencies, even when an update\n                  -- restored their card at an old run ordinal outside this page.\n                  SELECT card.payload_json, card.ordinal, card.turn_item_id, 1\n                  FROM orchestration_v2_projection_runtime_requests AS pending\n                  INNER JOIN orchestration_v2_projection_turn_items AS card\n                    ON card.thread_id = pending.thread_id\n                    AND json_extract(card.payload_json, '$.requestId') = pending.runtime_request_id\n                  WHERE pending.thread_id = ? AND pending.status = 'pending'\n                    AND card.type IN ('user_input_request', 'approval_request')\n                    AND card.turn_item_id NOT IN (SELECT turn_item_id FROM selected)\n                  UNION\n                  SELECT latest.payload_json, latest.ordinal, latest.turn_item_id, 0\n                  FROM (\n                    SELECT payload_json, ordinal, turn_item_id\n                    FROM orchestration_v2_projection_turn_items\n                    WHERE thread_id = ?\n                      AND ? IS NULL\n                      AND ? IS NULL\n                    ORDER BY ordinal DESC, turn_item_id DESC\n                    LIMIT 1\n                  ) AS latest\n                )\n                SELECT payload_json, 0 AS row_kind, ordinal, turn_item_id, dependency_only\n                FROM retained\n                UNION ALL\n                -- The prompt of a newest user turn too long for the window,\n                -- found by the anchor walk above rather than a second one.\n                SELECT payload_json, 1, ordinal, turn_item_id, 0\n                FROM (\n                  SELECT payload_json, ordinal, NULL AS turn_item_id\n                  FROM turn_anchors\n                  WHERE ? = 1\n                    AND ? IS NULL\n                    AND ? IS NULL\n                    AND ordinal = (SELECT MAX(ordinal) FROM user_anchors)\n                    AND json_extract(payload_json, '$.createdBy') = 'user'\n                    AND (SELECT row_count FROM latest_user_turn)\n                      > ?\n                  LIMIT 1\n                )\n                UNION ALL\n                -- Eligible rows older than the window stay in the store.\n                SELECT NULL, 2, NULL, NULL, 0\n                WHERE EXISTS (\n                  SELECT 1\n                  FROM eligible\n                  WHERE (ordinal, turn_item_id) < (SELECT ordinal, turn_item_id FROM oldest_selected)\n                )\n                ORDER BY row_kind ASC, ordinal ASC, turn_item_id ASC\n              ",
    params: [
      "<threadId>",
      "<threadId>",
      null,
      null,
      null,
      null,
      10,
      152,
      12,
      12,
      152,
      501,
      77,
      0,
      500,
      502,
      77,
      "<threadId>",
      "<threadId>",
      null,
      null,
      1,
      null,
      null,
      500,
    ],
  },
  window_cte_whole_turns: {
    sql: "\n                WITH eligible AS NOT MATERIALIZED (\n                  SELECT item.payload_json, item.ordinal, item.turn_item_id,\n                    item.run_id, item.node_id, item.type\n                  FROM orchestration_v2_projection_turn_items AS item\n                  LEFT JOIN orchestration_v2_projection_runs AS run\n                    ON run.run_id = item.run_id\n                  WHERE item.thread_id = ?\n                    AND item.ordinal <= COALESCE(\n                      (\n                        SELECT ordinal\n                        FROM orchestration_v2_projection_turn_items\n                        WHERE thread_id = ?\n                          AND turn_item_id = ?\n                        LIMIT 1\n                      ),\n                      9223372036854775807\n                    )\n                    AND (\n                      ? IS NOT NULL\n                      OR (\n                        (run.status IS NULL OR run.status <> 'rolled_back')\n                        AND NOT (\n                          item.type = 'user_message'\n                          AND json_extract(item.payload_json, '$.inputIntent') = 'queued_turn'\n                          AND run.status IS 'cancelled'\n                        )\n                      )\n                    )\n                    AND (\n                      ? IS NULL\n                      OR (\n                        item.run_id IS NULL\n                        AND EXISTS (\n                          SELECT 1\n                          FROM orchestration_v2_projection_threads AS source_thread\n                          WHERE source_thread.thread_id = item.thread_id\n                            AND (\n                              json_extract(source_thread.payload_json, '$.historyOrigin') = 'v1_import'\n                              OR json_extract(source_thread.payload_json, '$.continuationOrigin') = 'personal_continuation'\n                            )\n                        )\n                      )\n                      OR run.ordinal <= (\n                        SELECT required_run.ordinal\n                        FROM orchestration_v2_projection_runs AS required_run\n                        WHERE required_run.thread_id = item.thread_id\n                          AND required_run.run_id = ?\n                        LIMIT 1\n                      )\n                    )\n                    AND NOT (\n                      item.type = 'run_interrupt_result'\n                      AND EXISTS (\n                        SELECT 1\n                        FROM orchestration_v2_projection_run_attempts AS attempt\n                        WHERE attempt.run_id = item.run_id\n                          AND attempt.root_node_id = item.node_id\n                          AND attempt.status = 'superseded'\n                      )\n                      AND NOT EXISTS (\n                        SELECT 1\n                        FROM orchestration_v2_projection_turn_items AS request\n                        WHERE request.thread_id = item.thread_id\n                          AND request.run_id = item.run_id\n                          AND request.type = 'run_interrupt_request'\n                      )\n                    )\n                ), turn_anchors AS (\n                  SELECT ordinal, payload_json\n                  FROM eligible\n                  WHERE type = 'user_message'\n                    AND json_extract(payload_json, '$.inputIntent') IN ('turn_start', 'queued_turn')\n                    AND ? IS NOT NULL\n                  ORDER BY ordinal DESC\n                  LIMIT ?\n                ), user_anchors AS (\n                  SELECT ordinal\n                  FROM turn_anchors\n                  WHERE json_extract(payload_json, '$.createdBy') = 'user'\n                  ORDER BY ordinal DESC\n                  LIMIT ?\n                ), boundary AS (\n                  SELECT CASE\n                    WHEN COUNT(*) >= ? THEN MIN(ordinal)\n                    WHEN (SELECT COUNT(*) FROM turn_anchors) >= ?\n                      THEN (SELECT MIN(ordinal) FROM turn_anchors)\n                    ELSE 0\n                  END AS ordinal\n                  FROM user_anchors\n                ), latest_user_turn AS (\n                  -- Mirrors selectOlderTimelinePage: whole turns while the\n                  -- newest user turn fits the turn row budget; otherwise the\n                  -- window pages from inside that turn with the row limit.\n                  SELECT COUNT(*) AS row_count\n                  FROM (\n                    SELECT 1\n                    FROM eligible\n                    WHERE ordinal >= (SELECT MAX(ordinal) FROM user_anchors)\n                    LIMIT ?\n                  )\n                ), selected AS (\n                  SELECT payload_json, ordinal, turn_item_id, run_id, type\n                  FROM eligible\n                  WHERE ordinal >= (SELECT ordinal FROM boundary)\n                  ORDER BY ordinal DESC, turn_item_id DESC\n                  LIMIT CASE\n                    WHEN ? = 0 THEN 0\n                    -- Older clients keep whole user turns.\n                    WHEN ? = 1\n                      AND (SELECT COUNT(*) FROM user_anchors) > 0 THEN -1\n                    WHEN (SELECT row_count FROM latest_user_turn)\n                      BETWEEN 1 AND ?\n                      THEN ?\n                    ELSE ?\n                  END\n                ), oldest_selected AS (\n                  SELECT ordinal, turn_item_id\n                  FROM selected\n                  ORDER BY ordinal ASC, turn_item_id ASC\n                  LIMIT 1\n                ), retained AS (\n                  SELECT payload_json, ordinal, turn_item_id, 0 AS dependency_only\n                  FROM selected\n                  UNION\n                  -- A visible result needs its run's requests, which can sit\n                  -- far outside the window. They are turn items only, never\n                  -- window rows, so paging still starts at the window's edge.\n                  SELECT request.payload_json, request.ordinal, request.turn_item_id, 1\n                  FROM orchestration_v2_projection_turn_items AS request\n                  WHERE request.run_id IN (\n                      SELECT run_id FROM selected\n                      WHERE type = 'run_interrupt_result' AND run_id IS NOT NULL\n                    )\n                    AND request.type = 'run_interrupt_request'\n                    AND request.turn_item_id NOT IN (SELECT turn_item_id FROM selected)\n                  UNION\n                  -- Pending controls are live dependencies, even when an update\n                  -- restored their card at an old run ordinal outside this page.\n                  SELECT card.payload_json, card.ordinal, card.turn_item_id, 1\n                  FROM orchestration_v2_projection_runtime_requests AS pending\n                  INNER JOIN orchestration_v2_projection_turn_items AS card\n                    ON card.thread_id = pending.thread_id\n                    AND json_extract(card.payload_json, '$.requestId') = pending.runtime_request_id\n                  WHERE pending.thread_id = ? AND pending.status = 'pending'\n                    AND card.type IN ('user_input_request', 'approval_request')\n                    AND card.turn_item_id NOT IN (SELECT turn_item_id FROM selected)\n                  UNION\n                  SELECT latest.payload_json, latest.ordinal, latest.turn_item_id, 0\n                  FROM (\n                    SELECT payload_json, ordinal, turn_item_id\n                    FROM orchestration_v2_projection_turn_items\n                    WHERE thread_id = ?\n                      AND ? IS NULL\n                      AND ? IS NULL\n                    ORDER BY ordinal DESC, turn_item_id DESC\n                    LIMIT 1\n                  ) AS latest\n                )\n                SELECT payload_json, 0 AS row_kind, ordinal, turn_item_id, dependency_only\n                FROM retained\n                UNION ALL\n                -- The prompt of a newest user turn too long for the window,\n                -- found by the anchor walk above rather than a second one.\n                SELECT payload_json, 1, ordinal, turn_item_id, 0\n                FROM (\n                  SELECT payload_json, ordinal, NULL AS turn_item_id\n                  FROM turn_anchors\n                  WHERE ? = 1\n                    AND ? IS NULL\n                    AND ? IS NULL\n                    AND ordinal = (SELECT MAX(ordinal) FROM user_anchors)\n                    AND json_extract(payload_json, '$.createdBy') = 'user'\n                    AND (SELECT row_count FROM latest_user_turn)\n                      > ?\n                  LIMIT 1\n                )\n                UNION ALL\n                -- Eligible rows older than the window stay in the store.\n                SELECT NULL, 2, NULL, NULL, 0\n                WHERE EXISTS (\n                  SELECT 1\n                  FROM eligible\n                  WHERE (ordinal, turn_item_id) < (SELECT ordinal, turn_item_id FROM oldest_selected)\n                )\n                ORDER BY row_kind ASC, ordinal ASC, turn_item_id ASC\n              ",
    params: [
      "<threadId>",
      "<threadId>",
      null,
      null,
      null,
      null,
      10,
      152,
      12,
      12,
      152,
      501,
      77,
      1,
      500,
      502,
      77,
      "<threadId>",
      "<threadId>",
      null,
      null,
      0,
      null,
      null,
      500,
    ],
  },
  context_handoffs: {
    sql: "\n                SELECT payload_json FROM orchestration_v2_projection_context_handoffs AS handoff\n                WHERE handoff.thread_id = ?\n                  AND (\n                    handoff.status IN ('pending', 'ready')\n                    OR handoff.context_handoff_id IN (\n                      SELECT value FROM json_each(?)\n                    )\n                  )\n                ORDER BY rowid ASC\n              ",
    params: ["<threadId>", "[]"],
  },
  snapshot_seq: {
    sql: "\n              SELECT MAX(sequence) AS snapshot_sequence\n              FROM orchestration_events\n              WHERE application_event_version = 2\n                AND aggregate_kind = 'thread'\n                AND stream_id = ?\n            ",
    params: ["<threadId>"],
  },
  shell_row: {
    sql: "\n            SELECT\n              t.thread_id,\n              t.payload_json,\n              (\n                SELECT json_set(json_extract(r.payload_json, '$.modelSelection'), '$.instanceId', r.provider_instance_id)\n                FROM orchestration_v2_projection_runs r\n                WHERE r.thread_id = t.thread_id AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')\n                  AND COALESCE(json_extract(r.payload_json, '$.queueHeld'), 0) = 0\n                ORDER BY CASE WHEN r.status = 'queued' THEN 1 ELSE 0 END, r.ordinal DESC LIMIT 1\n              ) AS running_model_json,\n              COALESCE(\n                -- Mirrors limitFallbackPairing's pre-switch origin, which comes first: the model\n                -- the usage pre-switch moved the idle thread off, until it goes back or a pick\n                -- clears it. A pick clears it at write time, so it is newer than any continuation.\n                (\n                  SELECT json_object('original', json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection'), 'source', 'preswitch')\n                  WHERE json_type(t.payload_json, '$.limitPreswitchFrom.modelSelection') = 'object'\n                    AND NOT (\n                      json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                ),\n                (\n                  SELECT json_object('original', json_extract(stopped.payload_json, '$.modelSelection'))\n                  FROM orchestration_v2_projection_messages continuation\n                  JOIN orchestration_v2_projection_runs stopped\n                    ON stopped.thread_id = t.thread_id\n                    AND substr(continuation.message_id, -length(stopped.run_id) - 1) = ':' || stopped.run_id\n                  LEFT JOIN orchestration_v2_projection_runs resumed\n                    ON resumed.run_id = continuation.run_id\n                  WHERE continuation.thread_id = t.thread_id\n                    AND continuation.message_id = (\n                      SELECT m.message_id FROM orchestration_v2_projection_messages m\n                      WHERE m.thread_id = t.thread_id\n                        AND (m.message_id LIKE 'limit-fallback:%' OR m.message_id LIKE 'provider-fallback:%')\n                      ORDER BY m.created_at DESC, m.message_id DESC LIMIT 1\n                    )\n                    AND continuation.message_id LIKE 'limit-fallback:%'\n                    -- Mirrors limitFallbackPairing: another provider, or another model on the\n                    -- same one; a bracketed variant ([1m]) is the same model.\n                    AND NOT (\n                      json_extract(stopped.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                    AND NOT EXISTS (\n                      SELECT 1 FROM orchestration_v2_projection_runs returned\n                      WHERE returned.thread_id = t.thread_id AND returned.ordinal > resumed.ordinal\n                        AND json_extract(returned.payload_json, '$.modelSelection.instanceId') = json_extract(stopped.payload_json, '$.modelSelection.instanceId')\n                        AND (CASE WHEN instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(returned.payload_json, '$.modelSelection.model'), 1, instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(returned.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END)\n                    )\n                  ORDER BY length(stopped.run_id) DESC LIMIT 1\n                ),\n                -- Mirrors launchFallbackPairing: a thread whose launch moved off a model with\n                -- no room stands in for it while it is not set on the original and no run has\n                -- gone there. A pick by hand clears launchFallbackFrom at write time.\n                (\n                  SELECT json_object('original', json_extract(t.payload_json, '$.launchFallbackFrom'), 'source', 'launch')\n                  WHERE json_type(t.payload_json, '$.launchFallbackFrom') = 'object'\n                    AND NOT (\n                      json_extract(t.payload_json, '$.launchFallbackFrom.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                    AND NOT EXISTS (\n                      SELECT 1 FROM orchestration_v2_projection_runs launched\n                      WHERE launched.thread_id = t.thread_id\n                        AND json_extract(launched.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.launchFallbackFrom.instanceId')\n                        AND (CASE WHEN instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(launched.payload_json, '$.modelSelection.model'), 1, instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(launched.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END)\n                    )\n                )\n              ) AS fallback_pairing_json,\n              CASE\n                WHEN json_extract(t.payload_json, '$.forkedFrom.type') = 'run'\n                  THEN json_extract(t.payload_json, '$.forkedFrom.threadId')\n                ELSE NULL\n              END AS forked_from_run_source_thread_id,\n              presented.run_id AS latest_run_id,\n              presented.status AS latest_run_status,\n              presented.requested_at AS latest_run_requested_at,\n              json_extract(presented.payload_json, '$.startedAt') AS latest_run_started_at,\n              presented.completed_at AS latest_run_completed_at,\n              (\n                SELECT r.run_id\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running')\n                ORDER BY r.ordinal DESC, r.run_id DESC\n                LIMIT 1\n              ) AS active_run_id,\n              (\n                -- Mirrors activeRunActivityAt: the newer of the run's start and its newest item.\n                SELECT max(\n                  COALESCE(json_extract(r.payload_json, '$.startedAt'), r.requested_at),\n                  COALESCE(\n                    (\n                      SELECT MAX(item.updated_at)\n                      FROM orchestration_v2_projection_turn_items item\n                        INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                      WHERE item.thread_id = t.thread_id AND item.run_id = r.run_id\n                    ),\n                    ''\n                  )\n                )\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running')\n                ORDER BY r.ordinal DESC, r.run_id DESC\n                LIMIT 1\n              ) AS active_run_activity_at,\n              COALESCE(\n                (\n                  SELECT r.status\n                  FROM orchestration_v2_projection_runs r\n                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                  WHERE r.thread_id = t.thread_id\n                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  ORDER BY r.ordinal DESC, r.run_id DESC\n                  LIMIT 1\n                ),\n                -- Mirrors runlessSubagentActivity: a provider-native subagent's live runless root turn.\n                CASE\n                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'\n                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'\n                    AND EXISTS (\n      SELECT live.thread_id FROM orchestration_v2_projection_nodes live\n        INDEXED BY orchestration_v2_projection_nodes_active_root_idx\n      WHERE live.run_id IS NULL AND live.kind = 'root_turn'\n        AND live.status IN ('pending', 'running', 'waiting')\n     AND live.thread_id = t.thread_id)\n                  THEN (\n                    SELECT CASE\n                      WHEN n.status = 'pending' THEN 'starting'\n                      WHEN n.status IN ('running', 'waiting') THEN n.status\n                    END\n                    FROM orchestration_v2_projection_nodes n\n                    WHERE n.thread_id = t.thread_id\n                      AND n.kind = 'root_turn'\n                      AND n.run_id IS NULL\n                    ORDER BY n.started_at DESC, n.node_id DESC\n                    LIMIT 1\n                  )\n                END\n              ) AS activity_run_status,\n              COALESCE(\n                (\n                  -- Mirrors orchestrationV2RunWorkStartedAt.\n                  SELECT COALESCE(\n                    json_extract(r.payload_json, '$.workStartedAt'),\n                    json_extract(r.payload_json, '$.startedAt'),\n                    r.requested_at\n                  )\n                  FROM orchestration_v2_projection_runs r\n                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                  WHERE r.thread_id = t.thread_id\n                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  ORDER BY r.ordinal DESC, r.run_id DESC\n                  LIMIT 1\n                ),\n                -- The same root turn as activity_run_status, so status and start agree.\n                CASE\n                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'\n                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'\n                    AND EXISTS (\n      SELECT live.thread_id FROM orchestration_v2_projection_nodes live\n        INDEXED BY orchestration_v2_projection_nodes_active_root_idx\n      WHERE live.run_id IS NULL AND live.kind = 'root_turn'\n        AND live.status IN ('pending', 'running', 'waiting')\n     AND live.thread_id = t.thread_id)\n                  THEN (\n                    SELECT CASE\n                      WHEN n.status IN ('pending', 'running', 'waiting') THEN n.started_at\n                    END\n                    FROM orchestration_v2_projection_nodes n\n                    WHERE n.thread_id = t.thread_id\n                      AND n.kind = 'root_turn'\n                      AND n.run_id IS NULL\n                    ORDER BY n.started_at DESC, n.node_id DESC\n                    LIMIT 1\n                  )\n                END\n              ) AS activity_run_started_at,\n              (\n                SELECT json_extract(session.payload_json, '$.lastError')\n                -- Bindings first (CROSS JOIN pins the order): about one binding per thread.\n                -- Sessions first walked every session of the provider instance per thread.\n                FROM orchestration_v2_projection_provider_session_bindings binding\n                CROSS JOIN orchestration_v2_projection_provider_sessions session\n                  ON session.provider_session_id = binding.provider_session_id\n                WHERE binding.thread_id = t.thread_id\n                  AND session.provider_instance_id = t.provider_instance_id\n                ORDER BY session.updated_at DESC, session.provider_session_id DESC\n                LIMIT 1\n              ) AS last_error,\n              (\n                SELECT item.payload_json\n                FROM orchestration_v2_projection_turn_items item\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                INNER JOIN orchestration_v2_projection_runs r ON r.run_id = item.run_id\n                WHERE r.run_id = presented.run_id\n                  AND r.status = 'failed'\n                  AND item.thread_id = t.thread_id\n                  AND item.type = 'error' AND item.status = 'failed'\n                  AND item.node_id IS json_extract(r.payload_json, '$.rootNodeId')\n                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC\n                LIMIT 1\n              ) AS terminal_failure_payload_json,\n              blocked.run_id AS blocking_run_id,\n              blocked.requested_at AS blocking_run_requested_at,\n              json_extract(blocked.payload_json, '$.startedAt') AS blocking_run_started_at,\n              blocked.completed_at AS blocking_run_completed_at,\n              (\n                SELECT item.payload_json\n                FROM orchestration_v2_projection_turn_items item\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                WHERE item.thread_id = t.thread_id\n                  AND item.run_id = blocked.run_id\n                  AND item.type = 'error' AND item.status = 'failed'\n                  AND item.node_id IS json_extract(blocked.payload_json, '$.rootNodeId')\n                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC\n                LIMIT 1\n              ) AS blocking_failure_payload_json,\n              (\n                SELECT child.status FROM orchestration_v2_projection_subagents child\n                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'\n                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1\n              ) AS native_subagent_status,\n              (\n                SELECT child.completed_at FROM orchestration_v2_projection_subagents child\n                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'\n                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1\n              ) AS native_subagent_completed_at,\n              (\n                SELECT request.payload_json\n                FROM orchestration_v2_projection_runtime_requests request\n                WHERE request.thread_id = t.thread_id\n                  AND request.status = 'pending'\n                  AND (request.runtime_request_id NOT LIKE 'update-reopen%' OR NOT EXISTS (\n                    SELECT 1 FROM orchestration_v2_projection_runtime_requests answered\n                    WHERE answered.thread_id = request.thread_id AND answered.status = 'resolved'\n                      AND REPLACE(REPLACE(answered.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')\n                      AND (json_extract(answered.payload_json, '$.decision') IS NOT NULL AND json_extract(answered.payload_json, '$.decision') <> 'cancel'\n                        OR json_extract(answered.payload_json, '$.answers') NOT IN ('{}', 'null') AND json_extract(answered.payload_json, '$.answers') IS NOT NULL)\n                  ))\n                ORDER BY request.created_at DESC, request.runtime_request_id DESC\n                LIMIT 1\n              ) AS pending_request_payload_json,\n              (\n                -- The newest open ask_user or update-reopened card's questions,\n                -- for the row's words. Used only when its requestId is the\n                -- pending request above. Such a card has a node of its own, so\n                -- the node lookup reads one item, never a run's history.\n                SELECT json_object(\n                  'requestId', json_extract(question.payload_json, '$.requestId'),\n                  'questions', json(json_extract(question.payload_json, '$.questions'))\n                )\n                FROM orchestration_v2_projection_runtime_requests request\n                CROSS JOIN orchestration_v2_projection_turn_items question\n                  INDEXED BY orchestration_v2_projection_turn_items_node_ordinal_idx\n                  ON question.node_id = request.node_id\n                WHERE request.thread_id = t.thread_id\n                  AND request.status = 'pending'\n                  AND request.kind = 'user_input'\n                  AND (request.runtime_request_id LIKE 'ask-user:%'\n                    OR request.runtime_request_id LIKE 'update-reopen%')\n                  AND question.thread_id = t.thread_id\n                  AND question.type = 'user_input_request'\n                  AND json_extract(question.payload_json, '$.requestId') = request.runtime_request_id\n                ORDER BY request.created_at DESC, request.runtime_request_id DESC\n                LIMIT 1\n              ) AS pending_question_json,\n              (\n                SELECT secret.payload_json\n                -- Keep runs outermost so completed history is never scanned for a pending secret.\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                CROSS JOIN orchestration_v2_projection_turn_items secret\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  AND secret.thread_id = t.thread_id AND secret.run_id = r.run_id\n                  AND secret.type IN ('secret_request', 'access_request')\n                  AND secret.status = 'waiting'\n                ORDER BY secret.updated_at DESC, secret.turn_item_id DESC\n                LIMIT 1\n              ) AS pending_secret_request_payload_json,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'user'\n                ORDER BY message.updated_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_user_message_at,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'user'\n                  AND json_extract(message.payload_json, '$.createdBy') = 'user'\n                ORDER BY message.updated_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_user_authored_message_at,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'assistant' AND message.streaming = 0\n                ORDER BY message.created_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_assistant_message_at,\n              (\n                -- The newest report since the carry began that has a Blockers\n                -- part: an open decision outlives later reports without one.\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= '2026-12-10T00:00:00.000Z'                ORDER BY verdict.created_at DESC, verdict.message_id DESC\n                LIMIT 1\n              ) AS blocker_verdict_message_at,\n              (\n                SELECT json_extract(message.payload_json, '$.text')\n                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= '2026-12-10T00:00:00.000Z'                ORDER BY verdict.created_at DESC, verdict.message_id DESC\n                LIMIT 1\n              ) AS blocker_verdict_text,\n              (\n                SELECT json_extract(message.payload_json, '$.text')\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'assistant' AND message.streaming = 0\n                ORDER BY message.created_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_assistant_text,\n              EXISTS (\n                SELECT 1\n                FROM orchestration_v2_projection_plans plan\n                WHERE plan.thread_id = t.thread_id\n                  AND plan.kind = 'proposed_plan'\n                  AND plan.status = 'active'\n              ) AS has_actionable_proposed_plan,\n              -- The newest run's todo list, matching latestTodoPlan; within a run the\n              -- first-inserted row order (kept across updates) breaks the tie.\n              (\n                SELECT plan.payload_json\n                FROM orchestration_v2_projection_plans plan\n                LEFT JOIN orchestration_v2_projection_runs plan_run\n                  ON plan_run.run_id = plan.run_id\n                WHERE plan.thread_id = t.thread_id\n                  AND plan.kind = 'todo_list'\n                ORDER BY COALESCE(plan_run.ordinal, -1) DESC, plan.rowid DESC\n                LIMIT 1\n              ) AS latest_todo_plan_json,\n              -- Count per run on the covering (thread_id, run_id) index, then\n              -- look up each run once, instead of one run lookup per item.\n              (\n                SELECT COALESCE(SUM(per_run.item_count), 0)\n                FROM (\n                  SELECT i.run_id, COUNT(*) AS item_count\n                  FROM orchestration_v2_projection_turn_items i\n                  WHERE i.thread_id = t.thread_id\n                  GROUP BY i.run_id\n                ) per_run\n                LEFT JOIN orchestration_v2_projection_runs r\n                  ON r.run_id = per_run.run_id\n                WHERE per_run.run_id IS NULL OR r.status <> 'rolled_back'\n              ) AS item_count,\n              (\n                SELECT COUNT(*)\n                FROM orchestration_v2_projection_turn_items i\n                WHERE i.thread_id = t.thread_id\n                  AND i.run_id IS NULL\n              ) AS runless_item_count,\n              -- Queued messages in a held queue, matching heldQueuedRunCount.\n              (\n                SELECT COUNT(*)\n                FROM orchestration_v2_projection_runs held\n                WHERE held.thread_id = t.thread_id\n                  AND held.status = 'queued'\n                  AND json_extract(held.payload_json, '$.queueHeld') IS 1\n              ) AS held_queued_count,\n              -- Mirrors lostBackgroundWorkLabels: the newest run's lost work while no\n              -- run is queued (held or not) or active, so presented is the newest run.\n              CASE\n                WHEN instr(presented.payload_json, '\"restartCancelledBackgroundWork\"') > 0\n                  AND NOT EXISTS (\n                    SELECT 1 FROM orchestration_v2_projection_runs busy\n                    WHERE busy.thread_id = t.thread_id\n                      AND busy.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')\n                  )\n                THEN json_extract(presented.payload_json, '$.restartCancelledBackgroundWork')\n              END AS lost_background_work_json\n            FROM orchestration_v2_projection_threads t\n            -- The newest run not waiting in a held queue, matching latestUnheldRun.\n            LEFT JOIN orchestration_v2_projection_runs presented ON presented.run_id = (\n              SELECT candidate.run_id\n              FROM orchestration_v2_projection_runs candidate\n              WHERE candidate.thread_id = t.thread_id\n                AND NOT (\n                  candidate.status = 'queued'\n                  AND json_extract(candidate.payload_json, '$.queueHeld') IS 1\n                )\n              ORDER BY candidate.ordinal DESC, candidate.run_id DESC\n              LIMIT 1\n            )\n            LEFT JOIN orchestration_v2_projection_runs blocked ON blocked.run_id = (\n              SELECT candidate.run_id\n              FROM orchestration_v2_projection_runs candidate\n              WHERE candidate.thread_id = t.thread_id\n                AND candidate.status <> 'queued'\n                AND NOT (\n                  candidate.status = 'cancelled'\n                  AND json_extract(candidate.payload_json, '$.startedAt') IS NULL\n                )\n              -- latestExecutedRun: the run that ended last (runRanAfter).\n              ORDER BY candidate.completed_at IS NULL DESC, candidate.completed_at DESC,\n                candidate.ordinal DESC, candidate.run_id DESC\n              LIMIT 1\n            ) AND blocked.status = 'failed'\n            WHERE t.deleted_at IS NULL AND t.thread_id = ?\n            ORDER BY t.updated_at ASC, t.thread_id ASC\n          ",
    params: ["<threadId>"],
  },
  shell_provider_threads: {
    sql: "\n            SELECT thread_id, payload_json\n            FROM orchestration_v2_projection_provider_threads\n            WHERE thread_id IN (SELECT value FROM json_each(?))\n          ",
    params: ["<list>"],
  },
  shell_pending_items: {
    sql: "\n            SELECT i.thread_id, i.payload_json\n            FROM orchestration_v2_projection_turn_items i\n              -- Pin the partial pending index. The wider compaction lookup index\n              -- from migration 060 otherwise wins the plan and walks every\n              -- historical tool item of each thread instead of the pending few.\n              -- SQLite has no index solution for an empty id list, so it is unpinned.\n              INDEXED BY orchestration_v2_projection_turn_items_shell_pending_idx\n            LEFT JOIN orchestration_v2_projection_runs r\n              ON r.run_id = i.run_id\n            WHERE i.type IN ('command_execution', 'dynamic_tool', 'subagent')\n              AND i.status NOT IN ('completed', 'interrupted', 'failed', 'cancelled')\n              AND (i.run_id IS NULL OR r.status <> 'rolled_back')\n              AND i.thread_id IN (SELECT value FROM json_each(?))\n          ",
    params: ["<list>"],
  },
  shell_ids_active: {
    sql: "\n            SELECT t.thread_id\n            FROM orchestration_v2_projection_threads t\n            WHERE t.deleted_at IS NULL AND t.archived_at IS NULL\n            ORDER BY t.updated_at ASC, t.thread_id ASC\n          ",
    params: [],
  },
  shell_page: {
    sql: "\n            SELECT\n              t.thread_id,\n              t.payload_json,\n              (\n                SELECT json_set(json_extract(r.payload_json, '$.modelSelection'), '$.instanceId', r.provider_instance_id)\n                FROM orchestration_v2_projection_runs r\n                WHERE r.thread_id = t.thread_id AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')\n                  AND COALESCE(json_extract(r.payload_json, '$.queueHeld'), 0) = 0\n                ORDER BY CASE WHEN r.status = 'queued' THEN 1 ELSE 0 END, r.ordinal DESC LIMIT 1\n              ) AS running_model_json,\n              COALESCE(\n                -- Mirrors limitFallbackPairing's pre-switch origin, which comes first: the model\n                -- the usage pre-switch moved the idle thread off, until it goes back or a pick\n                -- clears it. A pick clears it at write time, so it is newer than any continuation.\n                (\n                  SELECT json_object('original', json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection'), 'source', 'preswitch')\n                  WHERE json_type(t.payload_json, '$.limitPreswitchFrom.modelSelection') = 'object'\n                    AND NOT (\n                      json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                ),\n                (\n                  SELECT json_object('original', json_extract(stopped.payload_json, '$.modelSelection'))\n                  FROM orchestration_v2_projection_messages continuation\n                  JOIN orchestration_v2_projection_runs stopped\n                    ON stopped.thread_id = t.thread_id\n                    AND substr(continuation.message_id, -length(stopped.run_id) - 1) = ':' || stopped.run_id\n                  LEFT JOIN orchestration_v2_projection_runs resumed\n                    ON resumed.run_id = continuation.run_id\n                  WHERE continuation.thread_id = t.thread_id\n                    AND continuation.message_id = (\n                      SELECT m.message_id FROM orchestration_v2_projection_messages m\n                      WHERE m.thread_id = t.thread_id\n                        AND (m.message_id LIKE 'limit-fallback:%' OR m.message_id LIKE 'provider-fallback:%')\n                      ORDER BY m.created_at DESC, m.message_id DESC LIMIT 1\n                    )\n                    AND continuation.message_id LIKE 'limit-fallback:%'\n                    -- Mirrors limitFallbackPairing: another provider, or another model on the\n                    -- same one; a bracketed variant ([1m]) is the same model.\n                    AND NOT (\n                      json_extract(stopped.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                    AND NOT EXISTS (\n                      SELECT 1 FROM orchestration_v2_projection_runs returned\n                      WHERE returned.thread_id = t.thread_id AND returned.ordinal > resumed.ordinal\n                        AND json_extract(returned.payload_json, '$.modelSelection.instanceId') = json_extract(stopped.payload_json, '$.modelSelection.instanceId')\n                        AND (CASE WHEN instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(returned.payload_json, '$.modelSelection.model'), 1, instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(returned.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END)\n                    )\n                  ORDER BY length(stopped.run_id) DESC LIMIT 1\n                ),\n                -- Mirrors launchFallbackPairing: a thread whose launch moved off a model with\n                -- no room stands in for it while it is not set on the original and no run has\n                -- gone there. A pick by hand clears launchFallbackFrom at write time.\n                (\n                  SELECT json_object('original', json_extract(t.payload_json, '$.launchFallbackFrom'), 'source', 'launch')\n                  WHERE json_type(t.payload_json, '$.launchFallbackFrom') = 'object'\n                    AND NOT (\n                      json_extract(t.payload_json, '$.launchFallbackFrom.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                    AND NOT EXISTS (\n                      SELECT 1 FROM orchestration_v2_projection_runs launched\n                      WHERE launched.thread_id = t.thread_id\n                        AND json_extract(launched.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.launchFallbackFrom.instanceId')\n                        AND (CASE WHEN instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(launched.payload_json, '$.modelSelection.model'), 1, instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(launched.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END)\n                    )\n                )\n              ) AS fallback_pairing_json,\n              CASE\n                WHEN json_extract(t.payload_json, '$.forkedFrom.type') = 'run'\n                  THEN json_extract(t.payload_json, '$.forkedFrom.threadId')\n                ELSE NULL\n              END AS forked_from_run_source_thread_id,\n              presented.run_id AS latest_run_id,\n              presented.status AS latest_run_status,\n              presented.requested_at AS latest_run_requested_at,\n              json_extract(presented.payload_json, '$.startedAt') AS latest_run_started_at,\n              presented.completed_at AS latest_run_completed_at,\n              (\n                SELECT r.run_id\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running')\n                ORDER BY r.ordinal DESC, r.run_id DESC\n                LIMIT 1\n              ) AS active_run_id,\n              (\n                -- Mirrors activeRunActivityAt: the newer of the run's start and its newest item.\n                SELECT max(\n                  COALESCE(json_extract(r.payload_json, '$.startedAt'), r.requested_at),\n                  COALESCE(\n                    (\n                      SELECT MAX(item.updated_at)\n                      FROM orchestration_v2_projection_turn_items item\n                        INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                      WHERE item.thread_id = t.thread_id AND item.run_id = r.run_id\n                    ),\n                    ''\n                  )\n                )\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running')\n                ORDER BY r.ordinal DESC, r.run_id DESC\n                LIMIT 1\n              ) AS active_run_activity_at,\n              COALESCE(\n                (\n                  SELECT r.status\n                  FROM orchestration_v2_projection_runs r\n                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                  WHERE r.thread_id = t.thread_id\n                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  ORDER BY r.ordinal DESC, r.run_id DESC\n                  LIMIT 1\n                ),\n                -- Mirrors runlessSubagentActivity: a provider-native subagent's live runless root turn.\n                CASE\n                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'\n                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'\n                    AND EXISTS (\n      SELECT live.thread_id FROM orchestration_v2_projection_nodes live\n        INDEXED BY orchestration_v2_projection_nodes_active_root_idx\n      WHERE live.run_id IS NULL AND live.kind = 'root_turn'\n        AND live.status IN ('pending', 'running', 'waiting')\n     AND live.thread_id = t.thread_id)\n                  THEN (\n                    SELECT CASE\n                      WHEN n.status = 'pending' THEN 'starting'\n                      WHEN n.status IN ('running', 'waiting') THEN n.status\n                    END\n                    FROM orchestration_v2_projection_nodes n\n                    WHERE n.thread_id = t.thread_id\n                      AND n.kind = 'root_turn'\n                      AND n.run_id IS NULL\n                    ORDER BY n.started_at DESC, n.node_id DESC\n                    LIMIT 1\n                  )\n                END\n              ) AS activity_run_status,\n              COALESCE(\n                (\n                  -- Mirrors orchestrationV2RunWorkStartedAt.\n                  SELECT COALESCE(\n                    json_extract(r.payload_json, '$.workStartedAt'),\n                    json_extract(r.payload_json, '$.startedAt'),\n                    r.requested_at\n                  )\n                  FROM orchestration_v2_projection_runs r\n                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                  WHERE r.thread_id = t.thread_id\n                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  ORDER BY r.ordinal DESC, r.run_id DESC\n                  LIMIT 1\n                ),\n                -- The same root turn as activity_run_status, so status and start agree.\n                CASE\n                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'\n                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'\n                    AND EXISTS (\n      SELECT live.thread_id FROM orchestration_v2_projection_nodes live\n        INDEXED BY orchestration_v2_projection_nodes_active_root_idx\n      WHERE live.run_id IS NULL AND live.kind = 'root_turn'\n        AND live.status IN ('pending', 'running', 'waiting')\n     AND live.thread_id = t.thread_id)\n                  THEN (\n                    SELECT CASE\n                      WHEN n.status IN ('pending', 'running', 'waiting') THEN n.started_at\n                    END\n                    FROM orchestration_v2_projection_nodes n\n                    WHERE n.thread_id = t.thread_id\n                      AND n.kind = 'root_turn'\n                      AND n.run_id IS NULL\n                    ORDER BY n.started_at DESC, n.node_id DESC\n                    LIMIT 1\n                  )\n                END\n              ) AS activity_run_started_at,\n              (\n                SELECT json_extract(session.payload_json, '$.lastError')\n                -- Bindings first (CROSS JOIN pins the order): about one binding per thread.\n                -- Sessions first walked every session of the provider instance per thread.\n                FROM orchestration_v2_projection_provider_session_bindings binding\n                CROSS JOIN orchestration_v2_projection_provider_sessions session\n                  ON session.provider_session_id = binding.provider_session_id\n                WHERE binding.thread_id = t.thread_id\n                  AND session.provider_instance_id = t.provider_instance_id\n                ORDER BY session.updated_at DESC, session.provider_session_id DESC\n                LIMIT 1\n              ) AS last_error,\n              (\n                SELECT item.payload_json\n                FROM orchestration_v2_projection_turn_items item\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                INNER JOIN orchestration_v2_projection_runs r ON r.run_id = item.run_id\n                WHERE r.run_id = presented.run_id\n                  AND r.status = 'failed'\n                  AND item.thread_id = t.thread_id\n                  AND item.type = 'error' AND item.status = 'failed'\n                  AND item.node_id IS json_extract(r.payload_json, '$.rootNodeId')\n                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC\n                LIMIT 1\n              ) AS terminal_failure_payload_json,\n              blocked.run_id AS blocking_run_id,\n              blocked.requested_at AS blocking_run_requested_at,\n              json_extract(blocked.payload_json, '$.startedAt') AS blocking_run_started_at,\n              blocked.completed_at AS blocking_run_completed_at,\n              (\n                SELECT item.payload_json\n                FROM orchestration_v2_projection_turn_items item\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                WHERE item.thread_id = t.thread_id\n                  AND item.run_id = blocked.run_id\n                  AND item.type = 'error' AND item.status = 'failed'\n                  AND item.node_id IS json_extract(blocked.payload_json, '$.rootNodeId')\n                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC\n                LIMIT 1\n              ) AS blocking_failure_payload_json,\n              (\n                SELECT child.status FROM orchestration_v2_projection_subagents child\n                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'\n                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1\n              ) AS native_subagent_status,\n              (\n                SELECT child.completed_at FROM orchestration_v2_projection_subagents child\n                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'\n                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1\n              ) AS native_subagent_completed_at,\n              (\n                SELECT request.payload_json\n                FROM orchestration_v2_projection_runtime_requests request\n                WHERE request.thread_id = t.thread_id\n                  AND request.status = 'pending'\n                  AND (request.runtime_request_id NOT LIKE 'update-reopen%' OR NOT EXISTS (\n                    SELECT 1 FROM orchestration_v2_projection_runtime_requests answered\n                    WHERE answered.thread_id = request.thread_id AND answered.status = 'resolved'\n                      AND REPLACE(REPLACE(answered.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')\n                      AND (json_extract(answered.payload_json, '$.decision') IS NOT NULL AND json_extract(answered.payload_json, '$.decision') <> 'cancel'\n                        OR json_extract(answered.payload_json, '$.answers') NOT IN ('{}', 'null') AND json_extract(answered.payload_json, '$.answers') IS NOT NULL)\n                  ))\n                ORDER BY request.created_at DESC, request.runtime_request_id DESC\n                LIMIT 1\n              ) AS pending_request_payload_json,\n              (\n                -- The newest open ask_user or update-reopened card's questions,\n                -- for the row's words. Used only when its requestId is the\n                -- pending request above. Such a card has a node of its own, so\n                -- the node lookup reads one item, never a run's history.\n                SELECT json_object(\n                  'requestId', json_extract(question.payload_json, '$.requestId'),\n                  'questions', json(json_extract(question.payload_json, '$.questions'))\n                )\n                FROM orchestration_v2_projection_runtime_requests request\n                CROSS JOIN orchestration_v2_projection_turn_items question\n                  INDEXED BY orchestration_v2_projection_turn_items_node_ordinal_idx\n                  ON question.node_id = request.node_id\n                WHERE request.thread_id = t.thread_id\n                  AND request.status = 'pending'\n                  AND request.kind = 'user_input'\n                  AND (request.runtime_request_id LIKE 'ask-user:%'\n                    OR request.runtime_request_id LIKE 'update-reopen%')\n                  AND question.thread_id = t.thread_id\n                  AND question.type = 'user_input_request'\n                  AND json_extract(question.payload_json, '$.requestId') = request.runtime_request_id\n                ORDER BY request.created_at DESC, request.runtime_request_id DESC\n                LIMIT 1\n              ) AS pending_question_json,\n              (\n                SELECT secret.payload_json\n                -- Keep runs outermost so completed history is never scanned for a pending secret.\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                CROSS JOIN orchestration_v2_projection_turn_items secret\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  AND secret.thread_id = t.thread_id AND secret.run_id = r.run_id\n                  AND secret.type IN ('secret_request', 'access_request')\n                  AND secret.status = 'waiting'\n                ORDER BY secret.updated_at DESC, secret.turn_item_id DESC\n                LIMIT 1\n              ) AS pending_secret_request_payload_json,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'user'\n                ORDER BY message.updated_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_user_message_at,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'user'\n                  AND json_extract(message.payload_json, '$.createdBy') = 'user'\n                ORDER BY message.updated_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_user_authored_message_at,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'assistant' AND message.streaming = 0\n                ORDER BY message.created_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_assistant_message_at,\n              (\n                -- The newest report since the carry began that has a Blockers\n                -- part: an open decision outlives later reports without one.\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= '2026-12-10T00:00:00.000Z'                ORDER BY verdict.created_at DESC, verdict.message_id DESC\n                LIMIT 1\n              ) AS blocker_verdict_message_at,\n              (\n                SELECT json_extract(message.payload_json, '$.text')\n                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= '2026-12-10T00:00:00.000Z'                ORDER BY verdict.created_at DESC, verdict.message_id DESC\n                LIMIT 1\n              ) AS blocker_verdict_text,\n              (\n                SELECT json_extract(message.payload_json, '$.text')\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'assistant' AND message.streaming = 0\n                ORDER BY message.created_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_assistant_text,\n              EXISTS (\n                SELECT 1\n                FROM orchestration_v2_projection_plans plan\n                WHERE plan.thread_id = t.thread_id\n                  AND plan.kind = 'proposed_plan'\n                  AND plan.status = 'active'\n              ) AS has_actionable_proposed_plan,\n              -- The newest run's todo list, matching latestTodoPlan; within a run the\n              -- first-inserted row order (kept across updates) breaks the tie.\n              (\n                SELECT plan.payload_json\n                FROM orchestration_v2_projection_plans plan\n                LEFT JOIN orchestration_v2_projection_runs plan_run\n                  ON plan_run.run_id = plan.run_id\n                WHERE plan.thread_id = t.thread_id\n                  AND plan.kind = 'todo_list'\n                ORDER BY COALESCE(plan_run.ordinal, -1) DESC, plan.rowid DESC\n                LIMIT 1\n              ) AS latest_todo_plan_json,\n              -- Count per run on the covering (thread_id, run_id) index, then\n              -- look up each run once, instead of one run lookup per item.\n              (\n                SELECT COALESCE(SUM(per_run.item_count), 0)\n                FROM (\n                  SELECT i.run_id, COUNT(*) AS item_count\n                  FROM orchestration_v2_projection_turn_items i\n                  WHERE i.thread_id = t.thread_id\n                  GROUP BY i.run_id\n                ) per_run\n                LEFT JOIN orchestration_v2_projection_runs r\n                  ON r.run_id = per_run.run_id\n                WHERE per_run.run_id IS NULL OR r.status <> 'rolled_back'\n              ) AS item_count,\n              (\n                SELECT COUNT(*)\n                FROM orchestration_v2_projection_turn_items i\n                WHERE i.thread_id = t.thread_id\n                  AND i.run_id IS NULL\n              ) AS runless_item_count,\n              -- Queued messages in a held queue, matching heldQueuedRunCount.\n              (\n                SELECT COUNT(*)\n                FROM orchestration_v2_projection_runs held\n                WHERE held.thread_id = t.thread_id\n                  AND held.status = 'queued'\n                  AND json_extract(held.payload_json, '$.queueHeld') IS 1\n              ) AS held_queued_count,\n              -- Mirrors lostBackgroundWorkLabels: the newest run's lost work while no\n              -- run is queued (held or not) or active, so presented is the newest run.\n              CASE\n                WHEN instr(presented.payload_json, '\"restartCancelledBackgroundWork\"') > 0\n                  AND NOT EXISTS (\n                    SELECT 1 FROM orchestration_v2_projection_runs busy\n                    WHERE busy.thread_id = t.thread_id\n                      AND busy.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')\n                  )\n                THEN json_extract(presented.payload_json, '$.restartCancelledBackgroundWork')\n              END AS lost_background_work_json\n            FROM orchestration_v2_projection_threads t\n            -- The newest run not waiting in a held queue, matching latestUnheldRun.\n            LEFT JOIN orchestration_v2_projection_runs presented ON presented.run_id = (\n              SELECT candidate.run_id\n              FROM orchestration_v2_projection_runs candidate\n              WHERE candidate.thread_id = t.thread_id\n                AND NOT (\n                  candidate.status = 'queued'\n                  AND json_extract(candidate.payload_json, '$.queueHeld') IS 1\n                )\n              ORDER BY candidate.ordinal DESC, candidate.run_id DESC\n              LIMIT 1\n            )\n            LEFT JOIN orchestration_v2_projection_runs blocked ON blocked.run_id = (\n              SELECT candidate.run_id\n              FROM orchestration_v2_projection_runs candidate\n              WHERE candidate.thread_id = t.thread_id\n                AND candidate.status <> 'queued'\n                AND NOT (\n                  candidate.status = 'cancelled'\n                  AND json_extract(candidate.payload_json, '$.startedAt') IS NULL\n                )\n              -- latestExecutedRun: the run that ended last (runRanAfter).\n              ORDER BY candidate.completed_at IS NULL DESC, candidate.completed_at DESC,\n                candidate.ordinal DESC, candidate.run_id DESC\n              LIMIT 1\n            ) AND blocked.status = 'failed'\n            WHERE t.deleted_at IS NULL AND t.thread_id IN (SELECT value FROM json_each(?))\n            ORDER BY t.updated_at ASC, t.thread_id ASC\n          ",
    params: ["<list>"],
  },
  shell_global_seq: {
    sql: "\n            SELECT MAX(sequence) AS snapshot_sequence\n            FROM orchestration_events\n            WHERE application_event_version = 2\n              AND aggregate_kind = 'thread'\n          ",
    params: [],
  },
  shell_all_provider_threads: {
    sql: "\n            SELECT thread_id, payload_json\n            FROM orchestration_v2_projection_provider_threads\n            WHERE thread_id IN (SELECT value FROM json_each(?))\n          ",
    params: ["<list>"],
  },
  shell_all_pending_items: {
    sql: "\n            SELECT i.thread_id, i.payload_json\n            FROM orchestration_v2_projection_turn_items i\n              -- Pin the partial pending index. The wider compaction lookup index\n              -- from migration 060 otherwise wins the plan and walks every\n              -- historical tool item of each thread instead of the pending few.\n              -- SQLite has no index solution for an empty id list, so it is unpinned.\n              INDEXED BY orchestration_v2_projection_turn_items_shell_pending_idx\n            LEFT JOIN orchestration_v2_projection_runs r\n              ON r.run_id = i.run_id\n            WHERE i.type IN ('command_execution', 'dynamic_tool', 'subagent')\n              AND i.status NOT IN ('completed', 'interrupted', 'failed', 'cancelled')\n              AND (i.run_id IS NULL OR r.status <> 'rolled_back')\n              AND i.thread_id IN (SELECT value FROM json_each(?))\n          ",
    params: ["<list>"],
  },
  shell_ids_all: {
    sql: "\n            SELECT t.thread_id\n            FROM orchestration_v2_projection_threads t\n            WHERE t.deleted_at IS NULL\n            ORDER BY t.updated_at ASC, t.thread_id ASC\n          ",
    params: [],
  },
  shell_page_all: {
    sql: "\n            SELECT\n              t.thread_id,\n              t.payload_json,\n              (\n                SELECT json_set(json_extract(r.payload_json, '$.modelSelection'), '$.instanceId', r.provider_instance_id)\n                FROM orchestration_v2_projection_runs r\n                WHERE r.thread_id = t.thread_id AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')\n                  AND COALESCE(json_extract(r.payload_json, '$.queueHeld'), 0) = 0\n                ORDER BY CASE WHEN r.status = 'queued' THEN 1 ELSE 0 END, r.ordinal DESC LIMIT 1\n              ) AS running_model_json,\n              COALESCE(\n                -- Mirrors limitFallbackPairing's pre-switch origin, which comes first: the model\n                -- the usage pre-switch moved the idle thread off, until it goes back or a pick\n                -- clears it. A pick clears it at write time, so it is newer than any continuation.\n                (\n                  SELECT json_object('original', json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection'), 'source', 'preswitch')\n                  WHERE json_type(t.payload_json, '$.limitPreswitchFrom.modelSelection') = 'object'\n                    AND NOT (\n                      json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                ),\n                (\n                  SELECT json_object('original', json_extract(stopped.payload_json, '$.modelSelection'))\n                  FROM orchestration_v2_projection_messages continuation\n                  JOIN orchestration_v2_projection_runs stopped\n                    ON stopped.thread_id = t.thread_id\n                    AND substr(continuation.message_id, -length(stopped.run_id) - 1) = ':' || stopped.run_id\n                  LEFT JOIN orchestration_v2_projection_runs resumed\n                    ON resumed.run_id = continuation.run_id\n                  WHERE continuation.thread_id = t.thread_id\n                    AND continuation.message_id = (\n                      SELECT m.message_id FROM orchestration_v2_projection_messages m\n                      WHERE m.thread_id = t.thread_id\n                        AND (m.message_id LIKE 'limit-fallback:%' OR m.message_id LIKE 'provider-fallback:%')\n                      ORDER BY m.created_at DESC, m.message_id DESC LIMIT 1\n                    )\n                    AND continuation.message_id LIKE 'limit-fallback:%'\n                    -- Mirrors limitFallbackPairing: another provider, or another model on the\n                    -- same one; a bracketed variant ([1m]) is the same model.\n                    AND NOT (\n                      json_extract(stopped.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                    AND NOT EXISTS (\n                      SELECT 1 FROM orchestration_v2_projection_runs returned\n                      WHERE returned.thread_id = t.thread_id AND returned.ordinal > resumed.ordinal\n                        AND json_extract(returned.payload_json, '$.modelSelection.instanceId') = json_extract(stopped.payload_json, '$.modelSelection.instanceId')\n                        AND (CASE WHEN instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(returned.payload_json, '$.modelSelection.model'), 1, instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(returned.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END)\n                    )\n                  ORDER BY length(stopped.run_id) DESC LIMIT 1\n                ),\n                -- Mirrors launchFallbackPairing: a thread whose launch moved off a model with\n                -- no room stands in for it while it is not set on the original and no run has\n                -- gone there. A pick by hand clears launchFallbackFrom at write time.\n                (\n                  SELECT json_object('original', json_extract(t.payload_json, '$.launchFallbackFrom'), 'source', 'launch')\n                  WHERE json_type(t.payload_json, '$.launchFallbackFrom') = 'object'\n                    AND NOT (\n                      json_extract(t.payload_json, '$.launchFallbackFrom.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')\n                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)\n                    )\n                    AND NOT EXISTS (\n                      SELECT 1 FROM orchestration_v2_projection_runs launched\n                      WHERE launched.thread_id = t.thread_id\n                        AND json_extract(launched.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.launchFallbackFrom.instanceId')\n                        AND (CASE WHEN instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(launched.payload_json, '$.modelSelection.model'), 1, instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(launched.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END)\n                    )\n                )\n              ) AS fallback_pairing_json,\n              CASE\n                WHEN json_extract(t.payload_json, '$.forkedFrom.type') = 'run'\n                  THEN json_extract(t.payload_json, '$.forkedFrom.threadId')\n                ELSE NULL\n              END AS forked_from_run_source_thread_id,\n              presented.run_id AS latest_run_id,\n              presented.status AS latest_run_status,\n              presented.requested_at AS latest_run_requested_at,\n              json_extract(presented.payload_json, '$.startedAt') AS latest_run_started_at,\n              presented.completed_at AS latest_run_completed_at,\n              (\n                SELECT r.run_id\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running')\n                ORDER BY r.ordinal DESC, r.run_id DESC\n                LIMIT 1\n              ) AS active_run_id,\n              (\n                -- Mirrors activeRunActivityAt: the newer of the run's start and its newest item.\n                SELECT max(\n                  COALESCE(json_extract(r.payload_json, '$.startedAt'), r.requested_at),\n                  COALESCE(\n                    (\n                      SELECT MAX(item.updated_at)\n                      FROM orchestration_v2_projection_turn_items item\n                        INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                      WHERE item.thread_id = t.thread_id AND item.run_id = r.run_id\n                    ),\n                    ''\n                  )\n                )\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running')\n                ORDER BY r.ordinal DESC, r.run_id DESC\n                LIMIT 1\n              ) AS active_run_activity_at,\n              COALESCE(\n                (\n                  SELECT r.status\n                  FROM orchestration_v2_projection_runs r\n                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                  WHERE r.thread_id = t.thread_id\n                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  ORDER BY r.ordinal DESC, r.run_id DESC\n                  LIMIT 1\n                ),\n                -- Mirrors runlessSubagentActivity: a provider-native subagent's live runless root turn.\n                CASE\n                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'\n                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'\n                    AND EXISTS (\n      SELECT live.thread_id FROM orchestration_v2_projection_nodes live\n        INDEXED BY orchestration_v2_projection_nodes_active_root_idx\n      WHERE live.run_id IS NULL AND live.kind = 'root_turn'\n        AND live.status IN ('pending', 'running', 'waiting')\n     AND live.thread_id = t.thread_id)\n                  THEN (\n                    SELECT CASE\n                      WHEN n.status = 'pending' THEN 'starting'\n                      WHEN n.status IN ('running', 'waiting') THEN n.status\n                    END\n                    FROM orchestration_v2_projection_nodes n\n                    WHERE n.thread_id = t.thread_id\n                      AND n.kind = 'root_turn'\n                      AND n.run_id IS NULL\n                    ORDER BY n.started_at DESC, n.node_id DESC\n                    LIMIT 1\n                  )\n                END\n              ) AS activity_run_status,\n              COALESCE(\n                (\n                  -- Mirrors orchestrationV2RunWorkStartedAt.\n                  SELECT COALESCE(\n                    json_extract(r.payload_json, '$.workStartedAt'),\n                    json_extract(r.payload_json, '$.startedAt'),\n                    r.requested_at\n                  )\n                  FROM orchestration_v2_projection_runs r\n                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                  WHERE r.thread_id = t.thread_id\n                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  ORDER BY r.ordinal DESC, r.run_id DESC\n                  LIMIT 1\n                ),\n                -- The same root turn as activity_run_status, so status and start agree.\n                CASE\n                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'\n                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'\n                    AND EXISTS (\n      SELECT live.thread_id FROM orchestration_v2_projection_nodes live\n        INDEXED BY orchestration_v2_projection_nodes_active_root_idx\n      WHERE live.run_id IS NULL AND live.kind = 'root_turn'\n        AND live.status IN ('pending', 'running', 'waiting')\n     AND live.thread_id = t.thread_id)\n                  THEN (\n                    SELECT CASE\n                      WHEN n.status IN ('pending', 'running', 'waiting') THEN n.started_at\n                    END\n                    FROM orchestration_v2_projection_nodes n\n                    WHERE n.thread_id = t.thread_id\n                      AND n.kind = 'root_turn'\n                      AND n.run_id IS NULL\n                    ORDER BY n.started_at DESC, n.node_id DESC\n                    LIMIT 1\n                  )\n                END\n              ) AS activity_run_started_at,\n              (\n                SELECT json_extract(session.payload_json, '$.lastError')\n                -- Bindings first (CROSS JOIN pins the order): about one binding per thread.\n                -- Sessions first walked every session of the provider instance per thread.\n                FROM orchestration_v2_projection_provider_session_bindings binding\n                CROSS JOIN orchestration_v2_projection_provider_sessions session\n                  ON session.provider_session_id = binding.provider_session_id\n                WHERE binding.thread_id = t.thread_id\n                  AND session.provider_instance_id = t.provider_instance_id\n                ORDER BY session.updated_at DESC, session.provider_session_id DESC\n                LIMIT 1\n              ) AS last_error,\n              (\n                SELECT item.payload_json\n                FROM orchestration_v2_projection_turn_items item\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                INNER JOIN orchestration_v2_projection_runs r ON r.run_id = item.run_id\n                WHERE r.run_id = presented.run_id\n                  AND r.status = 'failed'\n                  AND item.thread_id = t.thread_id\n                  AND item.type = 'error' AND item.status = 'failed'\n                  AND item.node_id IS json_extract(r.payload_json, '$.rootNodeId')\n                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC\n                LIMIT 1\n              ) AS terminal_failure_payload_json,\n              blocked.run_id AS blocking_run_id,\n              blocked.requested_at AS blocking_run_requested_at,\n              json_extract(blocked.payload_json, '$.startedAt') AS blocking_run_started_at,\n              blocked.completed_at AS blocking_run_completed_at,\n              (\n                SELECT item.payload_json\n                FROM orchestration_v2_projection_turn_items item\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                WHERE item.thread_id = t.thread_id\n                  AND item.run_id = blocked.run_id\n                  AND item.type = 'error' AND item.status = 'failed'\n                  AND item.node_id IS json_extract(blocked.payload_json, '$.rootNodeId')\n                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC\n                LIMIT 1\n              ) AS blocking_failure_payload_json,\n              (\n                SELECT child.status FROM orchestration_v2_projection_subagents child\n                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'\n                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1\n              ) AS native_subagent_status,\n              (\n                SELECT child.completed_at FROM orchestration_v2_projection_subagents child\n                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'\n                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1\n              ) AS native_subagent_completed_at,\n              (\n                SELECT request.payload_json\n                FROM orchestration_v2_projection_runtime_requests request\n                WHERE request.thread_id = t.thread_id\n                  AND request.status = 'pending'\n                  AND (request.runtime_request_id NOT LIKE 'update-reopen%' OR NOT EXISTS (\n                    SELECT 1 FROM orchestration_v2_projection_runtime_requests answered\n                    WHERE answered.thread_id = request.thread_id AND answered.status = 'resolved'\n                      AND REPLACE(REPLACE(answered.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')\n                      AND (json_extract(answered.payload_json, '$.decision') IS NOT NULL AND json_extract(answered.payload_json, '$.decision') <> 'cancel'\n                        OR json_extract(answered.payload_json, '$.answers') NOT IN ('{}', 'null') AND json_extract(answered.payload_json, '$.answers') IS NOT NULL)\n                  ))\n                ORDER BY request.created_at DESC, request.runtime_request_id DESC\n                LIMIT 1\n              ) AS pending_request_payload_json,\n              (\n                -- The newest open ask_user or update-reopened card's questions,\n                -- for the row's words. Used only when its requestId is the\n                -- pending request above. Such a card has a node of its own, so\n                -- the node lookup reads one item, never a run's history.\n                SELECT json_object(\n                  'requestId', json_extract(question.payload_json, '$.requestId'),\n                  'questions', json(json_extract(question.payload_json, '$.questions'))\n                )\n                FROM orchestration_v2_projection_runtime_requests request\n                CROSS JOIN orchestration_v2_projection_turn_items question\n                  INDEXED BY orchestration_v2_projection_turn_items_node_ordinal_idx\n                  ON question.node_id = request.node_id\n                WHERE request.thread_id = t.thread_id\n                  AND request.status = 'pending'\n                  AND request.kind = 'user_input'\n                  AND (request.runtime_request_id LIKE 'ask-user:%'\n                    OR request.runtime_request_id LIKE 'update-reopen%')\n                  AND question.thread_id = t.thread_id\n                  AND question.type = 'user_input_request'\n                  AND json_extract(question.payload_json, '$.requestId') = request.runtime_request_id\n                ORDER BY request.created_at DESC, request.runtime_request_id DESC\n                LIMIT 1\n              ) AS pending_question_json,\n              (\n                SELECT secret.payload_json\n                -- Keep runs outermost so completed history is never scanned for a pending secret.\n                FROM orchestration_v2_projection_runs r\n                  INDEXED BY orchestration_v2_projection_runs_working_latest_idx\n                CROSS JOIN orchestration_v2_projection_turn_items secret\n                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx\n                WHERE r.thread_id = t.thread_id\n                  AND r.status IN ('preparing', 'starting', 'running', 'waiting')\n                  AND secret.thread_id = t.thread_id AND secret.run_id = r.run_id\n                  AND secret.type IN ('secret_request', 'access_request')\n                  AND secret.status = 'waiting'\n                ORDER BY secret.updated_at DESC, secret.turn_item_id DESC\n                LIMIT 1\n              ) AS pending_secret_request_payload_json,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'user'\n                ORDER BY message.updated_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_user_message_at,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'user'\n                  AND json_extract(message.payload_json, '$.createdBy') = 'user'\n                ORDER BY message.updated_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_user_authored_message_at,\n              (\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'assistant' AND message.streaming = 0\n                ORDER BY message.created_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_assistant_message_at,\n              (\n                -- The newest report since the carry began that has a Blockers\n                -- part: an open decision outlives later reports without one.\n                SELECT message.updated_at\n                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= '2026-12-10T00:00:00.000Z'                ORDER BY verdict.created_at DESC, verdict.message_id DESC\n                LIMIT 1\n              ) AS blocker_verdict_message_at,\n              (\n                SELECT json_extract(message.payload_json, '$.text')\n                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= '2026-12-10T00:00:00.000Z'                ORDER BY verdict.created_at DESC, verdict.message_id DESC\n                LIMIT 1\n              ) AS blocker_verdict_text,\n              (\n                SELECT json_extract(message.payload_json, '$.text')\n                FROM orchestration_v2_projection_messages message\n                WHERE message.thread_id = t.thread_id\n                  AND message.role = 'assistant' AND message.streaming = 0\n                ORDER BY message.created_at DESC, message.message_id DESC\n                LIMIT 1\n              ) AS latest_assistant_text,\n              EXISTS (\n                SELECT 1\n                FROM orchestration_v2_projection_plans plan\n                WHERE plan.thread_id = t.thread_id\n                  AND plan.kind = 'proposed_plan'\n                  AND plan.status = 'active'\n              ) AS has_actionable_proposed_plan,\n              -- The newest run's todo list, matching latestTodoPlan; within a run the\n              -- first-inserted row order (kept across updates) breaks the tie.\n              (\n                SELECT plan.payload_json\n                FROM orchestration_v2_projection_plans plan\n                LEFT JOIN orchestration_v2_projection_runs plan_run\n                  ON plan_run.run_id = plan.run_id\n                WHERE plan.thread_id = t.thread_id\n                  AND plan.kind = 'todo_list'\n                ORDER BY COALESCE(plan_run.ordinal, -1) DESC, plan.rowid DESC\n                LIMIT 1\n              ) AS latest_todo_plan_json,\n              -- Count per run on the covering (thread_id, run_id) index, then\n              -- look up each run once, instead of one run lookup per item.\n              (\n                SELECT COALESCE(SUM(per_run.item_count), 0)\n                FROM (\n                  SELECT i.run_id, COUNT(*) AS item_count\n                  FROM orchestration_v2_projection_turn_items i\n                  WHERE i.thread_id = t.thread_id\n                  GROUP BY i.run_id\n                ) per_run\n                LEFT JOIN orchestration_v2_projection_runs r\n                  ON r.run_id = per_run.run_id\n                WHERE per_run.run_id IS NULL OR r.status <> 'rolled_back'\n              ) AS item_count,\n              (\n                SELECT COUNT(*)\n                FROM orchestration_v2_projection_turn_items i\n                WHERE i.thread_id = t.thread_id\n                  AND i.run_id IS NULL\n              ) AS runless_item_count,\n              -- Queued messages in a held queue, matching heldQueuedRunCount.\n              (\n                SELECT COUNT(*)\n                FROM orchestration_v2_projection_runs held\n                WHERE held.thread_id = t.thread_id\n                  AND held.status = 'queued'\n                  AND json_extract(held.payload_json, '$.queueHeld') IS 1\n              ) AS held_queued_count,\n              -- Mirrors lostBackgroundWorkLabels: the newest run's lost work while no\n              -- run is queued (held or not) or active, so presented is the newest run.\n              CASE\n                WHEN instr(presented.payload_json, '\"restartCancelledBackgroundWork\"') > 0\n                  AND NOT EXISTS (\n                    SELECT 1 FROM orchestration_v2_projection_runs busy\n                    WHERE busy.thread_id = t.thread_id\n                      AND busy.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')\n                  )\n                THEN json_extract(presented.payload_json, '$.restartCancelledBackgroundWork')\n              END AS lost_background_work_json\n            FROM orchestration_v2_projection_threads t\n            -- The newest run not waiting in a held queue, matching latestUnheldRun.\n            LEFT JOIN orchestration_v2_projection_runs presented ON presented.run_id = (\n              SELECT candidate.run_id\n              FROM orchestration_v2_projection_runs candidate\n              WHERE candidate.thread_id = t.thread_id\n                AND NOT (\n                  candidate.status = 'queued'\n                  AND json_extract(candidate.payload_json, '$.queueHeld') IS 1\n                )\n              ORDER BY candidate.ordinal DESC, candidate.run_id DESC\n              LIMIT 1\n            )\n            LEFT JOIN orchestration_v2_projection_runs blocked ON blocked.run_id = (\n              SELECT candidate.run_id\n              FROM orchestration_v2_projection_runs candidate\n              WHERE candidate.thread_id = t.thread_id\n                AND candidate.status <> 'queued'\n                AND NOT (\n                  candidate.status = 'cancelled'\n                  AND json_extract(candidate.payload_json, '$.startedAt') IS NULL\n                )\n              -- latestExecutedRun: the run that ended last (runRanAfter).\n              ORDER BY candidate.completed_at IS NULL DESC, candidate.completed_at DESC,\n                candidate.ordinal DESC, candidate.run_id DESC\n              LIMIT 1\n            ) AND blocked.status = 'failed'\n            WHERE t.deleted_at IS NULL AND t.thread_id IN (SELECT value FROM json_each(?))\n            ORDER BY t.updated_at ASC, t.thread_id ASC\n          ",
    params: ["<list>"],
  },
  resume_latest: {
    sql: "\n      SELECT MAX(sequence) AS sequence\n      FROM orchestration_events\n      INDEXED BY idx_orchestration_events_agent_stream_sequence\n      WHERE application_event_version = 2\n        AND aggregate_kind = 'thread'\n        AND stream_id = ?\n    ",
    params: ["<threadId>"],
  },
  resume_thread_compacted: {
    sql: "\n        SELECT EXISTS (\n          SELECT 1 FROM orchestration_v2_thread_history_compactions\n          WHERE thread_id = ?\n            AND through_sequence > ?\n        ) AS compacted\n      ",
    params: ["<threadId>", "<after>"],
  },
  resume_replay_stats: {
    sql: "\n      SELECT\n        COUNT(*) AS \"eventCount\",\n        COALESCE(SUM(octet_length(payload_json)), 0) AS \"rawPayloadBytes\",\n        COALESCE(MAX(event_type = 'thread.created'), 0) AS \"hasCreateEvent\"\n      FROM (\n        SELECT CASE\n    WHEN orchestration_events.event_type IN ('subagent.updated', 'turn-item.updated')\n      AND json_type(orchestration_events.payload_json, '$.promptSequence') = 'integer'\n    THEN json_set(\n      json_remove(orchestration_events.payload_json, '$.promptSequence'), '$.prompt',\n      (SELECT json_extract(anchor.payload_json, '$.prompt')\n       FROM orchestration_events AS anchor\n       WHERE anchor.sequence = json_extract(orchestration_events.payload_json, '$.promptSequence'))\n    )\n    ELSE orchestration_events.payload_json END AS payload_json, event_type\n        FROM orchestration_events\n        WHERE aggregate_kind = 'thread'\n          AND stream_id = ?\n          AND application_event_version = 2\n          AND sequence > ?\n          AND sequence <= ?\n        ORDER BY sequence ASC\n        LIMIT ?\n      )\n    ",
    params: ["<threadId>", "<after>", "<latest>", 129],
  },
  resume_read_events: {
    sql: "\n      SELECT\n        sequence,\n        event_id,\n        command_id,\n        aggregate_kind,\n        stream_id,\n        event_type,\n        occurred_at,\n        CASE\n    WHEN orchestration_events.event_type IN ('subagent.updated', 'turn-item.updated')\n      AND json_type(orchestration_events.payload_json, '$.promptSequence') = 'integer'\n    THEN json_set(\n      json_remove(orchestration_events.payload_json, '$.promptSequence'), '$.prompt',\n      (SELECT json_extract(anchor.payload_json, '$.prompt')\n       FROM orchestration_events AS anchor\n       WHERE anchor.sequence = json_extract(orchestration_events.payload_json, '$.promptSequence'))\n    )\n    ELSE orchestration_events.payload_json END AS payload_json,\n        metadata_json,\n        application_event_version,\n        causation_event_id,\n        correlation_id\n      FROM orchestration_events\n      \n      WHERE sequence > ?\n        AND sequence <= ?\n        AND (\n          application_event_version = 2 AND aggregate_kind = 'thread'\n        )\n        AND stream_id = ?\n      ORDER BY sequence ASC\n      LIMIT ?\n    ",
    params: ["<after>", "<latest>", "<threadId>", 129],
  },
  resume_history_compacted: {
    sql: "\n      SELECT EXISTS (\n        SELECT 1 FROM orchestration_v2_thread_history_compactions\n        WHERE through_sequence > ?\n      ) AS compacted\n    ",
    params: ["<after>"],
  },
  timeline_index: {
    sql: "SELECT turn_item_id, run_id, node_id, type,\n          CASE WHEN type = 'user_message' THEN json_extract(payload_json, '$.inputIntent') END AS input_intent\n        FROM orchestration_v2_projection_turn_items WHERE thread_id = ?\n        ORDER BY ordinal ASC, turn_item_id ASC",
    params: ["<threadId>"],
  },
  full_turn_items: {
    sql: "\n                SELECT payload_json\n                FROM orchestration_v2_projection_turn_items\n                \n                WHERE thread_id = ?\n                  \n                  \n                  \n                  \n                ORDER BY ordinal ASC, turn_item_id ASC\n              ",
    params: ["<threadId>"],
  },
  full_nodes: {
    sql: "\n            SELECT payload_json\n            FROM orchestration_v2_projection_nodes\n            WHERE thread_id = ?\n            ORDER BY COALESCE(started_at, ''), node_id ASC\n          ",
    params: ["<threadId>"],
  },
  search_exact: {
    sql: "\n      WITH candidate AS (\n        SELECT\n          threads.thread_id,\n          threads.project_id,\n          messages.role,\n          json_extract(messages.payload_json, '$.text') AS match_text,\n          messages.created_at AS message_created_at,\n          messages.message_id,\n          threads.updated_at AS thread_updated_at\n        FROM orchestration_v2_projection_messages AS messages\n        INNER JOIN orchestration_v2_projection_threads AS threads\n          ON threads.thread_id = messages.thread_id\n        INNER JOIN projection_projects AS projects\n          ON projects.project_id = threads.project_id\n        WHERE threads.deleted_at IS NULL\n          AND threads.archived_at IS NULL\n          AND projects.deleted_at IS NULL\n          AND messages.streaming = 0\n          AND messages.role IN ('user', 'assistant')\n          AND 1 = 1\n          AND json_extract(messages.payload_json, '$.text') LIKE ? ESCAPE '!'\n      ),\n      ranked AS (\n        SELECT\n          thread_id,\n          project_id,\n          role AS source,\n          match_text,\n          message_created_at,\n          CASE role WHEN 'user' THEN 0 ELSE 1 END AS match_rank,\n          thread_updated_at,\n          ROW_NUMBER() OVER (\n            PARTITION BY thread_id\n            ORDER BY\n              CASE role WHEN 'user' THEN 0 ELSE 1 END ASC,\n              message_created_at DESC,\n              message_id ASC\n          ) AS thread_match_rank\n        FROM candidate\n      )\n      SELECT\n        thread_id AS \"threadId\",\n        project_id AS \"projectId\",\n        source,\n        match_text AS \"matchText\",\n        message_created_at AS \"messageCreatedAt\"\n      FROM ranked\n      WHERE thread_match_rank = 1\n      ORDER BY match_rank ASC, thread_updated_at DESC, thread_id ASC\n      LIMIT ?\n    ",
    params: ["%zzqxv nonexistent%", 50],
  },
  search_meaning: {
    sql: "\n        SELECT\n          thread_id AS \"threadId\",\n          project_id AS \"projectId\",\n          title,\n          role AS source,\n          match_text AS \"matchText\",\n          message_created_at AS \"messageCreatedAt\"\n        FROM (\n          SELECT candidate.*, ((CASE WHEN match_text LIKE ? ESCAPE '!' THEN 1 ELSE 0 END) + (CASE WHEN match_text LIKE ? ESCAPE '!' THEN 1 ELSE 0 END)) AS hits, (role = 'user') AS in_window\n          FROM (\n            SELECT\n              threads.thread_id,\n              threads.project_id,\n              threads.title,\n              messages.role,\n              substr(json_extract(messages.payload_json, '$.text'), 1, ?) AS match_text,\n              messages.created_at AS message_created_at,\n              messages.message_id\n            FROM orchestration_v2_projection_messages AS messages\n            INNER JOIN orchestration_v2_projection_threads AS threads\n              ON threads.thread_id = messages.thread_id\n            INNER JOIN projection_projects AS projects\n              ON projects.project_id = threads.project_id\n            WHERE threads.deleted_at IS NULL\n              AND threads.archived_at IS NULL\n              AND projects.deleted_at IS NULL\n              AND messages.streaming = 0\n              AND messages.role IN ('user', 'assistant')\n              AND 1 = 1\n            LIMIT -1\n          ) AS candidate\n          LIMIT -1\n        )\n        WHERE hits > 0\n        ORDER BY in_window DESC, hits DESC, message_created_at DESC, message_id ASC\n        LIMIT ?\n      ",
    params: ["%zzqxv%", "%nonexistent%", 4000, 2000],
  },
};

// ---------------------------------------------------------------------------
// Transcribed statements.
const MAINT_CANDIDATE_TYPES = [
  "thread.archived",
  "thread.unarchived",
  "thread.settled",
  "thread.unsettled",
  "thread.snoozed",
  "thread.unsnoozed",
  "thread.pinned",
  "thread.auto-settle-set",
  "thread.unpinned",
  "thread.pin-reordered",
  "thread.active-reordered",
  "thread.metadata-updated",
  "thread.pull-request-synced",
  "thread.runtime-mode-updated",
  "thread.interaction-mode-updated",
  "thread.model-selection-updated",
  "thread.provider-switched",
  "thread.visited",
  "thread.marked-unread",
  "message.updated",
  "node.updated",
  "turn-item.updated",
  "provider-turn.updated",
];
const inList = (xs) => `(${xs.map(() => "?").join(", ")})`;
// apps/server/src/orchestration-v2/ProjectionMaintenance.ts selectColumns
const MAINT_SELECT_COLUMNS = `
          event.sequence,
          event.application_event_version,
          event.aggregate_kind,
          event.stream_id,
          event.event_type,
          CASE
            WHEN event.application_event_version = 2
              AND event.event_type IN ('message.updated', 'node.updated')
            THEN json_extract(event.payload_json, '$.id')
            WHEN event.application_event_version = 2
              AND event.event_type = 'turn-item.updated'
              AND event.command_id IS NULL
              AND json_extract(event.payload_json, '$.type') <> 'subagent'
            THEN json_extract(event.payload_json, '$.id')
            WHEN event.application_event_version = 2
              AND event.event_type = 'provider-turn.updated'
              AND event.command_id IS NULL
            THEN json_extract(event.payload_json, '$.id')
            ELSE NULL
          END AS entity_id,
          CASE
            WHEN event.application_event_version = 2
              AND event.event_type = 'provider-turn.updated'
            THEN json_type(event.payload_json, '$.tokenUsage') IS NOT NULL
              AND json_type(event.payload_json, '$.tokenUsage') <> 'null'
            ELSE 0
          END AS has_token_usage,
          CASE
            WHEN event.application_event_version = 1
              OR event.event_type IN ${inList(MAINT_CANDIDATE_TYPES)}
            THEN length(event.payload_json) + length(event.metadata_json)
            ELSE 0
          END AS stored_chars,
          CASE
            WHEN event.application_event_version = 1 AND event.aggregate_kind = 'thread'
            THEN EXISTS (
              SELECT 1 FROM orchestration_v2_legacy_imports AS legacy_import
              WHERE legacy_import.thread_id = event.stream_id
                AND legacy_import.transcript_imported_at IS NOT NULL
            )
            ELSE 0
          END AS imported_legacy_thread`;
const TRANSCRIBED = {
  // apps/server/src/project/threadActivity.ts:183-197 (first page, before = MAX_SAFE_INTEGER)
  thread_activity_page: {
    sql: `
          WITH events AS MATERIALIZED (
            SELECT sequence, CASE WHEN event_type = 'run.updated'
              AND json_extract(payload_json, '$.status') = 'running'
              AND json_extract(payload_json, '$.startedAt') = occurred_at
              THEN payload_json END AS start
            FROM orchestration_events
            WHERE aggregate_kind = 'thread' AND application_event_version = 2
              AND stream_id = ? AND sequence < ?
            ORDER BY sequence DESC LIMIT 1024
          )
          SELECT sequence, json_extract(start, '$.activeAttemptId') AS attempt,
            json_extract(start, '$.modelSelection.model') AS model,
            coalesce(json_extract(start, '$.startMessageId'), json_extract(start, '$.userMessageId')) AS "messageId"
          FROM events WHERE start IS NOT NULL OR sequence = (SELECT min(sequence) FROM events)
        `,
    params: ["<threadId>", Number.MAX_SAFE_INTEGER],
  },
  // apps/server/src/project/ThreadIncrementProgressService.ts:496-520 (specs = 1, through = max)
  progress_newest_file_changes: {
    sql: `
      SELECT item.ordinal AS ordinal, item.status AS status, item.updated_at AS "updatedAt",
        json_extract(item.payload_json, '$.fileName') AS "fileName",
        (
          SELECT json_group_array(json_array(
            json_extract(change.value, '$.path'),
            json_extract(change.value, '$.oldPath')
          ))
          FROM json_each(item.payload_json, '$.changes') change
        ) AS paths
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ? AND item.type = 'file_change'
        AND +item.ordinal <= ?
        AND +item.ordinal >= (
          SELECT MIN(ordinal) FROM (
            SELECT ordinal FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ? AND type = 'file_change'
            ORDER BY +ordinal DESC LIMIT ?
          )
        )
        AND (
          ? = 0 OR item.status <> 'completed'
          OR instr(item.payload_json, '.specweave') > 0
        )
      ORDER BY +item.ordinal
    `,
    params: ["<threadId>", Number.MAX_SAFE_INTEGER, "<threadId>", 1000, 1],
  },
  // apps/server/src/orchestration-v2/ThreadHistoryRetention.ts:464-472
  retention_stream_ends: {
    sql: `
          SELECT MAX(sequence) AS newest, COUNT(*) AS total
          FROM orchestration_events INDEXED BY idx_orchestration_events_agent_stream_sequence
          WHERE application_event_version = 2
            AND aggregate_kind = 'thread'
            AND stream_id = ?
        `,
    params: ["<threadId>"],
  },
  // ThreadHistoryRetention.ts:505-517 (first batch; kept = newest only)
  retention_delete_page: {
    sql: `
            SELECT sequence, octet_length(payload_json) AS bytes
            FROM orchestration_events INDEXED BY idx_orchestration_events_agent_stream_sequence
            WHERE application_event_version = 2
              AND aggregate_kind = 'thread'
              AND stream_id = ?
              AND sequence > ?
              AND sequence < ?
              AND sequence <= ?
              AND sequence NOT IN (?)
            ORDER BY sequence
            LIMIT ?
          `,
    params: ["<threadId>", 0, "<latest>", "<latest>", "<latest>", 100],
  },
  // ProjectionMaintenance.ts readStreamPage (first page, page size COMPACTION_PAGE_SIZE = 100)
  maint_stream_page: {
    sql: `
            SELECT ${MAINT_SELECT_COLUMNS}
            FROM orchestration_events AS event INDEXED BY idx_orch_events_stream_sequence
            WHERE event.aggregate_kind = 'thread'
              AND event.stream_id = ?
              AND event.sequence <= ?
            ORDER BY event.sequence DESC
            LIMIT ?
          `,
    params: ["<threadId>", Number.MAX_SAFE_INTEGER, 100],
    extraParams: MAINT_CANDIDATE_TYPES,
    extraAt: 0,
  },
};
// Global maintenance passes, run page by page like the server does.
const MAINT_GLOBAL_PAGE = `
            SELECT ${MAINT_SELECT_COLUMNS}
            FROM orchestration_events AS event
            WHERE event.sequence <= ?
            ORDER BY event.sequence DESC
            LIMIT ?
          `;
// apps/server/src/orchestration-v2/TurnItemBodyRecap.ts:264-300
const RECAP_CANDIDATES = `
        SELECT
          item.rowid AS row_id,
          item.turn_item_id,
          item.updated_at,
          octet_length(item.payload_json) AS bytes
        FROM orchestration_v2_projection_turn_items AS item
        LEFT JOIN orchestration_v2_projection_threads AS thread
          ON thread.thread_id = item.thread_id
        WHERE item.rowid > ?
          AND item.rowid <= ?
          AND item.type IN (?, ?)
          AND item.status IN (?, ?, ?, ?)
          AND octet_length(item.payload_json) > CASE item.type
            WHEN 'command_execution' THEN ?
            ELSE ?
          END
          AND item.updated_at < ?
          AND (
            thread.thread_id IS NULL
            OR CASE
              WHEN json_valid(thread.payload_json) THEN (
                json_type(thread.payload_json, '$.execution') = 'object'
                OR json_extract(thread.payload_json, '$.movedTo.kind') = 'handoff'
                OR json_extract(thread.payload_json, '$.movedFrom.kind') = 'handoff'
              ) IS NOT 1
              ELSE 0
            END
          )
          -- CASE keeps a malformed row from failing the whole window.
          AND CASE
            WHEN json_valid(item.payload_json) THEN json_type(item.payload_json, '$.bodyCut') IS NULL
            ELSE 0
          END
        ORDER BY item.rowid
        LIMIT ?
      `;

// ---------------------------------------------------------------------------
// Candidate rewrites, each compared with its baseline by output hash.
// The window statement params, in order of the `?` in the captured SQL:
//  0 thread, 1 thread, 2 anchor, 3-5 requiredRun, 6 userTurnLimit, 7 maxRawTurns+2,
//  8-9 userTurnLimit+2, 10 maxRawTurns+2, 11 maxTurnItems+1, 12 rowLimit,
//  13 boundLongTurns?0:1, 14 maxTurnItems, 15 turnRowLimit, 16 rowLimit, 17 thread,
//  18 thread, 19 anchor, 20 requiredRun, 21 boundLongTurns?1:0, 22 anchor,
//  23 requiredRun, 24 maxTurnItems
const WINDOW_VARIANTS = {
  open_bounded: { userTurnLimit: 10, rowLimit: 77, boundLongTurns: true },
  open_whole_turns: { userTurnLimit: 10, rowLimit: 77, boundLongTurns: false },
  older_anchor: { userTurnLimit: 20, rowLimit: 77, boundLongTurns: true, anchor: true },
  suppressed: { userTurnLimit: 10, rowLimit: 0, boundLongTurns: true },
  required_run: { userTurnLimit: 10, rowLimit: 77, boundLongTurns: true, requiredRun: true },
};
const windowParams = (v, ctx) => {
  const anchor = v.anchor ? ctx.anchorItemId : null;
  const req = v.requiredRun ? ctx.requiredRunId : null;
  const t = ctx.threadId;
  return [
    t,
    t,
    anchor,
    req,
    req,
    req,
    v.userTurnLimit,
    152,
    v.userTurnLimit + 2,
    v.userTurnLimit + 2,
    152,
    501,
    v.rowLimit,
    v.boundLongTurns ? 0 : 1,
    500,
    502,
    v.rowLimit,
    t,
    t,
    anchor,
    req,
    v.boundLongTurns ? 1 : 0,
    anchor,
    req,
    500,
  ];
};
const replaceOnce = (text, from, to) => {
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + 1) >= 0)
    throw new Error(`replaceOnce: ${from.slice(0, 60)} matched ${at < 0 ? 0 : "2+"} times`);
  return text.slice(0, at) + to + text.slice(at + from.length);
};
const BASE_WINDOW = CAPTURED.window_cte.sql;
const eligibleStart = BASE_WINDOW.indexOf("WITH eligible AS NOT MATERIALIZED (");
const eligibleEnd = BASE_WINDOW.indexOf("), turn_anchors AS (");
const ELIGIBLE_BODY = BASE_WINDOW.slice(
  eligibleStart + "WITH eligible AS NOT MATERIALIZED (".length,
  eligibleEnd,
);

// (1a) Turn anchors from user messages only: the anchor walk reads the thread's
// user_message rows through (thread_id, type, ...) instead of every item of the
// thread through (thread_id, ordinal) with a table lookup per item.
const userEligibleBody = replaceOnce(
  replaceOnce(
    ELIGIBLE_BODY,
    "FROM orchestration_v2_projection_turn_items AS item\n",
    "FROM orchestration_v2_projection_turn_items AS item INDEXED BY project_context_compaction_lookup\n",
  ),
  "WHERE item.thread_id = ?\n",
  "WHERE item.thread_id = ?\n                    AND item.type = 'user_message'\n",
);
const withUserAnchors = (sql) =>
  replaceOnce(
    replaceOnce(
      sql,
      "), turn_anchors AS (",
      `), user_eligible AS NOT MATERIALIZED (${userEligibleBody}), turn_anchors AS (`,
    ),
    "SELECT ordinal, payload_json\n                  FROM eligible\n                  WHERE type = 'user_message'",
    "SELECT ordinal, payload_json\n                  FROM user_eligible\n                  WHERE type = 'user_message'",
  );
const userAnchorParams = (p) => [...p.slice(0, 6), ...p.slice(0, 6), ...p.slice(6)];

// (1b) Pending cards: start from the thread's pending requests (usually none)
// instead of reading the requestId of every approval and input card.
const withPendingFirst = (sql) =>
  replaceOnce(
    sql,
    "FROM orchestration_v2_projection_runtime_requests AS pending\n                  INNER JOIN orchestration_v2_projection_turn_items AS card",
    "FROM orchestration_v2_projection_runtime_requests AS pending\n                  CROSS JOIN orchestration_v2_projection_turn_items AS card",
  );

// (1c) Check the run status before parsing a user message's payload.
const withStatusFirst = (sql) =>
  sql
    .split(
      "AND json_extract(item.payload_json, '$.inputIntent') = 'queued_turn'\n                          AND run.status IS 'cancelled'",
    )
    .join(
      "AND run.status IS 'cancelled'\n                          AND json_extract(item.payload_json, '$.inputIntent') = 'queued_turn'",
    );

// (1d) As (1a), but the user-message walk reads only keys (rowid, ordinal: the
// row's first page, never the payload's overflow chain), sorts them, and reads
// payloads newest first until the anchor LIMIT is reached.
const userKeysBody = replaceOnce(
  withStatusFirst(userEligibleBody),
  "SELECT item.payload_json, item.ordinal, item.turn_item_id,\n                    item.run_id, item.node_id, item.type\n",
  "SELECT item.rowid AS rid, item.ordinal\n",
);
const withUserKeys = (sql) =>
  replaceOnce(
    replaceOnce(
      sql,
      "), turn_anchors AS (",
      `), user_keys AS MATERIALIZED (${userKeysBody}), turn_anchors AS (`,
    ),
    "SELECT ordinal, payload_json\n                  FROM eligible\n                  WHERE type = 'user_message'\n                    AND json_extract(payload_json, '$.inputIntent') IN ('turn_start', 'queued_turn')",
    "SELECT keyed.ordinal AS ordinal, anchor.payload_json AS payload_json\n                  FROM (SELECT rid, ordinal FROM user_keys ORDER BY ordinal DESC LIMIT -1) AS keyed\n                  JOIN orchestration_v2_projection_turn_items AS anchor ON anchor.rowid = keyed.rid\n                  WHERE json_extract(anchor.payload_json, '$.inputIntent') IN ('turn_start', 'queued_turn')",
  );
// (1e) Keep the newest-first walk over (thread_id, ordinal), but skip any item
// that is not a user message using the rowid alone, which the index holds, so
// non-user items never load their table row. The user rowid set comes from
// (thread_id, type, ...) without touching the table.
const withUserRowidFilter = (sql) =>
  replaceOnce(
    replaceOnce(
      sql,
      "SELECT item.payload_json, item.ordinal, item.turn_item_id,\n                    item.run_id, item.node_id, item.type\n",
      "SELECT item.payload_json, item.ordinal, item.turn_item_id,\n                    item.run_id, item.node_id, item.type, item.rowid AS row_id\n",
    ),
    "SELECT ordinal, payload_json\n                  FROM eligible\n                  WHERE type = 'user_message'\n",
    "SELECT ordinal, payload_json\n                  FROM eligible\n                  WHERE row_id IN (\n                    SELECT rowid FROM orchestration_v2_projection_turn_items INDEXED BY project_context_compaction_lookup\n                    WHERE thread_id = ? AND type = 'user_message'\n                  )\n                    AND type = 'user_message'\n",
  );
// the new ? sits after the 6 eligible params
const rowidFilterParams = (p) => [...p.slice(0, 6), p[0], ...p.slice(6)];
// (5) Measure-only: what a partial index on user_message rows (a migration) buys.
// Only runs on a clone where tools/partial-index.mjs created the index.
const withPartialIndex = (sql) =>
  withUserAnchors(sql).replace(
    "INDEXED BY project_context_compaction_lookup\n",
    "INDEXED BY bench_turn_items_user_message_idx\n",
  );
const WINDOW_REWRITES = {
  user_rowid_filter: { sql: withUserRowidFilter(BASE_WINDOW), params: rowidFilterParams },
  user_keys: { sql: withUserKeys(BASE_WINDOW), params: userAnchorParams },
  user_keys_pending_first: {
    sql: withPendingFirst(withUserKeys(BASE_WINDOW)),
    params: userAnchorParams,
  },
  user_anchors: { sql: withUserAnchors(BASE_WINDOW), params: userAnchorParams },
  pending_first: { sql: withPendingFirst(BASE_WINDOW), params: (p) => p },
  status_first: { sql: withStatusFirst(BASE_WINDOW), params: (p) => p },
  combined: {
    sql: withStatusFirst(withPendingFirst(withUserAnchors(BASE_WINDOW))),
    params: userAnchorParams,
  },
};
if (withStatusFirst(BASE_WINDOW) === BASE_WINDOW) throw new Error("status_first did not apply");

const CANDIDATES = {};
const HAS_PARTIAL_INDEX = (() => {
  try {
    const d = new NodeSqlite.DatabaseSync(DB, { readOnly: true });
    const r = d
      .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'bench_turn_items_user_message_idx'")
      .get();
    d.close();
    return !!r;
  } catch {
    return false;
  }
})();
if (HAS_PARTIAL_INDEX)
  WINDOW_REWRITES.partial_index = { sql: withPartialIndex(BASE_WINDOW), params: userAnchorParams };
for (const [vname, v] of Object.entries(WINDOW_VARIANTS)) {
  const baseId = `window__${vname}`;
  CANDIDATES[baseId] = { sql: BASE_WINDOW, params: (ctx) => windowParams(v, ctx), baseline: null };
  for (const [rname, r] of Object.entries(WINDOW_REWRITES)) {
    CANDIDATES[`window_${rname}__${vname}`] = {
      sql: r.sql,
      params: (ctx) => r.params(windowParams(v, ctx)),
      baseline: baseId,
    };
  }
}
// (2) Shell count alone, and a single-pass variant that derives runless_item_count
// from the same per-run grouping.
const SHELL_COUNT_BASE = `
  SELECT
    (
      SELECT COALESCE(SUM(per_run.item_count), 0)
      FROM (
        SELECT i.run_id, COUNT(*) AS item_count
        FROM orchestration_v2_projection_turn_items i
        WHERE i.thread_id = ?
        GROUP BY i.run_id
      ) per_run
      LEFT JOIN orchestration_v2_projection_runs r
        ON r.run_id = per_run.run_id
      WHERE per_run.run_id IS NULL OR r.status <> 'rolled_back'
    ) AS item_count,
    (
      SELECT COUNT(*)
      FROM orchestration_v2_projection_turn_items i
      WHERE i.thread_id = ?
        AND i.run_id IS NULL
    ) AS runless_item_count`;
const SHELL_COUNT_ONE_PASS = `
  SELECT COALESCE(SUM(CASE WHEN per_run.run_id IS NULL OR r.status <> 'rolled_back' THEN per_run.item_count END), 0) AS item_count,
    COALESCE(SUM(CASE WHEN per_run.run_id IS NULL THEN per_run.item_count END), 0) AS runless_item_count
  FROM (
    SELECT i.run_id, COUNT(*) AS item_count
    FROM orchestration_v2_projection_turn_items i INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx
    WHERE i.thread_id = ?
    GROUP BY i.run_id
  ) per_run
  LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = per_run.run_id`;
CANDIDATES.shell_count = {
  sql: SHELL_COUNT_BASE,
  params: (ctx) => [ctx.threadId, ctx.threadId],
  baseline: null,
};
CANDIDATES.shell_count_one_pass = {
  sql: SHELL_COUNT_ONE_PASS,
  params: (ctx) => [ctx.threadId],
  baseline: "shell_count",
};

// ---------------------------------------------------------------------------
const pickThreads = (db) => {
  const rows = db
    .prepare(`
    SELECT t.thread_id, (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items i WHERE i.thread_id = t.thread_id) AS n
    FROM orchestration_v2_projection_threads t WHERE t.deleted_at IS NULL ORDER BY n DESC, t.thread_id`)
    .all();
  const nonEmpty = rows.filter((r) => r.n > 0);
  const mid = Math.floor(nonEmpty.length / 2);
  const pending = db
    .prepare(`
    SELECT DISTINCT r.thread_id,
      (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items i WHERE i.thread_id = r.thread_id) AS n
    FROM orchestration_v2_projection_runtime_requests r
    JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id AND t.deleted_at IS NULL
    WHERE r.status = 'pending'`)
    .all();
  const cards = db
    .prepare(`
    SELECT c.thread_id, (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items i WHERE i.thread_id = c.thread_id) AS n
    FROM (SELECT thread_id, COUNT(*) AS k FROM orchestration_v2_projection_turn_items INDEXED BY project_context_compaction_lookup
          WHERE type IN ('user_input_request', 'approval_request') GROUP BY thread_id ORDER BY k DESC, thread_id LIMIT 2) AS c
    JOIN orchestration_v2_projection_threads t ON t.thread_id = c.thread_id AND t.deleted_at IS NULL`)
    .all();
  return [
    ...cards.map((t) => ({ ...t, group: "most-cards" })),
    ...nonEmpty.slice(0, 5).map((t) => ({ ...t, group: "largest" })),
    ...nonEmpty.slice(mid - 2, mid + 3).map((t) => ({ ...t, group: "median" })),
    ...pending.map((t) => ({ ...t, group: "pending-request" })),
  ];
};

const latestSeq = (db, threadId) =>
  db.prepare(CAPTURED.resume_latest.sql).get(threadId)?.sequence ?? 0;

// Anchor: the item at the middle ordinal; required run: the newest run's middle one.
const threadContext = (db, threadId) => {
  const latest = latestSeq(db, threadId);
  const mid = db
    .prepare(`SELECT turn_item_id FROM orchestration_v2_projection_turn_items WHERE thread_id = ?
    ORDER BY ordinal LIMIT 1 OFFSET (SELECT COUNT(*) / 2 FROM orchestration_v2_projection_turn_items WHERE thread_id = ?)`)
    .get(threadId, threadId);
  const run = db
    .prepare(`SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id = ?
    ORDER BY ordinal LIMIT 1 OFFSET (SELECT COUNT(*) / 2 FROM orchestration_v2_projection_runs WHERE thread_id = ?)`)
    .get(threadId, threadId);
  return {
    threadId,
    latest,
    after: Math.max(0, latest - 128),
    anchorItemId: mid?.turn_item_id ?? null,
    requiredRunId: run?.run_id ?? null,
  };
};
const bindParams = (template, ctx) =>
  template.map((p) =>
    p === "<threadId>"
      ? ctx.threadId
      : p === "<latest>"
        ? ctx.latest
        : p === "<after>"
          ? ctx.after
          : p,
  );

// Per-thread statements: id -> { sql, params(ctx) }
const perThreadStatements = () => {
  const out = {};
  const cap = (id, map) => {
    out[id] = {
      sql: CAPTURED[id].sql,
      params: (ctx) => (map ? map(ctx) : bindParams(CAPTURED[id].params, ctx)),
      group: id.split("_")[0],
    };
  };
  cap("thread_row");
  cap("window_cte");
  cap("window_cte_whole_turns");
  cap("context_handoffs");
  cap("snapshot_seq");
  cap("shell_row");
  cap("resume_latest");
  cap("resume_thread_compacted", (c) => [c.threadId, c.after]);
  cap("resume_replay_stats", (c) => [c.threadId, c.after, c.latest, 129]);
  cap("resume_read_events", (c) => [c.after, c.latest, c.threadId, 129]);
  cap("resume_history_compacted", (c) => [c.after]);
  cap("timeline_index");
  cap("full_turn_items");
  cap("full_nodes");
  for (const [id, s] of Object.entries(TRANSCRIBED)) {
    out[id] = {
      sql: s.sql,
      params: (ctx) => {
        const p = bindParams(s.params, ctx);
        if (s.extraParams) p.splice(s.extraAt, 0, ...s.extraParams);
        return p;
      },
    };
  }
  return out;
};
const GROUP_OF = (id) =>
  id.startsWith("window") ||
  id === "thread_row" ||
  id === "context_handoffs" ||
  id === "snapshot_seq"
    ? "a.window"
    : id.startsWith("shell")
      ? "b.shell"
      : id.startsWith("resume")
        ? "c.resume"
        : id.startsWith("full") || id === "timeline_index"
          ? "d.unbounded"
          : "e.background";

const timeStatement = (db, sql, params, reps) => {
  const t0 = performance.now();
  const stmt = db.prepare(sql);
  const prepareMs = performance.now() - t0;
  const runs = [];
  let rows;
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    rows = stmt.all(...params);
    runs.push(performance.now() - t);
  }
  return {
    prepareMs,
    firstMs: runs[0],
    warmMedianMs: reps > 1 ? median(runs.slice(1)) : null,
    maxMs: Math.max(...runs),
    rows: rows.length,
    bytes: bytesOf(rows),
    hash: hashRows(rows),
  };
};
const plan = (db, sql, params) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...params)
    .map((r) => `${r.id}|${r.parent}|${r.detail}`)
    .join("\n");

const runPerThread = (dbPath, variant, ids, reps, threadsFilter) => {
  const db = open(dbPath, variant);
  const threads = process.env.BENCH_CHILD_THREAD
    ? [
        {
          thread_id: process.env.BENCH_CHILD_THREAD,
          group: process.env.BENCH_CHILD_GROUP,
          n: Number(process.env.BENCH_CHILD_ITEMS),
        },
      ]
    : pickThreads(db).filter((t) => !threadsFilter || threadsFilter.has(hashId(t.thread_id)));
  const stmts = { ...perThreadStatements(), ...(typeof CANDIDATES === "object" ? CANDIDATES : {}) };
  const results = [];
  for (const t of threads) {
    const ctx = threadContext(db, t.thread_id);
    for (const [id, s] of Object.entries(stmts)) {
      if (ids && !ids.has(id)) continue;
      const params = s.params(ctx);
      const r = timeStatement(db, s.sql, params, reps);
      results.push({
        thread: hashId(t.thread_id),
        group: t.group,
        items: t.n,
        statement: id,
        section: GROUP_OF(id),
        variant,
        baseline: s.baseline ?? null,
        ...r,
      });
    }
  }
  db.close();
  return {
    threads: threads.map((t) => ({ thread: hashId(t.thread_id), group: t.group, items: t.n })),
    results,
  };
};

const runShellSnapshot = (db, reps, location = "active") => {
  // ProjectionStore.readShellSnapshot: ids, then pages of 50 rows, then batch side reads.
  const idsStmt = location === "active" ? CAPTURED.shell_ids_active : CAPTURED.shell_ids_all;
  const pageSql = location === "active" ? CAPTURED.shell_page.sql : CAPTURED.shell_page_all.sql;
  const runs = [];
  let maxPage = 0,
    worstPageIds = null,
    rowsOut = 0,
    digest = NodeCrypto.createHash("sha256");
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    const ids = db
      .prepare(idsStmt.sql)
      .all()
      .map((r) => r.thread_id);
    const page = db.prepare(pageSql);
    digest = NodeCrypto.createHash("sha256");
    rowsOut = 0;
    for (let p = 0; p < ids.length; p += 50) {
      const pt = performance.now();
      const rows = page.all(JSON.stringify(ids.slice(p, p + 50)));
      const ms = performance.now() - pt;
      if (ms > maxPage) {
        maxPage = ms;
        worstPageIds = p;
      }
      rowsOut += rows.length;
      digest.update(hashRows(rows));
    }
    db.prepare(CAPTURED.shell_global_seq.sql).all();
    db.prepare(CAPTURED.shell_all_provider_threads.sql).all(JSON.stringify(ids));
    db.prepare(CAPTURED.shell_all_pending_items.sql).all(JSON.stringify(ids));
    runs.push(performance.now() - t);
  }
  return {
    statement: `shell_snapshot_${location}`,
    section: "b.shell",
    firstMs: runs[0],
    warmMedianMs: reps > 1 ? median(runs.slice(1)) : null,
    maxPageMs: maxPage,
    worstPageOffset: worstPageIds,
    rows: rowsOut,
    hash: digest.digest("hex").slice(0, 16),
  };
};

const runSearch = (db, reps) => {
  const out = [];
  for (const [id, params] of [
    ["search_exact", ["%sqlite%", 50]],
    ["search_exact_miss", ["%zzqxv nonexistent%", 50]],
    ["search_meaning", CAPTURED.search_meaning.params],
  ]) {
    const sql = id.startsWith("search_exact")
      ? CAPTURED.search_exact.sql
      : CAPTURED.search_meaning.sql;
    out.push({ statement: id, section: "e.background", ...timeStatement(db, sql, params, reps) });
  }
  return out;
};

const runMaintenancePasses = (db, { recapDays = 30, maxPages = Infinity } = {}) => {
  // Full newest-first pass of ProjectionMaintenance over orchestration_events.
  const out = [];
  const page = db.prepare(MAINT_GLOBAL_PAGE);
  let through = db.prepare("SELECT MAX(sequence) AS s FROM orchestration_events").get().s;
  let pages = 0,
    total = 0,
    maxMs = 0,
    rows = 0;
  const t0 = performance.now();
  while (through > 0 && pages < maxPages) {
    const t = performance.now();
    const r = page.all(...MAINT_CANDIDATE_TYPES, through, 100);
    const ms = performance.now() - t;
    maxMs = Math.max(maxMs, ms);
    total += ms;
    pages++;
    rows += r.length;
    if (r.length < 100) break;
    through = r.at(-1).sequence - 1;
  }
  out.push({
    statement: "maint_global_pass",
    section: "e.background",
    pages,
    rows,
    totalMs: total,
    maxPageMs: maxMs,
    wallMs: performance.now() - t0,
  });
  // TurnItemBodyRecap candidate windows over the whole table.
  const last = db
    .prepare("SELECT MAX(rowid) AS last FROM orchestration_v2_projection_turn_items")
    .get().last;
  const cutoff = new Date(Date.now() - recapDays * 86400000).toISOString();
  const recap = db.prepare(RECAP_CANDIDATES);
  let cursor = 0,
    windows = 0,
    rtotal = 0,
    rmax = 0,
    cands = 0,
    worst = null;
  while (cursor < last) {
    const upper = Math.min(last, cursor + 2000);
    const t = performance.now();
    const r = recap.all(
      cursor,
      upper,
      "command_execution",
      "dynamic_tool",
      "completed",
      "failed",
      "cancelled",
      "interrupted",
      65536,
      16384,
      cutoff,
      8,
    );
    const ms = performance.now() - t;
    if (ms > rmax) {
      rmax = ms;
      worst = cursor;
    }
    rtotal += ms;
    windows++;
    cands += r.length;
    cursor = r.length === 8 ? r.at(-1).row_id : upper;
  }
  out.push({
    statement: "recap_candidate_pass",
    section: "e.background",
    windows,
    candidates: cands,
    totalMs: rtotal,
    maxWindowMs: rmax,
    worstWindowRowid: worst,
    cutoffDays: recapDays,
  });
  return out;
};

// ---------------------------------------------------------------------------
const cloneFresh = (src, tag) => {
  const dir = NodePath.join(NodePath.dirname(src), "clones");
  NodeFS.mkdirSync(dir, { recursive: true });
  const path = NodePath.join(dir, `cold-${tag}.sqlite`);
  if (NodeFS.existsSync(path)) NodeFS.rmSync(path); // our own previous clone, never the snapshot
  NodeChildProcess.execFileSync("cp", ["-c", src, path]);
  return path;
};

const main = () => {
  const self = NodeURL.fileURLToPath(import.meta.url);
  const report = {
    db: DB,
    dbBytes: NodeFS.statSync(DB).size,
    node: process.version,
    sqlite: null,
    suite: SUITE,
    reps: REPS,
    startedAt: new Date().toISOString(),
    sections: {},
  };
  {
    const db = open(DB);
    report.sqlite = db.prepare("select sqlite_version() v").get().v;
    report.compileMmapCap = db.prepare("PRAGMA mmap_size = 17179869184").all()[0];
    db.close();
  }
  if (args.child) {
    // One cold statement in a fresh process: --child <id> --thread <hash> --variant v
    const res = runPerThread(
      DB,
      args.variant ?? "server",
      new Set([args.child]),
      1,
      new Set([args.thread]),
    );
    process.stdout.write(JSON.stringify(res.results[0] ?? null));
    return;
  }
  if (args.cold) {
    const db = open(DB);
    const groups = args.groups ? new Set(args.groups.split(",")) : null;
    const threads = pickThreads(db).filter((t) => !groups || groups.has(t.group));
    db.close();
    const ids = [
      ...Object.keys(perThreadStatements()),
      ...(typeof CANDIDATES === "object" ? Object.keys(CANDIDATES) : []),
    ].filter((id) => !ONLY || ONLY.has(id));
    const variants = (args.variants ?? "server").split(",");
    const cold = [];
    for (const variant of variants)
      for (const t of threads)
        for (const id of ids) {
          const th = hashId(t.thread_id);
          const clone = cloneFresh(DB, "stmt");
          const r = NodeChildProcess.spawnSync(
            process.execPath,
            [
              "--no-warnings",
              self,
              "--db",
              clone,
              "--child",
              id,
              "--thread",
              th,
              "--variant",
              variant,
            ],
            {
              encoding: "utf8",
              maxBuffer: 1 << 26,
              env: {
                ...process.env,
                BENCH_CHILD_THREAD: t.thread_id,
                BENCH_CHILD_GROUP: t.group,
                BENCH_CHILD_ITEMS: String(t.n),
              },
            },
          );
          const parsed = r.stdout ? JSON.parse(r.stdout) : null;
          if (parsed) cold.push({ ...parsed, cold: true });
          else cold.push({ thread: th, statement: id, error: r.stderr.slice(0, 300) });
          console.error("cold", variant, th, id, parsed?.firstMs?.toFixed?.(1));
        }
    report.sections.cold = cold;
    NodeFS.writeFileSync(
      NodePath.join(OUT, `cold-${args.label ?? "run"}.json`),
      JSON.stringify(report, null, 1),
    );
    return;
  }
  if (SUITE === "baseline" || SUITE === "all" || SUITE === "candidates") {
    const r = runPerThread(DB, "server", ONLY, REPS);
    report.threads = r.threads;
    report.sections.perThread = r.results;
    const db = open(DB);
    report.plans = {};
    const stmts = {
      ...perThreadStatements(),
      ...(typeof CANDIDATES === "object" ? CANDIDATES : {}),
    };
    const big = pickThreads(db)[0];
    const ctx = threadContext(db, big.thread_id);
    for (const [id, s] of Object.entries(stmts))
      if (!ONLY || ONLY.has(id)) report.plans[id] = plan(db, s.sql, s.params(ctx));
    if (SUITE !== "candidates") {
      report.sections.shell = [
        runShellSnapshot(db, REPS, "active"),
        runShellSnapshot(db, 3, "all"),
      ];
      report.sections.search = runSearch(db, Math.min(REPS, 3));
    }
    db.close();
  }
  if (SUITE === "global") {
    // Shell snapshot and search only; on a fresh clone the first run is cold.
    const db = open(DB, args.variant ?? "server");
    report.sections.shell = [
      runShellSnapshot(db, REPS, "active"),
      runShellSnapshot(db, Math.min(REPS, 3), "all"),
    ];
    report.sections.search = runSearch(db, Math.min(REPS, 3));
    db.close();
  }
  if (SUITE === "maintenance" || SUITE === "all") {
    const db = open(DB);
    report.sections.maintenance = runMaintenancePasses(db);
    db.close();
  }
  if (SUITE === "pragmas") {
    report.sections.pragmas = [];
    for (const variant of Object.keys(PRAGMA_VARIANTS)) {
      const r = runPerThread(DB, variant, ONLY, REPS);
      report.sections.pragmas.push(...r.results);
    }
  }
  if (SUITE === "prepare") {
    // Prepared statement reuse: prepare + run per call vs one prepared statement.
    const db = open(DB);
    const big = pickThreads(db).filter((t) => t.group !== "pending-request");
    const out = [];
    for (const id of ["window_cte", "shell_row", "thread_row", "snapshot_seq"]) {
      const s = perThreadStatements()[id];
      for (const t of big) {
        const params = s.params(threadContext(db, t.thread_id));
        const fresh = [],
          reused = [];
        const stmt = db.prepare(s.sql);
        for (let i = 0; i < REPS; i++) {
          const a = performance.now();
          db.prepare(s.sql).all(...params);
          fresh.push(performance.now() - a);
        }
        for (let i = 0; i < REPS; i++) {
          const a = performance.now();
          stmt.all(...params);
          reused.push(performance.now() - a);
        }
        out.push({
          statement: id,
          thread: hashId(t.thread_id),
          group: t.group,
          items: t.n,
          freshMedianMs: median(fresh),
          reusedMedianMs: median(reused),
        });
      }
    }
    report.sections.prepare = out;
    db.close();
  }
  if (report.sections.perThread) {
    const byKey = new Map(report.sections.perThread.map((r) => [`${r.thread}|${r.statement}`, r]));
    report.identity = report.sections.perThread
      .filter((r) => r.baseline)
      .map((r) => {
        const b = byKey.get(`${r.thread}|${r.baseline}`);
        return {
          thread: r.thread,
          group: r.group,
          statement: r.statement,
          baseline: r.baseline,
          identical: b?.hash === r.hash,
          rows: r.rows,
        };
      });
  }
  report.finishedAt = new Date().toISOString();
  const file = NodePath.join(OUT, `${SUITE}-${args.label ?? "run"}.json`);
  NodeFS.writeFileSync(file, JSON.stringify(report, null, 1));
  console.error("wrote", file);
};
main();
