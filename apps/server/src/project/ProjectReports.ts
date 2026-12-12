// @effect-diagnostics nodeBuiltinImport:off
/**
 * The reports a project's threads published with `html_render`, for the
 * Library snapshot the Artifacts tab reads (1776). One per thread and title,
 * the newest, and only pages whose file this machine still has: a thread
 * continued elsewhere, a fork of a deleted thread or a cleaned store has
 * references without pages, and those are not listed.
 */
import * as NodeFSP from "node:fs/promises";

import {
  PROJECT_LIBRARY_REPORT_LIMIT,
  type ProjectLibraryReport,
} from "@specweave-studio/contracts";
import { htmlRenderFromToolItem } from "@specweave-studio/shared/toolOutput";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";

/** Rows read before deduplication; a thread that republished one title often spends several. */
export const PROJECT_REPORT_ROW_LIMIT = 2000;
/** Rows one thread may spend, so a thread that publishes all day cannot crowd out the rest. */
export const PROJECT_REPORT_ROWS_PER_THREAD = 50;
/** How long one read is reused: the Library is read again every few seconds while it is open. */
export const PROJECT_REPORT_CACHE_MS = 30_000;
/** Only an `html_render` page: `<thread segment>-<uuid>-html`, as `HtmlRender.publish` mints it. */
const HTML_PAGE_ID = /-html$/;
/** On-disk filename suffix for `html_render` pages (`resolveAttachmentPathById` resolves `-html` to `.html`). */
const HTML_PAGE_FILENAME_SUFFIX = "-html.html";
/** `html_render` with any provider prefix or suffix; `!` escapes the underscore. */
const HTML_RENDER_NAME_PATTERN = "%html!_render%";
/** Keep SQLite `IN (...)` clauses well below the default 999-parameter ceiling. */
const THREAD_ID_CHUNK_SIZE = 500;

const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export interface ProjectReportRow {
  readonly threadId: string;
  readonly threadTitle?: string | null;
  readonly toolName: string | null;
  readonly output: string | null;
  readonly publishedAt: string;
}

/**
 * Pure: rows newest first to reports. A page another thread minted (a fork's
 * copy) is that thread's, so it is skipped; a visual is a diagram, not a report.
 */
export function projectReportsFromRows(
  rows: ReadonlyArray<ProjectReportRow>,
  pageExists: (attachmentId: string) => boolean,
  limit: number = PROJECT_LIBRARY_REPORT_LIMIT,
): ProjectLibraryReport[] {
  const seen = new Set<string>();
  const reports: ProjectLibraryReport[] = [];
  for (const row of rows) {
    if (reports.length >= limit) break;
    const output = Option.getOrNull(parseJson(row.output));
    if (output === null) continue;
    const page = htmlRenderFromToolItem({ toolName: row.toolName, output });
    if (!page || page.kind === "visual") continue;
    const segment = toSafeThreadAttachmentSegment(row.threadId);
    if (
      segment === null ||
      !HTML_PAGE_ID.test(page.attachmentId) ||
      // The app reads page ids in lowercase only (`isThreadPageId`).
      page.attachmentId !== page.attachmentId.toLowerCase() ||
      parseThreadSegmentFromAttachmentId(page.attachmentId) !== segment
    ) {
      continue;
    }
    const key = `${row.threadId}\u0000${page.title}`;
    if (seen.has(key)) continue;
    // A newer version whose file is gone does not hide an older one that is here.
    if (!pageExists(page.attachmentId)) continue;
    seen.add(key);
    reports.push({
      threadId: row.threadId,
      attachmentId: page.attachmentId,
      title: page.title,
      publishedAt: row.publishedAt,
      ...(typeof row.threadTitle === "string" && row.threadTitle.length > 0
        ? { threadTitle: row.threadTitle }
        : {}),
    });
  }
  return reports;
}

interface HtmlAttachmentIndex {
  readonly attachmentIds: ReadonlySet<string>;
  readonly threadSegments: ReadonlySet<string>;
}

