/**
 * The personal assistant's Agenda: the same routines as the Routines list, grouped by
 * what needs a look, what happens today, what comes this week and everything else.
 * Pure rules; days are calendar days in the reader's time zone, never 24-hour spans.
 */
import type { ScheduledTask } from "@specweave-studio/contracts";

import { calendarDay, calendarDayOffset, routineState } from "./routinePresentation";

export const ROUTINE_AGENDA_GROUPS = ["check", "today", "week", "later"] as const;
export type RoutineAgendaGroupId = (typeof ROUTINE_AGENDA_GROUPS)[number];

export const ROUTINE_AGENDA_GROUP_LABELS: Record<RoutineAgendaGroupId, string> = {
  check: "To check",
  today: "Today",
  week: "This week",
  later: "Later and repeats",
};

export interface RoutineAgendaTask {
  readonly id: string;
  readonly title: string;
  readonly enabled: boolean;
  /** `at` is a one-time routine's slot. */
  readonly schedule: Pick<ScheduledTask["schedule"], "type"> & {
    readonly at?: string | undefined;
  };
  readonly lastRunStatus?: ScheduledTask["lastRunStatus"] | undefined;
  readonly nextRunAt?: string | null | undefined;
  readonly lastRunAt?: string | null | undefined;
}

export interface RoutineAgendaGroup<T> {
  readonly id: RoutineAgendaGroupId;
  readonly label: string;
  readonly tasks: readonly T[];
}

export interface RoutineAgendaOptions {
  readonly now?: Date | undefined;
  readonly timeZone?: string | undefined;
  /** The routine whose Run now ended with an unknown outcome, if any. */
  readonly unknownTaskId?: string | null | undefined;
}

/** Schedules that name a time: their next run can be due, today or this week. */
const TIMED: ReadonlySet<string> = new Set(["once", "fixed_time", "monthly", "interval"]);

const instant = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
};

interface Placed<T> {
  readonly task: T;
  readonly group: RoutineAgendaGroupId;
  /** The next run, when the routine is enabled, timed and its next run is readable. */
  readonly next: number | null;
  readonly last: number | null;
  /** In Today because of its next run, not only because it ran today. */
  readonly toRun: boolean;
}

/** The non-empty groups in the order To check, Today, This week, Later and repeats. */
export function routineAgenda<T extends RoutineAgendaTask>(
  tasks: readonly T[],
  options: RoutineAgendaOptions = {},
): ReadonlyArray<RoutineAgendaGroup<T>> {
  const now = options.now ?? new Date();
  const { timeZone } = options;
  const unknownTaskId = options.unknownTaskId ?? null;
  const today = calendarDay(now, timeZone);
  const weekEnd = calendarDayOffset(today, 7);
  const dayOf = (time: number | null) =>
    time === null ? null : calendarDay(new Date(time), timeZone);

  const place = (task: T): Placed<T> => {
    const last = instant(task.lastRunAt);
    const next = task.enabled && TIMED.has(task.schedule.type) ? instant(task.nextRunAt) : null;
    const nextDay = dayOf(next);
    const running = task.lastRunStatus === "running";
    const overdue = nextDay !== null && nextDay < today;
    const state = routineState({
      enabled: task.enabled,
      lastRunStatus: task.lastRunStatus ?? "never",
      lastRunAt: task.lastRunAt ?? null,
      schedule: task.schedule,
    });
    // A one-time routine turns itself off when its slot fires, at or after `at`. One that is
    // off with a last run before its slot was paused by the person (a Run now failed, then
    // Pause): the list has no other mark for it, and a paused routine never asks for a look.
    const slot = task.schedule.type === "once" ? instant(task.schedule.at) : null;
    const pausedBeforeSlot = !task.enabled && slot !== null && last !== null && last < slot;
    const failed = state.tone === "failed" && !pausedBeforeSlot;
    const toRun = nextDay !== null && (nextDay === today || (overdue && running));
    const group: RoutineAgendaGroupId =
      task.id === unknownTaskId || failed || (overdue && !running)
        ? "check"
        : toRun || dayOf(last) === today
          ? "today"
          : nextDay !== null && nextDay > today && nextDay <= weekEnd
            ? "week"
            : "later";
    return { task, group, next, last, toRun };
  };

  const byName = (a: Placed<T>, b: Placed<T>) =>
    a.task.title.localeCompare(b.task.title) || a.task.id.localeCompare(b.task.id);
  /** Rows with a value first, in the given direction; rows without one keep their place after. */
  const byTime = (a: number | null, b: number | null, direction: 1 | -1) =>
    a === null || b === null ? Number(a === null) - Number(b === null) : (a - b) * direction;
  const order: Record<RoutineAgendaGroupId, (a: Placed<T>, b: Placed<T>) => number> = {
    check: (a, b) =>
      Number(b.task.id === unknownTaskId) - Number(a.task.id === unknownTaskId) ||
      byTime(a.last, b.last, -1) ||
      byName(a, b),
    today: (a, b) =>
      Number(b.toRun) - Number(a.toRun) ||
      (a.toRun ? byTime(a.next, b.next, 1) : byTime(a.last, b.last, -1)) ||
      byName(a, b),
    week: (a, b) => byTime(a.next, b.next, 1) || byName(a, b),
    later: (a, b) => byTime(a.next, b.next, 1) || byName(a, b),
  };

  const placed = tasks.map(place);
  return ROUTINE_AGENDA_GROUPS.flatMap((id) => {
    const rows = placed.filter((row) => row.group === id).sort(order[id]);
    return rows.length === 0
      ? []
      : [{ id, label: ROUTINE_AGENDA_GROUP_LABELS[id], tasks: rows.map((row) => row.task) }];
  });
}
