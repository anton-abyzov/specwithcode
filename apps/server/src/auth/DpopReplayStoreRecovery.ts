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

export {
  RECOVERY_LOCK_SUFFIX,
  isSqliteLockContentionError,
  recoveryLockPath,
  releaseOsRecoveryLockRef,
  retainOsRecoveryLockRef,
  withOsRecoveryLock,
  withOsRecoverySharedLock,
} from "./DpopReplayStoreOsLock.ts";

export const RECOVERY_SENTINEL_SUFFIX = ".recovery-until";
export const GENERATION_POINTER_SUFFIX = ".generation";
export const GENERATION_POINTER_BACKUP_SUFFIX = ".generation.bak";
const GENERATIONS_DIR_SUFFIX = ".generations";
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

export type RecoverySentinelState = "pending" | "quarantined" | "legacy" | "pointer_corrupt";

export interface ParsedRecoverySentinel {
  readonly untilMs: number;
  readonly state: RecoverySentinelState;
  readonly dbFingerprint: string | null;
  readonly dbFileId: FileIdentity | null;
  readonly activeFile: string | null;
}

export class CorruptGenerationPointerError extends Error {
  constructor(ptrPath: string) {
    super(`Corrupt DPoP replay generation pointer file ${ptrPath}.`);
    this.name = "CorruptGenerationPointerError";
  }
}

export const isCorruptGenerationPointerError = (
  cause: unknown,
): cause is CorruptGenerationPointerError => cause instanceof CorruptGenerationPointerError;

export class MissingGenerationDatabaseError extends Error {
  constructor(ptrPath: string, activePath: string) {
    super(
      `DPoP replay generation pointer ${ptrPath} references missing database file ${activePath}.`,
    );
    this.name = "MissingGenerationDatabaseError";
  }
}

export const isMissingGenerationDatabaseError = (
  cause: unknown,
): cause is MissingGenerationDatabaseError => cause instanceof MissingGenerationDatabaseError;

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

const SQLITE_MAGIC_HEADER = Buffer.from("SQLite format 3\0", "ascii");

const hasSqliteMagicHeader = (filePath: string): boolean => {
  let fd: number | null = null;
  try {
    fd = NodeFS.openSync(filePath, "r");
    const header = Buffer.allocUnsafe(SQLITE_MAGIC_HEADER.length);
    const bytesRead = NodeFS.readSync(fd, header, 0, header.length, 0);
    return bytesRead === SQLITE_MAGIC_HEADER.length && header.equals(SQLITE_MAGIC_HEADER);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        NodeFS.closeSync(fd);
      } catch {
        // Ignore close errors.
      }
    }
  }
};

