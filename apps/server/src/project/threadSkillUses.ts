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
 * and a per-database cache keyed by each thread's completed tool items (count
 * and newest `updated_at`, read without the payload). An unchanged thread
 * reads no payload, a thread that only gained items reads just the new ones,
 * and any other change scans that thread again. The first read after a server
 * start still scans every thread once. One request reads at most
 * {@link THREAD_SKILL_USES_MAX_PAYLOAD_READS} payloads over all its threads; a
 * thread the budget cuts short is answered `complete: false` and not cached,
 * so a later request, with the other threads cached, can finish it.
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

import { readThreadActivity, type TreeRow } from "./threadActivity.ts";
import { knownNamespaces } from "../orchestration-v2/skillUseStamp.ts";

const encodeIdList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** How deep the walk goes below a listed thread. */
export const THREAD_SKILL_USES_MAX_DEPTH = 8;
/** Skill uses kept per request; past it the answer says `complete: false`. */
export const THREAD_SKILL_USES_MAX_ITEMS = 5_000;
/**
 * Payloads one request reads and parses over all its threads. Items the
 * payload filter lets through that name no skill count here, not against
 * {@link THREAD_SKILL_USES_MAX_ITEMS}.
 */
export const THREAD_SKILL_USES_MAX_PAYLOAD_READS = 10_000;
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

/** One stored item that records a skill use. */
interface Candidate {
  readonly turnItemId: string;
  readonly updatedAt: string;
  readonly use: ItemSkillUse;
}

/** Payloads the current request may still read. */
interface PayloadBudget {
  /** The whole request budget; a delta larger than it can never be read. */
  readonly total: number;
  remaining: number;
}

/** A thread's completed tool items, read without the payload. */
interface Fingerprint {
  readonly count: number;
  /** Newest `updated_at`; empty when the thread has none. */
  readonly latest: string;
}

interface CachedThread extends Fingerprint {
  /** The items whose `updated_at` equals `latest`, so a later read can tell them from new ones. */
  readonly latestIds: ReadonlySet<string>;
  readonly limit: number;
  /** The thread's skill uses, newest first, at most `limit`; items that name none are not kept. */
  readonly candidates: ReadonlyArray<Candidate>;
}

/** What one database's reads remember per thread. */
export interface ThreadSkillUsesCache {
  readonly threads: Map<string, CachedThread>;
  readonly maxThreads: number;
  /** How many whole-thread payload scans ran; tests read it. */
  scans: number;
  /** How many reads scanned only the items added since the last read; tests read it. */
  deltaScans: number;
}

export function makeThreadSkillUsesCache(
  maxThreads: number = THREAD_SKILL_USES_CACHE_THREADS,
): ThreadSkillUsesCache {
  return { threads: new Map(), maxThreads: Math.max(1, maxThreads), scans: 0, deltaScans: 0 };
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
 * Whether an item's payload may name a skill. Reads the payload, so it only
 * runs on rows the thread, type, status and time filters already narrowed.
 * A Windows `\SKILL.md` is stored JSON-escaped as `\\SKILL.md`, and LIKE
 * without ESCAPE reads a backslash literally.
 */
const MAY_NAME_SKILL = `(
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
  OR item.payload_json LIKE '%\\\\SKILL.md%'
)`;

interface IdRow {
  readonly turnItemId: string;
  readonly updatedAt: string;
}

/**
 * The skill uses among the listed items, in their order, payloads fetched in
 * small batches. Every id read is taken from `budget`; the caller passes no
 * more ids than it holds.
 */
const readUses = (sql: SqlClient.SqlClient, ids: ReadonlyArray<IdRow>, budget: PayloadBudget) =>
  Effect.gen(function* () {
    const uses = new Map<string, ItemSkillUse | undefined>();
    for (let from = 0; from < ids.length; from += PAYLOAD_BATCH) {
      if (from > 0) yield* Effect.yieldNow;
      const batch = ids.slice(from, from + PAYLOAD_BATCH).map((row) => row.turnItemId);
      budget.remaining -= batch.length;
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
    const found: Array<Candidate> = [];
    for (const row of ids) {
      const use = uses.get(row.turnItemId);
      if (use) found.push({ turnItemId: row.turnItemId, updatedAt: row.updatedAt, use });
    }
    return found;
  });

/** The completed tool items of one thread whose `updated_at` is `at`, without the payload. */
const idsAt = (sql: SqlClient.SqlClient, threadId: string, at: string) =>
  sql<{ readonly turnItemId: string }>`
    SELECT turn_item_id AS "turnItemId"
    FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${threadId}
      AND type IN ('dynamic_tool', 'command_execution')
      AND status = 'completed'
      AND updated_at = ${at}
  `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.turnItemId))));

