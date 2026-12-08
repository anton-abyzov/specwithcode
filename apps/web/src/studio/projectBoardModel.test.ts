import { describe, expect, it } from "vite-plus/test";

import type { ProjectBoardCard } from "@specweave-studio/contracts";

import {
  boardBehindLine,
  boardNotDone,
  boardSourceLine,
  BOARD_CARD_REASONS,
  BOARD_GROUPS,
  BOARD_GROUPS_WIDE,
  BOARD_SHELVES,
  BOARD_HEALTH_FILTERS,
  BOARD_NO_THREAD,
  BOARD_STALLED_DAYS,
  NO_BOARD_PROMOTIONS,
  boardAsk,
  boardCardBlocked,
  boardCardCanDemoteToPlanned,
  boardCardGroup,
  boardCardKind,
  boardCardShelf,
  boardCardMachines,
  boardCardMatchesHealth,
  boardCardMatchesKind,
  boardCardMoveOptions,
  boardCardOnMachine,
  boardCardPaused,
  boardCardReadyToClose,
  boardCardTitle,
  boardColumnMore,
  boardDropRefusalReason,
  boardDropTargetAllowed,
  boardEdgeLabel,
  boardExceptionRoutines,
  boardGroupCounts,
  boardGroups,
  boardHealthOptions,
  boardIsEmpty,
  boardMachineOptions,
  boardNoteText,
  boardOutOfReachNote,
  boardProgress,
  boardPullRequestChip,
  boardPullRequestStates,
  boardReasons,
  boardRoutineMatchesKind,
  boardStuckChip,
  boardRestCanContinue,
  boardThreadEvidence,
  boardWaitingEvidence,
  boardThreadOrder,
  boardWithPromotions,
  incrementNumber,
  nextBoardPromotions,
  pullRequestLabel,
  threadIsLive,
  threadShowsWork,
} from "./projectBoardModel";

const card = (incrementId: string, column: ProjectBoardCard["column"]): ProjectBoardCard => ({
  incrementId,
  title: null,
  status: "active",
  column,
  tasks: { total: 0, done: 0 },
  blocked: false,
  updatedAt: null,
  pullRequests: [],
  specPath: null,
});

describe("projectBoardModel", () => {
  it("groups cards by column and keeps the server's order", () => {
    const groups = boardGroups([
      card("0003-c", "active"),
      card("0002-b", "done"),
      card("0001-a", "active"),
    ]);
    expect(groups.active.map((entry) => entry.incrementId)).toEqual(["0003-c", "0001-a"]);
    expect(groups.done).toHaveLength(1);
    expect(groups.planned).toEqual([]);
    expect(groups.review).toEqual([]);
  });

  it("names a card by number and title", () => {
    expect(incrementNumber("1334-direct-lan-path")).toBe("1334");
    expect(incrementNumber("0412B-follow-up")).toBe("0412B");
    expect(incrementNumber("notes")).toBe("notes");
    expect(boardCardTitle({ incrementId: "1334-direct-lan-path", title: "Direct LAN path" })).toBe(
      "Direct LAN path",
    );
    expect(boardCardTitle({ incrementId: "1334-direct-lan-path", title: null })).toBe(
      "direct lan path",
    );
  });

  it("labels pull requests and progress", () => {
    expect(pullRequestLabel("https://github.com/acme/app/pull/371")).toBe("#371");
    expect(pullRequestLabel("https://example.com/x")).toBe("PR");
    expect(boardProgress({ total: 0, done: 0 })).toBeNull();
    expect(boardProgress({ total: 1, done: 1 })).toEqual({ label: "1/1 task", percent: 100 });
    expect(boardProgress({ total: 3, done: 2 })).toEqual({ label: "2/3 tasks", percent: 67 });
  });

  it("offers more held cards first, then older Done cards from the server", () => {
    expect(boardColumnMore({ column: "active", held: 71, shown: 40, total: 71 })).toEqual({
      kind: "more",
      label: "Show 31 more",
    });
    expect(boardColumnMore({ column: "active", held: 120, shown: 40, total: 120 })).toEqual({
      kind: "more",
      label: "Show 40 more",
    });
    expect(boardColumnMore({ column: "active", held: 12, shown: 40, total: 12 })).toBeNull();
    expect(boardColumnMore({ column: "done", held: 30, shown: 40, total: 558 })).toEqual({
      kind: "older",
      label: "Show older",
    });
    expect(boardColumnMore({ column: "done", held: 300, shown: 300, total: 558 })).toBeNull();
    expect(boardColumnMore({ column: "done", held: 30, shown: 40, total: 30 })).toBeNull();
  });

  it("knows an empty board", () => {
    expect(boardIsEmpty({ counts: { planned: 0, active: 0, review: 0, done: 0 } })).toBe(true);
    expect(boardIsEmpty({ counts: { planned: 0, active: 0, review: 0, done: 2 } })).toBe(false);
  });

  it("orders a card's threads by who needs the person, then the newest", () => {
    const thread = (id: string, tone: string, updatedAt: string) => ({ id, tone, updatedAt });
    expect(
      boardThreadOrder([
        thread("done", "resolved", "2026-11-14T10:00:00Z"),
        thread("old", "working", "2026-11-14T08:00:00Z"),
        thread("ask", "waiting", "2026-11-13T08:00:00Z"),
        thread("new", "working", "2026-11-14T09:00:00Z"),
      ]).map((entry) => entry.id),
    ).toEqual(["ask", "new", "old", "done"]);
  });

  it("words the request for an open card by how far it is", () => {
    const at = (column: ProjectBoardCard["column"], done: number) =>
      boardAsk({ incrementId: "0007-login", column, tasks: { total: 4, done } });
    expect(at("planned", 0)?.label).toBe("Start");
    expect(at("active", 0)?.label).toBe("Start");
    expect(at("active", 2)).toEqual({
      label: "Continue",
      prompt: "Continue increment 0007-login: pick up its next open task.",
    });
    expect(at("review", 4)?.label).toBe("Review and close");
    expect(at("done", 4)).toBeNull();
  });

  it("still asks to Start a card that names no task", () => {
    expect(
      boardAsk({ incrementId: "0007-login", column: "planned", tasks: { total: 0, done: 0 } }),
    ).toEqual({
      label: "Start",
      prompt: "Start work on increment 0007-login: read its spec and begin with the first task.",
    });
  });
});

const blockedCard = (overrides: Partial<ProjectBoardCard> = {}): ProjectBoardCard => ({
  ...card("0040-search", "active"),
  tasks: { total: 6, done: 2 },
  ...overrides,
});

it.each(["planned", "backlog"])("keeps %s cards parked despite historical blockers", (status) => {
  const parked = blockedCard({
    status,
    column: "planned",
    blocked: true,
    blockedTasks: 1,
    blockers: [
      { taskId: "T-01", title: "Work", note: "Waiting", by: null, at: null, leased: false },
    ],
  });
  expect(boardRestCanContinue(parked)).toBe(false);
  expect(boardReasons(parked)).toEqual([]);
  expect(boardAsk(parked)?.label).toBe("Start");
});

