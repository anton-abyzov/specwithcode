// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- walks folders with lstat (symlinks are never followed) and asks git, gh and lsof as child processes.
/**
 * Which review and scratch clones may go once their work is merged.
 *
 * With worktrees off, agents clone a registered project's repository to
 * review or verify a pull request, and the clone stays after the pull request
 * merges: 16 had to be removed by hand on one machine (9.7 GiB), one of them
 * inside a project root where the search index walked it.
 *
 * A clone is removed only when every check passes: its origin is a registered
 * project's repository, nothing changed in its `.git` for the grace period,
 * its work is merged (HEAD is in the remote default branch, or its branch has
 * a merged pull request with that same head), the working tree is clean with
 * no untracked files, no branch has a commit that is on no remote, there is
 * no stash, no project, non-archived thread or live agent session is bound to
 * it or to a folder inside it, and no process works in it or has a file open
 * in it. Anything that cannot be read keeps the clone. Source trees without
 * `.git` are only reported.
 *
 * A clone that stays, and a source tree without `.git`, still loses its
 * dependency installs (`node_modules` beside a `package.json`) once nothing
 * in it changed for a day and nobody uses it: 30 such copies of one
 * repository held most of a 173 GB app folder on one machine, and every file
 * that is not an install is left exactly as it was (`decideDependencyPrune`).
 *
 * The owners come from the same reading as `specweave-studio scratch prune`
 * and the worktree sweep (git/worktreeOwnership.ts); `pathInside` is theirs.
 *
 * @module mergedCloneSweep
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";

import { type WorktreeBindings, worktreeThreadState } from "./git/worktreeOwnership.ts";
import { readFolderLayout } from "./project/FolderLayout.ts";
import {
  changedAt,
  errorText,
  isOpaqueFolder,
  pathInside,
  type ScratchLivePath,
} from "./scratchPrune.ts";

export const MERGED_CLONE_GRACE_MS = 2 * 60 * 60_000;
/** A clone sits at most this many folders below a root: `<root>/<dated folder>/<name>/<clone>`. */
export const MERGED_CLONE_MAX_DEPTH = 3;
/** Folders read in one sweep before it stops looking further. */
export const MERGED_CLONE_WALK_LIMIT = 20_000;
/** A kept copy loses its dependency installs once nothing else in it changed for this long. */
export const IDLE_DEPENDENCIES_MS = 24 * 60 * 60_000;
/** Dependency installs are looked for this many folders below the copy's own folder. */
const DEPENDENCY_FIND_DEPTH = 4;
/** Folders read while looking for installs in one copy. */
const DEPENDENCY_FIND_LIMIT = 5_000;
/** Entries dated in one copy before its age counts as unknown, which keeps its installs. */
export const DEPENDENCY_IDLE_WALK_LIMIT = 200_000;
const COMMAND_TIMEOUT_MS = 20_000;

export interface CloneCandidate {
  readonly path: string;
  /** The scan root it was found under. */
  readonly root: string;
  readonly kind: "clone" | "source-tree";
  /** Managed worktree roots never use scratch dated-parent cleanup. */
  readonly rootKind?: "scratch" | "worktrees";
}

export interface CloneDecision extends CloneCandidate {
  readonly action: "remove" | "keep" | "report";
  readonly reason: string;
  readonly origin: string | null;
  readonly head: string | null;
  readonly branch: string | null;
}

interface CommandResult {
  readonly code: number | null;
  readonly stdout: string;
}

function run(
  file: string,
  args: ReadonlyArray<string>,
  cwd: string | undefined,
  maxBuffer = 16 * 1024 * 1024,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      file,
      [...args],
      {
        cwd,
        encoding: "utf8",
        timeout: COMMAND_TIMEOUT_MS,
        maxBuffer,
        // Reading a clone must not touch it: `git status` would otherwise rewrite the index.
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      },
      (error, stdout) => {
        if (error === null) return resolve({ code: 0, stdout: stdout.trim() });
        const code = (error as { code?: unknown }).code;
        resolve({ code: typeof code === "number" ? code : null, stdout: stdout.trim() });
      },
    );
  });
}

const git = (clone: string, ...args: ReadonlyArray<string>) => run("git", args, clone);

/**
 * One spelling per repository: `https://github.com/Acme/App.git`,
 * `git@github.com:acme/app` and `ssh://git@github.com/acme/app/` are the
 * same. A local path stays a path, without a trailing `.git` or slash.
 */
export function normalizeRemoteUrl(url: string): string {
  const trimmed = url.trim();
  const strip = (value: string) => value.replace(/[\\/]+$/, "").replace(/\.git$/i, "");
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(trimmed);
  const windowsPath = /^[A-Za-z]:[\\/]/.test(trimmed);
  if (scp !== null && !windowsPath)
    return `${scp[1]!.toLowerCase()}/${strip(scp[2]!).toLowerCase()}`;
  const full = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/.exec(trimmed);
  if (full !== null && !/^file:/i.test(trimmed))
    return `${full[1]!.toLowerCase().replace(/:\d+$/, "")}/${strip(full[2]!).toLowerCase()}`;
  return strip(trimmed.replace(/^file:\/\//i, ""));
}

/**
 * Clones and bare source trees under `roots`, at most `maxDepth` folders
 * down. Symlinks are not entered, a clone's inside is not searched, and
 * `node_modules` is skipped. `sourceTreeNames` are the `package.json` names
 * of registered repositories: a folder with one and no `.git` is an exported
 * source tree.
 */
function canonicalizeExisting(target: string): string {
  try {
    return NodeFS.realpathSync(target);
  } catch {
    return NodePath.resolve(target);
  }
}

function isInsideAnyRoot(target: string, roots: ReadonlyArray<string>, foldCase: boolean): boolean {
  if (roots.length === 0) return false;
  const resolved = canonicalizeExisting(target);
  return roots.some((root) => pathInside(root, resolved, foldCase));
}

function overlapsAnyRoot(target: string, roots: ReadonlyArray<string>, foldCase: boolean): boolean {
  if (roots.length === 0) return false;
  const resolved = canonicalizeExisting(target);
  return roots.some(
    (root) => pathInside(root, resolved, foldCase) || pathInside(resolved, root, foldCase),
  );
}

function isDirectWorktreeBucket(
  target: string,
  worktreeDirs: ReadonlyArray<string>,
  foldCase: boolean,
): boolean {
  if (worktreeDirs.length === 0) return false;
  const resolved = canonicalizeExisting(target);
  const parent = NodePath.dirname(resolved);
  return worktreeDirs.some(
    (root) =>
      (pathInside(root, resolved, foldCase) && pathInside(resolved, root, foldCase)) ||
      (pathInside(root, parent, foldCase) && pathInside(parent, root, foldCase)),
  );
}

function isManagedWorktreeSetPath(
  target: string,
  worktreeDirs: ReadonlyArray<string>,
  foldCase: boolean,
): boolean {
  if (worktreeDirs.length === 0) return false;
  const resolved = canonicalizeExisting(target);
  return (
    isInsideAnyRoot(resolved, worktreeDirs, foldCase) &&
    !isDirectWorktreeBucket(resolved, worktreeDirs, foldCase)
  );
}

function findLiveOwner(
  target: string,
  scanRoot: string,
  context: CloneSweepContext,
): ScratchLivePath | undefined {
  const worktreeDirs = (context.worktreeRoots ?? []).map(canonicalizeExisting);
  const resolvedScanRoot = canonicalizeExisting(scanRoot);
  return context.livePaths.find((live) =>
    live.paths.some((path) => {
      const resolvedPath = canonicalizeExisting(path);
      if (
        pathInside(target, path, context.foldCase) ||
        pathInside(target, resolvedPath, context.foldCase)
      )
        return true;
      if (!pathInside(resolvedPath, target, context.foldCase)) return false;
      // A live worktree-set binding under a managed worktrees root always owns
      // everything inside it, even when the caller scans the set directly via --root.
      if (isManagedWorktreeSetPath(resolvedPath, worktreeDirs, context.foldCase)) return true;
      // Otherwise (e.g. dated scratch folders), an ancestor strictly below the scan root
      // owns the target, while a broad ordinary project root at or above the scan root does not.
      return (
        pathInside(resolvedScanRoot, resolvedPath, context.foldCase) &&
        !pathInside(resolvedPath, resolvedScanRoot, context.foldCase)
      );
    }),
  );
}

const NESTED_GIT_WALK_LIMIT = 200_000;

type NestedGitInspection =
  | { readonly state: "none" }
  | { readonly state: "found"; readonly path: string }
  | { readonly state: "unknown"; readonly reason: string };

async function inspectNestedGitCheckouts(
  clone: string,
  includeRoot = false,
): Promise<NestedGitInspection> {
  const pending = [clone];
  let dirs = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    dirs += 1;
    if (dirs > NESTED_GIT_WALK_LIMIT)
      return { state: "unknown", reason: `more than ${NESTED_GIT_WALK_LIMIT} folders` };
    let entries: Array<NodeFS.Dirent>;
    try {
      entries = await NodeFS.promises.readdir(current, { withFileTypes: true });
    } catch (cause) {
      return { state: "unknown", reason: `cannot list ${current}: ${errorText(cause)}` };
    }
    for (const entry of entries) {
      if (entry.name === ".git") {
        if (!includeRoot && current === clone) continue;
        return { state: "found", path: NodePath.join(current, ".git") };
      }
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        pending.push(NodePath.join(current, entry.name));
      }
    }
  }
  return { state: "none" };
}

