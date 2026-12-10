import { describe, expect, it } from "vite-plus/test";

import { routineAgenda, type RoutineAgendaTask } from "./routineAgenda";
import { calendarDay, calendarDayOffset } from "./routinePresentation";

// 13:00 on Sunday, December 6, 2026 in New York.
const now = new Date("2026-12-06T18:00:00Z");
const timeZone = "America/New_York";
const daily = { type: "fixed_time" } as const;
let seq = 0;
const task = (overrides: Partial<RoutineAgendaTask> = {}): RoutineAgendaTask => ({
  id: `t${++seq}`,
  title: "Routine",
  enabled: true,
  lastRunStatus: "never",
  schedule: daily,
  nextRunAt: null,
  lastRunAt: null,
  ...overrides,
});
const agenda = (tasks: readonly RoutineAgendaTask[], unknownTaskId?: string) =>
  routineAgenda(tasks, { now, timeZone, unknownTaskId });
const groupOf = (one: RoutineAgendaTask, unknownTaskId?: string) => {
  const groups = agenda([one], unknownTaskId);
  expect(groups).toHaveLength(1);
  return groups[0]!.id;
};
const ids = (tasks: readonly RoutineAgendaTask[], unknownTaskId?: string) =>
  Object.fromEntries(agenda(tasks, unknownTaskId).map((g) => [g.id, g.tasks.map((t) => t.id)]));

