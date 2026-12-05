// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite holds the dedicated DPoP replay TTL store.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

/** SQLite database file inside `secretsDir` that stores active DPoP proof replay markers. */
export const DPOP_REPLAY_DB_FILENAME = "dpop-replay.sqlite";

/** Filename prefix used by pre-SQLite per-proof DPoP replay marker `.bin` files. */
export const LEGACY_DPOP_REPLAY_MARKER_PREFIX = "dpop-proof-";

/**
 * How long a consumed DPoP proof key stays recorded. Proofs are verified with
 * up to 5 seconds of future clock skew (`iat <= now + 5`) and 300 seconds of
 * age (`now - iat <= 300`), so a valid proof remains replayable for at most
 * ~305 seconds from acceptance; 10 minutes covers the full window with margin.
 */
export const DPOP_REPLAY_TTL = Duration.minutes(10);

const DPOP_REPLAY_TTL_MS = Duration.toMillis(DPOP_REPLAY_TTL);
const RECOVERY_SENTINEL_SUFFIX = ".recovery-until";
const DEFAULT_PRUNE_BATCH_SIZE = 1_000;
const SQLITE_BUSY_TIMEOUT_MS = 250;
const SQLITE_WAL_SIZE_LIMIT_BYTES = 8 * 1024 * 1024;
const INCREMENTAL_VACUUM_PAGES = 64;
const SAFE_LEGACY_REPLAY_KEY = /^[a-z0-9._-]+$/i;

