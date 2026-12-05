/**
 * Recovery, generation-pointer, sentinel, and cross-process OS locking helpers
 * for `DpopReplayStore`.
 *
 * Extracted to keep each file well below the 1,500-line ceiling while keeping
 * `DpopReplayStore.ts` focused on the Effect service contract and query state machine.
 */
// @effect-diagnostics nodeBuiltinImport:off -- recovery relies on synchronous node:fs/node:sqlite primitives.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

export const RECOVERY_SENTINEL_SUFFIX = ".recovery-until";
export const RECOVERY_LOCK_SUFFIX = ".recovery-lock.sqlite";
export const GENERATION_POINTER_SUFFIX = ".generation";
export const GENERATION_POINTER_VERSION = 1;
export const RECOVERY_SENTINEL_VERSION = 2;
export const MAX_RETIRED_GENERATION_FILES = 16;
export const DEFAULT_RECOVERY_LOCK_TIMEOUT_MS = 5_000;
export const DEFAULT_RECOVERY_LOCK_POLL_MS = 10;
export const SQLITE_BUSY_TIMEOUT_MS = 250;
const SQLITE_WAL_SIZE_LIMIT_BYTES = 8 * 1024 * 1024;

const SAFE_GENERATION_SUFFIX_RE = /^[a-z0-9._-]+$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const FILE_LOCK_BUSY_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);
const UNSUPPORTED_POSIX_DIR_FSYNC_CODES = new Set(["EINVAL", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]);