function nestedGitKeepReason(clone: string, inspection: NestedGitInspection): string | null {
  if (inspection.state === "found") {
    const rel = NodePath.relative(clone, NodePath.dirname(inspection.path)) || ".";
    return `contains nested git checkout or linked worktree (${rel})`;
  }
  if (inspection.state === "unknown") {
    return `cannot check for nested git checkouts: ${inspection.reason}`;
  }
  return null;
}

/**
 * Whether `dir` or any non-symlink descendant inside `dir` contains a `.git`
 * entry, or cannot be completely scanned within the walk limit. Fails closed.
 */
export async function hasNestedGitInSubtree(dir: string): Promise<boolean> {
  return (await inspectNestedGitCheckouts(dir, true)).state !== "none";
}

/**
 * Whether any directory between `tree` (exclusive) and `target` (inclusive),
 * or any non-symlink descendant inside `target`, contains a `.git` entry
 * (linked worktree file, nested repository folder, or symlink). Fails closed
 * on any non-ENOENT error, walk-limit overflow, or if `target` does not climb
 * cleanly back to `tree`.
 */
export async function hasNestedGitBoundary(tree: string, target: string): Promise<boolean> {
  let current = target;
  while (current !== tree) {
    try {
      await NodeFS.promises.lstat(NodePath.join(current, ".git"));
      return true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") return true;
    }
    const parent = NodePath.dirname(current);
    if (parent === current) return true;
    current = parent;
  }
  return hasNestedGitInSubtree(target);
}

/**
 * Non-blocking deletion-boundary revalidation for a clone: confirms the clone
 * and its `.git` remain real directories, HEAD has not moved, no unpushed
 * commits/stashes/linked worktrees or nested checkouts exist, and runs
 * `git status` last to catch late edits. Fails closed on any error.
 */
async function recheckCloneCleanAndSafe(
  clone: string,
  expectedHead: string | null,
): Promise<string | null> {
  try {
    const cloneStat = await NodeFS.promises.lstat(clone);
    if (cloneStat.isSymbolicLink() || !cloneStat.isDirectory()) return "not a real directory";
    const gitStat = await NodeFS.promises.lstat(NodePath.join(clone, ".git"));
    if (gitStat.isSymbolicLink() || !gitStat.isDirectory())
      return "a linked worktree or submodule (.git is not a folder)";
  } catch (cause) {
    return `cannot read it: ${errorText(cause)}`;
  }

  const worktreesDir = NodePath.join(clone, ".git", "worktrees");
  try {
    const wtStat = await NodeFS.promises.lstat(worktreesDir);
    if (wtStat.isSymbolicLink() || !wtStat.isDirectory()) return "has linked worktrees";
    if ((await NodeFS.promises.readdir(worktreesDir)).length > 0) return "has linked worktrees";
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
      return `cannot inspect .git/worktrees: ${errorText(cause)}`;
  }

  const head = await git(clone, "rev-parse", "--verify", "HEAD^{commit}");
  if (head.code !== 0) return "no commit checked out";
  if (expectedHead !== null && head.stdout !== expectedHead) return "HEAD changed since the check";

  const unpushed = await git(
    clone,
    "log",
    "--branches",
    "--not",
    "--remotes",
    "-n",
    "1",
    "--format=%H",
  );
  const detached = await git(clone, "rev-list", "-n", "1", "HEAD", "--not", "--remotes");
  if (unpushed.code !== 0 || detached.code !== 0) return "cannot list local commits";
  if (unpushed.stdout.length > 0 || detached.stdout.length > 0)
    return "has commits that are on no remote";

  const stash = await git(clone, "stash", "list");
  if (stash.code !== 0) return "cannot list stashes";
  if (stash.stdout.length > 0) return "has a stash";

  const worktrees = await git(clone, "worktree", "list", "--porcelain");
  if (worktrees.code !== 0) return "cannot list linked worktrees";
  if (worktrees.stdout.split("\n").filter((line) => line.startsWith("worktree ")).length > 1)
    return "has linked worktrees";

  const nestedReason = nestedGitKeepReason(clone, await inspectNestedGitCheckouts(clone));
  if (nestedReason !== null) return nestedReason;

  // Run `git status` last so late tracked edits or untracked files are checked
  // right before deletion (on a quarantined path, concurrent writers targeting
  // the original path cannot race into this clone).
  const status = await git(clone, "status", "--porcelain", "--untracked-files=all");
  if (status.code !== 0) return "git status failed";
  if (status.stdout.length > 0)
    return `uncommitted or untracked files (${status.stdout.split("\n").length})`;

  return null;
}

/** App-owned directories that must never be walked or modified by the generic clone sweep. */
export function excludedCloneSweepRoots(home: string): ReadonlyArray<string> {
  return [
    NodePath.join(home, "verify"),
    NodePath.join(home, "userdata"),
    NodePath.join(home, "locks"),
  ];
}

