/**
 * Cross-process reader/writer OS locking for `DpopReplayStore` backed by a
 * dedicated 0-byte SQLite lock file (`BEGIN DEFERRED` + read of `sqlite_master`
 * for shared readers; `BEGIN EXCLUSIVE` for recovery writers), serialized
 * in-process by a per-path `Effect.Semaphore(1)` so closing a handle in one
 * fiber never drops an active POSIX `fcntl` lock held by another.
 */
// @effect-diagnostics nodeBuiltinImport:off -- OS lock relies on synchronous node:fs/node:sqlite primitives.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

export const RECOVERY_LOCK_SUFFIX = ".recovery-lock.sqlite";

export const recoveryLockPath = (dbPath: string): string => `${dbPath}${RECOVERY_LOCK_SUFFIX}`;

interface LockFileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly birthtimeMs: number;
}

const statLockFileIdentity = (filePath: string): LockFileIdentity | null => {
  try {
    const stat = NodeFS.statSync(filePath, { bigint: true });
    return {
      dev: stat.dev,
      ino: stat.ino,
      birthtimeMs: Number(stat.birthtimeMs),
    };
  } catch {
    return null;
  }
};

const isSameLockFileIdentity = (a: LockFileIdentity, b: LockFileIdentity): boolean =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  !(a.birthtimeMs > 0 && b.birthtimeMs > 0 && a.birthtimeMs !== b.birthtimeMs);

export const isSqliteLockContentionError = (cause: unknown): boolean => {
  if (typeof cause !== "object" || cause === null) {
    return false;
  }
  const record = cause as {
    readonly errcode?: unknown;
    readonly errstr?: unknown;
    readonly message?: unknown;
  };
  // SQLite primary result codes: SQLITE_BUSY (5), SQLITE_LOCKED (6).
  const errcode = typeof record.errcode === "number" ? record.errcode & 0xff : -1;
  if (errcode === 5 || errcode === 6) {
    return true;
  }
  const errstr = typeof record.errstr === "string" ? record.errstr.toLowerCase() : "";
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";
  return (
    errstr.includes("database is locked") ||
    errstr.includes("database is busy") ||
    message.includes("database is locked") ||
    message.includes("database is busy")
  );
};

interface InProcessRecoveryGateEntry {
  readonly gate: Semaphore.Semaphore;
  pending: number;
  storeRefs: number;
  lockDb: NodeSqlite.DatabaseSync | null;
  sharedReadStmt: NodeSqlite.StatementSync | null;
  lockFileId: LockFileIdentity | null;
}

const inProcessRecoveryGates = new Map<string, InProcessRecoveryGateEntry>();

const getOrCreateGateEntry = (
  lockPath: string,
): { key: string; entry: InProcessRecoveryGateEntry } => {
  const key = NodePath.resolve(lockPath);
  const existing = inProcessRecoveryGates.get(key);
  if (existing !== undefined) {
    return { key, entry: existing };
  }
  const entry: InProcessRecoveryGateEntry = {
    gate: Semaphore.makeUnsafe(1),
    pending: 0,
    storeRefs: 0,
    lockDb: null,
    sharedReadStmt: null,
    lockFileId: null,
  };
  inProcessRecoveryGates.set(key, entry);
  return { key, entry };
};

const closeEntryLockDbQuiet = (entry: InProcessRecoveryGateEntry): void => {
  if (entry.lockDb !== null) {
    const db = entry.lockDb;
    entry.lockDb = null;
    entry.sharedReadStmt = null;
    entry.lockFileId = null;
    try {
      db.close();
    } catch {
      // Best-effort close; never mask primary operation result.
    }
  }
};

const maybeEvictGateEntry = (key: string, entry: InProcessRecoveryGateEntry): void => {
  if (entry.pending === 0 && entry.storeRefs === 0) {
    closeEntryLockDbQuiet(entry);
    if (inProcessRecoveryGates.get(key) === entry) {
      inProcessRecoveryGates.delete(key);
    }
  }
};

