import type { ThreadIncrementProgress, ThreadPullRequestLink } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { incrementReadyForClosurePass, mergedWatchDisposition } from "./pullRequestClosure.ts";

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

describe("increment closure wake", () => {
  it("selects only the last merged PR, even when all watches see the merge together", () => {
    const first = pr(1, "merged");
    const last = pr(2, "merged");
    expect(mergedWatchDisposition(first, [first, last])).toBe("finish");
    expect(mergedWatchDisposition(last, [first, last])).toBe("close-increment");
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
    expect(mergedWatchDisposition(stacked, [pr(1, "merged"), stacked])).toBe("close-increment");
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
});
