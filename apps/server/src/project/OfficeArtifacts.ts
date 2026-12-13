// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- Artifact files and cross-process lockfiles use node:fs directly.
/**
 * Office artifacts on disk. A sheet is one JSON file in the project's
 * `.specweave/artifacts/` folder. The server builds every path from a checked
 * name, so a caller never supplies one, and a file is only read or written by
 * a path from the project's real root that holds no link.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  OFFICE_ARTIFACTS_DIR,
  SHEET_ARTIFACT_SUFFIX,
  SHEET_LIMITS,
  SHEET_NAME_PATTERN,
  type SheetDocument,
  mergeSheetInput,
  parseSheetDocument,
  serializeSheetDocument,
  NEW_FILE_REVISION,
  sheetContentRevision,
  sheetSlug,
  validateSheetDocument,
} from "@specweave-studio/shared/officeSheet";

import { ProjectLibraryProblem } from "./ProjectLibrary.ts";
import { openInside } from "./ThreadReports.ts";

export interface SavedSheet {
  readonly name: string;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly document: SheetDocument;
  readonly revision: string;
  readonly created: boolean;
}

function invalid(message: string): ProjectLibraryProblem {
  return new ProjectLibraryProblem("invalid", message);
}

function checkedName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const stem = trimmed.endsWith(SHEET_ARTIFACT_SUFFIX)
    ? trimmed.slice(0, -SHEET_ARTIFACT_SUFFIX.length)
    : trimmed;
  if (!SHEET_NAME_PATTERN.test(stem)) {
    throw invalid(
      "A sheet name is lower-case letters, digits and dashes, up to 60 characters, such as q3-budget.",
    );
  }
  return stem;
}

function relativePathOf(name: string): string {
  return `${OFFICE_ARTIFACTS_DIR}/${name}${SHEET_ARTIFACT_SUFFIX}`;
}

/** A folder of the project that is a real directory, with no link in its path. */
async function plainDirectory(realRoot: string, relative: string): Promise<boolean> {
  let current = realRoot;
  for (const part of relative.split("/")) {
    current = NodePath.join(current, part);
    const stat = await NodeFSP.lstat(current).catch(() => null);
    if (stat === null || !stat.isDirectory() || stat.isSymbolicLink()) return false;
  }
  return true;
}

async function artifactsRoot(workspaceRoot: string, create: boolean): Promise<string> {
  const realRoot = await NodeFSP.realpath(NodePath.resolve(workspaceRoot));
  if (!(await plainDirectory(realRoot, ".specweave"))) {
    throw new ProjectLibraryProblem(
      "not_specweave",
      "This project has no .specweave folder. Run specweave init in it to save sheets.",
    );
  }
  if (create) {
    await NodeFSP.mkdir(NodePath.join(realRoot, ...OFFICE_ARTIFACTS_DIR.split("/")), {
      recursive: true,
    }).catch(() => undefined);
  }
  if (!(await plainDirectory(realRoot, OFFICE_ARTIFACTS_DIR))) {
    throw invalid(
      create
        ? `${OFFICE_ARTIFACTS_DIR} leads outside the project.`
        : "This project has no saved sheets yet.",
    );
  }
  return realRoot;
}

async function readFrom(
  realRoot: string,
  name: string,
): Promise<{ readonly document: SheetDocument; readonly revision: string } | null> {
  const relativePath = relativePathOf(name);
  const exists = await NodeFSP.lstat(NodePath.join(realRoot, ...relativePath.split("/"))).catch(
    () => null,
  );
  if (exists === null) return null;
  const reader = await openInside(realRoot, relativePath, NodeFS.constants.O_RDONLY);
  try {
    const stat = await reader.stat();
    if (stat.size > SHEET_LIMITS.bytes) {
      throw invalid(`${relativePath} is over the ${SHEET_LIMITS.bytes / (1024 * 1024)} MB limit.`);
    }
    const raw = await reader.readFile("utf8");
    // A byte order mark is not part of the JSON; the revision ignores it too.
    const parsed = parseSheetDocument(raw.replace(/^\uFEFF+/, ""));
    if (!parsed.ok) throw invalid(`${relativePath} is not a valid sheet: ${parsed.error}`);
    return { document: parsed.document, revision: sheetContentRevision(raw) };
  } finally {
    await reader.close().catch(() => undefined);
  }
}

