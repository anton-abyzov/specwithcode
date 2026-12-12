// @effect-diagnostics nodeBuiltinImport:off - A test that builds a scratch project with git.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { repositoryInspectionEnv } from "../project/ProjectRepositoryInspection.ts";
import { boardReviewHeads, readBranchReviewRounds } from "./reviewBranch.ts";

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

const rounds = (branch?: string) =>
  readBranchReviewRounds({ specPath: NodePath.join(increment, "spec.md"), root, branch });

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

it("a board approval stops covering the increment after a new commit", async () => {
  const spec = NodePath.join(increment, "spec.md");
  const tip = commit("List.tsx");
  record("review-1.md", tip, "ship");
  expect(await boardReviewHeads(spec, root, [])).toMatchObject([[{ head: tip, verdict: "ship" }]]);
  commit("List.tsx", "changed");
  expect(await boardReviewHeads(spec, root, [])).toEqual([[]]);
});

it("reads project reports and uses the implementing ledger for missing authors", async () => {
  const project = NodePath.join(root, "project");
  const dest = NodePath.join(project, ".specweave", "increments", NodePath.basename(increment));
  NodeFS.mkdirSync(dest, { recursive: true });
  const path = record("review-other.md", commit("List.tsx"), "ship");
  NodeFS.writeFileSync(path, NodeFS.readFileSync(path, "utf8").replace(" author=claude", ""));
  NodeFS.renameSync(NodePath.join(increment, "reports"), NodePath.join(dest, "reports"));
  NodeFS.writeFileSync(
    NodePath.join(increment, "ledger.jsonl"),
    JSON.stringify({ e: "done", by: "codex@test" }),
  );
  const result = await readBranchReviewRounds({
    root,
    projectRoot: project,
    specPath: NodePath.join(increment, "spec.md"),
  });
  expect(result.headRecords).toMatchObject([
    [{ author: "openai", family: "google", verdict: "ship" }],
  ]);
});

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
      depth: "standard",
      highFinding: false,
      family: "google",
      model: "gemini-4-neon",
      author: "claude",
    });

    // Every record of the head, newest first: who reviewed is asked of all of them.
    expect(
      result.headRecords?.map((records) => records.map((record) => record.reportPath)),
    ).toEqual([[again, NodePath.join(increment, "reports", "reviews", "review-1.md")]]);

    commit("apps/web/src/List.tsx", "fixed");
    expect((await rounds()).headReviewed).toBeNull();
    expect((await rounds()).headRecords).toEqual([[]]);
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

  it("reads the thread's branch where the shared checkout is on another", async () => {
    git(app, "checkout", "-q", "-b", "feature", "main");
    const first = commit("apps/server/src/auth/session.ts");
    record("review-1.md", first);
    const head = commit("apps/server/src/auth/session.ts", "fixed");
    // Another thread's branch is checked out in the shared project folder.
    git(app, "checkout", "-q", "-b", "other", "main");
    const other = commit("docs/guide.md");
    record("review-other.md", other);

    const result = await rounds("feature");
    expect(result.rounds).toBe(1);
    expect(result.latest?.head).toBe(first);
    expect(result.tier).toBe("high");
    expect(result.headReviewed).toBeNull();
    // Without the branch the checked-out one is read: its own round, its own files.
    const checkedOut = await rounds();
    expect(checkedOut.latest?.head).toBe(other);
    expect(checkedOut.tier).toBe("docs");
    expect(checkedOut.headReviewed?.head).toBe(other);
    // A branch a repository does not have falls back to what is checked out.
    expect((await rounds("no-such-branch")).latest?.head).toBe(other);
    expect(head).not.toBe(first);
  });

  it("never reads the folder around a repository this checkout does not hold", async () => {
    // The umbrella is a repository; the app's folder is not a checkout of its own.
    NodeFS.rmSync(NodePath.join(app, ".git"), { recursive: true, force: true });
    git(root, "init", "-q", "-b", "main");
    NodeFS.writeFileSync(NodePath.join(root, "notes.md"), "notes\n");
    git(root, "add", "notes.md");
    git(root, "commit", "-q", "-m", "notes");
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(root, "checkout", "-q", "-b", "feature");
    NodeFS.writeFileSync(NodePath.join(root, "plan.md"), "plan\n");
    git(root, "add", "plan.md");
    git(root, "commit", "-q", "-m", "plan");
    record("review-1.md", git(root, "rev-parse", "HEAD"), "fix first", "", ".");

    const result = await rounds();
    // The umbrella's documentation-only diff says nothing about the app's code,
    // and its reviewed commit is not a review of the app.
    expect(result.tier).toBe("standard");
    expect(result.headReviewed).toBeNull();
  });

  it("needs every repository under review at a reviewed commit", async () => {
    const api = NodePath.join(root, "repositories/acme/api");
    NodeFS.mkdirSync(api, { recursive: true });
    NodeFS.appendFileSync(
      NodePath.join(increment, "spec.md"),
      "\n### T-02 Two\n- AC: AC-01 | Files: repositories/acme/api/src/index.ts | Test: true\n",
    );
    git(app, "checkout", "-q", "-b", "feature", "main");
    record("review-1.md", commit("apps/web/src/List.tsx"));
    // The second repository is named by the tasks and is no checkout here.
    expect((await rounds()).headReviewed).toBeNull();
  });

  it("is not documentation while a repository under review cannot be read", async () => {
    NodeFS.appendFileSync(
      NodePath.join(increment, "spec.md"),
      "\n### T-02 Two\n- AC: AC-01 | Files: repositories/acme/api/src/index.ts | Test: true\n",
    );
    git(app, "checkout", "-q", "-b", "feature", "main");
    commit("docs/guide.md");
    // The app changed only documentation; the api's change is unknown.
    expect((await rounds()).tier).toBe("standard");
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
      headRecords: null,
    });
  });
});