/**
 * The newest `limit` skill uses of one thread. The filter reads the payload,
 * so it runs for one thread per statement; the sort holds only ids, and
 * payloads are read afterwards in small batches until `limit` uses are kept,
 * the ids run out or `budget` does. `cut` says the budget stopped it.
 */
const scanThread = (
  sql: SqlClient.SqlClient,
  threadId: string,
  fingerprint: Fingerprint,
  limit: number,
  budget: PayloadBudget,
) =>
  Effect.gen(function* () {
    if (budget.remaining <= 0) {
      const entry = { ...fingerprint, latestIds: new Set<string>(), limit, candidates: [] };
      return { entry, cut: true } as const;
    }
    const ids = yield* sql<IdRow>`
      SELECT turn_item_id AS "turnItemId", updated_at AS "updatedAt"
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ${threadId}
        AND item.type IN ('dynamic_tool', 'command_execution')
        AND item.status = 'completed'
        AND ${sql.literal(MAY_NAME_SKILL)}
      ORDER BY item.updated_at DESC, item.turn_item_id DESC
      LIMIT ${budget.remaining + 1}
    `;
    const kept: Array<Candidate> = [];
    let read = 0;
    while (read < ids.length && kept.length < limit && budget.remaining > 0) {
      if (read > 0) yield* Effect.yieldNow;
      const batch = ids.slice(read, read + Math.min(PAYLOAD_BATCH, budget.remaining));
      kept.push(...(yield* readUses(sql, batch, budget)));
      read += batch.length;
    }
    const cut = read < ids.length && kept.length < limit;
    const latestIds = cut ? new Set<string>() : yield* idsAt(sql, threadId, fingerprint.latest);
    const entry = {
      ...fingerprint,
      latestIds,
      limit,
      candidates: kept.slice(0, limit),
    } satisfies CachedThread;
    return { entry, cut };
  });

/**
 * A thread that only gained completed items since `cached` was read: only the
 * new items are filtered and parsed. Undefined when anything else changed (an
 * item updated, removed or completed with an older time), so the caller scans
 * the whole thread again; "cut" when `budget` cannot read the new items.
 */
const scanAdded = (
  sql: SqlClient.SqlClient,
  threadId: string,
  cached: CachedThread,
  fingerprint: Fingerprint,
  budget: PayloadBudget,
) =>
  Effect.gen(function* () {
    if (cached.latest === "" || fingerprint.latest < cached.latest) return undefined;
    // Rows from the cached newest time on; the payload filter runs on those only.
    const rows = yield* sql<IdRow & { readonly candidate: number }>`
      SELECT turn_item_id AS "turnItemId",
        updated_at AS "updatedAt",
        ${sql.literal(MAY_NAME_SKILL)} AS "candidate"
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ${threadId}
        AND item.type IN ('dynamic_tool', 'command_execution')
        AND item.status = 'completed'
        AND item.updated_at >= ${cached.latest}
    `;
    // An item of the cached newest time that moved on was updated in place.
    const seenAt = new Map(rows.map((row) => [row.turnItemId, row.updatedAt]));
    for (const id of cached.latestIds) {
      if (seenAt.get(id) !== cached.latest) return undefined;
    }
    const added = rows.filter((row) => !cached.latestIds.has(row.turnItemId));
    // Every new row is one more item only when nothing older changed or left.
    if (cached.count + added.length !== fingerprint.count) return undefined;
    const toRead = added.filter((row) => Number(row.candidate) !== 0);
    // A delta no request could ever read falls back to a scan of the newest uses.
    if (toRead.length > budget.total) return undefined;
    if (toRead.length > budget.remaining) return "cut" as const;
    const found = yield* readUses(sql, toRead, budget);
    const byId = new Map(cached.candidates.map((candidate) => [candidate.turnItemId, candidate]));
    for (const candidate of found) byId.set(candidate.turnItemId, candidate);
    const latestIds = new Set(
      rows.filter((row) => row.updatedAt === fingerprint.latest).map((row) => row.turnItemId),
    );
    return {
      ...fingerprint,
      latestIds,
      limit: cached.limit,
      candidates: [...byId.values()].toSorted(newestFirst).slice(0, cached.limit),
    } satisfies CachedThread;
  });