/**
 * Retains a process-local reference to the shared OS lock handle for `dbPath`
 * without creating any file on disk until the lock is first used.
 */
export const retainOsRecoveryLockRef = (dbPath: string): void => {
  if (dbPath === ":memory:") {
    return;
  }
  const { entry } = getOrCreateGateEntry(recoveryLockPath(dbPath));
  entry.storeRefs += 1;
};

/**
 * Releases a store's process-local reference to the shared OS lock handle and
 * closes the cached SQLite lock descriptor once no active store or operation
 * uses `dbPath` (serialized by the per-path semaphore so closing never drops an
 * active POSIX `fcntl` lock).
 */
export const releaseOsRecoveryLockRef = (dbPath: string): Effect.Effect<void> => {
  if (dbPath === ":memory:") {
    return Effect.void;
  }
  const key = NodePath.resolve(recoveryLockPath(dbPath));
  return Effect.suspend(() => {
    const entry = inProcessRecoveryGates.get(key);
    if (entry === undefined) {
      return Effect.void;
    }
    return entry.gate.withPermits(1)(
      Effect.sync(() => {
        entry.storeRefs = Math.max(0, entry.storeRefs - 1);
        maybeEvictGateEntry(key, entry);
      }),
    );
  });
};

const openRecoveryLockDb = (lockPath: string): NodeSqlite.DatabaseSync => {
  NodeFS.mkdirSync(NodePath.dirname(lockPath), { recursive: true, mode: 0o700 });
  // Ensure the 0-byte lock file exists with 0o600 permissions before SQLite opens it.
  // Never unlink this file so every OS process contends on the exact same kernel inode.
  try {
    const fd = NodeFS.openSync(lockPath, "wx", 0o600);
    NodeFS.closeSync(fd);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "EEXIST") {
      throw error;
    }
  }
  const lockDb = new NodeSqlite.DatabaseSync(lockPath, { allowExtension: false });
  try {
    lockDb.exec("PRAGMA busy_timeout = 0;");
    return lockDb;
  } catch (error) {
    try {
      lockDb.close();
    } catch {
      // Ignore close error on failed lock DB open.
    }
    throw error;
  }
};

const ensureEntryLockDb = (
  entry: InProcessRecoveryGateEntry,
  lockPath: string,
): NodeSqlite.DatabaseSync => {
  if (entry.lockDb !== null) {
    const currentId = statLockFileIdentity(lockPath);
    if (
      currentId !== null &&
      entry.lockFileId !== null &&
      isSameLockFileIdentity(entry.lockFileId, currentId)
    ) {
      return entry.lockDb;
    }
    closeEntryLockDbQuiet(entry);
  }
  const lockDb = openRecoveryLockDb(lockPath);
  entry.lockDb = lockDb;
  entry.sharedReadStmt = null;
  entry.lockFileId = statLockFileIdentity(lockPath);
  return lockDb;
};

const tryAcquireSqliteOsLock = (
  entry: InProcessRecoveryGateEntry,
  lockDb: NodeSqlite.DatabaseSync,
  mode: "shared" | "exclusive",
): boolean => {
  if (mode === "exclusive") {
    try {
      lockDb.exec("BEGIN EXCLUSIVE;");
      return true;
    } catch (cause) {
      if (isSqliteLockContentionError(cause)) {
        return false;
      }
      throw cause;
    }
  }
  try {
    lockDb.exec("BEGIN DEFERRED;");
    try {
      const stmt =
        entry.sharedReadStmt ??
        (entry.sharedReadStmt = lockDb.prepare("SELECT 1 FROM sqlite_master LIMIT 1"));
      stmt.get();
      return true;
    } catch (innerCause) {
      try {
        lockDb.exec("ROLLBACK;");
      } catch {
        // Ignore rollback errors when deferred transaction did not start.
      }
      throw innerCause;
    }
  } catch (cause) {
    if (isSqliteLockContentionError(cause)) {
      return false;
    }
    throw cause;
  }
};