/**
 * Whether `candidate` is safe to scan as a managed worktrees root. Rejects the
 * filesystem root, OS home directory (or its ancestors), Studio `home` itself
 * (or any ancestor of `home`, which would expose `<home>/verify`), and anything
 * inside `<home>/verify`, checking both the lexical path and its canonical realpath.
 */
export function isSafeManagedWorktreeRoot(
  candidate: string,
  home: string,
  foldCase = false,
): boolean {
  const resolvedHome = NodePath.resolve(home);
  const resolved = NodePath.resolve(candidate);
  const safePair = (dir: string, base: string): boolean => {
    if (NodePath.dirname(dir) === dir) return false;
    if (pathInside(dir, base, foldCase)) return false;
    if (pathInside(NodePath.join(base, "verify"), dir, foldCase)) return false;
    return true;
  };
  if (!safePair(resolved, resolvedHome)) return false;
  try {
    const realOsHome = NodeFS.realpathSync(NodeOS.homedir());
    if (pathInside(resolved, realOsHome, foldCase)) return false;
  } catch {
    // ignore unresolvable homedir
  }
  try {
    const realHome = NodeFS.realpathSync(resolvedHome);
    const realCandidate = NodeFS.realpathSync(resolved);
    if (!safePair(realCandidate, realHome)) return false;
    try {
      const realOsHome = NodeFS.realpathSync(NodeOS.homedir());
      if (pathInside(realCandidate, realOsHome, foldCase)) return false;
    } catch {
      // ignore unresolvable homedir
    }
  } catch {
    // Candidate does not exist yet; lexical checks above still enforce boundaries.
  }
  return true;
}

export async function findClones(
  roots: ReadonlyArray<string>,
  options: {
    readonly maxDepth?: number;
    readonly walkLimit?: number;
    readonly sourceTreeNames?: ReadonlyArray<string>;
    readonly worktreeRoots?: ReadonlyArray<string>;
    readonly protectedBucketNames?: ReadonlyArray<string>;
    readonly excludeRoots?: ReadonlyArray<string>;
    readonly foldCase?: boolean;
  } = {},
): Promise<ReadonlyArray<CloneCandidate>> {
  const maxDepth = options.maxDepth ?? MERGED_CLONE_MAX_DEPTH;
  let budget = options.walkLimit ?? MERGED_CLONE_WALK_LIMIT;
  const foldCase = options.foldCase ?? false;
  const names = new Set(options.sourceTreeNames ?? []);
  const worktreeDirs = (options.worktreeRoots ?? []).map(canonicalizeExisting);
  const excluded = (options.excludeRoots ?? []).map(canonicalizeExisting);
  const found = new Map<string, CloneCandidate>();
  for (const given of roots) {
    let root: string;
    try {
      root = await NodeFS.promises.realpath(given);
    } catch {
      continue;
    }
    if (isInsideAnyRoot(root, excluded, foldCase)) continue;
    const pending: Array<readonly [string, number]> = [[root, 0]];
    while (pending.length > 0 && budget > 0) {
      const [folder, depth] = pending.shift()!;
      budget -= 1;
      if (depth > 0 && isInsideAnyRoot(folder, excluded, foldCase)) continue;
      let entries: Array<NodeFS.Dirent>;
      try {
        entries = await NodeFS.promises.readdir(folder, { withFileTypes: true });
      } catch {
        continue;
      }
      const inWorktrees = isInsideAnyRoot(folder, worktreeDirs, foldCase);
      const rootKind: "scratch" | "worktrees" = inWorktrees ? "worktrees" : "scratch";
      // Every direct child of a managed worktrees root is a project bucket,
      // even for a renamed or removed project; descend into it, never delete it.
      const isProtectedBucket =
        inWorktrees && isDirectWorktreeBucket(folder, worktreeDirs, foldCase);
      const containsExcluded = overlapsAnyRoot(folder, excluded, foldCase);
      if (depth > 0 && !isProtectedBucket && !containsExcluded) {
        if (entries.some((entry) => entry.name === ".git")) {
          if (!found.has(folder))
            found.set(folder, { path: folder, root, kind: "clone", rootKind });
          continue;
        }
        if (names.size > 0 && entries.some((entry) => entry.name === "package.json")) {
          try {
            const manifest = JSON.parse(
              await NodeFS.promises.readFile(NodePath.join(folder, "package.json"), "utf8"),
            ) as { name?: unknown };
            if (typeof manifest.name === "string" && names.has(manifest.name)) {
              if (!found.has(folder))
                found.set(folder, { path: folder, root, kind: "source-tree", rootKind });
              continue;
            }
          } catch {
            // Not a manifest this sweep can read: keep looking below.
          }
        }
      }
      if (depth >= maxDepth) continue;
      for (const entry of entries) {
        if (
          entry.name.startsWith(".specwithcode-sweep-") ||
          entry.name.startsWith(".specwithcode-prune-")
        )
          continue;
        const child = NodePath.join(folder, entry.name);
        if (
          entry.isDirectory() &&
          !entry.isSymbolicLink() &&
          !isInsideAnyRoot(child, excluded, foldCase) &&
          !isOpaqueFolder(child)
        )
          pending.push([child, depth + 1]);
      }
    }
  }
  return [...found.values()].toSorted((left, right) => left.path.localeCompare(right.path));
}

export interface RegisteredRepositories {
  /** Normalized remotes: a clone of any of these is a candidate. */
  readonly remotes: ReadonlySet<string>;
  /** The projects' own checkouts, which are never candidates. */
  readonly checkouts: ReadonlyArray<string>;
  /** `package.json` names of those checkouts, to recognize exported source trees. */
  readonly sourceTreeNames: ReadonlyArray<string>;
  /** Where clones are looked for besides the app's scratch and the system temp folders. */
  readonly projectRoots: ReadonlyArray<string>;
}

/**
 * The repositories of registered projects: each project's folder, an
 * umbrella's `repositories/<owner>/<repo>` clones, its extra folders and the
 * repositories in its settings (`workspace_settings_json`).
 */
