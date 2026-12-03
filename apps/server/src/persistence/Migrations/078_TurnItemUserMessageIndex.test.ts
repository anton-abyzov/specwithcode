import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../Sqlite.ts";
import { runMigrations } from "../Migrations.ts";

const makeLayer = () => SqlitePersistence.layerMemory.pipe(Layer.fresh);

it.effect("creates the partial user_message index and uses it for turn_anchors lookups", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    const sql = yield* SqlClient.SqlClient;

    const indexes = yield* sql<{ readonly name: string }>`
      SELECT name
      FROM sqlite_master
      WHERE type = 'index'
        AND name = 'orchestration_v2_projection_turn_items_user_message_idx'
    `;
    assert.deepEqual(
      indexes.map((row) => row.name),
      ["orchestration_v2_projection_turn_items_user_message_idx"],
    );

    const plan = yield* sql<{ readonly detail: string }>`
      EXPLAIN QUERY PLAN
      SELECT ordinal, turn_item_id
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = 'thread-1'
        AND type = 'user_message'
      ORDER BY ordinal DESC, turn_item_id DESC
      LIMIT 6
    `;
    const planText = plan.map((row) => row.detail).join("\n");
    assert.include(planText, "orchestration_v2_projection_turn_items_user_message_idx");
  }).pipe(Effect.provide(makeLayer())),
);