describe("threads that show work", () => {
  it("counts working, background, waiting and failed threads as work", () => {
    for (const tone of ["working", "background", "waiting", "failed"])
      expect(threadShowsWork(tone)).toBe(true);
  });

  it("never counts idle, resolved, unknown or anything else as work", () => {
    for (const tone of ["idle", "resolved", "unknown", "offline", "", "Working"])
      expect(threadShowsWork(tone)).toBe(false);
  });

  it("treats resolved and unknown threads as gone and the rest as live", () => {
    expect(threadIsLive("resolved")).toBe(false);
    expect(threadIsLive("unknown")).toBe(false);
    for (const tone of ["working", "background", "waiting", "failed", "idle"])
      expect(threadIsLive(tone)).toBe(true);
  });
});

describe("the blocked state of a card", () => {
  it("reads a pause from the field, else from an older server's status", () => {
    expect(boardCardPaused({ paused: true, status: "active" })).toBe(true);
    expect(boardCardPaused({ paused: false, status: "paused" })).toBe(false);
    expect(boardCardPaused({ status: "paused" })).toBe(true);
    expect(boardCardPaused({ status: "active" })).toBe(false);
    expect(boardCardPaused({})).toBe(false);
  });

  it("keeps cards with blocked tasks, never a paused or a finished one", () => {
    expect(boardCardBlocked(blockedCard())).toBe(false);
    expect(boardCardBlocked(blockedCard({ blockedTasks: 1 }))).toBe(true);
    expect(boardCardBlocked(blockedCard({ blocked: true }))).toBe(true);
    // A pause is not a block, also from an older server that still says `blocked`.
    expect(boardCardBlocked(blockedCard({ status: "paused", paused: true }))).toBe(false);
    expect(
      boardCardBlocked(
        blockedCard({ status: "paused", paused: true, blocked: true, blockedTasks: 2 }),
      ),
    ).toBe(false);
    expect(boardCardBlocked(blockedCard({ status: "paused" }))).toBe(false);
    expect(boardCardBlocked(blockedCard({ status: "backlog", blocked: true }))).toBe(false);
    expect(
      boardCardBlocked(
        blockedCard({ column: "done", paused: true, blocked: true, blockedTasks: 2 }),
      ),
    ).toBe(false);
  });

  it("words the chip by what holds the card: blocked tasks, a fix, or a pause", () => {
    const paused = (overrides: Partial<ProjectBoardCard> = {}) =>
      blockedCard({ column: "planned", status: "paused", paused: true, ...overrides });
    expect(boardStuckChip(paused({ blockedTasks: 2 }))).toEqual({
      kind: "paused",
      label: "Paused + 2 tasks blocked",
    });
    expect(boardStuckChip(paused())).toEqual({ kind: "paused", label: "Paused" });
    expect(boardStuckChip(paused({ pausedReason: "Fix first: review high" }))).toEqual({
      kind: "needsFix",
      label: "Needs fix",
    });
    expect(boardStuckChip(paused({ shelf: "needsFix", blockedTasks: 1 }))).toEqual({
      kind: "needsFix",
      label: "Needs fix + 1 task blocked",
    });
    // The server's word wins over the reason's wording.
    expect(
      boardStuckChip(paused({ shelf: "parked", pausedReason: "Fix first: settled since" })),
    ).toEqual({ kind: "paused", label: "Paused" });
    expect(boardStuckChip(blockedCard({ blocked: true, blockedTasks: 1 }))).toEqual({
      kind: "blocked",
      label: "1 task blocked",
    });
    expect(boardStuckChip(blockedCard({ blocked: true, blockedTasks: 3 }))?.label).toBe(
      "3 tasks blocked",
    );
    expect(boardStuckChip(blockedCard({ blocked: true }))?.label).toBe("Blocked");
    expect(boardStuckChip(blockedCard())).toBeNull();
    expect(boardStuckChip(blockedCard({ status: "backlog", column: "planned" }))).toBeNull();
    expect(boardStuckChip(blockedCard({ column: "done", blocked: true, blockedTasks: 1 }))).toBe(
      null,
    );
  });

  it("says the rest can continue only while open tasks outnumber the blocked ones", () => {
    expect(boardRestCanContinue(blockedCard({ blocked: true, blockedTasks: 1 }))).toBe(true);
    expect(
      boardRestCanContinue(
        blockedCard({ blocked: true, blockedTasks: 2, tasks: { total: 6, done: 4 } }),
      ),
    ).toBe(false);
    expect(boardRestCanContinue(blockedCard())).toBe(false);
    expect(
      boardRestCanContinue(blockedCard({ blocked: true, paused: true, blockedTasks: 1 })),
    ).toBe(false);
    expect(
      boardRestCanContinue(blockedCard({ column: "done", blocked: true, blockedTasks: 1 })),
    ).toBe(false);
  });

  it("lists the pause reason first, then every blocker, and leaves the cap to the card", () => {
    const blocker = (taskId: string, note: string | null) => ({
      taskId,
      title: `Task ${taskId}`,
      note,
      by: "agent@desk",
      at: "2026-11-15T10:00:00Z",
    });
    const reasons = boardReasons(
      blockedCard({
        paused: true,
        pausedReason: "  waiting for the design  ",
        blockers: [blocker("T-02", "needs a key"), blocker("T-04", " "), blocker("T-05", null)],
      }),
    );
    expect(reasons).toEqual([
      { taskId: null, label: "Paused:", text: "waiting for the design" },
      { taskId: "T-02", label: "T-02", text: "needs a key" },
      { taskId: "T-04", label: "T-04", text: "blocked, no reason given" },
      { taskId: "T-05", label: "T-05", text: "blocked, no reason given" },
    ]);
    // A fix-first pause keeps the review's words, said once.
    expect(
      boardReasons(
        blockedCard({
          column: "planned",
          status: "paused",
          paused: true,
          pausedReason: "Fix first: review high at a.ts:12",
        }),
      ),
    ).toEqual([{ taskId: null, label: "Fix first:", text: "review high at a.ts:12" }]);
    expect(reasons.length).toBeGreaterThan(BOARD_CARD_REASONS);
    expect(boardReasons(blockedCard({ paused: true, pausedReason: null }))).toEqual([
      { taskId: null, label: "Paused:", text: "no reason given" },
    ]);
    expect(boardReasons(blockedCard())).toEqual([]);
    expect(
      boardReasons(blockedCard({ column: "done", paused: true, blockers: [blocker("T-02", "x")] })),
    ).toEqual([]);
  });

  it("gives no pause line for an older server that sends only the status", () => {
    expect(boardReasons(blockedCard({ status: "paused" }))).toEqual([]);
  });

  it("cleans a squeezed reason before it is shown", () => {
    expect(
      boardReasons(
        blockedCard({
          paused: true,
          pausedReason: "  waiting,then   retry ",
          blockers: [{ taskId: "T-02", title: "", note: "copies kept;3lost", by: null, at: null }],
        }),
      ).map((reason) => reason.text),
    ).toEqual(["waiting, then retry", "copies kept; 3lost"]);
  });
});

