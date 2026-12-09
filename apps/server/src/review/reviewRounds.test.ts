// @effect-diagnostics nodeBuiltinImport:off - A test that writes an increment folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ThreadId } from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { adversarialReviewPrompt } from "./adversarialReviewPrompt.ts";
import {
  type IncrementReviewRounds,
  readIncrementReviewRecords,
  readIncrementReviewRounds,
} from "./incrementReview.ts";
import {
  effectiveReviewRounds,
  isReviewDelegation,
  messageFromCoordinator,
  messageFromPerson,
  priorReviewRoundsByTitle,
  reviewDeltaLines,
  reviewRoundRefusal,
  reviewsStartedInRun,
} from "./reviewRounds.ts";
import { REVIEW_ROUND_CAPS } from "./reviewRisk.ts";

let folder: string;

const HEAD = (n: number) => `${String(n).repeat(7)}${"a".repeat(33)}`;

function record(rel: string, head: string | null, at: string, verdict = "fix first") {
  const path = NodePath.join(folder, "reports", rel);
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  const line =
    head === null
      ? ""
      : `<!-- specweave review: reviewer=gpt-6.2-sol model=gpt-6.2-sol family=openai author=claude depth=standard repo=repositories/app head=${head} at=${at} -->\n`;
  NodeFS.writeFileSync(path, `${line}# Review\nVerdict: ${verdict}\n`);
  return path;
}

beforeEach(() => {
  folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "review-rounds-"));
  NodeFS.writeFileSync(NodePath.join(folder, "spec.md"), "# Demo\n");
});
afterEach(() => NodeFS.rmSync(folder, { recursive: true, force: true }));

const spec = () => NodePath.join(folder, "spec.md");

describe("readIncrementReviewRounds", () => {
  it("is empty for an increment without reviews", async () => {
    expect(await readIncrementReviewRounds(spec())).toEqual({ rounds: 0, latest: null });
  });

  it("counts distinct reviewed commits and names the newest, whatever the copies", async () => {
    record("reviews/review-gpt-6.2-sol-1.md", HEAD(1), "2026-11-20T10:00:00Z");
    // The same round kept twice (a round file and the recorded copy) counts once.
    record("review-round-1.md", HEAD(1), "2026-11-20T10:00:00Z");
    record("reviews/review-gpt-6.2-sol-2.md", HEAD(2), "2026-11-20T12:00:00Z");
    const newest = record(
      "reviews/review-gpt-6.2-sol-3.md",
      HEAD(3),
      "2026-11-20T14:00:00Z",
      "ship",
    );
    // A report without a recorded commit is not a round.
    record("review-notes.md", null, "2026-11-20T15:00:00Z");
    const rounds = await readIncrementReviewRounds(spec());
    expect(rounds.rounds).toBe(3);
    expect(rounds.latest).toEqual({
      head: HEAD(3),
      repo: "repositories/app",
      verdict: "ship",
      reportPath: newest,
    });
  });
});

describe("review records", () => {
  it("counts a short commit id and the full one as one round", async () => {
    record("reviews/review-1.md", HEAD(1), "2026-11-20T10:00:00Z");
    record("reviews/review-2.md", HEAD(1).slice(0, 9), "2026-11-20T11:00:00Z");
    record("reviews/review-3.md", HEAD(2), "2026-11-20T12:00:00Z");
    expect((await readIncrementReviewRounds(spec())).rounds).toBe(2);
  });

  it("reads a critical or high finding from its heading, not from a sentence", async () => {
    const write = (name: string, body: string) => {
      const path = record(name, HEAD(1), "2026-11-20T10:00:00Z");
      NodeFS.appendFileSync(path, `\n${body}\n`);
    };
    const high = async () => (await readIncrementReviewRecords(spec()))[0]?.highFinding;
    write("reviews/review-1.md", "No [critical] or [high] findings; one [medium] below.");
    expect(await high()).toBe(false);
    NodeFS.rmSync(NodePath.join(folder, "reports"), { recursive: true });
    write("reviews/review-1.md", "## [High] apps/web/src/List.tsx:4 loses a row");
    expect(await high()).toBe(true);
    NodeFS.rmSync(NodePath.join(folder, "reports"), { recursive: true });
    write("reviews/review-1.md", "[critical] Lost claim\nWhere: src/ledger.ts:142");
    expect(await high()).toBe(true);
  });
});

const ROUNDS = (rounds: number): IncrementReviewRounds => ({
  rounds,
  latest:
    rounds === 0
      ? null
      : { head: HEAD(rounds), repo: "repositories/app", verdict: "fix first", reportPath: "/r.md" },
});

