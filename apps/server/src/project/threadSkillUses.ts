/**
 * `projects.threadSkillUsesRead` (1781 AC-04): the skills each listed thread
 * used, rolled up over its native subagents and delegated workers at any depth.
 *
 * Children come from `orchestration_v2_projection_subagents` (`thread_id` ->
 * `child_thread_id`), walked by one recursive query. Every stored tool item of
 * those threads counts, not the client's loaded window. An item stamped at
 * ingest carries its skill, version and hash; an older item goes through the
 * shared detector, with its version "not recorded".
 *
 * Reads only projection rows a thread reader can already see, through the SQL
 * client; never the database file.
 *
 * The node:sqlite client runs a statement on the server's main thread, so the
 * payload scan is kept small: one thread per statement with a yield between,
 * and a per-database cache that rescans a thread only when its completed tool
 * items changed (count or newest `updated_at`, read without the payload). The
 * first read after a server start still scans every thread once.
 *
 * @module project/threadSkillUses
 */
import {
  ThreadId,
  ThreadSkillUsesError,
  type SkillUseKind,
  type ThreadSkillUse,
  type ThreadSkillUser,
  type ThreadSkillUsesInput,
  type ThreadSkillUsesSnapshot,
} from "@specweave-studio/contracts";
import { detectSkillUse, isCertainSkillUse, skillNameKey } from "@specweave-studio/shared/skillUse";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { knownNamespaces } from "../orchestration-v2/skillUseStamp.ts";

const encodeIdList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** How deep the walk goes below a listed thread. */
export const THREAD_SKILL_USES_MAX_DEPTH = 8;
/** Items read per request; past it the answer says `complete: false`. */
export const THREAD_SKILL_USES_MAX_ITEMS = 5_000;
/** Threads whose scanned items one cache keeps, least recently read dropped first. */
export const THREAD_SKILL_USES_CACHE_THREADS = 500;
/** Payloads fetched per statement once a thread's candidate ids are known. */
const PAYLOAD_BATCH = 200;

const SKILL_USE_KINDS: ReadonlySet<string> = new Set<SkillUseKind>([
  "skill_tool",
  "acp_skill",
  "activate_skill",
  "read_skill",
  "skill_file_read",
]);

interface TreeRow {
  readonly rootId: string;
  readonly threadId: string;
  readonly usedBy: ThreadSkillUser;
  readonly depth: number;
}

interface ItemRow {
  readonly turnItemId: string;
  readonly threadId: string;
  readonly type: string;
  readonly updatedAt: string;
  readonly payloadJson: string;
  readonly runProvider: string | null;
  readonly threadProvider: string | null;
}

/** One skill use read from one item. */
interface ItemSkillUse {
  readonly name: string;
  readonly kind: SkillUseKind;
  readonly path: string | null;
  readonly version: string | null;
  readonly digest: string | null;
  readonly versionRecorded: boolean;
  readonly provider: string;
  readonly usedAt: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePayload(json: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(json));
  } catch {
    return undefined;
  }
}

/** The ingest stamp, or undefined when it is absent or malformed. */
function stampOf(payload: Record<string, unknown>) {
  const stamp = asRecord(payload.skillUse);
  if (!stamp) return undefined;
  const name = nonEmpty(stamp.name);
  const kind = stamp.kind;
  if (!name || typeof kind !== "string" || !SKILL_USE_KINDS.has(kind)) return undefined;
  return {
    name,
    kind: kind as SkillUseKind,
    path: nonEmpty(stamp.path) ?? null,
    version: nonEmpty(stamp.version) ?? null,
    digest: nonEmpty(stamp.digest) ?? null,
  };
}

/** The skill use one stored item records, stamped or detected. */
export function itemSkillUse(row: ItemRow): ItemSkillUse | undefined {
  const payload = parsePayload(row.payloadJson);
  if (!payload) return undefined;
  const status = nonEmpty(payload.status);
  if (status !== undefined && status !== "completed") return undefined;
  const nativeRef = asRecord(payload.nativeItemRef);
  const provider =
    nonEmpty(row.runProvider) ??
    nonEmpty(nativeRef?.driver) ??
    nonEmpty(row.threadProvider) ??
    "unknown";
  const usedAt =
    nonEmpty(payload.completedAt) ?? nonEmpty(payload.updatedAt) ?? nonEmpty(row.updatedAt) ?? "";
  const stamp = stampOf(payload);
  if (stamp) return { ...stamp, versionRecorded: true, provider, usedAt };
  const detected = detectSkillUse({
    type: row.type,
    status: status ?? "completed",
    toolName: nonEmpty(payload.toolName) ?? null,
    title: nonEmpty(payload.title) ?? null,
    input: payload.input,
    output: payload.output,
    nativeId: nonEmpty(nativeRef?.nativeId) ?? row.turnItemId,
    commandActions: payload.commandActions,
    exitCode: typeof payload.exitCode === "number" ? payload.exitCode : null,
  });
  if (!detected) return undefined;
  return {
    name: detected.name,
    kind: detected.kind,
    path: detected.path,
    version: null,
    digest: null,
    versionRecorded: false,
    provider,
    usedAt,
  };
}

