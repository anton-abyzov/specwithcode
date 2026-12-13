// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite holds the dedicated DPoP replay TTL store.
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
import {
  captureCorruptDatabaseBinding,
  chmodQuiet,
  cleanupRetiredGenerationsLocked,
  DEFAULT_RECOVERY_LOCK_POLL_MS,
  DEFAULT_RECOVERY_LOCK_TIMEOUT_MS,
  DPOP_INIT_SQL,
  fsyncDirForDurability,
  generationPointerPath,
  hasGenerationSwitchEvidence,
  isCorruptGenerationPointerError,
  isDifferentFileIdentity,
  isMissingGenerationDatabaseError,
  isSamePointerIdentityState,
  isSqliteCorruptionError,
  MissingGenerationDatabaseError,
  pathExistsOrErrorFast,
  probeDatabaseCorruption,
  readExistingActiveSentinelUntilMs,
  readFileIdentity,
  readFileIdentityState,
  readGenerationState,
  readPointerIdentityState,
  readRecoverySentinel,
  recoverySentinelPath,
  releaseOsRecoveryLockRef,
  retainOsRecoveryLockRef,
  SQLITE_BUSY_TIMEOUT_MS,
  tryReadOrHealGenerationStateLocked,
  verifyDatabaseIntegrity,
  withOsRecoveryLock,
  withOsRecoverySharedLock,
  writeRecoverySentinel,
  type FileIdentity,
  type PointerFileIdentity,
  type QuarantineFsOps,
} from "./DpopReplayStoreRecovery.ts";

export { fsyncDirForDurability };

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
const DEFAULT_PRUNE_BATCH_SIZE = 1_000;
const INCREMENTAL_VACUUM_PAGES = 64;
const SAFE_LEGACY_REPLAY_KEY = /^[a-z0-9._-]+$/i;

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

export interface MakeAtPathOptions {
  readonly fsyncDir?: (dirPath: string) => void;
  readonly lockTimeoutMs?: number;
  readonly lockPollMs?: number;
  /** @internal Test hook to inject rename/unlink behavior (e.g. Windows EBUSY). */
  readonly fsOps?: QuarantineFsOps;
}

interface OpenedDatabase {
  readonly db: NodeSqlite.DatabaseSync;
  readonly activePath: string;
  readonly hasStmt: NodeSqlite.StatementSync;
  readonly recordStmt: NodeSqlite.StatementSync;
  readonly pruneStmt: NodeSqlite.StatementSync;
  readonly fileId: FileIdentity | null;
  readonly generationFileId: PointerFileIdentity | null;
  hasPendingRetiredFiles: boolean;
}

