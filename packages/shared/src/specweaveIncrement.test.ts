import { describe, expect, it } from "vite-plus/test";

import {
  boardWorkKind,
  classifyBoardCardKind,
  classifyBoardWaitState,
  compareIncrementFolders,
  compareIncrementFoldersNewestFirst,
  incrementNumber,
  incrementShelf,
  isFixFirstPause,
  isIncrementExecutionAuthorized,
  isIncrementReadyToPost,
  specHasPlaceholders,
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

  it("shelves backlog, paused, and future-scheduled planned increments, never ready planned or running ones", () => {
    const nowMs = Date.parse("2026-12-18T12:00:00Z");
    expect(incrementShelf("backlog")).toBe("parked");
    expect(incrementShelf(" Paused ", { pausedReason: "Long-horizon" })).toBe("parked");
    expect(incrementShelf("paused", { pausedReason: "Fix first: highs" })).toBe("needsFix");
    expect(incrementShelf("paused", { pauseKind: "fix-first" })).toBe("needsFix");
    expect(incrementShelf("planned", { pausedReason: "Fix first: stale" })).toBeNull();
    expect(incrementShelf("planned", { scheduledFor: "2026-12-19T09:00:00Z", nowMs })).toBe(
      "scheduled",
    );
    expect(incrementShelf("planned", { scheduledFor: "2026-12-18T10:00:00Z", nowMs })).toBeNull();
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

  it("detects unfilled SpecWeave scaffold placeholders without false positives on markdown links", () => {
    expect(specHasPlaceholders("## Problem\n[What is wrong today, for whom]")).toBe(true);
    expect(specHasPlaceholders("### T-01 [First task]\n- AC: AC-01 | Files: [src/file.ts]")).toBe(
      true,
    );
    expect(
      specHasPlaceholders(
        "## Problem\nUsers see broken [Board](https://example.com) scroll.\n- [ ] AC-01: Independent scroll.\n### T-01 Fix scroll\n",
      ),
    ).toBe(false);
  });

  it("requires explicit authorization for automatic start", () => {
    expect(isIncrementExecutionAuthorized({})).toBe(false);
    expect(isIncrementExecutionAuthorized({ authorized: true })).toBe(true);
    expect(isIncrementExecutionAuthorized({ origin: "user-request" })).toBe(true);
    expect(isIncrementExecutionAuthorized({ executionMode: "auto" })).toBe(true);
    expect(isIncrementExecutionAuthorized({ authorized: false, origin: "user-request" })).toBe(
      false,
    );
    expect(isIncrementExecutionAuthorized({ origin: "proposal" })).toBe(false);
  });

  it("classifies every explicit wait state in strict safety priority order", () => {
    const nowMs = Date.parse("2026-12-18T12:00:00Z");
    const base = {
      status: "planned",
      hasSpec: true,
      tasksTotal: 3,
      hasPlaceholders: false,
      nowMs,
    };

    // Stop beats everything, even authorized ready work.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true, stopped: true, stopReason: "User clicked Stop" },
      }),
    ).toEqual({ state: "stopped", reason: "User clicked Stop" });

    // Plan-only beats authorized ready work.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true, planOnly: true },
      }).state,
    ).toBe("plan-only");

    // Proposal awaits owner confirmation.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { origin: "agent-proposal", proposalReason: "Suggested follow-up refactor" },
      }),
    ).toEqual({ state: "proposal", reason: "Suggested follow-up refactor" });

    // Future schedule stays scheduled until due.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true, scheduledFor: "2026-12-20T09:00:00Z" },
      }).state,
    ).toBe("scheduled");

    // Past schedule falls through to ready when authorized.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true, scheduledFor: "2026-12-18T09:00:00Z" },
      }).state,
    ).toBe("ready");

    // Genuine approval gate.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: {
          authorized: true,
          approvalRequired: true,
          approvalReason: "Approve payment copy",
        },
      }),
    ).toEqual({ state: "approval", reason: "Approve payment copy" });

    // Blocked by ledger or metadata.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true, blockedBy: ["1900-auth-fix"] },
      }),
    ).toEqual({ state: "blocked", reason: "Blocked by 1900-auth-fix" });

    // Incomplete spec (missing, zero tasks, or placeholders).
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true },
        hasPlaceholders: true,
      }).state,
    ).toBe("incomplete-spec");
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true },
        tasksTotal: 0,
      }).state,
    ).toBe("incomplete-spec");

    // Legacy planned card without authorization stays unconfirmed.
    expect(classifyBoardWaitState({ ...base, metadata: {} }).state).toBe("unconfirmed");

    // Authorized card waiting on capacity becomes queued.
    expect(
      classifyBoardWaitState({
        ...base,
        metadata: { authorized: true },
        queuedForCapacity: true,
        capacityReason: "Project worker cap (2/2)",
      }),
    ).toEqual({ state: "queued", reason: "Project worker cap (2/2)" });

    // Authorized, complete, unblocked card is ready.
    expect(classifyBoardWaitState({ ...base, metadata: { origin: "user" } }).state).toBe("ready");
  });

  it("identifies completed social/marketing drafts awaiting owner publish approval", () => {
    expect(
      isIncrementReadyToPost({
        status: "active",
        workKind: "social-post",
        allTasksDone: true,
      }),
    ).toBe(true);
    expect(
      isIncrementReadyToPost({
        status: "active",
        workKind: "marketing",
        publishState: "ready-to-post",
      }),
    ).toBe(true);
    expect(
      isIncrementReadyToPost({
        status: "active",
        workKind: "social-post",
        publishState: "published",
        allTasksDone: true,
      }),
    ).toBe(false);
    expect(
      isIncrementReadyToPost({
        status: "completed",
        workKind: "social-post",
        publishState: "ready-to-post",
        allTasksDone: true,
      }),
    ).toBe(false);
    expect(
      isIncrementReadyToPost({
        status: "active",
        workKind: "feature",
        allTasksDone: true,
      }),
    ).toBe(false);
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