export async function readSheetArtifact(workspaceRoot: string, name: string): Promise<SavedSheet> {
  const stem = checkedName(name);
  const realRoot = await artifactsRoot(workspaceRoot, false);
  const loaded = await readFrom(realRoot, stem);
  if (loaded === null) {
    throw invalid(`No sheet named ${stem} in this project.`);
  }
  const relativePath = relativePathOf(stem);
  return {
    name: stem,
    relativePath,
    absolutePath: NodePath.join(NodePath.resolve(workspaceRoot), ...relativePath.split("/")),
    document: loaded.document,
    revision: loaded.revision,
    created: false,
  };
}

const writesInFlight = new Map<string, Promise<void>>();
const LOCK_TIMEOUT_MS = 4_000;

function canonicalStemIfExact(rawStem: string): string | null {
  try {
    const normalized = checkedName(rawStem);
    return normalized === rawStem ? normalized : null;
  } catch {
    return null;
  }
}

export async function resolveSheetLockIdentity(targetAbsolutePath: string): Promise<string> {
  const parentDir = NodePath.dirname(targetAbsolutePath);
  await NodeFSP.mkdir(parentDir, { recursive: true });
  const realParent = await NodeFSP.realpath(parentDir);
  // Lowercase the lock identity (never the file path itself) so case aliases on
  // case-insensitive filesystems share one lock without rewriting distinct names
  // on case-sensitive volumes.
  return NodePath.join(realParent, NodePath.basename(targetAbsolutePath)).toLowerCase();
}

function isSqliteLockBusyError(error: unknown): boolean {
  const err = error as {
    readonly errcode?: number;
    readonly code?: string;
    readonly message?: string;
  } | null;
  if (err?.errcode === 5 || err?.errcode === 6) return true;
  const msg = (err?.message ?? "").toLowerCase();
  return msg.includes("database is locked") || msg.includes("database is busy");
}

function isWindowsHost(): boolean {
  return HostProcessPlatform.defaultValue() === "win32";
}

