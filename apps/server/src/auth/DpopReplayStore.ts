// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite holds the dedicated DPoP replay TTL store.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

/** SQLite database file inside `secretsDir` that stores active DPoP proof replay markers. */
export const DPOP_REPLAY_DB_FILENAME = "dpop-replay.sqlite";

/**
 * How long a consumed DPoP proof key stays recorded. Proofs are verified with a
 * +/-5 minute clock window, so a proof skewed up to 5 minutes into the future
 * can remain valid for up to 10 minutes from acceptance.
 */
export const DPOP_REPLAY_TTL = Duration.minutes(10);

const DEFAULT_PRUNE_BATCH_SIZE = 1_000;
const SQLITE_BUSY_TIMEOUT_MS = 5_000;
const SQLITE_WAL_SIZE_LIMIT_BYTES = 8 * 1024 * 1024;
const INCREMENTAL_VACUUM_PAGES = 64;

const INIT_SQL = `
  PRAGMA auto_vacuum = INCREMENTAL;
  PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};
  PRAGMA journal_mode = WAL;
  PRAGMA journal_size_limit = ${SQLITE_WAL_SIZE_LIMIT_BYTES};
  PRAGMA synchronous = NORMAL;
  PRAGMA temp_store = MEMORY;
  CREATE TABLE IF NOT EXISTS dpop_replay_markers (
    replay_key TEXT PRIMARY KEY,
    expires_at_ms INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS dpop_replay_markers_expires_at_ms
    ON dpop_replay_markers(expires_at_ms);
`;

export class DpopReplayAlreadyExistsError extends Schema.TaggedError<DpopReplayAlreadyExistsError>()(
  "DpopReplayAlreadyExistsError",
  {
    replayKey: Schema.String,
  },
) {
  override get message(): string {
    return "DPoP proof replay marker already exists.";
  }
}

