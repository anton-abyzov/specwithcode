// @effect-diagnostics nodeBuiltinImport:off - Bounded read-only git calls, like ProjectRepositoryDiscovery.
/**
 * The review rounds of one branch. An increment may ship as several pull
 * requests, so a round counts only when its reviewed commit is on the branch
 * under review; the rounds of sibling pull requests are theirs. Also what the
 * round limit needs beside the count: the change's risk tier, whether the last
 * report has a critical or high finding, and whether the head under review was
 * already reviewed. Read-only git, each call bounded; a failed call falls back
 * to the cautious answer (the record counts, the tier is standard).
 *
 * @module reviewBranch
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";

import { reviewRepoKey } from "@specweave-studio/shared/reviewPolicy";

import { nodePath as NodePath } from "../nodePath.ts";
import { repositoryInspectionEnv } from "../project/ProjectRepositoryInspection.ts";
import {
  type IncrementReviewRounds,
  readIncrementRepos,
  readIncrementReviewRecords,
  reviewRoundsOf,
} from "./incrementReview.ts";
import { type ReviewRiskTier, reviewRiskTier } from "./reviewRisk.ts";

const GIT_MS = 5_000;
const GIT_BYTES = 1_048_576;
/** Distinct reviewed commits placed on a branch; older ones count without a check. */
const MAX_PLACED_COMMITS = 60;

export interface ReviewGitResult {
  /** The exit code, or null when git could not run or timed out. */
  readonly code: number | null;
  readonly stdout: string;
}

export type ReviewGit = (cwd: string, args: ReadonlyArray<string>) => Promise<ReviewGitResult>;

const runGit: ReviewGit = (cwd, args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, ...args],
      {
        cwd,
        timeout: GIT_MS,
        maxBuffer: GIT_BYTES,
        env: repositoryInspectionEnv(),
        windowsHide: true,
      },
      (error, stdout) => {
        const exit = error === null ? 0 : (error as { code?: unknown }).code;
        resolve({ code: typeof exit === "number" ? exit : null, stdout: String(stdout).trim() });
      },
    );
  });

export interface ReviewedHead {
  readonly head: string;
  readonly repo: string | null;
  readonly verdict: "ship" | "fix first" | null;
  readonly reportPath: string;
  /** Who reviewed, and whose work the record says it read: what tells a review by another family. */
  readonly family: string;
  readonly model: string | null;
  readonly author: string | null;
  readonly depth?: string | null;
  readonly highFinding?: boolean;
}

export interface BranchReviewRounds extends IncrementReviewRounds {
  readonly tier: ReviewRiskTier;
  /** Whether the newest counted report has a finding marked critical or high. */
  readonly latestHasHighFinding: boolean;
  /**
   * Set when every repository under review is at a commit that already has a
   * recorded review: the newest such record. Another round would read nothing new.
   */
  readonly headReviewed: ReviewedHead | null;
  /**
   * Every recorded review of each repository's commit under review, one list
   * per repository, newest first. Null when a repository under review could
   * not be read. `headReviewed` names one record; a rule about who reviewed
   * (another model family) must hold for every repository, so it reads these.
   */
  readonly headRecords: ReadonlyArray<ReadonlyArray<ReviewedHead>> | null;
}

/** Whether two commit ids name one commit; a record may hold a short id. */
function sameCommit(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x.length >= 7 && y.length >= 7 && (x.startsWith(y) || y.startsWith(x));
}

const realpath = (path: string) => NodeFSP.realpath(path).catch(() => null);

/**
 * Whether `dir` is the top of its own checkout. A folder inside another
 * checkout (a nested repository this worktree does not hold) answers git with
 * the parent's commits, which are not the repository asked about.
 */
async function isCheckoutRoot(git: ReviewGit, dir: string): Promise<boolean> {
  const top = await git(dir, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0 || top.stdout === "") return false;
  const [asked, found] = await Promise.all([realpath(dir), realpath(top.stdout)]);
  return asked !== null && asked === found;
}

