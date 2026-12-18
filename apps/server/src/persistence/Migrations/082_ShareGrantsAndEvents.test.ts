import { expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";
import migrate from "./082_ShareGrantsAndEvents.ts";

it.effect.each([false, true])(
  "creates the sharing schema twice without changing existing objects (schema 81: %s)",
  (current) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      if (current) yield* runMigrations({ toMigrationInclusive: 81 });
      const schema = sql`SELECT * FROM sqlite_schema ORDER BY name`;
      const before = yield* schema;
      yield* migrate;
      const after = yield* schema;
      expect(
        yield* sql`EXPLAIN QUERY PLAN SELECT id,outcome FROM share_events INDEXED BY share_events_toggle WHERE bundle_id IS NULL AND kind='web_links_toggled' ORDER BY id DESC LIMIT 1`,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ detail: expect.stringContaining("share_events_toggle") }),
        ]),
      );
      expect(after).toEqual(expect.arrayContaining([...before]));
      expect(
        (yield* sql`SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'share_%' ORDER BY name`).map(
          (r) => r.name,
        ),
      ).toEqual(["share_access_rollup", "share_events", "share_grants", "share_link_misses"]);
      yield* migrate;
      expect(yield* schema).toEqual(after);
      if (current)
        expect(yield* runMigrations({ toMigrationInclusive: 82 })).toEqual([
          [82, "ShareGrantsAndEvents"],
        ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