/**
 * The name to show: the original spelling of what the match key kept, so
 * `specweave-umb:SW-Review` shows `SW-Review` and `anthropic-skills:pdf` stays whole.
 */
export function skillDisplayName(name: string, key: string): string {
  const trimmed = name.trim();
  const tail = trimmed.slice(Math.max(0, trimmed.length - key.length));
  return tail.toLowerCase() === key ? tail : key;
}

interface Accumulator {
  name: string;
  key: string;
  kind: SkillUseKind;
  path: string | null;
  version: string | null;
  digest: string | null;
  versionRecorded: boolean;
  /** Uses of the row's own certainty: a read folded into a certain use is not counted. */
  count: number;
  lastUsedAt: string;
  /** When the use that gave the row its name and kind happened. */
  namedAt: string;
  readonly provider: string;
  readonly usedBy: ThreadSkillUser;
  readonly sourceThreadId: string;
}

/**
 * The match key of a used name in the roll-up. Plugin namespaces the agents
 * list stay (`sw:do` is not a project's `do`), as in the composer popover; a
 * folder prefix such as `specweave-umb:` is dropped. A name whose namespace
 * equals its leaf (`impeccable:impeccable`) is a plugin's even when no agent
 * lists it any more.
 */
export function rollUpSkillKey(name: string, namespaces: ReadonlySet<string>): string {
  const parts = name
    .trim()
    .toLowerCase()
    .split(":")
    .map((part) => part.trim());
  const leaf = parts.at(-1) ?? "";
  const owner = parts.at(-2);
  if (owner !== undefined && owner.length > 0 && owner === leaf && !namespaces.has(owner)) {
    return skillNameKey(name, new Set([...namespaces, owner]));
  }
  return skillNameKey(name, namespaces);
}

/**
 * Folds one use into its row. Rows split on name key, version, hash, user,
 * source thread and provider. A certain use outranks a read of the same
 * skill, so Gemini's activation and its follow-up read count once.
 */
function fold(
  rows: Map<string, Accumulator>,
  use: ItemSkillUse,
  source: { readonly threadId: string; readonly usedBy: ThreadSkillUser },
  namespaces: ReadonlySet<string>,
): void {
  const key = rollUpSkillKey(use.name, namespaces);
  if (key.length === 0) return;
  const rowKey = [
    key,
    use.versionRecorded ? "recorded" : "unrecorded",
    use.version ?? "",
    use.digest ?? "",
    source.usedBy,
    source.threadId,
    use.provider,
  ].join("\u0000");
  const certain = isCertainSkillUse(use.kind);
  const row = rows.get(rowKey);
  if (!row) {
    rows.set(rowKey, {
      name: skillDisplayName(use.name, key),
      key,
      kind: use.kind,
      path: use.path,
      version: use.version,
      digest: use.digest,
      versionRecorded: use.versionRecorded,
      count: 1,
      lastUsedAt: use.usedAt,
      namedAt: use.usedAt,
      provider: use.provider,
      usedBy: source.usedBy,
      sourceThreadId: source.threadId,
    });
    return;
  }
  if (use.usedAt > row.lastUsedAt) row.lastUsedAt = use.usedAt;
  const rowCertain = isCertainSkillUse(row.kind);
  if (certain && !rowCertain) {
    row.kind = use.kind;
    row.name = skillDisplayName(use.name, key);
    row.path = use.path ?? row.path;
    row.namedAt = use.usedAt;
    row.count = 1;
    return;
  }
  if (certain !== rowCertain) {
    row.path = row.path ?? use.path;
    return;
  }
  row.count += 1;
  if (use.usedAt >= row.namedAt) {
    row.namedAt = use.usedAt;
    row.kind = use.kind;
    row.name = skillDisplayName(use.name, key);
    row.path = use.path ?? row.path;
  } else {
    row.path = row.path ?? use.path;
  }
}