describe("reviewDeltaLines", () => {
  it("says nothing for a first review", () => {
    expect(reviewDeltaLines(ROUNDS(0))).toEqual([]);
  });

  it("holds a later round to the delta and to findings that break something", () => {
    const standard = reviewDeltaLines(ROUNDS(1), "standard").join("\n");
    expect(standard).toContain("review round 2 of this branch");
    expect(standard).toContain("Mark a finding critical or high only when it breaks");
    expect(standard).not.toContain("documentation and copy");
    expect(reviewDeltaLines(ROUNDS(1), "docs").join("\n")).toContain(
      "a wording or style preference is never critical or high",
    );
  });

  it("names the last reviewed commit and limits the review to the change since it", () => {
    const text = reviewDeltaLines(ROUNDS(2)).join("\n");
    expect(text).toContain("review round 3");
    expect(text).toContain(`git diff ${HEAD(2)}..`);
    expect(text).toContain("/r.md");
    expect(text).toContain("no longer reachable");
  });

  it("gives the automatic re-review one diff to read", () => {
    const prompt = adversarialReviewPrompt({
      sourceTitle: "Work",
      authorLabel: "Claude · Opus 5.5",
      authorFamily: "claude",
      branch: "feature",
      incrementId: "1577",
      specPath: null,
      pullRequestUrl: null,
      trigger: "manual",
      earlierRounds: reviewDeltaLines(ROUNDS(2)),
      lastReviewedCommit: HEAD(2),
    });
    const step1 = prompt.split("\n").find((line) => line.startsWith("1. "))!;
    expect(step1).toContain(
      `Find the change since the last reviewed commit: \`git diff ${HEAD(2)}..feature\``,
    );
    // The whole change is only the fallback for an unreachable commit.
    expect(step1).toMatch(/Only when that commit is no longer reachable, review the whole change/);
    expect(step1.indexOf(HEAD(2))).toBeLessThan(step1.indexOf("origin/main...feature"));
  });

  it("reaches the automatic review prompt", () => {
    const prompt = adversarialReviewPrompt({
      sourceTitle: "Work",
      authorLabel: "Claude · Opus 5.5",
      authorFamily: "claude",
      branch: "feature",
      incrementId: "1577",
      specPath: null,
      pullRequestUrl: null,
      trigger: "manual",
      earlierRounds: reviewDeltaLines(ROUNDS(1)),
    });
    expect(prompt).toContain(`git diff ${HEAD(1)}..`);
    expect(
      adversarialReviewPrompt({
        sourceTitle: "Work",
        authorLabel: "Claude · Opus 5.5",
        authorFamily: "claude",
        branch: null,
        incrementId: null,
        specPath: null,
        pullRequestUrl: null,
        trigger: "manual",
      }),
    ).not.toContain("review round");
  });
});