export class DpopReplayStoreError extends Schema.TaggedError<DpopReplayStoreError>()(
  "DpopReplayStoreError",
  {
    operation: Schema.Literals(["open", "has", "record", "prune"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} DPoP replay store.`;
  }
}

export const DpopReplayError = Schema.Union([DpopReplayAlreadyExistsError, DpopReplayStoreError]);
export type DpopReplayError = typeof DpopReplayError.Type;
export const isDpopReplayAlreadyExistsError = Schema.is(DpopReplayAlreadyExistsError);
export const isDpopReplayStoreError = Schema.is(DpopReplayStoreError);
export const isDpopReplayError = Schema.is(DpopReplayError);

export interface DpopReplayStoreService {
  readonly has: (replayKey: string) => Effect.Effect<boolean, DpopReplayStoreError>;
  readonly record: (
    replayKey: string,
    options?: { readonly ttl?: Duration.Duration },
  ) => Effect.Effect<void, DpopReplayAlreadyExistsError | DpopReplayStoreError>;
  readonly pruneExpired: (options?: {
    readonly batchSize?: number;
  }) => Effect.Effect<number, DpopReplayStoreError>;
}

export class DpopReplayStore extends Context.Service<DpopReplayStore, DpopReplayStoreService>()(
  "specweave-studio/auth/DpopReplayStore",
) {}

interface OpenedDatabase {
  readonly db: NodeSqlite.DatabaseSync;
  readonly hasStmt: NodeSqlite.StatementSync;
  readonly recordStmt: NodeSqlite.StatementSync;
  readonly pruneStmt: NodeSqlite.StatementSync;
}

const chmodQuiet = (filePath: string, mode: number) => {
  try {
    NodeFS.chmodSync(filePath, mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      throw error;
    }
  }
};

const openDatabaseAt = (dbPath: string): OpenedDatabase => {
  const isMemory = dbPath === ":memory:";
  if (!isMemory) {
    NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true, mode: 0o700 });
  }
  const db = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
  try {
    db.exec(INIT_SQL);
    if (!isMemory) {
      chmodQuiet(dbPath, 0o600);
      chmodQuiet(`${dbPath}-wal`, 0o600);
      chmodQuiet(`${dbPath}-shm`, 0o600);
    }
    const hasStmt = db.prepare(
      `SELECT 1 FROM dpop_replay_markers WHERE replay_key = ? AND expires_at_ms > ? LIMIT 1`,
    );
    const recordStmt = db.prepare(
      `INSERT INTO dpop_replay_markers (replay_key, expires_at_ms)
       VALUES (?, ?)
       ON CONFLICT(replay_key) DO UPDATE
         SET expires_at_ms = excluded.expires_at_ms
         WHERE dpop_replay_markers.expires_at_ms <= ?`,
    );
    const pruneStmt = db.prepare(
      `DELETE FROM dpop_replay_markers
       WHERE replay_key IN (
         SELECT replay_key FROM dpop_replay_markers
         WHERE expires_at_ms <= ?
         ORDER BY expires_at_ms ASC
         LIMIT ?
       )`,
    );
    return { db, hasStmt, recordStmt, pruneStmt };
  } catch (error) {
    try {
      db.close();
    } catch {
      // Best-effort close on failed initialization.
    }
    throw error;
  }
};

/**
 * Creates a scoped SQLite-backed DPoP replay marker store at `dbPath`.
 * Opens lazily on first use so processes that never verify DPoP proofs do not
 * create an empty SQLite file, and closes cleanly when the scope exits.
 */
export const makeAtPath = (dbPath: string) =>
  Effect.gen(function* () {
    let opened: OpenedDatabase | null = null;
    let closed = false;

    const ensureOpen = (): Effect.Effect<OpenedDatabase, DpopReplayStoreError> =>
      Effect.try({
        try: () => {
          if (closed) {
            throw new Error("DPoP replay store is closed.");
          }
          if (opened !== null) {
            return opened;
          }
          opened = openDatabaseAt(dbPath);
          return opened;
        },
        catch: (cause) => new DpopReplayStoreError({ operation: "open", cause }),
      });

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        if (opened !== null) {
          const handle = opened;
          opened = null;
          try {
            handle.db.close();
          } catch {
            // Ignore close errors during shutdown.
          }
        }
      }),
    );

    const has: DpopReplayStoreService["has"] = (replayKey) =>
      Effect.gen(function* () {
        const handle = yield* ensureOpen();
        const nowMs = yield* Clock.currentTimeMillis;
        return yield* Effect.try({
          try: () => handle.hasStmt.get(replayKey, nowMs) !== undefined,
          catch: (cause) => new DpopReplayStoreError({ operation: "has", cause }),
        });
      });

    const record: DpopReplayStoreService["record"] = (replayKey, options) =>
      Effect.gen(function* () {
        const handle = yield* ensureOpen();
        const nowMs = yield* Clock.currentTimeMillis;
        const ttlMs = Math.max(1, Duration.toMillis(options?.ttl ?? DPOP_REPLAY_TTL));
        const expiresAtMs = nowMs + ttlMs;
        const result = yield* Effect.try({
          try: () => handle.recordStmt.run(replayKey, expiresAtMs, nowMs),
          catch: (cause) => new DpopReplayStoreError({ operation: "record", cause }),
        });
        if (Number(result.changes) === 0) {
          return yield* new DpopReplayAlreadyExistsError({ replayKey });
        }
      });

    const pruneExpired: DpopReplayStoreService["pruneExpired"] = (options) =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "prune",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        if (opened === null) {
          if (dbPath === ":memory:") {
            return 0;
          }
          const exists = yield* Effect.try({
            try: () => NodeFS.existsSync(dbPath),
            catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
          });
          if (!exists) {
            return 0;
          }
        }
        const handle = yield* ensureOpen();
        const nowMs = yield* Clock.currentTimeMillis;
        const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE));
        let totalRemoved = 0;
        while (true) {
          const removed = yield* Effect.try({
            try: () => Number(handle.pruneStmt.run(nowMs, batchSize).changes),
            catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
          });
          totalRemoved += removed;
          if (removed < batchSize) {
            break;
          }
          yield* Effect.yieldNow;
        }
        if (totalRemoved > 0) {
          yield* Effect.try({
            try: () => {
              handle.db.exec(`PRAGMA incremental_vacuum(${INCREMENTAL_VACUUM_PAGES});`);
            },
            catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
          });
        }
        return totalRemoved;
      });

    return DpopReplayStore.of({
      has,
      record,
      pruneExpired,
    });
  });

export const make = Effect.gen(function* () {
  const { secretsDir } = yield* ServerConfig.ServerConfig;
  return yield* makeAtPath(NodePath.join(secretsDir, DPOP_REPLAY_DB_FILENAME));
});

export const layer = Layer.effect(DpopReplayStore, make);

export const layerMemory = Layer.effect(DpopReplayStore, makeAtPath(":memory:"));