const rollbackOsLockQuiet = (lockDb: NodeSqlite.DatabaseSync | null): void => {
  if (lockDb === null) {
    return;
  }
  try {
    lockDb.exec("ROLLBACK;");
  } catch {
    // Ignore rollback errors if lock was never acquired or already ended.
  }
};

const waitWallMillis = (ms: number): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    // @effect-diagnostics-next-line globalTimersInEffect:off -- lock contention backoff must use wall time, not TestClock.
    const timer = setTimeout(() => resume(Effect.void), ms);
    return Effect.sync(() => {
      clearTimeout(timer);
    });
  });

const withOsRecoveryLockMode = <A, E>(
  dbPath: string,
  mode: "shared" | "exclusive",
  timeoutMs: number,
  pollMs: number,
  mapError: (cause: unknown) => E,
  use: () => Effect.Effect<A, E>,
): Effect.Effect<A, E> => {
  const lockPath = recoveryLockPath(dbPath);
  // @effect-diagnostics-next-line globalDate:off -- lock timeout uses wall time, not TestClock.
  const deadlineMs = Date.now() + timeoutMs;

  return Effect.suspend(() => {
    const { key, entry } = getOrCreateGateEntry(lockPath);
    entry.pending += 1;
    return entry.gate
      .withPermits(1)(
        Effect.gen(function* () {
          let acquiredLockDb: NodeSqlite.DatabaseSync | null = null;
          return yield* Effect.gen(function* () {
            for (;;) {
              const lockDb = yield* Effect.try({
                try: () => ensureEntryLockDb(entry, lockPath),
                catch: mapError,
              });
              const acquired = yield* Effect.try({
                try: () => tryAcquireSqliteOsLock(entry, lockDb, mode),
                catch: mapError,
              });
              if (acquired) {
                acquiredLockDb = lockDb;
                break;
              }
              // @effect-diagnostics-next-line globalDateInEffect:off -- lock timeout check uses wall time, not TestClock.
              const nowWallMs = Date.now();
              if (nowWallMs >= deadlineMs) {
                return yield* Effect.fail(
                  mapError(
                    new Error(
                      `Timed out after ${timeoutMs}ms waiting for DPoP replay recovery lock ${lockPath}.`,
                    ),
                  ),
                );
              }
              yield* waitWallMillis(Math.min(pollMs, Math.max(1, deadlineMs - nowWallMs)));
            }
            return yield* use();
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                rollbackOsLockQuiet(acquiredLockDb);
              }),
            ),
          );
        }),
      )
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            entry.pending -= 1;
            maybeEvictGateEntry(key, entry);
          }),
        ),
      );
  });
};

/**
 * Acquires an OS-kernel shared reader lock (`BEGIN DEFERRED` + read of
 * `sqlite_master` on the 0-byte SQLite lock file) so normal replay checks/writes
 * execute concurrently across processes while strictly excluding any concurrent
 * recovery writer (`BEGIN EXCLUSIVE`).
 */
export const withOsRecoverySharedLock = <A, E>(
  dbPath: string,
  timeoutMs: number,
  pollMs: number,
  mapError: (cause: unknown) => E,
  use: () => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  withOsRecoveryLockMode(dbPath, "shared", timeoutMs, pollMs, mapError, use);

/**
 * Acquires an OS-kernel exclusive lock (`fcntl` on POSIX, `LockFileEx` on
 * Windows) via `BEGIN EXCLUSIVE` on a dedicated 0-byte SQLite lock file,
 * serialized in-process by a per-path `Effect.Semaphore(1)` so closing a handle
 * in one fiber can never drop an active POSIX `fcntl` lock held by another.
 * Because `BEGIN EXCLUSIVE` + `ROLLBACK` writes zero bytes, the lock file never
 * corrupts on crash and is released automatically by the OS kernel upon `SIGKILL`.
 */
export const withOsRecoveryLock = <A, E>(
  dbPath: string,
  timeoutMs: number,
  pollMs: number,
  mapError: (cause: unknown) => E,
  use: () => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  withOsRecoveryLockMode(dbPath, "exclusive", timeoutMs, pollMs, mapError, use);
