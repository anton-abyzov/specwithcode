// @effect-diagnostics nodeBuiltinImport:off -- bounded lstat walks (folder sizes, ignored folders, nested repositories) that never follow symlinks.
/**
 * The bounded file walks of the chat worktree sweep (worktreeCleanupSweep.ts).
 * None follows a symbolic link, and each stops at an entry limit and reports
 * that it did, so a huge folder is kept instead of half read.
 *
 * @module worktreeCleanupWalks
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  isBuildOutputSecretFile,
  isDependencySecretEntry,
  isEvidenceFile,
  mayHoldSecret,
} from "./finishedWorktrees.ts";
import { onlyDependencyIgnores } from "./orphanWorktrees.ts";

/** Maximum time for bounded dependency walks when no caller AbortSignal is supplied. */
const DEFAULT_DEPENDENCY_WALK_TIMEOUT_MS = 30_000;

/** Directory-level `node_modules/` entry emitted by Git `--directory` listings. */
const DEPENDENCY_DIR_ENTRY = /(^|\/)node_modules\/$/;

/** Ignored media to copy to evidence before its folder goes. */
export interface MediaFile {
  /** Relative to its member's folder. */
  readonly relative: string;
  readonly bytes: number;
  /** A file rewritten at the same size still counts as changed. */
  readonly modifiedMs: number;
}

/**
 * The plan's size walk of one folder stops at this many entries or after this
 * long, and the walks of one plan stop after `SIZE_WALK_BUDGET_MS` together.
 * A folder past any of them has no size ("size unknown"); the plan itself is
 * still complete, since no decision depends on a size.
 */
const SIZE_WALK_MAX_ENTRIES = 1_000_000;
export const SIZE_WALK_TIMEOUT_MS = 20_000;
export const SIZE_WALK_BUDGET_MS = 180_000;
/** Ignored folders are walked for media; one this large keeps the folder instead. */
export const IGNORED_WALK_MAX_ENTRIES = 20_000;
/**
 * Allowlisted build-output folders (`dist/`, `dist-electron/`, `.astro/`, `.build/`,
 * `.generated/`, `plugins/<name>/lib/`) are walked fail-closed up to this many entries
 * per worktree; real monorepo builds (`apps/web/dist` + `apps/server/dist`) hold ~11k+.
 */
export const BUILD_OUTPUT_WALK_MAX_ENTRIES = 100_000;
const NESTED_WALK_MAX_ENTRIES = 2_000_000;
export const NESTED_WALK_TIMEOUT = "30 seconds";

const REBUILDABLE_BUILD_OUTPUT_DIR = /(^|\/)(dist|dist-electron|\.astro|\.build|\.generated)\/$/;
const REBUILDABLE_PLUGIN_LIB_DIR = /(^|\/)plugins\/[^/]+\/lib\/$/;
const TSBUILDINFO_FILE = /(^|\/)[^/]+\.tsbuildinfo$/;
const PROTECTED_PATH_SEGMENTS = new Set([".artifacts", "reports", ".specweave", ".git"]);

function isProtectedSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return PROTECTED_PATH_SEGMENTS.has(lower) || lower.startsWith(".env");
}

function hasProtectedPathSegment(relative: string): boolean {
  return relative
    .replaceAll("\\", "/")
    .split("/")
    .some((segment) => segment !== "" && isProtectedSegment(segment));
}

function isInsideRealDir(baseReal: string, candidateReal: string): boolean {
  const rel = NodePath.relative(baseReal, candidateReal);
  return rel !== "" && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
}

function isWithinOrEqualRealDir(baseReal: string, candidateReal: string): boolean {
  return candidateReal === baseReal || isInsideRealDir(baseReal, candidateReal);
}

/**
 * Strictly gitignored build-output directory names eligible for fail-closed
 * content verification. Protected subtrees (`.artifacts/`, `reports/`,
 * `.specweave/`, `.git/`, `.env*`), `build/`, and arbitrary `lib/` never match.
 */
