/**
 * What the Usage page says about banked full resets that expire soon: one row
 * per reset with its exact time, time zone and countdown, a plain sentence on
 * what Use reset does, a suggested plan, and the facts its confirmation names.
 * Pure: the clock, locale and time zone come in as arguments.
 *
 * @module resetBanner.logic
 */
import type { FullResetWeekly } from "@specweave-studio/shared/fullResetReminders";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Under this share of the weekly limit used, a reset now gives back little. */
const LOW_USE_PERCENT = 20;

export interface ResetBannerClock {
  readonly now: number;
  readonly timeZone?: string;
  readonly locale?: string;
}

export interface ResetBannerRow {
  readonly creditId: string;
  /** 1 for the reset that expires first. */
  readonly ordinal: number;
  readonly expiresAt: number;
  /** "Mon, Nov 30 at 3:15 PM EST" */
  readonly when: string;
  /** "1 h 56 min left" */
  readonly countdown: string;
  /** The one Use reset spends. */
  readonly next: boolean;
}

export interface ResetBannerModel {
  /** The host redeems the reset the banner names; false means Codex picks. */
  readonly exact: boolean;
  /** The Use button's label. */
  readonly useLabel: string;
  readonly title: string;
  readonly explain: string;
  readonly rows: readonly ResetBannerRow[];
  /** Banked resets that expire later than the rows, not shown as rows. */
  readonly laterNote: string | null;
  readonly plan: string;
  readonly confirm: {
    readonly title: string;
    readonly spends: string;
    readonly limit: string;
    readonly banked: string;
  };
}

