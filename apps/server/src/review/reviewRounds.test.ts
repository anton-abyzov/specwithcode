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
  const agent = { startedByPerson: false, reviewsThisRun: 0 };
  const SHIPPED = (rounds: number): IncrementReviewRounds => ({
    rounds,
    latest: { ...ROUNDS(rounds).latest!, verdict: "ship" },
  });

  it("gives a standard change two rounds, and a third only for a critical or high finding", () => {
    expect(reviewRoundRefusal({ rounds: ROUNDS(0), ...agent })).toBeNull();
    expect(reviewRoundRefusal({ rounds: ROUNDS(1), ...agent, reviewsThisRun: 2 })).toBeNull();
    const refusal = reviewRoundRefusal({ rounds: ROUNDS(2), ...agent });
    expect(refusal).toContain("already ran 2 rounds on a standard change");
    expect(refusal).toContain("round 3 runs only when the last report has a critical or high");
    expect(refusal).toContain("Fix what that report found and ship");
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(2), latestHasHighFinding: true, ...agent }),
    ).toBeNull();
    // A shipped round needs no third one, whatever its report holds.
    expect(
      reviewRoundRefusal({ rounds: SHIPPED(2), latestHasHighFinding: true, ...agent }),
    ).not.toBeNull();
  });

  it("sends round 4 of a standard change to the owner unless a person started this run", () => {
    const refusal = reviewRoundRefusal({
      rounds: ROUNDS(3),
      latestHasHighFinding: true,
      ...agent,
    });
    expect(refusal).toContain("round 4 is the owner's call");
    expect(refusal).toContain("ask_user");
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(3), startedByPerson: true, reviewsThisRun: 0 }),
    ).toBeNull();
  });

  it("gives documentation one round, a second only after fix first, never a third", () => {
    const docs = { tier: "docs" as const, ...agent };
    expect(reviewRoundRefusal({ rounds: ROUNDS(0), ...docs })).toBeNull();
    expect(reviewRoundRefusal({ rounds: ROUNDS(1), ...docs })).toBeNull();
    const shipped = reviewRoundRefusal({ rounds: SHIPPED(1), ...docs });
    expect(shipped).toContain("documentation and copy");
    expect(shipped).toContain(`a second round runs only after a "fix first" verdict`);
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(2), latestHasHighFinding: true, ...docs }),
    ).toContain("round 3 is the owner's call");
  });

  it("gives high-risk work four rounds with no condition", () => {
    const high = { tier: "high" as const, ...agent };
    for (let rounds = 0; rounds < 4; rounds += 1)
      expect(reviewRoundRefusal({ rounds: ROUNDS(rounds), ...high })).toBeNull();
    expect(reviewRoundRefusal({ rounds: ROUNDS(4), ...high })).toContain(
      "round 5 is the owner's call",
    );
  });

  it("does not review a commit twice", () => {
    const headReviewed = {
      head: HEAD(1),
      repo: "repositories/app",
      verdict: "fix first" as const,
      reportPath: "/reports/reviews/review-1.md",
    };
    const refusal = reviewRoundRefusal({ rounds: ROUNDS(1), headReviewed, ...agent });
    expect(refusal).toContain(`Commit \`${HEAD(1)}\` was already reviewed (verdict "fix first")`);
    expect(refusal).toContain("/reports/reviews/review-1.md");
    expect(refusal).toContain("Nothing was started");
    // The owner may still ask for it.
    expect(
      reviewRoundRefusal({
        rounds: ROUNDS(1),
        headReviewed,
        startedByPerson: true,
        reviewsThisRun: 0,
      }),
    ).toBeNull();
  });

  it("lets a person's go-ahead cover one round, not a loop", () => {
    expect(
      reviewRoundRefusal({ rounds: ROUNDS(4), startedByPerson: true, reviewsThisRun: 1 }),
    ).toContain("round 5");
  });

  it("lets a round with no record of the last one run up to the hard cap", () => {
    expect(reviewRoundRefusal({ rounds: { rounds: 2, latest: null }, ...agent })).toBeNull();
    expect(reviewRoundRefusal({ rounds: { rounds: 3, latest: null }, ...agent })).toContain(
      "round 4 is the owner's call",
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
