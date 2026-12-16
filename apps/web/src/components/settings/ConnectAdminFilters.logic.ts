/**
 * The Accounts section's filters as they sit in the page URL, and how they
 * become the relay's filter params. The URL keeps a view bookmarkable: ranges
 * as `2-`, `-3` or `2-5`, dates as `7d` (stays relative) or
 * `2026-12-01..2026-12-08`, sort as `by=machines&dir=asc`. No value names a person.
 */
import {
  RELAY_ADMIN_ACCOUNT_SORTS,
  RELAY_ADMIN_FILTER_NUMBER_MAX,
  RELAY_ADMIN_PLANS,
  type RelayAdminAccountSort,
  type RelayAdminAccountsFilterParams,
  type RelayAdminPlan,
} from "@specweave-studio/contracts/relayAdmin";

import type { TranslatePhrase } from "~/i18n";

export const ADMIN_FILTER_FIELDS = [
  "machines",
  "phones",
  "founder",
  "plan",
  "limit",
  "joined",
  "seen",
] as const;
export type AdminFilterField = (typeof ADMIN_FILTER_FIELDS)[number];

/** The Accounts view in the URL. Every key optional; absent means not filtered. */
export interface AdminAccountsView {
  readonly machines?: string;
  readonly phones?: string;
  /** "yes", "no", or a founder number range such as "1-50" (founders only). */
  readonly founder?: string;
  readonly plan?: RelayAdminPlan;
  readonly limit?: string;
  /** First seen. */
  readonly joined?: string;
  /** Last seen. */
  readonly seen?: string;
  /** Sort field; `by` and `dir` so they never meet another page's `sort` key. */
  readonly by?: RelayAdminAccountSort;
  readonly dir?: "asc" | "desc";
}

export interface ViewRange {
  readonly min: number | null;
  readonly max: number | null;
}

export type ViewDates =
  | { readonly kind: "days"; readonly days: number }
  | { readonly kind: "between"; readonly from: string | null; readonly to: string | null };

const RANGE = /^(\d{1,7})?-(\d{1,7})?$/u;
const EXACT = /^\d{1,7}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

export function readRange(value: string | undefined): ViewRange | null {
  if (value === undefined) return null;
  // The relay drops a number above its maximum, so the page does too.
  const tooBig = (bound: number | null) => bound !== null && bound > RELAY_ADMIN_FILTER_NUMBER_MAX;
  if (EXACT.test(value)) {
    return tooBig(Number(value)) ? null : { min: Number(value), max: Number(value) };
  }
  const match = RANGE.exec(value);
  if (match === null || (match[1] === undefined && match[2] === undefined)) return null;
  const min = match[1] === undefined ? null : Number(match[1]);
  const max = match[2] === undefined ? null : Number(match[2]);
  if (tooBig(min) || tooBig(max)) return null;
  return min !== null && max !== null && min > max ? null : { min, max };
}

export function writeRange(range: ViewRange): string | undefined {
  if (range.min === null && range.max === null) return undefined;
  if (range.min !== null && range.min === range.max) return String(range.min);
  return `${range.min ?? ""}-${range.max ?? ""}`;
}

const validDate = (value: string) => DATE.test(value) && !Number.isNaN(Date.parse(value));

export function readDates(value: string | undefined): ViewDates | null {
  if (value === undefined) return null;
  const days = /^(\d{1,4})d$/u.exec(value);
  if (days !== null) {
    const count = Number(days[1]);
    return count > 0 ? { kind: "days", days: count } : null;
  }
  const parts = value.split("..");
  if (parts.length !== 2) return null;
  const [from, to] = parts as [string, string];
  if ((from !== "" && !validDate(from)) || (to !== "" && !validDate(to))) return null;
  if (from === "" && to === "") return null;
  if (from !== "" && to !== "" && from > to) return null;
  return { kind: "between", from: from || null, to: to || null };
}

export function writeDates(dates: ViewDates): string {
  return dates.kind === "days" ? `${dates.days}d` : `${dates.from ?? ""}..${dates.to ?? ""}`;
}

const readFounder = (value: string | undefined): string | undefined => {
  if (value === "yes" || value === "no") return value;
  const range = readRange(value);
  return range === null ? undefined : writeRange(range);
};