function compareUses(a: ThreadSkillUse, b: ThreadSkillUse): number {
  if (a.certain !== b.certain) return a.certain ? -1 : 1;
  if (a.lastUsedAt !== b.lastUsedAt) return a.lastUsedAt > b.lastUsedAt ? -1 : 1;
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  return a.sourceThreadId < b.sourceThreadId ? -1 : a.sourceThreadId > b.sourceThreadId ? 1 : 0;
}

/** One stored item whose payload may name a skill, and the use it records. */
interface Candidate {
  readonly turnItemId: string;
  readonly updatedAt: string;
  readonly use: ItemSkillUse | undefined;
}

interface CachedThread {
  /** Completed tool items: count and newest `updated_at`, read without the payload. */
  readonly fingerprint: string;
  readonly limit: number;
  /** Newest first, at most `limit`. */
  readonly candidates: ReadonlyArray<Candidate>;
}

/** What one database's reads remember per thread. */
export interface ThreadSkillUsesCache {
  readonly threads: Map<string, CachedThread>;
  readonly maxThreads: number;
  /** How many thread payload scans ran; tests read it. */
  scans: number;
}

export function makeThreadSkillUsesCache(
  maxThreads: number = THREAD_SKILL_USES_CACHE_THREADS,
): ThreadSkillUsesCache {
  return { threads: new Map(), maxThreads: Math.max(1, maxThreads), scans: 0 };
}

const cacheByClient = new WeakMap<object, ThreadSkillUsesCache>();

/** The cache of the database behind `sql`: one per client, so test databases never share. */
export function threadSkillUsesCacheFor(sql: object): ThreadSkillUsesCache {
  const known = cacheByClient.get(sql);
  if (known) return known;
  const cache = makeThreadSkillUsesCache();
  cacheByClient.set(sql, cache);
  return cache;
}

function remember(cache: ThreadSkillUsesCache, threadId: string, entry: CachedThread): void {
  cache.threads.delete(threadId);
  cache.threads.set(threadId, entry);
  while (cache.threads.size > cache.maxThreads) {
    const oldest = cache.threads.keys().next().value;
    if (oldest === undefined) break;
    cache.threads.delete(oldest);
  }
}

function newestFirst(a: Candidate, b: Candidate): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
  return a.turnItemId > b.turnItemId ? -1 : a.turnItemId < b.turnItemId ? 1 : 0;
}

/**
 * The newest `limit` items of one thread that may name a skill. The filter
 * reads the payload, so it runs for one thread per statement; the sort holds
 * only ids, and payloads are fetched afterwards in small batches.
 */
const scanThread = (sql: SqlClient.SqlClient, threadId: string, limit: number) =>
  Effect.gen(function* () {
    const ids = yield* sql<{ readonly turnItemId: string; readonly updatedAt: string }>`
      SELECT turn_item_id AS "turnItemId", updated_at AS "updatedAt"
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ${threadId}
        AND item.type IN ('dynamic_tool', 'command_execution')
        AND item.status = 'completed'
        AND (
          item.payload_json LIKE '%"skillUse"%'
          OR (
            item.type = 'dynamic_tool'
            AND (
              item.payload_json LIKE '%"toolName":"Skill"%'
              OR item.payload_json LIKE '%Using skill:%'
              OR item.payload_json LIKE '%activate_skill__%'
              OR item.payload_json LIKE '%read-skill-result%'
              OR item.payload_json LIKE '%"skill":"%'
            )
          )
          OR item.payload_json LIKE '%/SKILL.md%'
        )
      ORDER BY item.updated_at DESC, item.turn_item_id DESC
      LIMIT ${limit}
    `;
    const uses = new Map<string, ItemSkillUse | undefined>();
    for (let from = 0; from < ids.length; from += PAYLOAD_BATCH) {
      if (from > 0) yield* Effect.yieldNow;
      const batch = ids.slice(from, from + PAYLOAD_BATCH).map((row) => row.turnItemId);
      const rows = yield* sql<ItemRow>`
        SELECT item.turn_item_id AS "turnItemId",
          item.thread_id AS "threadId",
          item.type AS "type",
          item.updated_at AS "updatedAt",
          item.payload_json AS "payloadJson",
          COALESCE(run.provider_instance_id, run.provider) AS "runProvider",
          COALESCE(
            json_extract(thread.payload_json, '$.providerInstanceId'),
            thread.default_provider
          ) AS "threadProvider"
        FROM orchestration_v2_projection_turn_items item
        LEFT JOIN orchestration_v2_projection_runs run ON run.run_id = item.run_id
        LEFT JOIN orchestration_v2_projection_threads thread ON thread.thread_id = item.thread_id
        WHERE item.turn_item_id IN (SELECT value FROM json_each(${encodeIdList(batch)}))
      `;
      for (const row of rows) uses.set(row.turnItemId, itemSkillUse(row));
    }
    return ids.map((row): Candidate => ({
      turnItemId: row.turnItemId,
      updatedAt: row.updatedAt,
      use: uses.get(row.turnItemId),
    }));
  });

