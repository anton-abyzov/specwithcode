import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import {
  GitCommandError,
  GitManagerError,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ThreadPullRequestLink,
} from "@specweave-studio/contracts";

import {
  branchLanded,
  branchReadyForPullRequest,
  checkoutSignature,
  FAILURE_RETRY_AFTER_MS,
  failureAlreadyReported,
  failureNotice,
  failureNoticeDue,
  latestStartedRun,
  mergeStep,
  RESOLVED_NOTICE_TITLE,
  landedOutcome,
  resolvedBlockedNotices,
  threadFinished,
} from "./ThreadFinishActionService.ts";

// Built at runtime so secret scanners do not flag these test fixtures.
const FAKE_GITHUB_TOKEN_1 = "ghp" + "_" + "abcdefghijklmnopqrstuvwxyz0123";
const FAKE_GITHUB_TOKEN_2 = "ghp" + "_" + "abcdefghijklmnopqrstuvwxyz0123456789";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const run = (
  ordinal: number,
  status: OrchestrationV2Run["status"],
  completedAt: string | null = null,
): OrchestrationV2Run =>
  ({
    id: `run-${ordinal}`,
    ordinal,
    status,
    completedAt: completedAt === null ? null : at(completedAt),
  }) as unknown as OrchestrationV2Run;

const cleanBranch = {
  isRepo: true,
  hasPrimaryRemote: true,
  isDefaultRef: false,
  refName: "feat/x",
  hasWorkingTreeChanges: false,
  aheadOfDefaultCount: 2,
  pr: null,
} as const;

describe("thread finish action", () => {
  it("treats a thread as finished only when its last turn completed and nothing waits", () => {
    expect(threadFinished([run(1, "completed", "2026-10-15T10:00:00Z")])).toBe(true);
    expect(threadFinished([run(1, "completed", "2026-10-15T10:00:00Z"), run(2, "queued")])).toBe(
      false,
    );
    expect(threadFinished([run(1, "completed", "2026-10-15T10:00:00Z"), run(2, "running")])).toBe(
      false,
    );
    expect(
      threadFinished([
        run(1, "completed", "2026-10-15T10:00:00Z"),
        run(2, "interrupted", "2026-10-15T11:00:00Z"),
      ]),
    ).toBe(false);
    expect(threadFinished([])).toBe(false);
  });

  it("picks the run that ended last, ignoring queued and rolled back runs", () => {
    const runs = [
      run(1, "completed", "2026-10-15T12:00:00Z"),
      run(2, "failed", "2026-10-15T11:00:00Z"),
      run(3, "rolled_back", "2026-10-15T13:00:00Z"),
    ];
    expect(latestStartedRun(runs)?.id).toBe("run-1");
  });

  it("proposes only a clean feature branch with commits or an open PR", () => {
    expect(branchReadyForPullRequest(cleanBranch, "feat/x")).toBe(true);
    expect(branchReadyForPullRequest({ ...cleanBranch, isDefaultRef: true }, "feat/x")).toBe(false);
    expect(
      branchReadyForPullRequest({ ...cleanBranch, hasWorkingTreeChanges: true }, "feat/x"),
    ).toBe(false);
    expect(branchReadyForPullRequest({ ...cleanBranch, refName: "other" }, "feat/x")).toBe(false);
    expect(branchReadyForPullRequest({ ...cleanBranch, aheadOfDefaultCount: 0 }, "feat/x")).toBe(
      false,
    );
    expect(branchReadyForPullRequest({ ...cleanBranch, hasPrimaryRemote: false }, "feat/x")).toBe(
      false,
    );
  });

  it("merges a ready PR, hands a pending one to auto-merge and refuses a broken one", () => {
    const base = { number: 123, state: "open", baseBranch: "develop" } as const;
    expect(mergeStep({ ...base, checksState: "passing", mergeability: "mergeable" })).toEqual({
      type: "merge",
    });
    expect(mergeStep({ ...base, checksState: null, mergeability: "mergeable" })).toEqual({
      type: "merge",
    });
    expect(mergeStep({ ...base, checksState: "pending", mergeability: "mergeable" })).toEqual({
      type: "auto-merge",
    });
    expect(mergeStep({ ...base, checksState: "passing", mergeability: "unknown" })).toEqual({
      type: "auto-merge",
    });
    expect(mergeStep({ ...base, checksState: "failing", mergeability: "mergeable" })).toEqual({
      type: "done",
      notice: "blocked",
      message: "Checks failed on #123; not merging into develop",
    });
    expect(
      mergeStep({ ...base, checksState: "passing", mergeability: "conflicting" }),
    ).toMatchObject({ type: "done", notice: "blocked" });
    expect(mergeStep({ ...base, state: "merged" })).toEqual({
      type: "done",
      notice: "merged",
      message: "Merged #123 into develop",
    });
  });
});

