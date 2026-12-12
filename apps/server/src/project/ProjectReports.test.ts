import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect, it } from "vite-plus/test";

import * as Persistence from "../persistence/Sqlite.ts";
import {
  forgetProjectReports,
  projectReportsFromRows,
  PROJECT_REPORT_ROWS_PER_THREAD,
  readProjectReportRows,
  readProjectReports,
  type ProjectReportRow,
} from "./ProjectReports.ts";

const TOOL = "mcp__studio-code__html_render";
const pageId = (thread: string, n: number) =>
  `${thread}-0000000${n}-0000-4000-8000-00000000000${n}-html`;
const row = (
  threadId: string,
  attachmentId: string,
  title: string,
  publishedAt: string,
  extra: Record<string, unknown> = {},
  toolName: string | null = TOOL,
): ProjectReportRow => ({
  threadId,
  toolName,
  output: JSON.stringify({ htmlRender: { attachmentId, title, height: 400, ...extra } }),
  publishedAt,
});

describe("projectReportsFromRows", () => {
  it("keeps the newest version of each thread's title, newest first", () => {
    const reports = projectReportsFromRows(
      [
        row("t1", pageId("t1", 3), "Weekly", "2026-12-10T03:00:00.000Z"),
        row("t2", pageId("t2", 2), "Weekly", "2026-12-10T02:00:00.000Z"),
        row("t1", pageId("t1", 1), "Weekly", "2026-12-10T01:00:00.000Z"),
      ],
      () => true,
    );
    expect(reports).toEqual([
      {
        threadId: "t1",
        attachmentId: pageId("t1", 3),
        title: "Weekly",
        publishedAt: "2026-12-10T03:00:00.000Z",
      },
      {
        threadId: "t2",
        attachmentId: pageId("t2", 2),
        title: "Weekly",
        publishedAt: "2026-12-10T02:00:00.000Z",
      },
    ]);
  });

  it("falls back to an older version when the newest page file is gone", () => {
    const reports = projectReportsFromRows(
      [
        row("t1", pageId("t1", 2), "Weekly", "2026-12-10T02:00:00.000Z"),
        row("t1", pageId("t1", 1), "Weekly", "2026-12-10T01:00:00.000Z"),
      ],
      (id) => id === pageId("t1", 1),
    );
    expect(reports.map((report) => report.attachmentId)).toEqual([pageId("t1", 1)]);
  });

  it("drops visuals, another thread's page, failed calls, other tools and unreadable output", () => {
    const reports = projectReportsFromRows(
      [
        row("t1", pageId("t1", 1), "Diagram", "2026-12-10T05:00:00.000Z", { kind: "visual" }),
        row("fork", pageId("t1", 2), "Copied", "2026-12-10T04:00:00.000Z"),
        {
          threadId: "t1",
          toolName: TOOL,
          output: JSON.stringify({ isError: true, htmlRender: { attachmentId: pageId("t1", 3) } }),
          publishedAt: "2026-12-10T03:00:00.000Z",
        },
        row("t1", pageId("t1", 4), "Other", "2026-12-10T02:00:00.000Z", {}, "mcp__x__read_file"),
        { threadId: "t1", toolName: TOOL, output: null, publishedAt: "2026-12-10T01:00:00.000Z" },
        { threadId: "t1", toolName: TOOL, output: "{", publishedAt: "2026-12-10T01:00:00.000Z" },
      ],
      () => true,
    );
    expect(reports).toEqual([]);
  });

  it("accepts a provider's suffixed tool name and only html page ids", () => {
    const reports = projectReportsFromRows(
      [
        row("t1", pageId("t1", 1), "Suffixed", "2026-12-10T03:00:00.000Z", {}, `${TOOL} completed`),
        row("t1", pageId("t1", 2).replace(/-html$/, "-pdf"), "Weekly", "2026-12-10T02:00:00.000Z"),
        row(
          "t1",
          pageId("t1", 4).replace("0000-4000", "0000-4ABC"),
          "Weekly",
          "2026-12-10T01:30:00.000Z",
        ),
        row("t1", pageId("t1", 3), "Weekly", "2026-12-10T01:00:00.000Z"),
      ],
      () => true,
    );
    expect(reports.map((report) => report.attachmentId)).toEqual([
      pageId("t1", 1),
      pageId("t1", 3),
    ]);
  });

  it("stops at the limit", () => {
    const rows = [1, 2, 3].map((n) =>
      row("t1", pageId("t1", n), `Page ${n}`, `2026-12-10T0${n}:00:00.000Z`),
    );
    expect(projectReportsFromRows(rows, () => true, 2)).toHaveLength(2);
  });
});