/**
 * Each thread's skill uses, newest first, at most `limit` per thread. An
 * unchanged thread reads no payload; a thread that only gained items reads
 * the new ones; any other change scans the thread again. `cut` says the
 * request's payload budget left a thread unread or partly read.
 */
const threadCandidates = (
  sql: SqlClient.SqlClient,
  cache: ThreadSkillUsesCache,
  threadIds: ReadonlyArray<string>,
  limit: number,
  budget: PayloadBudget,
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
      `).map(
        (row) => [row.threadId, { count: Number(row.count), latest: row.latest ?? "" }] as const,
      ),
    );
    const candidates = new Map<string, ReadonlyArray<Candidate>>();
    let cut = false;
    let scanned = 0;
    for (const threadId of threadIds) {
      const fingerprint = fingerprints.get(threadId) ?? { count: 0, latest: "" };
      const cached = cache.threads.get(threadId);
      const reusable = cached !== undefined && cached.limit === limit ? cached : undefined;
      if (
        reusable &&
        reusable.count === fingerprint.count &&
        reusable.latest === fingerprint.latest
      ) {
        remember(cache, threadId, reusable);
        candidates.set(threadId, reusable.candidates);
        continue;
      }
      if (fingerprint.count === 0) {
        remember(cache, threadId, { ...fingerprint, latestIds: new Set(), limit, candidates: [] });
        candidates.set(threadId, []);
        continue;
      }
      // Let other work run between threads: each scan blocks the main thread.
      if (scanned > 0) yield* Effect.yieldNow;
      scanned += 1;
      const delta = reusable
        ? yield* scanAdded(sql, threadId, reusable, fingerprint, budget)
        : undefined;
      if (delta === "cut" && reusable) {
        // The new items stay unread; the older answer stands, marked partial.
        cut = true;
        candidates.set(threadId, reusable.candidates);
        continue;
      }
      if (delta !== undefined && delta !== "cut") {
        cache.deltaScans += 1;
        remember(cache, threadId, delta);
        candidates.set(threadId, delta.candidates);
        continue;
      }
      cache.scans += 1;
      const full = yield* scanThread(sql, threadId, fingerprint, limit, budget);
      // A thread the budget cut short is not cached, so a later request reads it whole.
      if (full.cut) cut = true;
      else remember(cache, threadId, full.entry);
      candidates.set(threadId, full.entry.candidates);
    }
    return { candidates, cut };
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
  /** Payloads one request reads; the default is {@link THREAD_SKILL_USES_MAX_PAYLOAD_READS}. */
  readonly maxPayloadReads?: number;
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
 * are not live threads are left out. When more than `maxItems` skill uses
 * exist, or the payload budget runs out, the newest are kept and every thread
 * says `complete: false`.
 */
export const readThreadSkillUses = (
  input: ThreadSkillUsesInput,
  options: ReadThreadSkillUsesOptions = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const maxItems = Math.max(1, options.maxItems ?? THREAD_SKILL_USES_MAX_ITEMS);
    const payloadReads = Math.max(
      1,
      options.maxPayloadReads ?? THREAD_SKILL_USES_MAX_PAYLOAD_READS,
    );
    const budget: PayloadBudget = { total: payloadReads, remaining: payloadReads };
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
    // 1418: automatic reviews may have no delegation edge. Materialize only
    // this project's review links, once per explicit activity request. Keep
    // the board and closed-header skill reads off the project scan.
    const reviews = input.includeActivity
      ? sql`
      SELECT thread_id, project_id, json_extract(payload_json, '$.reviewOf.threadId') AS parent_id
      FROM orchestration_v2_projection_threads
      WHERE project_id IN (
        SELECT project_id FROM orchestration_v2_projection_threads
        WHERE thread_id IN (SELECT value FROM json_each(${encodeIdList(roots)}))
      ) AND deleted_at IS NULL AND instr(payload_json, '"reviewOf"') > 0
    `
      : sql`SELECT NULL, NULL, NULL WHERE 0`;
    const tree = yield* sql<TreeRow>`
      WITH RECURSIVE reviews(thread_id, project_id, parent_id) AS MATERIALIZED (${reviews}),
      tree(root_id, project_id, thread_id, parent_id, used_by, depth, visited) AS (
        SELECT thread_id, project_id, thread_id, NULL, 'thread', 0, '|' || thread_id || '|'
        FROM orchestration_v2_projection_threads
        WHERE thread_id IN (SELECT value FROM json_each(${encodeIdList(roots)}))
        UNION
        SELECT tree.root_id, tree.project_id, child.thread_id, tree.thread_id,
          CASE edge.origin WHEN 'app_owned' THEN 'worker' ELSE 'subagent' END,
          tree.depth + 1, tree.visited || child.thread_id || '|'
        FROM tree
        JOIN orchestration_v2_projection_subagents edge ON edge.thread_id = tree.thread_id
        JOIN orchestration_v2_projection_threads child ON child.thread_id = edge.child_thread_id
          AND child.project_id = tree.project_id AND child.deleted_at IS NULL
        WHERE tree.depth < ${THREAD_SKILL_USES_MAX_DEPTH}
          AND instr(tree.visited, '|' || child.thread_id || '|') = 0
        UNION
        SELECT tree.root_id, tree.project_id, r.thread_id, tree.thread_id, 'worker',
          tree.depth + 1, tree.visited || r.thread_id || '|'
        FROM tree JOIN reviews r ON r.parent_id = tree.thread_id AND r.project_id = tree.project_id
        WHERE tree.depth < ${THREAD_SKILL_USES_MAX_DEPTH}
          AND instr(tree.visited, '|' || r.thread_id || '|') = 0
      )
      SELECT root_id AS "rootId", thread_id AS "threadId", parent_id AS "parentId",
        used_by AS "usedBy", depth FROM tree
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

    // The newest `maxItems` uses over the whole set: each thread's own newest
    // `maxItems + 1` hold them, and one more says whether any were left out.
    const activity = input.includeActivity
      ? yield* readThreadActivity(sql, threadIds, sourcesOf, THREAD_SKILL_USES_MAX_DEPTH)
      : undefined;
    const perThread = yield* threadCandidates(sql, cache, threadIds, maxItems + 1, budget);
    const items = [...perThread.candidates.entries()]
      .flatMap(([threadId, candidates]) => candidates.map((candidate) => ({ threadId, candidate })))
      .toSorted((a, b) => newestFirst(a.candidate, b.candidate));
    const complete = !perThread.cut && items.length <= maxItems;
    const usesOf = new Map<string, ItemSkillUse[]>();
    for (const { threadId, candidate } of items.slice(0, maxItems)) {
      const uses = usesOf.get(threadId) ?? [];
      uses.push(candidate.use);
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
      return {
        threadId: ThreadId.make(rootId),
        complete,
        skills,
        ...(activity ? { activity: activity.get(rootId) } : {}),
      };
    });
    return { threads } satisfies ThreadSkillUsesSnapshot;
  }).pipe(
    Effect.tapError((cause) => Effect.logWarning("thread skill uses read failed", cause)),
    Effect.mapError(() => new ThreadSkillUsesError({})),
    Effect.withSpan("project.threadSkillUses.read"),
  );
