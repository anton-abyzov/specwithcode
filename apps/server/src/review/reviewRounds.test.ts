// @effect-diagnostics nodeBuiltinImport:off - A test that writes an increment folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ThreadId } from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { adversarialReviewPrompt } from "./adversarialReviewPrompt.ts";
import { type IncrementReviewRounds, readIncrementReviewRounds } from "./incrementReview.ts";
import {
  MAX_AUTOMATIC_REVIEW_ROUNDS,
  effectiveReviewRounds,
  isReviewDelegation,
  messageFromPerson,
  priorReviewRoundsByTitle,
  reviewDeltaLines,
  reviewRoundRefusal,
} from "./reviewRounds.ts";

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
  it("lets an agent run the first rounds on its own", () => {
    for (let rounds = 0; rounds < MAX_AUTOMATIC_REVIEW_ROUNDS; rounds += 1)
      expect(
        reviewRoundRefusal({ rounds: ROUNDS(rounds), startedByPerson: false, reviewsThisRun: 2 }),
      ).toBeNull();
  });

  it("sends round 4 to the owner unless a person started this run", () => {
    const refusal = reviewRoundRefusal({
      rounds: ROUNDS(3),
      startedByPerson: false,
      reviewsThisRun: 0,
    });
    expect(refusal).toContain("round 4 is the owner's call");
    expect(refusal).toContain("ask_user");
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(3), startedByPerson: true, reviewsThisRun: 0 }),
    ).toBeNull();
  });

  it("lets a person's go-ahead cover one round, not a loop", () => {
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(4), startedByPerson: true, reviewsThisRun: 1 }),
    ).toContain("round 5");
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
      // Implementation work under the same title is not a review round.
      review(title, { routing: { taskClass: "code" } }),
      review(title, { routing: undefined }),
    ];
    expect(priorReviewRoundsByTitle(tasks, title)).toBe(3);
    expect(priorReviewRoundsByTitle(tasks, undefined)).toBe(0);
  });

  it("refuses the fourth round of #1099 the way the recorded cap does", () => {
    const rounds = effectiveReviewRounds(null, 3);
    expect(rounds).toEqual({ rounds: 3, latest: null });
    expect(reviewRoundRefusal({ rounds, startedByPerson: false, reviewsThisRun: 0 })).toContain(
      "round 4 is the owner's call",
    );
    // Recorded rounds still win when there are more of them.
    expect(effectiveReviewRounds(ROUNDS(5), 2).rounds).toBe(5);
    expect(effectiveReviewRounds(ROUNDS(1), 3)).toEqual({ ...ROUNDS(1), rounds: 3 });
  });
});
