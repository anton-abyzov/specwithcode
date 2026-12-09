// @effect-diagnostics nodeBuiltinImport:off - bundles and worktrees are plain Git and file copies.
/**
 * Git transport for handoff checkpoints: an incremental bundle of the hidden
 * ref travels to the destination, lands on a per-source incoming ref, and
 * the checkpoint tree is applied as uncommitted changes on the base commit:
 * in a new worktree, or in the project folder when its Use worktrees switch is
 * off. Secret files are copied from the destination's own project root, never
 * sent.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { HANDOFF_MAX_BUNDLE_BYTES } from "@specweave-studio/contracts";

import { remoteEnv, runGit } from "../fleet/folderTransfer/git.ts";
import { canonicalOrigin } from "../fleet/handoffGitTypes.ts";
import { refComponent } from "./checkpointGit.ts";

export const HANDOFF_INCOMING_REF_PREFIX = "refs/specwithcode/incoming/";
const CANDIDATES_MAX = 48;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export class BundleError extends Error {
  readonly code: "invalid" | "too_large" | "missing_prerequisites" | "mismatch" | "failed";
  constructor(code: BundleError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export function isCommitSha(value: string): boolean {
  return SHA.test(value);
}

/** `refs/specwithcode/incoming/<sourceEnvironmentId>/<sourceThreadId>` */
export function incomingRef(sourceEnvironmentId: string, sourceThreadId: string): string {
  return `${HANDOFF_INCOMING_REF_PREFIX}${refComponent(sourceEnvironmentId)}/${refComponent(sourceThreadId)}`;
}

/**
 * Commits the destination may already have: the base commit, its first-parent
 * ancestors at growing distances, and the tips of `origin`. The destination
 * answers with the ones it holds, which become the bundle's prerequisites.
 */
export async function negotiationCandidates(root: string, baseCommit: string): Promise<string[]> {
  const out = new Set<string>([baseCommit]);
  const history = await runGit(
    root,
    ["rev-list", "--first-parent", "--max-count=1024", baseCommit],
    { allowFailure: true },
  );
  const ancestors = history.stdout.split("\n").filter(isCommitSha);
  for (let step = 1; step < ancestors.length && out.size < CANDIDATES_MAX / 2; step *= 2) {
    out.add(ancestors[step]!);
  }
  // The oldest one read: a machine that holds only the start of the history still names it.
  const oldest = ancestors.at(-1);
  if (oldest !== undefined) out.add(oldest);
  const remotes = await runGit(
    root,
    ["for-each-ref", "--format=%(objectname)", "--count=64", "refs/remotes/origin"],
    { allowFailure: true },
  );
  for (const sha of remotes.stdout.split("\n")) {
    if (out.size >= CANDIDATES_MAX) break;
    if (isCommitSha(sha)) out.add(sha);
  }
  return [...out];
}

/** The candidates present here as commits, in input order. */
export async function knownCommits(
  root: string,
  candidates: ReadonlyArray<string>,
): Promise<string[]> {
  const valid = candidates.filter(isCommitSha).slice(0, CANDIDATES_MAX);
  if (valid.length === 0) return [];
  const result = await runGit(
    root,
    ["rev-list", "--no-walk", "--ignore-missing", ...valid.map((sha) => `${sha}^{commit}`)],
    { allowFailure: true },
  );
  if (result.code !== 0) {
    const found: string[] = [];
    for (const sha of valid) {
      const probe = await runGit(root, ["cat-file", "-e", `${sha}^{commit}`], {
        allowFailure: true,
      });
      if (probe.code === 0) found.push(sha);
    }
    return found;
  }
  const present = new Set(result.stdout.split("\n").filter(isCommitSha));
  return valid.filter((sha) => present.has(sha));
}