describe("calendar days", () => {
  it("steps days across months, years and clock changes", () => {
    expect(calendarDay(now, timeZone)).toBe("2026-12-06");
    expect(calendarDay(new Date("2026-12-07T04:59:00Z"), timeZone)).toBe("2026-12-06");
    expect(calendarDayOffset("2026-12-28", 7)).toBe("2027-01-04");
    expect(calendarDayOffset("2027-03-13", 1)).toBe("2027-03-14");
    expect(calendarDayOffset("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("routineAgenda groups (AC-01)", () => {
  it("sends failures, unknown outcomes and missed runs to To check", () => {
    expect(
      groupOf(
        task({
          lastRunStatus: "failed",
          lastRunAt: "2026-12-01T14:00:00Z",
          nextRunAt: "2026-12-07T14:00:00Z",
        }),
      ),
    ).toBe("check");
    // A one-time routine that failed turned itself off and still needs a look.
    expect(
      groupOf(
        task({
          schedule: { type: "once" },
          enabled: false,
          lastRunStatus: "failed",
          lastRunAt: "2026-12-06T14:00:00Z",
        }),
      ),
    ).toBe("check");
    // Deferred or retrying: recorded as failed, with its next try later today.
    expect(
      groupOf(
        task({
          lastRunStatus: "failed",
          lastRunAt: "2026-12-06T17:00:00Z",
          nextRunAt: "2026-12-06T19:00:00Z",
        }),
      ),
    ).toBe("check");
    expect(groupOf(task({ id: "unknown", schedule: { type: "manual" } }), "unknown")).toBe("check");
    // Due yesterday and never started.
    expect(groupOf(task({ nextRunAt: "2026-12-05T14:00:00Z" }))).toBe("check");
    expect(
      groupOf(task({ schedule: { type: "interval" }, nextRunAt: "2026-12-06T04:59:00Z" })),
    ).toBe("check");
  });
  it("keeps what runs or ran today under Today", () => {
    expect(groupOf(task({ nextRunAt: "2026-12-06T23:00:00Z" }))).toBe("today");
    // The last minute of today in New York is already December 7 in UTC.
    expect(groupOf(task({ nextRunAt: "2026-12-07T04:59:00Z" }))).toBe("today");
    // Due earlier today and not started yet.
    expect(groupOf(task({ nextRunAt: "2026-12-06T14:00:00Z" }))).toBe("today");
    // Due yesterday and still running.
    expect(groupOf(task({ nextRunAt: "2026-12-05T14:00:00Z", lastRunStatus: "running" }))).toBe(
      "today",
    );
    // The 08:00 briefing after it ran: its next run is tomorrow.
    expect(
      groupOf(
        task({
          lastRunStatus: "succeeded",
          lastRunAt: "2026-12-06T13:00:00Z",
          nextRunAt: "2026-12-07T13:00:00Z",
        }),
      ),
    ).toBe("today");
    for (const overrides of [
      { schedule: { type: "once" }, enabled: false },
      { schedule: { type: "manual" } },
      { schedule: { type: "webhook" } },
      { enabled: false },
      { enabled: false, lastRunStatus: "failed" },
    ] as const)
      expect(
        groupOf(
          task({ lastRunStatus: "succeeded", lastRunAt: "2026-12-06T15:00:00Z", ...overrides }),
        ),
      ).toBe("today");
  });
  it("puts the next seven calendar days under This week", () => {
    expect(groupOf(task({ nextRunAt: "2026-12-07T05:00:00Z" }))).toBe("week");
    expect(
      groupOf(task({ schedule: { type: "monthly" }, nextRunAt: "2026-12-10T14:00:00Z" })),
    ).toBe("week");
    expect(groupOf(task({ schedule: { type: "once" }, nextRunAt: "2026-12-14T04:59:00Z" }))).toBe(
      "week",
    );
  });
  it("leaves everything else in Later and repeats", () => {
    expect(groupOf(task({ nextRunAt: "2026-12-14T05:00:00Z" }))).toBe("later");
    expect(groupOf(task({ schedule: { type: "manual" } }))).toBe("later");
    expect(groupOf(task({ schedule: { type: "manual" }, nextRunAt: "2026-12-06T23:00:00Z" }))).toBe(
      "later",
    );
    expect(
      groupOf(task({ schedule: { type: "webhook" }, lastRunAt: "2026-12-05T15:00:00Z" })),
    ).toBe("later");
    expect(groupOf(task({ enabled: false, nextRunAt: "2026-12-06T23:00:00Z" }))).toBe("later");
    // Paused is how a person silences a broken routine.
    expect(
      groupOf(task({ enabled: false, lastRunStatus: "failed", lastRunAt: "2026-12-01T15:00:00Z" })),
    ).toBe("later");
    expect(
      groupOf(
        task({
          schedule: { type: "once" },
          enabled: false,
          lastRunStatus: "succeeded",
          lastRunAt: "2026-12-01T15:00:00Z",
        }),
      ),
    ).toBe("later");
    expect(groupOf(task({ nextRunAt: "not a date" }))).toBe("later");
    expect(groupOf(task())).toBe("later");
    // A routine listed without a run status reads as never run.
    expect(groupOf({ id: "bare", title: "Bare", enabled: true, schedule: daily })).toBe("later");
  });
  it("tells a one-time routine the person paused from one its slot finished", () => {
    const once = { type: "once", at: "2026-12-20T14:00:00Z" } as const;
    const failedRun = { lastRunStatus: "failed", lastRunAt: "2026-12-04T15:00:00Z" } as const;
    // Run now failed two days ago, the slot is still ahead, then Pause: silenced, not To check.
    expect(groupOf(task({ schedule: once, enabled: false, nextRunAt: null, ...failedRun }))).toBe(
      "later",
    );
    // The same routine paused on the day of the failed run stays under Today for that day.
    expect(
      groupOf(
        task({
          schedule: once,
          enabled: false,
          lastRunStatus: "failed",
          lastRunAt: "2026-12-06T15:00:00Z",
        }),
      ),
    ).toBe("today");
    // Still on: the failed run needs a look.
    expect(groupOf(task({ schedule: once, nextRunAt: "2026-12-20T14:00:00Z", ...failedRun }))).toBe(
      "check",
    );
    // The slot fired, failed and turned the routine off: To check, as before.
    expect(
      groupOf(
        task({
          schedule: { type: "once", at: "2026-12-04T14:00:00Z" },
          enabled: false,
          ...failedRun,
        }),
      ),
    ).toBe("check");
    // No readable slot: nothing says it was paused, so it keeps asking for a look.
    expect(
      groupOf(task({ schedule: { type: "once", at: "soon" }, enabled: false, ...failedRun })),
    ).toBe("check");
  });
  it("places every routine in exactly one group", () => {
    const tasks = [
      task({ lastRunStatus: "failed", nextRunAt: "2026-12-06T23:00:00Z" }),
      task({ nextRunAt: "2026-12-06T23:00:00Z", lastRunAt: "2026-12-06T15:00:00Z" }),
      task({ nextRunAt: "2026-12-08T23:00:00Z" }),
      task({ schedule: { type: "manual" } }),
    ];
    const groups = agenda(tasks);
    expect(groups.map((g) => g.id)).toEqual(["check", "today", "week", "later"]);
    expect(groups.map((g) => g.label)).toEqual([
      "To check",
      "Today",
      "This week",
      "Later and repeats",
    ]);
    expect(groups.flatMap((g) => g.tasks)).toHaveLength(tasks.length);
    expect(new Set(groups.flatMap((g) => g.tasks)).size).toBe(tasks.length);
  });
});

describe("routineAgenda order and edges (AC-02)", () => {
  it("returns no groups without routines and leaves empty groups out", () => {
    expect(agenda([])).toEqual([]);
    expect(agenda([task({ schedule: { type: "manual" } })]).map((g) => g.id)).toEqual(["later"]);
  });
  it("orders To check: unknown outcome, then last run newest first, then title and id", () => {
    const failed = { lastRunStatus: "failed" } as const;
    expect(
      ids(
        [
          task({ id: "b2", title: "Beta", ...failed }),
          task({ id: "old", ...failed, lastRunAt: "2026-12-01T10:00:00Z" }),
          task({ id: "b1", title: "Beta", ...failed }),
          task({ id: "a", title: "Alpha", ...failed }),
          task({ id: "new", ...failed, lastRunAt: "2026-12-05T10:00:00Z" }),
          task({ id: "unknown", title: "Zeta", schedule: { type: "manual" } }),
        ],
        "unknown",
      ).check,
    ).toEqual(["unknown", "new", "old", "a", "b1", "b2"]);
  });
  it("orders Today: still to run by next run, then ran today newest first", () => {
    const ran = { lastRunStatus: "succeeded", nextRunAt: "2026-12-07T13:00:00Z" } as const;
    expect(
      ids([
        task({ id: "ran-early", ...ran, lastRunAt: "2026-12-06T13:00:00Z" }),
        task({ id: "late", nextRunAt: "2026-12-06T23:00:00Z" }),
        task({ id: "ran-late", ...ran, lastRunAt: "2026-12-06T17:00:00Z" }),
        // Ran this morning and runs again tonight: still to run.
        task({
          id: "soon",
          schedule: { type: "interval" },
          lastRunStatus: "succeeded",
          lastRunAt: "2026-12-06T16:00:00Z",
          nextRunAt: "2026-12-06T19:00:00Z",
        }),
        task({ id: "late-b", title: "Zeta", nextRunAt: "2026-12-06T23:00:00Z" }),
      ]).today,
    ).toEqual(["soon", "late", "late-b", "ran-late", "ran-early"]);
  });
  it("orders This week by next run, and Later by dated rows first, then title and id", () => {
    expect(
      ids([
        task({ id: "w2", nextRunAt: "2026-12-09T14:00:00Z" }),
        task({ id: "w1", nextRunAt: "2026-12-07T14:00:00Z" }),
        task({ id: "w3b", title: "Beta", nextRunAt: "2026-12-11T14:00:00Z" }),
        task({ id: "w3a", title: "Alpha", nextRunAt: "2026-12-11T14:00:00Z" }),
        task({ id: "m2", title: "Beta", schedule: { type: "manual" } }),
        task({ id: "far", title: "Zeta", nextRunAt: "2027-02-01T14:00:00Z" }),
        task({ id: "m1", title: "Beta", schedule: { type: "manual" } }),
        task({ id: "near", title: "Yak", nextRunAt: "2026-12-20T14:00:00Z" }),
        // Paused: its stale next run does not date it.
        task({ id: "p", title: "Alpha", enabled: false, nextRunAt: "2026-12-07T14:00:00Z" }),
      ]),
    ).toEqual({ week: ["w1", "w2", "w3a", "w3b"], later: ["near", "far", "p", "m1", "m2"] });
  });
  it("counts seven calendar days across the March 14, 2027 clock change", () => {
    // 00:30 on March 7, New York (EST); day +7 is March 14, which is 23 hours long.
    const at = { now: new Date("2027-03-07T05:30:00Z"), timeZone };
    const edge = (nextRunAt: string) => routineAgenda([task({ nextRunAt })], at)[0]!.id;
    expect(edge("2027-03-08T05:00:00Z")).toBe("week");
    expect(edge("2027-03-15T03:59:00Z")).toBe("week"); // March 14, 23:59 EDT
    expect(edge("2027-03-15T04:00:00Z")).toBe("later"); // March 15, 00:00 EDT
  });
  it("counts seven calendar days across the November 1, 2026 clock change", () => {
    // 23:30 on October 25, New York (EDT); day +7 is November 1, which is 25 hours long.
    const at = { now: new Date("2026-10-26T03:30:00Z"), timeZone };
    const edge = (nextRunAt: string) => routineAgenda([task({ nextRunAt })], at)[0]!.id;
    expect(edge("2026-10-26T03:45:00Z")).toBe("today");
    expect(edge("2026-10-26T04:00:00Z")).toBe("week"); // October 26, 00:00 EDT
    expect(edge("2026-11-02T04:59:00Z")).toBe("week"); // November 1, 23:59 EST
    expect(edge("2026-11-02T05:00:00Z")).toBe("later"); // November 2, 00:00 EST
  });
});