describe("board groups", () => {
  const cards = [
    blockedCard({ incrementId: "0001-a", column: "planned", status: "planned" }),
    blockedCard({ incrementId: "0002-b", blocked: true, blockedTasks: 2 }),
    blockedCard({ incrementId: "0003-c", blocked: true, blockedTasks: 1 }),
    blockedCard({ incrementId: "0004-d" }),
    blockedCard({ incrementId: "0005-e", column: "review", blocked: true, blockedTasks: 1 }),
    blockedCard({ incrementId: "0006-f", column: "done", blocked: true, blockedTasks: 1 }),
    blockedCard({ incrementId: "0007-g", column: "planned", status: "backlog" }),
    blockedCard({
      incrementId: "0008-h",
      column: "planned",
      status: "paused",
      paused: true,
      pausedReason: "Long-horizon",
    }),
    blockedCard({
      incrementId: "0009-i",
      column: "planned",
      status: "paused",
      paused: true,
      pausedReason: "Fix first: review high",
    }),
    blockedCard({ incrementId: "0010-j", column: "planned", status: "paused", shelf: "needsFix" }),
  ];

  it("lists the columns with the two drawers beside Planned, and four columns side by side", () => {
    expect(BOARD_GROUPS).toEqual([
      "needsYou",
      "active",
      "review",
      "needsFix",
      "planned",
      "parked",
      "done",
    ]);
    expect(BOARD_GROUPS_WIDE).toEqual(["planned", "active", "review", "done"]);
    expect(BOARD_SHELVES).toEqual(["needsFix", "parked"]);
  });

  it("keeps Planned for what is next: backlog and paused cards go to their drawer", () => {
    const groups = boardGroups(cards);
    expect(groups.planned.map((entry) => entry.incrementId)).toEqual(["0001-a"]);
    expect(groups.parked.map((entry) => entry.incrementId)).toEqual(["0007-g", "0008-h"]);
    expect(groups.needsFix.map((entry) => entry.incrementId)).toEqual(["0009-i", "0010-j"]);
    expect(groups.active.map((entry) => entry.incrementId)).toEqual(["0002-b", "0003-c", "0004-d"]);
    expect(groups.review.map((entry) => entry.incrementId)).toEqual(["0005-e"]);
    expect(groups.done.map((entry) => entry.incrementId)).toEqual(["0006-f"]);
    expect(boardCardGroup(cards[0]!)).toBe("planned");
    expect(boardCardGroup(cards[1]!)).toBe("active");
    expect(boardCardGroup(cards[4]!)).toBe("review");
    expect(boardCardGroup(cards[5]!)).toBe("done");
  });

  it("reads the shelf from the server, else from the status and the pause reason", () => {
    const shelved = (overrides: Partial<ProjectBoardCard>) =>
      boardCardShelf(blockedCard({ column: "planned", ...overrides }));
    expect(shelved({ status: "planned" })).toBeNull();
    expect(shelved({ status: "backlog" })).toBe("parked");
    expect(shelved({ status: "paused" })).toBe("parked");
    expect(shelved({ status: "paused", pausedReason: "Fix first, auth: crafted" })).toBe(
      "needsFix",
    );
    // `pauseKind` is only known to the server: its word wins.
    expect(shelved({ status: "paused", shelf: "needsFix" })).toBe("needsFix");
    expect(shelved({ status: "paused", shelf: "parked", pausedReason: "Fix first: x" })).toBe(
      "parked",
    );
    // A shelf is beside Planned only: finished or running work has none.
    expect(boardCardShelf(blockedCard({ column: "done", status: "paused" }))).toBeNull();
    expect(boardCardShelf(blockedCard({ column: "active", status: "active" }))).toBeNull();
  });

  it("takes the shelved cards out of the Planned count, with or without the server's counts", () => {
    const columns = { planned: 5, active: 3, review: 1, done: 40 };
    expect(boardGroupCounts({ ...columns, parked: 2, needsFix: 2 })).toEqual({
      needsYou: 0,
      planned: 1,
      active: 3,
      review: 1,
      done: 40,
      parked: 2,
      needsFix: 2,
    });
    // An older server counts no shelves: the cards at hand do.
    const counts = boardGroupCounts(columns, cards);
    expect(counts).toEqual({
      needsYou: 0,
      planned: 1,
      active: 3,
      review: 1,
      done: 40,
      parked: 2,
      needsFix: 2,
    });
    expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(49);
    expect(boardGroupCounts({ planned: 0, active: 0, review: 0, done: 0 })).toEqual({
      needsYou: 0,
      planned: 0,
      active: 0,
      review: 0,
      done: 0,
      parked: 0,
      needsFix: 0,
    });
  });
});