export async function registeredRepositories(
  projects: ReadonlyArray<{
    readonly workspace_root: string;
    readonly workspace_settings_json: string | null;
  }>,
): Promise<RegisteredRepositories> {
  const remotes = new Set<string>();
  const checkouts = new Set<string>();
  const names = new Set<string>();
  const projectRoots = new Set<string>();
  for (const project of projects) {
    projectRoots.add(project.workspace_root);
    const folders = [project.workspace_root];
    try {
      const environment = (
        JSON.parse(project.workspace_settings_json ?? "{}") as {
          environment?: {
            additionalFolders?: ReadonlyArray<unknown>;
            repositories?: ReadonlyArray<{ url?: unknown; localPath?: unknown }>;
          };
        }
      ).environment;
      for (const folder of environment?.additionalFolders ?? [])
        if (typeof folder === "string") folders.push(folder);
      for (const repository of environment?.repositories ?? []) {
        if (typeof repository.url === "string" && repository.url.trim().length > 0)
          remotes.add(normalizeRemoteUrl(repository.url));
        if (typeof repository.localPath === "string") folders.push(repository.localPath);
      }
    } catch {
      // Unreadable settings register only the project's own folder.
    }
    // An umbrella holds its repositories under `repositories/<owner>/<repo>`
    // with no saved entry, so their remotes count as registered too. Without
    // this a scratch clone of such a repository was never recognized. Clones
    // under any other name do not count: a project at a scratch root would
    // otherwise register every clone in it, foreign ones included.
    if (NodePath.isAbsolute(project.workspace_root)) {
      const layout = await readFolderLayout(project.workspace_root).catch(() => null);
      for (const repository of layout?.repositories ?? []) {
        const parts = repository.split("/");
        if (parts.length === 3 && parts[0] === "repositories")
          folders.push(NodePath.join(project.workspace_root, ...parts));
      }
    }
    for (const folder of new Set(folders)) {
      if (!NodePath.isAbsolute(folder)) continue;
      const origin = await git(folder, "remote", "get-url", "origin");
      if (origin.code !== 0 || origin.stdout.length === 0) continue;
      remotes.add(normalizeRemoteUrl(origin.stdout));
      checkouts.add(folder);
      try {
        const manifest = JSON.parse(
          await NodeFS.promises.readFile(NodePath.join(folder, "package.json"), "utf8"),
        ) as { name?: unknown };
        if (typeof manifest.name === "string" && manifest.name.length > 0) names.add(manifest.name);
      } catch {
        // No manifest: its exported trees cannot be recognized, so none are reported.
      }
    }
  }
  return {
    remotes,
    checkouts: [...checkouts],
    sourceTreeNames: [...names],
    projectRoots: [...projectRoots],
  };
}

/** A merged pull request whose head is `head`: its number, null when there is none or it cannot be told. */
export type MergedPullRequestLookup = (input: {
  readonly clone: string;
  readonly branch: string | null;
  readonly head: string;
}) => Promise<number | null>;

/** Asks `gh` in the clone. Any failure (no gh, no sign-in, no network) is "not merged". */
export const ghMergedPullRequest: MergedPullRequestLookup = async ({ clone, branch, head }) => {
  const result = await run(
    "gh",
    [
      "pr",
      "list",
      "--state",
      "merged",
      ...(branch === null ? ["--search", head] : ["--head", branch]),
      "--json",
      "number,mergeCommit,headRefOid",
      "--limit",
      "20",
    ],
    clone,
  );
  if (result.code !== 0) return null;
  try {
    const rows = JSON.parse(result.stdout) as ReadonlyArray<{
      number?: unknown;
      headRefOid?: unknown;
    }>;
    // The same branch name merged earlier with other commits does not count.
    const match = rows.find((row) => row.headRefOid === head);
    return typeof match?.number === "number" ? match.number : null;
  } catch {
    return null;
  }
};

/**
 * The ways lsof may write a path in the C locale: bytes from 0x80 as `\xHH`;
 * control bytes as `\b \f \n \r \t`, as `^X`, or as `\xHH`; DEL as `\x7f`
 * (seen on macOS) or `^?`. Collisions between spellings only make the check
 * keep more, never less.
 */
export function lsofSpellings(path: string): ReadonlyArray<string> {
  const named: Readonly<Record<number, string>> = { 8: "b", 12: "f", 10: "n", 13: "r", 9: "t" };
  const hex = (byte: number) => `\\x${byte.toString(16).padStart(2, "0")}`;
  const styles: ReadonlyArray<(byte: number) => string> = [
    (byte) =>
      named[byte] !== undefined
        ? `\\${named[byte]}`
        : byte < 0x20
          ? `^${String.fromCharCode(byte + 64)}`
          : hex(byte),
    (byte) => (named[byte] !== undefined ? `\\${named[byte]}` : byte === 0x7f ? "^?" : hex(byte)),
    hex,
  ];
  const bytes = [...Buffer.from(path, "utf8")];
  return [
    ...new Set(
      styles.map((style) =>
        bytes
          .map((byte) => (byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : style(byte)))
          .join(""),
      ),
    ),
  ];
}

/**
 * Whether lsof's `-Fn` listing names an open file inside `folder` (or one of
 * its spellings), at any depth. Names are compared as lsof writes them.
 */
export function lsofListsFileInside(
  stdout: string,
  folders: ReadonlyArray<string>,
  foldCase: boolean,
): boolean {
  const spelled = [...new Set(folders.flatMap((folder) => [folder, ...lsofSpellings(folder)]))];
  return stdout
    .split("\n")
    .some(
      (line) =>
        line.startsWith("n/") &&
        spelled.some((folder) => pathInside(folder, line.slice(1), foldCase)),
    );
}

/**
 * Whether a Unix socket file sits anywhere inside `folder`; null when the walk
 * fails. A listener bound by a relative name shows in lsof without the folder,
 * but its socket file is here. Symlinks are not followed.
 */
export async function hasSocketFileIn(folder: string): Promise<boolean | null> {
  const pending = [folder];
  try {
    while (pending.length > 0) {
      const current = pending.pop()!;
      for (const entry of await NodeFS.promises.readdir(current, { withFileTypes: true })) {
        if (entry.isSocket()) return true;
        if (entry.isDirectory()) pending.push(NodePath.join(current, entry.name));
      }
    }
    return false;
  } catch {
    return null;
  }
}

/**
 * Whether any process may have a file open anywhere inside `folder`; null when
 * that cannot be ruled out. It reads every process's open files once instead
 * of `+D`, which walks the whole tree and times out on a dependency install,
 * and counts a socket file in the folder as open. Any failure, timeout or
 * oversized listing is null, which keeps the folder.
 */
export async function hasOpenFilesIn(folder: string): Promise<boolean | null> {
  const result = await run("lsof", ["-n", "-P", "-w", "-Fn"], undefined, 256 * 1024 * 1024);
  if (result.code !== 0 || result.stdout.length === 0) return null;
  const folders = [folder];
  try {
    const real = NodeFS.realpathSync(folder);
    if (real !== folder) folders.push(real);
  } catch {
    return null;
  }
  if (lsofListsFileInside(result.stdout, folders, HostProcessPlatform.defaultValue() === "darwin"))
    return true;
  const socket = await hasSocketFileIn(folder);
  return socket === false ? false : socket === true ? true : null;
}