export const DPOP_INIT_SQL = `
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

export interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly birthtimeMs: number;
}

export interface PointerFileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mtimeNs: bigint;
  readonly size: bigint;
}

export type FileIdentityState<T> =
  | { readonly kind: "present"; readonly id: T }
  | { readonly kind: "missing" }
  | { readonly kind: "error" };

export type RecoverySentinelState = "pending" | "quarantined" | "legacy";

export interface ParsedRecoverySentinel {
  readonly untilMs: number;
  readonly state: RecoverySentinelState;
  readonly dbFingerprint: string | null;
  readonly activeFile: string | null;
}

export interface GenerationPointer {
  readonly activeFile: string;
  readonly retiredFiles: ReadonlyArray<string>;
}

export interface ResolvedGenerationState {
  readonly activeFile: string;
  readonly activePath: string;
  readonly retiredFiles: ReadonlyArray<string>;
  readonly pointerFileId: PointerFileIdentity | null;
}

export interface QuarantineFsOps {
  readonly renameSync?: typeof NodeFS.renameSync;
  readonly unlinkSync?: typeof NodeFS.unlinkSync;
}

export const readFileIdentityState = (filePath: string): FileIdentityState<FileIdentity> => {
  if (filePath === ":memory:") {
    return { kind: "missing" };
  }
  try {
    const stat = NodeFS.statSync(filePath, { bigint: true });
    return {
      kind: "present",
      id: {
        dev: stat.dev,
        ino: stat.ino,
        birthtimeMs: Number(stat.birthtimeNs / 1_000_000n),
      },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { kind: "missing" };
    }
    return { kind: "error" };
  }
};

export const readFileIdentity = (filePath: string): FileIdentity | null => {
  const state = readFileIdentityState(filePath);
  return state.kind === "present" ? state.id : null;
};

export const isDifferentFileIdentity = (
  a: FileIdentity | null,
  b: FileIdentity | null,
): boolean => {
  if (a === null || b === null) {
    return false;
  }
  if (a.dev !== b.dev || a.birthtimeMs !== b.birthtimeMs) {
    return true;
  }
  return a.ino !== 0n && b.ino !== 0n && a.ino !== b.ino;
};

export const readPointerIdentityState = (
  filePath: string,
): FileIdentityState<PointerFileIdentity> => {
  try {
    const stat = NodeFS.statSync(filePath, { bigint: true });
    return {
      kind: "present",
      id: {
        dev: stat.dev,
        ino: stat.ino,
        mtimeNs: stat.mtimeNs,
        size: stat.size,
      },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { kind: "missing" };
    }
    return { kind: "error" };
  }
};

export const isSamePointerIdentityState = (
  current: FileIdentityState<PointerFileIdentity>,
  expected: PointerFileIdentity | null,
): boolean => {
  if (current.kind === "error") {
    return false;
  }
  if (expected === null) {
    return current.kind === "missing";
  }
  return (
    current.kind === "present" &&
    current.id.dev === expected.dev &&
    current.id.ino === expected.ino &&
    current.id.mtimeNs === expected.mtimeNs &&
    current.id.size === expected.size
  );
};

export const pathExistsOrErrorFast = (filePath: string): boolean => {
  try {
    NodeFS.statSync(filePath);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT";
  }
};

export const chmodQuiet = (filePath: string, mode: number) => {
  try {
    NodeFS.chmodSync(filePath, mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      throw error;
    }
  }
};

export const unlinkQuiet = (
  filePath: string,
  unlinkSync: typeof NodeFS.unlinkSync = NodeFS.unlinkSync,
) => {
  try {
    unlinkSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      throw error;
    }
  }
};

const isFileLockBusyError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" && FILE_LOCK_BUSY_CODES.has(code);
};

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

export const isSqliteCorruptionError = (cause: unknown): boolean => {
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

export const createSqliteCorruptionError = (detail: string): Error & { errcode: number } => {
  const error = new Error(`database disk image is malformed: ${detail}`) as Error & {
    errcode: number;
  };
  error.errcode = 11;
  return error;
};

export const verifyDatabaseIntegrity = (db: NodeSqlite.DatabaseSync): void => {
  const row = db.prepare("PRAGMA integrity_check(1)").get() as
    | { readonly integrity_check?: unknown }
    | undefined;
  if (row?.integrity_check !== "ok") {
    throw createSqliteCorruptionError(String(row?.integrity_check ?? "unknown"));
  }
};

const hashFileInto = (
  hash: NodeCrypto.Hash,
  filePath: string,
): { readonly exists: boolean; readonly bytes: number } => {
  let fd: number | null = null;
  let totalBytes = 0;
  try {
    fd = NodeFS.openSync(filePath, "r");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const bytesRead = NodeFS.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) {
        break;
      }
      totalBytes += bytesRead;
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return { exists: true, bytes: totalBytes };
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { exists: false, bytes: 0 };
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
 * file and optional non-empty `-wal` companion (excluding volatile `-shm` and
 * empty 0-byte `-wal` files that SQLite creates/unlinks on connection open/close),
 * or `null` when `dbPath` does not exist.
 */
export const fingerprintDatabaseFiles = (dbPath: string): string | null => {
  if (dbPath === ":memory:") {
    return null;
  }
  const dbHash = NodeCrypto.createHash("sha256");
  const dbRes = hashFileInto(dbHash, dbPath);
  if (!dbRes.exists) {
    return null;
  }
  const walHash = NodeCrypto.createHash("sha256");
  const walRes = hashFileInto(walHash, `${dbPath}-wal`);
  const hasNonEmptyWal = walRes.exists && walRes.bytes > 0;
  return NodeCrypto.createHash("sha256")
    .update(`db:${dbHash.digest("hex")}\nwal:${hasNonEmptyWal ? walHash.digest("hex") : "none"}\n`)
    .digest("hex");
};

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

export const writeFileAtomically = (
  filePath: string,
  payload: string,
  syncDir: (dirPath: string) => void,
): void => {
  const dir = NodePath.dirname(filePath);
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${NodeCrypto.randomUUID()}.tmp`;
  let fd: number | null = null;
  try {
    fd = NodeFS.openSync(tempPath, "wx", 0o600);
    NodeFS.writeFileSync(fd, payload, "utf8");
    NodeFS.fsyncSync(fd);
    NodeFS.closeSync(fd);
    fd = null;
    NodeFS.renameSync(tempPath, filePath);
    chmodQuiet(filePath, 0o600);
    syncDir(dir);
  } catch (error) {
    if (fd !== null) {
      try {
        NodeFS.closeSync(fd);
      } catch {
        // Ignore close errors while cleaning up temp file.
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

export const generationPointerPath = (dbPath: string): string =>
  `${dbPath}${GENERATION_POINTER_SUFFIX}`;

const isValidGenerationFileName = (dbPath: string, candidate: unknown): candidate is string => {
  if (typeof candidate !== "string" || candidate.length === 0) {
    return false;
  }
  if (candidate.includes("/") || candidate.includes("\\") || candidate.includes("..")) {
    return false;
  }
  const baseName = NodePath.basename(dbPath);
  if (candidate === baseName) {
    return true;
  }
  const prefix = `${baseName}.gen.`;
  if (!candidate.startsWith(prefix)) {
    return false;
  }
  const suffix = candidate.slice(prefix.length);
  return suffix.length > 0 && SAFE_GENERATION_SUFFIX_RE.test(suffix);
};

const parseGenerationPointer = (raw: string, dbPath: string): GenerationPointer | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      candidate.version !== GENERATION_POINTER_VERSION ||
      !isValidGenerationFileName(dbPath, candidate.activeFile)
    ) {
      return null;
    }
    const retiredRaw = candidate.retiredFiles;
    const retiredFiles: Array<string> = [];
    if (retiredRaw !== undefined) {
      if (!Array.isArray(retiredRaw)) {
        return null;
      }
      for (const entry of retiredRaw) {
        if (!isValidGenerationFileName(dbPath, entry)) {
          return null;
        }
        if (entry !== candidate.activeFile && !retiredFiles.includes(entry)) {
          retiredFiles.push(entry);
        }
      }
    }
    return {
      activeFile: candidate.activeFile,
      retiredFiles: retiredFiles.slice(0, MAX_RETIRED_GENERATION_FILES),
    };
  } catch {
    return null;
  }
};

