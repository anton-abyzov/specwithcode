import {
  IsoDateTime,
  OrchestrationThreadSearchSource,
  type OrchestrationSearchThreadsInput,
  type OrchestrationSearchThreadsResult,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import {
  firstSearchTermOffset,
  matchedSearchTermIndexes,
  meaningfulSearchTerms,
  minimumSearchTermMatches,
  searchTermVariants,
  searchTimeWindow,
  type SearchTimeWindow,
} from "@specweave-studio/shared/meaningfulSearch";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

/** Carries no query text: search input is user content. */
export class ThreadSearchError extends Schema.TaggedError<ThreadSearchError>()(
  "ThreadSearchError",
  {
    operation: Schema.Literals(["query", "decode"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Thread search ${this.operation} failed.`;
  }
}

const ProjectScope = Schema.NullOr(Schema.Array(ProjectId));
const SearchRequest = Schema.Struct({
  pattern: Schema.String,
  limit: Schema.Int,
  projectIds: ProjectScope,
});
const SearchRow = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  source: OrchestrationThreadSearchSource,
  matchText: Schema.String,
  messageCreatedAt: Schema.NullOr(IsoDateTime),
});

const MeaningRequest = Schema.Struct({
  projectIds: ProjectScope,
  variantsPerTerm: Schema.Array(Schema.Array(Schema.String)),
  windowFromIso: Schema.NullOr(Schema.String),
  windowToIso: Schema.NullOr(Schema.String),
  limit: Schema.Int,
});
const MeaningRow = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  source: OrchestrationThreadSearchSource,
  matchText: Schema.String,
  messageCreatedAt: Schema.NullOr(IsoDateTime),
});
type MeaningRow = typeof MeaningRow.Type;

/**
 * Candidate messages read for a meaning search: messages inside a spoken time
 * window first, then the most terms matched, then the newest.
 */
const MEANING_SCAN_LIMIT = 2_000;
/**
 * Characters of each message a meaning search reads. Pasted logs and long
 * answers rarely state their subject after the opening; exact search still
 * reads the whole text.
 */
const MEANING_TEXT_LIMIT = 4_000;

function escapeLikePattern(value: string): string {
  return value.replaceAll("!", "!!").replaceAll("%", "!%").replaceAll("_", "!_");
}

function foldAsciiCase(value: string): string {
  return value.replace(/[A-Z]/g, (character) => character.toLowerCase());
}

/** At most 240 characters, centred near the first match. */
function buildSearchSnippet(text: string, findMatch: (normalizedText: string) => number): string {
  const normalizedText = text.replace(/\s+/g, " ").trim();
  if (normalizedText.length <= 240) {
    return normalizedText;
  }
  const matchIndex = findMatch(normalizedText);
  const bodyLength = 236;
  const idealStart = Math.max(0, matchIndex - 72);
  const start = Math.min(idealStart, normalizedText.length - bodyLength);
  const end = Math.min(normalizedText.length, start + bodyLength);
  return `${start > 0 ? "…" : ""}${normalizedText.slice(start, end)}${
    end < normalizedText.length ? "…" : ""
  }`;
}

const exactMatchFinder = (query: string) => (normalizedText: string) =>
  foldAsciiCase(normalizedText).indexOf(foldAsciiCase(query.replace(/\s+/g, " ").trim()));

interface ThreadMeaning {
  readonly best: MeaningRow;
  readonly bestHits: number;
  readonly covered: Set<number>;
  inWindow: boolean;
  latestMs: number;
}

/** The query's time window in the server's zone, which is the user's machine. */
function spokenTimeWindow(query: string, nowMs: number): SearchTimeWindow | null {
  return searchTimeWindow(query, DateTime.toDateUtc(DateTime.makeUnsafe(nowMs)));
}

function isoFromMs(ms: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(ms));
}

const isoMs = (value: string | null): number => (value === null ? 0 : Date.parse(value));

/**
 * Ranks meaning candidates by thread: terms covered by the title and matching
 * messages, the best single message, and whether the thread was active in the
 * named time window. A thread must cover most of the terms.
 */
export function rankMeaningCandidates(
  rows: ReadonlyArray<MeaningRow>,
  terms: ReadonlyArray<string>,
  timeWindow: SearchTimeWindow | null,
): Array<{ readonly row: MeaningRow; readonly hits: number }> {
  const threads = new Map<string, ThreadMeaning>();
  for (const row of rows) {
    const hits = matchedSearchTermIndexes(row.matchText, terms);
    if (terms.length > 0 && hits.length === 0) continue;
    const createdMs = isoMs(row.messageCreatedAt);
    const inWindow =
      timeWindow !== null && createdMs >= timeWindow.fromMs && createdMs <= timeWindow.toMs;
    const existing = threads.get(row.threadId);
    if (existing === undefined) {
      threads.set(row.threadId, {
        best: row,
        bestHits: hits.length,
        covered: new Set([...hits, ...matchedSearchTermIndexes(row.title, terms)]),
        inWindow,
        latestMs: createdMs,
      });
      continue;
    }
    for (const index of hits) existing.covered.add(index);
    existing.inWindow ||= inWindow;
    existing.latestMs = Math.max(existing.latestMs, createdMs);
    const better =
      hits.length > existing.bestHits ||
      (hits.length === existing.bestHits &&
        (row.source === "user" ? 0 : 1) < (existing.best.source === "user" ? 0 : 1)) ||
      (hits.length === existing.bestHits &&
        row.source === existing.best.source &&
        createdMs > isoMs(existing.best.messageCreatedAt));
    if (better) threads.set(row.threadId, { ...existing, best: row, bestHits: hits.length });
  }

  const needed = minimumSearchTermMatches(terms.length);
  const score = (thread: ThreadMeaning) =>
    thread.covered.size * 100 +
    thread.bestHits * 20 +
    (timeWindow === null ? 0 : thread.inWindow ? 150 : -50) +
    (thread.best.source === "user" ? 5 : 0);
  return [...threads.values()]
    .filter(
      (thread) =>
        thread.covered.size >= needed &&
        (timeWindow === null || terms.length > 0 || thread.inWindow),
    )
    .sort(
      (left, right) =>
        score(right) - score(left) ||
        right.latestMs - left.latestMs ||
        left.best.threadId.localeCompare(right.best.threadId),
    )
    .map((thread) => ({ row: thread.best, hits: thread.bestHits }));
}

/**
 * Searches the finished user and assistant messages of active V2 threads in
 * active projects. Legacy V1 transcripts that have not been imported yet are
 * not searched.
 *
 * Exact phrase matches come first, as typed. Then come meaning matches: the
 * query's terms (filler and time words removed, stems and synonyms included,
 * see shared/meaningfulSearch) matched across a thread's title and messages,
 * with threads active in a spoken time window ("last week") ranked higher.
 */
/** Where a search may look. Omitted: every active project on this machine. */
export interface ThreadSearchScope {
  /**
   * Only threads of these projects. Applied in SQL before every limit (exact
   * rows, meaning candidates, time-only rows), so matches elsewhere never use
   * up the results. Empty finds nothing.
   */
  readonly projectIds?: ReadonlyArray<ProjectId>;
}

export class ThreadSearch extends Context.Service<
  ThreadSearch,
  {
    readonly search: (
      input: OrchestrationSearchThreadsInput,
      scope?: ThreadSearchScope,
    ) => Effect.Effect<OrchestrationSearchThreadsResult, ThreadSearchError>;
  }
>()("specweave-studio/orchestration-v2/ThreadSearch") {}

export interface ThreadSearchOptions {
  /** Candidate messages a meaning search reads. Tests lower it. */
  readonly meaningScanLimit?: number;
}

/** @public Service construction with options, for tests. */
export const makeWith = (options: ThreadSearchOptions = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const inProjects = (projectIds: ReadonlyArray<ProjectId> | null) =>
      projectIds === null ? sql`1 = 1` : sql`threads.project_id IN ${sql.in(projectIds)}`;

    // One best match per thread: user messages outrank assistant ones, then the
    // newest message wins. Threads order by match kind, then recency.
    const searchRows = SqlSchema.findAll({
      Request: SearchRequest,
      Result: SearchRow,
      execute: ({ pattern, limit, projectIds }) => sql`
      WITH candidate AS (
        SELECT
          threads.thread_id,
          threads.project_id,
          messages.role,
          json_extract(messages.payload_json, '$.text') AS match_text,
          messages.created_at AS message_created_at,
          messages.message_id,
          threads.updated_at AS thread_updated_at
        FROM orchestration_v2_projection_messages AS messages
        INNER JOIN orchestration_v2_projection_threads AS threads
          ON threads.thread_id = messages.thread_id
        INNER JOIN projection_projects AS projects
          ON projects.project_id = threads.project_id
        WHERE threads.deleted_at IS NULL
          AND threads.archived_at IS NULL
          AND projects.deleted_at IS NULL
          AND messages.streaming = 0
          AND messages.role IN ('user', 'assistant')
          AND ${inProjects(projectIds)}
          AND json_extract(messages.payload_json, '$.text') LIKE ${pattern} ESCAPE '!'
      ),
      ranked AS (
        SELECT
          thread_id,
          project_id,
          role AS source,
          match_text,
          message_created_at,
          CASE role WHEN 'user' THEN 0 ELSE 1 END AS match_rank,
          thread_updated_at,
          ROW_NUMBER() OVER (
            PARTITION BY thread_id
            ORDER BY
              CASE role WHEN 'user' THEN 0 ELSE 1 END ASC,
              message_created_at DESC,
              message_id ASC
          ) AS thread_match_rank
        FROM candidate
      )
      SELECT
        thread_id AS "threadId",
        project_id AS "projectId",
        source,
        match_text AS "matchText",
        message_created_at AS "messageCreatedAt"
      FROM ranked
      WHERE thread_match_rank = 1
      ORDER BY match_rank ASC, thread_updated_at DESC, thread_id ASC
      LIMIT ${limit}
    `,
    });

    // Messages matching any term, most terms first. Without terms, a time-only
    // query ("yesterday") reads the user messages in that window.
    const meaningRows = SqlSchema.findAll({
      Request: MeaningRequest,
      Result: MeaningRow,
      execute: ({ projectIds, variantsPerTerm, windowFromIso, windowToIso, limit }) => {
        const termConditions = variantsPerTerm.map((variants) =>
          sql.or(
            variants.map(
              (variant) => sql`match_text LIKE ${`%${escapeLikePattern(variant)}%`} ESCAPE '!'`,
            ),
          ),
        );
        const hits =
          termConditions.length > 0
            ? sql.join(
                " + ",
                true,
              )(termConditions.map((term) => sql`(CASE WHEN ${term} THEN 1 ELSE 0 END)`))
            : sql`(role = 'user' AND message_created_at BETWEEN ${windowFromIso} AND ${windowToIso})`;
        const inWindow =
          windowFromIso === null
            ? sql`(role = 'user')`
            : sql`(message_created_at BETWEEN ${windowFromIso} AND ${windowToIso})`;
        // "LIMIT -1" keeps each subquery a co-routine, so every message's text is
        // extracted once and every term tested once, not again per reference.
        return sql`
        SELECT
          thread_id AS "threadId",
          project_id AS "projectId",
          title,
          role AS source,
          match_text AS "matchText",
          message_created_at AS "messageCreatedAt"
        FROM (
          SELECT candidate.*, ${hits} AS hits, ${inWindow} AS in_window
          FROM (
            SELECT
              threads.thread_id,
              threads.project_id,
              threads.title,
              messages.role,
              substr(json_extract(messages.payload_json, '$.text'), 1, ${MEANING_TEXT_LIMIT}) AS match_text,
              messages.created_at AS message_created_at,
              messages.message_id
            FROM orchestration_v2_projection_messages AS messages
            INNER JOIN orchestration_v2_projection_threads AS threads
              ON threads.thread_id = messages.thread_id
            INNER JOIN projection_projects AS projects
              ON projects.project_id = threads.project_id
            WHERE threads.deleted_at IS NULL
              AND threads.archived_at IS NULL
              AND projects.deleted_at IS NULL
              AND messages.streaming = 0
              AND messages.role IN ('user', 'assistant')
              AND ${inProjects(projectIds)}
            LIMIT -1
          ) AS candidate
          LIMIT -1
        )
        WHERE hits > 0
        ORDER BY in_window DESC, hits DESC, message_created_at DESC, message_id ASC
        LIMIT ${limit}
      `;
      },
    });

    const toSearchError = (cause: unknown) =>
      new ThreadSearchError({
        operation: Schema.isSchemaError(cause) ? "decode" : "query",
        cause,
      });

    const search: ThreadSearch["Service"]["search"] = Effect.fn("ThreadSearch.search")(
      function* (input, scope) {
        const limit = input.limit ?? 50;
        const projectIds = scope?.projectIds ?? null;
        if (projectIds !== null && projectIds.length === 0) return { matches: [] };
        const rows = yield* searchRows({
          pattern: `%${escapeLikePattern(input.query)}%`,
          limit,
          projectIds,
        }).pipe(Effect.mapError(toSearchError));
        const matches: Array<OrchestrationSearchThreadsResult["matches"][number]> = rows.map(
          (row) => ({
            threadId: row.threadId,
            projectId: row.projectId,
            source: row.source,
            snippet: buildSearchSnippet(row.matchText, exactMatchFinder(input.query)),
            messageCreatedAt: row.messageCreatedAt,
          }),
        );
        if (matches.length >= limit) return { matches };

        const terms = meaningfulSearchTerms(input.query);
        const timeWindow = spokenTimeWindow(input.query, yield* Clock.currentTimeMillis);
        if (terms.length === 0 && timeWindow === null) return { matches };
        const candidates = yield* meaningRows({
          projectIds,
          variantsPerTerm: terms.map(searchTermVariants),
          windowFromIso: timeWindow === null ? null : isoFromMs(timeWindow.fromMs),
          windowToIso: timeWindow === null ? null : isoFromMs(timeWindow.toMs),
          limit: options.meaningScanLimit ?? MEANING_SCAN_LIMIT,
        }).pipe(Effect.mapError(toSearchError));
        const seen = new Set<string>(matches.map((match) => match.threadId));
        for (const { row } of rankMeaningCandidates(candidates, terms, timeWindow)) {
          if (matches.length >= limit) break;
          if (seen.has(row.threadId)) continue;
          seen.add(row.threadId);
          matches.push({
            threadId: row.threadId,
            projectId: row.projectId,
            source: row.source,
            snippet: buildSearchSnippet(row.matchText, (text) =>
              firstSearchTermOffset(text, terms),
            ),
            messageCreatedAt: row.messageCreatedAt,
          });
        }
        return { matches };
      },
    );

    return ThreadSearch.of({ search });
  });

/** @public Service construction is part of the canonical Effect module API. */
export const make = makeWith();

export const layer = Layer.effect(ThreadSearch, make);

/** @public A layer with options, for tests. */
export const layerWith = (options: ThreadSearchOptions) =>
  Layer.effect(ThreadSearch, makeWith(options));