/**
 * Scan `attachmentsDir` for `-html.html` pages minted by `html_render`.
 * Returns `null` only if the directory cannot be listed (other than `ENOENT`),
 * in which case callers fall back to an unfiltered SQL read.
 */
const scanHtmlAttachments = (attachmentsDir: string) =>
  Effect.tryPromise({
    try: async (): Promise<HtmlAttachmentIndex | null> => {
      let entries: string[];
      try {
        entries = await NodeFSP.readdir(attachmentsDir);
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: unknown }).code === "ENOENT"
        ) {
          return { attachmentIds: new Set(), threadSegments: new Set() };
        }
        return null;
      }
      const attachmentIds = new Set<string>();
      const threadSegments = new Set<string>();
      for (const fileName of entries) {
        if (!fileName.endsWith(HTML_PAGE_FILENAME_SUFFIX)) continue;
        const attachmentId = fileName.slice(0, -".html".length);
        if (attachmentId !== attachmentId.toLowerCase()) continue;
        const segment = parseThreadSegmentFromAttachmentId(attachmentId);
        if (segment === null) continue;
        attachmentIds.add(attachmentId);
        threadSegments.add(segment);
      }
      return { attachmentIds, threadSegments };
    },
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));

/**
 * The project's completed `html_render` items, newest first, before deduplication. The name
 * filter keeps a provider's suffixed name (`html_render completed`) and leaves out
 * `show_visual`; `htmlRenderFromToolItem` then checks the name exactly.
 *
 * When `candidateThreadIds` is supplied (from the on-disk `-html.html` attachment index),
 * the query touches only those threads via the `thread_id` index instead of scanning every
 * `dynamic_tool` row in the project.
 */
export const readProjectReportRows = (
  projectId: string,
  candidateThreadIds?: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (candidateThreadIds !== undefined) {
      if (candidateThreadIds.length === 0) return [] as ReadonlyArray<ProjectReportRow>;
      const collected: Array<ProjectReportRow & { readonly ordinal?: number }> = [];
      for (let offset = 0; offset < candidateThreadIds.length; offset += THREAD_ID_CHUNK_SIZE) {
        const chunk = candidateThreadIds.slice(offset, offset + THREAD_ID_CHUNK_SIZE);
        const rows = yield* sql<ProjectReportRow & { readonly ordinal: number }>`
          SELECT "threadId", "threadTitle", "toolName", "output", "publishedAt", "ordinal"
          FROM (
            SELECT
              item.thread_id AS "threadId",
              thread.title AS "threadTitle",
              json_extract(item.payload_json, '$.toolName') AS "toolName",
              json_extract(item.payload_json, '$.output') AS "output",
              COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) AS "publishedAt",
              item.ordinal AS "ordinal",
              ROW_NUMBER() OVER (
                PARTITION BY item.thread_id
                ORDER BY COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) DESC,
                  item.ordinal DESC
              ) AS "threadRank"
            FROM orchestration_v2_projection_threads AS thread
            JOIN orchestration_v2_projection_turn_items AS item ON item.thread_id = thread.thread_id
            WHERE thread.project_id = ${projectId}
              AND thread.deleted_at IS NULL
              AND ${sql.in("thread.thread_id", chunk)}
              AND item.type = 'dynamic_tool'
              AND item.status = 'completed'
              AND json_extract(item.payload_json, '$.toolName') LIKE ${HTML_RENDER_NAME_PATTERN} ESCAPE '!'
          )
          WHERE "threadRank" <= ${PROJECT_REPORT_ROWS_PER_THREAD}
          ORDER BY "publishedAt" DESC, "ordinal" DESC
          LIMIT ${PROJECT_REPORT_ROW_LIMIT}
        `;
        collected.push(...rows);
      }
      if (candidateThreadIds.length > THREAD_ID_CHUNK_SIZE) {
        collected.sort(
          (left, right) =>
            right.publishedAt.localeCompare(left.publishedAt) ||
            (right.ordinal ?? 0) - (left.ordinal ?? 0),
        );
      }
      return collected
        .slice(0, PROJECT_REPORT_ROW_LIMIT)
        .map(({ threadId, threadTitle, toolName, output, publishedAt }): ProjectReportRow => ({
          threadId,
          ...(threadTitle !== undefined ? { threadTitle } : {}),
          toolName,
          output,
          publishedAt,
        }));
    }
    return yield* sql<ProjectReportRow>`
      SELECT "threadId", "threadTitle", "toolName", "output", "publishedAt"
      FROM (
        SELECT
          item.thread_id AS "threadId",
          thread.title AS "threadTitle",
          json_extract(item.payload_json, '$.toolName') AS "toolName",
          json_extract(item.payload_json, '$.output') AS "output",
          COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) AS "publishedAt",
          item.ordinal AS "ordinal",
          ROW_NUMBER() OVER (
            PARTITION BY item.thread_id
            ORDER BY COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) DESC,
              item.ordinal DESC
          ) AS "threadRank"
        FROM orchestration_v2_projection_threads AS thread
        JOIN orchestration_v2_projection_turn_items AS item ON item.thread_id = thread.thread_id
        WHERE thread.project_id = ${projectId}
          AND thread.deleted_at IS NULL
          AND item.type = 'dynamic_tool'
          AND item.status = 'completed'
          AND json_extract(item.payload_json, '$.toolName') LIKE ${HTML_RENDER_NAME_PATTERN} ESCAPE '!'
      )
      WHERE "threadRank" <= ${PROJECT_REPORT_ROWS_PER_THREAD}
      ORDER BY "publishedAt" DESC, "ordinal" DESC
      LIMIT ${PROJECT_REPORT_ROW_LIMIT}
    `;
  });