/** The canonical `origin` of the repository at `root` (`host/owner/name`), or null without one. */
export async function originOf(
  root: string,
  env?: Readonly<Record<string, string | undefined>>,
): Promise<string | null> {
  const result = await runGit(root, ["remote", "get-url", "origin"], {
    allowFailure: true,
    ...(env === undefined ? {} : { env }),
  }).catch(() => null);
  if (result === null || result.code !== 0) return null;
  return canonicalOrigin(result.stdout.trim());
}

/** How deep under the project folder a checkout of the wanted origin is looked for. */
const LOCATE_MAX_DEPTH = 4;
/** How many folders one search may read before it gives up and reports what it found. */
const LOCATE_MAX_FOLDERS = 4000;
const LOCATE_SKIPPED = new Set(["node_modules", "dist", "build", "target", "vendor"]);

/**
 * Main checkouts under `projectRoot` (itself included), nearest first. A
 * folder whose `.git` is a file is a linked worktree or a submodule of another
 * checkout and is left out: its repository is counted where it lives.
 */
async function checkoutsUnder(projectRoot: string): Promise<string[]> {
  const found: string[] = [];
  let level = [projectRoot];
  let read = 0;
  for (let depth = 0; depth <= LOCATE_MAX_DEPTH && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const folder of level) {
      if ((read += 1) > LOCATE_MAX_FOLDERS) return found;
      const entries = await NodeFSP.readdir(folder, { withFileTypes: true }).catch(() => []);
      const git = entries.find((entry) => entry.name === ".git");
      if (git?.isDirectory() === true) found.push(folder);
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || LOCATE_SKIPPED.has(entry.name)) {
          continue;
        }
        next.push(NodePath.join(folder, entry.name));
      }
    }
    level = next;
  }
  return found;
}

export const noCheckoutOf = (origin: string) =>
  new BundleError(
    "invalid",
    `This machine's copy of the project has no checkout of ${origin}, the repository this thread works in. Add that repository to the project folder here, then hand off again. Nothing was sent.`,
  );

export interface LocatedRepository {
  /** The repository's top level on this machine. */
  readonly root: string;
  /** Where it sits relative to this machine's project folder, in the wire form. */
  readonly repositoryPath: string;
  /** Its canonical origin here, or null without one. */
  readonly origin: string | null;
}

/**
 * The repository a handoff member means on this machine. The same relative
 * path is used when the repository there has the member's origin, or when the
 * member has none to compare. Otherwise this machine's own checkout of that
 * origin inside the project folder is used, wherever it sits: two machines
 * may have linked different folders of one umbrella as the project. The
 * repository the project folder itself sits in is looked at only when no
 * checkout inside the folder has the origin. More than one checkout of the
 * origin is refused, and so is none, except that a repository at the same
 * path with no origin of its own is answered with `origin: null`: the caller
 * takes it only when it holds a commit of the member's history. A
 * repository's history is never written into another repository.
 */
export async function locateRepository(input: {
  readonly projectRoot: string;
  readonly repositoryPath: string;
  /** The member's canonical origin on the source; undefined from a source that sends none. */
  readonly origin: string | null | undefined;
}): Promise<LocatedRepository> {
  const wanted = input.origin ?? null;
  /** The repository at the same path when it has no origin to compare. */
  let unnamed: string | null = null;
  const samePath = await resolveRepositoryPath(input.projectRoot, input.repositoryPath).then(
    (root) => ({ root, error: null }),
    (error: unknown) => ({ root: null, error }),
  );
  if (samePath.root !== null) {
    const origin = await originOf(samePath.root);
    if (wanted === null || origin === wanted) {
      return { root: samePath.root, repositoryPath: input.repositoryPath, origin };
    }
    if (origin === null) unnamed = samePath.root;
  } else if (wanted === null) {
    throw samePath.error;
  }
  const seen = new Set<string>();
  const withOrigin = async (candidates: ReadonlyArray<string>) => {
    const found: string[] = [];
    for (const candidate of candidates) {
      const real = await NodeFSP.realpath(candidate).catch(() => candidate);
      if (seen.has(real)) continue;
      seen.add(real);
      if ((await originOf(candidate)) === wanted) found.push(candidate);
    }
    return found;
  };
  let matches = await withOrigin(await checkoutsUnder(input.projectRoot));
  if (matches.length === 0) {
    // The project folder may itself sit inside the repository.
    const above = await runGit(input.projectRoot, ["rev-parse", "--show-toplevel"], {
      allowFailure: true,
    }).catch(() => null);
    if (above !== null && above.code === 0 && above.stdout.trim().length > 0) {
      matches = await withOrigin([above.stdout.trim()]);
    }
  }
  if (matches.length === 0 && unnamed !== null) {
    return { root: unnamed, repositoryPath: input.repositoryPath, origin: null };
  }
  if (matches.length === 0) {
    throw noCheckoutOf(wanted!);
  }
  if (matches.length > 1) {
    throw new BundleError(
      "invalid",
      `This machine's copy of the project holds ${matches.length} checkouts of ${wanted}, so it cannot tell which one the thread continues in. Nothing was sent.`,
    );
  }
  const repositoryPath = await repositoryPathFor(input.projectRoot, matches[0]!);
  // Confirms the answered path leads back to the same folder, in the form every later step reads.
  const root = await resolveRepositoryPath(input.projectRoot, repositoryPath);
  return { root, repositoryPath, origin: wanted };
}