export const readGenerationState = (dbPath: string): ResolvedGenerationState => {
  if (dbPath === ":memory:") {
    return {
      activeFile: ":memory:",
      activePath: ":memory:",
      retiredFiles: [],
      pointerFileId: null,
    };
  }
  const baseName = NodePath.basename(dbPath);
  const dir = NodePath.dirname(dbPath);
  const ptrPath = generationPointerPath(dbPath);
  let raw: string;
  try {
    raw = NodeFS.readFileSync(ptrPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return {
        activeFile: baseName,
        activePath: dbPath,
        retiredFiles: [],
        pointerFileId: null,
      };
    }
    throw error;
  }
  const parsed = parseGenerationPointer(raw, dbPath);
  if (parsed === null) {
    throw new Error(`Corrupt DPoP replay generation pointer file ${ptrPath}.`);
  }
  const ptrIdentity = readPointerIdentityState(ptrPath);
  return {
    activeFile: parsed.activeFile,
    activePath: NodePath.join(dir, parsed.activeFile),
    retiredFiles: parsed.retiredFiles,
    pointerFileId: ptrIdentity.kind === "present" ? ptrIdentity.id : null,
  };
};

export const writeGenerationPointer = (
  dbPath: string,
  pointer: GenerationPointer,
  syncDir: (dirPath: string) => void,
): void => {
  const payload = `${JSON.stringify({
    version: GENERATION_POINTER_VERSION,
    activeFile: pointer.activeFile,
    retiredFiles: pointer.retiredFiles.slice(0, MAX_RETIRED_GENERATION_FILES),
  })}\n`;
  writeFileAtomically(generationPointerPath(dbPath), payload, syncDir);
};

export type QuarantineOutcome =
  | { readonly status: "quarantined"; readonly quarantinePath: string | null }
  | { readonly status: "busy"; readonly error: unknown };

export const quarantineCorruptDatabase = (
  targetPath: string,
  nowMs: number,
  syncDir: (dirPath: string) => void,
  fsOps?: QuarantineFsOps,
): QuarantineOutcome => {
  if (targetPath === ":memory:") {
    return { status: "quarantined", quarantinePath: null };
  }
  const renameSync = fsOps?.renameSync ?? NodeFS.renameSync;
  const unlinkSync = fsOps?.unlinkSync ?? NodeFS.unlinkSync;
  const quarantinePath = `${targetPath}.corrupt.${nowMs}`;
  let moved = false;
  let busyError: unknown = null;

  try {
    renameSync(targetPath, quarantinePath);
    moved = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      try {
        unlinkQuiet(targetPath, unlinkSync);
      } catch (unlinkError) {
        if (isFileLockBusyError(unlinkError) || isFileLockBusyError(error)) {
          busyError = unlinkError;
        } else {
          throw unlinkError;
        }
      }
    }
  }

  for (const companion of [`${targetPath}-wal`, `${targetPath}-shm`]) {
    try {
      unlinkQuiet(companion, unlinkSync);
    } catch (companionError) {
      if (isFileLockBusyError(companionError)) {
        busyError ??= companionError;
      } else {
        throw companionError;
      }
    }
  }

  syncDir(NodePath.dirname(targetPath));
  if (busyError !== null) {
    return { status: "busy", error: busyError };
  }
  return { status: "quarantined", quarantinePath: moved ? quarantinePath : null };
};