describe("reviewRoundRefusal", () => {
  const agent = { unlocked: false, reviewsThisRun: 0 };
  const TIERS = ["docs", "standard", "high"] as const;
  const headReviewed = {
    head: HEAD(1),
    repo: "repositories/app",
    verdict: "fix first" as const,
    reportPath: "/reports/reviews/review-1.md",
    family: "google",
    model: null,
    author: null,
  };

  it("starts every round below the ceiling with no person involved", () => {
    for (const tier of TIERS)
      for (let rounds = 0; rounds < REVIEW_ROUND_CAPS[tier].ceiling; rounds += 1)
        expect(reviewRoundRefusal({ rounds: ROUNDS(rounds), tier, ...agent })).toBeNull();
    // The rounds the owner was asked to approve on December 5, 2026.
    expect(reviewRoundRefusal({ rounds: ROUNDS(3), ...agent })).toBeNull();
    expect(reviewRoundRefusal({ rounds: ROUNDS(2), tier: "docs", ...agent })).toBeNull();
    expect(reviewRoundRefusal({ rounds: { rounds: 3, latest: null }, ...agent })).toBeNull();
  });

  it("stops by itself at the ceiling", () => {
    const refusal = reviewRoundRefusal({ rounds: ROUNDS(6), ...agent });
    expect(refusal).toContain("already ran 6 rounds on a standard change");
    expect(refusal).toContain("Decide it yourself");
    expect(refusal).toContain("end your turn with the open findings in your result");
    expect(reviewRoundRefusal({ rounds: ROUNDS(4), tier: "docs", ...agent })).toContain(
      "documentation and copy",
    );
    expect(reviewRoundRefusal({ rounds: ROUNDS(8), tier: "high", ...agent })).toContain(
      "8 rounds on high-risk work",
    );
  });

  it("does not review a commit twice", () => {
    const refusal = reviewRoundRefusal({ rounds: ROUNDS(1), headReviewed, ...agent });
    expect(refusal).toContain(`Commit \`${HEAD(1)}\` was already reviewed (verdict "fix first")`);
    expect(refusal).toContain("/reports/reviews/review-1.md");
    expect(refusal).toContain("Nothing was started");
    expect(refusal).toContain("commit the fixes");
  });

  it("lets the lead's word cover one round past a stop, not a loop", () => {
    const unlocked = { unlocked: true, reviewsThisRun: 0 };
    expect(reviewRoundRefusal({ rounds: ROUNDS(6), ...unlocked })).toBeNull();
    expect(reviewRoundRefusal({ rounds: ROUNDS(1), headReviewed, ...unlocked })).toBeNull();
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(6), unlocked: true, reviewsThisRun: 1 }),
    ).not.toBeNull();
  });

  it("lets the project coordinator's own delegation pass the ceiling once per run (1677)", () => {
    const lead = { unlocked: false, lead: true };
    // m1, December 5, 2026: high-risk work, 7 rounds done, the coordinator
    // woken by its worker. Round 8 and then round 9 start.
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(7), tier: "high", ...lead, reviewsThisRun: 0 }),
    ).toBeNull();
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(8), tier: "high", ...lead, reviewsThisRun: 0 }),
    ).toBeNull();
    for (const tier of TIERS)
      expect(
        reviewRoundRefusal({
          rounds: ROUNDS(REVIEW_ROUND_CAPS[tier].ceiling + 3),
          tier,
          ...lead,
          reviewsThisRun: 0,
        }),
      ).toBeNull();
    // One per run: the loop guard still holds inside a run.
    const second = reviewRoundRefusal({
      rounds: ROUNDS(9),
      tier: "high",
      ...lead,
      reviewsThisRun: 1,
    });
    expect(second).toContain("already ran 9 rounds on high-risk work");
    expect(second).toContain("You lead this work");
    expect(second).not.toContain("the project coordinator reads it");
  });

  it("does not let the coordinator review a commit twice, and tells it what to do", () => {
    const refusal = reviewRoundRefusal({
      rounds: ROUNDS(1),
      headReviewed,
      unlocked: false,
      lead: true,
      reviewsThisRun: 0,
    });
    expect(refusal).toContain("Nothing was started");
    expect(refusal).toContain("send its open findings to the worker");
    expect(refusal).not.toContain("Act on that report yourself");
  });

  it("never sends a review round to a person (1672)", () => {
    const refusals = [
      ...TIERS.map((tier) =>
        reviewRoundRefusal({ rounds: ROUNDS(REVIEW_ROUND_CAPS[tier].ceiling), tier, ...agent }),
      ),
      reviewRoundRefusal({ rounds: { rounds: 9, latest: null }, ...agent }),
      reviewRoundRefusal({ rounds: ROUNDS(1), headReviewed, ...agent }),
      // The coordinator's forms (1677).
      ...TIERS.map((tier) =>
        reviewRoundRefusal({
          rounds: ROUNDS(REVIEW_ROUND_CAPS[tier].ceiling),
          tier,
          unlocked: false,
          lead: true,
          reviewsThisRun: 1,
        }),
      ),
      reviewRoundRefusal({
        rounds: ROUNDS(1),
        headReviewed,
        unlocked: false,
        lead: true,
        reviewsThisRun: 0,
      }),
    ];
    for (const refusal of refusals) {
      expect(refusal).not.toBeNull();
      expect(refusal).not.toMatch(/owner|ask_user|approv|the user|a card/iu);
    }
  });
});

describe("reviewsStartedInRun", () => {
  const review = (runId: string, title: string, status = "completed") =>
    ({
      origin: "app_owned",
      title,
      routing: { taskClass: "review" },
      runId,
      status,
    }) as unknown as Parameters<typeof reviewsStartedInRun>[0][number];

  it("counts this run's reviews of the same subject only (1677)", () => {
    const tasks = [
      review("run:1", "PR A review"),
      review("run:1", "pr a review "),
      review("run:1", "PR B review"),
      review("run:0", "PR A review"),
      review("run:1", "PR A review", "failed"),
      review("run:1", "PR A review", "cancelled"),
    ];
    expect(reviewsStartedInRun(tasks, "run:1", "PR A review")).toBe(2);
    // Another pull request's review in the same run leaves this one its round.
    expect(reviewsStartedInRun(tasks, "run:1", "PR C review")).toBe(0);
    // No title: every review of the run that read something.
    expect(reviewsStartedInRun(tasks, "run:1", undefined)).toBe(3);
  });
});