/**
 * What the source does with a destination's answer: the commits to leave out
 * of the bundle, and the path the destination holds the repository at. An
 * answer from a build that does not compare origins, naming no commit in
 * common, is refused: the repository at that path there may be another one,
 * and the whole history would be written into it.
 */
export function adoptNegotiation(input: {
  readonly destinationLabel: string;
  readonly repositoryPath: string;
  /** The repository's canonical origin here, null without one. */
  readonly origin: string | null;
  readonly answer: {
    readonly known: ReadonlyArray<string>;
    readonly repositoryPath?: string | undefined;
  };
}): { readonly known: ReadonlyArray<string>; readonly repositoryPath: string } {
  if (
    input.origin !== null &&
    input.answer.repositoryPath === undefined &&
    input.answer.known.length === 0
  ) {
    throw new BundleError(
      "invalid",
      `${input.destinationLabel} holds none of this repository's commits where its project expects ${input.origin}. The folder there may be a different repository, and its SpecWithCode is from before repositories were matched by origin. Update SpecWithCode on ${input.destinationLabel}, then hand off again. Nothing was sent.`,
    );
  }
  return {
    known: input.answer.known,
    repositoryPath: input.answer.repositoryPath ?? input.repositoryPath,
  };
}

/** How long a destination waits for its own `origin` before it answers with what it holds. */
export const NEGOTIATE_FETCH_TIMEOUT_MS = 8_000;

/**
 * Brings this repository's `origin` branches up to date, so commits that are
 * already pushed need not travel in a bundle. Never throws: a repository
 * without an origin, no network or a slow remote only means a larger bundle.
 */
export async function fetchOrigin(
  root: string,
  timeoutMs: number = NEGOTIATE_FETCH_TIMEOUT_MS,
): Promise<boolean> {
  if ((await originOf(root)) === null) return false;
  const result = await runGit(
    root,
    ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "origin"],
    // No prompt for a passphrase or a host key: it fails at once instead.
    { allowFailure: true, timeoutMs, env: remoteEnv() },
  ).catch(() => null);
  return result !== null && result.code === 0;
}

export interface BundleFile {
  readonly path: string;
  readonly bytes: number;
  readonly dispose: () => Promise<void>;
}

/**
 * Bundles `ref` (which must point at `commit`) minus everything reachable
 * from `exclude`. Fails with `too_large` past the handoff bundle cap.
 */