describe("board health strip", () => {
  const now = Date.parse("2026-11-30T12:00:00.000Z");
  const recent = "2026-11-29T12:00:00.000Z";
  const old = new Date(now - (BOARD_STALLED_DAYS + 2) * 86_400_000).toISOString();

  it("classifies open cards into live, review, blocked, stalled, and not-started", () => {
    const liveCard = blockedCard({ incrementId: "0001-live", column: "active", updatedAt: old });
    const reviewCard = blockedCard({
      incrementId: "0002-review",
      column: "review",
      updatedAt: recent,
    });
    const blockedOnly = blockedCard({
      incrementId: "0003-blocked",
      column: "active",
      blocked: true,
      blockedTasks: 1,
      updatedAt: recent,
    });
    const stalledCard = blockedCard({
      incrementId: "0004-stalled",
      column: "active",
      updatedAt: old,
    });
    const notStartedCard = blockedCard({
      incrementId: "0005-planned",
      column: "planned",
      tasks: { total: 3, done: 0 },
      updatedAt: recent,
    });
    const doneCard = blockedCard({
      incrementId: "0006-done",
      column: "done",
      blocked: true,
      updatedAt: old,
    });
    const threads = new Map<string, ReadonlyArray<{ readonly tone: string }>>([
      ["0001-live", [{ tone: "working" }]],
    ]);
    const parkedCard = blockedCard({
      incrementId: "0007-parked",
      column: "planned",
      status: "backlog",
      updatedAt: old,
    });
    const deferredCard = blockedCard({
      incrementId: "0008-deferred",
      column: "planned",
      status: "paused",
      paused: true,
      // An older server still says a pause is a block.
      blocked: true,
      pausedReason: "Long-horizon",
      updatedAt: old,
    });
    const needsFixCard = blockedCard({
      incrementId: "0009-needs-fix",
      column: "planned",
      status: "paused",
      paused: true,
      blocked: true,
      pausedReason: "Fix first: review high",
      updatedAt: recent,
    });
    const all = [
      liveCard,
      reviewCard,
      blockedOnly,
      stalledCard,
      notStartedCard,
      doneCard,
      parkedCard,
      deferredCard,
      needsFixCard,
    ];

    expect(BOARD_HEALTH_FILTERS).toEqual([
      "live",
      "needsYou",
      "ready",
      "blocked",
      "needsFix",
      "stalled",
      "unstarted",
    ]);
    expect(boardCardMatchesHealth(needsFixCard, [], "needsFix", now)).toBe(true);
    expect(boardCardMatchesHealth(deferredCard, [], "needsFix", now)).toBe(false);
    // Shelved work is neither blocked nor waiting to be started.
    for (const shelved of [parkedCard, deferredCard, needsFixCard]) {
      expect(boardCardMatchesHealth(shelved, [], "blocked", now)).toBe(false);
      expect(boardCardMatchesHealth(shelved, [], "unstarted", now)).toBe(false);
      expect(boardCardMatchesHealth(shelved, [], "stalled", now)).toBe(false);
    }
    expect(boardCardMatchesHealth(liveCard, [{ tone: "working" }], "live", now)).toBe(true);
    // Live thread prevents a card with an old mtime from being marked stalled.
    expect(boardCardMatchesHealth(liveCard, [{ tone: "working" }], "stalled", now)).toBe(false);
    expect(boardCardMatchesHealth(stalledCard, [], "stalled", now)).toBe(true);
    expect(boardCardMatchesHealth(reviewCard, [], "ready", now)).toBe(true);
    // Ready to close is an agent's job; a waiting thread moves the card to Needs you instead.
    expect(boardCardMatchesHealth(reviewCard, [], "needsYou", now)).toBe(false);
    expect(boardCardMatchesHealth(reviewCard, [{ tone: "waiting" }], "needsYou", now)).toBe(true);
    expect(boardCardMatchesHealth(reviewCard, [{ tone: "waiting" }], "ready", now)).toBe(false);
    expect(boardCardMatchesHealth(parkedCard, [{ tone: "waiting" }], "needsYou", now)).toBe(false);
    expect(boardCardMatchesHealth(blockedOnly, [], "blocked", now)).toBe(true);
    expect(boardCardMatchesHealth(notStartedCard, [], "unstarted", now)).toBe(true);
    // Done cards never match open health filters.
    for (const filter of BOARD_HEALTH_FILTERS) {
      expect(boardCardMatchesHealth(doneCard, [], filter, now)).toBe(false);
    }

    expect(boardHealthOptions(all, threads, now)).toEqual([
      { id: "live", label: "Live", count: 1 },
      { id: "needsYou", label: "Needs you", count: 0 },
      { id: "ready", label: "Ready to close", count: 1 },
      { id: "blocked", label: "Blocked", count: 1 },
      { id: "needsFix", label: "Needs fix", count: 1 },
      { id: "stalled", label: "Stalled", count: 1 },
      { id: "unstarted", label: "Not started", count: 1 },
    ]);
  });
});

describe("board move and drag guards", () => {
  it("parks a running card dropped on Parked, and takes nothing on Needs fix", () => {
    const running = blockedCard({ column: "active", status: "active" });
    const next = blockedCard({ column: "planned", status: "planned" });
    const backlog = blockedCard({
      column: "planned",
      status: "backlog",
      tasks: { total: 2, done: 0 },
      hasTaskEvents: false,
    });
    const deferred = blockedCard({ column: "planned", status: "paused", paused: true });
    const needsFix = blockedCard({
      column: "planned",
      status: "paused",
      paused: true,
      pausedReason: "Fix first: review high",
    });
    expect(boardDropTargetAllowed(running, "parked")).toBe("paused");
    expect(boardDropTargetAllowed(next, "parked")).toBe("paused");
    expect(boardDropTargetAllowed(backlog, "parked")).toBeNull();
    expect(boardDropRefusalReason(backlog, "parked")).toBeNull();
    expect(boardDropTargetAllowed(needsFix, "parked")).toBeNull();
    expect(boardDropRefusalReason(needsFix, "parked")).toContain("already paused");
    expect(boardDropTargetAllowed(running, "needsFix")).toBeNull();
    expect(boardDropRefusalReason(running, "needsFix")).toContain("Fix first");
    // Out of a drawer: resumed or started in Active, and an untouched backlog card back to Planned.
    expect(boardDropTargetAllowed(deferred, "active")).toBe("active");
    expect(boardDropTargetAllowed(needsFix, "active")).toBe("active");
    expect(boardDropTargetAllowed(backlog, "active")).toBe("active");
    expect(boardDropTargetAllowed(backlog, "planned")).toBe("planned");
    expect(boardDropTargetAllowed(next, "planned")).toBeNull();
    expect(boardDropRefusalReason(next, "planned")).toBeNull();
    expect(
      boardDropTargetAllowed(blockedCard({ column: "done", status: "completed" }), "parked"),
    ).toBeNull();
  });

  it("asks for the fixes, not a plain resume, on a fix-first pause", () => {
    const ask = boardAsk(
      blockedCard({
        incrementId: "0040-search",
        column: "planned",
        status: "paused",
        paused: true,
        pausedReason: "Fix first: review high at a.ts:12",
      }),
    );
    expect(ask?.label).toBe("Fix it");
    expect(ask?.prompt).toContain("Fix first: review high at a.ts:12");
    expect(
      boardAsk(blockedCard({ column: "planned", status: "paused", paused: true }))?.label,
    ).toBe("Resume");
  });

  it("allows demoting zero-work active or paused cards to planned, and blocks started ones", () => {
    const zeroWork = blockedCard({
      column: "active",
      tasks: { total: 3, done: 0 },
      hasTaskEvents: false,
    });
    const startedByDone = blockedCard({
      column: "active",
      tasks: { total: 3, done: 1 },
      hasTaskEvents: false,
    });
    const startedByLedger = blockedCard({
      column: "active",
      tasks: { total: 3, done: 0 },
      hasTaskEvents: true,
    });

    expect(boardCardCanDemoteToPlanned(zeroWork)).toBe(true);
    expect(boardCardCanDemoteToPlanned(startedByDone)).toBe(false);
    expect(boardCardCanDemoteToPlanned(startedByLedger)).toBe(false);

    expect(boardDropTargetAllowed(zeroWork, "planned")).toBe("planned");
    expect(boardDropTargetAllowed(startedByLedger, "planned")).toBeNull();
    expect(boardDropRefusalReason(startedByLedger, "planned")).toContain(
      "after task work has started",
    );
  });

  it("exposes valid move options and explains refused drag targets", () => {
    const planned = blockedCard({
      column: "planned",
      status: "planned",
      tasks: { total: 2, done: 0 },
    });
    expect(boardCardMoveOptions(planned).map((o) => o.target)).toEqual(["active", "paused"]);
    expect(boardDropTargetAllowed(planned, "active")).toBe("active");
    expect(boardDropTargetAllowed(planned, "review")).toBeNull();
    expect(boardDropRefusalReason(planned, "review")).toContain("automatically");
    expect(boardDropTargetAllowed(planned, "done")).toBeNull();
    expect(boardDropRefusalReason(planned, "done")).toContain("specweave complete");

    const paused = blockedCard({
      column: "active",
      status: "paused",
      paused: true,
      tasks: { total: 2, done: 0 },
      hasTaskEvents: false,
    });
    expect(boardCardMoveOptions(paused).map((o) => o.target)).toEqual(["active", "planned"]);
    expect(boardDropTargetAllowed(paused, "active")).toBe("active");

    const ready = blockedCard({
      column: "review",
      status: "active",
      tasks: { total: 2, done: 2 },
      hasTaskEvents: true,
    });
    expect(boardCardMoveOptions(ready).map((o) => o.target)).toEqual(["done", "paused"]);
    expect(boardDropTargetAllowed(ready, "done")).toBe("done");
    expect(boardDropRefusalReason(ready, "done")).toBeNull();

    const done = blockedCard({ column: "done", status: "completed" });
    expect(boardCardMoveOptions(done)).toEqual([]);
    expect(boardDropTargetAllowed(done, "active")).toBeNull();
  });
});