const parts = (at: number, clock: ResetBannerClock, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(clock.locale, {
    ...options,
    ...(clock.timeZone ? { timeZone: clock.timeZone } : {}),
  }).format(at);

/** "Mon, Nov 30 at 3:15 PM EST": always the time and its zone, never a bare date. */
export function formatResetMoment(at: number, clock: ResetBannerClock): string {
  const date = parts(at, clock, { weekday: "short", month: "short", day: "numeric" });
  const time = parts(at, clock, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${date} at ${time}`;
}

const timeOnly = (at: number, clock: ResetBannerClock) =>
  parts(at, clock, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** "1 d 4 h 25 min left", "1 h 56 min left", "12 min left": to the minute, as it ticks. */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "expired";
  if (ms >= DAY) {
    const days = Math.floor(ms / DAY);
    const hours = Math.floor((ms % DAY) / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    return `${days} d${hours > 0 || minutes > 0 ? ` ${hours} h` : ""}${minutes > 0 ? ` ${minutes} min` : ""} left`;
  }
  if (ms >= HOUR) {
    const hours = Math.floor(ms / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    return `${hours} h${minutes > 0 ? ` ${minutes} min` : ""} left`;
  }
  return `${Math.max(1, Math.floor(ms / MINUTE))} min left`;
}

const dayKey = (at: number, clock: ResetBannerClock) =>
  parts(at, { ...clock, locale: "en-CA" }, { year: "numeric", month: "2-digit", day: "2-digit" });

/** The calendar day after a YYYY-MM-DD key; not now + 24 h, which skips a day across a clock change. */
function nextDayKey(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return dayKey(Date.UTC(year!, month! - 1, date! + 1, 12), { now: 0, timeZone: "UTC" });
}

/** "today", "tomorrow" or "on Wed, Dec 2", in the viewer's time zone. */
function dayWord(at: number, clock: ResetBannerClock): string {
  const day = dayKey(at, clock);
  const today = dayKey(clock.now, clock);
  if (day === today) return "today";
  if (day === nextDayKey(today)) return "tomorrow";
  return `on ${parts(at, clock, { weekday: "short", month: "short", day: "numeric" })}`;
}

const resets = (count: number) => (count === 1 ? "1 reset" : `${count} resets`);

/**
 * When to use them. A reset refills the limit to 100%, so it is worth what is
 * used when it is pressed: two back to back give back almost nothing the
 * second time. Resets that expire before the weekly limit starts over are the
 * ones to spend; the rest can wait.
 */
export function resetPlan(
  rows: readonly Pick<ResetBannerRow, "expiresAt" | "ordinal">[],
  weekly: FullResetWeekly | null,
  clock: ResetBannerClock,
): string {
  const first = rows[0];
  if (first === undefined) return "";
  const before = (row: { readonly expiresAt: number }) =>
    `before ${timeOnly(row.expiresAt, clock)} ${dayWord(row.expiresAt, clock)}`;
  if (weekly === null) {
    return `Use one reset when you run low, the one that expires first, ${before(first)}.`;
  }
  const startsOver = weekly.resetsAt === null ? null : formatResetMoment(weekly.resetsAt, clock);
  const atRisk = rows.filter((row) => weekly.resetsAt === null || row.expiresAt < weekly.resetsAt);
  if (atRisk.length === 0) {
    return `Weekly starts over ${startsOver} before these expire, so keep them for when you run out.`;
  }
  const lead =
    weekly.usedPercent < LOW_USE_PERCENT
      ? `Weekly is only ${weekly.usedPercent}% used, so a reset now gives back little. Use reset ${first.ordinal} once you run low, ${before(first)}.`
      : `Weekly is ${weekly.usedPercent}% used${startsOver ? ` and starts over ${startsOver}` : ""}. Suggested: use reset ${first.ordinal} ${before(first)}.`;
  const second = atRisk[1];
  if (second === undefined || second.ordinal === first.ordinal) return lead;
  return `${lead} Then use reset ${second.ordinal} ${before(second)}, after you have used the limit again. Using both at once gives back almost nothing the second time.`;
}

/**
 * The banner for one account. `expiring` are the resets inside the warning
 * window, soonest first; `available` counts every banked reset.
 */
export function resetBannerModel(input: {
  readonly expiring: ReadonlyArray<{ readonly id: string; readonly expiresAt: string }>;
  readonly available: number;
  readonly laterExpiresAt: number | null;
  readonly weekly: FullResetWeekly | null;
  readonly clock: ResetBannerClock;
  /** False when the host lets the provider pick the reset (an older host). */
  readonly exact?: boolean;
}): ResetBannerModel | null {
  const { clock } = input;
  const rows: ResetBannerRow[] = input.expiring.map((credit, index) => {
    const expiresAt = Date.parse(credit.expiresAt);
    return {
      creditId: credit.id,
      ordinal: index + 1,
      expiresAt,
      when: formatResetMoment(expiresAt, clock),
      countdown: formatCountdown(expiresAt - clock.now),
      next: index === 0,
    };
  });
  const first = rows[0];
  if (first === undefined) return null;
  const later = Math.max(0, input.available - rows.length);
  const laterNote =
    later > 0
      ? `${later} more ${later === 1 ? "reset" : "resets"} banked${
          input.laterExpiresAt === null
            ? ""
            : `, the next expiring ${formatResetMoment(input.laterExpiresAt, clock)}`
        }.`
      : null;
  const remaining = Math.max(0, input.available - 1);
  const nextAfter = rows[1]?.expiresAt ?? input.laterExpiresAt;
  const exact = input.exact !== false;
  return {
    exact,
    useLabel: exact ? `Use reset ${first.ordinal}` : "Use 1 reset",
    title:
      rows.length === 1
        ? "1 full reset expires within 48 hours"
        : `${rows.length} full resets expire within 48 hours`,
    explain: exact
      ? "A full reset refills your weekly limit to 100% at once. Use reset spends one reset, the one that expires first. The others stay banked for later."
      : "A full reset refills your weekly limit to 100% at once. Use reset spends one reset, and Codex picks which: usually the one that expires first. The others stay banked for later.",
    rows,
    laterNote,
    plan: resetPlan(rows, input.weekly, clock),
    confirm: {
      title: exact ? `Use reset ${first.ordinal} now?` : "Use 1 reset now?",
      spends:
        input.exact === false
          ? `Spends 1 reset, and Codex picks which, usually the one that expires first (${first.when}). SpecWithCode on this account's machine cannot choose it; update it to choose exactly.`
          : `Spends 1 reset: reset ${first.ordinal}, which expires ${first.when}.`,
      limit:
        input.weekly === null
          ? "Your limits refill to 100% right away."
          : `Weekly goes from ${input.weekly.usedPercent}% used to 0% used (100% left) right away.`,
      banked:
        remaining === 0
          ? "No resets stay banked after this one."
          : !exact
            ? `${resets(remaining)} stay banked. This does not use them.`
            : `${resets(remaining)} stay banked${
                nextAfter === null
                  ? ""
                  : `; the next expires ${formatResetMoment(nextAfter, clock)}`
              }. This does not use them.`,
    },
  };
}

/**
 * What the banner says once a reset was used: which one, and when it would
 * have expired. When Codex picked, the reset that left the list is named if
 * exactly one did; otherwise it says Codex chose.
 */
export function spentNote(input: {
  readonly before: readonly Pick<ResetBannerRow, "creditId" | "when" | "expiresAt">[];
  readonly after: readonly Pick<ResetBannerRow, "creditId">[];
  readonly exactId: string | null;
  readonly now: number;
}): string {
  const remaining = new Set(input.after.map((row) => row.creditId));
  const gone = input.before.filter(
    (row) => !remaining.has(row.creditId) && row.expiresAt > input.now,
  );
  const spent =
    input.exactId === null
      ? gone.length === 1
        ? gone[0]
        : undefined
      : input.before.find((row) => row.creditId === input.exactId);
  return spent
    ? `Used the reset that would have expired ${spent.when}. Your weekly limit is back to 100%.`
    : "Used 1 reset; Codex chose which. Your weekly limit is back to 100%.";
}