describe("messageFromCoordinator", () => {
  const coordinator = ThreadId.make("project-coordinator:p1");
  const is = (id: string) => id === coordinator;
  it("accepts only a message the project coordinator's thread sent", () => {
    expect(messageFromCoordinator({ role: "user", senderThreadId: coordinator }, is)).toBe(true);
    expect(
      messageFromCoordinator({ role: "user", senderThreadId: ThreadId.make("thread:other") }, is),
    ).toBe(false);
    expect(messageFromCoordinator({ role: "user" }, is)).toBe(false);
    expect(messageFromCoordinator({ role: "assistant", senderThreadId: coordinator }, is)).toBe(
      false,
    );
  });
});

describe("messageFromPerson", () => {
  const typed = { role: "user" as const };
  it("accepts a person's own message only", () => {
    expect(messageFromPerson(typed)).toBe(true);
    expect(messageFromPerson({ ...typed, senderThreadId: ThreadId.make("thread:other") })).toBe(
      false,
    );
    expect(messageFromPerson({ ...typed, scheduledTaskId: "routine:1" as never })).toBe(false);
    expect(messageFromPerson({ ...typed, delegatedCompletion: {} as never })).toBe(false);
    expect(messageFromPerson({ ...typed, peerMessage: {} as never })).toBe(false);
    expect(messageFromPerson({ ...typed, notification: {} as never })).toBe(false);
    expect(messageFromPerson({ role: "assistant" })).toBe(false);
  });
});

describe("isReviewDelegation", () => {
  it("counts reviews routed as reviews or to a reviewer family only", () => {
    const task = (over: Record<string, unknown>) =>
      ({ origin: "app_owned", title: "x", ...over }) as never;
    expect(isReviewDelegation(task({ routing: { taskClass: "review" } }))).toBe(true);
    expect(
      isReviewDelegation(task({ routing: { taskClass: "code", reviewFamily: "openai" } })),
    ).toBe(true);
    expect(isReviewDelegation(task({ routing: { taskClass: "code" } }))).toBe(false);
    expect(isReviewDelegation(task({}))).toBe(false);
    expect(isReviewDelegation(task({ routing: { taskClass: "review" }, purpose: "advisor" }))).toBe(
      false,
    );
  });
});

describe("rounds of a pull request review without an increment", () => {
  const review = (title: string | null, over: Record<string, unknown> = {}) =>
    ({ origin: "app_owned", title, routing: { taskClass: "review" }, ...over }) as never;
  const title = "PR #1099 review: Keys bar, open apps, Option+Tab, edge push";

  it("counts this thread's earlier delegations under the same title", () => {
    const tasks = [
      review(title),
      review(` ${title.toUpperCase()} `),
      review(title),
      review("PR #1103 review: key order and viewer IME"),
      review(title, { purpose: "advisor" }),
      review(title, { origin: "provider_native" }),
      review(null),
      // A review that failed or was cancelled read nothing.
      review(title, { status: "failed" }),
      review(title, { status: "cancelled" }),
      // Implementation work under the same title is not a review round.
      review(title, { routing: { taskClass: "code" } }),
      review(title, { routing: undefined }),
    ];
    expect(priorReviewRoundsByTitle(tasks, title)).toBe(3);
    expect(priorReviewRoundsByTitle(tasks, undefined)).toBe(0);
  });

  it("counts toward the ceiling the way recorded rounds do", () => {
    const rounds = effectiveReviewRounds(null, 3);
    expect(rounds).toEqual({ rounds: 3, latest: null });
    expect(reviewRoundRefusal({ rounds, unlocked: false, reviewsThisRun: 0 })).toBeNull();
    expect(
      reviewRoundRefusal({
        rounds: effectiveReviewRounds(null, 6),
        unlocked: false,
        reviewsThisRun: 0,
      }),
    ).toContain("already ran 6 rounds");
    // Recorded rounds still win when there are more of them.
    expect(effectiveReviewRounds(ROUNDS(5), 2).rounds).toBe(5);
    expect(effectiveReviewRounds(ROUNDS(1), 3)).toEqual({ ...ROUNDS(1), rounds: 3 });
  });
});
