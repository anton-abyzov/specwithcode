import { describe, expect, it } from "vite-plus/test";

import {
  boardWorkKind,
  classifyBoardCardKind,
  compareIncrementFolders,
  compareIncrementFoldersNewestFirst,
  fixFirstReasonText,
  incrementNumber,
  incrementShelf,
  isFixFirstPause,
} from "./specweaveIncrement.ts";

describe("specweaveIncrement", () => {
  it("reads the leading number of a folder", () => {
    expect(incrementNumber("0973-budget")).toBe(973);
    expect(incrementNumber("10001-export")).toBe(10001);
    expect(incrementNumber("0123A-hotfix")).toBe(123);
    expect(incrementNumber("_archive")).toBeNull();
  });

  it("sorts by number past 9999, then by name", () => {
    const folders = ["10000-ten-thousand", "9999-last-four", "0001-first", "0973-b", "0973-a"];
    expect(folders.toSorted(compareIncrementFolders)).toEqual([
      "0001-first",
      "0973-a",
      "0973-b",
      "9999-last-four",
      "10000-ten-thousand",
    ]);
    expect(folders.toSorted(compareIncrementFoldersNewestFirst)).toEqual([
      "10000-ten-thousand",
      "9999-last-four",
      "0973-b",
      "0973-a",
      "0001-first",
    ]);
  });

  it("tells a fix-first pause from a deferral", () => {
    expect(isFixFirstPause({ pausedReason: "Fix first: review high at a.ts:12" })).toBe(true);
    expect(isFixFirstPause({ pausedReason: "  fix first, auth: a crafted return" })).toBe(true);
    expect(isFixFirstPause({ pausedReason: "Long-horizon: idle since November" })).toBe(false);
    expect(isFixFirstPause({ pausedReason: "Fix firstly the docs" })).toBe(false);
    expect(isFixFirstPause({ pausedReason: null })).toBe(false);
    expect(isFixFirstPause({ pauseKind: "fix-first", pausedReason: "see review" })).toBe(true);
    expect(isFixFirstPause({ pauseKind: "Fix_First" })).toBe(true);
    // A structured kind is the author's word: it beats the reason's wording.
    expect(isFixFirstPause({ pauseKind: "deferred", pausedReason: "Fix first: old" })).toBe(false);
  });

  it("drops the leading label from a fix-first reason", () => {
    expect(fixFirstReasonText("Fix first: review high at a.ts:12")).toBe("review high at a.ts:12");
    expect(fixFirstReasonText("Fix first, auth: crafted visit")).toBe("auth: crafted visit");
    expect(fixFirstReasonText("Waiting on the owner")).toBe("Waiting on the owner");
  });

  it("shelves backlog and paused increments, never planned or running ones", () => {
    expect(incrementShelf("backlog")).toBe("parked");
    expect(incrementShelf(" Paused ", { pausedReason: "Long-horizon" })).toBe("parked");
    expect(incrementShelf("paused", { pausedReason: "Fix first: highs" })).toBe("needsFix");
    expect(incrementShelf("paused", { pauseKind: "fix-first" })).toBe("needsFix");
    expect(incrementShelf("planned", { pausedReason: "Fix first: stale" })).toBeNull();
    expect(incrementShelf("active")).toBeNull();
    expect(incrementShelf("completed")).toBeNull();
  });

  it("classifies marketing work conservatively and lets explicit metadata win", () => {
    expect(classifyBoardCardKind({ kind: "marketing", title: "Worker pool" })).toBe("marketing");
    expect(classifyBoardCardKind({ category: "growth", title: "Worker pool" })).toBe("marketing");
    expect(classifyBoardCardKind({ kind: "engineering", title: "LinkedIn newsletter" })).toBe(
      "engineering",
    );
    expect(classifyBoardCardKind({ tags: ["outreach"], title: "0900-notes" })).toBe("marketing");
    expect(
      classifyBoardCardKind({ incrementId: "1600-linkedin-campaign", title: "LinkedIn campaign" }),
    ).toBe("marketing");
    // Ambiguous engineering words like "launch" and "post" stay engineering.
    expect(
      classifyBoardCardKind({
        incrementId: "1601-thread-launch-post-hook",
        title: "Thread launch and HTTP POST hook",
      }),
    ).toBe("engineering");
  });
});

it("respects the chosen work kind and never infers personal ownership from a title", () => {
  expect(boardWorkKind({ kind: "owner-task", title: "Instagram draft" })).toBe("owner-task");
  expect(boardWorkKind({ kind: "release", title: "Marketing rollout" })).toBe("release");
  expect(boardWorkKind({ title: "Ask the owner" })).toBe("feature");
  expect(boardWorkKind({ title: "Weekly LinkedIn post" })).toBe("social-post");
  expect(boardWorkKind({ type: "hotfix" })).toBe("fix");
});

it("uses legacy engineering types regardless of capitalization", () => {
  expect(boardWorkKind({ kind: "engineering", type: "HOTFIX", title: "Instagram login" })).toBe(
    "fix",
  );
  expect(boardWorkKind({ kind: "engineering", type: "Release" })).toBe("release");
});
