/**
 * Pure helpers for Settings > Persi > Writing style (1903): the words for each
 * register and source, the outcome line of the last "Learn now", and dates.
 *
 * @module writingStyleSettings.logic
 */
import type {
  WritingStyleRegister,
  WritingStyleSource,
  WritingStyleSourceOutcome,
} from "@specweave-studio/contracts";

/** The heading over each register's guide and examples. */
export const WRITING_STYLE_REGISTER_TITLES: Readonly<Record<WritingStyleRegister, string>> = {
  email: "Email",
  chat: "Chat messages",
};

const WRITING_STYLE_SOURCE_NAMES: Readonly<Record<WritingStyleSource, string>> = {
  gmail: "Gmail",
  slack: "Slack",
};

/** Registers in page order. */
export const WRITING_STYLE_REGISTER_ORDER: readonly WritingStyleRegister[] = ["email", "chat"];

/** A translatable phrase and the values it fills in. */
export interface WritingStylePhrase {
  readonly phrase: string;
  readonly values: Readonly<Record<string, string | number>>;
}

/**
 * The first half of an outcome line, before the host's own reason: "Gmail: 42
 * messages used", "Slack: skipped.". The reason the host gave follows as is.
 * A source with a reason taught nothing new, even when it found a few
 * messages, so it reads as skipped; the reason gives the count.
 */
export function writingStyleOutcomePhrase(outcome: WritingStyleSourceOutcome): WritingStylePhrase {
  const source = WRITING_STYLE_SOURCE_NAMES[outcome.source];
  if (outcome.skipped !== null) return { phrase: "{source}: skipped.", values: { source } };
  if (outcome.used === 0) return { phrase: "{source}: no messages used.", values: { source } };
  return outcome.used === 1
    ? { phrase: "{source}: 1 message used.", values: { source } }
    : { phrase: "{source}: {count} messages used.", values: { source, count: outcome.used } };
}

/** How many messages a register was learned from. */
export function writingStyleCountPhrase(count: number): WritingStylePhrase {
  return count === 1
    ? { phrase: "1 message", values: {} }
    : { phrase: "{count} messages", values: { count } };
}

/** Whether "Learn now" may run: the switch is on and at least one source is ticked. */
export function canLearnWritingStyle(input: {
  readonly enabled: boolean;
  readonly sources: { readonly gmail: boolean; readonly slack: boolean };
}): boolean {
  return input.enabled && (input.sources.gmail || input.sources.slack);
}

/** Why "Learn now" is off, or null when it may run. */
export function learnBlockedReason(input: {
  readonly enabled: boolean;
  readonly sources: { readonly gmail: boolean; readonly slack: boolean };
  /** A guide holds an edit not saved yet, which a new learn would replace. */
  readonly editing?: boolean;
}): string | null {
  if (!input.enabled) return "Turn on the switch first.";
  if (!input.sources.gmail && !input.sources.slack) return "Tick at least one source.";
  if (input.editing === true) return "Save or cancel your guide edits first.";
  return null;
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A day such as "Dec 3, 2026". A bare `YYYY-MM-DD` is read as that calendar
 * day wherever the reader is, so it never shifts to the day before.
 */
export function formatWritingStyleDay(iso: string, locale: string): string {
  const date = new Date(DAY_ONLY.test(iso) ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(DAY_ONLY.test(iso) ? { timeZone: "UTC" } : {}),
  }).format(date);
}

/** When a profile was learned: a day and a time in the reader's zone. */
export function formatWritingStyleLearnedAt(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
