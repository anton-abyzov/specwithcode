import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A project may have no folder: `projection_projects.workspace_root` loses NOT NULL
 * (1645, owner decision 1643 D-07).
 *
 * SQLite cannot drop a constraint in place. The table is not rebuilt, because a rebuild
 * would drop its triggers and run DELETE triggers and cascades over every project.
 * Instead a nullable column takes the values, the old column is dropped and the new one
 * takes its name: every other column, every row and every trigger stays as it was.
 *
 * The lookup index then covers only projects that have a folder and are not deleted. It
 * is unique when the stored rows allow it. A database that already holds two active
 * projects with the same folder keeps a plain index, so its rows stay unchanged and the
 * app still starts; the project service refuses new duplicates either way.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const columns = yield* sql<{ readonly name: string; readonly notnull: number }>`
    SELECT name, "notnull" FROM pragma_table_info('projection_projects')
  `;
  const current = columns.find((column) => column.name === "workspace_root");
  const pending = columns.some((column) => column.name === "workspace_root_optional");

  if (current?.notnull === 1 || pending) {
    yield* sql`DROP INDEX IF EXISTS idx_projection_projects_workspace_root_deleted_at`;
    if (!pending) {
      yield* sql`ALTER TABLE projection_projects ADD COLUMN workspace_root_optional TEXT`;
    }
    if (current !== undefined) {
      yield* sql`UPDATE projection_projects SET workspace_root_optional = workspace_root`;
      yield* sql`ALTER TABLE projection_projects DROP COLUMN workspace_root`;
    }
    yield* sql`
      ALTER TABLE projection_projects RENAME COLUMN workspace_root_optional TO workspace_root
    `;
  }

  yield* sql`DROP INDEX IF EXISTS idx_projection_projects_workspace_root_deleted_at`;
  const duplicates = yield* sql<{ readonly found: number }>`
    SELECT 1 AS found FROM projection_projects
    WHERE workspace_root IS NOT NULL AND deleted_at IS NULL
    GROUP BY workspace_root HAVING COUNT(*) > 1 LIMIT 1
  `;
  if (duplicates.length === 0) {
    yield* sql`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_projection_projects_workspace_root_deleted_at
      ON projection_projects(workspace_root)
      WHERE workspace_root IS NOT NULL AND deleted_at IS NULL
    `;
  } else {
    yield* sql`
      CREATE INDEX IF NOT EXISTS idx_projection_projects_workspace_root_deleted_at
      ON projection_projects(workspace_root)
      WHERE workspace_root IS NOT NULL AND deleted_at IS NULL
    `;
  }
});
