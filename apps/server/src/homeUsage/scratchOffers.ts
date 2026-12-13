// @effect-diagnostics nodeBuiltinImport:off -- the content walk needs lstat, which effect/FileSystem does not offer, so symlinks are never followed.
/**
 * Scratch folders past the retention cutoff that hold something a person may
 * still want are offered instead of removed: kept, listed in
 * `scratch-offers.json` beside `home-usage.json`, and removed only when a
 * person asks for that one folder by name (Settings > Machines > Storage > Reclaim).
 *
 * A folder is offered when it holds media or evidence outside rebuildable
 * folders (`node_modules`, `DerivedData` and the rest of `isOpaqueFolder`),
 * more than 500 MB there or one file over 100 MB, a bare repository, or a Git
 * checkout with work that exists nowhere else: uncommitted, untracked or
 * ignored files (outside rebuildable folders), files Git is told not to
 * watch, a stash, commits on no remote (a remote that is a local folder in
 * the scratch folder, or gone, does not count), or linked worktrees outside
 * the folder. Every check fails closed: a walk that hits its limits, a read
 * that fails, a Git command that fails, times out or answers in a form not
 * understood, or a `.git` entry Git does not answer for, offers the folder.
 *
 * @module homeUsage/scratchOffers
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { formatStorageFreeSpace } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { DAY_MS, isOpaqueFolder, SCRATCH_PRUNE_MIN_AGE_MS } from "../scratchPrune.ts";
import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { decideScratchRetention } from "./scratchRetention.ts";
import type { WalkChild } from "./walkTree.ts";

/** In the state folder, beside `home-usage.json`. */
export const SCRATCH_OFFERS_FILE = "scratch-offers.json";

export const ScratchOfferReason = Schema.Literals(["media", "large", "git-work", "check-failed"]);
export type ScratchOfferReason = typeof ScratchOfferReason.Type;

export const ScratchOffer = Schema.Struct({
  /** The folder's real path, a direct child of the scratch folder. */
  path: Schema.String,
  bytes: Schema.Number,
  newestMs: Schema.NullOr(Schema.Number),
  reasons: Schema.Array(ScratchOfferReason),
  /** One sentence per reason, for the Reclaim view and the log. */
  detail: Schema.String,
});
export type ScratchOffer = typeof ScratchOffer.Type;

export const ScratchOffersState = Schema.Struct({
  checkedAt: Schema.String,
  offers: Schema.Array(ScratchOffer),
});
export type ScratchOffersState = typeof ScratchOffersState.Type;

/** What `readScratchOffers` returns; `checkedAt` is null when no pass recorded offers. */
export interface ScratchOffersRead {
  readonly checkedAt: string | null;
  readonly offers: ReadonlyArray<ScratchOffer>;
}

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(ScratchOffersState));
const encodeState = Schema.encodeSync(Schema.fromJsonString(ScratchOffersState));

/** Bytes outside rebuildable folders past which a folder is offered. */
export const SCRATCH_OFFER_LARGE_BYTES = 500e6;
/** One file this large is offered on its own. */
export const SCRATCH_OFFER_LARGE_FILE_BYTES = 100e6;

/**
 * Images, video, audio, documents, test results, app builds, design files,
 * archives, database copies, model weights and self-contained HTML reports:
 * evidence or inputs nothing in the folder can rebuild.
 */
const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  // Images
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".heic",
  ".heif",
  ".avif",
  ".svg",
  ".tif",
  ".tiff",
  ".bmp",
  // Video and audio
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".mkv",
  ".avi",
  ".wav",
  ".mp3",
  ".m4a",
  ".aac",
  ".flac",
  ".ogg",
  ".aiff",
  // Documents, reports and design files
  ".pdf",
  ".html",
  ".htm",
  ".psd",
  ".blend",
  // Archives and disk images
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".rar",
  ".xz",
  ".bz2",
  ".zst",
  ".dmg",
  // Database copies (`specweave-studio db snapshot` writes `.sqlite`)
  ".sqlite",
  ".sqlite3",
  ".db",
  // Model weights
  ".bin",
  ".gguf",
  ".safetensors",
  ".onnx",
  ".pt",
  ".ckpt",
  // Test results and app builds
  ".xcresult",
  ".xcarchive",
  ".ipa",
  ".apk",
  ".aab",
]);