const reviewedHead = (
  record: Awaited<ReturnType<typeof readIncrementReviewRecords>>[number],
): ReviewedHead => ({
  head: record.head,
  repo: record.repo,
  verdict: record.verdict,
  reportPath: record.path,
  family: record.family,
  model: record.model,
  author: record.author,
  depth: record.depth ?? null,
  highFinding: record.highFinding,
});

/** Board reads need only HEAD, never history or a diff. Only inspect task
 * repositories within the checkout, never paths supplied by report headers. */
export async function boardReviewHeads(
  specPath: string,
  root: string,
  alsoFrom: ReadonlyArray<string>,
) {
  const [records, repos, base] = await Promise.all([
    readIncrementReviewRecords(specPath, alsoFrom),
    readIncrementRepos(specPath),
    realpath(root),
  ]);
  if (!base) return null;
  const result: ReviewedHead[][] = [];
  for (const repo of repos.length ? repos : ["."]) {
    const dir = await realpath(NodePath.resolve(root, repo));
    if (!dir || (dir !== base && !dir.startsWith(base + NodePath.sep))) return null;
    const head = await runGit(dir, ["rev-parse", "--show-toplevel", "HEAD"]);
    const [top, tip] = head.stdout.split("\n");
    if (head.code !== 0 || !top || !tip || (await realpath(top)) !== dir) return null;
    result.push(
      records
        .filter(
          (record) =>
            reviewRepoKey(record.repo) === reviewRepoKey(repo) && sameCommit(record.head, tip),
        )
        .map(reviewedHead),
    );
  }
  return result;
}

/** The commit a branch left the default branch at, or null. */
async function branchBase(git: ReviewGit, cwd: string, tip: string): Promise<string | null> {
  const origin = await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const candidates = [
    ...(origin.code === 0 && origin.stdout !== "" ? [origin.stdout] : []),
    "origin/main",
    "origin/master",
    "origin/develop",
  ];
  for (const ref of new Set(candidates)) {
    const base = await git(cwd, ["merge-base", ref, tip]);
    if (base.code === 0 && base.stdout !== "") return base.stdout;
  }
  return null;
}