const link = (
  number: number,
  repository: string,
  headBranch: string,
  state: "open" | "merged" | "closed",
  linkedAt: string,
): ThreadPullRequestLink =>
  ({
    host: "github.com",
    repository,
    number,
    url: `https://github.com/${repository}/pull/${number}`,
    source: "agent",
    linkedAt,
    snapshot: { state, headBranch, baseBranch: "main" },
    stack: null,
  }) as unknown as ThreadPullRequestLink;

describe("linked pull requests", () => {
  // The 1209 thread after the repository move: its worktree branch merged in the old repository,
  // and its work continued on another branch in the new one.
  const merged1209 = link(
    1430,
    "anton-abyzov/specwithcode-dev",
    "feat/1209-skill-authoring",
    "merged",
    "2026-11-05T22:55:29.777Z",
  );
  const open1248 = link(
    26,
    "anton-abyzov/specwithcode",
    "feat/1248-skill-management",
    "open",
    "2026-11-07T04:42:13.711Z",
  );

  it("treats a branch whose pull request merged in any repository as landed", () => {
    expect(branchLanded([merged1209, open1248], "feat/1209-skill-authoring")).toBe(true);
    expect(
      branchLanded([link(3, "o/r", "feat/x", "closed", "2026-11-01T00:00:00Z")], "feat/x"),
    ).toBe(true);
  });

  it("keeps proposing a branch with nothing landed or something still open", () => {
    expect(branchLanded([], "feat/x")).toBe(false);
    expect(branchLanded([open1248], "feat/1209-skill-authoring")).toBe(false);
    expect(
      branchLanded(
        [
          link(3, "o/r", "feat/x", "closed", "2026-11-01T00:00:00Z"),
          link(9, "o/r", "feat/x", "open", "2026-11-02T00:00:00Z"),
        ],
        "feat/x",
      ),
    ).toBe(false);
    expect(
      branchLanded([merged1209, { ...open1248, snapshot: null }], "feat/1209-skill-authoring"),
    ).toBe(false);
  });

  it("ignores links the user removed", () => {
    expect(
      branchLanded([{ ...merged1209, source: "stack-dismissed" }], "feat/1209-skill-authoring"),
    ).toBe(false);
  });
});

describe("checkoutSignature", () => {
  const state = { refName: "feat/x", hasUpstream: true, aheadCount: 0, aheadOfDefaultCount: 4 };

  it("stays the same until the branch, upstream or commits change", () => {
    expect(checkoutSignature("/w", state)).toBe(checkoutSignature("/w", { ...state }));
    expect(checkoutSignature("/w", state)).not.toBe(checkoutSignature("/other", state));
    expect(checkoutSignature("/w", state)).not.toBe(
      checkoutSignature("/w", { ...state, refName: "feat/y" }),
    );
    expect(checkoutSignature("/w", state)).not.toBe(
      checkoutSignature("/w", { ...state, aheadOfDefaultCount: 5 }),
    );
    expect(checkoutSignature("/w", state)).not.toBe(
      checkoutSignature("/w", { ...state, aheadCount: 1 }),
    );
  });

  it("changes when a pull request is opened by hand", () => {
    const pr = {
      number: 1782,
      title: "Jarvis speed",
      url: "https://github.com/anton-abyzov/persi/pull/1782",
      baseRef: "main",
      headRef: "feat/x",
      state: "open" as const,
    };
    expect(checkoutSignature("/w", { ...state, pr: null })).toBe(checkoutSignature("/w", state));
    expect(checkoutSignature("/w", { ...state, pr })).not.toBe(checkoutSignature("/w", state));
  });
});