const openDatabaseAt = (
  dbPath: string,
  activePath: string,
  generationFileId: PointerFileIdentity | null = null,
  hasPendingRetiredFiles = false,
): OpenedDatabase => {
  const isMemory = activePath === ":memory:";
  const existed = !isMemory && NodeFS.existsSync(activePath);
  if (!isMemory && generationFileId !== null && !existed) {
    throw new MissingGenerationDatabaseError(generationPointerPath(dbPath), activePath);
  }
  if (!isMemory) {
    NodeFS.mkdirSync(NodePath.dirname(activePath), { recursive: true, mode: 0o700 });
  }
  const db = new NodeSqlite.DatabaseSync(activePath, { allowExtension: false });
  try {
    db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
    // Validate existing on-disk databases before initialization or queries so
    // partial B-tree/index corruption cannot pass open and serve operations if
    // a crash dropped the recovery sentinel on a platform without dir fsync.
    if (existed) {
      verifyDatabaseIntegrity(db);
    }
    db.exec(DPOP_INIT_SQL);
    if (!isMemory) {
      chmodQuiet(activePath, 0o600);
      chmodQuiet(`${activePath}-wal`, 0o600);
      chmodQuiet(`${activePath}-shm`, 0o600);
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
    return {
      db,
      activePath,
      hasStmt,
      recordStmt,
      pruneStmt,
      fileId: readFileIdentity(activePath),
      generationFileId,
      hasPendingRetiredFiles,
    };
  } catch (error) {
    try {
      db.close();
    } catch {
      // Best-effort close on failed initialization.
    }
    throw error;
  }
};

const hasGenerationSwitchEvidenceOrError = (dbPath: string): boolean => {
  try {
    return hasGenerationSwitchEvidence(dbPath);
  } catch {
    return true;
  }
};

const isOpenedHandleCurrent = (dbPath: string, handle: OpenedDatabase): boolean => {
  if (dbPath === ":memory:") {
    return true;
  }
  if (pathExistsOrErrorFast(recoverySentinelPath(dbPath))) {
    return false;
  }
  if (
    !isSamePointerIdentityState(
      readPointerIdentityState(generationPointerPath(dbPath)),
      handle.generationFileId,
    )
  ) {
    return false;
  }
  if (handle.generationFileId === null && hasGenerationSwitchEvidenceOrError(dbPath)) {
    return false;
  }
  const currentDbState = readFileIdentityState(handle.activePath);
  if (currentDbState.kind !== "present" || handle.fileId === null) {
    return false;
  }
  return !isDifferentFileIdentity(handle.fileId, currentDbState.id);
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
    const fsOps = options?.fsOps;
    const lockTimeoutMs = Math.max(1, options?.lockTimeoutMs ?? DEFAULT_RECOVERY_LOCK_TIMEOUT_MS);
    const lockPollMs = Math.max(1, options?.lockPollMs ?? DEFAULT_RECOVERY_LOCK_POLL_MS);
    const startedAtMs = yield* Clock.currentTimeMillis;
    let opened: OpenedDatabase | null = null;
    let closed = false;
    let failClosedUntilMs: number | null = isMemory ? 0 : null;
    if (!isMemory) {
      retainOsRecoveryLockRef(dbPath);
    }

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
      return withOsRecoveryLock(
        dbPath,
        lockTimeoutMs,
        lockPollMs,
        (cause) => new DpopReplayStoreError({ operation, cause }),
        use,
      );
    };

    const withSharedRecoveryLock = <A>(
      operation: "has" | "record" | "prune",
      use: () => Effect.Effect<A, DpopReplayStoreError>,
    ): Effect.Effect<A, DpopReplayStoreError> => {
      if (isMemory) {
        return use();
      }
      return withOsRecoverySharedLock(
        dbPath,
        lockTimeoutMs,
        lockPollMs,
        (cause) => new DpopReplayStoreError({ operation, cause }),
        use,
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
      staleActivePath: string | null,
      staleFileId: FileIdentity | null,
    ): Effect.Effect<void, DpopReplayStoreError> =>
      Effect.gen(function* () {
        closeOpenedQuiet();
        // Sample time after acquiring the exclusive recovery lock so lock wait
        // time while peers finish writes cannot shorten the fail-closed window.
        const recoveryNowMs = yield* Clock.currentTimeMillis;
        const existingUntilMs = readExistingActiveSentinelUntilMs(dbPath, recoveryNowMs);
        const untilMs = Math.max(
          existingUntilMs,
          failClosedUntilMs ?? 0,
          recoveryNowMs + DPOP_REPLAY_TTL_MS,
        );
        failClosedUntilMs = null;

        // Probe the current active on-disk database while holding the recovery lock so
        // a stale handle to an already-quarantined/retired generation can never bind a
        // pending quarantine sentinel to a healthy replacement database.
        const probeOutcome = yield* Effect.try({
          try: () => {
            const genState = tryReadOrHealGenerationStateLocked(dbPath, syncDir);
            if (genState === null) {
              writeRecoverySentinel(dbPath, untilMs, "pointer_corrupt", syncDir, null, null, null);
              return { kind: "recorded" as const };
            }
            const generationChanged =
              staleActivePath !== null && staleActivePath !== genState.activePath;
            const status = probeDatabaseCorruption(genState.activePath);
            if (status === "healthy") {
              const currentFileId = readFileIdentity(genState.activePath);
              if (generationChanged || isDifferentFileIdentity(staleFileId, currentFileId)) {
                return { kind: "superseded_healthy" as const };
              }
              writeRecoverySentinel(
                dbPath,
                untilMs,
                "quarantined",
                syncDir,
                null,
                genState.activeFile,
                null,
              );
              return { kind: "recorded" as const };
            }
            if (status === "corrupt") {
              const binding = captureCorruptDatabaseBinding(genState.activePath);
              writeRecoverySentinel(
                dbPath,
                untilMs,
                binding.fingerprint !== null ? "pending" : "quarantined",
                syncDir,
                binding.fingerprint,
                genState.activeFile,
                binding.fileId,
              );
              return { kind: "recorded" as const };
            }
            writeRecoverySentinel(
              dbPath,
              untilMs,
              "quarantined",
              syncDir,
              null,
              genState.activeFile,
              null,
            );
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
          failClosedUntilMs = existingUntilMs > recoveryNowMs ? existingUntilMs : 0;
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

    const openDatabaseLocked = (): Effect.Effect<OpenedDatabase, DpopReplayStoreError> =>
      Effect.try({
        try: () => {
          const genState = readGenerationState(dbPath);
          opened = openDatabaseAt(
            dbPath,
            genState.activePath,
            genState.pointerFileId,
            genState.retiredFiles.length > 0,
          );
          return opened;
        },
        catch: (cause) => new DpopReplayStoreError({ operation: "open", cause }),
      }).pipe(
        Effect.catchIf(
          (error) =>
            !isMemory &&
            (isSqliteCorruptionError(error.cause) ||
              isCorruptGenerationPointerError(error.cause) ||
              isMissingGenerationDatabaseError(error.cause)),
          (error) =>
            Effect.gen(function* () {
              yield* recoverFromCorruptionLocked("open", error.cause, null, null);
              const recoveryNowMs = yield* Clock.currentTimeMillis;
              const activeUntilMs = failClosedUntilMs ?? recoveryNowMs + DPOP_REPLAY_TTL_MS;
              return yield* failClosedWindowError("open", activeUntilMs);
            }),
        ),
      );

    const runQueryInsideExclusiveLock = <A>(
      operation: "has" | "record" | "prune",
      handle: OpenedDatabase,
      fn: (db: OpenedDatabase) => A,
    ): Effect.Effect<A, DpopReplayStoreError> =>
      Effect.try({
        try: () => fn(handle),
        catch: (cause) => new DpopReplayStoreError({ operation, cause }),
      }).pipe(
        Effect.tapError((error) =>
          !isMemory && isSqliteCorruptionError(error.cause)
            ? recoverFromCorruptionLocked(operation, error.cause, handle.activePath, handle.fileId)
            : Effect.void,
        ),
      );

    /**
     * Validates active sentinel/generation/file identity AND executes `fn`
     * atomically under the same OS recovery lock acquisition:
     * - Steady state holds a cross-process `SHARED` lock so concurrent peers run
     *   in parallel while strictly excluding any recovery writer (`EXCLUSIVE`).
     * - Cold open, convergence, or recovery holds `EXCLUSIVE` across validation,
     *   open, and the first statement so no peer can overlap with sentinel
     *   publication or generation switch.
     */
    const executeWithActiveDatabase = <A>(
      operation: "has" | "record",
      fn: (handle: OpenedDatabase, nowMs: number) => A,
    ): Effect.Effect<A, DpopReplayStoreError> =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation,
            cause: new Error("DPoP replay store is closed."),
          });
        }
        const preLockNowMs = yield* Clock.currentTimeMillis;
        if (failClosedUntilMs !== null && failClosedUntilMs > preLockNowMs) {
          return yield* failClosedWindowError(operation, failClosedUntilMs);
        }
        if (isMemory) {
          if (opened === null) {
            opened = yield* openDatabaseLocked();
          }
          return yield* Effect.try({
            try: () => fn(opened!, preLockNowMs),
            catch: (cause) => new DpopReplayStoreError({ operation, cause }),
          });
        }
        if (failClosedUntilMs === 0 && opened !== null) {
          const fastResult = yield* withSharedRecoveryLock(operation, () =>
            Effect.gen(function* () {
              if (closed) {
                return { kind: "closed" as const };
              }
              const sharedNowMs = yield* Clock.currentTimeMillis;
              if (
                failClosedUntilMs !== 0 ||
                opened === null ||
                !isOpenedHandleCurrent(dbPath, opened)
              ) {
                // Close stale handle immediately so peers see it released before converging.
                closeOpenedQuiet();
                return { kind: "needs_exclusive" as const };
              }
              const handle = opened;
              try {
                return { kind: "ok" as const, value: fn(handle, sharedNowMs) };
              } catch (cause) {
                return {
                  kind: "error" as const,
                  cause,
                  activePath: handle.activePath,
                  fileId: handle.fileId,
                };
              }
            }),
          );
          if (fastResult.kind === "closed") {
            return yield* new DpopReplayStoreError({
              operation,
              cause: new Error("DPoP replay store is closed."),
            });
          }
          if (fastResult.kind === "ok") {
            return fastResult.value;
          }
          if (fastResult.kind === "error") {
            if (isSqliteCorruptionError(fastResult.cause)) {
              yield* withRecoveryLock(operation, () =>
                recoverFromCorruptionLocked(
                  operation,
                  fastResult.cause,
                  fastResult.activePath,
                  fastResult.fileId,
                ),
              );
            }
            return yield* new DpopReplayStoreError({ operation, cause: fastResult.cause });
          }
        }
        return yield* withRecoveryLock(operation, () =>
          Effect.gen(function* () {
            if (closed) {
              return yield* new DpopReplayStoreError({
                operation,
                cause: new Error("DPoP replay store is closed."),
              });
            }
            const lockedNowMs = yield* Clock.currentTimeMillis;
            if (failClosedUntilMs !== null && failClosedUntilMs > lockedNowMs) {
              return yield* failClosedWindowError(operation, failClosedUntilMs);
            }
            if (opened !== null && !isOpenedHandleCurrent(dbPath, opened)) {
              closeOpenedQuiet();
            }
            if (failClosedUntilMs !== null && failClosedUntilMs > 0) {
              closeOpenedQuiet();
            }
            const activeUntilMs = yield* Effect.try({
              try: () =>
                readRecoverySentinel(dbPath, lockedNowMs, DPOP_REPLAY_TTL_MS, syncDir, fsOps),
              catch: (cause) => new DpopReplayStoreError({ operation, cause }),
            });
            failClosedUntilMs = activeUntilMs;
            if (activeUntilMs > lockedNowMs) {
              closeOpenedQuiet();
              return yield* failClosedWindowError(operation, activeUntilMs);
            }
            let handle = opened;
            if (handle === null || !isOpenedHandleCurrent(dbPath, handle)) {
              closeOpenedQuiet();
              handle = yield* openDatabaseLocked();
            }
            return yield* runQueryInsideExclusiveLock(operation, handle, (h) => fn(h, lockedNowMs));
          }),
        );
      });

    const executePruneStep = <A>(
      fn: (handle: OpenedDatabase, nowMs: number) => A,
    ): Effect.Effect<A | null, DpopReplayStoreError> =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "prune",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        const preLockNowMs = yield* Clock.currentTimeMillis;
        if (failClosedUntilMs !== null && failClosedUntilMs > preLockNowMs) {
          return null;
        }
        if (isMemory) {
          if (opened === null) {
            return null;
          }
          return yield* Effect.try({
            try: () => fn(opened!, preLockNowMs),
            catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
          });
        }
        if (failClosedUntilMs === 0 && opened !== null && !opened.hasPendingRetiredFiles) {
          const fastResult = yield* withSharedRecoveryLock("prune", () =>
            Effect.gen(function* () {
              if (closed) {
                return { kind: "closed" as const };
              }
              const sharedNowMs = yield* Clock.currentTimeMillis;
              if (
                failClosedUntilMs !== 0 ||
                opened === null ||
                opened.hasPendingRetiredFiles ||
                !isOpenedHandleCurrent(dbPath, opened)
              ) {
                if (opened !== null && !isOpenedHandleCurrent(dbPath, opened)) {
                  closeOpenedQuiet();
                }
                return { kind: "needs_exclusive" as const };
              }
              const handle = opened;
              try {
                return { kind: "ok" as const, value: fn(handle, sharedNowMs) };
              } catch (cause) {
                return {
                  kind: "error" as const,
                  cause,
                  activePath: handle.activePath,
                  fileId: handle.fileId,
                };
              }
            }),
          );
          if (fastResult.kind === "closed") {
            return yield* new DpopReplayStoreError({
              operation: "prune",
              cause: new Error("DPoP replay store is closed."),
            });
          }
          if (fastResult.kind === "ok") {
            return fastResult.value;
          }
          if (fastResult.kind === "error") {
            if (isSqliteCorruptionError(fastResult.cause)) {
              yield* withRecoveryLock("prune", () =>
                recoverFromCorruptionLocked(
                  "prune",
                  fastResult.cause,
                  fastResult.activePath,
                  fastResult.fileId,
                ),
              );
            }
            return yield* new DpopReplayStoreError({ operation: "prune", cause: fastResult.cause });
          }
        }
        // Avoid creating the persistent recovery lock file during idle prune ticks when no DB,
        // recovery sentinel, generation pointer, or switched generation files exist on disk yet.
        if (
          opened === null &&
          !pathExistsOrErrorFast(dbPath) &&
          !pathExistsOrErrorFast(recoverySentinelPath(dbPath)) &&
          !pathExistsOrErrorFast(generationPointerPath(dbPath)) &&
          !hasGenerationSwitchEvidenceOrError(dbPath)
        ) {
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
            const lockedNowMs = yield* Clock.currentTimeMillis;
            if (failClosedUntilMs !== null && failClosedUntilMs > lockedNowMs) {
              return null;
            }
            if (opened !== null && !isOpenedHandleCurrent(dbPath, opened)) {
              closeOpenedQuiet();
            }
            if (failClosedUntilMs !== null && failClosedUntilMs > 0) {
              closeOpenedQuiet();
            }
            const activeUntilMs = yield* Effect.try({
              try: () =>
                readRecoverySentinel(dbPath, lockedNowMs, DPOP_REPLAY_TTL_MS, syncDir, fsOps),
              catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
            });
            failClosedUntilMs = activeUntilMs;
            if (activeUntilMs > lockedNowMs) {
              closeOpenedQuiet();
              return null;
            }
            yield* Effect.try({
              try: () => {
                const stillPending = cleanupRetiredGenerationsLocked(
                  dbPath,
                  lockedNowMs,
                  syncDir,
                  fsOps,
                );
                if (opened !== null) {
                  const genState = tryReadOrHealGenerationStateLocked(dbPath, syncDir);
                  if (genState !== null && genState.activePath === opened.activePath) {
                    opened = {
                      ...opened,
                      generationFileId: genState.pointerFileId,
                      hasPendingRetiredFiles: stillPending,
                    };
                  } else {
                    closeOpenedQuiet();
                  }
                }
              },
              catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
            });
            let handle = opened;
            if (handle === null || !isOpenedHandleCurrent(dbPath, handle)) {
              closeOpenedQuiet();
              const exists = yield* Effect.try({
                try: () => {
                  const genState = tryReadOrHealGenerationStateLocked(dbPath, syncDir);
                  return genState !== null && NodeFS.existsSync(genState.activePath);
                },
                catch: (cause) => new DpopReplayStoreError({ operation: "prune", cause }),
              });
              if (!exists) {
                return null;
              }
              handle = yield* openDatabaseLocked();
            }
            return yield* runQueryInsideExclusiveLock("prune", handle, (h) => fn(h, lockedNowMs));
          }),
        );
      });

    const isInLegacyMarkerWindow = (replayKey: string, nowMs: number): boolean =>
      !isMemory &&
      nowMs - startedAtMs < DPOP_REPLAY_TTL_MS &&
      hasLegacyMarkerFile(secretsDir, replayKey);

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        closed = true;
        closeOpenedQuiet();
        if (!isMemory) {
          yield* releaseOsRecoveryLockRef(dbPath);
        }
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
        return yield* executeWithActiveDatabase("has", (handle, nowMs) => {
          if (isInLegacyMarkerWindow(replayKey, nowMs)) {
            return true;
          }
          return handle.hasStmt.get(replayKey, nowMs) !== undefined;
        });
      });

    const record: DpopReplayStoreService["record"] = (replayKey, options) =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new DpopReplayStoreError({
            operation: "record",
            cause: new Error("DPoP replay store is closed."),
          });
        }
        const ttlMs = Math.max(1, Duration.toMillis(options?.ttl ?? DPOP_REPLAY_TTL));
        const alreadyExists = yield* executeWithActiveDatabase("record", (handle, nowMs) => {
          if (isInLegacyMarkerWindow(replayKey, nowMs)) {
            return true;
          }
          const result = handle.recordStmt.run(replayKey, nowMs + ttlMs, nowMs);
          return Number(result.changes) === 0;
        });
        if (alreadyExists) {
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
        const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE));
        let totalRemoved = 0;
        while (true) {
          const removed = yield* executePruneStep((handle, nowMs) =>
            Number(handle.pruneStmt.run(nowMs, batchSize).changes),
          );
          if (removed === null) {
            return totalRemoved;
          }
          totalRemoved += removed;
          if (removed < batchSize) {
            break;
          }
          yield* Effect.yieldNow;
        }
        if (totalRemoved > 0) {
          yield* executePruneStep((handle) => {
            handle.db.exec(`PRAGMA incremental_vacuum(${INCREMENTAL_VACUUM_PAGES});`);
            return 0;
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