/** The view from the URL's search: values it cannot read are left out. */
export function parseAdminAccountsView(raw: Record<string, unknown>): AdminAccountsView {
  const textOf = (key: string): string | undefined => {
    const value = raw[key];
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return undefined;
  };
  const range = (key: string) => {
    const read = readRange(textOf(key));
    return read === null ? undefined : writeRange(read);
  };
  const dates = (key: string) => {
    const read = readDates(textOf(key));
    return read === null ? undefined : writeDates(read);
  };
  const plan = textOf("plan");
  const sort = textOf("by");
  const order = textOf("dir");
  const view: Record<string, string | undefined> = {
    machines: range("machines"),
    phones: range("phones"),
    founder: readFounder(textOf("founder")),
    plan: (RELAY_ADMIN_PLANS as ReadonlyArray<string>).includes(plan ?? "") ? plan : undefined,
    limit: range("limit"),
    joined: dates("joined"),
    seen: dates("seen"),
    by: (RELAY_ADMIN_ACCOUNT_SORTS as ReadonlyArray<string>).includes(sort ?? "")
      ? sort
      : undefined,
    dir: order === "asc" || order === "desc" ? order : undefined,
  };
  return Object.fromEntries(
    Object.entries(view).filter(([, value]) => value !== undefined),
  ) as AdminAccountsView;
}

export function viewWith(
  view: AdminAccountsView,
  field: keyof AdminAccountsView,
  value: string | undefined,
): AdminAccountsView {
  const next: Record<string, string | undefined> = { ...view, [field]: value };
  if (value === undefined) delete next[field];
  return parseAdminAccountsView(next);
}

/** True when any filter narrows the list; sort alone does not. */
export function viewFilters(view: AdminAccountsView): boolean {
  return ADMIN_FILTER_FIELDS.some((field) => view[field] !== undefined);
}

export function viewWithoutFilters(view: AdminAccountsView): AdminAccountsView {
  return parseAdminAccountsView({ by: view.by, dir: view.dir });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Local midnight of a `YYYY-MM-DD` date, as an ISO instant. */
function localMidnight(date: string, plusDays = 0): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day + plusDays).toISOString();
}

function datesParams(
  dates: ViewDates | null,
  nowMs: number,
): { readonly from?: string; readonly before?: string } {
  if (dates === null) return {};
  if (dates.kind === "days") return { from: new Date(nowMs - dates.days * DAY_MS).toISOString() };
  return {
    ...(dates.from === null ? {} : { from: localMidnight(dates.from) }),
    // The end date is included: the range stops at the next midnight.
    ...(dates.to === null ? {} : { before: localMidnight(dates.to, 1) }),
  };
}

/** The relay's filter params for the view at `nowMs`, in this reader's time zone. */
export function adminFilterParams(
  view: AdminAccountsView,
  nowMs: number,
): RelayAdminAccountsFilterParams {
  const out: Record<string, string> = {};
  const range = (value: string | undefined, min: string, max: string) => {
    const read = readRange(value);
    if (read?.min != null) out[min] = String(read.min);
    if (read?.max != null) out[max] = String(read.max);
  };
  range(view.machines, "machinesMin", "machinesMax");
  range(view.phones, "phonesMin", "phonesMax");
  range(view.limit, "limitMin", "limitMax");
  if (view.founder === "yes" || view.founder === "no") out.founder = view.founder;
  else if (view.founder !== undefined) {
    out.founder = "yes";
    range(view.founder, "founderMin", "founderMax");
  }
  if (view.plan !== undefined) out.plan = view.plan;
  const joined = datesParams(readDates(view.joined), nowMs);
  if (joined.from) out.firstSeenFrom = joined.from;
  if (joined.before) out.firstSeenBefore = joined.before;
  const seen = datesParams(readDates(view.seen), nowMs);
  if (seen.from) out.lastSeenFrom = seen.from;
  if (seen.before) out.lastSeenBefore = seen.before;
  if (view.by !== undefined || view.dir !== undefined) {
    out.sort = view.by ?? "first_seen";
    out.order = view.dir ?? "desc";
  }
  return out;
}

/** The English catalog key naming each filter. */
export const FIELD_PHRASES: Record<AdminFilterField, string> = {
  machines: "Machines",
  phones: "Phones",
  founder: "Founder",
  plan: "Plan",
  limit: "Machine limit",
  joined: "First seen",
  seen: "Last seen",
};

export const SORT_PHRASES: Record<RelayAdminAccountSort, string> = {
  first_seen: "First seen",
  last_seen: "Last seen",
  machines: "Machines",
  phones: "Phones",
  founder: "Founder number",
  limit: "Machine limit",
};

export const PLAN_PHRASES: Record<RelayAdminPlan, string> = {
  override: "Set by an owner",
  founder: "Founder",
  free: "Free plan",
};