export function isRebuildableBuildOutputDir(entry: string): boolean {
  // Git ls-files emits POSIX '/' separators on every platform; reject literal
  // backslashes so a POSIX directory named `notes\dist/` is never aliased to `notes/dist/`.
  if (entry.includes("\\")) return false;
  if (hasProtectedPathSegment(entry)) return false;
  return REBUILDABLE_BUILD_OUTPUT_DIR.test(entry) || REBUILDABLE_PLUGIN_LIB_DIR.test(entry);
}

/**
 * Verify a gitignored `*.tsbuildinfo` entry is a non-secret, non-protected real
 * regular file inside `root`.
 */
async function isVerifiedTsBuildInfoFile(root: string, relative: string): Promise<boolean> {
  if (relative.includes("\\")) return false;
  if (!TSBUILDINFO_FILE.test(relative) || NodePath.isAbsolute(relative)) return false;
  if (relative.split("/").includes("..")) return false;
  if (hasProtectedPathSegment(relative)) return false;
  if (mayHoldSecret(NodePath.posix.basename(relative))) return false;
  try {
    const rootReal = await NodeFSP.realpath(root);
    const target = NodePath.join(root, relative);
    const stat = await NodeFSP.lstat(target);
    if (!stat.isFile()) return false;
    const parentReal = await NodeFSP.realpath(NodePath.dirname(target));
    return isWithinOrEqualRealDir(rootReal, parentReal);
  } catch {
    return false;
  }
}

/**
 * Bounded, fail-closed verification of a strictly gitignored build-output
 * directory (`dist/`, `dist-electron/`, `.astro/`, `.build/`, `.generated/`,
 * `plugins/<name>/lib/`). Streams directory entries with `opendir` so a huge
 * flat directory stops immediately when the shared budget runs out. Returns
 * false on any secret/env/key file, nested repository, protected directory
 * (`.artifacts`, `reports`, `.specweave`, `.git`, `.env*`), absolute/escaping/
 * self-pointing/broken symlink, special file, budget exhaustion, or filesystem
 * error.
 */
export async function verifyRebuildableBuildOutput(
  root: string,
  relativeDir: string,
  budget: { remaining: number } = { remaining: BUILD_OUTPUT_WALK_MAX_ENTRIES },
): Promise<boolean> {
  if (!isRebuildableBuildOutputDir(relativeDir)) return false;
  const normalized = relativeDir.replace(/\/$/, "");
  if (normalized === "" || NodePath.isAbsolute(normalized) || normalized.split("/").includes(".."))
    return false;
  let rootReal: string;
  let dirReal: string;
  try {
    rootReal = await NodeFSP.realpath(root);
    const target = NodePath.join(root, normalized);
    const topStat = await NodeFSP.lstat(target);
    if (!topStat.isDirectory()) return false;
    dirReal = await NodeFSP.realpath(target);
  } catch {
    return false;
  }
  if (!isInsideRealDir(rootReal, dirReal)) return false;

  const pending: Array<string> = [dirReal];
  while (pending.length > 0) {
    const current = pending.pop()!;
    let dir;
    try {
      dir = await NodeFSP.opendir(current);
    } catch {
      return false;
    }
    let hasHead = false;
    let hasObjects = false;
    let hasRefs = false;
    try {
      for await (const dirent of dir) {
        budget.remaining -= 1;
        if (budget.remaining < 0) return false;
        const lowerName = dirent.name.toLowerCase();
        if (lowerName === ".git") return false;
        if (lowerName === "head") hasHead = true;
        else if (lowerName === "objects") hasObjects = true;
        else if (lowerName === "refs") hasRefs = true;
        if (hasHead && hasObjects && hasRefs) return false;

        const childPath = NodePath.join(current, dirent.name);
        let isDir = dirent.isDirectory();
        let isSymlink = dirent.isSymbolicLink();
        let isFile = dirent.isFile();
        if (
          !isDir &&
          !isSymlink &&
          !isFile &&
          !dirent.isFIFO() &&
          !dirent.isSocket() &&
          !dirent.isBlockDevice() &&
          !dirent.isCharacterDevice()
        ) {
          try {
            const stat = await NodeFSP.lstat(childPath);
            isDir = stat.isDirectory();
            isSymlink = stat.isSymbolicLink();
            isFile = stat.isFile();
          } catch {
            return false;
          }
        }
        if (isDir) {
          if (isProtectedSegment(dirent.name)) return false;
          pending.push(childPath);
          continue;
        }
        if (isSymlink) {
          if (isProtectedSegment(dirent.name) || isBuildOutputSecretFile(dirent.name)) return false;
          try {
            const linkTarget = await NodeFSP.readlink(childPath);
            if (NodePath.isAbsolute(linkTarget)) return false;
            const resolved = await NodeFSP.realpath(childPath);
            if (!isInsideRealDir(dirReal, resolved)) return false;
          } catch {
            return false;
          }
          // Valid relative symlink staying strictly inside `dirReal` (e.g. SwiftPM `.build/debug`).
          // Do not descend into it; its target is visited directly by real path.
          continue;
        }
        if (isFile) {
          if (isBuildOutputSecretFile(dirent.name)) return false;
          continue;
        }
        return false;
      }
    } catch {
      return false;
    } finally {
      await dir.close().catch(() => undefined);
    }
  }
  return true;
}

