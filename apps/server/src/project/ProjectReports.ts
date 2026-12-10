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
import { HTML_RENDER_TOOL_NAME } from "@specweave-studio/shared/htmlRender";
import { htmlRenderFromToolItem } from "@specweave-studio/shared/toolOutput";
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
export const PROJECT_REPORT_ROW_LIMIT = 1000;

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
    if (segment === null || parseThreadSegmentFromAttachmentId(page.attachmentId) !== segment) {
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

/** The project's completed `html_render` items, newest first, before deduplication. */
export const readProjectReportRows = (projectId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<ProjectReportRow>`
      SELECT
        item.thread_id AS "threadId",
        json_extract(item.payload_json, '$.toolName') AS "toolName",
        json_extract(item.payload_json, '$.output') AS "output",
        COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) AS "publishedAt"
      FROM orchestration_v2_projection_threads AS thread
      JOIN orchestration_v2_projection_turn_items AS item ON item.thread_id = thread.thread_id
      WHERE thread.project_id = ${projectId}
        AND thread.deleted_at IS NULL
        AND item.type = 'dynamic_tool'
        AND item.status = 'completed'
        AND json_extract(item.payload_json, '$.toolName') LIKE ${`%${HTML_RENDER_TOOL_NAME}`}
      ORDER BY "publishedAt" DESC
      LIMIT ${PROJECT_REPORT_ROW_LIMIT}
    `;
  });

/** The project's reports on this machine, newest first. */
export const readProjectReports = (input: {
  readonly projectId: string;
  readonly attachmentsDir: string;
}) =>
  readProjectReportRows(input.projectId).pipe(
    Effect.map((rows) =>
      projectReportsFromRows(
        rows,
        (attachmentId) =>
          resolveAttachmentPathById({ attachmentsDir: input.attachmentsDir, attachmentId }) !==
          null,
      ),
    ),
  );