const readMatchingProjectThreadIds = (projectId: string, threadSegments: ReadonlySet<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threads = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId"
      FROM orchestration_v2_projection_threads
      WHERE project_id = ${projectId}
        AND deleted_at IS NULL
    `;
    const matched: string[] = [];
    for (const thread of threads) {
      const segment = toSafeThreadAttachmentSegment(thread.threadId);
      if (segment !== null && threadSegments.has(segment)) {
        matched.push(thread.threadId);
      }
    }
    return matched;
  });

const reportCache = new Map<
  string,
  { readonly at: number; readonly reports: ReadonlyArray<ProjectLibraryReport> }
>();

/** Drops the cached reads; tests start clean with it. */
export function forgetProjectReports(): void {
  reportCache.clear();
}

/** The project's reports on this machine, newest first; one read serves for {@link PROJECT_REPORT_CACHE_MS}. */
export const readProjectReports = (input: {
  readonly projectId: string;
  readonly attachmentsDir: string;
}) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const key = `${input.attachmentsDir}\u0000${input.projectId}`;
    const cached = reportCache.get(key);
    if (cached && now - cached.at < PROJECT_REPORT_CACHE_MS) return cached.reports;
    const htmlIndex = yield* scanHtmlAttachments(input.attachmentsDir);
    if (htmlIndex !== null && htmlIndex.threadSegments.size === 0) {
      reportCache.set(key, { at: now, reports: [] });
      return [] as ReadonlyArray<ProjectLibraryReport>;
    }
    let rows: ReadonlyArray<ProjectReportRow>;
    if (htmlIndex !== null) {
      const candidateThreadIds = yield* readMatchingProjectThreadIds(
        input.projectId,
        htmlIndex.threadSegments,
      );
      if (candidateThreadIds.length === 0) {
        reportCache.set(key, { at: now, reports: [] });
        return [] as ReadonlyArray<ProjectLibraryReport>;
      }
      rows = yield* readProjectReportRows(input.projectId, candidateThreadIds);
    } else {
      rows = yield* readProjectReportRows(input.projectId);
    }
    const reports = projectReportsFromRows(
      rows,
      htmlIndex !== null
        ? (attachmentId) => htmlIndex.attachmentIds.has(attachmentId)
        : (attachmentId) =>
            resolveAttachmentPathById({ attachmentsDir: input.attachmentsDir, attachmentId }) !==
            null,
    );
    reportCache.set(key, { at: now, reports });
    return reports;
  });
