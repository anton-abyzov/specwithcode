/**
 * The reports a project's threads published with `html_render`, for the
 * Library snapshot the Artifacts tab reads (1776). One per thread and title,
 * the newest, and only pages whose file this machine still has: a thread
 * continued elsewhere, a fork of a deleted thread or a cleaned store has
 * references without pages, and those are not listed.
 */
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
/** `html_render` with any provider prefix or suffix; `!` escapes the underscore. */
const HTML_RENDER_NAME_PATTERN = "%html!_render%";

const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export interface ProjectReportRow {
  readonly threadId: string;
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
    });
  }
  return reports;
}

/**
 * The project's completed `html_render` items, newest first, before deduplication. The name
 * filter keeps a provider's suffixed name (`html_render completed`) and leaves out
 * `show_visual`; `htmlRenderFromToolItem` then checks the name exactly.
 */
export const readProjectReportRows = (projectId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<ProjectReportRow>`
      SELECT "threadId", "toolName", "output", "publishedAt"
      FROM (
        SELECT
          item.thread_id AS "threadId",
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
    const rows = yield* readProjectReportRows(input.projectId);
    const reports = projectReportsFromRows(
      rows,
      (attachmentId) =>
        resolveAttachmentPathById({ attachmentsDir: input.attachmentsDir, attachmentId }) !== null,
    );
    reportCache.set(key, { at: now, reports });
    return reports;
  });