/** The content walk stops here, and a stopped walk offers the folder. */
const SCAN_MAX_ENTRIES = 200_000;
const SCAN_MAX_DEPTH = 32;
const SCAN_MAX_REPOSITORIES = 20;
const SCAN_TIMEOUT = Duration.minutes(2);
/** Each Git command; the driver kills it after this. */
const GIT_TIMEOUT_MS = 30_000;
/** Never prompt for credentials, and read messages in one language. */
const GIT_ENV = { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
const MEDIA_EXAMPLES = 3;

interface FolderScan {
  readonly bytes: number;
  readonly largest: { readonly path: string; readonly bytes: number } | null;
  readonly media: ReadonlyArray<string>;
  readonly mediaCount: number;
  readonly repositories: ReadonlyArray<{
    readonly dir: string;
    /**
     * `checkout`: a `.git` folder or file, and Git says whether it is a linked
     * worktree. `bare`: a folder holding `HEAD`, `objects` and `refs`, which may
     * be the only copy of a history its clones read as pushed. `odd`: a `.git`
     * that is neither a folder nor a file.
     */
    readonly kind: "checkout" | "bare" | "odd";
  }>;
  readonly newestMs: number | null;
  /** Why the walk could not see everything; null when it did. */
  readonly incomplete: string | null;
}

const isRealDirectory = async (path: string): Promise<boolean> =>
  NodeFS.promises.lstat(path).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

const isBareRepository = async (dir: string): Promise<boolean> =>
  (await isRealDirectory(NodePath.join(dir, "objects"))) &&
  (await isRealDirectory(NodePath.join(dir, "refs")));

/** The home walk's own formula (`walkTree.ts`), so the two compare exactly. */
const changedMs = (stat: NodeFS.BigIntStats): number =>
  Number(stat.mtimeMs > stat.ctimeMs ? stat.mtimeMs : stat.ctimeMs);

/**
 * Walks `root` without following links or entering rebuildable folders or
 * `.git`. File sizes are logical (a sparse file counts in full): the point is
 * what a person would lose, not what the disk holds.
 */
async function scanFolder(root: string, signal: AbortSignal): Promise<FolderScan> {
  let bytes = 0;
  let largest: FolderScan["largest"] = null;
  const media: Array<string> = [];
  let mediaCount = 0;
  const repositories: Array<FolderScan["repositories"][number]> = [];
  let entries = 0;
  const rootStat = await NodeFS.promises.lstat(root, { bigint: true });
  if (!rootStat.isDirectory()) throw new Error("not a folder");
  // The folder itself counts, as in the home walk: an empty folder has an age.
  let newestMs = changedMs(rootStat);
  const pending: Array<[string, number]> = [[root, 0]];
  const done = (incomplete: string | null): FolderScan => ({
    bytes,
    largest,
    media,
    mediaCount,
    repositories,
    newestMs,
    incomplete,
  });
  while (pending.length > 0) {
    if (signal.aborted) return done("the check was stopped");
    const [dir, depth] = pending.pop()!;
    let names: Array<string>;
    try {
      names = await NodeFS.promises.readdir(dir);
    } catch {
      return done(`could not read ${NodePath.relative(root, dir) || "the folder"}`);
    }
    for (const name of names) {
      entries += 1;
      if (entries > SCAN_MAX_ENTRIES) return done(`more than ${SCAN_MAX_ENTRIES} entries`);
      const full = NodePath.join(dir, name);
      const relative = NodePath.relative(root, full);
      let stat: NodeFS.BigIntStats;
      try {
        stat = await NodeFS.promises.lstat(full, { bigint: true });
      } catch {
        return done(`could not read ${relative}`);
      }
      // A volume mounted inside: not walked, so not known.
      if (stat.dev !== rootStat.dev) return done(`${relative} is on another volume`);
      if (name !== ".DS_Store") newestMs = Math.max(newestMs, changedMs(stat));
      if (name === ".git") {
        repositories.push({
          dir,
          kind: stat.isDirectory() || stat.isFile() ? "checkout" : "odd",
        });
        if (repositories.length > SCAN_MAX_REPOSITORIES)
          return done(`more than ${SCAN_MAX_REPOSITORIES} repositories`);
        continue;
      }
      // A bare repository has no `.git`: its `HEAD` beside `objects` and `refs`.
      if (name === "HEAD" && stat.isFile() && (await isBareRepository(dir))) {
        repositories.push({ dir, kind: "bare" });
        if (repositories.length > SCAN_MAX_REPOSITORIES)
          return done(`more than ${SCAN_MAX_REPOSITORIES} repositories`);
      }
      if (stat.isSymbolicLink()) continue;
      if (MEDIA_EXTENSIONS.has(NodePath.extname(name).toLowerCase())) {
        mediaCount += 1;
        if (media.length < MEDIA_EXAMPLES) media.push(relative);
        // A bundle such as `.xcresult` is media as a whole.
        if (stat.isDirectory()) continue;
      }
      if (stat.isDirectory()) {
        if (isOpaqueFolder(full)) continue;
        if (depth + 1 > SCAN_MAX_DEPTH) return done(`deeper than ${SCAN_MAX_DEPTH} folders`);
        pending.push([full, depth + 1]);
        continue;
      }
      const size = Number(stat.size > stat.blocks * 512n ? stat.size : stat.blocks * 512n);
      bytes += size;
      if (largest === null || size > largest.bytes) largest = { path: relative, bytes: size };
    }
  }
  return done(null);
}

/** Each Git command's output limit; a longer answer offers the folder. */
const STATUS_MAX_OUTPUT_BYTES = 1_000_000;
const INDEX_MAX_OUTPUT_BYTES = 16_000_000;
/** Skip-worktree entries checked on disk; more offers the folder. */
const HIDDEN_ENTRIES_MAX = 5_000;

const realOrNull = (path: string) =>
  Effect.tryPromise(() => NodeFS.promises.realpath(path)).pipe(Effect.orElseSucceed(() => null));

const isInside = (path: string, parent: string): boolean =>
  path === parent ||
  path.startsWith(parent.endsWith(NodePath.sep) ? parent : parent + NodePath.sep);

/** An ignored path (`node_modules/`, `a/.next/x`) inside a rebuildable folder. */
function isRebuildableIgnored(dir: string, entry: string): boolean {
  const isFolder = entry.endsWith("/");
  const parts = entry.split("/").filter((part) => part !== "");
  if (parts.length === 0) return false;
  if (!isFolder && parts.at(-1) === ".DS_Store") return true;
  const last = isFolder ? parts.length : parts.length - 1;
  for (let index = 1; index <= last; index += 1)
    if (isOpaqueFolder(NodePath.join(dir, ...parts.slice(0, index)))) return true;
  return false;
}

/**
 * The first assume-unchanged entry, or skip-worktree entry present on disk,
 * in `git ls-files -v -z` output; undefined when none; null when too many
 * skip-worktree entries to check (a sparse checkout lists its absent files).
 */
const hiddenIndexEntries = Effect.fn("ScratchOffers.hiddenIndexEntries")(function* (
  dir: string,
  output: string,
) {
  let checked = 0;
  for (const entry of output.split("\0")) {
    if (entry.length < 3) continue;
    const tag = entry[0]!;
    const file = entry.slice(2);
    if (tag !== tag.toUpperCase()) return file;
    if (tag !== "S") continue;
    checked += 1;
    if (checked > HIDDEN_ENTRIES_MAX) return null;
    // Absent is a sparse checkout's normal state; any other error is unknown.
    const present = yield* Effect.promise(() =>
      NodeFS.promises.lstat(NodePath.join(dir, file)).then(
        () => true,
        (error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? false : null),
      ),
    );
    if (present === null) return null;
    if (present) return file;
  }
  return undefined;
});

/**
 * Why a remote from `git remote -v` does not count as off the machine: a local
 * path or `file://` URL that is gone or resolves inside the scratch folder.
 * Null when every remote is elsewhere; a line it cannot read fails the check.
 */
const localRemoteProblem = Effect.fn("ScratchOffers.localRemoteProblem")(function* (
  dir: string,
  scratchRoot: string,
  output: string,
) {
  for (const line of output.split("\n")) {
    if (line === "") continue;
    // A partial clone adds its filter after the direction: `(fetch) [blob:none]`.
    const match = /^(\S+)\t(.*) \((?:fetch|push)\)(?: \[[^\]]*\])?$/.exec(line);
    if (match === null) return { failed: "its remotes could not be read" };
    const [, name, url] = match as unknown as [string, string, string];
    let local: string | null = null;
    if (/^file:\/\//i.test(url)) {
      try {
        local = decodeURIComponent(new URL(url).pathname);
      } catch {
        return { failed: `its remote ${name} could not be read` };
      }
    } else if (url.includes("://")) continue;
    // `host:path` before any slash is SSH; anything else is a local path.
    else if (/^[^/]*:/.test(url)) continue;
    else local = NodePath.resolve(dir, url);
    const real = yield* realOrNull(local);
    if (real === null) return { work: `its remote ${name} is a local folder that is gone` };
    if (isInside(real, scratchRoot)) return { work: `its remote ${name} is in the scratch folder` };
  }
  return null;
});