/**
 * Each thread's candidate items, newest first, at most `limit` per thread.
 * A thread is rescanned only when its completed tool items changed.
 */
const threadCandidates = (
  sql: SqlClient.SqlClient,
  cache: ThreadSkillUsesCache,
  threadIds: ReadonlyArray<string>,
  limit: number,
) =>
  Effect.gen(function* () {
    // Count and newest time come from the rows the index narrows to, without
    // the payload, so an unchanged thread costs no payload read.
    const fingerprints = new Map(
      (yield* sql<{ readonly threadId: string; readonly count: number; readonly latest: string }>`
        SELECT thread_id AS "threadId", COUNT(*) AS "count", MAX(updated_at) AS "latest"
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id IN (SELECT value FROM json_each(${encodeIdList(threadIds)}))
          AND type IN ('dynamic_tool', 'command_execution')
          AND status = 'completed'
        GROUP BY thread_id
      `).map((row) => [row.threadId, `${row.count}|${row.latest}`] as const),
    );
    const candidates = new Map<string, ReadonlyArray<Candidate>>();
    let scanned = 0;
    for (const threadId of threadIds) {
      const fingerprint = fingerprints.get(threadId) ?? "0|";
      const cached = cache.threads.get(threadId);
      if (cached && cached.fingerprint === fingerprint && cached.limit === limit) {
        remember(cache, threadId, cached);
        candidates.set(threadId, cached.candidates);
        continue;
      }
      if (fingerprint === "0|") {
        remember(cache, threadId, { fingerprint, limit, candidates: [] });
        candidates.set(threadId, []);
        continue;
      }
      // Let other work run between threads: each scan blocks the main thread.
      if (scanned > 0) yield* Effect.yieldNow;
      scanned += 1;
      cache.scans += 1;
      const found = yield* scanThread(sql, threadId, limit);
      remember(cache, threadId, { fingerprint, limit, candidates: found });
      candidates.set(threadId, found);
    }
    return candidates;
  });

/** Every skill name the providers list, machine-wide and per folder. */
export function listedSkillNames(
  providers: ReadonlyArray<{
    readonly skills?: ReadonlyArray<{ readonly name: string }> | undefined;
    readonly workspaceSnapshots?:
      | ReadonlyArray<{ readonly skills: ReadonlyArray<{ readonly name: string }> }>
      | undefined;
  }>,
): ReadonlyArray<string> {
  const names = new Set<string>();
  for (const provider of providers) {
    for (const skill of provider.skills ?? []) names.add(skill.name);
    for (const snapshot of provider.workspaceSnapshots ?? []) {
      for (const skill of snapshot.skills) names.add(skill.name);
    }
  }
  return [...names];
}

export interface ReadThreadSkillUsesOptions {
  readonly maxItems?: number;
  /**
   * Skill names the agents list (`sw:do`, `anthropic-skills:pdf`): their
   * plugin namespaces stay part of a used name's key.
   */
  readonly knownSkillNames?: ReadonlyArray<string>;
  /** Per-database cache; the default is the client's own. */
  readonly cache?: ThreadSkillUsesCache;
}

/**
 * The skill uses of each listed live thread and everything under it. Ids that
 * are not live threads are left out. When more than `maxItems` candidate
 * items exist, the newest are read and every thread says `complete: false`.
 */