export async function readBranchReviewRounds(input: {
  readonly specPath: string;
  /** The checkout the work is in: the thread's worktree, else the project folder. */
  readonly root: string;
  readonly projectRoot?: string | null | undefined;
  /**
   * The branch the work is on. A project folder shared by several threads may
   * have another branch checked out, so the thread's branch is read where a
   * repository has it; elsewhere, and when unset, the checked-out commit is.
   */
  readonly branch?: string | null | undefined;
  /** The increment's repositories, relative to `root`; read from its tasks when left out. */
  readonly repos?: ReadonlyArray<string> | undefined;
  readonly git?: ReviewGit | undefined;
}): Promise<BranchReviewRounds> {
  const git = input.git ?? runGit;
  const folder = NodePath.dirname(input.specPath);
  const id = NodePath.basename(folder);
  const siblings = new Set<string>();
  for (const root of [input.root, input.projectRoot]) {
    if (!root) continue;
    const other = NodePath.resolve(root, ".specweave", "increments", id);
    if (other !== NodePath.resolve(folder)) siblings.add(other);
  }
  const records = await readIncrementReviewRecords(input.specPath, [...siblings]);
  const repos = input.repos ?? (await readIncrementRepos(input.specPath));
  const named = [...new Set(repos.map(reviewRepoKey))];
  const recorded = [...new Set(records.map((record) => reviewRepoKey(record.repo)))];
  const known = [...new Set([...named, ...recorded, "."])];
  const dirOf = (repo: string) => NodePath.resolve(input.root, repo);

  /** Each repository's commit under review; a folder that is no checkout of its own is left out. */
  const heads = new Map<string, string>();
  const branch = input.branch?.trim() ?? "";
  for (const repo of known) {
    const dir = dirOf(repo);
    if (!(await isCheckoutRoot(git, dir))) continue;
    const refs = [...(branch === "" ? [] : [`refs/heads/${branch}`]), "HEAD"];
    for (const ref of refs) {
      const head = await git(dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      if (head.code !== 0 || head.stdout === "") continue;
      heads.set(repo, head.stdout);
      break;
    }
  }

  /** Where a reviewed commit sits: on this branch of a repository, off it, or nowhere known. */
  type Place = { readonly on: boolean; readonly repo: string } | null;
  const places = new Map<string, Place>();
  const place = async (head: string, recordedRepo: string): Promise<Place> => {
    const order = [recordedRepo, ...[...heads.keys()].filter((repo) => repo !== recordedRepo)];
    for (const repo of order) {
      const tip = heads.get(repo);
      if (tip === undefined) continue;
      const result = await git(dirOf(repo), ["merge-base", "--is-ancestor", head, tip]);
      if (result.code === 0) return { on: true, repo };
      if (result.code === 1) return { on: false, repo };
    }
    return null;
  };

  const counted: Array<(typeof records)[number]> = [];
  const onBranch: Array<{ readonly record: (typeof records)[number]; readonly repo: string }> = [];
  for (const record of records) {
    const key = record.head.toLowerCase();
    if (!places.has(key))
      places.set(
        key,
        places.size < MAX_PLACED_COMMITS
          ? await place(record.head, reviewRepoKey(record.repo))
          : null,
      );
    const placed = places.get(key) ?? null;
    // A commit git cannot place still counts: the limit never loosens on a failed read.
    if (placed === null) counted.push(record);
    else if (placed.on) {
      counted.push(record);
      onBranch.push({ record, repo: placed.repo });
    }
  }

  // The increment's own repositories when its tasks name any; a repository
  // this checkout does not hold is never replaced by the folder around it.
  const wanted = named.length > 0 ? named : [...new Set(onBranch.map(({ repo }) => repo))];
  const underReview = wanted.filter((repo) => heads.has(repo));
  const reviewedAt = (repo: string) =>
    onBranch.find((entry) => entry.repo === repo && sameCommit(entry.record.head, heads.get(repo)!))
      ?.record;
  const matches = underReview.map(reviewedAt);
  // Every repository under review must be readable and at a reviewed commit.
  const newest =
    matches.length > 0 &&
    underReview.length === wanted.length &&
    matches.every((record) => record !== undefined)
      ? matches.reduce((a, b) => (b!.atMs > a!.atMs ? b : a))!
      : null;

  const headRecords =
    underReview.length > 0 && underReview.length === wanted.length
      ? underReview.map((repo) =>
          onBranch
            .filter(
              (entry) => entry.repo === repo && sameCommit(entry.record.head, heads.get(repo)!),
            )
            .map((entry) => reviewedHead(entry.record)),
        )
      : null;

  const changed: string[] = [];
  // A repository under review whose change could not be read: what it holds is unknown.
  let unread = named.length > 0 && underReview.length < named.length;
  for (const repo of named.length > 0 ? underReview : [...heads.keys()]) {
    const tip = heads.get(repo)!;
    const base = await branchBase(git, dirOf(repo), tip);
    const diff =
      base === null ? null : await git(dirOf(repo), ["diff", "--name-only", `${base}..${tip}`]);
    if (diff === null || diff.code !== 0) {
      unread ||= named.length > 0;
      continue;
    }
    changed.push(...diff.stdout.split("\n"));
  }
  // Documentation in the repositories that could be read says nothing about the rest.
  const read = reviewRiskTier(changed);
  const tier = unread && read === "docs" ? "standard" : read;

  return {
    ...reviewRoundsOf(counted),
    tier,
    latestHasHighFinding: counted[0]?.highFinding ?? false,
    headReviewed: newest === null ? null : reviewedHead(newest),
    headRecords,
  };
}