describe("the machines of a card", () => {
  const on = (id: string, tone: string, label = id, moved = false) => ({
    tone,
    color: `color-${id}`,
    machine: { executionMachineId: id, label, moved },
  });

  it("names each machine once, in thread order, and skips resolved threads", () => {
    expect(
      boardCardMachines([
        on("desk", "working"),
        on("mini", "idle", "Desk → Mini", true),
        on("desk", "waiting"),
        on("spare", "unknown"),
        on("lab", "resolved"),
      ]),
    ).toEqual([
      { id: "desk", name: "desk", color: "color-desk" },
      { id: "mini", name: "Mini", color: "color-mini" },
      { id: "spare", name: "spare", color: "color-spare" },
    ]);
    expect(boardCardMachines([on("lab", "resolved")])).toEqual([]);
  });

  it("keeps a card for a machine by the rule its edge is drawn by", () => {
    const open = card("0001-a", "active");
    const threads = [on("desk", "working"), on("lab", "resolved")];
    expect(boardCardOnMachine(open, threads, null)).toBe(true);
    expect(boardCardOnMachine(open, threads, "desk")).toBe(true);
    expect(boardCardOnMachine(open, threads, "lab")).toBe(false);
    expect(boardCardOnMachine(open, threads, BOARD_NO_THREAD)).toBe(false);
    expect(boardCardOnMachine(open, [on("lab", "resolved")], BOARD_NO_THREAD)).toBe(true);
    // Finished work is never "open work nobody holds", and runs on no machine.
    const done = card("0002-b", "done");
    expect(boardCardOnMachine(done, [], BOARD_NO_THREAD)).toBe(false);
    expect(boardCardOnMachine(done, [on("desk", "idle")], "desk")).toBe(false);
    expect(boardCardOnMachine(done, [on("desk", "idle")], null)).toBe(true);
  });

  it("says the edge in words, every machine past the third counted", () => {
    const names = (...list: string[]) => list.map((name) => ({ name }));
    expect(boardEdgeLabel(names("desk"))).toBe("Runs on desk");
    expect(boardEdgeLabel(names("desk", "mini"))).toBe("Runs on desk and mini");
    expect(boardEdgeLabel(names("desk", "mini", "lab"))).toBe("Runs on desk, mini and lab");
    expect(boardEdgeLabel(names("desk", "mini", "lab", "spare"))).toBe(
      "Runs on desk, mini, lab and 1 more machine",
    );
    expect(boardEdgeLabel(names("a", "b", "c", "d", "e"))).toBe(
      "Runs on a, b, c and 2 more machines",
    );
  });

  it("names the threads out of reach for a request, and says nothing without one", () => {
    const entry = (tone: string, title: string, label: string) => ({
      tone,
      thread: { title },
      machine: { label },
    });
    expect(boardOutOfReachNote([])).toBe("");
    expect(
      boardOutOfReachNote([entry("resolved", "Old", "desk"), entry("idle", "Now", "desk")]),
    ).toBe("");
    expect(
      boardOutOfReachNote([
        entry("resolved", "Old", "desk"),
        entry("unknown", "Sync", "desk → mini"),
      ]),
    ).toBe(
      ' Check first: the thread "Sync" on mini cannot be reached now and may still hold this work. Do not start another worker beside it.',
    );
    expect(
      boardOutOfReachNote([
        entry("unknown", "", "lab"),
        entry("unknown", "B", "lab"),
        entry("unknown", "C", "lab"),
      ]),
    ).toContain('the thread "Untitled thread" on lab and 2 more threads cannot be reached now');
  });

  it("lists machines by their cards, then No thread once the threads have answered", () => {
    const cards = [
      card("0001-a", "active"),
      card("0002-b", "active"),
      card("0003-c", "planned"),
      card("0004-d", "done"),
    ];
    // A finished card counts for no machine, even with a thread nobody settled.
    const threads = new Map([
      ["0001-a", [on("mini", "working"), on("desk", "idle")]],
      ["0002-b", [on("desk", "working")]],
      ["0004-d", [on("lab", "resolved"), on("spare", "idle")]],
    ]);
    expect(boardMachineOptions(cards, threads, true)).toEqual([
      { id: "desk", name: "desk", color: "color-desk", cards: 2 },
      { id: "mini", name: "mini", color: "color-mini", cards: 1 },
      { id: BOARD_NO_THREAD, name: "No thread", color: null, cards: 1 },
    ]);
    expect(boardMachineOptions(cards, threads, false).map((option) => option.id)).toEqual([
      "desk",
      "mini",
    ]);
    // No machine at all: nothing to tell apart, so no "No thread" either.
    expect(boardMachineOptions(cards, new Map(), true)).toEqual([]);
  });
});