export interface CloneSweepContext {
  /** Normalized (`normalizeRemoteUrl`) remotes of registered projects' repositories. */
  readonly registeredRemotes: ReadonlySet<string>;
  /** Projects, non-archived threads and live agent sessions, as `scratch prune` reads them. */
  readonly livePaths: ReadonlyArray<ScratchLivePath>;
  /** Working folders of running processes; null when they cannot be listed, which keeps every clone. */
  readonly processCwds: ReadonlyArray<string> | null;
  readonly now: number;
  readonly graceMs?: number;
  readonly foldCase: boolean;
  /** Absent: only the ancestry rule decides "merged". */
  readonly mergedPullRequest?: MergedPullRequestLookup | undefined;
  readonly openFilesIn?: (folder: string) => Promise<boolean | null>;
  /**
   * `package.json` names of registered repositories. A clone with no origin, or
   * with another one (a fork, a renamed repository), is still a copy of a
   * registered repository for its dependency installs when its name is one of
   * these. Only installs a package manager can write again go either way.
   */
  readonly sourceTreeNames?: ReadonlyArray<string>;
  /** How long a kept copy must be unchanged before its dependency installs go. */
  readonly dependencyIdleMs?: number;
  /** When an entry last changed. For tests, which can set mtimes but not ctimes. */
  readonly changedAt?: (stat: NodeFS.Stats) => number;
  /** App-owned directories (such as `<home>/verify`) that generic clone sweeping must never touch. */
  readonly excludeRoots?: ReadonlyArray<string>;
  /** Managed worktree roots whose direct children are protected project buckets. */
  readonly worktreeRoots?: ReadonlyArray<string>;
}

/** The newest change to the files git rewrites when someone works in a clone; null when unknown. */
function gitActivityMs(clone: string): number | null {
  let newest: number | null = null;
  for (const name of ["HEAD", "index", "FETCH_HEAD", "ORIG_HEAD", NodePath.join("logs", "HEAD")]) {
    try {
      const stat = NodeFS.statSync(NodePath.join(clone, ".git", name));
      newest = Math.max(newest ?? 0, stat.mtimeMs);
    } catch (cause) {
      // HEAD is in every clone; the others come and go.
      if (name === "HEAD" || (cause as NodeJS.ErrnoException).code !== "ENOENT") return null;
    }
  }
  return newest;
}

const minutes = (ms: number) => `${Math.max(0, Math.round(ms / 60_000))} min`;

/** Decides one candidate. Never changes anything on disk. */
export async function decideClone(
  candidate: CloneCandidate,
  context: CloneSweepContext,
): Promise<CloneDecision> {
  const clone = candidate.path;
  const facts = {
    origin: null as string | null,
    head: null as string | null,
    branch: null as string | null,
  };
  const decision = (action: CloneDecision["action"], reason: string): CloneDecision => ({
    ...candidate,
    action,
    reason,
    ...facts,
  });
  const keep = (reason: string) => decision("keep", reason);
  if (candidate.kind === "source-tree")
    return decision("report", "source tree without .git: reported only, never removed");

  const excluded = (context.excludeRoots ?? []).map(canonicalizeExisting);
  if (overlapsAnyRoot(clone, excluded, context.foldCase))
    return keep("overlaps an excluded app directory (managed separately)");

  const worktreeDirs = (context.worktreeRoots ?? []).map(canonicalizeExisting);
  if (isDirectWorktreeBucket(clone, worktreeDirs, context.foldCase))
    return keep("a managed worktree project bucket");

  let dotGit: NodeFS.Stats;
  try {
    if (NodeFS.lstatSync(clone).isSymbolicLink()) return keep("a symlink, not a folder");
    dotGit = NodeFS.lstatSync(NodePath.join(clone, ".git"));
  } catch (cause) {
    return keep(`cannot read it: ${errorText(cause)}`);
  }
  if (!dotGit.isDirectory()) return keep("a linked worktree or submodule (.git is not a folder)");

  const origin = await git(clone, "remote", "get-url", "origin");
  if (origin.code !== 0 || origin.stdout.length === 0) return keep("no origin remote");
  facts.origin = origin.stdout;
  if (!context.registeredRemotes.has(normalizeRemoteUrl(origin.stdout)))
    return keep("origin is not a registered project's repository");

  const owner = findLiveOwner(clone, candidate.root, context);
  if (owner !== undefined) return keep(`in use by ${owner.owner}`);

  const graceMs = context.graceMs ?? MERGED_CLONE_GRACE_MS;
  const activity = gitActivityMs(clone);
  if (activity === null) return keep("age unknown: cannot read .git/HEAD");
  if (!(context.now - activity >= graceMs))
    return keep(
      `changed ${minutes(context.now - activity)} ago, inside the ${minutes(graceMs)} grace period`,
    );

  const head = await git(clone, "rev-parse", "--verify", "HEAD^{commit}");
  if (head.code !== 0) return keep("no commit checked out");
  facts.head = head.stdout;
  const branch = await git(clone, "symbolic-ref", "--quiet", "--short", "HEAD");
  facts.branch = branch.code === 0 && branch.stdout.length > 0 ? branch.stdout : null;

  // Named in full so `status.showUntrackedFiles=no` cannot hide a file from the check.
  const status = await git(clone, "status", "--porcelain", "--untracked-files=all");
  if (status.code !== 0) return keep("git status failed");
  if (status.stdout.length > 0)
    return keep(`uncommitted or untracked files (${status.stdout.split("\n").length})`);

  const unpushed = await git(
    clone,
    "log",
    "--branches",
    "--not",
    "--remotes",
    "-n",
    "1",
    "--format=%H",
  );
  const detached = await git(clone, "rev-list", "-n", "1", "HEAD", "--not", "--remotes");
  if (unpushed.code !== 0 || detached.code !== 0) return keep("cannot list local commits");
  if (unpushed.stdout.length > 0 || detached.stdout.length > 0)
    return keep("has commits that are on no remote");

  const stash = await git(clone, "stash", "list");
  if (stash.code !== 0) return keep("cannot list stashes");
  if (stash.stdout.length > 0) return keep("has a stash");

  // A linked worktree keeps its HEAD, index and commits inside this clone's .git.
  const worktrees = await git(clone, "worktree", "list", "--porcelain");
  if (worktrees.code !== 0) return keep("cannot list linked worktrees");
  if (worktrees.stdout.split("\n").filter((line) => line.startsWith("worktree ")).length > 1)
    return keep("has linked worktrees");

  // Also reject clones that contain an ignored nested repository or a linked
  // worktree belonging to another repository, which `git status` and this
  // clone's `git worktree list` both miss.
  const nestedReason = nestedGitKeepReason(clone, await inspectNestedGitCheckouts(clone));
  if (nestedReason !== null) return keep(nestedReason);

  if (context.processCwds === null) return keep("cannot list running processes");
  const cwd = context.processCwds.find((path) => pathInside(clone, path, context.foldCase));
  if (cwd !== undefined) return keep(`a process is working in ${cwd}`);
  const open = await (context.openFilesIn ?? hasOpenFilesIn)(clone);
  if (open !== false)
    return keep(open === null ? "cannot check for open files" : "a process has a file open in it");

  const symbolic = await git(
    clone,
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  );
  let base: string | null =
    symbolic.code === 0 && symbolic.stdout.length > 0 ? symbolic.stdout : null;
  for (const name of ["origin/main", "origin/master"]) {
    if (base !== null) break;
    if ((await git(clone, "rev-parse", "--verify", "--quiet", `${name}^{commit}`)).code === 0)
      base = name;
  }
  let removeReason: string | null = null;
  if (base !== null && (await git(clone, "merge-base", "--is-ancestor", "HEAD", base)).code === 0) {
    removeReason = `merged: HEAD is in ${base}; clean, nothing unpushed, unused`;
  } else {
    const number =
      (await context.mergedPullRequest?.({ clone, branch: facts.branch, head: head.stdout })) ??
      null;
    if (number !== null) {
      removeReason = `merged: pull request #${number}; clean, nothing unpushed, unused`;
    }
  }
  if (removeReason !== null) {
    // Re-check asynchronously after open-file and merge checks so late tracked
    // edits, external linked worktrees, or nested checkouts created during those
    // awaits are never marked removable without blocking the event loop.
    const postCheckReason = await recheckCloneCleanAndSafe(clone, head.stdout);
    if (postCheckReason !== null) return keep(postCheckReason);
    return decision("remove", removeReason);
  }
  return keep(
    `not merged: HEAD is not in ${base ?? "the remote default branch"} and ${
      context.mergedPullRequest === undefined
        ? "pull requests were not checked"
        : "no merged pull request has this head"
    }`,
  );
}