export const cleanupRetiredGenerationsLocked = (
  dbPath: string,
  nowMs: number,
  syncDir: (dirPath: string) => void,
  fsOps?: QuarantineFsOps,
): boolean => {
  if (dbPath === ":memory:") {
    return false;
  }
  const state = readGenerationState(dbPath);
  if (state.retiredFiles.length === 0) {
    return false;
  }
  const dir = NodePath.dirname(dbPath);
  const remaining: Array<string> = [];
  for (const fileName of state.retiredFiles) {
    if (fileName === state.activeFile) {
      continue;
    }
    const retiredPath = NodePath.join(dir, fileName);
    const anyExists =
      NodeFS.existsSync(retiredPath) ||
      NodeFS.existsSync(`${retiredPath}-wal`) ||
      NodeFS.existsSync(`${retiredPath}-shm`);
    if (!anyExists) {
      continue;
    }
    try {
      const outcome = quarantineCorruptDatabase(retiredPath, nowMs, syncDir, fsOps);
      if (outcome.status === "busy") {
        remaining.push(fileName);
      }
    } catch {
      remaining.push(fileName);
    }
  }
  if (remaining.length !== state.retiredFiles.length) {
    writeGenerationPointer(
      dbPath,
      { activeFile: state.activeFile, retiredFiles: remaining },
      syncDir,
    );
  }
  return remaining.length > 0;
};

const initializeFreshDatabaseFile = (targetPath: string): void => {
  NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true, mode: 0o700 });
  const db = new NodeSqlite.DatabaseSync(targetPath, { allowExtension: false });
  try {
    db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
    db.exec(DPOP_INIT_SQL);
    chmodQuiet(targetPath, 0o600);
    chmodQuiet(`${targetPath}-wal`, 0o600);
    chmodQuiet(`${targetPath}-shm`, 0o600);
  } finally {
    try {
      db.close();
    } catch {
      // Best-effort close after creating fresh generation DB.
    }
  }
};