function resolveWindowsPowerShellCandidates(): readonly string[] {
  const candidates: string[] = [];
  for (const root of [process.env.SystemRoot, process.env.windir, "C:\\Windows"]) {
    if (typeof root !== "string") continue;
    const trimmedRoot = root.trim();
    if (!/^[A-Za-z]:\\/.test(trimmedRoot)) continue;
    const candidate = NodePath.win32.join(
      trimmedRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    if (candidates.includes(candidate)) continue;
    try {
      const stat = NodeFS.lstatSync(candidate);
      if (!stat.isSymbolicLink() && stat.isFile()) {
        candidates.push(candidate);
      }
    } catch {
      // Skip missing or unreadable candidate
    }
  }
  return candidates;
}

let cachedWindowsLockDir: string | null = null;

/**
 * Return the single host-wide lock directory shared by all writers on this
 * machine, independent of `TMPDIR`, `HOME`, `ProgramData`, `PATH`, and OS user
 * profile. On Windows, resolves `FOLDERID_ProgramData` (`CommonApplicationData`)
 * from the OS shell API once per process and fails explicitly if unavailable.
 */
function sheetLockDirectory(): string {
  if (isWindowsHost()) {
    if (cachedWindowsLockDir !== null) {
      return cachedWindowsLockDir;
    }
    let lastError: unknown = null;
    for (const executable of resolveWindowsPowerShellCandidates()) {
      try {
        const programData = NodeChildProcess.execFileSync(
          executable,
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Environment]::GetFolderPath('CommonApplicationData')",
          ],
          { encoding: "utf8", timeout: 5000, windowsHide: true },
        ).trim();
        if (programData.length === 0) {
          lastError = invalid("Windows CommonApplicationData folder resolved to an empty path.");
          continue;
        }
        cachedWindowsLockDir = NodePath.win32.join(programData, "specwithcode-sheet-locks");
        return cachedWindowsLockDir;
      } catch (error: unknown) {
        lastError = error;
      }
    }
    if (lastError instanceof ProjectLibraryProblem) {
      throw lastError;
    }
    throw invalid(
      `Unable to resolve Windows shared lock directory: ${lastError === null ? "No verified Windows PowerShell executable was found." : lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }
  return "/tmp/specwithcode-sheet-locks";
}

/**
 * Resolve the single host-wide SQLite lock database path for a normalized
 * sheet lock identity. Independent of `TMPDIR`, `HOME`, and OS user profile.
 */
export function resolveSheetLockDbPath(lockIdentity: string): string {
  const lockHash = NodeCrypto.createHash("sha256").update(lockIdentity).digest("hex").slice(0, 32);
  return NodePath.join(sheetLockDirectory(), `${lockHash}.sqlite`);
}

/**
 * Publish the host-wide lock directory with its final sticky `0o1777` mode
 * before it becomes visible at `lockDir` so even a first-writer crash under a
 * restrictive umask (`0077`) never strands an owner-only `0700` directory.
 * Existing POSIX directories are verified and repaired via a no-follow file
 * descriptor so pathname swaps cannot redirect `chmod`.
 */
async function ensureLockDirectory(lockDir: string): Promise<void> {
  if (isWindowsHost()) {
    await NodeFSP.mkdir(lockDir, { recursive: true });
    const dirStat = await NodeFSP.lstat(lockDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw invalid(`Sheet lock directory ${lockDir} is not a real directory.`);
    }
    return;
  }

  try {
    const existingHandle = await NodeFSP.open(
      lockDir,
      NodeFS.constants.O_RDONLY |
        NodeFS.constants.O_DIRECTORY |
        NodeFS.constants.O_NOFOLLOW |
        NodeFS.constants.O_NONBLOCK,
    );
    try {
      const existing = await existingHandle.stat();
      if (!existing.isDirectory()) {
        throw invalid(`Sheet lock directory ${lockDir} is not a real directory.`);
      }
      if ((existing.mode & 0o1777) !== 0o1777) {
        try {
          await existingHandle.chmod(0o1777);
        } catch (chmodError: unknown) {
          const refreshed = await existingHandle.stat();
          if ((refreshed.mode & 0o1777) !== 0o1777) {
            try {
              await NodeFSP.access(
                lockDir,
                NodeFS.constants.R_OK | NodeFS.constants.W_OK | NodeFS.constants.X_OK,
              );
            } catch {
              throw invalid(
                `Sheet lock directory ${lockDir} has restrictive permissions (${(refreshed.mode & 0o7777).toString(8)}) and must be repaired by its owner: ${chmodError instanceof Error ? chmodError.message : String(chmodError)}`,
              );
            }
          }
        }
      }
      return;
    } finally {
      await existingHandle.close();
    }
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOTDIR" || code === "ELOOP") {
      throw invalid(`Sheet lock directory ${lockDir} is not a real directory.`);
    }
    if (code === "EACCES" || code === "EPERM") {
      try {
        await NodeFSP.access(
          lockDir,
          NodeFS.constants.R_OK | NodeFS.constants.W_OK | NodeFS.constants.X_OK,
        );
        return;
      } catch {
        throw invalid(
          `Sheet lock directory ${lockDir} has restrictive permissions and must be repaired by its owner: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (code !== "ENOENT") {
      throw error;
    }
  }

  const stagingDir = NodePath.join(
    NodePath.dirname(lockDir),
    `.${NodePath.basename(lockDir)}.init.${process.pid}.${NodeCrypto.randomBytes(6).toString("hex")}`,
  );
  await NodeFSP.mkdir(stagingDir, { mode: 0o1777 });
  try {
    await NodeFSP.chmod(stagingDir, 0o1777);
    await NodeFSP.rename(stagingDir, lockDir);
  } catch (error: unknown) {
    await NodeFSP.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== "EEXIST" && code !== "ENOTEMPTY" && code !== "EISDIR" && code !== "EACCES") {
      throw error;
    }
  }

  const published = await NodeFSP.lstat(lockDir);
  if (published.isSymbolicLink() || !published.isDirectory()) {
    throw invalid(`Sheet lock directory ${lockDir} is not a real directory.`);
  }
}