describe("a reason as the board shows it", () => {
  it("adds the space left out after a comma or a semicolon", () => {
    expect(boardNoteText("check passed;12/40 copies kept,7missing")).toBe(
      "check passed; 12/40 copies kept, 7missing",
    );
    expect(boardNoteText("first,second;third")).toBe("first, second; third");
  });

  it("never splits a word, an id, a version or a number", () => {
    for (const text of [
      "T-07 waits on GRPCX",
      "version 1.0.343 of sha256abc",
      "cache42layoutsnapshot",
      "1,234 rows and 12,5 more",
      "already fine, as written; nothing to do",
      "ends with a comma,",
    ])
      expect(boardNoteText(text)).toBe(text);
  });

  it("leaves numbers, bracketed lists, paths and file names as written", () => {
    for (const text of [
      "grew 1,5x since",
      "kept a,b.txt and c,d.json.",
      "call f(a,b) then g[1,a]",
      "open data:text/plain,hello",
      "see src/a,b and ./x,y",
      "mailto:a,b@example.test",
      "waiting on [T-01,T-02, T-03,T-04] to land",
      "call sum(first,second, third,fourth) again",
      "export,final.CSV is missing",
      "needs a,b.markdown",
      "C:\\work\\a,b",
    ])
      expect(boardNoteText(text)).toBe(text);
  });

  it("goes on repairing after a bracket closes, and after one that never opened", () => {
    expect(boardNoteText("see (a,b) then,go")).toBe("see (a,b) then, go");
    expect(boardNoteText("step 1) first,second")).toBe("step 1) first, second");
  });

  it("does not take a bracket that never closes for a list", () => {
    expect(boardNoteText("waiting (since Monday,still blocked,needs review")).toBe(
      "waiting (since Monday, still blocked, needs review",
    );
    expect(boardNoteText("failed :( retry,now")).toBe("failed :( retry, now");
    // A list that does close, in the same note, stays as written.
    expect(boardNoteText("owns [T-01,T-02, T-03,T-04] and (later Monday,still")).toBe(
      "owns [T-01,T-02, T-03,T-04] and (later Monday, still",
    );
    expect(boardNoteText("see [a,b] and (c,d")).toBe("see [a,b] and (c, d");
    expect(boardNoteText("((a,b) then,go")).toBe("((a,b) then, go");
    expect(boardNoteText("in `f(a,` the (x,y) pair,then")).toBe("in `f(a,` the (x,y) pair, then");
  });

  it("reads a slash between numbers as a ratio, not a path", () => {
    expect(boardNoteText("ready;12/40 rows copied,7pending. Next")).toBe(
      "ready; 12/40 rows copied, 7pending. Next",
    );
  });

  it("knows the letters and digits of any script", () => {
    expect(boardNoteText("готово,дальше;проверка")).toBe("готово, дальше; проверка");
    expect(boardNoteText("完了,次へ")).toBe("完了, 次へ");
  });

  it("leaves text in backticks exactly as written, spaces included", () => {
    expect(boardNoteText("run `a,b   c;d`  then,stop")).toBe("run `a,b   c;d` then, stop");
  });

  it("leaves links, backticks and character references as written", () => {
    expect(boardNoteText("see https://example.test/a,b;c for more")).toBe(
      "see https://example.test/a,b;c for more",
    );
    expect(boardNoteText("run `pick a,b;c` first,then stop")).toBe(
      "run `pick a,b;c` first, then stop",
    );
    expect(boardNoteText("a &amp;b and &#38;c")).toBe("a &amp;b and &#38;c");
  });

  it("collapses runs of whitespace and trims", () => {
    expect(boardNoteText("  two   spaces\n\nand a\tbreak ")).toBe("two spaces and a break");
    expect(boardNoteText("")).toBe("");
  });
});

describe("the pull request chip", () => {
  const url = (number: number) => `https://github.com/acme/app/pull/${number}`;

  it("gives a state only to a pull request a thread has read from the host", () => {
    const link = (
      number: number,
      linkedAt: string,
      snapshot?: { state: string; isDraft?: boolean } | null,
      source?: string,
    ) => ({ url: url(number), linkedAt, snapshot, source });
    const states = boardPullRequestStates([
      {
        pullRequests: [
          link(1, "2026-11-01T00:00:00.000Z", { state: "merged" }),
          link(2, "2026-11-01T00:00:00.000Z", { state: "open", isDraft: true }),
          // Linked, never read: no word, and never an assumed "Open".
          link(3, "2026-11-01T00:00:00.000Z"),
          link(4, "2026-11-01T00:00:00.000Z", null),
          link(5, "2026-11-01T00:00:00.000Z", { state: "open" }, "stack-dismissed"),
          link(6, "2026-11-01T00:00:00.000Z", { state: "queued" }),
        ],
      },
      // The newest link of a pull request wins, whichever thread holds it.
      { pullRequests: [link(1, "2026-10-01T00:00:00.000Z", { state: "open" })] },
      { pullRequests: [link(2, "2026-11-02T00:00:00.000Z", { state: "closed" })] },
      { deletedAt: "2026-11-03T00:00:00.000Z", pullRequests: [link(3, "x", { state: "open" })] },
      {},
    ]);
    expect([...states]).toEqual([
      [url(1), "Merged"],
      [url(2), "Closed"],
      [url(6), "queued"],
    ]);
  });

  it("is absent with no pull request and the number of a single one", () => {
    expect(boardPullRequestChip([])).toBeNull();
    expect(boardPullRequestChip([url(193)])).toEqual({ kind: "one", url: url(193), label: "#193" });
  });

  it("folds several into one chip with a menu, newest first as the server sent them", () => {
    expect(boardPullRequestChip([url(524), url(76), url(75)])).toEqual({
      kind: "many",
      label: "3 PRs",
      items: [
        { url: url(524), label: "#524" },
        { url: url(76), label: "#76" },
        { url: url(75), label: "#75" },
      ],
    });
  });
});