export async function createBundle(input: {
  readonly root: string;
  readonly ref: string;
  readonly commit: string;
  readonly exclude: ReadonlyArray<string>;
  readonly maxBytes?: number;
  /** What lifts the limit, said after the refusal ("Update SpecWithCode on M5 ..."). */
  readonly overLimitHint?: string;
  /** The environment that opens the repository `ref` is in, when not the one `root` opens. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}): Promise<BundleFile> {
  const env = input.env === undefined ? {} : { env: input.env };
  const tip = await runGit(input.root, ["rev-parse", "--verify", "-q", `${input.ref}^{commit}`], {
    allowFailure: true,
    ...env,
  });
  if (tip.code !== 0 || tip.stdout.trim() !== input.commit) {
    throw new BundleError("mismatch", "The checkpoint ref moved; write a new checkpoint first.");
  }
  const scratch = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "swc-handoff-bundle-"));
  const dispose = () => NodeFSP.rm(scratch, { recursive: true, force: true });
  try {
    const file = NodePath.join(scratch, "checkpoint.bundle");
    const exclude = input.exclude.filter((sha) => isCommitSha(sha) && sha !== input.commit);
    await runGit(
      input.root,
      ["bundle", "create", "--quiet", file, input.ref, ...exclude.map((sha) => `^${sha}`)],
      env,
    );
    const bytes = (await NodeFSP.stat(file)).size;
    if (bytes > (input.maxBytes ?? HANDOFF_MAX_BUNDLE_BYTES)) {
      throw new BundleError(
        "too_large",
        `The checkpoint bundle is ${Math.ceil(bytes / 1_048_576)} MB, over the ${Math.round((input.maxBytes ?? HANDOFF_MAX_BUNDLE_BYTES) / 1_048_576)} MB handoff limit.${input.overLimitHint === undefined ? "" : ` ${input.overLimitHint}`}`,
      );
    }
    return { path: file, bytes, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/**
 * Verifies a received bundle against this repository and fetches its one
 * head into `targetRef`, which must then equal `commit`.
 */
export async function applyBundle(input: {
  readonly root: string;
  readonly bundlePath: string;
  readonly commit: string;
  readonly targetRef: string;
}): Promise<void> {
  const verify = await runGit(input.root, ["bundle", "verify", input.bundlePath], {
    allowFailure: true,
  });
  if (verify.code !== 0) {
    throw /prerequisite|lacks/i.test(verify.stderr)
      ? new BundleError("missing_prerequisites", "This repository lacks the bundle's base commits.")
      : new BundleError("invalid", "The checkpoint bundle failed verification.");
  }
  const heads = (await runGit(input.root, ["bundle", "list-heads", input.bundlePath])).stdout
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length === 2 && isCommitSha(parts[0]!));
  const head = heads.find(([sha]) => sha === input.commit);
  if (heads.length !== 1 || head === undefined) {
    throw new BundleError("mismatch", "The bundle does not carry the expected checkpoint.");
  }
  await runGit(input.root, [
    "fetch",
    "--quiet",
    "--no-tags",
    "--no-write-fetch-head",
    input.bundlePath,
    `+${head[1]}:${input.targetRef}`,
  ]);
  await pinCommit({ root: input.root, commit: input.commit, targetRef: input.targetRef });
}

/** Points `targetRef` at a commit this repository already holds. */
export async function pinCommit(input: {
  readonly root: string;
  readonly commit: string;
  readonly targetRef: string;
}): Promise<void> {
  const known = await knownCommits(input.root, [input.commit]);
  if (known.length !== 1) {
    throw new BundleError("missing_prerequisites", "This repository lacks the checkpoint commit.");
  }
  await runGit(input.root, ["update-ref", input.targetRef, input.commit]);
  const now = await runGit(input.root, ["rev-parse", "--verify", "-q", input.targetRef]);
  if (now.stdout.trim() !== input.commit) {
    throw new BundleError("mismatch", "The incoming ref does not match the checkpoint.");
  }
}

export async function refCommit(root: string, ref: string): Promise<string | null> {
  const result = await runGit(root, ["rev-parse", "--verify", "-q", `${ref}^{commit}`], {
    allowFailure: true,
  });
  return result.code === 0 ? result.stdout.trim() : null;
}

function branchSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .replace(/\.{2,}/g, ".")
      .slice(0, 40) || "machine"
  );
}

