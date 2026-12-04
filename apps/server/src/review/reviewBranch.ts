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
}

/** Whether two commit ids name one commit; a record may hold a short id. */
function sameCommit(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x.length >= 7 && y.length >= 7 && (x.startsWith(y) || y.startsWith(x));
}

/** The commit a branch left the default branch at, or null. */
async function branchBase(git: ReviewGit, cwd: string): Promise<string | null> {
  const origin = await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const candidates = [
    ...(origin.code === 0 && origin.stdout !== "" ? [origin.stdout] : []),
    "origin/main",
    "origin/master",
    "origin/develop",
  ];
  for (const ref of new Set(candidates)) {
    const base = await git(cwd, ["merge-base", ref, "HEAD"]);
    if (base.code === 0 && base.stdout !== "") return base.stdout;
  }
  return null;
}

export async function readBranchReviewRounds(input: {
  readonly specPath: string;
  /** The checkout the work is in: the thread's worktree, else the project folder. */
  readonly root: string;
  /** The increment's repositories, relative to `root`; read from its tasks when left out. */
  readonly repos?: ReadonlyArray<string> | undefined;
  readonly git?: ReviewGit | undefined;
}): Promise<BranchReviewRounds> {
  const git = input.git ?? runGit;
  const records = await readIncrementReviewRecords(input.specPath);
  const repos = input.repos ?? (await readIncrementRepos(input.specPath));
  const named = [...new Set(repos.map(reviewRepoKey))];
  const recorded = [...new Set(records.map((record) => reviewRepoKey(record.repo)))];
  const known = [...new Set([...named, ...recorded, "."])];
  const dirOf = (repo: string) => NodePath.resolve(input.root, repo);

  /** Each repository's checked-out commit; a folder that is no checkout is left out. */
  const heads = new Map<string, string>();
  for (const repo of known) {
    const head = await git(dirOf(repo), ["rev-parse", "--verify", "HEAD^{commit}"]);
    if (head.code === 0 && head.stdout !== "") heads.set(repo, head.stdout);
  }

  /** Where a reviewed commit sits: on this branch of a repository, off it, or nowhere known. */
  type Place = { readonly on: boolean; readonly repo: string } | null;
  const places = new Map<string, Place>();
  const place = async (head: string, recordedRepo: string): Promise<Place> => {
    const order = [recordedRepo, ...[...heads.keys()].filter((repo) => repo !== recordedRepo)];
    for (const repo of order) {
      if (!heads.has(repo)) continue;
      const result = await git(dirOf(repo), ["merge-base", "--is-ancestor", head, "HEAD"]);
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

  const underReview = (
    named.length > 0 ? named : [...new Set(onBranch.map(({ repo }) => repo))]
  ).filter((repo) => heads.has(repo));
  const reviewedAt = (repo: string) =>
    onBranch.find((entry) => entry.repo === repo && sameCommit(entry.record.head, heads.get(repo)!))
      ?.record;
  const matches = underReview.map(reviewedAt);
  const newest =
    matches.length > 0 && matches.every((record) => record !== undefined)
      ? matches.reduce((a, b) => (b!.atMs > a!.atMs ? b : a))!
      : null;

  const changed: string[] = [];
  for (const repo of underReview.length > 0 ? underReview : [...heads.keys()]) {
    const base = await branchBase(git, dirOf(repo));
    if (base === null) continue;
    const diff = await git(dirOf(repo), ["diff", "--name-only", `${base}..HEAD`]);
    if (diff.code === 0) changed.push(...diff.stdout.split("\n"));
  }

  return {
    ...reviewRoundsOf(counted),
    tier: reviewRiskTier(changed),
    latestHasHighFinding: counted[0]?.highFinding ?? false,
    headReviewed:
      newest === null
        ? null
        : {
            head: newest.head,
            repo: newest.repo,
            verdict: newest.verdict,
            reportPath: newest.path,
          },
  };
}
