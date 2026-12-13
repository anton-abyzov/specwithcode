import type { ThreadIncrementProgress, ThreadPullRequestLink } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  incrementReadyForClosurePass,
  mergedWatchDisposition,
  nonPrClosureMessagePrefixFor,
  nonPrClosureThreadEligible,
  nonPrClosureWakeAlreadySent,
  nonPrClosureWakePrompt,
} from "./pullRequestClosure.ts";

const pr = (number: number, state: "open" | "closed" | "merged" | null): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "owner/repository",
  number,
  url: `https://github.com/owner/repository/pull/${number}`,
  source: "manual",
  linkedAt: "2026-11-30T00:00:00Z",
  snapshot:
    state === null
      ? null
      : {
          state,
          title: "Change",
          headBranch: "feature",
          baseBranch: "main",
          isDraft: false,
          updatedAt: "2026-12-01T00:00:00Z",
          syncedAt: "2026-12-01T00:00:00Z",
          mergedAt: state === "merged" ? `2026-12-01T00:00:0${number}Z` : null,
        },
  stack: null,
});

const watching = (link: ThreadPullRequestLink): ThreadPullRequestLink => ({
  ...link,
  watch: {
    startedAt: "2026-11-30T00:00:00Z",
    headSha: null,
    failedChecks: [],
    passed: false,
    passedChecks: [],
    remarksThrough: "2026-11-30T00:00:00Z",
    remarkIds: [],
    conflicting: false,
    wakes: 0,
  },
});

describe("increment closure wake", () => {
  it("elects one delivery watch and keeps the others until the elected watch clears them", () => {
    const first = watching(pr(1, "merged"));
    const last = watching(pr(2, "merged"));
    expect(mergedWatchDisposition(first, [first, last])).toBe("close-increment");
    expect(mergedWatchDisposition(last, [first, last])).toBe("wait");
  });

  it("wakes the delivery owner even if the PR that merges last was never watched", () => {
    const first = watching(pr(1, "merged"));
    expect(mergedWatchDisposition(first, [first, pr(2, "open")])).toBe("wait");
    expect(mergedWatchDisposition(first, [first, pr(2, "merged")])).toBe("close-increment");
  });

  it("waits for open and unknown siblings, and declines unmerged closed siblings", () => {
    const merged = pr(2, "merged");
    expect(mergedWatchDisposition(merged, [pr(1, "open"), merged])).toBe("wait");
    expect(mergedWatchDisposition(merged, [pr(1, null), merged])).toBe("wait");
    expect(mergedWatchDisposition(merged, [pr(1, "closed"), merged])).toBe("finish");
  });

  it("requires merge evidence for the entire stack", () => {
    const stacked: ThreadPullRequestLink = {
      ...pr(2, "merged"),
      stack: {
        kind: "native",
        id: "stack",
        number: 2,
        url: "https://github.com/owner/repository/pull/2",
        base: "main",
        layers: [{ number: 1, headBranch: "parent", state: "open" }],
      },
    };
    expect(mergedWatchDisposition(stacked, [stacked])).toBe("finish");
    expect(
      mergedWatchDisposition(stacked, [
        { ...pr(1, "merged"), host: "GitHub.com", repository: "OWNER/Repository" },
        stacked,
      ]),
    ).toBe("close-increment");
  });

  it("matches stack links through a Forgejo authority with a nondefault port", () => {
    const hosted = (number: number): ThreadPullRequestLink => ({
      ...pr(number, "merged"),
      host: "forgejo.local",
      url: `http://forgejo.local:3000/owner/repository/pulls/${number}`,
    });
    const current: ThreadPullRequestLink = {
      ...hosted(2),
      stack: {
        kind: "native",
        id: "forgejo-stack",
        number: 2,
        url: hosted(2).url,
        base: "main",
        layers: [{ number: 1, headBranch: "parent", state: "open" }],
      },
    };
    expect(mergedWatchDisposition(current, [hosted(1), current])).toBe("close-increment");
  });

  it("checks the bound increment and task state before waking the owner", () => {
    const ready = {
      incrementId: "1599-automatic-board-completion",
      binding: "manual",
      status: "active",
      readable: true,
      criteria: [{ id: "AC-01" }],
      tasks: [{ status: "done" }, { status: "skipped" }],
    } as unknown as ThreadIncrementProgress;
    expect(incrementReadyForClosurePass(ready)).toBe(true);
    for (const status of ["planned", "backlog", "paused", "completed"]) {
      expect(incrementReadyForClosurePass({ ...ready, status })).toBe(false);
    }
    expect(incrementReadyForClosurePass({ ...ready, binding: "name" })).toBe(false);
    expect(
      incrementReadyForClosurePass({
        ...ready,
        tasks: ready.tasks.map((task) => ({ ...task, status: "blocked" })),
      }),
    ).toBe(false);
  });

  it("checks non-PR closure wake eligibility, deduplication, and prompt", () => {
    const baseThread = {
      id: "thread-1",
      archivedAt: null,
      settledAt: null,
      settledOverride: null,
      interactionMode: "default",
      pullRequests: [] as ThreadPullRequestLink[],
    };
    const doneRuns = [{ status: "completed", userMessageId: "message:user-1" }];
    expect(nonPrClosureThreadEligible(baseThread, doneRuns, false, "coord-1")).toBe(true);
    expect(nonPrClosureThreadEligible(baseThread, doneRuns, true, "coord-1")).toBe(false);
    expect(
      nonPrClosureThreadEligible({ ...baseThread, id: "coord-1" }, doneRuns, false, "coord-1"),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible({ ...baseThread, id: "project-coordinator:abc" }, doneRuns, false),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible({ ...baseThread, interactionMode: "plan" }, doneRuns, false),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible(
        { ...baseThread, settledAt: "2026-12-01T00:00:00Z" },
        doneRuns,
        false,
      ),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible(
        { ...baseThread, settledAt: "2026-12-01T00:00:00Z", settledOverride: "active" },
        doneRuns,
        false,
      ),
    ).toBe(true);
    expect(nonPrClosureThreadEligible(baseThread, [{ status: "queued" }], false)).toBe(false);
    expect(
      nonPrClosureThreadEligible(baseThread, [{ status: "completed", queueHeld: true }], false),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible(baseThread, doneRuns, false, "coord-1", { projectPaused: true }),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible(baseThread, doneRuns, false, "coord-1", { projectArchived: true }),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible(baseThread, doneRuns, false, "coord-1", {
        hasHeldQueuedRuns: true,
      }),
    ).toBe(false);
    expect(
      nonPrClosureThreadEligible(
        { ...baseThread, pullRequests: [pr(42, "open")] },
        doneRuns,
        false,
      ),
    ).toBe(false);

    const id = "1610-simpler-board";
    expect(nonPrClosureWakeAlreadySent(doneRuns, id)).toBe(false);
    expect(
      nonPrClosureWakeAlreadySent(
        [{ userMessageId: `${nonPrClosureMessagePrefixFor(id)}run-1` }],
        id,
      ),
    ).toBe(true);
    expect(nonPrClosureWakePrompt(id)).toContain(`specweave verify ${id}`);
    expect(nonPrClosureWakePrompt(id)).toContain(`specweave complete ${id}`);
    expect(nonPrClosureWakePrompt(id)).toContain("pull request");
  });
});
