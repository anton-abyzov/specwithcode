/**
 * Filters and sort for the Connect admin's account list. They travel as text
 * (URL query or search body) and are read here into checked values: a value
 * that is not a whole number, a known word or a time is dropped, never an
 * error. No filter names a person, so a filter may sit in a URL.
 */
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** The highest count or founder number a filter accepts. */
export const RELAY_ADMIN_FILTER_NUMBER_MAX = 1_000_000;

export const RELAY_ADMIN_ACCOUNT_SORTS = [
  "first_seen",
  "last_seen",
  "machines",
  "phones",
  "founder",
  "limit",
] as const;
export type RelayAdminAccountSort = (typeof RELAY_ADMIN_ACCOUNT_SORTS)[number];

export const RELAY_ADMIN_PLANS = ["override", "founder", "free"] as const;
export type RelayAdminPlan = (typeof RELAY_ADMIN_PLANS)[number];

/** The filters as they travel: every one optional text. */
export const RelayAdminAccountsFilterParams = Schema.Struct({
  machinesMin: Schema.optionalKey(Schema.String),
  machinesMax: Schema.optionalKey(Schema.String),
  phonesMin: Schema.optionalKey(Schema.String),
  phonesMax: Schema.optionalKey(Schema.String),
  /** "yes" or "no". */
  founder: Schema.optionalKey(Schema.String),
  founderMin: Schema.optionalKey(Schema.String),
  founderMax: Schema.optionalKey(Schema.String),
  /** Where the machine limit comes from: "override", "founder" or "free". */
  plan: Schema.optionalKey(Schema.String),
  /** Machine limit range; an account with no limit is above any number. */
  limitMin: Schema.optionalKey(Schema.String),
  limitMax: Schema.optionalKey(Schema.String),
  /** ISO times: `From` is inclusive, `Before` exclusive. */
  firstSeenFrom: Schema.optionalKey(Schema.String),
  firstSeenBefore: Schema.optionalKey(Schema.String),
  lastSeenFrom: Schema.optionalKey(Schema.String),
  lastSeenBefore: Schema.optionalKey(Schema.String),
  sort: Schema.optionalKey(Schema.String),
  /** "asc" or "desc"; desc when absent. */
  order: Schema.optionalKey(Schema.String),
});
export type RelayAdminAccountsFilterParams = typeof RelayAdminAccountsFilterParams.Type;

export interface RelayAdminRange {
  readonly min: number | null;
  readonly max: number | null;
}

/** The filters read and checked. Null means "not filtered". */
export interface RelayAdminAccountsFilter {
  readonly machines: RelayAdminRange;
  readonly phones: RelayAdminRange;
  readonly founder: boolean | null;
  readonly founderNumber: RelayAdminRange;
  readonly plan: RelayAdminPlan | null;
  readonly limit: RelayAdminRange;
  readonly firstSeen: { readonly from: string | null; readonly before: string | null };
  readonly lastSeen: { readonly from: string | null; readonly before: string | null };
  readonly sort: RelayAdminAccountSort;
  readonly order: "asc" | "desc";
}

const NO_RANGE: RelayAdminRange = { min: null, max: null };

export const RELAY_ADMIN_NO_FILTER: RelayAdminAccountsFilter = {
  machines: NO_RANGE,
  phones: NO_RANGE,
  founder: null,
  founderNumber: NO_RANGE,
  plan: null,
  limit: NO_RANGE,
  firstSeen: { from: null, before: null },
  lastSeen: { from: null, before: null },
  sort: "first_seen",
  order: "desc",
};

/** A whole number from 0 to the maximum, or null. */
export function readFilterNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const typed = value.trim();
  if (!/^\d{1,7}$/u.test(typed)) return null;
  const parsed = Number(typed);
  return parsed <= RELAY_ADMIN_FILTER_NUMBER_MAX ? parsed : null;
}

const readRange = (min: string | undefined, max: string | undefined): RelayAdminRange => ({
  min: readFilterNumber(min),
  max: readFilterNumber(max),
});

/** A time as the relay stores it (ISO, UTC, milliseconds), or null. */
export function readFilterTime(value: string | undefined): string | null {
  if (value === undefined) return null;
  const typed = value.trim();
  // Only ISO dates and times: `Date.parse` alone also reads loose formats.
  if (!/^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?)?$/u.test(typed)) return null;
  const ms = Date.parse(typed);
  return Number.isFinite(ms) ? DateTime.formatIso(DateTime.makeUnsafe(ms)) : null;
}

const oneOf = <T extends string>(values: ReadonlyArray<T>, value: string | undefined): T | null =>
  (values as ReadonlyArray<string>).find((known) => known === value) as T | null;

export function parseRelayAdminAccountsFilter(
  params: RelayAdminAccountsFilterParams | undefined,
): RelayAdminAccountsFilter {
  if (params === undefined) return RELAY_ADMIN_NO_FILTER;
  const founder = params.founder === "yes" ? true : params.founder === "no" ? false : null;
  return {
    machines: readRange(params.machinesMin, params.machinesMax),
    phones: readRange(params.phonesMin, params.phonesMax),
    founder,
    // A founder number range only means something for founders.
    founderNumber: founder === false ? NO_RANGE : readRange(params.founderMin, params.founderMax),
    plan: oneOf(RELAY_ADMIN_PLANS, params.plan) ?? null,
    limit: readRange(params.limitMin, params.limitMax),
    firstSeen: {
      from: readFilterTime(params.firstSeenFrom),
      before: readFilterTime(params.firstSeenBefore),
    },
    lastSeen: {
      from: readFilterTime(params.lastSeenFrom),
      before: readFilterTime(params.lastSeenBefore),
    },
    sort: oneOf(RELAY_ADMIN_ACCOUNT_SORTS, params.sort) ?? "first_seen",
    order: params.order === "asc" ? "asc" : "desc",
  };
}

/** The filter back as text, only the keys that filter: for a request or a cursor check. */
export function relayAdminAccountsFilterParams(
  filter: RelayAdminAccountsFilter,
): RelayAdminAccountsFilterParams {
  const out: Record<string, string> = {};
  const put = (key: keyof RelayAdminAccountsFilterParams, value: number | string | null) => {
    if (value !== null) out[key] = String(value);
  };
  put("machinesMin", filter.machines.min);
  put("machinesMax", filter.machines.max);
  put("phonesMin", filter.phones.min);
  put("phonesMax", filter.phones.max);
  put("founder", filter.founder === null ? null : filter.founder ? "yes" : "no");
  put("founderMin", filter.founderNumber.min);
  put("founderMax", filter.founderNumber.max);
  put("plan", filter.plan);
  put("limitMin", filter.limit.min);
  put("limitMax", filter.limit.max);
  put("firstSeenFrom", filter.firstSeen.from);
  put("firstSeenBefore", filter.firstSeen.before);
  put("lastSeenFrom", filter.lastSeen.from);
  put("lastSeenBefore", filter.lastSeen.before);
  if (filter.sort !== "first_seen" || filter.order !== "desc") {
    out.sort = filter.sort;
    out.order = filter.order;
  }
  return out;
}

/** True when the filter narrows the list (sort alone does not). */
export function relayAdminFilterNarrows(filter: RelayAdminAccountsFilter): boolean {
  const { sort: _sort, order: _order, ...narrowing } = relayAdminAccountsFilterParams(filter);
  return Object.keys(narrowing).length > 0;
}