const hasWalOrShmCompanion = (dbPath: string): boolean => {
  try {
    if (NodeFS.statSync(`${dbPath}-wal`).size > 0) {
      return true;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      return true;
    }
  }
  try {
    NodeFS.statSync(`${dbPath}-shm`);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT";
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

export interface CorruptDatabaseBinding {
  readonly fingerprint: string | null;
  readonly fileId: FileIdentity | null;
}

/**
 * Captures the domain-separated SHA-256 fingerprint of `dbPath` (+ optional
 * non-empty `-wal`) together with `dbPath`'s file identity from the same open
 * descriptor whenever `dbPath` has a valid SQLite header and WAL/SHM activity
 * was observed before or after hashing. Checking WAL/SHM before hashing the
 * main file eliminates the race where a closing peer auto-checkpoints `-wal`
 * into `dbPath` and removes `-wal`/`-shm` mid-capture.
 */
export const captureCorruptDatabaseBinding = (
  dbPath: string,
  hooks?: {
    readonly onAfterMainDbHash?: () => void;
  },
): CorruptDatabaseBinding => {
  if (dbPath === ":memory:") {
    return { fingerprint: null, fileId: null };
  }
  const hadWalOrShmBefore = hasWalOrShmCompanion(dbPath);
  const dbHash = NodeCrypto.createHash("sha256");
  let fd: number | null = null;
  let identity: FileIdentity | null = null;
  let hasMagicHeader = false;
  try {
    fd = NodeFS.openSync(dbPath, "r");
    const stat = NodeFS.fstatSync(fd, { bigint: true });
    identity = {
      dev: stat.dev,
      ino: stat.ino,
      birthtimeMs: Math.trunc(Number(stat.birthtimeMs)),
    };
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const headerCapture = Buffer.alloc(SQLITE_MAGIC_HEADER.length);
    let headerCaptured = 0;
    for (;;) {
      const bytesRead = NodeFS.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) {
        break;
      }
      if (headerCaptured < SQLITE_MAGIC_HEADER.length) {
        const needed = Math.min(bytesRead, SQLITE_MAGIC_HEADER.length - headerCaptured);
        buffer.copy(headerCapture, headerCaptured, 0, needed);
        headerCaptured += needed;
      }
      dbHash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    hasMagicHeader =
      headerCaptured === SQLITE_MAGIC_HEADER.length && headerCapture.equals(SQLITE_MAGIC_HEADER);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { fingerprint: null, fileId: null };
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
  hooks?.onAfterMainDbHash?.();
  const walHash = NodeCrypto.createHash("sha256");
  const walRes = hashFileInto(walHash, `${dbPath}-wal`);
  const hasNonEmptyWal = walRes.exists && walRes.bytes > 0;
  const hasWalOrShmAfter = hasNonEmptyWal || hasWalOrShmCompanion(dbPath);
  const fingerprint = NodeCrypto.createHash("sha256")
    .update(`db:${dbHash.digest("hex")}\nwal:${hasNonEmptyWal ? walHash.digest("hex") : "none"}\n`)
    .digest("hex");
  return {
    fingerprint,
    fileId: hasMagicHeader && (hadWalOrShmBefore || hasWalOrShmAfter) ? identity : null,
  };
};

/**
 * Computes a domain-separated SHA-256 fingerprint of the on-disk SQLite main
 * file and optional non-empty `-wal` companion (excluding volatile `-shm` and
 * empty 0-byte `-wal` files that SQLite creates/unlinks on connection open/close),
 * or `null` when `dbPath` does not exist.
 */
export const fingerprintDatabaseFiles = (dbPath: string): string | null =>
  captureCorruptDatabaseBinding(dbPath).fingerprint;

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

export const generationPointerBackupPath = (dbPath: string): string =>
  `${dbPath}${GENERATION_POINTER_BACKUP_SUFFIX}`;

export const generationsDirPath = (dbPath: string): string => `${dbPath}${GENERATIONS_DIR_SUFFIX}`;

export const resolveGenerationFilePath = (dbPath: string, fileName: string): string => {
  if (dbPath === ":memory:") {
    return ":memory:";
  }
  return fileName === NodePath.basename(dbPath)
    ? dbPath
    : NodePath.join(generationsDirPath(dbPath), fileName);
};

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
  if (
    suffix.length === 0 ||
    !SAFE_GENERATION_SUFFIX_RE.test(suffix) ||
    suffix.endsWith("-wal") ||
    suffix.endsWith("-shm") ||
    suffix.endsWith("-journal") ||
    suffix.includes(".corrupt.")
  ) {
    return false;
  }
  return true;
};

const listSwitchedGenerationDbFiles = (dbPath: string): Array<string> => {
  if (dbPath === ":memory:") {
    return [];
  }
  const baseName = NodePath.basename(dbPath);
  let entries: Array<string>;
  try {
    entries = NodeFS.readdirSync(generationsDirPath(dbPath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return [];
    }
    throw error;
  }
  return entries.filter((entry) => entry !== baseName && isValidGenerationFileName(dbPath, entry));
};

const listGenerationDbFiles = (dbPath: string): Array<string> => {
  if (dbPath === ":memory:") {
    return [];
  }
  const files: Array<string> = [];
  if (NodeFS.existsSync(dbPath)) {
    files.push(NodePath.basename(dbPath));
  }
  files.push(...listSwitchedGenerationDbFiles(dbPath));
  return files;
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

export const hasGenerationSwitchEvidence = (dbPath: string): boolean => {
  if (dbPath === ":memory:") {
    return false;
  }
  if (pathExistsOrErrorFast(generationPointerBackupPath(dbPath))) {
    return true;
  }
  return listSwitchedGenerationDbFiles(dbPath).length > 0;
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
  const ptrPath = generationPointerPath(dbPath);
  let raw: string;
  try {
    raw = NodeFS.readFileSync(ptrPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      if (hasGenerationSwitchEvidence(dbPath)) {
        throw new CorruptGenerationPointerError(ptrPath);
      }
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
    throw new CorruptGenerationPointerError(ptrPath);
  }
  const activePath = resolveGenerationFilePath(dbPath, parsed.activeFile);
  try {
    NodeFS.statSync(activePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      throw new MissingGenerationDatabaseError(ptrPath, activePath);
    }
    throw error;
  }
  const ptrIdentity = readPointerIdentityState(ptrPath);
  return {
    activeFile: parsed.activeFile,
    activePath,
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
  writeFileAtomically(generationPointerBackupPath(dbPath), payload, syncDir);
};

/**
 * Reads the current generation state under the exclusive recovery lock. If
 * `.generation` is malformed, attempts an unambiguous replay-safe repair from
 * `.generation.bak` (only when `.generation.bak`'s active file exists and no
 * unaccounted `.gen.*` file is present in `${dbPath}.generations`). Returns
 * `null` when the pointer cannot be safely repaired or its published target DB
 * is missing, forcing a bounded fail-closed TTL window.
 */
export const tryReadOrHealGenerationStateLocked = (
  dbPath: string,
  syncDir: (dirPath: string) => void,
): ResolvedGenerationState | null => {
  try {
    return readGenerationState(dbPath);
  } catch (error) {
    if (isMissingGenerationDatabaseError(error)) {
      return null;
    }
    if (!isCorruptGenerationPointerError(error)) {
      throw error;
    }
  }
  const baseName = NodePath.basename(dbPath);
  const bakPath = generationPointerBackupPath(dbPath);
  let bakRaw: string;
  try {
    bakRaw = NodeFS.readFileSync(bakPath, "utf8");
  } catch {
    return null;
  }
  const parsedBak = parseGenerationPointer(bakRaw, dbPath);
  if (parsedBak === null) {
    return null;
  }
  const activePath = resolveGenerationFilePath(dbPath, parsedBak.activeFile);
  if (!NodeFS.existsSync(activePath)) {
    return null;
  }
  const knownFiles = new Set<string>([baseName, parsedBak.activeFile, ...parsedBak.retiredFiles]);
  const diskGenFiles = listGenerationDbFiles(dbPath);
  for (const diskFile of diskGenFiles) {
    if (!knownFiles.has(diskFile)) {
      return null;
    }
  }
  writeGenerationPointer(dbPath, parsedBak, syncDir);
  return readGenerationState(dbPath);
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
  const state = tryReadOrHealGenerationStateLocked(dbPath, syncDir);
  if (state === null || state.retiredFiles.length === 0) {
    return false;
  }
  const remaining: Array<string> = [];
  for (const fileName of state.retiredFiles) {
    if (fileName === state.activeFile) {
      continue;
    }
    const retiredPath = resolveGenerationFilePath(dbPath, fileName);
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
  options?: { readonly retirePreviousActive?: boolean },
): void => {
  const dir = NodePath.dirname(dbPath);
  const genDir = generationsDirPath(dbPath);
  const nextFileName = `${NodePath.basename(dbPath)}.gen.${Math.trunc(nowMs)}-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const nextPath = resolveGenerationFilePath(dbPath, nextFileName);
  initializeFreshDatabaseFile(nextPath);
  chmodQuiet(genDir, 0o700);
  syncDir(genDir);
  syncDir(dir);
  const retirePreviousActive = options?.retirePreviousActive ?? true;
  const previousRetired = genState.retiredFiles.filter(
    (entry) => entry !== genState.activeFile && entry !== nextFileName,
  );
  const retiredFiles = (
    retirePreviousActive ? [genState.activeFile, ...previousRetired] : previousRetired
  ).slice(0, MAX_RETIRED_GENERATION_FILES);
  writeGenerationPointer(dbPath, { activeFile: nextFileName, retiredFiles }, syncDir);
};

const quarantinePointerFileQuiet = (
  filePath: string,
  nowMs: number,
  fsOps?: QuarantineFsOps,
): void => {
  const renameSync = fsOps?.renameSync ?? NodeFS.renameSync;
  const unlinkSync = fsOps?.unlinkSync ?? NodeFS.unlinkSync;
  try {
    renameSync(filePath, `${filePath}.corrupt.${Math.trunc(nowMs)}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      try {
        unlinkQuiet(filePath, unlinkSync);
      } catch {
        // Best-effort cleanup of corrupt pointer metadata.
      }
    }
  }
};

/**
 * Completes bounded recovery for an irrecoverably corrupt `.generation` pointer
 * once the full fail-closed TTL window has elapsed (so every prior replay marker
 * has expired). Quarantines corrupt pointer files and any existing generation
 * DBs; if an older generation DB is still locked on Windows, switches cleanly
 * to a brand-new generation DB and rewrites `.generation` + `.generation.bak`.
 */
export const finalizeCorruptPointerRecoveryLocked = (
  dbPath: string,
  nowMs: number,
  syncDir: (dirPath: string) => void,
  fsOps?: QuarantineFsOps,
): void => {
  if (dbPath === ":memory:") {
    return;
  }
  const dir = NodePath.dirname(dbPath);
  quarantinePointerFileQuiet(generationPointerPath(dbPath), nowMs, fsOps);
  quarantinePointerFileQuiet(generationPointerBackupPath(dbPath), nowMs, fsOps);

  const existingFiles = listGenerationDbFiles(dbPath);
  const busyFiles: Array<string> = [];
  for (const fileName of existingFiles) {
    const filePath = resolveGenerationFilePath(dbPath, fileName);
    const outcome = quarantineCorruptDatabase(filePath, nowMs, syncDir, fsOps);
    if (outcome.status === "busy") {
      busyFiles.push(fileName);
    }
  }
  if (busyFiles.length > 0) {
    const genDir = generationsDirPath(dbPath);
    const nextFileName = `${NodePath.basename(dbPath)}.gen.${Math.trunc(nowMs)}-${NodeCrypto.randomUUID().slice(0, 8)}`;
    initializeFreshDatabaseFile(resolveGenerationFilePath(dbPath, nextFileName));
    chmodQuiet(genDir, 0o700);
    syncDir(genDir);
    syncDir(dir);
    writeGenerationPointer(
      dbPath,
      {
        activeFile: nextFileName,
        retiredFiles: busyFiles.slice(0, MAX_RETIRED_GENERATION_FILES),
      },
      syncDir,
    );
  } else {
    syncDir(dir);
  }
};

export const recoverySentinelPath = (dbPath: string): string =>
  `${dbPath}${RECOVERY_SENTINEL_SUFFIX}`;

const DECIMAL_BIGINT_RE = /^\d+$/;

const serializeFileIdentity = (
  id: FileIdentity | null,
): { readonly dev: string; readonly ino: string; readonly birthtimeMs: number } | null =>
  id === null
    ? null
    : {
        dev: id.dev.toString(),
        ino: id.ino.toString(),
        birthtimeMs: id.birthtimeMs,
      };

const parseFileIdentity = (raw: unknown): FileIdentity | null | undefined => {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "object") {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.dev !== "string" ||
    !DECIMAL_BIGINT_RE.test(obj.dev) ||
    typeof obj.ino !== "string" ||
    !DECIMAL_BIGINT_RE.test(obj.ino) ||
    typeof obj.birthtimeMs !== "number" ||
    !Number.isFinite(obj.birthtimeMs)
  ) {
    return undefined;
  }
  return {
    dev: BigInt(obj.dev),
    ino: BigInt(obj.ino),
    birthtimeMs: obj.birthtimeMs,
  };
};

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
      if (state !== "pending" && state !== "quarantined" && state !== "pointer_corrupt") {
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
      const dbFileId = parseFileIdentity(candidate.dbFileId);
      if (dbFileId === undefined) {
        return null;
      }
      const fpRaw = candidate.dbFingerprint;
      if (state === "quarantined" || state === "pointer_corrupt") {
        if (fpRaw !== undefined && fpRaw !== null) {
          return null;
        }
        return {
          untilMs: candidate.untilMs,
          state,
          dbFingerprint: null,
          dbFileId: null,
          activeFile,
        };
      }
      if (fpRaw === undefined || fpRaw === null) {
        return {
          untilMs: candidate.untilMs,
          state,
          dbFingerprint: null,
          dbFileId,
          activeFile,
        };
      }
      if (typeof fpRaw !== "string" || !SHA256_HEX_RE.test(fpRaw)) {
        return null;
      }
      return {
        untilMs: candidate.untilMs,
        state,
        dbFingerprint: fpRaw,
        dbFileId,
        activeFile,
      };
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
    return { untilMs, state: "legacy", dbFingerprint: null, dbFileId: null, activeFile: null };
  }
  if (stateRaw === "quarantined") {
    if (fingerprintRaw !== undefined) {
      return null;
    }
    return {
      untilMs,
      state: "quarantined",
      dbFingerprint: null,
      dbFileId: null,
      activeFile: null,
    };
  }
  if (stateRaw === "pending") {
    if (fingerprintRaw === undefined) {
      return {
        untilMs,
        state: "pending",
        dbFingerprint: null,
        dbFileId: null,
        activeFile: null,
      };
    }
    if (!SHA256_HEX_RE.test(fingerprintRaw)) {
      return null;
    }
    return {
      untilMs,
      state: "pending",
      dbFingerprint: fingerprintRaw,
      dbFileId: null,
      activeFile: null,
    };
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
  dbFileId: FileIdentity | null = null,
): void => {
  if (dbPath === ":memory:") {
    return;
  }
  const payload = `${JSON.stringify({
    version: RECOVERY_SENTINEL_VERSION,
    untilMs: Math.trunc(failClosedUntilMs),
    state,
    dbFingerprint: state === "pending" ? dbFingerprint : null,
    dbFileId: state === "pending" ? serializeFileIdentity(dbFileId) : null,
    activeFile: state === "pointer_corrupt" ? null : (activeFile ?? NodePath.basename(dbPath)),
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
 * Only quarantines `dbPath` when an expired `pending` sentinel matches the
 * on-disk file (either by SHA-256 fingerprint or, if a last-peer WAL checkpoint
 * rewrote the main DB file in place, by matching file identity while still
 * failing SQLite integrity verification), or when `state === "pointer_corrupt"`
 * requires resetting irrecoverably malformed generation metadata after TTL.
 * An explicit `quarantined` sentinel, a replacement DB with a different file
 * identity, or an in-place repaired healthy DB is never quarantined.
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
  if (parsed.state === "pointer_corrupt") {
    finalizeCorruptPointerRecoveryLocked(dbPath, nowMs, syncDir, fsOps);
    unlinkQuiet(sentinelPath);
    syncDir(sentinelDir);
    return null;
  }
  const genState = tryReadOrHealGenerationStateLocked(dbPath, syncDir);
  if (genState === null) {
    finalizeCorruptPointerRecoveryLocked(dbPath, nowMs, syncDir, fsOps);
    unlinkQuiet(sentinelPath);
    syncDir(sentinelDir);
    return null;
  }
  const targetFile = parsed.activeFile ?? NodePath.basename(dbPath);
  let quarantinePath: string | null = null;

  if (
    parsed.state === "pending" &&
    parsed.dbFingerprint !== null &&
    targetFile === genState.activeFile
  ) {
    const currentFingerprint = fingerprintDatabaseFiles(genState.activePath);
    let shouldQuarantine = false;
    if (currentFingerprint === null || currentFingerprint === parsed.dbFingerprint) {
      shouldQuarantine = true;
    } else if (parsed.dbFileId !== null) {
      const currentFileId = readFileIdentity(genState.activePath);
      if (
        hasSqliteMagicHeader(genState.activePath) &&
        currentFileId !== null &&
        !isDifferentFileIdentity(parsed.dbFileId, currentFileId) &&
        probeDatabaseCorruption(genState.activePath) === "corrupt"
      ) {
        // Closing the last peer connection can checkpoint a non-empty WAL into
        // the main DB file in place, mutating its SHA-256 while preserving file
        // identity and leaving corruption on unrelated pages intact.
        shouldQuarantine = true;
      }
    }
    if (shouldQuarantine) {
      const outcome = quarantineCorruptDatabase(genState.activePath, nowMs, syncDir, fsOps);
      if (outcome.status === "busy") {
        // On Windows (where SQLite opens without FILE_SHARE_DELETE), an idle peer
        // holding the corrupt DB open causes EBUSY/EPERM on rename and unlink.
        // Switch atomically to a fresh generation DB instead of stalling recovery.
        switchToFreshGeneration(dbPath, genState, nowMs, syncDir);
      } else {
        quarantinePath = outcome.quarantinePath;
        if (genState.pointerFileId !== null) {
          // A generation pointer is active, so leaving `.generation` and
          // `.generation.bak` aimed at the quarantined file would trip
          // `MissingGenerationDatabaseError` on the immediate reopen and start
          // a second full fail-closed window. Publish a fresh generation DB
          // atomically before clearing the expired sentinel.
          switchToFreshGeneration(dbPath, genState, nowMs, syncDir, {
            retirePreviousActive: false,
          });
        }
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
  let raw: string | null = null;
  try {
    raw = NodeFS.readFileSync(sentinelPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      throw error;
    }
  }
  const genState = tryReadOrHealGenerationStateLocked(dbPath, syncDir);
  if (genState === null) {
    const parsed = raw !== null ? parseRecoverySentinel(raw, dbPath) : null;
    if (parsed !== null && parsed.untilMs <= nowMs) {
      finalizeCorruptPointerRecoveryLocked(dbPath, nowMs, syncDir, fsOps);
      unlinkQuiet(sentinelPath);
      syncDir(NodePath.dirname(sentinelPath));
      return 0;
    }
    const untilMs = parsed !== null && parsed.untilMs > nowMs ? parsed.untilMs : nowMs + ttlMs;
    if (parsed === null || parsed.state !== "pointer_corrupt") {
      try {
        writeRecoverySentinel(dbPath, untilMs, "pointer_corrupt", syncDir, null, null, null);
      } catch {
        // Keep enforcing the fail-closed deadline even if rewriting fails.
      }
    }
    return untilMs;
  }
  if (raw === null) {
    return 0;
  }
  const parsed = parseRecoverySentinel(raw, dbPath);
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
          const binding = captureCorruptDatabaseBinding(genState.activePath);
          writeRecoverySentinel(
            dbPath,
            parsed.untilMs,
            binding.fingerprint !== null ? "pending" : "quarantined",
            syncDir,
            binding.fingerprint,
            genState.activeFile,
            binding.fileId,
          );
        } else {
          writeRecoverySentinel(
            dbPath,
            parsed.untilMs,
            "quarantined",
            syncDir,
            null,
            genState.activeFile,
            null,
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
      const binding = captureCorruptDatabaseBinding(genState.activePath);
      writeRecoverySentinel(
        dbPath,
        fallbackUntilMs,
        binding.fingerprint !== null ? "pending" : "quarantined",
        syncDir,
        binding.fingerprint,
        genState.activeFile,
        binding.fileId,
      );
    } else {
      writeRecoverySentinel(
        dbPath,
        fallbackUntilMs,
        "quarantined",
        syncDir,
        null,
        genState.activeFile,
        null,
      );
    }
  } catch {
    // Keep the in-memory fail-closed deadline even if probing or rewriting fails.
  }
  return fallbackUntilMs;
};