/**
 * Bounded, fail-closed verification of a gitignored dependency directory
 * (`node_modules`) before pruning it from a kept worktree. Walks with
 * `opendir` without following symlinks and returns `false` on any nested
 * repository (`.git` or bare repo), hard secret/credential file or symlink
 * (`.env*`, private keys, keystores, `.npmrc`, `.netrc`, `.pypirc`),
 * unreadable directory, entry limit, or abort.
 */
export async function verifyPrunableDependencyDir(
  rootDir: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return false;
  let rootStat;
  try {
    rootStat = await NodeFSP.lstat(rootDir);
  } catch {
    return false;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return false;

  const pending: Array<string> = [rootDir];
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return false;
    const current = pending.pop()!;
    let dir;
    try {
      dir = await NodeFSP.opendir(current);
    } catch {
      return false;
    }
    let hasHead = false;
    let hasObjects = false;
    let hasRefs = false;
    try {
      for await (const dirent of dir) {
        if (signal.aborted) return false;
        seen += 1;
        if (seen > NESTED_WALK_MAX_ENTRIES) return false;
        const lowerName = dirent.name.toLowerCase();
        if (lowerName === ".git") return false;
        if (lowerName === "head") hasHead = true;
        else if (lowerName === "objects") hasObjects = true;
        else if (lowerName === "refs") hasRefs = true;
        if (hasHead && hasObjects && hasRefs) return false;

        const childPath = NodePath.join(current, dirent.name);
        let isDir = dirent.isDirectory();
        let isSymlink = dirent.isSymbolicLink();
        let isFile = dirent.isFile();
        if (
          !isDir &&
          !isSymlink &&
          !isFile &&
          !dirent.isFIFO() &&
          !dirent.isSocket() &&
          !dirent.isBlockDevice() &&
          !dirent.isCharacterDevice()
        ) {
          try {
            const stat = await NodeFSP.lstat(childPath);
            isDir = stat.isDirectory();
          } catch {
            return false;
          }
        }
        if (isDependencySecretEntry(dirent.name, isDir)) return false;
        if (isDir) {
          if (lowerName.startsWith(".env")) return false;
          pending.push(childPath);
        }
      }
    } catch {
      return false;
    } finally {
      await dir.close().catch(() => undefined);
    }
  }
  return true;
}

/**
 * Fail-closed check for `git ls-files --others --ignored --exclude-standard --directory -z`
 * output in orphan worktrees: verifies `node_modules/` directories with
 * `verifyPrunableDependencyDir`, verifies `*.tsbuildinfo` is a real regular file,
 * accepts other dependency/cache ignores, and accepts allowlisted build-output
 * directories verified by `verifyRebuildableBuildOutput`.
 */