describe("readProjectReportRows", () => {
  effectIt.effect(
    "lists completed html_render pages of the project's live threads on this machine",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const thread = (id: string, project: string, deletedAt: string | null) =>
          sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, deleted_at, payload_json)
          VALUES (${id}, ${project}, 'T', 'codex', 'full-access', 'default', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', ${deletedAt}, '{}')`;
        let ordinal = 0;
        const item = (
          threadId: string,
          page: string,
          title: string,
          status: string,
          at: string,
        ) => {
          ordinal += 1;
          return sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
          VALUES (${`item-${ordinal}`}, ${threadId}, ${ordinal}, 'dynamic_tool', ${status}, ${at},
            ${JSON.stringify({ toolName: TOOL, completedAt: at, output: { htmlRender: { attachmentId: page, title, height: 400 } } })})`;
        };
        yield* thread("live", "p1", null);
        yield* thread("gone", "p1", "2026-12-10T00:00:00.000Z");
        yield* thread("elsewhere", "p2", null);
        const present = [
          pageId("live", 1),
          pageId("gone", 2),
          pageId("elsewhere", 3),
          pageId("live", 4),
        ];
        yield* item("live", pageId("live", 1), "Report", "completed", "2026-12-10T01:00:00.000Z");
        yield* item(
          "gone",
          pageId("gone", 2),
          "Deleted thread",
          "completed",
          "2026-12-10T02:00:00.000Z",
        );
        yield* item(
          "elsewhere",
          pageId("elsewhere", 3),
          "Other project",
          "completed",
          "2026-12-10T03:00:00.000Z",
        );
        yield* item(
          "live",
          pageId("live", 4),
          "Still running",
          "running",
          "2026-12-10T04:00:00.000Z",
        );
        yield* item(
          "live",
          pageId("live", 5),
          "No file here",
          "completed",
          "2026-12-10T05:00:00.000Z",
        );

        const rows = yield* readProjectReportRows("p1");
        const onDisk = new Set(present);
        const reports = projectReportsFromRows(rows, (id) => onDisk.has(id));
        expect(reports).toEqual([
          {
            threadId: "live",
            threadTitle: "T",
            attachmentId: pageId("live", 1),
            title: "Report",
            publishedAt: "2026-12-10T01:00:00.000Z",
          },
        ]);
      }).pipe(Effect.provide(Persistence.layerMemory)),
  );

  effectIt.effect("lets one thread spend at most its share of rows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const id of ["busy", "quiet"])
        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, deleted_at, payload_json)
          VALUES (${id}, 'p1', 'T', 'codex', 'full-access', 'default', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', NULL, '{}')`;
      const insert = (threadId: string, n: number, at: string) =>
        sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
          VALUES (${`${threadId}-${n}`}, ${threadId}, ${n}, 'dynamic_tool', 'completed', ${at},
            ${JSON.stringify({ toolName: TOOL, completedAt: at, output: { htmlRender: { attachmentId: `${threadId}-${n}`, title: `P${n}`, height: 400 } } })})`;
      yield* insert("quiet", 1, "2026-12-09T00:00:00.000Z");
      // A diagram carries htmlRender too, but spends none of a thread's share.
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
        VALUES ('visual-1', 'quiet', 0, 'dynamic_tool', 'completed', '2026-12-11T00:00:00.000Z',
          ${JSON.stringify({ toolName: "mcp__studio-code__show_visual", output: { htmlRender: { attachmentId: "quiet-v", title: "D", height: 1, kind: "visual" } } })})`;
      for (let n = 1; n <= PROJECT_REPORT_ROWS_PER_THREAD + 5; n += 1)
        yield* insert("busy", n, `2026-12-10T${String(n % 24).padStart(2, "0")}:00:00.000Z`);
      const rows = yield* readProjectReportRows("p1");
      expect(rows.filter((r) => r.threadId === "busy")).toHaveLength(
        PROJECT_REPORT_ROWS_PER_THREAD,
      );
      expect(rows.filter((r) => r.threadId === "quiet")).toHaveLength(1);
    }).pipe(Effect.provide(Persistence.layerMemory)),
  );

  effectIt.effect(
    "pre-filters by on-disk -html.html attachments and carries owning thread titles",
    () =>
      Effect.gen(function* () {
        forgetProjectReports();
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "project-reports-" });
        yield* Effect.addFinalizer(() => Effect.sync(() => forgetProjectReports()));

        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, deleted_at, payload_json)
          VALUES ('archived-author', 'p1', 'Quarterly Review', 'codex', 'full-access', 'default', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', NULL, '{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
          VALUES ('item-1', 'archived-author', 1, 'dynamic_tool', 'completed', '2026-12-10T01:00:00.000Z',
            ${JSON.stringify({ toolName: TOOL, completedAt: "2026-12-10T01:00:00.000Z", output: { htmlRender: { attachmentId: pageId("archived-author", 1), title: "Q4 Deck", height: 400 } } })})`;

        // Empty attachmentsDir short-circuits without returning missing pages.
        const emptyReports = yield* readProjectReports({
          projectId: "p1",
          attachmentsDir: dir,
        });
        expect(emptyReports).toEqual([]);

        // Missing attachmentsDir also short-circuits cleanly.
        const missingReports = yield* readProjectReports({
          projectId: "p1",
          attachmentsDir: path.join(dir, "does-not-exist"),
        });
        expect(missingReports).toEqual([]);

        // Writing the on-disk html attachment returns the report with its thread title.
        forgetProjectReports();
        yield* fs.writeFileString(
          path.join(dir, `${pageId("archived-author", 1)}.html`),
          "<html></html>",
        );
        const found = yield* readProjectReports({
          projectId: "p1",
          attachmentsDir: dir,
        });
        expect(found).toEqual([
          {
            threadId: "archived-author",
            threadTitle: "Quarterly Review",
            attachmentId: pageId("archived-author", 1),
            title: "Q4 Deck",
            publishedAt: "2026-12-10T01:00:00.000Z",
          },
        ]);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(Persistence.layerMemory, NodeServices.layer)),
      ),
  );
});