describe("set failure reporting", () => {
  const previous = { checkout: "a\0b", detail: "refused", at: 1_000 };

  it("skips a retry for the same checkout state inside the window", () => {
    expect(failureAlreadyReported(previous, "a\0b", 1_000 + FAILURE_RETRY_AFTER_MS - 1)).toBe(true);
    expect(failureAlreadyReported(previous, "a\0b", 1_000 + FAILURE_RETRY_AFTER_MS)).toBe(false);
    expect(failureAlreadyReported(previous, "a\0c", 1_001)).toBe(false);
    expect(failureAlreadyReported(undefined, "a\0b", 1_001)).toBe(false);
  });

  it("notices only a new failure text or a changed checkout state", () => {
    expect(failureNoticeDue(previous, "a\0b", "refused")).toBe(false);
    expect(failureNoticeDue(previous, "a\0b", "archived")).toBe(true);
    expect(failureNoticeDue(previous, "a\0c", "refused")).toBe(true);
    expect(failureNoticeDue(undefined, "a\0b", "refused")).toBe(true);
  });
});

describe("failureNotice", () => {
  it("says what to do when the branch has no history in common with the base", () => {
    const error = new GitManagerError({
      operation: "runPrStep",
      cwd: "/w",
      detail:
        "Branch feat/1209-skill-authoring shares no commits with main, so there is nothing to propose into it.",
    });
    const [summary] = failureNotice("Could not open a pull request", error, {
      branch: "feat/1209-skill-authoring",
      worktree: "/w",
    }).split("\n");
    expect(summary).toBe(
      "Could not open a pull request: feat/1209-skill-authoring has no history in common with main. Rebase it onto main, or link this thread's pull request.",
    );
  });

  it("drops the Git manager prefix from the summary line", () => {
    const error = new GitManagerError({
      operation: "runPrStep",
      cwd: "/w",
      detail: "Current branch has not been pushed. Push before creating a PR.",
    });
    const message = failureNotice("Could not open a pull request", error, {
      branch: "b",
      worktree: "/w",
    });
    expect(message.split("\n")[0]).toBe(
      "Could not open a pull request: Current branch has not been pushed. Push before creating a PR.",
    );
    expect(message).toContain("Operation: runPrStep");
  });

  it("scrubs URL credentials while retaining the full automatic PR failure", () => {
    const error = new GitCommandError({
      operation: "GitVcsDriver.readRangeContext.diffStat",
      command: "git",
      cwd: "/tmp/wt",
      exitCode: 128,
      detail: `fatal: fixture range failure https://fixture-user:fixture-password-${"x".repeat(220)}@example.invalid/repo?token=fixture-query-token&branch=develop ${"diagnostic-context ".repeat(350)}END-OF-FULL-DIAGNOSTIC`,
    });
    const message = failureNotice("Could not open a pull request", error, {
      branch: "ops/watch",
      worktree: "/tmp/wt",
    });
    expect(message).not.toContain("fixture-password-");
    expect(message).not.toContain("fixture-query-token");
    expect(message).toContain("token=[redacted]&branch=develop diagnostic-context");
    expect(message).toContain("Operation: GitVcsDriver.readRangeContext.diffStat");
    expect(message).toContain("Exit code: 128");
    expect(message.length).toBeGreaterThan(4_000);
    expect(message.endsWith("END-OF-FULL-DIAGNOSTIC")).toBe(true);
  });

  it.each([
    `${"x".repeat(170)}https://user:demo-fake-secret@github.com/example`,
    `${"x".repeat(177)} ${FAKE_GITHUB_TOKEN_2}`,
  ])("redacts credentials before shortening the summary", (detail) => {
    const message = failureNotice("Could not open a pull request", new Error(detail), {
      branch: "ops/watch",
      worktree: "/tmp/wt",
    });
    expect(message).not.toContain("demo-fake-secret");
    expect(message).not.toContain("ghp_");
    expect(message.split("\n")[0]).toContain("[redacted]");
  });

  it("keeps a one-line summary and the full Git diagnostics, without credentials", () => {
    const error = new GitCommandError({
      operation: "GitVcsDriver.readRangeContext.diffStat",
      command: "git",
      cwd: "/tmp/wt",
      exitCode: 128,
      detail:
        "Git command exited with a non-zero status.: fatal: origin/main...HEAD: no merge base",
    });
    const message = failureNotice("Could not open a pull request", error, {
      branch: "ops/watch",
      worktree: "/tmp/wt",
    });
    const [summary, ...rest] = message.split("\n");
    expect(summary).toContain("Could not open a pull request: Git command failed in");
    expect(rest.join("\n")).toContain("Branch: ops/watch");
    expect(rest.join("\n")).toContain("Exit code: 128");
    expect(message).toContain("fatal: origin/main...HEAD: no merge base");

    const leaked = failureNotice(
      "Could not open a pull request",
      new Error(`push failed\nfatal: https://user:${FAKE_GITHUB_TOKEN_1}@github.com/x`),
      { branch: "b", worktree: "/w" },
    );
    expect(leaked).toContain("fatal:");
    expect(leaked).not.toContain(FAKE_GITHUB_TOKEN_1);
  });
});