export function rangeText(tx: TranslatePhrase, range: ViewRange, prefix = ""): string {
  const min = `${prefix}${range.min}`;
  const max = `${prefix}${range.max}`;
  if (range.min !== null && range.max !== null) {
    return range.min === range.max ? min : tx("{min} to {max}", { min, max });
  }
  return range.min !== null ? tx("{min} or more", { min }) : tx("at most {max}", { max });
}

export function datesText(
  tx: TranslatePhrase,
  dates: ViewDates,
  formatDate: (date: string) => string,
): string {
  if (dates.kind === "days") {
    return dates.days === 1 ? tx("last 24 hours") : tx("last {count} days", { count: dates.days });
  }
  if (dates.from !== null && dates.to !== null) {
    return tx("{min} to {max}", { min: formatDate(dates.from), max: formatDate(dates.to) });
  }
  return dates.from !== null
    ? tx("since {date}", { date: formatDate(dates.from) })
    : tx("until {date}", { date: formatDate(dates.to ?? "") });
}

/** One chip per filter in the view, in a fixed order. */
export function viewChips(
  tx: TranslatePhrase,
  view: AdminAccountsView,
  formatDate: (date: string) => string,
): ReadonlyArray<{ readonly field: AdminFilterField; readonly label: string }> {
  const chips: Array<{ field: AdminFilterField; label: string }> = [];
  const add = (field: AdminFilterField, value: string) =>
    chips.push({
      field,
      label: tx("{field}: {value}", { field: tx(FIELD_PHRASES[field]), value }),
    });
  for (const field of ["machines", "phones", "limit"] as const) {
    const range = readRange(view[field]);
    if (range !== null) add(field, rangeText(tx, range));
  }
  if (view.founder === "yes") chips.push({ field: "founder", label: tx("Founders only") });
  else if (view.founder === "no") chips.push({ field: "founder", label: tx("Not founders") });
  else {
    const range = readRange(view.founder);
    if (range !== null) add("founder", rangeText(tx, range, "#"));
  }
  if (view.plan !== undefined) add("plan", tx(PLAN_PHRASES[view.plan]));
  for (const field of ["joined", "seen"] as const) {
    const dates = readDates(view[field]);
    if (dates !== null) add(field, datesText(tx, dates, formatDate));
  }
  const order = (field: AdminFilterField) => ADMIN_FILTER_FIELDS.indexOf(field);
  return chips.toSorted((a, b) => order(a.field) - order(b.field));
}

/** A typed number for a range box: blank is no bound, anything else not a whole number is null. */
export function typedBound(typed: string): number | null | "invalid" {
  const value = typed.trim();
  if (value === "") return null;
  return /^\d{1,7}$/u.test(value) && Number(value) <= RELAY_ADMIN_FILTER_NUMBER_MAX
    ? Number(value)
    : "invalid";
}

/**
 * One-click answers to the common questions, always on screen. Each is a fixed
 * value of an existing URL key, so a pressed quick filter bookmarks like any other.
 */
export const QUICK_FILTERS = [
  { field: "machines", value: "2-", phrase: "2+ machines" },
  { field: "seen", value: "7d", phrase: "Active last 7 days" },
  { field: "founder", value: "yes", phrase: "Founders only" },
  { field: "phones", value: "1-", phrase: "Has a phone" },
  { field: "joined", value: "7d", phrase: "Joined last 7 days" },
] as const satisfies ReadonlyArray<{
  readonly field: AdminFilterField;
  readonly value: string;
  readonly phrase: string;
}>;
export type QuickField = (typeof QUICK_FILTERS)[number]["field"];

/** The quick filters the view holds exactly, in their on-screen order. */
export function quickFiltersOn(view: AdminAccountsView): Array<QuickField> {
  return QUICK_FILTERS.filter((quick) => view[quick.field] === quick.value).map(
    (quick) => quick.field,
  );
}

/**
 * The view with exactly the `pressed` quick filters. A newly pressed one
 * replaces a custom value of its field; an unpressed one is removed only when
 * the view holds its value, so a custom value the owner set stays.
 */
export function withQuickFilters(
  view: AdminAccountsView,
  pressed: ReadonlyArray<string>,
): AdminAccountsView {
  let next = view;
  for (const quick of QUICK_FILTERS) {
    const on = pressed.includes(quick.field);
    if (on && next[quick.field] !== quick.value) next = viewWith(next, quick.field, quick.value);
    if (!on && next[quick.field] === quick.value) next = viewWith(next, quick.field, undefined);
  }
  return next;
}
