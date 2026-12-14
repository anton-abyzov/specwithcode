import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";

import { runMigrations } from "../Migrations.ts";
import Migration0081 from "./081_ShellThreadArchiveIndexes.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

const INDEXES = {
  orchestration_v2_projection_threads_active_updated_idx: ["updated_at", "thread_id"],
  orchestration_v2_projection_threads_archived_updated_idx: ["updated_at", "thread_id"],
  orchestration_v2_projection_threads_live_updated_idx: ["updated_at", "thread_id"],
};

layer("081_ShellThreadArchiveIndexes", (it) => {
  it.effect("adds partial active/archived/live indexes used without temp B-tree sorts", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 80 });

      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
         created_at, updated_at, archived_at, deleted_at, payload_json)
        VALUES
          ('t-active', 'p1', 'Active', 'codex', 'full-access', 'default', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL, NULL, '{}'),
          ('t-archived', 'p1', 'Archived', 'codex', 'full-access', 'default', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z', NULL, 'not json')`;

      yield* runMigrations({ toMigrationInclusive: 81 });
      // Idempotent on re-run.
      yield* Migration0081;

      const found = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'orchestration_v2_projection_threads_%'
      `;
      const foundNames = found.map((row) => row.name);
      for (const [name, expectedCols] of Object.entries(INDEXES)) {
        assert.include(foundNames, name);
        const cols = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_index_info(${name}) ORDER BY seqno
        `;
        assert.deepStrictEqual(
          cols.map((col) => col.name),
          expectedCols,
        );
      }

      const plan = (rows: ReadonlyArray<{ readonly detail: string }>) =>
        rows.map((row) => row.detail).join("\n");

      const activePlan = plan(
        yield* sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN
          SELECT t.thread_id
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
          ORDER BY t.updated_at ASC, t.thread_id ASC`,
      );
      assert.include(activePlan, "orchestration_v2_projection_threads_active_updated_idx");
      assert.notInclude(activePlan, "TEMP B-TREE");

      const archivedPlan = plan(
        yield* sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN
          SELECT t.thread_id
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL AND t.archived_at IS NOT NULL
          ORDER BY t.updated_at ASC, t.thread_id ASC`,
      );
      assert.include(archivedPlan, "orchestration_v2_projection_threads_archived_updated_idx");
      assert.notInclude(archivedPlan, "TEMP B-TREE");

      const livePlan = plan(
        yield* sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN
          SELECT t.thread_id
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL
          ORDER BY t.updated_at ASC, t.thread_id ASC`,
      );
      assert.include(livePlan, "orchestration_v2_projection_threads_live_updated_idx");
      assert.notInclude(livePlan, "TEMP B-TREE");

      // Production archiveLinks query shape (ProjectionStore.ts) uses ordered partial-index scan, no temp sort.
      const archiveLinksActivePlan = plan(
        yield* sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN
          SELECT t.thread_id AS id, t.project_id AS "projectId",
            json_extract(t.payload_json, '$.lineage.parentThreadId') AS "parentThreadId",
            json_extract(t.payload_json, '$.lineage.relationshipToParent') AS "relationshipToParent",
            json_extract(t.payload_json, '$.purpose') AS purpose,
            json_extract(t.payload_json, '$.pinnedAt') AS "pinnedAt"
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
          ORDER BY t.updated_at ASC, t.thread_id ASC`,
      );
      assert.include(
        archiveLinksActivePlan,
        "orchestration_v2_projection_threads_active_updated_idx",
      );
      assert.notInclude(archiveLinksActivePlan, "TEMP B-TREE");

      const archiveLinksArchivedPlan = plan(
        yield* sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN
          SELECT t.thread_id AS id, t.project_id AS "projectId",
            json_extract(t.payload_json, '$.lineage.parentThreadId') AS "parentThreadId",
            json_extract(t.payload_json, '$.lineage.relationshipToParent') AS "relationshipToParent",
            json_extract(t.payload_json, '$.purpose') AS purpose,
            json_extract(t.payload_json, '$.pinnedAt') AS "pinnedAt"
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL AND t.archived_at IS NOT NULL
          ORDER BY t.updated_at ASC, t.thread_id ASC`,
      );
      assert.include(
        archiveLinksArchivedPlan,
        "orchestration_v2_projection_threads_archived_updated_idx",
      );
      assert.notInclude(archiveLinksArchivedPlan, "TEMP B-TREE");

      // Production paged shellThreads query shape (with bounded ID list) probes t via PK rather than full table scan.
      const pagedShellPlan = plan(
        yield* sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN
          SELECT t.thread_id, t.payload_json
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL
            AND t.thread_id IN (SELECT value FROM json_each('["t-active"]'))
            AND t.archived_at IS NULL
          ORDER BY t.updated_at ASC, t.thread_id ASC`,
      );
      assert.notInclude(pagedShellPlan, "SCAN t\n");
      assert.include(pagedShellPlan, "SEARCH t");
    }),
  );
});
