// @effect-diagnostics nodeBuiltinImport:off - A test that builds a scratch project with git.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { repositoryInspectionEnv } from "../project/ProjectRepositoryInspection.ts";
import { readBranchReviewRounds } from "./reviewBranch.ts";

const APP = "repositories/acme/app";
let root: string;
let app: string;
let increment: string;
let clock = 0;

function git(cwd: string, ...args: string[]): string {
  return NodeChildProcess.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...repositoryInspectionEnv(),
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

/** Commits one file on the checked-out branch and returns the commit. */
function commit(file: string, text = file): string {
  const path = NodePath.join(app, file);
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, `${text}\n`);
  git(app, "add", "-A");
  git(app, "commit", "-q", "-m", file);
  return git(app, "rev-parse", "HEAD");
}

function record(name: string, head: string, verdict = "fix first", body = "", repo = APP) {
  clock += 1;
  const at = `2026-12-04T10:${String(clock).padStart(2, "0")}:00Z`;
  const path = NodePath.join(increment, "reports", "reviews", name);
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(
    path,
    `<!-- specweave review: reviewer=gemini-4-neon model=gemini-4-neon family=google author=claude depth=standard repo=${repo} head=${head} at=${at} -->\n# Review\nVerdict: ${verdict}\n\n${body}\n`,
  );
  return path;
}

const rounds = () =>
  readBranchReviewRounds({ specPath: NodePath.join(increment, "spec.md"), root });

beforeEach(() => {
  clock = 0;
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "review-branch-")));
  app = NodePath.join(root, APP);
  increment = NodePath.join(root, ".specweave", "increments", "1624-speed-gaps");
  NodeFS.mkdirSync(app, { recursive: true });
  NodeFS.mkdirSync(increment, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(increment, "spec.md"),
    `# Speed gaps\n\n## Tasks\n\n### T-01 One\n- AC: AC-01 | Files: ${APP}/apps/web/src/List.tsx | Test: true\n`,
  );
  git(app, "init", "-q", "-b", "main");
  commit("README.md");
  // The default branch as a clone sees it.
  git(app, "update-ref", "refs/remotes/origin/main", "HEAD");
});
afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));

describe("readBranchReviewRounds", () => {
  it("counts the rounds of this branch, not those of sibling pull requests", async () => {
    // Three sibling pull requests of the increment, one round each.
    for (const sibling of ["pr-1249", "pr-1251", "pr-1252"]) {
      git(app, "checkout", "-q", "-b", sibling, "main");
      record(`review-${sibling}.md`, commit(`apps/web/src/${sibling}.ts`));
    }
    git(app, "checkout", "-q", "-b", "pr-1245", "main");
    const first = commit("apps/web/src/List.tsx");
    const report = record("review-pr-1245-1.md", first);
    commit("apps/web/src/List.tsx", "fixed");

    const result = await rounds();
    // Four rounds on record for the increment; one of them read this branch.
    expect(result.rounds).toBe(1);
    expect(result.latest).toEqual({
      head: first,
      repo: APP,
      verdict: "fix first",
      reportPath: report,
    });
    expect(result.headReviewed).toBeNull();
    expect(result.tier).toBe("standard");
  });

  it("says when the head under review was already reviewed, whatever repo the record names", async () => {
    git(app, "checkout", "-q", "-b", "feature", "main");
    const head = commit("apps/web/src/List.tsx");
    record("review-1.md", head, "fix first", "## [high] apps/web/src/List.tsx:4 loses a row");
    // The same commit recorded again from another folder, as 1625 did.
    const again = record("review-2.md", head, "fix first", "", ".");

    const result = await rounds();
    expect(result.rounds).toBe(1);
    expect(result.headReviewed).toEqual({
      head,
      repo: ".",
      verdict: "fix first",
      reportPath: again,
    });

    commit("apps/web/src/List.tsx", "fixed");
    expect((await rounds()).headReviewed).toBeNull();
  });

  it("reads whether the last report of the branch has a critical or high finding", async () => {
    git(app, "checkout", "-q", "-b", "feature", "main");
    record(
      "review-1.md",
      commit("apps/web/src/List.tsx"),
      "fix first",
      "## [High] apps/web/src/List.tsx:4 loses a row",
    );
    expect((await rounds()).latestHasHighFinding).toBe(true);
    record(
      "review-2.md",
      commit("apps/web/src/List.tsx", "fixed"),
      "fix first",
      "## [medium] apps/web/src/List.tsx:9 no test for an empty list",
    );
    const result = await rounds();
    expect(result.rounds).toBe(2);
    expect(result.latestHasHighFinding).toBe(false);
  });

  it("takes the tier from the files the branch changed", async () => {
    git(app, "checkout", "-q", "-b", "docs", "main");
    commit("docs/guide.md");
    expect((await rounds()).tier).toBe("docs");
    commit("apps/server/src/auth/session.ts");
    expect((await rounds()).tier).toBe("high");
  });

  it("still counts a record whose commit git cannot place", async () => {
    git(app, "checkout", "-q", "-b", "feature", "main");
    commit("apps/web/src/List.tsx");
    record("review-1.md", "1234567890abcdef1234567890abcdef12345678");
    const result = await rounds();
    expect(result.rounds).toBe(1);
    expect(result.headReviewed).toBeNull();
  });

  it("is empty, and standard, where nothing can be read", async () => {
    const result = await readBranchReviewRounds({
      specPath: NodePath.join(increment, "spec.md"),
      root: NodePath.join(root, "missing"),
      git: () => Promise.resolve({ code: null, stdout: "" }),
    });
    expect(result).toEqual({
      rounds: 0,
      latest: null,
      tier: "standard",
      latestHasHighFinding: false,
      headReviewed: null,
    });
  });
});
