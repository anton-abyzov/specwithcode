import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import Migration0078 from "./078_ProjectWorkspaceRootOptional.ts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";

const layer = () => it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

const insertProject = (id: string, root: string, deletedAt: string | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at,
         default_model_selection_json, default_thread_env_mode, favicon_path, auto_pull,
         project_icon_json, workspace_settings_json)
      VALUES
        (${id}, ${`Title ${id}`}, ${root}, '[]', '2026-01-01', '2026-01-02', ${deletedAt},
         '{"instanceId":"codex","model":"gpt"}', 'worktree', '/icon.png', 1,
         '{"kind":"monogram","text":"A","color":"blue"}', '{"goal":"ship"}')
    `;
  });

const rows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`
    SELECT project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at,
      default_model_selection_json, default_thread_env_mode, favicon_path, auto_pull,
      project_icon_json, workspace_settings_json
    FROM projection_projects ORDER BY project_id
  `;
});

const schemaObjects = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly type: string; readonly name: string; readonly sql: string | null }>`
    SELECT type, name, sql FROM sqlite_schema
    WHERE tbl_name = 'projection_projects' AND type IN ('trigger', 'index')
      AND name <> 'idx_projection_projects_workspace_root_deleted_at'
    ORDER BY name
  `;
});

const rootIndex = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ readonly sql: string }>`
    SELECT sql FROM sqlite_schema WHERE name = 'idx_projection_projects_workspace_root_deleted_at'
  `;
  return found[0]?.sql ?? "";
});

layer()("078_ProjectWorkspaceRootOptional", (it) => {
  it.effect("drops NOT NULL and keeps every row, trigger and other index", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 77 });
      yield* insertProject("a", "/repos/a");
      yield* insertProject("b", "/repos/b");
      // A deleted project may share a folder with an active one.
      yield* insertProject("c", "/repos/a", "2026-02-01");
      yield* sql`INSERT INTO project_plans (project_id, revision, plan_json, updated_at)
        VALUES ('a', 1, '{}', '2026-01-01')`.pipe(Effect.orElseSucceed(() => []));
      const before = yield* rows;
      const objectsBefore = yield* schemaObjects;
      assert.isAbove(objectsBefore.filter((object) => object.type === "trigger").length, 0);

      yield* runMigrations({ toMigrationInclusive: 78 });
      // Safe to run again, as an interrupted update would.
      yield* Migration0078;

      assert.deepStrictEqual(yield* rows, before);
      assert.deepStrictEqual(yield* schemaObjects, objectsBefore);
      const column = yield* sql<{ readonly notnull: number }>`
        SELECT "notnull" FROM pragma_table_info('projection_projects')
        WHERE name = 'workspace_root'
      `;
      assert.deepStrictEqual(column, [{ notnull: 0 }]);
      assert.match(yield* rootIndex, /CREATE UNIQUE INDEX/);
      assert.match(yield* rootIndex, /workspace_root IS NOT NULL AND deleted_at IS NULL/);
      assert.deepStrictEqual(yield* sql`PRAGMA foreign_key_check`, []);

      // Two projects with no folder live side by side.
      yield* sql`
        INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json,
          created_at, updated_at) VALUES ('n1', 'One', NULL, '[]', 't', 't'),
          ('n2', 'Two', NULL, '[]', 't', 't')
      `;
      // The same folder twice among active projects is refused by the index.
      const duplicate = yield* sql`
        INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json,
          created_at, updated_at) VALUES ('d', 'Dup', '/repos/b', '[]', 't', 't')
      `.pipe(Effect.flip);
      assert.match(String(duplicate.cause ?? duplicate), /UNIQUE/i);
    }),
  );
});

layer()("078_ProjectWorkspaceRootOptional with duplicate folders", (it) => {
  it.effect("keeps the rows and a plain index when two active projects share a folder", () =>
    Effect.gen(function* () {
      yield* runMigrations({ toMigrationInclusive: 77 });
      yield* insertProject("a", "/repos/same");
      yield* insertProject("b", "/repos/same");
      const before = yield* rows;
      yield* runMigrations({ toMigrationInclusive: 78 });
      assert.deepStrictEqual(yield* rows, before);
      assert.match(yield* rootIndex, /CREATE INDEX/);
    }),
  );
});