/** Every candidate under `roots`, decided. Nothing is removed. */
export async function planCloneSweep(
  roots: ReadonlyArray<string>,
  context: CloneSweepContext,
  options: Parameters<typeof findClones>[1] = {},
): Promise<ReadonlyArray<CloneDecision>> {
  const excludeRoots = options.excludeRoots ?? context.excludeRoots;
  const worktreeRoots = options.worktreeRoots ?? context.worktreeRoots;
  const findOptions: Parameters<typeof findClones>[1] = {
    ...options,
    foldCase: options.foldCase ?? context.foldCase,
    ...(excludeRoots === undefined ? {} : { excludeRoots }),
    ...(worktreeRoots === undefined ? {} : { worktreeRoots }),
  };
  const decideContext: CloneSweepContext =
    worktreeRoots === undefined ? context : { ...context, worktreeRoots };
  const decisions: Array<CloneDecision> = [];
  for (const candidate of await findClones(roots, findOptions))
    decisions.push(await decideClone(candidate, decideContext));
  return decisions;
}

export interface CloneRemoval {
  readonly result: "removed" | "skipped" | "failed";
  readonly detail?: string;
  /** The dated parent folder, when the clone was its only entry and it went too. */
  readonly removedParent?: string;
}

/**
 * Removes one clone decided removable, after deciding it again with
 * `context` (read just before). Only the clone's own folder goes, and its
 * dated parent if that is left empty; symlinks inside are unlinked, never
 * followed, and a clone that is not really inside its root is left.
 */
export async function removeClone(
  decision: CloneDecision,
  context: CloneSweepContext,
): Promise<CloneRemoval> {
  if (decision.action !== "remove" || decision.kind !== "clone")
    return { result: "skipped", detail: "not removable" };
  const again = await decideClone(decision, context);
  if (again.action !== "remove")
    return { result: "skipped", detail: `changed since the check: ${again.reason}` };

  let root: string;
  let real: string;
  let realStat: NodeFS.BigIntStats;
  try {
    root = NodeFS.realpathSync(decision.root);
    real = NodeFS.realpathSync(decision.path);
    const excluded = (context.excludeRoots ?? []).map(canonicalizeExisting);
    if (
      real !== decision.path ||
      real === root ||
      !pathInside(root, real, false) ||
      overlapsAnyRoot(real, excluded, context.foldCase)
    )
      return { result: "skipped", detail: "not a real folder inside its root" };
    realStat = NodeFS.lstatSync(real, { bigint: true });
    if (realStat.isSymbolicLink() || !realStat.isDirectory())
      return { result: "skipped", detail: "not a real folder inside its root" };
  } catch (cause) {
    return { result: "failed", detail: errorText(cause) };
  }

  // Atomically quarantine the clone to a sibling hidden folder before the final
  // non-blocking revalidation. Once moved, concurrent writers targeting `real`
  // cannot race into `staged`, while edits made before rename stay in `staged`
  // and are restored if detected.
  const parent = NodePath.dirname(real);
  const staged = NodePath.join(
    parent,
    `.specwithcode-sweep-${NodePath.basename(real)}-${process.pid}-${NodeCrypto.randomBytes(6).toString("hex")}`,
  );
  try {
    NodeFS.renameSync(real, staged);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT")
      return { result: "skipped", detail: "clone disappeared before quarantine" };
    return { result: "failed", detail: `cannot quarantine clone: ${errorText(cause)}` };
  }

  const restoreStaged = (): boolean => {
    try {
      if (NodeFS.existsSync(real)) return false;
      NodeFS.renameSync(staged, real);
      return true;
    } catch {
      return false;
    }
  };

  try {
    let stagedStat: NodeFS.BigIntStats;
    try {
      stagedStat = NodeFS.lstatSync(staged, { bigint: true });
    } catch (cause) {
      restoreStaged();
      return { result: "failed", detail: `cannot inspect quarantined clone: ${errorText(cause)}` };
    }
    if (
      stagedStat.isSymbolicLink() ||
      !stagedStat.isDirectory() ||
      stagedStat.dev !== realStat.dev ||
      stagedStat.ino !== realStat.ino
    ) {
      restoreStaged();
      return { result: "skipped", detail: "changed since the check: directory identity changed" };
    }

    const openBefore = await (context.openFilesIn ?? hasOpenFilesIn)(staged);
    if (openBefore !== false) {
      const restored = restoreStaged();
      const base =
        openBefore === null ? "cannot check for open files" : "a process has a file open in it";
      return {
        result: "skipped",
        detail: restored
          ? `changed since the check: ${base}`
          : `changed since the check: ${base} (preserved at ${staged})`,
      };
    }

    const boundaryReason = await recheckCloneCleanAndSafe(staged, again.head);
    if (boundaryReason !== null) {
      const restored = restoreStaged();
      return {
        result: "skipped",
        detail: restored
          ? `changed since the check: ${boundaryReason}`
          : `changed since the check: ${boundaryReason} (preserved at ${staged})`,
      };
    }

    const openAfter = await (context.openFilesIn ?? hasOpenFilesIn)(staged);
    if (openAfter !== false) {
      const restored = restoreStaged();
      const base =
        openAfter === null ? "cannot check for open files" : "a process has a file open in it";
      return {
        result: "skipped",
        detail: restored
          ? `changed since the check: ${base}`
          : `changed since the check: ${base} (preserved at ${staged})`,
      };
    }

    await NodeFS.promises.rm(staged, { recursive: true });
    // Only scratch roots remove empty dated parents; managed worktree project
    // buckets (even ones whose project name starts with YYYY-MM-DD) stay intact.
    if (
      decision.rootKind !== "worktrees" &&
      parent !== root &&
      pathInside(root, parent, false) &&
      /^\d{4}-\d{2}-\d{2}/.test(NodePath.basename(parent)) &&
      (await NodeFS.promises.readdir(parent)).length === 0
    ) {
      await NodeFS.promises.rmdir(parent);
      return { result: "removed", removedParent: parent };
    }
    return { result: "removed" };
  } catch (cause) {
    restoreStaged();
    return { result: "failed", detail: errorText(cause) };
  }
}

export interface DependencyPruneDecision extends CloneCandidate {
  readonly action: "prune" | "keep";
  readonly reason: string;
  /** The `node_modules` folders that would go, as absolute paths. */
  readonly installs: ReadonlyArray<string>;
}