export const readThreadSkillUses = (
  input: ThreadSkillUsesInput,
  options: ReadThreadSkillUsesOptions = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const maxItems = Math.max(1, options.maxItems ?? THREAD_SKILL_USES_MAX_ITEMS);
    const cache = options.cache ?? threadSkillUsesCacheFor(sql);
    const namespaces = knownNamespaces((options.knownSkillNames ?? []).map((name) => ({ name })));
    const requested = [...new Set(input.threadIds)];
    const live = new Set(
      (yield* sql<{ readonly threadId: string }>`
        SELECT thread_id AS "threadId"
        FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL
          AND thread_id IN (SELECT value FROM json_each(${encodeIdList(requested)}))
      `).map((row) => row.threadId),
    );
    const roots = requested.filter((threadId) => live.has(threadId));
    if (roots.length === 0) return { threads: [] } satisfies ThreadSkillUsesSnapshot;

    // Each listed thread and everything under it. `visited` keeps a cycle from
    // looping; UNION folds duplicate edges. The last edge names the user: a
    // native subagent under a worker is that worker's subagent.
    const tree = yield* sql<TreeRow>`
      WITH RECURSIVE tree(root_id, thread_id, used_by, depth, visited) AS (
        SELECT value, value, 'thread', 0, '|' || value || '|'
        FROM json_each(${encodeIdList(roots)})
        UNION
        SELECT tree.root_id,
          edge.child_thread_id,
          CASE edge.origin WHEN 'app_owned' THEN 'worker' ELSE 'subagent' END,
          tree.depth + 1,
          tree.visited || edge.child_thread_id || '|'
        FROM tree
        JOIN orchestration_v2_projection_subagents edge ON edge.thread_id = tree.thread_id
        WHERE edge.child_thread_id IS NOT NULL
          AND tree.depth < ${THREAD_SKILL_USES_MAX_DEPTH}
          AND instr(tree.visited, '|' || edge.child_thread_id || '|') = 0
      )
      SELECT root_id AS "rootId", thread_id AS "threadId", used_by AS "usedBy", depth
      FROM tree
    `;
    // The shallowest path to each thread under each root wins.
    const sourcesOf = new Map<string, Map<string, TreeRow>>();
    for (const row of tree) {
      const sources = sourcesOf.get(row.rootId) ?? new Map<string, TreeRow>();
      const known = sources.get(row.threadId);
      if (!known || row.depth < known.depth) sources.set(row.threadId, row);
      sourcesOf.set(row.rootId, sources);
    }
    const threadIds = [
      ...new Set([...sourcesOf.values()].flatMap((sources) => [...sources.keys()])),
    ];

    // The newest `maxItems` over the whole set: each thread's own newest
    // `maxItems + 1` hold them, and one more says whether any were left out.
    const perThread = yield* threadCandidates(sql, cache, threadIds, maxItems + 1);
    const items = [...perThread.entries()]
      .flatMap(([threadId, candidates]) => candidates.map((candidate) => ({ threadId, candidate })))
      .toSorted((a, b) => newestFirst(a.candidate, b.candidate));
    const complete = items.length <= maxItems;
    const usesOf = new Map<string, ItemSkillUse[]>();
    for (const { threadId, candidate } of items.slice(0, maxItems)) {
      const use = candidate.use;
      if (!use) continue;
      const uses = usesOf.get(threadId) ?? [];
      uses.push(use);
      usesOf.set(threadId, uses);
    }

    const usingThreads = [...usesOf.keys()];
    const titles = new Map(
      usingThreads.length === 0
        ? []
        : (yield* sql<{ readonly threadId: string; readonly title: string | null }>`
            SELECT thread_id AS "threadId", title
            FROM orchestration_v2_projection_threads
            WHERE thread_id IN (SELECT value FROM json_each(${encodeIdList(usingThreads)}))
          `).map((row) => [row.threadId, row.title] as const),
    );

    const threads = roots.map((rootId) => {
      const rows = new Map<string, Accumulator>();
      for (const source of sourcesOf.get(rootId)?.values() ?? []) {
        for (const use of usesOf.get(source.threadId) ?? []) fold(rows, use, source, namespaces);
      }
      const skills = [...rows.values()]
        .map((row): ThreadSkillUse => ({
          name: row.name,
          key: row.key,
          kind: row.kind,
          certain: isCertainSkillUse(row.kind),
          version: row.version,
          digest: row.digest,
          path: row.path,
          versionRecorded: row.versionRecorded,
          count: row.count,
          lastUsedAt: row.lastUsedAt,
          provider: row.provider,
          usedBy: row.usedBy,
          sourceThreadId: ThreadId.make(row.sourceThreadId),
          sourceTitle: titles.get(row.sourceThreadId) ?? null,
        }))
        .toSorted(compareUses);
      return { threadId: ThreadId.make(rootId), complete, skills };
    });
    return { threads } satisfies ThreadSkillUsesSnapshot;
  }).pipe(
    Effect.tapError((cause) => Effect.logWarning("thread skill uses read failed", cause)),
    Effect.mapError(() => new ThreadSkillUsesError({})),
    Effect.withSpan("project.threadSkillUses.read"),
  );
