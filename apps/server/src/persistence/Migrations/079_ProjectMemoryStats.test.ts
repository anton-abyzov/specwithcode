import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import Migration0079 from "./079_ProjectMemoryStats.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

layer("079_ProjectMemoryStats", (it) => {
  it.effect("adds two tables, keeps their rows on a second run and leaves memory as it was", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 78 });
      const before = yield* sql`
        SELECT name, sql FROM sqlite_schema WHERE name LIKE 'project_memory%' ORDER BY name
      `;
      yield* runMigrations({ toMigrationInclusive: 79 });
      yield* sql`INSERT INTO project_memory_stats (project_id, name, read_count, last_read_at)
        VALUES ('p', 'decision_x.md', 3, '2026-12-06T00:00:00.000Z')`;
      yield* sql`INSERT INTO project_memory_dream (project_id, set_up_at)
        VALUES ('p', '2026-12-06T00:00:00.000Z')`;
      // Safe to run again, as an interrupted update would.
      yield* Migration0079;
      assert.deepStrictEqual(
        yield* sql`
          SELECT name, sql FROM sqlite_schema
          WHERE name LIKE 'project_memory%'
            AND tbl_name NOT IN ('project_memory_stats', 'project_memory_dream')
          ORDER BY name
        `,
        before,
      );
      assert.deepStrictEqual(
        yield* sql`SELECT name, pk FROM pragma_table_info('project_memory_stats') ORDER BY cid`,
        [
          { name: "project_id", pk: 1 },
          { name: "name", pk: 2 },
          { name: "read_count", pk: 0 },
          { name: "last_read_at", pk: 0 },
        ],
      );
      assert.deepStrictEqual(yield* sql`SELECT read_count AS reads FROM project_memory_stats`, [
        { reads: 3 },
      ]);
      assert.deepStrictEqual(yield* sql`SELECT project_id AS id FROM project_memory_dream`, [
        { id: "p" },
      ]);
    }),
  );
});