export async function onlyRebuildableIgnores(
  root: string,
  stdout: string,
  maxEntries: number = BUILD_OUTPUT_WALK_MAX_ENTRIES,
  signal?: AbortSignal,
): Promise<boolean> {
  const activeSignal = signal ?? AbortSignal.timeout(DEFAULT_DEPENDENCY_WALK_TIMEOUT_MS);
  const buildBudget = { remaining: maxEntries };
  for (const entry of stdout.split("\0")) {
    if (entry === "") continue;
    if (activeSignal.aborted || entry.includes("\\")) return false;
    if (DEPENDENCY_DIR_ENTRY.test(entry)) {
      if (
        !(await verifyPrunableDependencyDir(
          NodePath.join(root, entry.replace(/\/$/, "")),
          activeSignal,
        ))
      )
        return false;
      continue;
    }
    if (TSBUILDINFO_FILE.test(entry)) {
      if (!(await isVerifiedTsBuildInfoFile(root, entry))) return false;
      continue;
    }
    if (onlyDependencyIgnores(entry)) continue;
    if (isRebuildableBuildOutputDir(entry)) {
      if (!(await verifyRebuildableBuildOutput(root, entry, buildBudget))) return false;
      continue;
    }
    return false;
  }
  return true;
}

/**
 * Untracked or ignored entries of a member (Git's `--directory` listing),
 * without the members nested in it: a folder on the way to one is opened and
 * its other entries listed instead. Directories keep their trailing slash.
 */
export async function entriesOutsideMembers(
  root: string,
  entries: ReadonlyArray<string>,
  inside: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const kept: Array<string> = [];
  const pending = [...entries];
  while (pending.length > 0) {
    const entry = pending.pop()!;
    const relative = entry.replace(/\/$/, "");
    if (relative === "") continue;
    if (inside.some((member) => relative === member || relative.startsWith(`${member}/`))) continue;
    if (!inside.some((member) => member.startsWith(`${relative}/`))) {
      kept.push(entry);
      continue;
    }
    for (const dirent of await NodeFSP.readdir(NodePath.join(root, relative), {
      withFileTypes: true,
    }))
      pending.push(`${relative}/${dirent.name}${dirent.isDirectory() ? "/" : ""}`);
  }
  return kept.toSorted();
}

/**
 * Ignored entries that are neither rebuildable nor evidence, by name, and the
 * evidence files to copy (`isEvidenceFile`). An ignored folder is opened
 * (without following links) so a screenshot or reports folder can go once its
 * files are copied; a folder too large to list counts as data.
 */