describe("cards moved into Active by their threads", () => {
  it("takes only planned cards with a thread that shows work", () => {
    const cards = [
      card("0001-a", "planned"),
      card("0002-b", "planned"),
      card("0003-c", "planned"),
      card("0004-d", "review"),
      { ...card("0005-e", "planned"), status: "planned" },
      { ...card("0006-f", "planned"), status: "backlog" },
      { ...card("0007-g", "planned"), status: "paused" },
    ];
    const threads = new Map([
      ["0001-a", [{ tone: "idle" }, { tone: "working" }]],
      ["0002-b", [{ tone: "idle" }, { tone: "resolved" }, { tone: "unknown" }]],
      ["0003-c", [{ tone: "waiting" }]],
      ["0004-d", [{ tone: "working" }]],
      ["0005-e", [{ tone: "working" }]],
      ["0006-f", [{ tone: "working" }]],
      ["0007-g", [{ tone: "working" }]],
    ]);
    // A thread waiting on the person is not at work: Needs you lists the card,
    // and once answered and idle it goes back to Planned, not Active.
    expect(boardThreadEvidence(cards, threads)).toEqual(["0001-a"]);
  });

  it("only grows within one refresh and settles on the next", () => {
    const first = nextBoardPromotions(NO_BOARD_PROMOTIONS, 1, ["0001-a"]);
    expect(first.revision).toBe(1);
    expect([...first.ids]).toEqual(["0001-a"]);

    const idle = nextBoardPromotions(first, 1, []);
    expect(idle).toBe(first);

    const second = nextBoardPromotions(idle, 1, ["0002-b"]);
    expect([...second.ids].toSorted()).toEqual(["0001-a", "0002-b"]);

    const refreshed = nextBoardPromotions(second, 2, ["0002-b"]);
    expect(refreshed.revision).toBe(2);
    expect([...refreshed.ids]).toEqual(["0002-b"]);

    const nothing = nextBoardPromotions(refreshed, 3, []);
    expect(nothing.revision).toBe(3);
    expect(nothing.ids.size).toBe(0);
  });

  it("keeps the same set on a refresh with the same evidence", () => {
    const first = nextBoardPromotions(NO_BOARD_PROMOTIONS, 1, ["0001-a", "0002-b"]);
    const again = nextBoardPromotions(first, 2, ["0002-b", "0001-a"]);
    expect(again.revision).toBe(2);
    expect(again.ids).toBe(first.ids);
  });

  it("moves promoted planned cards to Active and keeps the headings counting them", () => {
    const result = {
      cards: [
        card("0001-a", "planned"),
        { ...card("0002-b", "planned"), status: "backlog" },
        card("0003-c", "active"),
        card("0004-d", "review"),
        card("0005-e", "done"),
      ],
      counts: { planned: 2, active: 1, review: 1, done: 9 },
    };
    const moved = boardWithPromotions(result, new Set(["0001-a", "0002-b", "0004-d", "0005-e"]));
    expect(moved.cards.map((entry) => [entry.incrementId, entry.column])).toEqual([
      ["0001-a", "active"],
      ["0002-b", "planned"],
      ["0003-c", "active"],
      ["0004-d", "review"],
      ["0005-e", "done"],
    ]);
    expect(moved.counts).toEqual({ planned: 1, active: 2, review: 1, done: 9 });
    expect(result.cards[0]!.column).toBe("planned");
  });

  it("leaves a board with nothing to move as it was", () => {
    const result = {
      cards: [card("0001-a", "planned"), card("0004-d", "review")],
      counts: { planned: 1, active: 0, review: 1, done: 0 },
    };
    expect(boardWithPromotions(result, new Set())).toBe(result);
    expect(boardWithPromotions(result, new Set(["0004-d", "9999-gone"]))).toBe(result);
  });
});

describe("boardAsk for blocked and paused work", () => {
  const ask = (overrides: Parameters<typeof boardAsk>[0]) => boardAsk(overrides);
  const base = { incrementId: "0007-login", tasks: { total: 4, done: 0 } };

  it("resumes a paused card with its reason, in any open column", () => {
    expect(
      ask({ ...base, column: "active", paused: true, pausedReason: " waiting on the key " }),
    ).toEqual({
      label: "Resume",
      prompt:
        'Resume increment 0007-login: it is paused ("waiting on the key"). Check whether that still holds, then pick up its next open task.',
    });
    expect(ask({ ...base, column: "review", status: "paused" })?.label).toBe("Resume");
    expect(ask({ ...base, column: "planned", paused: true })?.prompt).toBe(
      "Resume increment 0007-login: it is paused. Check whether that still holds, then pick up its next open task.",
    );
  });

  it("continues work that started with a claim or a block, starts it otherwise", () => {
    expect(ask({ ...base, column: "active", tasks: { total: 4, done: 0, active: 1 } })?.label).toBe(
      "Continue",
    );
    expect(ask({ ...base, column: "active", blockedTasks: 1 })?.label).toBe("Continue");
    expect(ask({ ...base, column: "planned", blockedTasks: 0 })?.label).toBe("Start");
  });

  it("asks nothing of a done card, paused or not", () => {
    expect(ask({ ...base, column: "done", paused: true })).toBeNull();
  });
});

describe("where a card comes from and what is left", () => {
  const english = (text: string, values: Readonly<Record<string, string | number>> = {}) =>
    text.replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name] ?? `{${name}}`));
  const counts = { planned: 2, active: 3, review: 1, done: 40 };

  it("counts what is not done from the server, else from the columns", () => {
    expect(boardNotDone({ counts, notDone: 17 })).toBe(17);
    expect(boardNotDone({ counts })).toBe(6);
  });

  it("names the copy a card was read from", () => {
    expect(boardSourceLine({ kind: "worktree", name: "fix-1407" }, english)).toBe(
      "From worktree fix-1407",
    );
    expect(boardSourceLine({ kind: "remote", name: "origin/main" }, english)).toBe(
      "From origin/main",
    );
    expect(boardSourceLine({ kind: "remote", name: "origin/main" }, english, "2h")).toBe(
      "From origin/main, fetched 2h ago",
    );
    expect(boardSourceLine({ kind: "remote", name: "origin/main" }, english, "now")).toBe(
      "From origin/main, fetched just now",
    );
  });

  it("says how far the project folder is behind, and nothing when it is not", () => {
    expect(boardBehindLine({ ref: "origin/main", count: 61, fetchedAt: null }, english)).toEqual({
      text: "Project folder is 61 commits behind origin/main",
      title: "Project folder is 61 commits behind origin/main.",
    });
    expect(
      boardBehindLine({ ref: "origin/main", count: 1, fetchedAt: "x" }, english, "3h")?.title,
    ).toBe("Project folder is 1 commit behind origin/main. Last fetched 3h ago.");
    expect(boardBehindLine({ ref: "origin/main", count: 0, fetchedAt: null }, english)).toBeNull();
    expect(boardBehindLine(undefined, english)).toBeNull();
  });
});

