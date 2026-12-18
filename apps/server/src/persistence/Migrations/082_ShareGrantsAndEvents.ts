import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Milliseconds since the epoch throughout. Audit history survives bundle removal.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS share_grants (
    grant_id TEXT PRIMARY KEY NOT NULL, bundle_id TEXT NOT NULL, root_hash TEXT NOT NULL,
    channel TEXT NOT NULL, permission TEXT NOT NULL, principal_ref TEXT,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER,
    expired_at INTEGER, passcode_hash TEXT, deleted_at INTEGER
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_grants_bundle ON share_grants(bundle_id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS share_events (
    id INTEGER PRIMARY KEY, bundle_id TEXT, grant_id TEXT, kind TEXT NOT NULL,
    at INTEGER NOT NULL, client_key TEXT, outcome TEXT, toggle_source TEXT
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_events_bundle ON share_events(bundle_id, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_events_grant ON share_events(grant_id, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_events_deleted ON share_events(at) WHERE kind = 'deleted'`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_events_toggle ON share_events(id) WHERE kind='web_links_toggled'`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_events_eviction ON share_events(
    (kind NOT IN ('first_opened','refused','passcode_failed','passcode_locked')), at, id
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS share_access_rollup (
    grant_id TEXT NOT NULL, client_key TEXT NOT NULL, hour INTEGER NOT NULL,
    bundle_id TEXT NOT NULL, opens INTEGER NOT NULL, files INTEGER NOT NULL,
    zip_starts INTEGER NOT NULL, bytes_sent INTEGER NOT NULL, last_opened_at INTEGER, deleted_at INTEGER,
    PRIMARY KEY (grant_id, client_key, hour, bundle_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_rollup_bundle ON share_access_rollup(bundle_id, hour)`;
  yield* sql`CREATE TABLE IF NOT EXISTS share_link_misses (
    grant_id TEXT NOT NULL, client_key TEXT NOT NULL, window_start INTEGER NOT NULL,
    failures INTEGER NOT NULL, blocked_until INTEGER NOT NULL, PRIMARY KEY (grant_id, client_key)
  )`;
});
