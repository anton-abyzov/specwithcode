/**
 * Reminders before a banked full reset expires unused: one two days before
 * and one a day before, each with a short hint on whether using it now pays
 * off. Pure, shared by the server (which decides and pushes to the phone) and
 * the app (which shows the desktop notification and the Usage banner).
 *
 * @module fullResetReminders
 */
import type {
  ServerProviderResetCredits,
  ServerProviderUsageWindow,
} from "@specweave-studio/contracts";

import { isLiveWindow } from "./usageWindows.ts";

const HOUR = 60 * 60_000;

/** Reminder stages, earliest first, with how long before expiry each starts. */
export const FULL_RESET_REMINDER_STAGES = [
  { stage: "48h", leadMs: 48 * HOUR },
  { stage: "24h", leadMs: 24 * HOUR },
] as const;
export type FullResetReminderStage = (typeof FULL_RESET_REMINDER_STAGES)[number]["stage"];

/** Under this long to expiry there is no time to act, so nothing is said. */
export const FULL_RESET_REMINDER_MIN_LEAD_MS = HOUR;
/** At least this share of the weekly limit used makes a reset worth using now. */
export const FULL_RESET_USE_IT_MIN_USED_PERCENT = 20;

export interface DueFullResetReminder {
  readonly creditId: string;
  readonly expiresAt: number;
  readonly stage: FullResetReminderStage;
}

/** The weekly reading a hint needs: how much is used and when it starts over. */
export interface FullResetWeekly {
  readonly usedPercent: number;
  readonly resetsAt: number | null;
}

/**
 * The stage due now for each available full reset, latest stage only: a
 * credit first seen inside a day gets the one-day reminder, not both.
 */
export function dueFullResetReminders(
  credits: ServerProviderResetCredits | null | undefined,
  now: number,
): DueFullResetReminder[] {
  if (!credits || credits.availableCount <= 0) return [];
  const seen = new Set<string>();
  const due: DueFullResetReminder[] = [];
  for (const credit of credits.fullResetExpiries ?? []) {
    const expiresAt = Date.parse(credit.expiresAt);
    if (!Number.isFinite(expiresAt) || seen.has(credit.id)) continue;
    seen.add(credit.id);
    const left = expiresAt - now;
    if (left < FULL_RESET_REMINDER_MIN_LEAD_MS) continue;
    let stage: FullResetReminderStage | null = null;
    for (const entry of FULL_RESET_REMINDER_STAGES) if (left <= entry.leadMs) stage = entry.stage;
    if (stage !== null) due.push({ creditId: credit.id, expiresAt, stage });
  }
  return [...due].sort((a, b) => a.expiresAt - b.expiresAt);
}

/** The account-wide weekly window, live now, or null. */
export function fullResetWeekly(
  windows: ReadonlyArray<ServerProviderUsageWindow> | null | undefined,
  now: number,
): FullResetWeekly | null {
  const weekly = (windows ?? []).find(
    (window) =>
      window.modelScope === undefined &&
      (window.kind === "weekly" || window.windowDurationMins === 7 * 24 * 60) &&
      isLiveWindow(window, now),
  );
  if (!weekly) return null;
  const resetsAt = weekly.resetsAt === undefined ? NaN : Date.parse(weekly.resetsAt);
  return {
    usedPercent: Math.round(Math.max(0, Math.min(100, weekly.usedPercent))),
    resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
  };
}

const dateTime = (at: number, timeZone?: string) => {
  const options = timeZone ? { timeZone } : {};
  return {
    date: new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", ...options }).format(
      at,
    ),
    time: new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      ...options,
    }).format(at),
  };
};

/**
 * Facts only: whether the weekly limit starts over before the reset expires,
 * and how much of it is used now. Null without a weekly reading.
 */
export function fullResetHint(
  weekly: FullResetWeekly | null,
  expiresAt: number,
  timeZone?: string,
): string | null {
  if (weekly === null) return null;
  if (weekly.resetsAt !== null && weekly.resetsAt <= expiresAt) {
    const { date } = dateTime(weekly.resetsAt, timeZone);
    return `Weekly starts over ${date}, before this reset expires, so keep it unless you run out first.`;
  }
  if (weekly.usedPercent < FULL_RESET_USE_IT_MIN_USED_PERCENT) {
    return `Weekly is only ${weekly.usedPercent}% used, so using it now gives back little.`;
  }
  if (weekly.resetsAt === null) {
    return `Weekly is ${weekly.usedPercent}% used. Using the reset before it expires refills the limit now.`;
  }
  const { date } = dateTime(weekly.resetsAt, timeZone);
  return `Weekly is ${weekly.usedPercent}% used and starts over ${date}, after this reset expires. Using it before then refills the limit now.`;
}

export interface FullResetReminderText {
  readonly title: string;
  readonly body: string;
}

/** The reminder's title and body. Never names the account. */
export function fullResetReminderText(
  reminder: Pick<DueFullResetReminder, "expiresAt" | "stage">,
  weekly: FullResetWeekly | null,
  options?: { readonly label?: string; readonly timeZone?: string },
): FullResetReminderText {
  const { date, time } = dateTime(reminder.expiresAt, options?.timeZone);
  const when = reminder.stage === "24h" ? "in 1 day" : "in 2 days";
  const where = options?.label ? `${options.label}: ` : "";
  const hint = fullResetHint(weekly, reminder.expiresAt, options?.timeZone);
  return {
    title: `A full reset expires ${when}`,
    body: `${where}it expires ${date} at ${time}.${hint ? ` ${hint}` : ""} Use it on the Usage page.`,
  };
}

/** One key per credit and stage, stable for the credit's lifetime. */
export function fullResetReminderKey(
  accountKey: string,
  reminder: Pick<DueFullResetReminder, "creditId" | "stage">,
): string {
  return `full-reset|${accountKey}|${reminder.creditId}|${reminder.stage}`;
}