/**
 * The source branch when it is free here, else `<branch>-from-<machine>`
 * with a numeric suffix. A detached source gets `handoff/<thread>-from-<machine>`.
 * An existing local branch is never reused or moved.
 */
export async function availableBranch(input: {
  readonly root: string;
  readonly branch: string | null;
  readonly sourceLabel: string;
  readonly sourceThreadId: string;
}): Promise<string> {
  const machine = branchSlug(input.sourceLabel);
  const base =
    input.branch ?? `handoff/${branchSlug(input.sourceThreadId).slice(0, 24)}-from-${machine}`;
  const valid = async (name: string) =>
    (await runGit(input.root, ["check-ref-format", "--branch", name], { allowFailure: true }))
      .code === 0;
  const free = async (name: string) =>
    (
      await runGit(input.root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`], {
        allowFailure: true,
      })
    ).code !== 0;
  if (input.branch !== null && (await valid(base)) && (await free(base))) return base;
  const stem = input.branch === null ? base : `${input.branch}-from-${machine}`;
  for (let attempt = 1; attempt < 100; attempt += 1) {
    const name = attempt === 1 ? stem : `${stem}-${attempt}`;
    if ((await valid(name)) && (await free(name))) return name;
  }
  throw new BundleError("failed", "Could not find a free branch name for the handoff.");
}

/**
 * Applies the checkpoint tree to a worktree checked out at its base commit:
 * the files match the checkpoint, HEAD and the index stay at the base, so the
 * source's work shows as uncommitted changes.
 */
export async function applyCheckpointToWorktree(input: {
  readonly worktreePath: string;
  readonly baseCommit: string;
  readonly checkpointCommit: string;
}): Promise<void> {
  const head = await refCommit(input.worktreePath, "HEAD");
  if (head !== input.baseCommit) {
    throw new BundleError("mismatch", "The new worktree is not at the checkpoint's base commit.");
  }
  await runGit(input.worktreePath, ["read-tree", "-u", "--reset", input.checkpointCommit]);
  await runGit(input.worktreePath, ["reset", "-q", input.baseCommit]);
}

/** Whether something on disk sits where a new file would go: the path itself, or a file where it needs a folder. */
async function occupied(root: string, path: string): Promise<boolean> {
  const segments = path.split("/");
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const stat = await NodeFSP.lstat(NodePath.join(root, ...segments.slice(0, depth))).catch(
      () => null,
    );
    if (stat === null) return false;
    if (depth === segments.length || !stat.isDirectory()) return true;
  }
  return false;
}

/**
 * Whether the folder's files already are the checkpoint's: every file the
 * checkpoint holds is on disk with the same content, and every file it removes
 * is gone. Files the checkpoint never carried (secrets, oversized files) may
 * be there as well.
 */
async function holdsCheckpoint(
  root: string,
  baseCommit: string,
  checkpointCommit: string,
): Promise<boolean> {
  const scratch = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "swc-handoff-held-"));
  try {
    const env = { GIT_INDEX_FILE: NodePath.join(scratch, "index") };
    await runGit(root, ["read-tree", checkpointCommit], { env });
    await runGit(root, ["update-index", "-q", "--refresh"], { env, allowFailure: true });
    const differs = await runGit(root, ["diff-files", "--quiet"], { env, allowFailure: true });
    if (differs.code !== 0) return false;
    const removed = await runGit(root, [
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      "--diff-filter=D",
      baseCommit,
      checkpointCommit,
    ]);
    for (const path of removed.stdout.split("\0")) {
      if (path.length === 0) continue;
      if ((await NodeFSP.lstat(NodePath.join(root, path)).catch(() => null)) !== null) return false;
    }
    return true;
  } finally {
    await NodeFSP.rm(scratch, { recursive: true, force: true });
  }
}

/** Why a checkout in use could not take a checkpoint; nothing in it changed. */
export type InPlaceRefusal = "dirty" | "moved" | "blocked" | "midway";

/** What Git leaves in its folder while a merge, rebase, cherry-pick, revert or bisect is unfinished. */
export const UNFINISHED_OPERATION_MARKS = [
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
  "rebase-merge",
  "rebase-apply",
];

async function operationUnfinished(root: string): Promise<boolean> {
  const gitDir = (await runGit(root, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
  for (const mark of UNFINISHED_OPERATION_MARKS) {
    if ((await NodeFSP.lstat(NodePath.join(gitDir, mark)).catch(() => null)) !== null) return true;
  }
  return false;
}

/**
 * Puts the checkpoint's files into a checkout that is already in use, the
 * project's own folder, as uncommitted changes. Only a checkout whose HEAD is
 * the checkpoint's base commit takes it, and only when it is clean or already
 * holds the same changes; the branch checked out there stays as it is. A file
 * Git ignores there is never overwritten: one where the checkpoint adds a path
 * refuses the whole apply. A retried takeover finds the folder already holding
 * the work, so nothing is applied twice.
 */
export async function applyCheckpointInPlace(input: {
  readonly root: string;
  readonly baseCommit: string;
  readonly checkpointCommit: string;
}): Promise<
  | { readonly applied: true; readonly branch: string | null }
  | { readonly applied: false; readonly reason: InPlaceRefusal }
> {
  const currentBranch = async () => {
    const result = await runGit(input.root, ["symbolic-ref", "--short", "-q", "HEAD"], {
      allowFailure: true,
    });
    const branch = result.stdout.trim();
    return result.code === 0 && branch.length > 0 ? branch : null;
  };
  if ((await refCommit(input.root, "HEAD")) !== input.baseCommit) {
    return { applied: false, reason: "moved" };
  }
  if (await operationUnfinished(input.root)) return { applied: false, reason: "midway" };
  // Stale file times would make the merge below refuse files that did not change.
  await runGit(input.root, ["update-index", "-q", "--refresh"], { allowFailure: true });
  const status = await runGit(input.root, ["status", "--porcelain"]);
  if (status.stdout.trim().length > 0) {
    // The source worked in this very folder (a move between sign-ins on one
    // machine), an earlier attempt already put the work here, or the same
    // changes were made here: nothing to apply.
    return (await holdsCheckpoint(input.root, input.baseCommit, input.checkpointCommit))
      ? { applied: true, branch: await currentBranch() }
      : { applied: false, reason: "dirty" };
  }
  // A clean status hides ignored files, and Git writes over those.
  const added = await runGit(input.root, [
    "diff",
    "--no-renames",
    "--name-only",
    "-z",
    "--diff-filter=A",
    input.baseCommit,
    input.checkpointCommit,
  ]);
  for (const path of added.stdout.split("\0")) {
    if (path.length > 0 && (await occupied(input.root, path))) {
      return { applied: false, reason: "blocked" };
    }
  }
  // A two-tree merge checks every path before it writes one.
  const merged = await runGit(
    input.root,
    ["read-tree", "-u", "-m", input.baseCommit, input.checkpointCommit],
    { allowFailure: true },
  );
  if (merged.code !== 0) return { applied: false, reason: "blocked" };
  // Back to HEAD's index: the checkpoint's files stay as uncommitted changes.
  await runGit(input.root, ["reset", "-q"]);
  return { applied: true, branch: await currentBranch() };
}

function safeRelative(path: string): string | null {
  if (path.length === 0 || NodePath.isAbsolute(path) || path.includes("\0")) return null;
  const normalized = NodePath.normalize(path);
  if (normalized === ".." || normalized.startsWith(`..${NodePath.sep}`)) return null;
  if (normalized.split(NodePath.sep).includes(".git")) return null;
  return normalized;
}

/**
 * The source's repository position relative to its project folder, mapped
 * under this machine's linked project folder. Accepts "" (the folder itself),
 * a nested path without `..`, or only `..` segments (the project folder sits
 * inside the repository); anything else is refused. The result must be the
 * top level of a Git repository.
 */
export async function resolveRepositoryPath(
  projectRoot: string,
  repositoryPath: string,
): Promise<string> {
  const refuse = () =>
    new BundleError("invalid", "The repository path does not map into this project.");
  if (NodePath.isAbsolute(repositoryPath) || repositoryPath.includes("\0")) throw refuse();
  const segments = repositoryPath
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");
  const up = segments.filter((segment) => segment === "..").length;
  if (up > 0 && up !== segments.length) throw refuse();
  if (segments.some((segment) => segment === ".git" || segment.includes("\\"))) throw refuse();
  const candidate = NodePath.resolve(projectRoot, ...segments);
  // A folder that is not there cannot even be asked: Git fails to start in it.
  const top = await runGit(candidate, ["rev-parse", "--show-toplevel"], {
    allowFailure: true,
  }).catch(() => null);
  if (top === null || top.code !== 0) {
    throw new BundleError("invalid", "The mapped repository folder is not a Git repository here.");
  }
  const [real, expected] = await Promise.all([
    NodeFSP.realpath(top.stdout.trim()).catch(() => top.stdout.trim()),
    NodeFSP.realpath(candidate).catch(() => candidate),
  ]);
  if (real !== expected) {
    throw new BundleError(
      "invalid",
      "The mapped folder is inside a repository, not its top level.",
    );
  }
  return candidate;
}

/**
 * Where the repository a thread works in sits relative to its project folder,
 * in the form `resolveRepositoryPath` accepts. A thread in a separate worktree
 * maps to its main checkout, found through the shared Git directory.
 */
export async function repositoryPathFor(projectRoot: string, cwd: string): Promise<string> {
  const common = await runGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    allowFailure: true,
  });
  if (common.code !== 0)
    throw new BundleError("invalid", "The thread's folder is not a Git repository.");
  const commonDir = common.stdout.trim();
  let mainRoot: string;
  if (NodePath.basename(commonDir) === ".git") {
    mainRoot = NodePath.dirname(commonDir);
  } else {
    const top = await runGit(cwd, ["rev-parse", "--show-toplevel"], { allowFailure: true });
    if (top.code !== 0)
      throw new BundleError("invalid", "The thread's folder is not a Git repository.");
    mainRoot = top.stdout.trim();
  }
  const [realRoot, realMain] = await Promise.all([
    NodeFSP.realpath(projectRoot).catch(() => projectRoot),
    NodeFSP.realpath(mainRoot).catch(() => mainRoot),
  ]);
  const segments = NodePath.relative(realRoot, realMain)
    .split(NodePath.sep)
    .filter((segment) => segment.length > 0);
  const up = segments.filter((segment) => segment === "..").length;
  if (up > 0 && up !== segments.length) {
    throw new BundleError("invalid", "The thread's repository sits outside its project folder.");
  }
  return segments.join("/");
}

/** Required files absent from `root` (or unsafe to name), in input order. */
export async function missingFiles(root: string, paths: ReadonlyArray<string>): Promise<string[]> {
  const missing: string[] = [];
  for (const path of paths) {
    const relative = safeRelative(path);
    if (relative === null) {
      missing.push(path);
      continue;
    }
    const stat = await NodeFSP.stat(NodePath.join(root, relative)).catch(() => null);
    if (stat === null || !stat.isFile()) missing.push(path);
  }
  return missing;
}

/** Copies required ignored files from the project root into a new worktree; never overwrites. */
export async function copyRequiredFiles(input: {
  readonly fromRoot: string;
  readonly toRoot: string;
  readonly paths: ReadonlyArray<string>;
}): Promise<{ readonly copied: string[]; readonly missing: string[] }> {
  const copied: string[] = [];
  const missing: string[] = [];
  for (const path of input.paths) {
    const relative = safeRelative(path);
    if (relative === null) {
      missing.push(path);
      continue;
    }
    const from = NodePath.join(input.fromRoot, relative);
    const to = NodePath.join(input.toRoot, relative);
    const stat = await NodeFSP.stat(from).catch(() => null);
    if (stat === null || !stat.isFile()) {
      missing.push(path);
      continue;
    }
    await NodeFSP.mkdir(NodePath.dirname(to), { recursive: true });
    const done = await NodeFSP.copyFile(from, to, NodeFSP.constants.COPYFILE_EXCL)
      .then(() => true)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST") return false;
        throw error;
      });
    if (done) {
      await NodeFSP.chmod(to, stat.mode & 0o777);
      copied.push(path);
    }
  }
  return { copied, missing };
}

/**
 * What a bundle of `commit` minus `exclude` would carry, measured before it is
 * built: the first file over `maxFileBytes`, and how many files its commits
 * touch. Used for the per-file and file-count limits of a branch that travels.
 */
export async function measureCommitRange(input: {
  readonly root: string;
  readonly commit: string;
  readonly exclude: ReadonlyArray<string>;
  readonly maxFileBytes: number;
}): Promise<{ readonly oversizedFile: string | null; readonly files: number }> {
  const range = [
    input.commit,
    ...input.exclude
      .filter((sha) => isCommitSha(sha) && sha !== input.commit)
      .map((sha) => `^${sha}`),
  ];
  // `blob:limit=n` leaves out blobs of n bytes or more and prints each as `~<id>`.
  const omitted = await runGit(input.root, [
    "rev-list",
    "--objects",
    `--filter=blob:limit=${input.maxFileBytes + 1}`,
    "--filter-print-omitted",
    ...range,
  ]);
  const large = omitted.stdout
    .split("\n")
    .filter((line) => line.startsWith("~"))
    .map((line) => line.slice(1).trim());
  let oversizedFile: string | null = null;
  if (large.length > 0) {
    const objects = await runGit(input.root, ["rev-list", "--objects", ...range]);
    const named = objects.stdout.split("\n").find((line) => line.startsWith(`${large[0]} `));
    oversizedFile = named === undefined ? large[0]! : named.slice(large[0]!.length + 1);
  }
  const touched = await runGit(input.root, [
    "log",
    "--format=",
    "--name-only",
    "--no-renames",
    "-z",
    ...range,
  ]);
  const files = new Set(
    touched.stdout
      .split("\0")
      .map((path) => path.trim())
      .filter(Boolean),
  );
  return { oversizedFile, files: files.size };
}

/** A bundle as a receiver holds it: the bytes of one frame, or a file that arrived in parts. */
export type IncomingBundle = Uint8Array | { readonly file: string };

export const isEmptyBundle = (bundle: IncomingBundle | null): bundle is null =>
  bundle === null || (bundle instanceof Uint8Array && bundle.byteLength === 0);

/** Writes the bundle to `path`, readable by this user alone. */
export async function saveBundle(bundle: IncomingBundle, path: string): Promise<void> {
  if (bundle instanceof Uint8Array) {
    await NodeFSP.writeFile(path, bundle, { mode: 0o600 });
    return;
  }
  await NodeFSP.copyFile(bundle.file, path);
  await NodeFSP.chmod(path, 0o600);
}

/**
 * The size a bundle of `commit` minus `exclude` would have, from what its
 * objects take on disk here, without writing it. Null when this Git cannot
 * say (before 2.31) or the range cannot be read.
 */
export async function estimateBundleBytes(input: {
  readonly root: string;
  readonly commit: string;
  readonly exclude: ReadonlyArray<string>;
}): Promise<number | null> {
  const result = await runGit(
    input.root,
    [
      "rev-list",
      "--objects",
      "--disk-usage",
      input.commit,
      ...input.exclude
        .filter((sha) => isCommitSha(sha) && sha !== input.commit)
        .map((sha) => `^${sha}`),
    ],
    { allowFailure: true },
  ).catch(() => null);
  if (result === null || result.code !== 0) return null;
  const bytes = Number(result.stdout.trim());
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
}