const INIT_SQL = `
  PRAGMA auto_vacuum = INCREMENTAL;
  PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};
  PRAGMA journal_mode = WAL;
  PRAGMA journal_size_limit = ${SQLITE_WAL_SIZE_LIMIT_BYTES};
  PRAGMA synchronous = FULL;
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

const unlinkQuiet = (filePath: string) => {
  try {
    NodeFS.unlinkSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      throw error;
    }
  }
};

const isSqliteCorruptionError = (cause: unknown): boolean => {
  if (typeof cause !== "object" || cause === null) {
    return false;
  }
  const record = cause as {
    readonly errcode?: unknown;
    readonly errstr?: unknown;
    readonly code?: unknown;
    readonly message?: unknown;
  };
  const errstr = typeof record.errstr === "string" ? record.errstr.toLowerCase() : "";
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";
  const code = typeof record.code === "string" ? record.code.toLowerCase() : "";
  // SQLite primary result codes: SQLITE_CORRUPT (11), SQLITE_NOTADB (26).
  const errcode = typeof record.errcode === "number" ? record.errcode & 0xff : -1;
  return (
    errcode === 11 ||
    errcode === 26 ||
    errstr.includes("corrupt") ||
    errstr.includes("not a database") ||
    code.includes("corrupt") ||
    code.includes("notadb") ||
    message.includes("database disk image is malformed") ||
    message.includes("file is not a database")
  );
};

type RecoverySentinelState = "pending" | "quarantined";

interface ParsedRecoverySentinel {
  readonly untilMs: number;
  readonly state: RecoverySentinelState;
}

export interface MakeAtPathOptions {
  readonly fsyncDir?: (dirPath: string) => void;
}

const UNSUPPORTED_POSIX_DIR_FSYNC_CODES = new Set(["EINVAL", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]);

/**
 * Syncs a directory so a preceding rename/unlink becomes durable on crash.
 * Windows does not expose POSIX directory-fd fsync; POSIX skips only explicit
 * "unsupported" errnos and propagates real I/O or permission failures.
 *
 * @internal
 */
export const fsyncDirForDurability = (
  dirPath: string,
  platform: NodeJS.Platform,
  deps: {
    readonly openSync?: typeof NodeFS.openSync;
    readonly fsyncSync?: typeof NodeFS.fsyncSync;
    readonly closeSync?: typeof NodeFS.closeSync;
  } = {},
): void => {
  if (platform === "win32") {
    return;
  }
  const open = deps.openSync ?? NodeFS.openSync;
  const fsync = deps.fsyncSync ?? NodeFS.fsyncSync;
  const close = deps.closeSync ?? NodeFS.closeSync;
  const dirFd = open(dirPath, "r");
  try {
    fsync(dirFd);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (typeof code === "string" && UNSUPPORTED_POSIX_DIR_FSYNC_CODES.has(code)) {
      return;
    }
    throw error;
  } finally {
    try {
      close(dirFd);
    } catch {
      // Ignore close errors after fsync attempt.
    }
  }
};

const quarantineCorruptDatabase = (
  dbPath: string,
  nowMs: number,
  syncDir: (dirPath: string) => void,
): string | null => {
  if (dbPath === ":memory:") {
    return null;
  }
  const quarantinePath = `${dbPath}.corrupt.${nowMs}`;
  let moved = false;
  try {
    NodeFS.renameSync(dbPath, quarantinePath);
    moved = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      unlinkQuiet(dbPath);
    }
  }
  unlinkQuiet(`${dbPath}-wal`);
  unlinkQuiet(`${dbPath}-shm`);
  syncDir(NodePath.dirname(dbPath));
  return moved ? quarantinePath : null;
};

const recoverySentinelPath = (dbPath: string): string => `${dbPath}${RECOVERY_SENTINEL_SUFFIX}`;

const parseRecoverySentinel = (raw: string): ParsedRecoverySentinel | null => {
  const match = /^(\d+)(?:\s+(pending|quarantined))?$/.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const untilMs = Number(match[1]);
  if (!Number.isSafeInteger(untilMs) || untilMs <= 0) {
    return null;
  }
  const state: RecoverySentinelState = match[2] === "pending" ? "pending" : "quarantined";
  return { untilMs, state };
};

const writeRecoverySentinel = (
  dbPath: string,
  failClosedUntilMs: number,
  state: RecoverySentinelState,
  syncDir: (dirPath: string) => void,
): void => {
  if (dbPath === ":memory:") {
    return;
  }
  const sentinelPath = recoverySentinelPath(dbPath);
  const sentinelDir = NodePath.dirname(sentinelPath);
  NodeFS.mkdirSync(sentinelDir, { recursive: true, mode: 0o700 });
  const tempPath = `${sentinelPath}.${NodeCrypto.randomUUID()}.tmp`;
  let fd: number | null = null;
  try {
    fd = NodeFS.openSync(tempPath, "wx", 0o600);
    NodeFS.writeFileSync(fd, `${Math.trunc(failClosedUntilMs)} ${state}\n`, "utf8");
    NodeFS.fsyncSync(fd);
    NodeFS.closeSync(fd);
    fd = null;
    NodeFS.renameSync(tempPath, sentinelPath);
    chmodQuiet(sentinelPath, 0o600);
    syncDir(sentinelDir);
  } catch (error) {
    if (fd !== null) {
      try {
        NodeFS.closeSync(fd);
      } catch {
        // Ignore close errors while cleaning up temp sentinel.
      }
    }
    try {
      unlinkQuiet(tempPath);
    } catch {
      // Ignore cleanup errors.
    }
    throw error;
  }
};

const readRecoverySentinel = (
  dbPath: string,
  nowMs: number,
  syncDir: (dirPath: string) => void,
): number => {
  if (dbPath === ":memory:") {
    return 0;
  }
  const sentinelPath = recoverySentinelPath(dbPath);
  let raw: string;
  try {
    raw = NodeFS.readFileSync(sentinelPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return 0;
    }
    throw error;
  }
  const parsed = parseRecoverySentinel(raw);
  if (parsed !== null) {
    if (parsed.state === "pending") {
      // Ensure the pending sentinel rename is durable before moving or deleting the corrupt DB,
      // then finish the interrupted quarantine under the original deadline so recovery never
      // incurs a second TTL window once the first deadline expires.
      const sentinelDir = NodePath.dirname(sentinelPath);
      syncDir(sentinelDir);
      quarantineCorruptDatabase(dbPath, nowMs, syncDir);
      if (parsed.untilMs <= nowMs) {
        unlinkQuiet(sentinelPath);
        syncDir(sentinelDir);
        return 0;
      }
      writeRecoverySentinel(dbPath, parsed.untilMs, "quarantined", syncDir);
      return parsed.untilMs;
    }
    if (parsed.untilMs <= nowMs) {
      try {
        unlinkQuiet(sentinelPath);
      } catch {
        // Best-effort cleanup of expired quarantined recovery sentinel.
      }
      return 0;
    }
    return parsed.untilMs;
  }
  // Corrupt sentinel file: fail closed for a fresh TTL window rather than failing open.
  const fallbackUntilMs = nowMs + DPOP_REPLAY_TTL_MS;
  try {
    writeRecoverySentinel(dbPath, fallbackUntilMs, "quarantined", syncDir);
  } catch {
    // Keep the in-memory fail-closed deadline even if rewriting fails.
  }
  return fallbackUntilMs;
};

const hasLegacyMarkerFile = (secretsDir: string, replayKey: string): boolean => {
  if (!SAFE_LEGACY_REPLAY_KEY.test(replayKey) || replayKey.includes("..")) {
    return false;
  }
  return NodeFS.existsSync(
    NodePath.join(secretsDir, `${LEGACY_DPOP_REPLAY_MARKER_PREFIX}${replayKey}.bin`),
  );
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
export const makeAtPath = (dbPath: string, options?: MakeAtPathOptions) =>
  Effect.gen(function* () {
    const isMemory = dbPath === ":memory:";
    const secretsDir = isMemory ? "" : NodePath.dirname(dbPath);
    const platform = yield* HostProcessPlatform;
    const syncDir =
      options?.fsyncDir ?? ((dirPath: string) => fsyncDirForDurability(dirPath, platform));
    const startedAtMs = yield* Clock.currentTimeMillis;
    let opened: OpenedDatabase | null = null;
    let closed = false;
    let failClosedUntilMs: number | null = isMemory ? 0 : null;

    const closeOpenedQuiet = () => {
      if (opened !== null) {
        const handle = opened;
        opened = null;
        try {
          handle.db.close();
        } catch {
          // Ignore close errors during recovery or shutdown.
        }
      }
    };

    const readActiveFailClosedUntilMs = (
      operation: "open" | "has" | "record" | "prune",
      nowMs: number,
    ): Effect.Effect<number, DpopReplayStoreError> =>
      Effect.try({
        try: () => {
          if (failClosedUntilMs === null) {
            failClosedUntilMs = readRecoverySentinel(dbPath, nowMs, syncDir);
          }
          if (failClosedUntilMs > 0 && nowMs >= failClosedUntilMs) {
            failClosedUntilMs = 0;
            try {
              unlinkQuiet(recoverySentinelPath(dbPath));
            } catch {
              // Best-effort cleanup of expired recovery sentinel.
            }
          }
          return failClosedUntilMs;
        },
        catch: (cause) => new DpopReplayStoreError({ operation, cause }),
      });

    const ensureNotInRecoveryWindow = (
      operation: "has" | "record",
      nowMs: number,
    ): Effect.Effect<void, DpopReplayStoreError> =>
      Effect.gen(function* () {
        const activeUntilMs = yield* readActiveFailClosedUntilMs(operation, nowMs);
        if (activeUntilMs > nowMs) {
          return yield* new DpopReplayStoreError({
            operation,
            cause: new Error(
              `DPoP replay store is in fail-closed corruption recovery window until ${activeUntilMs}.`,
            ),
          });
        }
      });

    const recoverFromCorruption = (
      operation: "open" | "has" | "record" | "prune",
      cause: unknown,
      nowMs: number,
    ): Effect.Effect<void, DpopReplayStoreError> =>
      Effect.gen(function* () {
        closeOpenedQuiet();
        const untilMs = Math.max(failClosedUntilMs ?? 0, nowMs + DPOP_REPLAY_TTL_MS);
        failClosedUntilMs = null;
        // Persist a pending fail-closed deadline before moving or deleting the corrupt DB so a crash
        // or persistence failure cannot leave a restart opening an empty replay store, and an
        // interrupted quarantine completes under the original deadline instead of issuing a second.
        yield* Effect.try({
          try: () => writeRecoverySentinel(dbPath, untilMs, "pending", syncDir),
          catch: (writeError) =>
            new DpopReplayStoreError({
              operation,
              cause: writeError,
            }),
        }).pipe(
          Effect.tapError((error) =>
            Effect.logError(
              "Failed to persist DPoP replay fail-closed recovery deadline; keeping corrupt database in place",
              {
                operation,
                dbPath,
                failClosedUntilMs: untilMs,
                maxLostWindowMs: DPOP_REPLAY_TTL_MS,
                sentinelWriteError: error.cause,
                cause,
              },
            ),
          ),
        );
        const quarantinePath = yield* Effect.try({
          try: () => quarantineCorruptDatabase(dbPath, nowMs, syncDir),
          catch: (quarantineError) =>
            new DpopReplayStoreError({
              operation,
              cause: quarantineError,
            }),
        }).pipe(
          Effect.tapError((error) =>
            Effect.logError(
              "Failed to quarantine corrupt DPoP replay SQLite database; keeping pending recovery sentinel",
              {
                operation,
                dbPath,
                failClosedUntilMs: untilMs,
                maxLostWindowMs: DPOP_REPLAY_TTL_MS,
                quarantineError: error.cause,
                cause,
              },
            ),
          ),
        );
        yield* Effect.try({
          try: () => writeRecoverySentinel(dbPath, untilMs, "quarantined", syncDir),
          catch: (finalizeError) =>
            new DpopReplayStoreError({
              operation,
              cause: finalizeError,
            }),
        }).pipe(
          Effect.tapError((error) =>
            Effect.logError("Failed to finalize DPoP replay recovery sentinel after quarantine", {
              operation,
              dbPath,
              quarantinePath,
              failClosedUntilMs: untilMs,
              maxLostWindowMs: DPOP_REPLAY_TTL_MS,
              sentinelWriteError: error.cause,
              cause,
            }),
          ),
        );
        failClosedUntilMs = untilMs;
        yield* Effect.logError(
          "Quarantined corrupt DPoP replay SQLite database; enforcing fail-closed recovery window",
          {
            operation,
            dbPath,
            quarantinePath,
            failClosedUntilMs: untilMs,
            maxLostWindowMs: DPOP_REPLAY_TTL_MS,
            cause,
          },
        );
      });

    const ensureOpen = (): Effect.Effect<OpenedDatabase, DpopReplayStoreError> =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "open",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        if (opened !== null) {
          return opened;
        }
        const nowMs = yield* Clock.currentTimeMillis;
        return yield* Effect.try({
          try: () => {
            opened = openDatabaseAt(dbPath);
            return opened;
          },
          catch: (cause) => new DpopReplayStoreError({ operation: "open", cause }),
        }).pipe(
          Effect.catchIf(
            (error) => !isMemory && isSqliteCorruptionError(error.cause),
            (error) =>
              Effect.gen(function* () {
                yield* recoverFromCorruption("open", error.cause, nowMs);
                return yield* Effect.try({
                  try: () => {
                    opened = openDatabaseAt(dbPath);
                    return opened;
                  },
                  catch: (retryCause) =>
                    new DpopReplayStoreError({ operation: "open", cause: retryCause }),
                });
              }),
          ),
        );
      });

    const runQuery = <A>(
      operation: "has" | "record" | "prune",
      nowMs: number,
      fn: () => A,
    ): Effect.Effect<A, DpopReplayStoreError> =>
      Effect.try({
        try: fn,
        catch: (cause) => new DpopReplayStoreError({ operation, cause }),
      }).pipe(
        Effect.tapError((error) =>
          !isMemory && isSqliteCorruptionError(error.cause)
            ? recoverFromCorruption(operation, error.cause, nowMs)
            : Effect.void,
        ),
      );

    const checkLegacyWindow = (
      replayKey: string,
      nowMs: number,
    ): Effect.Effect<boolean, DpopReplayStoreError> => {
      if (isMemory || nowMs - startedAtMs >= DPOP_REPLAY_TTL_MS) {
        return Effect.succeed(false);
      }
      return Effect.try({
        try: () => hasLegacyMarkerFile(secretsDir, replayKey),
        catch: (cause) => new DpopReplayStoreError({ operation: "has", cause }),
      });
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        closeOpenedQuiet();
      }),
    );

    const has: DpopReplayStoreService["has"] = (replayKey) =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "has",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        const nowMs = yield* Clock.currentTimeMillis;
        yield* ensureNotInRecoveryWindow("has", nowMs);
        const handle = yield* ensureOpen();
        yield* ensureNotInRecoveryWindow("has", nowMs);
        if (yield* checkLegacyWindow(replayKey, nowMs)) {
          return true;
        }
        return yield* runQuery(
          "has",
          nowMs,
          () => handle.hasStmt.get(replayKey, nowMs) !== undefined,
        );
      });

    const record: DpopReplayStoreService["record"] = (replayKey, options) =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "record",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        const nowMs = yield* Clock.currentTimeMillis;
        yield* ensureNotInRecoveryWindow("record", nowMs);
        const handle = yield* ensureOpen();
        yield* ensureNotInRecoveryWindow("record", nowMs);
        if (yield* checkLegacyWindow(replayKey, nowMs)) {
          return yield* new DpopReplayAlreadyExistsError({ replayKey });
        }
        const ttlMs = Math.max(1, Duration.toMillis(options?.ttl ?? DPOP_REPLAY_TTL));
        const expiresAtMs = nowMs + ttlMs;
        const result = yield* runQuery("record", nowMs, () =>
          handle.recordStmt.run(replayKey, expiresAtMs, nowMs),
        );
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
        const nowMs = yield* Clock.currentTimeMillis;
        const activeUntilMs = yield* readActiveFailClosedUntilMs("prune", nowMs);
        if (activeUntilMs > nowMs) {
          return 0;
        }
        if (opened === null) {
          if (isMemory) {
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
        if ((yield* readActiveFailClosedUntilMs("prune", nowMs)) > nowMs) {
          return 0;
        }
        const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE));
        let totalRemoved = 0;
        while (true) {
          const removed = yield* runQuery("prune", nowMs, () =>
            Number(handle.pruneStmt.run(nowMs, batchSize).changes),
          );
          totalRemoved += removed;
          if (removed < batchSize) {
            break;
          }
          yield* Effect.yieldNow;
        }
        if (totalRemoved > 0) {
          yield* runQuery("prune", nowMs, () => {
            handle.db.exec(`PRAGMA incremental_vacuum(${INCREMENTAL_VACUUM_PAGES});`);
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