describe("landedOutcome (1926)", () => {
  const pr = (state: "open" | "merged" | "closed", headRef = "feat/x") => ({
    number: 1782,
    title: "Jarvis speed",
    url: "https://github.com/anton-abyzov/persi/pull/1782",
    baseRef: "main",
    headRef,
    state,
  });

  it("names a merged or closed pull request for the branch the checkout is on", () => {
    expect(landedOutcome({ refName: "feat/x", pr: pr("merged") }, "feat/x")).toBe(
      "#1782 was merged",
    );
    expect(landedOutcome({ refName: "feat/x", pr: pr("closed") }, "feat/x")).toBe(
      "#1782 was closed",
    );
    expect(landedOutcome({ refName: "feat/x", pr: pr("open") }, "feat/x")).toBeNull();
    expect(landedOutcome({ refName: "feat/x", pr: null }, "feat/x")).toBeNull();
    expect(landedOutcome({ refName: "main", pr: pr("merged") }, "feat/x")).toBeNull();
    expect(landedOutcome({ refName: "feat/x", pr: pr("merged", "feat/y") }, "feat/x")).toBeNull();
  });
});

describe("resolved blocked notices (1926)", () => {
  const notice = (runId: string, signal: string, message: string) =>
    ({
      id: `turn-item:run:${runId}:signal:${signal}`,
      runId,
      type: "system_notice",
      title: "Pull request blocked",
      message,
    }) as unknown as OrchestrationV2TurnItem;
  const now = at("2026-12-18T03:10:00Z");
  const blockedOn = (runId: string, branch: string) =>
    notice(
      runId,
      "finish-blocked",
      `Could not open every pull request: app: Text generation failed\n\nRepository: app\nBranch: ${branch}\nWorktree: /w`,
    );

  it("rewrites each unresolved notice about this branch's pull request, once", () => {
    const blocked = blockedOn("run-19", "feat/jarvis");
    const resolved = resolvedBlockedNotices(
      [run(17, "completed"), run(18, "completed"), run(19, "completed")],
      [
        blocked,
        notice("run-18", "finish-opened", "Opened specweave-umb #523"),
        notice(
          "run-18",
          "finish-blocked",
          "Resolved: #1 is open.\n\nEarlier: x\nBranch: feat/jarvis",
        ),
        // Another branch's failure and a merge block stay warnings.
        blockedOn("run-17", "feat/other"),
        notice("run-17", "finish-blocked", "Checks failed on #5; not merging into main"),
        blockedOn("run-7", "feat/jarvis"),
      ],
      "feat/jarvis",
      "Found app #1782 already open.",
      now,
    );
    expect(resolved).toHaveLength(1);
    const [entry] = resolved;
    expect(entry!.run.id).toBe("run-19");
    expect(entry!.item.id).toBe(blocked.id);
    expect(entry!.item.title).toBe(RESOLVED_NOTICE_TITLE);
    expect(entry!.item.updatedAt).toBe(now);
    expect(entry!.item.type === "system_notice" && entry!.item.message).toBe(
      "Resolved: Found app #1782 already open.\n\nEarlier: Could not open every pull request: app: Text generation failed\n\nRepository: app\nBranch: feat/jarvis\nWorktree: /w",
    );
  });

  it("matches the branch line exactly, not a branch that only starts the same", () => {
    expect(
      resolvedBlockedNotices(
        [run(1, "completed")],
        [blockedOn("run-1", "feat/jarvis-2")],
        "feat/jarvis",
        "x",
        now,
      ),
    ).toHaveLength(0);
  });
});