export const switchToFreshGeneration = (
  dbPath: string,
  genState: ResolvedGenerationState,
  nowMs: number,
  syncDir: (dirPath: string) => void,
): void => {
  const dir = NodePath.dirname(dbPath);
  const nextFileName = `${NodePath.basename(dbPath)}.gen.${Math.trunc(nowMs)}-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const nextPath = NodePath.join(dir, nextFileName);
  initializeFreshDatabaseFile(nextPath);
  syncDir(dir);
  const retiredFiles = [
    genState.activeFile,
    ...genState.retiredFiles.filter(
      (entry) => entry !== genState.activeFile && entry !== nextFileName,
    ),
  ].slice(0, MAX_RETIRED_GENERATION_FILES);
  writeGenerationPointer(dbPath, { activeFile: nextFileName, retiredFiles }, syncDir);
};

export const recoverySentinelPath = (dbPath: string): string =>
  `${dbPath}${RECOVERY_SENTINEL_SUFFIX}`;

export const parseRecoverySentinel = (
  raw: string,
  dbPath: string,
): ParsedRecoverySentinel | null => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed !== "object" || parsed === null) {
        return null;
      }
      const candidate = parsed as Record<string, unknown>;
      if (candidate.version !== RECOVERY_SENTINEL_VERSION) {
        return null;
      }
      if (
        typeof candidate.untilMs !== "number" ||
        !Number.isSafeInteger(candidate.untilMs) ||
        candidate.untilMs <= 0
      ) {
        return null;
      }
      const state = candidate.state;
      if (state !== "pending" && state !== "quarantined") {
        return null;
      }
      const activeFileRaw = candidate.activeFile;
      let activeFile: string | null = null;
      if (activeFileRaw !== undefined && activeFileRaw !== null) {
        if (!isValidGenerationFileName(dbPath, activeFileRaw)) {
          return null;
        }
        activeFile = activeFileRaw;
      }
      const fpRaw = candidate.dbFingerprint;
      if (state === "quarantined") {
        if (fpRaw !== undefined && fpRaw !== null) {
          return null;
        }
        return { untilMs: candidate.untilMs, state, dbFingerprint: null, activeFile };
      }
      if (fpRaw === undefined || fpRaw === null) {
        return { untilMs: candidate.untilMs, state, dbFingerprint: null, activeFile };
      }
      if (typeof fpRaw !== "string" || !SHA256_HEX_RE.test(fpRaw)) {
        return null;
      }
      return { untilMs: candidate.untilMs, state, dbFingerprint: fpRaw, activeFile };
    } catch {
      return null;
    }
  }

  // Retain backward-compatible parsing for legacy bare-integer and whitespace-delimited sentinels.
  const parts = trimmed.split(/\s+/);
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
    return { untilMs, state: "legacy", dbFingerprint: null, activeFile: null };
  }
  if (stateRaw === "quarantined") {
    if (fingerprintRaw !== undefined) {
      return null;
    }
    return { untilMs, state: "quarantined", dbFingerprint: null, activeFile: null };
  }
  if (stateRaw === "pending") {
    if (fingerprintRaw === undefined) {
      return { untilMs, state: "pending", dbFingerprint: null, activeFile: null };
    }
    if (!SHA256_HEX_RE.test(fingerprintRaw)) {
      return null;
    }
    return { untilMs, state: "pending", dbFingerprint: fingerprintRaw, activeFile: null };
  }
  return null;
};

export const writeRecoverySentinel = (
  dbPath: string,
  failClosedUntilMs: number,
  state: Exclude<RecoverySentinelState, "legacy">,
  syncDir: (dirPath: string) => void,
  dbFingerprint: string | null = null,
  activeFile: string | null = null,
): void => {
  if (dbPath === ":memory:") {
    return;
  }
  const payload = `${JSON.stringify({
    version: RECOVERY_SENTINEL_VERSION,
    untilMs: Math.trunc(failClosedUntilMs),
    state,
    dbFingerprint: state === "pending" ? dbFingerprint : null,
    activeFile: activeFile ?? NodePath.basename(dbPath),
  })}\n`;
  writeFileAtomically(recoverySentinelPath(dbPath), payload, syncDir);
};

export const readExistingActiveSentinelUntilMs = (dbPath: string, nowMs: number): number => {
  if (dbPath === ":memory:") {
    return 0;
  }
  try {
    const raw = NodeFS.readFileSync(recoverySentinelPath(dbPath), "utf8");
    const parsed = parseRecoverySentinel(raw, dbPath);
    return parsed !== null && parsed.untilMs > nowMs ? parsed.untilMs : 0;
  } catch {
    return 0;
  }
};

export const probeDatabaseCorruption = (dbPath: string): "missing" | "healthy" | "corrupt" => {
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
 * removed so normal open either preserves a healthy DB or opens a fresh
 * fail-closed window for any newly corrupted generation.
 */
export const finalizeExpiredRecovery = (
  dbPath: string,
  parsed: ParsedRecoverySentinel,
  nowMs: number,
  syncDir: (dirPath: string) => void,
  fsOps?: QuarantineFsOps,
): string | null => {
  if (dbPath === ":memory:") {
    return null;
  }
  const sentinelPath = recoverySentinelPath(dbPath);
  const sentinelDir = NodePath.dirname(sentinelPath);
  const genState = readGenerationState(dbPath);
  const targetFile = parsed.activeFile ?? NodePath.basename(dbPath);
  let quarantinePath: string | null = null;

  if (
    parsed.state === "pending" &&
    parsed.dbFingerprint !== null &&
    targetFile === genState.activeFile
  ) {
    const currentFingerprint = fingerprintDatabaseFiles(genState.activePath);
    if (currentFingerprint === null) {
      const outcome = quarantineCorruptDatabase(genState.activePath, nowMs, syncDir, fsOps);
      if (outcome.status === "busy") {
        switchToFreshGeneration(dbPath, genState, nowMs, syncDir);
      }
    } else if (currentFingerprint === parsed.dbFingerprint) {
      const outcome = quarantineCorruptDatabase(genState.activePath, nowMs, syncDir, fsOps);
      if (outcome.status === "busy") {
        // On Windows (where SQLite opens without FILE_SHARE_DELETE), an idle peer
        // holding the corrupt DB open causes EBUSY/EPERM on rename and unlink.
        // Switch atomically to a fresh generation DB instead of stalling recovery.
        switchToFreshGeneration(dbPath, genState, nowMs, syncDir);
      } else {
        quarantinePath = outcome.quarantinePath;
      }
    }
  }
  unlinkQuiet(sentinelPath);
  syncDir(sentinelDir);
  cleanupRetiredGenerationsLocked(dbPath, nowMs, syncDir, fsOps);
  return quarantinePath;
};

export const readRecoverySentinel = (
  dbPath: string,
  nowMs: number,
  ttlMs: number,
  syncDir: (dirPath: string) => void,
  fsOps?: QuarantineFsOps,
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
  const parsed = parseRecoverySentinel(raw, dbPath);
  const genState = readGenerationState(dbPath);
  if (parsed !== null) {
    if (parsed.untilMs <= nowMs) {
      finalizeExpiredRecovery(dbPath, parsed, nowMs, syncDir, fsOps);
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
        const status = probeDatabaseCorruption(genState.activePath);
        if (status === "corrupt") {
          const dbFingerprint = fingerprintDatabaseFiles(genState.activePath);
          writeRecoverySentinel(
            dbPath,
            parsed.untilMs,
            dbFingerprint !== null ? "pending" : "quarantined",
            syncDir,
            dbFingerprint,
            genState.activeFile,
          );
        } else {
          writeRecoverySentinel(
            dbPath,
            parsed.untilMs,
            "quarantined",
            syncDir,
            null,
            genState.activeFile,
          );
        }
      } catch {
        // Keep enforcing the active fail-closed deadline even if upgrading fails.
      }
    }
    return parsed.untilMs;
  }
  // Corrupt sentinel file: enforce a fresh TTL window and only bind deferred
  // quarantine when the active DB is actually corrupt right now (never quarantine
  // a healthy database because of a corrupt sentinel).
  const fallbackUntilMs = nowMs + ttlMs;
  try {
    const status = probeDatabaseCorruption(genState.activePath);
    if (status === "corrupt") {
      const dbFingerprint = fingerprintDatabaseFiles(genState.activePath);
      writeRecoverySentinel(
        dbPath,
        fallbackUntilMs,
        dbFingerprint !== null ? "pending" : "quarantined",
        syncDir,
        dbFingerprint,
        genState.activeFile,
      );
    } else {
      writeRecoverySentinel(
        dbPath,
        fallbackUntilMs,
        "quarantined",
        syncDir,
        null,
        genState.activeFile,
      );
    }
  } catch {
    // Keep the in-memory fail-closed deadline even if probing or rewriting fails.
  }
  return fallbackUntilMs;
};

export const recoveryLockPath = (dbPath: string): string => `${dbPath}${RECOVERY_LOCK_SUFFIX}`;

const inProcessRecoveryGates = new Map<
  string,
  { readonly gate: Semaphore.Semaphore; pending: number }
>();

const withInProcessRecoveryGate = <A, E>(
  lockPath: string,
  use: () => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.suspend(() => {
    const key = NodePath.resolve(lockPath);
    const existing = inProcessRecoveryGates.get(key);
    const entry = existing ?? { gate: Semaphore.makeUnsafe(1), pending: 0 };
    if (existing === undefined) {
      inProcessRecoveryGates.set(key, entry);
    }
    entry.pending += 1;
    return entry.gate
      .withPermits(1)(use())
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            entry.pending -= 1;
            if (entry.pending === 0 && inProcessRecoveryGates.get(key) === entry) {
              inProcessRecoveryGates.delete(key);
            }
          }),
        ),
      );
  });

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

const releaseOsRecoveryLock = (lockDb: NodeSqlite.DatabaseSync): void => {
  try {
    lockDb.exec("ROLLBACK;");
  } catch {
    // Ignore rollback errors if exclusive lock was never acquired or already ended.
  }
  try {
    lockDb.close();
  } catch {
    // Best-effort close; never mask primary operation result.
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
): Effect.Effect<A, E> => {
  const lockPath = recoveryLockPath(dbPath);
  // @effect-diagnostics-next-line globalDate:off -- lock timeout uses wall time, not TestClock.
  const deadlineMs = Date.now() + timeoutMs;

  return withInProcessRecoveryGate(lockPath, () =>
    Effect.acquireUseRelease(
      Effect.try({
        try: () => openRecoveryLockDb(lockPath),
        catch: mapError,
      }),
      (lockDb) =>
        Effect.gen(function* () {
          for (;;) {
            const acquired = yield* Effect.try({
              try: () => {
                try {
                  lockDb.exec("BEGIN EXCLUSIVE;");
                  return true;
                } catch (cause) {
                  if (isSqliteLockContentionError(cause)) {
                    return false;
                  }
                  throw cause;
                }
              },
              catch: mapError,
            });
            if (acquired) {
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
        }),
      (lockDb) => Effect.sync(() => releaseOsRecoveryLock(lockDb)),
    ),
  );
};
