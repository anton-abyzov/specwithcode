// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite holds the dedicated DPoP replay TTL store.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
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
const RECOVERY_LOCK_SUFFIX = ".recovery-lock";
const RECOVERY_LOCK_REAP_SUFFIX = ".reap";
const DEFAULT_RECOVERY_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_RECOVERY_LOCK_POLL_MS = 10;
const UNPARSEABLE_LOCK_STALE_MS = 5_000;
const REAP_MUTEX_STALE_MS = 10_000;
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

interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
}

interface OpenedDatabase {
  readonly db: NodeSqlite.DatabaseSync;
  readonly hasStmt: NodeSqlite.StatementSync;
  readonly recordStmt: NodeSqlite.StatementSync;
  readonly pruneStmt: NodeSqlite.StatementSync;
  readonly fileId: FileIdentity | null;
}

const readFileIdentity = (filePath: string): FileIdentity | null => {
  if (filePath === ":memory:") {
    return null;
  }
  try {
    const stat = NodeFS.statSync(filePath, { bigint: true });
    if (stat.ino === 0n) {
      return null;
    }
    return { dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
};

const isDifferentFileIdentity = (a: FileIdentity | null, b: FileIdentity | null): boolean =>
  a !== null && b !== null && (a.dev !== b.dev || a.ino !== b.ino);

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

type RecoverySentinelState = "pending" | "quarantined" | "legacy";

interface ParsedRecoverySentinel {
  readonly untilMs: number;
  readonly state: RecoverySentinelState;
  readonly dbFingerprint: string | null;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const createSqliteCorruptionError = (detail: string): Error & { errcode: number } => {
  const error = new Error(`database disk image is malformed: ${detail}`) as Error & {
    errcode: number;
  };
  error.errcode = 11;
  return error;
};

const hashFileInto = (hash: NodeCrypto.Hash, filePath: string): boolean => {
  let fd: number | null = null;
  try {
    fd = NodeFS.openSync(filePath, "r");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const bytesRead = NodeFS.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) {
        break;
      }
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return false;
    }
    throw error;
  } finally {
    if (fd !== null) {
      try {
        NodeFS.closeSync(fd);
      } catch {
        // Ignore close errors on read-only fingerprint descriptor.
      }
    }
  }
};

/**
 * Computes a domain-separated SHA-256 fingerprint of the on-disk SQLite main
 * file and optional `-wal` companion (excluding volatile `-shm`), or `null`
 * when `dbPath` does not exist.
 */
const fingerprintDatabaseFiles = (dbPath: string): string | null => {
  if (dbPath === ":memory:") {
    return null;
  }
  const dbHash = NodeCrypto.createHash("sha256");
  if (!hashFileInto(dbHash, dbPath)) {
    return null;
  }
  const walHash = NodeCrypto.createHash("sha256");
  const hasWal = hashFileInto(walHash, `${dbPath}-wal`);
  return NodeCrypto.createHash("sha256")
    .update(`db:${dbHash.digest("hex")}\nwal:${hasWal ? walHash.digest("hex") : "none"}\n`)
    .digest("hex");
};

export interface MakeAtPathOptions {
  readonly fsyncDir?: (dirPath: string) => void;
  readonly lockTimeoutMs?: number;
  readonly lockPollMs?: number;
}

const UNSUPPORTED_POSIX_DIR_FSYNC_CODES = new Set(["EINVAL", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]);

/**
 * Syncs a directory on POSIX filesystems that support directory-fd fsync.
 * Windows does not expose POSIX directory-fd fsync; POSIX skips only explicit
 * "unsupported" errnos and propagates real I/O or permission failures.
 *
 * Crash-safety during corruption recovery does not depend on directory fsync
 * because the corrupt database is retained in place until the fail-closed
 * window expires.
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
  const parts = raw.trim().split(/\s+/);
  if (parts.length < 1 || parts.length > 3) {
    return null;
  }
  const [untilRaw, stateRaw, fingerprintRaw] = parts;
  if (untilRaw === undefined || !/^\d+$/.test(untilRaw)) {
    return null;
  }
  const untilMs = Number(untilRaw);
  if (!Number.isSafeInteger(untilMs) || untilMs <= 0) {
    return null;
  }
  if (stateRaw === undefined) {
    return { untilMs, state: "legacy", dbFingerprint: null };
  }
  if (stateRaw === "quarantined") {
    if (fingerprintRaw !== undefined) {
      return null;
    }
    return { untilMs, state: "quarantined", dbFingerprint: null };
  }
  if (stateRaw === "pending") {
    if (fingerprintRaw === undefined) {
      return { untilMs, state: "pending", dbFingerprint: null };
    }
    if (!SHA256_HEX_RE.test(fingerprintRaw)) {
      return null;
    }
    return { untilMs, state: "pending", dbFingerprint: fingerprintRaw };
  }
  return null;
};

const writeRecoverySentinel = (
  dbPath: string,
  failClosedUntilMs: number,
  state: Exclude<RecoverySentinelState, "legacy">,
  syncDir: (dirPath: string) => void,
  dbFingerprint: string | null = null,
): void => {
  if (dbPath === ":memory:") {
    return;
  }
  const sentinelPath = recoverySentinelPath(dbPath);
  const sentinelDir = NodePath.dirname(sentinelPath);
  NodeFS.mkdirSync(sentinelDir, { recursive: true, mode: 0o700 });
  const tempPath = `${sentinelPath}.${NodeCrypto.randomUUID()}.tmp`;
  const payload =
    state === "pending" && dbFingerprint !== null
      ? `${Math.trunc(failClosedUntilMs)} pending ${dbFingerprint}\n`
      : `${Math.trunc(failClosedUntilMs)} ${state}\n`;
  let fd: number | null = null;
  try {
    fd = NodeFS.openSync(tempPath, "wx", 0o600);
    NodeFS.writeFileSync(fd, payload, "utf8");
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

const verifyDatabaseIntegrity = (db: NodeSqlite.DatabaseSync): void => {
  const row = db.prepare("PRAGMA integrity_check(1)").get() as
    | { readonly integrity_check?: unknown }
    | undefined;
  if (row?.integrity_check !== "ok") {
    throw createSqliteCorruptionError(String(row?.integrity_check ?? "unknown"));
  }
};

const openDatabaseAt = (dbPath: string): OpenedDatabase => {
  const isMemory = dbPath === ":memory:";
  const existed = !isMemory && NodeFS.existsSync(dbPath);
  if (!isMemory) {
    NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true, mode: 0o700 });
  }
  const db = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
  try {
    db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
    // Validate existing on-disk databases before initialization or queries so
    // partial B-tree/index corruption cannot pass open and serve operations if
    // a crash dropped the recovery sentinel on a platform without dir fsync.
    if (existed) {
      verifyDatabaseIntegrity(db);
    }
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
    return { db, hasStmt, recordStmt, pruneStmt, fileId: readFileIdentity(dbPath) };
  } catch (error) {
    try {
      db.close();
    } catch {
      // Best-effort close on failed initialization.
    }
    throw error;
  }
};

interface RecoveryLockRecord {
  readonly token: string;
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
}

const recoveryLockPath = (dbPath: string): string => `${dbPath}${RECOVERY_LOCK_SUFFIX}`;

const parseRecoveryLock = (raw: string): RecoveryLockRecord | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate.token !== "string" ||
      candidate.token.length === 0 ||
      typeof candidate.pid !== "number" ||
      !Number.isInteger(candidate.pid) ||
      candidate.pid <= 0 ||
      typeof candidate.host !== "string" ||
      candidate.host.length === 0 ||
      typeof candidate.startedAt !== "string" ||
      !Number.isFinite(Date.parse(candidate.startedAt))
    ) {
      return null;
    }
    return {
      token: candidate.token,
      pid: candidate.pid,
      host: candidate.host,
      startedAt: candidate.startedAt,
    };
  } catch {
    return null;
  }
};

const inProcessRecoveryLockTokens = new Set<string>();

const tryCreateRecoveryLockFile = (lockPath: string, wallNowMs: number): string | null => {
  NodeFS.mkdirSync(NodePath.dirname(lockPath), { recursive: true, mode: 0o700 });
  let fd: number;
  try {
    fd = NodeFS.openSync(lockPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "EEXIST") {
      return null;
    }
    throw error;
  }
  const token = NodeCrypto.randomUUID();
  const payload = JSON.stringify({
    token,
    pid: process.pid,
    host: NodeOS.hostname(),
    startedAt: DateTime.formatIso(DateTime.makeUnsafe(wallNowMs)),
  });
  try {
    NodeFS.writeFileSync(fd, payload, "utf8");
    NodeFS.closeSync(fd);
    inProcessRecoveryLockTokens.add(token);
    return token;
  } catch (error) {
    try {
      NodeFS.closeSync(fd);
    } catch {
      // Ignore close error while cleaning up partial lock file.
    }
    try {
      unlinkQuiet(lockPath);
    } catch {
      // Ignore cleanup error on partial lock file.
    }
    throw error;
  }
};

const releaseRecoveryLockFile = (lockPath: string, token: string): void => {
  inProcessRecoveryLockTokens.delete(token);
  try {
    const raw = NodeFS.readFileSync(lockPath, "utf8");
    const parsed = parseRecoveryLock(raw);
    if (parsed?.token !== token) {
      return;
    }
    unlinkQuiet(lockPath);
  } catch {
    // Best-effort release; never mask the primary operation result.
  }
};

const reapStaleRecoveryLock = (
  lockPath: string,
  expectedToken: string | null,
  wallNowMs: number,
): boolean => {
  const reapPath = `${lockPath}${RECOVERY_LOCK_REAP_SUFFIX}`;
  try {
    NodeFS.mkdirSync(reapPath, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "EEXIST") {
      try {
        const stat = NodeFS.statSync(reapPath);
        if (wallNowMs - stat.mtimeMs >= REAP_MUTEX_STALE_MS) {
          NodeFS.rmdirSync(reapPath);
        }
      } catch {
        // Another process cleared the reap directory.
      }
    }
    return false;
  }
  try {
    let raw: string;
    let mtimeMs: number;
    try {
      raw = NodeFS.readFileSync(lockPath, "utf8");
      mtimeMs = NodeFS.statSync(lockPath).mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        return true;
      }
      return false;
    }
    const current = parseRecoveryLock(raw);
    if (expectedToken !== null) {
      if (current?.token !== expectedToken) {
        return false;
      }
    } else if (current !== null || wallNowMs - mtimeMs < UNPARSEABLE_LOCK_STALE_MS) {
      return false;
    }
    unlinkQuiet(lockPath);
    return true;
  } finally {
    try {
      NodeFS.rmdirSync(reapPath);
    } catch {
      // Ignore cleanup errors on reap directory.
    }
  }
};

const PROCESS_START_SLACK_MS = 2_000;
const PS_TIMEOUT_MS = 2_000;

const isLockHolderPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

const readProcessStartedAtMs = (pid: number): Effect.Effect<number | null> =>
  Effect.tryPromise(async () => {
    const output = await new Promise<string>((resolve, reject) => {
      NodeChildProcess.execFile(
        "ps",
        ["-o", "lstart=", "-p", String(pid)],
        { timeout: PS_TIMEOUT_MS, env: { ...process.env, LC_ALL: "C", LANG: "C" } },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
    });
    const startedAt = Date.parse(output.trim());
    return Number.isFinite(startedAt) ? startedAt : null;
  }).pipe(Effect.orElseSucceed(() => null));

const checkRecordedLockProcess = (
  pid: number,
  recordedAt: string,
): Effect.Effect<"running" | "stale" | "gone"> =>
  Effect.gen(function* () {
    if (!isLockHolderPidAlive(pid)) {
      return "gone" as const;
    }
    const recordedAtMs = Date.parse(recordedAt);
    if (!Number.isFinite(recordedAtMs)) {
      return "running" as const;
    }
    const startedAtMs = yield* readProcessStartedAtMs(pid);
    if (startedAtMs === null) {
      return "running" as const;
    }
    return startedAtMs > recordedAtMs + PROCESS_START_SLACK_MS
      ? ("stale" as const)
      : ("running" as const);
  });

const waitWallMillis = (ms: number): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    // @effect-diagnostics-next-line globalTimersInEffect:off -- lock contention backoff must use wall time, not TestClock.
    const timer = setTimeout(() => resume(Effect.void), ms);
    return Effect.sync(() => {
      clearTimeout(timer);
    });
  });

const acquireRecoveryLock = (
  dbPath: string,
  operation: "open" | "has" | "record" | "prune",
  timeoutMs: number,
  pollMs: number,
): Effect.Effect<string, DpopReplayStoreError> =>
  Effect.gen(function* () {
    const lockPath = recoveryLockPath(dbPath);
    const localHost = NodeOS.hostname();
    // @effect-diagnostics-next-line globalDateInEffect:off -- lock timeout uses wall time, not TestClock.
    const deadlineMs = Date.now() + timeoutMs;

    for (;;) {
      // @effect-diagnostics-next-line globalDateInEffect:off -- lock timestamp uses wall time, not TestClock.
      const wallNowMs = Date.now();
      const token = yield* Effect.try({
        try: () => tryCreateRecoveryLockFile(lockPath, wallNowMs),
        catch: (cause) => new DpopReplayStoreError({ operation, cause }),
      });
      if (token !== null) {
        return token;
      }

      const inspected = yield* Effect.sync(() => {
        try {
          const raw = NodeFS.readFileSync(lockPath, "utf8");
          const mtimeMs = NodeFS.statSync(lockPath).mtimeMs;
          return { missing: false as const, raw, mtimeMs };
        } catch (error) {
          if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
            return { missing: true as const, raw: "", mtimeMs: 0 };
          }
          return { missing: false as const, raw: null, mtimeMs: wallNowMs };
        }
      });

      if (inspected.missing) {
        if (wallNowMs < deadlineMs) {
          continue;
        }
      } else if (inspected.raw !== null) {
        const record = parseRecoveryLock(inspected.raw);
        if (record !== null) {
          if (record.host === localHost && !inProcessRecoveryLockTokens.has(record.token)) {
            const state = yield* checkRecordedLockProcess(record.pid, record.startedAt);
            if (state === "gone" || state === "stale") {
              const reaped = yield* Effect.sync(() =>
                reapStaleRecoveryLock(lockPath, record.token, wallNowMs),
              );
              if (reaped && wallNowMs < deadlineMs) {
                continue;
              }
            }
          }
        } else if (wallNowMs - inspected.mtimeMs >= UNPARSEABLE_LOCK_STALE_MS) {
          const reaped = yield* Effect.sync(() => reapStaleRecoveryLock(lockPath, null, wallNowMs));
          if (reaped && wallNowMs < deadlineMs) {
            continue;
          }
        }
      }

      // @effect-diagnostics-next-line globalDateInEffect:off -- lock timeout check uses wall time, not TestClock.
      const nowAfterInspectMs = Date.now();
      if (nowAfterInspectMs >= deadlineMs) {
        return yield* new DpopReplayStoreError({
          operation,
          cause: new Error(
            `Timed out after ${timeoutMs}ms waiting for DPoP replay recovery lock ${lockPath}.`,
          ),
        });
      }
      yield* waitWallMillis(Math.min(pollMs, Math.max(1, deadlineMs - nowAfterInspectMs)));
    }
  });

const readExistingActiveSentinelUntilMs = (dbPath: string, nowMs: number): number => {
  if (dbPath === ":memory:") {
    return 0;
  }
  try {
    const raw = NodeFS.readFileSync(recoverySentinelPath(dbPath), "utf8");
    const parsed = parseRecoverySentinel(raw);
    return parsed !== null && parsed.untilMs > nowMs ? parsed.untilMs : 0;
  } catch {
    return 0;
  }
};

const probeDatabaseCorruption = (dbPath: string): "missing" | "healthy" | "corrupt" => {
  if (dbPath === ":memory:" || !NodeFS.existsSync(dbPath)) {
    return "missing";
  }
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
    db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
    verifyDatabaseIntegrity(db);
    return "healthy";
  } catch (error) {
    if (isSqliteCorruptionError(error)) {
      return "corrupt";
    }
    throw error;
  } finally {
    if (db !== null) {
      try {
        db.close();
      } catch {
        // Ignore close errors after integrity probe.
      }
    }
  }
};

/**
 * Completes recovery once the fail-closed deadline has elapsed.
 * Only quarantines `dbPath` when an expired `pending` sentinel carries a
 * database fingerprint matching the file currently on disk. An explicit
 * `quarantined` sentinel, a mismatched fingerprint (e.g., sentinel-unlink
 * rollback alongside a replacement DB), or an unfingerprinted legacy sentinel
 * at expiry never authorizes quarantining the current DB: the stale sentinel is
 * removed so normal `openDatabaseAt` either preserves a healthy DB or opens a
 * fresh fail-closed window for any newly corrupted generation.
 */
const finalizeExpiredRecovery = (
  dbPath: string,
  parsed: ParsedRecoverySentinel,
  nowMs: number,
  syncDir: (dirPath: string) => void,
): string | null => {
  if (dbPath === ":memory:") {
    return null;
  }
  const sentinelPath = recoverySentinelPath(dbPath);
  const sentinelDir = NodePath.dirname(sentinelPath);
  let quarantinePath: string | null = null;
  if (parsed.state === "pending" && parsed.dbFingerprint !== null) {
    const currentFingerprint = fingerprintDatabaseFiles(dbPath);
    if (currentFingerprint === null) {
      unlinkQuiet(`${dbPath}-wal`);
      unlinkQuiet(`${dbPath}-shm`);
    } else if (currentFingerprint === parsed.dbFingerprint) {
      quarantinePath = quarantineCorruptDatabase(dbPath, nowMs, syncDir);
    }
  }
  unlinkQuiet(sentinelPath);
  syncDir(sentinelDir);
  return quarantinePath;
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
    if (parsed.untilMs <= nowMs) {
      finalizeExpiredRecovery(dbPath, parsed, nowMs, syncDir);
      return 0;
    }
    // Upgrade active legacy bare-numeric (or unfingerprinted pending) sentinels
    // in place while still inside the fail-closed window, keeping the original
    // deadline so an interrupted legacy recovery quarantines at `untilMs`
    // without starting a second window.
    if (
      parsed.state === "legacy" ||
      (parsed.state === "pending" && parsed.dbFingerprint === null)
    ) {
      try {
        const status = probeDatabaseCorruption(dbPath);
        if (status === "corrupt") {
          const dbFingerprint = fingerprintDatabaseFiles(dbPath);
          writeRecoverySentinel(
            dbPath,
            parsed.untilMs,
            dbFingerprint !== null ? "pending" : "quarantined",
            syncDir,
            dbFingerprint,
          );
        } else {
          writeRecoverySentinel(dbPath, parsed.untilMs, "quarantined", syncDir, null);
        }
      } catch {
        // Keep enforcing the active fail-closed deadline even if upgrading fails.
      }
    }
    return parsed.untilMs;
  }
  // Corrupt sentinel file: enforce a fresh TTL window and only bind deferred
  // quarantine when `dbPath` is actually corrupt right now (never quarantine a
  // healthy database because of a corrupt sentinel).
  const fallbackUntilMs = nowMs + DPOP_REPLAY_TTL_MS;
  try {
    const status = probeDatabaseCorruption(dbPath);
    if (status === "corrupt") {
      const dbFingerprint = fingerprintDatabaseFiles(dbPath);
      writeRecoverySentinel(
        dbPath,
        fallbackUntilMs,
        dbFingerprint !== null ? "pending" : "quarantined",
        syncDir,
        dbFingerprint,
      );
    } else {
      writeRecoverySentinel(dbPath, fallbackUntilMs, "quarantined", syncDir, null);
    }
  } catch {
    // Keep the in-memory fail-closed deadline even if probing or rewriting fails.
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
    const lockTimeoutMs = Math.max(1, options?.lockTimeoutMs ?? DEFAULT_RECOVERY_LOCK_TIMEOUT_MS);
    const lockPollMs = Math.max(1, options?.lockPollMs ?? DEFAULT_RECOVERY_LOCK_POLL_MS);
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

    const withRecoveryLock = <A>(
      operation: "open" | "has" | "record" | "prune",
      use: () => Effect.Effect<A, DpopReplayStoreError>,
    ): Effect.Effect<A, DpopReplayStoreError> => {
      if (isMemory) {
        return use();
      }
      const lockPath = recoveryLockPath(dbPath);
      return Effect.acquireUseRelease(
        acquireRecoveryLock(dbPath, operation, lockTimeoutMs, lockPollMs),
        () => use(),
        (token) => Effect.sync(() => releaseRecoveryLockFile(lockPath, token)),
      );
    };

    const failClosedWindowError = (
      operation: "open" | "has" | "record" | "prune",
      untilMs: number,
    ) =>
      new DpopReplayStoreError({
        operation,
        cause: new Error(
          `DPoP replay store is in fail-closed corruption recovery window until ${untilMs}.`,
        ),
      });

    const recoverFromCorruptionLocked = (
      operation: "open" | "has" | "record" | "prune",
      cause: unknown,
      nowMs: number,
      staleFileId: FileIdentity | null,
    ): Effect.Effect<void, DpopReplayStoreError> =>
      Effect.gen(function* () {
        closeOpenedQuiet();
        const existingUntilMs = readExistingActiveSentinelUntilMs(dbPath, nowMs);
        const untilMs = Math.max(
          existingUntilMs,
          failClosedUntilMs ?? 0,
          nowMs + DPOP_REPLAY_TTL_MS,
        );
        failClosedUntilMs = null;

        // Probe the current on-disk database while holding the recovery lock so
        // a stale handle to an already-quarantined generation can never bind a
        // pending quarantine sentinel to a healthy replacement database.
        const probeOutcome = yield* Effect.try({
          try: () => {
            const status = probeDatabaseCorruption(dbPath);
            if (status === "healthy") {
              const currentFileId = readFileIdentity(dbPath);
              if (isDifferentFileIdentity(staleFileId, currentFileId)) {
                return { kind: "superseded_healthy" as const };
              }
              writeRecoverySentinel(dbPath, untilMs, "quarantined", syncDir, null);
              return { kind: "recorded" as const };
            }
            if (status === "corrupt") {
              const dbFingerprint = fingerprintDatabaseFiles(dbPath);
              writeRecoverySentinel(
                dbPath,
                untilMs,
                dbFingerprint !== null ? "pending" : "quarantined",
                syncDir,
                dbFingerprint,
              );
              return { kind: "recorded" as const };
            }
            writeRecoverySentinel(dbPath, untilMs, "quarantined", syncDir, null);
            return { kind: "recorded" as const };
          },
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

        if (probeOutcome.kind === "superseded_healthy") {
          failClosedUntilMs = existingUntilMs > nowMs ? existingUntilMs : 0;
          yield* Effect.logWarning(
            "Stale DPoP replay database handle hit corruption after replacement; preserving healthy database",
            {
              operation,
              dbPath,
              failClosedUntilMs,
              cause,
            },
          );
          return;
        }

        failClosedUntilMs = untilMs;
        yield* Effect.logError(
          "Detected corrupt DPoP replay SQLite database; retaining in place and enforcing fail-closed recovery window",
          {
            operation,
            dbPath,
            failClosedUntilMs: untilMs,
            maxLostWindowMs: DPOP_REPLAY_TTL_MS,
            cause,
          },
        );
      });

    const openDatabaseLocked = (
      nowMs: number,
    ): Effect.Effect<OpenedDatabase, DpopReplayStoreError> =>
      Effect.try({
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
              yield* recoverFromCorruptionLocked("open", error.cause, nowMs, null);
              const activeUntilMs = failClosedUntilMs ?? nowMs + DPOP_REPLAY_TTL_MS;
              return yield* failClosedWindowError("open", activeUntilMs);
            }),
        ),
      );

    const ensureReadyForOperation = (
      operation: "has" | "record",
      nowMs: number,
    ): Effect.Effect<OpenedDatabase, DpopReplayStoreError> =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation,
            cause: new Error("DPoP replay store is closed."),
          });
        }
        if (failClosedUntilMs !== null && failClosedUntilMs > nowMs) {
          return yield* failClosedWindowError(operation, failClosedUntilMs);
        }
        if (failClosedUntilMs === 0 && opened !== null) {
          return opened;
        }
        return yield* withRecoveryLock(operation, () =>
          Effect.gen(function* () {
            if (closed) {
              return yield* new DpopReplayStoreError({
                operation,
                cause: new Error("DPoP replay store is closed."),
              });
            }
            if (failClosedUntilMs !== null && failClosedUntilMs > nowMs) {
              return yield* failClosedWindowError(operation, failClosedUntilMs);
            }
            if (failClosedUntilMs === 0 && opened !== null) {
              return opened;
            }
            if (failClosedUntilMs !== null && failClosedUntilMs > 0) {
              closeOpenedQuiet();
            }
            const activeUntilMs = yield* Effect.try({
              try: () => readRecoverySentinel(dbPath, nowMs, syncDir),
              catch: (cause) => new DpopReplayStoreError({ operation, cause }),
            });
            failClosedUntilMs = activeUntilMs;
            if (activeUntilMs > nowMs) {
              return yield* failClosedWindowError(operation, activeUntilMs);
            }
            if (opened !== null) {
              return opened;
            }
            return yield* openDatabaseLocked(nowMs);
          }),
        );
      });

    const ensureReadyForPrune = (
      nowMs: number,
    ): Effect.Effect<OpenedDatabase | null, DpopReplayStoreError> =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "prune",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        if (failClosedUntilMs !== null && failClosedUntilMs > nowMs) {
          return null;
        }
        if (failClosedUntilMs === 0 && opened !== null) {
          return opened;
        }
        if (isMemory) {
          return null;
        }
        return yield* withRecoveryLock("prune", () =>
          Effect.gen(function* () {
            if (closed) {
              return yield* new DpopReplayStoreError({
                operation: "prune",
                cause: new Error("DPoP replay store is closed."),
              });
            }
            if (failClosedUntilMs !== null && failClosedUntilMs > nowMs) {
              return null;
            }
            if (failClosedUntilMs === 0 && opened !== null) {
              return opened;
            }
            if (failClosedUntilMs !== null && failClosedUntilMs > 0) {
              closeOpenedQuiet();
            }
            const activeUntilMs = yield* Effect.try({
              try: () => readRecoverySentinel(dbPath, nowMs, syncDir),
              catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
            });
            failClosedUntilMs = activeUntilMs;
            if (activeUntilMs > nowMs) {
              return null;
            }
            if (opened !== null) {
              return opened;
            }
            const exists = yield* Effect.try({
              try: () => NodeFS.existsSync(dbPath),
              catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
            });
            if (!exists) {
              return null;
            }
            return yield* openDatabaseLocked(nowMs);
          }),
        );
      });

    const runQuery = <A>(
      operation: "has" | "record" | "prune",
      nowMs: number,
      handle: OpenedDatabase,
      fn: () => A,
    ): Effect.Effect<A, DpopReplayStoreError> =>
      Effect.try({
        try: fn,
        catch: (cause) => new DpopReplayStoreError({ operation, cause }),
      }).pipe(
        Effect.tapError((error) =>
          !isMemory && isSqliteCorruptionError(error.cause)
            ? withRecoveryLock(operation, () =>
                recoverFromCorruptionLocked(operation, error.cause, nowMs, handle.fileId),
              )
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
        const handle = yield* ensureReadyForOperation("has", nowMs);
        if (yield* checkLegacyWindow(replayKey, nowMs)) {
          return true;
        }
        return yield* runQuery(
          "has",
          nowMs,
          handle,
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
        const handle = yield* ensureReadyForOperation("record", nowMs);
        if (yield* checkLegacyWindow(replayKey, nowMs)) {
          return yield* new DpopReplayAlreadyExistsError({ replayKey });
        }
        const ttlMs = Math.max(1, Duration.toMillis(options?.ttl ?? DPOP_REPLAY_TTL));
        const expiresAtMs = nowMs + ttlMs;
        const result = yield* runQuery("record", nowMs, handle, () =>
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
        const handle = yield* ensureReadyForPrune(nowMs);
        if (handle === null) {
          return 0;
        }
        const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE));
        let totalRemoved = 0;
        while (true) {
          const removed = yield* runQuery("prune", nowMs, handle, () =>
            Number(handle.pruneStmt.run(nowMs, batchSize).changes),
          );
          totalRemoved += removed;
          if (removed < batchSize) {
            break;
          }
          yield* Effect.yieldNow;
        }
        if (totalRemoved > 0) {
          yield* runQuery("prune", nowMs, handle, () => {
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