/** A linked worktree from `git worktree list --porcelain` outside `folder`. */
const worktreeElsewhere = Effect.fn("ScratchOffers.worktreeElsewhere")(function* (
  dir: string,
  folder: string,
  output: string,
) {
  const self = (yield* realOrNull(dir)) ?? dir;
  for (const line of output.split("\n")) {
    if (!line.startsWith("worktree ")) continue;
    const listed = line.slice("worktree ".length);
    const real = (yield* realOrNull(listed)) ?? NodePath.resolve(listed);
    if (real === self) continue;
    if (!isInside(real, folder)) return real;
  }
  return null;
});

interface RepositoryCheck {
  readonly work: ReadonlyArray<string>;
  readonly failed: string | null;
}

/**
 * Asks Git whether the checkout at `dir` holds work that exists nowhere
 * else. A linked worktree (its Git folder differs from the common one) shares
 * its stash and branches with a checkout elsewhere, so only its own files and
 * HEAD are its work; any other checkout (a clone, a submodule, a separate Git
 * folder) owns its stash and branches too, and the Git folder its linked
 * worktrees elsewhere need. `folder` is the scratch folder's child being
 * checked and `scratchRoot` the scratch folder, both real paths.
 */
const checkRepository = Effect.fn("ScratchOffers.checkRepository")(function* (
  git: GitVcsDriver.GitVcsDriver["Service"],
  dir: string,
  folder: string,
  scratchRoot: string,
) {
  const run = (operation: string, args: ReadonlyArray<string>, maxOutputBytes = 4096) =>
    git
      .execute({
        operation: `ScratchOffers.${operation}`,
        cwd: dir,
        args,
        env: GIT_ENV,
        allowNonZeroExit: true,
        timeoutMs: GIT_TIMEOUT_MS,
        maxOutputBytes,
      })
      .pipe(
        Effect.timeoutOption(Duration.millis(GIT_TIMEOUT_MS + 5_000)),
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      );
  const failed = (what: string): RepositoryCheck => ({ work: [], failed: what });
  // A `.git` Git cannot open makes it answer for an enclosing repository,
  // which may read clean: the checkout must be this folder.
  const top = yield* run("toplevel", ["rev-parse", "--show-toplevel"]);
  if (top === null || top.exitCode !== 0 || top.stdoutTruncated)
    return failed("Git could not read it");
  const topReal = yield* Effect.tryPromise(() => NodeFS.promises.realpath(top.stdout.trim())).pipe(
    Effect.orElseSucceed(() => null),
  );
  const dirReal = yield* Effect.tryPromise(() => NodeFS.promises.realpath(dir)).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (topReal === null || dirReal === null || topReal !== dirReal)
    return failed("Git answered for another folder");
  const dirs = yield* run("gitDirs", ["rev-parse", "--git-dir", "--git-common-dir"]);
  const [gitDir, commonDir] =
    dirs === null || dirs.exitCode !== 0 || dirs.stdoutTruncated
      ? []
      : dirs.stdout.split("\n").filter((line) => line !== "");
  if (gitDir === undefined || commonDir === undefined)
    return failed("its Git folder could not be read");
  const real = (relative: string) =>
    Effect.tryPromise(() => NodeFS.promises.realpath(NodePath.resolve(dir, relative))).pipe(
      Effect.orElseSucceed(() => null),
    );
  const gitDirReal = yield* real(gitDir);
  const commonDirReal = yield* real(commonDir);
  if (gitDirReal === null || commonDirReal === null)
    return failed("its Git folder could not be read");
  const clone = gitDirReal === commonDirReal;
  const work: Array<string> = [];
  // Ignored files are listed too: a `.env.local` or notes folder Git ignores
  // in a clean, pushed clone may be the only copy. Ignored rebuildable folders
  // (`node_modules/` and the rest of `isOpaqueFolder`) are no reason.
  const status = yield* run(
    "status",
    ["status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=all"],
    STATUS_MAX_OUTPUT_BYTES,
  );
  if (status === null || status.exitCode !== 0) return failed("its status could not be read");
  const entries = status.stdout.split("\0").filter((entry) => entry !== "");
  if (status.stdoutTruncated || entries.some((entry) => !entry.startsWith("!! ")))
    work.push("uncommitted or untracked files");
  const ignored = entries
    .filter((entry) => entry.startsWith("!! "))
    .map((entry) => entry.slice(3))
    .find((entry) => !isRebuildableIgnored(dir, entry));
  if (ignored !== undefined) work.push(`ignored files Git does not keep (${ignored})`);
  // `git status` does not see changes to files marked assume-unchanged
  // (lowercase tag) or skip-worktree (`S`, present on disk).
  const index = yield* run("index", ["ls-files", "-v", "-z"], INDEX_MAX_OUTPUT_BYTES);
  if (index === null || index.exitCode !== 0 || index.stdoutTruncated)
    return failed("its index could not be read");
  const hidden = yield* hiddenIndexEntries(dir, index.stdout);
  if (hidden === null) return failed("its hidden index entries could not be checked");
  if (hidden !== undefined) work.push(`files Git is told not to watch (${hidden})`);
  // Commits pushed only to a folder in the scratch folder, or to a local
  // folder that is gone, exist on no remote that outlives this removal.
  const remotes = yield* run("remotes", ["remote", "-v"], STATUS_MAX_OUTPUT_BYTES);
  if (remotes === null || remotes.exitCode !== 0 || remotes.stdoutTruncated)
    return failed("its remotes could not be read");
  const localRemote = yield* localRemoteProblem(dir, scratchRoot, remotes.stdout);
  if (localRemote !== null && "failed" in localRemote) return failed(localRemote.failed);
  if (localRemote !== null) work.push(localRemote.work);
  const head = yield* run("head", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (head === null) return failed("its HEAD could not be read");
  // Exit 1 with no output is a repository without commits yet.
  const unborn = head.exitCode === 1 && head.stdout.trim() === "";
  if (head.exitCode !== 0 && !unborn) return failed("its HEAD could not be read");
  if (!unborn) {
    const ahead = yield* run("unpushed", ["rev-list", "--count", "HEAD", "--not", "--remotes"]);
    const count = ahead === null || ahead.exitCode !== 0 ? Number.NaN : Number(ahead.stdout.trim());
    if (!Number.isInteger(count) || count < 0)
      return failed("its unpushed commits could not be counted");
    if (count > 0) work.push(`${count} commit${count === 1 ? "" : "s"} on no remote`);
  }
  if (clone) {
    const stash = yield* run("stash", ["stash", "list"]);
    if (stash === null || stash.exitCode !== 0) return failed("its stash could not be read");
    if (stash.stdoutTruncated || stash.stdout.trim() !== "") work.push("a stash");
    const branches = yield* run("branches", [
      "log",
      "--branches",
      "--not",
      "--remotes",
      "-1",
      "--format=%H",
    ]);
    if (branches === null || branches.exitCode !== 0)
      return failed("its branches could not be compared with the remotes");
    if (branches.stdoutTruncated || branches.stdout.trim() !== "")
      work.push("a branch with commits on no remote");
    // Linked worktrees outside this folder lose their Git folder with it.
    const worktrees = yield* run(
      "worktrees",
      ["worktree", "list", "--porcelain"],
      STATUS_MAX_OUTPUT_BYTES,
    );
    if (worktrees === null || worktrees.exitCode !== 0 || worktrees.stdoutTruncated)
      return failed("its worktrees could not be listed");
    const elsewhere = yield* worktreeElsewhere(dir, folder, worktrees.stdout);
    if (elsewhere !== null) work.push(`has worktrees elsewhere (${elsewhere})`);
  }
  return { work: [...new Set(work)], failed: null } satisfies RepositoryCheck;
});

export interface ScratchInspection {
  /** Empty when the folder may be removed. */
  readonly reasons: ReadonlyArray<ScratchOfferReason>;
  readonly detail: string;
  /** Newest change the walk saw (outside rebuildable folders and `.git`). */
  readonly newestMs: number | null;
}

/** Decides whether `folder` is removed or offered. Never fails. */
export const inspectScratchFolder = Effect.fn("ScratchOffers.inspect")(function* (
  git: GitVcsDriver.GitVcsDriver["Service"],
  folder: string,
) {
  const reasons = new Set<ScratchOfferReason>();
  const details: Array<string> = [];
  const scanned = yield* Effect.tryPromise((signal) => scanFolder(folder, signal)).pipe(
    Effect.timeoutOption(SCAN_TIMEOUT),
    Effect.map((option) =>
      Option.match(option, {
        onNone: () => "its contents took too long to read" as const,
        onSome: (scan) => scan,
      }),
    ),
    Effect.orElseSucceed(() => "its contents could not be read" as const),
  );
  if (typeof scanned === "string")
    return {
      reasons: ["check-failed"],
      detail: `${scanned}.`,
      newestMs: null,
    } satisfies ScratchInspection;
  const scan = scanned;
  if (scan.incomplete !== null) {
    reasons.add("check-failed");
    details.push(`Not fully checked: ${scan.incomplete}.`);
  }
  if (scan.mediaCount > 0) {
    reasons.add("media");
    details.push(
      `${scan.mediaCount} media or evidence file${scan.mediaCount === 1 ? "" : "s"} (${scan.media.join(", ")}${scan.mediaCount > scan.media.length ? ", ..." : ""}).`,
    );
  }
  if (scan.bytes > SCRATCH_OFFER_LARGE_BYTES) {
    reasons.add("large");
    details.push(`${formatStorageFreeSpace(scan.bytes)} outside rebuildable folders.`);
  } else if (scan.largest !== null && scan.largest.bytes > SCRATCH_OFFER_LARGE_FILE_BYTES) {
    reasons.add("large");
    details.push(`${scan.largest.path} is ${formatStorageFreeSpace(scan.largest.bytes)}.`);
  }
  const folderReal = yield* realOrNull(folder);
  const scratchRoot = yield* realOrNull(NodePath.dirname(folder));
  for (const repository of scan.repositories) {
    const where = NodePath.relative(folder, repository.dir) || "The folder";
    if (repository.kind === "odd") {
      reasons.add("check-failed");
      details.push(`${where}: its .git is neither a folder nor a file.`);
      continue;
    }
    if (repository.kind === "bare") {
      reasons.add("git-work");
      details.push(`${where}: a bare repository, possibly the only copy of its history.`);
      continue;
    }
    if (folderReal === null || scratchRoot === null) {
      reasons.add("check-failed");
      details.push(`${where}: the folder's real path could not be read.`);
      continue;
    }
    const check = yield* checkRepository(git, repository.dir, folderReal, scratchRoot);
    if (check.failed !== null) {
      reasons.add("check-failed");
      details.push(`${where}: ${check.failed}.`);
    }
    if (check.work.length > 0) {
      reasons.add("git-work");
      details.push(`${where}: ${check.work.join(", ")}.`);
    }
  }
  return {
    reasons: [...reasons],
    detail: details.join(" "),
    newestMs: scan.newestMs,
  } satisfies ScratchInspection;
});

/** The recorded offers; a missing or unreadable file reads as none. */
export const readScratchOffers = Effect.fn("ScratchOffers.read")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.readFileString(path.join(stateDir, SCRATCH_OFFERS_FILE)).pipe(
    Effect.map((text) =>
      Option.match(decodeState(text), {
        onNone: (): ScratchOffersRead => ({ checkedAt: null, offers: [] }),
        onSome: (state): ScratchOffersRead => state,
      }),
    ),
    Effect.orElseSucceed((): ScratchOffersRead => ({ checkedAt: null, offers: [] })),
  );
});