export async function classifyIgnored(
  root: string,
  entries: ReadonlyArray<string>,
  buildMaxEntries: number = BUILD_OUTPUT_WALK_MAX_ENTRIES,
  signal?: AbortSignal,
): Promise<{ readonly other: ReadonlyArray<string>; readonly media: ReadonlyArray<MediaFile> }> {
  const activeSignal = signal ?? AbortSignal.timeout(DEFAULT_DEPENDENCY_WALK_TIMEOUT_MS);
  const other: Array<string> = [];
  const media: Array<MediaFile> = [];
  const buildBudget = { remaining: buildMaxEntries };
  let seen = 0;
  const file = async (relative: string) => {
    const normalized = relative.split(NodePath.sep).join("/");
    const base = NodePath.basename(relative);
    if (mayHoldSecret(base)) {
      other.push(base);
      return;
    }
    const target = NodePath.join(root, relative);
    const stat = await NodeFSP.lstat(target);
    if (stat.isFile() && isEvidenceFile(normalized)) {
      media.push({
        relative: NodePath.normalize(relative),
        bytes: stat.size,
        modifiedMs: stat.mtimeMs,
      });
      return;
    }
    if (TSBUILDINFO_FILE.test(normalized)) {
      if (await isVerifiedTsBuildInfoFile(root, normalized)) return;
      other.push(base);
      return;
    }
    if (!normalized.includes("\\") && onlyDependencyIgnores(normalized)) return;
    other.push(base);
  };
  for (const entry of entries) {
    if (activeSignal.aborted) {
      other.push(NodePath.basename(entry.replace(/\/$/, "")) || "ignored");
      return { other, media };
    }
    if (!entry.endsWith("/")) {
      await file(entry);
      continue;
    }
    if (!entry.includes("\\") && DEPENDENCY_DIR_ENTRY.test(entry)) {
      const dirPath = NodePath.join(root, entry.replace(/\/$/, ""));
      if (await verifyPrunableDependencyDir(dirPath, activeSignal)) continue;
      other.push("node_modules");
      continue;
    }
    if (!entry.includes("\\") && onlyDependencyIgnores(entry)) continue;
    if (isRebuildableBuildOutputDir(entry)) {
      if (await verifyRebuildableBuildOutput(root, entry, buildBudget)) continue;
      other.push(NodePath.basename(entry.replace(/\/$/, "")));
      continue;
    }
    const pending = [entry.replace(/\/$/, "")];
    while (pending.length > 0) {
      if (activeSignal.aborted) {
        other.push(NodePath.basename(entry.replace(/\/$/, "")));
        return { other, media };
      }
      const folder = pending.pop()!;
      const dirents = await NodeFSP.readdir(NodePath.join(root, folder), { withFileTypes: true });
      seen += dirents.length;
      if (seen > IGNORED_WALK_MAX_ENTRIES) {
        other.push(NodePath.basename(entry.replace(/\/$/, "")));
        return { other, media };
      }
      for (const dirent of dirents) {
        const relative = `${folder}/${dirent.name}`;
        if (dirent.isDirectory()) {
          if (dirent.name === "node_modules") {
            if (!(await verifyPrunableDependencyDir(NodePath.join(root, relative), activeSignal))) {
              other.push("node_modules");
            }
          } else {
            pending.push(relative);
          }
        } else await file(relative);
      }
    }
  }
  return { other, media };
}

/** A `.git` entry, or the HEAD, objects and refs of a bare repository. */
function holdsRepository(names: ReadonlyArray<string>): boolean {
  const markers = new Set(names.map((name) => name.toLowerCase()));
  return (
    markers.has(".git") || (markers.has("head") && markers.has("objects") && markers.has("refs"))
  );
}

/** A repository in the given untracked or ignored entries; null when the walk ran out. */
export async function findRepository(
  root: string,
  entries: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<boolean | null> {
  const pending: Array<string> = [];
  for (const entry of entries) {
    const relative = entry.replace(/\/$/, "");
    if (NodePath.basename(relative).toLowerCase() === ".git") return true;
    pending.push(NodePath.join(root, relative));
  }
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return null;
    const target = pending.pop()!;
    const stat = await NodeFSP.lstat(target);
    if (!stat.isDirectory()) continue;
    const dirents = await NodeFSP.readdir(target, { withFileTypes: true });
    seen += dirents.length;
    if (seen > NESTED_WALK_MAX_ENTRIES) return null;
    if (holdsRepository(dirents.map((dirent) => dirent.name))) return true;
    for (const dirent of dirents)
      if (dirent.isDirectory()) pending.push(NodePath.join(target, dirent.name));
  }
  return false;
}

/**
 * Bytes on disk outside dependency installs, without following links; null
 * when the walk passes its entry limit or is aborted.
 */
export async function folderBytes(root: string, signal: AbortSignal): Promise<number | null> {
  const pending = [root];
  let bytes = 0;
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return null;
    const folder = pending.pop()!;
    const dirents = await NodeFSP.readdir(folder, { withFileTypes: true });
    for (const dirent of dirents) {
      seen += 1;
      if (seen > SIZE_WALK_MAX_ENTRIES) return null;
      const target = NodePath.join(folder, dirent.name);
      if (dirent.isDirectory()) {
        if (dirent.name !== "node_modules") pending.push(target);
        continue;
      }
      const stat = await NodeFSP.lstat(target).catch(() => null);
      if (stat === null) continue;
      bytes += stat.blocks > 0 ? stat.blocks * 512 : stat.size;
    }
  }
  return bytes;
}