describe("Needs you, Kind filter, and exception-only routines", () => {
  it("separates waiting-on-user Needs you cards from ready-to-close cards", () => {
    const waitingActive = {
      ...card("0010-wait", "active"),
      tasks: { total: 4, done: 1 },
    };
    const parked = { ...card("0011-park", "planned"), status: "paused", paused: true };
    const ready = {
      ...card("0012-done-tasks", "review"),
      tasks: { total: 3, done: 3 },
    };
    // Every task done and a question open: the person's answer comes first.
    const readyAsking = {
      ...card("0013-done-asks", "review"),
      tasks: { total: 2, done: 2 },
    };
    const threads = new Map([
      ["0010-wait", [{ tone: "waiting" }]],
      ["0011-park", [{ tone: "waiting" }]],
      ["0012-done-tasks", [{ tone: "idle" }]],
      ["0013-done-asks", [{ tone: "limited" }]],
    ]);

    const all = [waitingActive, parked, ready, readyAsking];
    const waiting = boardWaitingEvidence(all, threads);
    expect([...waiting]).toEqual(["0010-wait", "0013-done-asks"]);

    const base = { cards: all, counts: { planned: 1, active: 1, review: 2, done: 0 } };
    const promoted = boardWithPromotions(base, new Set());
    const movedWaiting = promoted.cards.find((c) => c.incrementId === "0010-wait")!;
    const readyCard = promoted.cards.find((c) => c.incrementId === "0012-done-tasks")!;

    // The column stays; Needs you is the group the waiting set lists it under.
    expect(movedWaiting.column).toBe("active");
    const groups = boardGroups(promoted.cards, waiting);
    expect(groups.needsYou.map((c) => c.incrementId)).toEqual(["0010-wait", "0013-done-asks"]);
    expect(groups.review.map((c) => c.incrementId)).toEqual(["0012-done-tasks"]);
    expect(groups.active).toEqual([]);
    expect(boardGroupCounts(promoted.counts, promoted.cards, waiting)).toMatchObject({
      needsYou: 2,
      active: 0,
      review: 1,
      planned: 0,
      parked: 1,
    });
    // Answered: the same cards with no waiting thread go straight back.
    const answered = boardWaitingEvidence(all, new Map([["0010-wait", [{ tone: "working" }]]]));
    expect(answered.size).toBe(0);
    expect(boardGroups(promoted.cards, answered).active.map((c) => c.incrementId)).toEqual([
      "0010-wait",
    ]);
    expect(boardDropRefusalReason(ready, "needsYou")).toContain("waits on you");
    expect(boardDropRefusalReason(movedWaiting, "review")).toContain("An agent then verifies");
    expect(boardCardReadyToClose(movedWaiting)).toBe(false);
    expect(boardCardReadyToClose(readyCard)).toBe(true);
    expect(boardCardMoveOptions(movedWaiting).map((o) => o.target)).not.toContain("done");
    expect(boardDropTargetAllowed(movedWaiting, "done")).toBeNull();
    expect(boardAsk(movedWaiting)?.label).toBe("Continue");
    expect(boardCardMoveOptions(readyCard).map((o) => o.target)).toContain("done");
    expect(boardAsk(readyCard)?.label).toBe("Review and close");
  });

  it("classifies and filters Engineering vs Marketing cards conservatively", () => {
    const eng = card("0100-thread-launch-post", "active");
    const mkt = { ...card("0101-linkedin-campaign", "active"), kind: "marketing" as const };
    expect(boardCardKind(eng)).toBe("engineering");
    expect(boardCardKind(mkt)).toBe("marketing");
    expect(boardCardMatchesKind(eng, "all")).toBe(true);
    expect(boardCardMatchesKind(eng, "engineering")).toBe(true);
    expect(boardCardMatchesKind(eng, "marketing")).toBe(false);
    expect(boardCardMatchesKind(eng, "routines")).toBe(false);
    expect(boardCardMatchesKind(mkt, "marketing")).toBe(true);
    expect(boardCardMatchesKind(mkt, "engineering")).toBe(false);
  });

  it("surfaces only enabled, failed/waiting/draft-ready routines for this project without increment duplicates", () => {
    const threadsById = new Map([
      ["t-wait", { tone: "waiting", status: "Needs input" }],
      ["t-draft", { tone: "idle", status: "Idle" }],
      ["t-draft-settled", { tone: "resolved", status: "Resolved" }],
      ["t-draft-running", { tone: "working", status: "Working" }],
      ["t-inc", { tone: "waiting", status: "Needs input" }],
    ]);
    const tasks = [
      {
        id: "r-fail",
        projectId: "atlas",
        title: "Nightly backup",
        enabled: true,
        lastRunStatus: "failed",
        lastRunError: "Disk full on /srv",
        lastRunAt: "2026-11-14T11:00:00.000Z",
        updatedAt: "2026-11-14T11:00:00.000Z",
      },
      {
        id: "r-wait",
        projectId: "atlas",
        title: "Social queue triage",
        enabled: true,
        threadId: "t-wait",
        lastRunStatus: "succeeded",
        updatedAt: "2026-11-14T11:30:00.000Z",
      },
      {
        id: "r-draft",
        projectId: "atlas",
        title: "Weekly newsletter draft",
        enabled: true,
        threadId: "t-draft",
        lastRunStatus: "succeeded",
        brief: { prepareOnly: true },
        updatedAt: "2026-11-14T11:15:00.000Z",
      },
      {
        id: "r-draft-settled",
        projectId: "atlas",
        title: "Settled draft",
        enabled: true,
        threadId: "t-draft-settled",
        lastRunStatus: "succeeded",
        brief: { prepareOnly: true },
        updatedAt: "2026-11-14T11:10:00.000Z",
      },
      {
        id: "r-draft-running",
        projectId: "atlas",
        title: "Running draft",
        enabled: true,
        threadId: "t-draft-running",
        lastRunStatus: "succeeded",
        brief: { prepareOnly: true },
        updatedAt: "2026-11-14T11:10:00.000Z",
      },
      {
        id: "r-disabled",
        projectId: "atlas",
        title: "Disabled failing routine",
        enabled: false,
        lastRunStatus: "failed",
        lastRunError: "Old error",
        updatedAt: "2026-11-14T11:00:00.000Z",
      },
      {
        id: "r-other-project",
        projectId: "other",
        title: "Other project failure",
        enabled: true,
        lastRunStatus: "failed",
        updatedAt: "2026-11-14T11:00:00.000Z",
      },
      {
        id: "r-dup-increment",
        projectId: "atlas",
        title: "Increment-bound routine",
        enabled: true,
        threadId: "t-inc",
        lastRunStatus: "succeeded",
        updatedAt: "2026-11-14T11:20:00.000Z",
      },
      {
        id: "r-healthy",
        projectId: "atlas",
        title: "Healthy cron",
        enabled: true,
        lastRunStatus: "succeeded",
        updatedAt: "2026-11-14T11:00:00.000Z",
      },
    ];

    const exceptions = boardExceptionRoutines(tasks, "atlas", threadsById, new Set(["t-inc"]));
    expect(exceptions.map((r) => [r.id, r.exception, r.kind])).toEqual([
      ["r-wait", "waiting", "marketing"],
      ["r-draft", "draft", "marketing"],
      ["r-fail", "failed", "engineering"],
    ]);
    expect(boardRoutineMatchesKind(exceptions[0]!, "all")).toBe(true);
    expect(boardRoutineMatchesKind(exceptions[0]!, "routines")).toBe(true);
    expect(boardRoutineMatchesKind(exceptions[0]!, "marketing")).toBe(true);
    expect(boardRoutineMatchesKind(exceptions[0]!, "engineering")).toBe(false);
    expect(boardRoutineMatchesKind(exceptions[2]!, "engineering")).toBe(true);
    expect(boardRoutineMatchesKind(exceptions[2]!, "marketing")).toBe(false);
  });
});

it("emits one scheduled marketing card unless a visible increment represents its thread", () => {
  const schedule = {
    id: "newsletter",
    projectId: "project",
    title: "Weekly newsletter",
    enabled: true,
    environmentId: "desk",
    threadId: "writer",
  };
  const list = (ids: string[]) =>
    boardExceptionRoutines([schedule], "project", new Map(), new Set(ids), true);
  expect(list([])).toMatchObject([{ id: "newsletter", exception: "schedule" }]);
  expect(list(["writer"])).toEqual([]);
  expect(list(["desk\u0000writer"])).toEqual([]);
});