/**
 * Publish the SQLite lock DB with mode `0o666` before linking it at
 * `lockDbPath` via POSIX `link()` (which fails with `EEXIST` rather than
 * replacing an existing lock inode). Under a restrictive umask (`0077`) and
 * first-writer crash, the canonical lock file is never visible with `0600`.
 * Existing POSIX files are verified and repaired via a no-follow file
 * descriptor so pathname swaps cannot redirect `chmod`.
 */
async function ensureLockDbFile(lockDir: string, lockDbPath: string): Promise<void> {
  if (isWindowsHost()) {
    try {
      const existing = await NodeFSP.lstat(lockDbPath);
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw invalid(`Sheet lock file ${lockDbPath} is not a regular file.`);
      }
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw error;
      }
    }
    return;
  }

  try {
    const existingHandle = await NodeFSP.open(
      lockDbPath,
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
    );
    try {
      const existing = await existingHandle.stat();
      if (!existing.isFile()) {
        throw invalid(`Sheet lock file ${lockDbPath} is not a regular file.`);
      }
      if ((existing.mode & 0o666) !== 0o666) {
        try {
          await existingHandle.chmod(0o666);
        } catch (chmodError: unknown) {
          const refreshed = await existingHandle.stat();
          if ((refreshed.mode & 0o666) !== 0o666) {
            try {
              await NodeFSP.access(lockDbPath, NodeFS.constants.R_OK | NodeFS.constants.W_OK);
            } catch {
              throw invalid(
                `Sheet lock file ${lockDbPath} has restrictive permissions (${(refreshed.mode & 0o777).toString(8)}) and must be repaired by its owner: ${chmodError instanceof Error ? chmodError.message : String(chmodError)}`,
              );
            }
          }
        }
      }
      return;
    } finally {
      await existingHandle.close();
    }
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP") {
      throw invalid(`Sheet lock file ${lockDbPath} is not a regular file.`);
    }
    if (code === "EACCES" || code === "EPERM") {
      throw invalid(
        `Sheet lock file ${lockDbPath} has restrictive permissions and must be repaired by its owner: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (code !== "ENOENT") {
      throw error;
    }
  }

  const stagingDb = NodePath.join(
    lockDir,
    `.init.${process.pid}.${NodeCrypto.randomBytes(6).toString("hex")}.sqlite`,
  );
  const handle = await NodeFSP.open(stagingDb, "wx", 0o666);
  try {
    await handle.chmod(0o666);
    await handle.close();
    try {
      await NodeFSP.link(stagingDb, lockDbPath);
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") {
        throw error;
      }
    }
  } finally {
    await handle.close().catch(() => undefined);
    await NodeFSP.unlink(stagingDb).catch(() => undefined);
  }

  const published = await NodeFSP.lstat(lockDbPath);
  if (published.isSymbolicLink() || !published.isFile()) {
    throw invalid(`Sheet lock file ${lockDbPath} is not a regular file.`);
  }
}

/**
 * Open an already-published POSIX lock database with SQLite URI `mode=rw`
 * (without `O_CREAT`) so Linux `fs.protected_regular` does not reject another
 * account opening a world-writable lock inside the sticky `/tmp` directory.
 */
function toSqliteLockOpenTarget(lockDbPath: string): string {
  if (isWindowsHost()) {
    return lockDbPath;
  }
  const encodedPath = lockDbPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `file:${encodedPath}?mode=rw`;
}

/**
 * Acquire a crash-released kernel file lock (SQLite `BEGIN EXCLUSIVE`, backed
 * by POSIX `fcntl` / Windows `LockFileEx`) in a single host-wide lock
 * directory shared by every writer of the resolved sheet regardless of
 * `TMPDIR`, `HOME`, or OS user profile. Dead processes release locks
 * immediately without stale-file unlink races or workspace clutter.
 */
async function withKernelSheetLock<T>(
  lockIdentity: string,
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  const lockDir = sheetLockDirectory();
  await ensureLockDirectory(lockDir);
  const lockDbPath = resolveSheetLockDbPath(lockIdentity);
  await ensureLockDbFile(lockDir, lockDbPath);
  const sqliteOpenTarget = toSqliteLockOpenTarget(lockDbPath);
  const deadline = Date.now() + LOCK_TIMEOUT_MS;

  let db: NodeSqlite.DatabaseSync | null = null;
  while (true) {
    const candidate = new NodeSqlite.DatabaseSync(sqliteOpenTarget);
    try {
      candidate.exec("PRAGMA busy_timeout = 100; BEGIN EXCLUSIVE;");
      db = candidate;
      break;
    } catch (error: unknown) {
      try {
        candidate.close();
      } catch {
        // ignore close failure on busy lock
      }
      if (!isSqliteLockBusyError(error)) {
        throw error;
      }
      if (Date.now() >= deadline) {
        throw invalid(`Sheet ${label} is currently being written by another process. Try again.`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  try {
    return await run();
  } finally {
    try {
      db.exec("COMMIT;");
    } catch {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // ignore
      }
    }
    try {
      db.close();
    } catch {
      // ignore
    }
  }
}

async function oneWriteAtATime<T>(lock: string, run: () => Promise<T>): Promise<T> {
  const previous = writesInFlight.get(lock) ?? Promise.resolve();
  const current = previous.then(run);
  const settled = current.then(
    () => undefined,
    () => undefined,
  );
  writesInFlight.set(lock, settled);
  try {
    return await current;
  } finally {
    if (writesInFlight.get(lock) === settled) writesInFlight.delete(lock);
  }
}

/**
 * Save a sheet under a name, replacing the file of that name or, with merge,
 * laying the input over it. The input is untrusted and validated here.
 */
export async function writeSheetArtifact(
  workspaceRoot: string,
  input: unknown,
  options: {
    readonly name?: string | undefined;
    readonly merge?: boolean | undefined;
    readonly expectedRevision?: string | undefined;
    /** Keep a leading byte order mark the file had; the revision ignores it. */
    readonly byteOrderMark?: boolean | undefined;
  } = {},
): Promise<SavedSheet> {
  const titled =
    typeof input === "object" && input !== null && "title" in input
      ? (input as { title: unknown }).title
      : undefined;
  const stem =
    options.name !== undefined
      ? checkedName(options.name)
      : typeof titled === "string" && titled.trim().length > 0
        ? sheetSlug(titled)
        : null;
  if (stem === null) throw invalid("A sheet needs a title, or the name of the sheet to update.");
  const realRoot = await artifactsRoot(workspaceRoot, true);
  const relativePath = relativePathOf(stem);
  const target = NodePath.join(realRoot, ...relativePath.split("/"));
  const lockIdentity = await resolveSheetLockIdentity(target);
  return oneWriteAtATime(lockIdentity, () =>
    withKernelSheetLock(lockIdentity, stem, async () => {
      const createOnly = options.expectedRevision === NEW_FILE_REVISION;
      // A create-only write asks only whether the name is taken; a broken file there is
      // taken too, and is never parsed or replaced.
      if (
        createOnly &&
        (await NodeFSP.lstat(target).then(
          () => true,
          () => false,
        ))
      ) {
        throw invalid(`Conflict: sheet ${stem} already exists. Re-read the sheet and retry.`);
      }
      const before = createOnly
        ? null
        : await readFrom(realRoot, stem).catch((error: unknown) => {
            // A broken file of that name is replaced by a plain write, never merged into.
            if (options.merge === true || options.expectedRevision !== undefined) throw error;
            return null;
          });
      if (options.expectedRevision !== undefined && !createOnly) {
        if (before === null) {
          throw invalid(
            `Conflict: expected revision ${options.expectedRevision}, but sheet ${stem} does not exist yet.`,
          );
        }
        if (before.revision !== options.expectedRevision) {
          throw invalid(
            `Conflict: sheet ${stem} changed on disk (expected ${options.expectedRevision}, current ${before.revision}). Re-read the sheet and retry.`,
          );
        }
      }
      if (options.merge === true && before === null) {
        throw invalid(`No sheet named ${stem} to update.`);
      }
      const validated = validateSheetDocument(
        options.merge === true && before !== null ? mergeSheetInput(before.document, input) : input,
      );
      if (!validated.ok) throw invalid(validated.error);
      const text = serializeSheetDocument(validated.document);
      // The mark counts toward the limit, so the file stays readable.
      const written = options.byteOrderMark === true ? `\uFEFF${text}` : text;
      if (Buffer.byteLength(written, "utf8") > SHEET_LIMITS.bytes) {
        throw invalid(`The sheet is over the ${SHEET_LIMITS.bytes / (1024 * 1024)} MB limit.`);
      }
      const existing = await NodeFSP.lstat(target).catch(() => null);
      if (existing !== null && !existing.isFile()) {
        throw invalid(`${relativePath} leads outside the project.`);
      }
      // Written beside the target and renamed over it, so a reader never sees half a file.
      const temporary = `${OFFICE_ARTIFACTS_DIR}/.${stem}.${NodeCrypto.randomUUID()}.tmp`;
      const temporaryPath = NodePath.join(realRoot, ...temporary.split("/"));
      const writer = await openInside(
        realRoot,
        temporary,
        NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | NodeFS.constants.O_WRONLY,
      );
      try {
        await writer.writeFile(written, "utf8");
        await writer.sync();
      } catch (error) {
        await writer.close().catch(() => undefined);
        await NodeFSP.unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      await writer.close();
      if (createOnly) {
        await renameIfFree(temporaryPath, target, `sheet ${stem}`);
      } else {
        try {
          await NodeFSP.rename(temporaryPath, target);
        } catch (error) {
          await NodeFSP.unlink(temporaryPath).catch(() => undefined);
          throw error;
        }
      }
      return {
        name: stem,
        relativePath,
        absolutePath: NodePath.join(NodePath.resolve(workspaceRoot), ...relativePath.split("/")),
        document: validated.document,
        revision: sheetContentRevision(text),
        created: existing === null,
      };
    }),
  );
}

/**
 * Locked compare-and-set write for any `.sheet.json` file in a workspace
 * (including viewer saves through WorkspaceFileSystem). When `checkedAbsolutePath`
 * is provided by `WorkspaceFileSystem`, writes to that exact authorized path
 * instead of re-splitting `relativePath`.
 */
/**
 * Moves a fully written staging file onto `target` only while that name is free.
 * Called under the Sheet writer lock, which every app writer of a Sheet takes, so
 * no app write lands between the check and the rename; the file keeps one name,
 * is never seen half written, and a refusal removes only the staging file.
 */
async function renameIfFree(stagingPath: string, target: string, label: string): Promise<void> {
  // A name taken by anything, a dangling link included, is not free.
  const present = await NodeFSP.lstat(target).then(
    () => true,
    async (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      await NodeFSP.unlink(stagingPath).catch(() => undefined);
      throw error;
    },
  );
  if (present) {
    await NodeFSP.unlink(stagingPath).catch(() => undefined);
    throw invalid(`Conflict: ${label} already exists. Re-read it and retry.`);
  }
  await NodeFSP.rename(stagingPath, target).catch(async (error) => {
    await NodeFSP.unlink(stagingPath).catch(() => undefined);
    throw error;
  });
}

export async function writeSheetFileCompareAndSet(
  workspaceRoot: string,
  relativePath: string,
  contents: string,
  expectedRevision?: string,
  checkedAbsolutePath?: string,
  scannedRevision?: string,
): Promise<void> {
  const realRoot = await NodeFSP.realpath(workspaceRoot);
  const normalizedRel = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const createOnly = expectedRevision === NEW_FILE_REVISION;
  // A new file is placed by the name asked for, read the way this platform reads
  // paths (a backslash is a separator only on Windows), never through a link that
  // name may already be: the routing, the lock, the staging copy and the
  // destination all come from this one path, checked to be inside the project.
  const requested = createOnly ? NodePath.resolve(realRoot, relativePath) : null;
  const requestedRel =
    requested === null
      ? null
      : NodePath.relative(realRoot, requested).split(NodePath.sep).join("/");
  if (
    requestedRel !== null &&
    (requestedRel.length === 0 ||
      requestedRel === ".." ||
      requestedRel.startsWith("../") ||
      NodePath.isAbsolute(requestedRel))
  ) {
    throw invalid(`${normalizedRel} leads outside the project.`);
  }
  const target =
    requested !== null
      ? requested
      : checkedAbsolutePath !== undefined
        ? checkedAbsolutePath
        : NodePath.resolve(realRoot, ...normalizedRel.split("/"));

  if (checkedAbsolutePath === undefined && requested === null) {
    const relCheck = NodePath.relative(realRoot, target);
    if (relCheck.startsWith("..") || NodePath.isAbsolute(relCheck)) {
      throw invalid(`${normalizedRel} leads outside the project.`);
    }
  }

  // Only route through `writeSheetArtifact` when the exact resolved target path
  // matches a canonical `.specweave/artifacts/<stem>.sheet.json` file.
  const artifactsDir = NodePath.join(realRoot, ...OFFICE_ARTIFACTS_DIR.split("/"));
  if (
    NodePath.dirname(target) === artifactsDir &&
    NodePath.basename(target).endsWith(SHEET_ARTIFACT_SUFFIX)
  ) {
    const rawStem = NodePath.basename(target).slice(0, -SHEET_ARTIFACT_SUFFIX.length);
    const canonicalStem = canonicalStemIfExact(rawStem);
    if (canonicalStem !== null) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(contents.replace(/^\uFEFF+/, ""));
      } catch {
        throw invalid("Sheet contents are not valid JSON.");
      }
      await writeSheetArtifact(workspaceRoot, parsedJson, {
        name: canonicalStem,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        byteOrderMark: contents.startsWith("\uFEFF"),
      });
      return;
    }
  }

  // Non-canonical or non-artifacts `.sheet.json` file: serialize with the same
  // case-folded kernel lock identity and enforce expectedRevision. Without one,
  // the revision the caller scanned stands in, so a file swapped in since is kept.
  const requiredRevision = expectedRevision ?? scannedRevision;
  const lockIdentity = await resolveSheetLockIdentity(target);
  await oneWriteAtATime(lockIdentity, () =>
    withKernelSheetLock(lockIdentity, normalizedRel, async () => {
      // The new contents go to disk first and the revision is checked last, just
      // before the rename, so a write from outside the app has the shortest
      // possible window to land unseen.
      // A new file's staging copy is opened through the checked folder, so its
      // contents never land outside the project if a folder is swapped meanwhile,
      // and the file goes beside it under the name asked for.
      const stagingRel = `${requestedRel ?? normalizedRel}.${NodeCrypto.randomUUID()}.tmp`;
      const destination = target;
      const tempPath = createOnly
        ? NodePath.join(realRoot, ...stagingRel.split("/"))
        : `${target}.${NodeCrypto.randomUUID()}.tmp`;
      const handle = createOnly
        ? await openInside(
            realRoot,
            stagingRel,
            NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | NodeFS.constants.O_WRONLY,
          )
        : await NodeFSP.open(
            tempPath,
            NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | NodeFS.constants.O_WRONLY,
          );
      try {
        await handle.writeFile(contents, "utf8");
        await handle.sync();
      } catch (error) {
        await handle.close().catch(() => undefined);
        await NodeFSP.unlink(tempPath).catch(() => undefined);
        throw error;
      }
      await handle.close();
      if (createOnly) {
        await renameIfFree(tempPath, destination, normalizedRel);
        return;
      }
      if (requiredRevision !== undefined) {
        const currentContents = await NodeFSP.readFile(target, "utf8").catch(() => null);
        const conflict =
          currentContents === null
            ? `Conflict: expected revision ${requiredRevision}, but ${normalizedRel} does not exist.`
            : sheetContentRevision(currentContents) !== requiredRevision
              ? `Conflict: ${normalizedRel} changed on disk (expected ${requiredRevision}, current ${sheetContentRevision(currentContents)}).`
              : null;
        if (conflict !== null) {
          await NodeFSP.unlink(tempPath).catch(() => undefined);
          throw invalid(conflict);
        }
      }
      await NodeFSP.rename(tempPath, target).catch(async (error) => {
        await NodeFSP.unlink(tempPath).catch(() => undefined);
        throw error;
      });
    }),
  );
}

/** The checks a loose-file save runs inside the lock: before staging, and again just before the rename. */
export type ReplaceCheck = () => Promise<void>;

/**
 * Replaces an existing board outside every project (1728 D-14): under the same
 * per-file lock project boards take, the new bytes go to a temporary file beside
 * it (created exclusively, never through a link), are synced, and are renamed
 * over it once `check` passes again and the revision on disk is still
 * `expectedRevision`. A rename never writes through a link, and a crash or a
 * full disk mid-save leaves the old board whole. `target` is a real path.
 */
export async function replaceFileCompareAndSet(input: {
  readonly target: string;
  readonly contents: string;
  readonly expectedRevision: string;
  readonly check: ReplaceCheck;
  /** The largest file on disk this save compares itself with; a larger one is a conflict. */
  readonly maxBytes?: number;
}): Promise<void> {
  const { target, contents, expectedRevision, check } = input;
  if (expectedRevision === NEW_FILE_REVISION)
    throw invalid("Conflict: this save may only replace a file that is there.");
  const label = NodePath.basename(target);
  // First, so a file or folder that is gone is reported by the caller's own rule.
  await check();
  // The same identity the project writer uses, without creating any folder.
  const lockIdentity = NodePath.join(
    await NodeFSP.realpath(NodePath.dirname(target)),
    label,
  ).toLowerCase();
  await oneWriteAtATime(lockIdentity, () =>
    withKernelSheetLock(lockIdentity, label, async () => {
      await check();
      // The saved file keeps the permissions the board had; until then only its owner reads it.
      const mode = (await NodeFSP.lstat(target)).mode & 0o777;
      const tempPath = `${target}.${NodeCrypto.randomUUID()}.tmp`;
      const noFollow = NodeFS.constants.O_NOFOLLOW ?? 0;
      const handle = await NodeFSP.open(
        tempPath,
        NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | NodeFS.constants.O_WRONLY | noFollow,
        0o600,
      );
      // Any failure before the rename, a late one from close included, removes the temp file.
      try {
        try {
          await handle.writeFile(contents, "utf8");
          await handle.chmod(mode);
          await handle.sync();
        } catch (error) {
          await handle.close().catch(() => undefined);
          throw error;
        }
        await handle.close();
        await check();
        const current = await readNoFollow(target, input.maxBytes);
        if (current === null)
          throw invalid(`Conflict: expected revision ${expectedRevision}, but ${label} is gone.`);
        const revision = sheetContentRevision(current);
        if (revision !== expectedRevision)
          throw invalid(
            `Conflict: ${label} changed on disk (expected ${expectedRevision}, current ${revision}).`,
          );
        await NodeFSP.rename(tempPath, target);
      } catch (error) {
        await NodeFSP.unlink(tempPath).catch(() => undefined);
        throw error;
      }
    }),
  );
}

/**
 * A file's text read without following a link at its end; null when it is not there.
 * Where the platform cannot refuse a link on open (Windows), the opened file must be the
 * regular file `lstat` saw. A file over `maxBytes` is a conflict: nothing that large was read.
 */
async function readNoFollow(target: string, maxBytes?: number): Promise<string | null> {
  const noFollow = NodeFS.constants.O_NOFOLLOW ?? 0;
  const missing = (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  };
  const before = await NodeFSP.lstat(target).catch(missing);
  if (before === null) return null;
  const changed = () => invalid(`Conflict: ${NodePath.basename(target)} changed on disk.`);
  if (!before.isFile()) throw changed();
  const handle = await NodeFSP.open(target, NodeFS.constants.O_RDONLY | noFollow).catch(missing);
  if (handle === null) return null;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev) throw changed();
    if (maxBytes !== undefined && opened.size > maxBytes) throw changed();
    return await handle.readFile("utf8");
  } finally {
    await handle.close().catch(() => undefined);
  }
}
