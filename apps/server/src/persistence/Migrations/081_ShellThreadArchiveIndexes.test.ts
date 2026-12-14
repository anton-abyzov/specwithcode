import { assert, it } from "@effect/vitest";
import {
  EventId,
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";

import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import { runMigrations } from "../Migrations.ts";
import * as SqlitePersistence from "../Sqlite.ts";
import Migration0081 from "./081_ShellThreadArchiveIndexes.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

const storeLayer = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
  SqlitePersistence.layerMemory,
);

const INDEXES = {
  orchestration_v2_projection_threads_active_updated_idx: ["updated_at", "thread_id"],
  orchestration_v2_projection_threads_archived_updated_idx: ["updated_at", "thread_id"],
  orchestration_v2_projection_threads_live_updated_idx: ["updated_at", "thread_id"],
};

const traceSqlStatements = () => {
  const statements: Array<string> = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      const end = span.end.bind(span);
      span.end = (endTime, exit) => {
        end(endTime, exit);
        const query = span.attributes.get("db.query.text");
        if (typeof query === "string") statements.push(query);
      };
      return span;
    },
  });
  return { statements, tracer };
};

const squash = (statement: string) => statement.replace(/\s+/g, " ").trim();

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;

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
    }),
  );
});

it.effect(
  "generated ProjectionStore active/archive page and archiveLinks queries use indexed plans on alias t",
  () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const sql = yield* SqlClient.SqlClient;
      const now = yield* DateTime.now;
      const activeId = ThreadId.make("thread:081:active");
      const archivedId = ThreadId.make("thread:081:archived");

      const create = (threadId: ThreadId, parentThreadId: ThreadId | null) =>
        store.apply({
          id: EventId.make(`event:${threadId}:created`),
          type: "thread.created",
          threadId,
          occurredAt: now,
          payload: {
            createdBy: "user",
            creationSource: "web",
            id: threadId,
            projectId: ProjectId.make("project:081"),
            title: threadId,
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: null,
            lineage: {
              parentThreadId,
              relationshipToParent: parentThreadId === null ? null : "subagent",
              rootThreadId: parentThreadId ?? threadId,
            },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
        });

      yield* create(activeId, null);
      yield* create(archivedId, activeId);
      // Mark the child archived and pinned so compact archive reads exercise both archiveLinks variants.
      yield* sql`UPDATE orchestration_v2_projection_threads
        SET archived_at = updated_at,
            payload_json = json_set(
              payload_json,
              '$.archivedAt', json_extract(payload_json, '$.updatedAt'),
              '$.pinnedAt', json_extract(payload_json, '$.updatedAt')
            )
        WHERE thread_id = ${archivedId}`;

      const { statements, tracer } = traceSqlStatements();
      const capture = <A, E, R>(read: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const from = statements.length;
          yield* read.pipe(Effect.withTracer(tracer));
          return statements.slice(from);
        });

      const activeStmts = yield* capture(store.getShellSnapshot({ location: "active" }));
      const archiveStmts = yield* capture(store.getShellSnapshot({ location: "archive" }));
      const compactArchiveStmts = yield* capture(
        store.getShellSnapshot({ location: "archive", compactArchiveProjects: [] }),
      );

      const explain = (statement: string, params: ReadonlyArray<unknown> = []) =>
        sql
          .unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${statement}`, params)
          .pipe(Effect.map((rows) => rows.map((row) => row.detail).join("\n")));

      const isIdsStmt = (s: string) =>
        squash(s).startsWith(
          "SELECT t.thread_id FROM orchestration_v2_projection_threads t WHERE t.deleted_at IS NULL",
        );
      const isPageRowsStmt = (s: string) =>
        s.includes("AS running_model_json") &&
        s.includes("LEFT JOIN orchestration_v2_projection_runs presented") &&
        s.includes("LEFT JOIN orchestration_v2_projection_runs blocked");
      const isArchiveLinksStmt = (s: string) =>
        s.includes('AS "parentThreadId"') &&
        s.includes("FROM orchestration_v2_projection_threads t");

      const activeIdsSql = activeStmts.find(isIdsStmt);
      const activePageSql = activeStmts.find(isPageRowsStmt);
      const archiveIdsSql = archiveStmts.find(isIdsStmt);
      const archivePageSql = archiveStmts.find(isPageRowsStmt);
      const archiveLinksSqls = compactArchiveStmts.filter(isArchiveLinksStmt);

      assert.isDefined(activeIdsSql);
      assert.isDefined(activePageSql);
      assert.isDefined(archiveIdsSql);
      assert.isDefined(archivePageSql);
      assert.lengthOf(archiveLinksSqls, 2);

      const activeIdsPlan = yield* explain(activeIdsSql!);
      assert.include(activeIdsPlan, "orchestration_v2_projection_threads_active_updated_idx");
      assert.notInclude(activeIdsPlan, "TEMP B-TREE");

      const archiveIdsPlan = yield* explain(archiveIdsSql!);
      assert.include(archiveIdsPlan, "orchestration_v2_projection_threads_archived_updated_idx");
      assert.notInclude(archiveIdsPlan, "TEMP B-TREE");

      const activeLinksSql = archiveLinksSqls.find((s) => s.includes("t.archived_at IS NULL"));
      const archivedLinksSql = archiveLinksSqls.find((s) =>
        s.includes("t.archived_at IS NOT NULL"),
      );
      assert.isDefined(activeLinksSql);
      assert.isDefined(archivedLinksSql);

      const activeLinksPlan = yield* explain(activeLinksSql!);
      assert.include(activeLinksPlan, "orchestration_v2_projection_threads_active_updated_idx");
      assert.notInclude(activeLinksPlan, "TEMP B-TREE");

      const archivedLinksPlan = yield* explain(archivedLinksSql!);
      assert.include(archivedLinksPlan, "orchestration_v2_projection_threads_archived_updated_idx");
      assert.notInclude(archivedLinksPlan, "TEMP B-TREE");

      // Both active and archive full joined page statements must probe alias t by primary key, never SCAN t.
      for (const [label, pageSql, idsParam] of [
        ["active", activePageSql!, JSON.stringify([activeId])],
        ["archive", archivePageSql!, JSON.stringify([archivedId])],
      ] as const) {
        const pagePlan = yield* explain(pageSql, [idsParam]);
        assert.match(pagePlan, /SEARCH t USING INDEX \S+ \(thread_id=\?\)/, label);
        assert.notMatch(pagePlan, /\bSCAN t\b/, label);
      }
    }).pipe(Effect.provide(storeLayer)),
);