/**
 * `node_modules` folders beside a `package.json`, at most a few folders below
 * `tree`, that a package manager wrote: the copy has a lockfile and the folder
 * has the manager's state file, or holds only links into a root install that
 * has one. Hidden folders and the installs themselves are not entered, a
 * symlinked `node_modules` is not an install of this copy, and in a clone a
 * `node_modules` with a tracked file in it is source, not an install.
 */
export async function findDependencyInstalls(
  tree: string,
  kind: CloneCandidate["kind"],
  options: {
    readonly pinBeforeQualify?: (install: string) => (() => boolean) | null;
  } = {},
): Promise<ReadonlyArray<string>> {
  const installs: Array<string> = [];
  const pending: Array<readonly [string, number]> = [[tree, 0]];
  let budget = DEPENDENCY_FIND_LIMIT;
  while (pending.length > 0 && budget > 0) {
    const [folder, depth] = pending.shift()!;
    budget -= 1;
    let entries: Array<NodeFS.Dirent>;
    try {
      entries = await NodeFS.promises.readdir(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    // Never cross into a nested Git checkout, submodule, or foreign linked
    // worktree whose index the enclosing repository's `git ls-files` cannot see.
    if (depth > 0 && entries.some((entry) => entry.name === ".git")) continue;
    const manifest = entries.some((entry) => entry.name === "package.json" && entry.isFile());
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const path = NodePath.join(folder, entry.name);
      if (entry.name === "node_modules") {
        if (manifest) installs.push(path);
      } else if (depth < DEPENDENCY_FIND_DEPTH && !entry.name.startsWith(".")) {
        pending.push([path, depth + 1]);
      }
    }
  }
  // Only what a package manager wrote and can write again: the copy has a
  // lockfile, and each folder carries the manager's state file or, in a
  // workspace, nothing but links into the root install.
  if (!LOCKFILES.some((name) => NodeFS.existsSync(NodePath.join(tree, name)))) return [];
  const rootInstalled = hasInstallState(NodePath.join(tree, "node_modules"));
  const written: Array<string> = [];
  for (const install of installs) {
    if (await hasNestedGitBoundary(tree, install)) continue;
    const verifyPin = options.pinBeforeQualify ? options.pinBeforeQualify(install) : () => true;
    if (verifyPin === null) continue;
    if (!hasInstallState(install) && !(rootInstalled && (await onlyLinks(install)))) continue;
    if (!verifyPin()) continue;
    if (kind === "clone") {
      const tracked = await git(tree, "ls-files", "-z", "--", NodePath.relative(tree, install));
      if (tracked.code !== 0 || tracked.stdout.length > 0) continue;
    }
    if (!verifyPin() || (await hasNestedGitBoundary(tree, install))) continue;
    written.push(install);
  }
  return written;
}

/** Written by pnpm, npm and yarn at the end of every install. */
export const INSTALL_STATE_FILES = [".modules.yaml", ".package-lock.json", ".yarn-integrity"];
/** With one of these in the copy, the same install can be made again. */
const LOCKFILES = [
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

function hasInstallState(install: string): boolean {
  return INSTALL_STATE_FILES.some((name) => {
    try {
      return NodeFS.lstatSync(NodePath.join(install, name)).isFile();
    } catch {
      return false;
    }
  });
}

/**
 * A workspace package's `node_modules` as pnpm leaves it: links to packages,
 * scope folders of links, and hidden entries (`.bin`, tool caches). A real
 * package folder or file in it was put there by hand and keeps it.
 */
async function onlyLinks(install: string): Promise<boolean> {
  try {
    for (const entry of await NodeFS.promises.readdir(install, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() || !entry.name.startsWith("@")) return false;
      const scoped = await NodeFS.promises.readdir(NodePath.join(install, entry.name), {
        withFileTypes: true,
      });
      if (!scoped.every((link) => link.isSymbolicLink())) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * The newest change in `tree`, stopping at the first one after `cutoff`.
 * Entries are read with lstat, so a symlink counts by its own time and is
 * never followed. An install or `.git/objects` counts by its own time only
 * (`isOpaqueFolder`), which is what an install in progress or a commit moves.
 */
export async function changedAfter(
  tree: string,
  cutoff: number,
  timeOf: (stat: NodeFS.Stats) => number,
): Promise<
  | { readonly state: "idle"; readonly newestMs: number }
  | { readonly state: "changed"; readonly at: number }
  | { readonly state: "unknown"; readonly reason: string }
> {
  const pending = [tree];
  let newest = 0;
  let entries = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    entries += 1;
    if (entries > DEPENDENCY_IDLE_WALK_LIMIT)
      return { state: "unknown", reason: `more than ${DEPENDENCY_IDLE_WALK_LIMIT} entries` };
    let stat: NodeFS.Stats;
    try {
      stat = await NodeFS.promises.lstat(current);
    } catch (cause) {
      return { state: "unknown", reason: `cannot read ${current}: ${errorText(cause)}` };
    }
    const changed = timeOf(stat);
    if (!Number.isFinite(changed)) return { state: "unknown", reason: `no time for ${current}` };
    if (changed > cutoff) return { state: "changed", at: changed };
    newest = Math.max(newest, changed);
    if (!stat.isDirectory() || (current !== tree && isOpaqueFolder(current))) continue;
    try {
      for (const name of await NodeFS.promises.readdir(current))
        pending.push(NodePath.join(current, name));
    } catch (cause) {
      return { state: "unknown", reason: `cannot list ${current}: ${errorText(cause)}` };
    }
  }
  return { state: "idle", newestMs: newest };
}

const hours = (ms: number) => `${Math.max(0, Math.round(ms / 3_600_000))} h`;

/**
 * Whether a copy the sweep leaves in place may lose its dependency installs.
 * Null when it is not such a copy: it is about to be removed whole, it is a
 * clone whose origin and `package.json` name are no registered repository's,
 * or it has no installs.
 *
 * The installs go only when the copy is a real folder, no project,
 * non-archived thread or live agent session is bound to it, to a folder in it
 * or to a folder around it below the scan root, no process works in it or has
 * a file open in it, and nothing but the installs changed for
 * `dependencyIdleMs`. Anything that cannot be read keeps them. Never changes
 * anything on disk.
 */
export async function decideDependencyPrune(
  decision: CloneDecision,
  context: CloneSweepContext,
): Promise<DependencyPruneDecision | null> {
  const tree = decision.path;
  if (decision.action === "remove") return null;
  if (decision.kind === "clone") {
    try {
      // A linked worktree or submodule belongs to another repository's folder
      // (managed worktree dependency pruning is governed by worktreeCleanupSweep).
      if (!NodeFS.lstatSync(NodePath.join(tree, ".git")).isDirectory()) return null;
    } catch {
      return null;
    }
    if (
      !(
        decision.origin !== null &&
        context.registeredRemotes.has(normalizeRemoteUrl(decision.origin))
      )
    ) {
      try {
        const manifest = JSON.parse(
          await NodeFS.promises.readFile(NodePath.join(tree, "package.json"), "utf8"),
        ) as { name?: unknown };
        if (typeof manifest.name !== "string") return null;
        if (!(context.sourceTreeNames ?? []).includes(manifest.name)) return null;
      } catch {
        return null;
      }
    }
  }
  try {
    if (!NodeFS.lstatSync(tree).isDirectory()) return null;
  } catch {
    return null;
  }
  const installs = await findDependencyInstalls(tree, decision.kind);
  if (installs.length === 0) return null;
  const candidate: CloneCandidate = {
    path: tree,
    root: decision.root,
    kind: decision.kind,
    ...(decision.rootKind === undefined ? {} : { rootKind: decision.rootKind }),
  };
  const keep = (reason: string): DependencyPruneDecision => ({
    ...candidate,
    action: "keep",
    reason,
    installs,
  });

  const excluded = (context.excludeRoots ?? []).map(canonicalizeExisting);
  if (
    overlapsAnyRoot(tree, excluded, context.foldCase) ||
    installs.some((install) => overlapsAnyRoot(install, excluded, context.foldCase))
  )
    return keep("overlaps an excluded app directory (managed separately)");

  const owner = findLiveOwner(tree, decision.root, context);
  if (owner !== undefined) return keep(`in use by ${owner.owner}`);
  if (context.processCwds === null) return keep("cannot list running processes");
  const cwd = context.processCwds.find((path) => pathInside(tree, path, context.foldCase));
  if (cwd !== undefined) return keep(`a process is working in ${cwd}`);
  const open = await (context.openFilesIn ?? hasOpenFilesIn)(tree);
  if (open !== false)
    return keep(open === null ? "cannot check for open files" : "a process has a file open in it");

  const idleMs = context.dependencyIdleMs ?? IDLE_DEPENDENCIES_MS;
  const timeOf = context.changedAt ?? changedAt;
  const recent = (at: number) =>
    keep(`changed ${hours(context.now - at)} ago, inside the ${hours(idleMs)} idle period`);
  // An install that only updates packages rewrites its state file, not the folder.
  for (const install of installs)
    for (const name of INSTALL_STATE_FILES) {
      try {
        const at = timeOf(NodeFS.lstatSync(NodePath.join(install, name)));
        if (at > context.now - idleMs) return recent(at);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
          return keep(`age unknown: cannot read ${name}: ${errorText(cause)}`);
      }
    }
  const age = await changedAfter(tree, context.now - idleMs, timeOf);
  if (age.state === "unknown") return keep(`age unknown: ${age.reason}`);
  if (age.state === "changed") return recent(age.at);
  return {
    ...candidate,
    action: "prune",
    reason: `unused and unchanged for ${hours(context.now - age.newestMs)}`,
    installs,
  };
}

export interface DependencyPruneResult {
  readonly result: "pruned" | "skipped" | "failed";
  readonly detail?: string;
  /** The installs that went. */
  readonly removed: ReadonlyArray<string>;
}

/**
 * Removes the dependency installs of one copy decided prunable, after
 * deciding it again with `context` (read just before). Only folders named
 * `node_modules` that are real folders inside the copy go; symlinks inside
 * them are unlinked, never followed. Nothing else in the copy is touched.
 */
export async function pruneDependencies(
  decision: CloneDecision,
  context: CloneSweepContext,
): Promise<DependencyPruneResult> {
  const again = await decideDependencyPrune(decision, context);
  if (again === null) return { result: "skipped", detail: "nothing to prune", removed: [] };
  if (again.action !== "prune")
    return { result: "skipped", detail: `changed since the check: ${again.reason}`, removed: [] };
  const removed: Array<string> = [];
  try {
    const root = NodeFS.realpathSync(decision.root);
    const tree = NodeFS.realpathSync(decision.path);
    if (tree !== decision.path || tree === root || !pathInside(root, tree, false))
      return { result: "skipped", detail: "not a real folder inside its root", removed };
    for (const install of again.installs) {
      if (
        NodePath.basename(install) !== "node_modules" ||
        NodeFS.realpathSync(install) !== install ||
        !pathInside(tree, install, false) ||
        !NodeFS.lstatSync(install).isDirectory() ||
        (await hasNestedGitBoundary(tree, install))
      )
        continue;
      const staged = NodePath.join(
        NodePath.dirname(install),
        `.specwithcode-prune-${process.pid}-${NodeCrypto.randomBytes(6).toString("hex")}`,
      );
      try {
        NodeFS.renameSync(install, staged);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw cause;
      }
      if (await hasNestedGitInSubtree(staged)) {
        try {
          if (!NodeFS.existsSync(install)) NodeFS.renameSync(staged, install);
        } catch {
          // Best-effort restore when a concurrent actor raced the rename.
        }
        continue;
      }
      await NodeFS.promises.rm(staged, { recursive: true });
      removed.push(install);
    }
    return removed.length === 0
      ? { result: "skipped", detail: "no install is a real folder inside the copy", removed }
      : { result: "pruned", removed };
  } catch (cause) {
    return { result: "failed", detail: errorText(cause), removed };
  }
}

/** SQL for `registeredRepositories`; the CLI runs it over its read-only live connection. */
export const CLONE_SWEEP_PROJECTS_SQL = `
  SELECT workspace_root, workspace_settings_json FROM projection_projects WHERE deleted_at IS NULL
`;

/**
 * Who keeps a clone: every project, every thread that is not archived, every
 * live agent session, and the projects' own checkouts.
 */
export function cloneSweepLivePaths(
  bindings: WorktreeBindings,
  checkouts: ReadonlyArray<string>,
): ReadonlyArray<ScratchLivePath> {
  return [
    ...bindings.projects.map((owner) => ({
      paths: owner.paths,
      owner: `project ${owner.workspaceRoot}`,
    })),
    ...bindings.threads
      .filter((owner) => !owner.archived)
      .map((owner) => ({
        paths: owner.paths,
        owner: `thread ${owner.threadId} (${worktreeThreadState(owner)})`,
      })),
    ...bindings.sessions.map((owner) => ({
      paths: owner.paths,
      owner: `agent session${owner.threadId === null ? "" : ` of thread ${owner.threadId}`}`,
    })),
    ...checkouts.map((checkout) => ({ paths: [checkout], owner: `project checkout ${checkout}` })),
  ];
}

/**
 * Where clones are looked for: the app's scratch folder, managed worktrees
 * folders (for stray full clones beside linked worktrees), the system temp
 * folders, and each project's `scratch` and `.artifacts`.
 */
export function cloneSweepRoots(
  home: string,
  projectRoots: ReadonlyArray<string>,
  worktreeRoots: ReadonlyArray<string> = [NodePath.join(home, "worktrees")],
  foldCase = false,
): ReadonlyArray<string> {
  const safeWorktreeRoots = worktreeRoots.filter((root) =>
    isSafeManagedWorktreeRoot(root, home, foldCase),
  );
  return [
    ...new Set([
      NodePath.join(home, "scratch"),
      ...safeWorktreeRoots,
      NodeOS.tmpdir(),
      ...(NodePath.sep === "/" ? ["/tmp"] : []),
      ...projectRoots.flatMap((root) => [
        NodePath.join(root, "scratch"),
        NodePath.join(root, ".artifacts"),
      ]),
    ]),
  ];
}
