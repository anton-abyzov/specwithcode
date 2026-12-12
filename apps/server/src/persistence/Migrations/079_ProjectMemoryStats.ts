import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What this machine knows about its own use of project memory (1683).
 *
 * `project_memory_stats` counts how often agents here read each memory file,
 * which ranks knowledge search. `project_memory_dream` records that a
 * project's weekly consolidation routine was set up once, so one the person
 * removed is not made again. Neither is part of a memory file, so neither
 * syncs to another machine.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS project_memory_stats (
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    read_count INTEGER NOT NULL DEFAULT 0,
    last_read_at TEXT NOT NULL,
    PRIMARY KEY (project_id, name)
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS project_memory_dream (
    project_id TEXT PRIMARY KEY,
    set_up_at TEXT NOT NULL
  ) STRICT`;
});