/** Replaces the offers file in one rename, as `home-usage.json` is written. */
export const writeScratchOffers = Effect.fn("ScratchOffers.write")(function* (
  stateDir: string,
  state: ScratchOffersState,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = path.join(stateDir, SCRATCH_OFFERS_FILE);
  const temporary = `${target}.tmp`;
  yield* fs.writeFileString(temporary, encodeState(state));
  yield* fs.rename(temporary, target);
});

export interface RemoveOfferedResult {
  readonly removed: boolean;
  readonly bytes: number;
  /** Why nothing was removed. */
  readonly reason?: string;
}

/**
 * Removes one offered folder a person asked for. `requested` is only looked
 * up in the offers file; the path used is the file's. It must still be a real
 * folder directly in the scratch folder, unchanged since it was offered, and
 * pass the automatic pass's guards again: no running process works in it,
 * nothing changed in it for a week, and (last, right before removal) no
 * thread, session, terminal or project owns it. The folder is measured again
 * first, outside `lease` (the workspace lease a turn start takes): an offered
 * folder is large, and a turn start there must not wait on its walk. The real
 * path, process, age and owner checks and the removal run inside it. Never
 * fails: a refusal or a failed removal comes back with its reason.
 */
export const removeOfferedScratch = Effect.fn("ScratchOffers.removeOffered")(function* <
  E1,
  E2,
  E3,
>(input: {
  readonly stateDir: string;
  readonly requested: string;
  /** The scratch folder's real path first, then any other spelling. */
  readonly scratchRoots: ReadonlyArray<string>;
  readonly foldCase: boolean;
  readonly now: Effect.Effect<number>;
  readonly processCwds: Effect.Effect<ReadonlyArray<string> | null>;
  /** Measures one direct child of the scratch folder again. */
  readonly measureChild: (name: string) => Effect.Effect<WalkChild | null, E1>;
  readonly isOwned: (path: string) => Effect.Effect<boolean, E2>;
  /** Removes the folder; runs inside `lease`, so it must not take the lease itself. */
  readonly remove: (path: string) => Effect.Effect<void, E3>;
  readonly lease: <A, E>(path: string, effect: Effect.Effect<A, E>) => Effect.Effect<A, E>;
}) {
  const refuse = (reason: string, bytes = 0): RemoveOfferedResult => ({
    removed: false,
    bytes,
    reason,
  });
  const realRoot = input.scratchRoots[0];
  if (realRoot === undefined) return refuse("the scratch folder is unknown");
  const { offers } = yield* readScratchOffers(input.stateDir);
  const offer = offers.find((entry) => entry.path === input.requested);
  if (offer === undefined) return refuse("it is not offered");
  const target = offer.path;
  const name = NodePath.basename(target);
  if (
    name === "" ||
    name === "." ||
    name === ".." ||
    NodePath.dirname(target) !== realRoot ||
    NodePath.join(realRoot, name) !== target
  )
    return refuse("it is not directly in the scratch folder", offer.bytes);
  // Measured outside the lease: the walk of a large folder can take minutes.
  const fresh = yield* input.measureChild(name).pipe(Effect.orElseSucceed(() => null));
  if (fresh === null || fresh.newestMs === null)
    return refuse("its contents could not be read again", offer.bytes);
  if (offer.newestMs === null || fresh.newestMs > offer.newestMs)
    return refuse("it changed since it was offered", offer.bytes);
  // From here to the removal the lease is held: a turn that starts before is
  // seen by the checks, and one that starts after waits for the removal.
  const checked = yield* input.lease(
    target,
    Effect.gen(function* () {
      // A link or a moved folder resolves elsewhere: only the folder itself goes.
      const real = yield* Effect.tryPromise(() => NodeFS.promises.realpath(target)).pipe(
        Effect.orElseSucceed(() => null),
      );
      if (real !== target) return refuse("it is gone or no longer a plain folder", offer.bytes);
      const cwds = yield* input.processCwds;
      if (cwds === null) return refuse("running processes' folders are unknown", offer.bytes);
      const [decision] = decideScratchRetention({
        scratchRoots: input.scratchRoots,
        children: [fresh],
        processCwds: cwds,
        afterDays: SCRATCH_PRUNE_MIN_AGE_MS / DAY_MS,
        now: yield* input.now,
        foldCase: input.foldCase,
        join: NodePath.join,
      });
      if (decision === undefined || decision.action !== "remove")
        return refuse(decision?.reason ?? "it is gone", offer.bytes);
      // Owners last, right before removal; an unreadable owner list keeps it.
      if (yield* input.isOwned(target).pipe(Effect.orElseSucceed(() => true)))
        return refuse("a thread, session, terminal or project uses it", offer.bytes);
      const removal = yield* input.remove(target).pipe(Effect.result);
      if (removal._tag === "Failure") {
        yield* Effect.logWarning("offered scratch folder removal failed", {
          path: target,
          error: removal.failure,
        });
        return refuse("removing it failed", offer.bytes);
      }
      return { removed: true, bytes: fresh.bytes } satisfies RemoveOfferedResult;
    }),
  );
  if (!checked.removed) return checked;
  yield* Effect.logInfo("removed an offered scratch folder on request", {
    path: target,
    bytes: checked.bytes,
  });
  // Unrecorded, the next pass rewrites the file without it anyway.
  const latest = yield* readScratchOffers(input.stateDir);
  yield* writeScratchOffers(input.stateDir, {
    checkedAt: latest.checkedAt ?? DateTime.formatIso(DateTime.makeUnsafe(yield* input.now)),
    offers: latest.offers.filter((entry) => entry.path !== target),
  }).pipe(Effect.catch((error) => Effect.logWarning("scratch offers write failed", { error })));
  return checked;
});
