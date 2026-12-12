/**
 * Use-it-or-lose-it alerts: quota that is about to be lost, as plain data.
 * Four things raise one: a window that resets soon with much of it unused, a
 * banked reset about to expire, a subscription renewing with quota unused,
 * and a window the provider reset early. A fifth says a limit is used up and
 * when it comes back. Each alert names one period, so it shows, notifies and
 * is dismissed once per period.
 *
 * @module quotaAlerts
 */
import {
  isProviderAvailable,
  type ModelLanes,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { type AccountIdentity, machineList } from "./accountIdentity.ts";
import { reviewerChain } from "./adversarialReview.ts";
import { EXPIRING_QUOTA_MIN_LEFT_PERCENT } from "./expiringQuota.ts";
import { isHeldSource, launchTrackLanes } from "./modelTracks.ts";
import { limitAccountKey } from "./usageLimits.ts";

const HOUR = 60 * 60_000;
/** A banked reset or a renewal counts within its last day. */
export const QUOTA_ALERT_HORIZON_MS = 24 * HOUR;
/**
 * Two reads of one period may report its end a little apart (a provider
 * rounds or recomputes the reset time), so ends this close are one period.
 * The shortest window is hours long, so the next period is never this near.
 */
export const QUOTA_ALERT_PERIOD_DRIFT_MS = 30 * 60_000;
/** A window ends with a renewal when it resets this close to it; a day set by hand is a date, not an hour. */
export const RENEWAL_WINDOW_APART_MS = 12 * HOUR;
/** A weekly or monthly window is watched over its last two days. */
export const QUOTA_ALERT_LEAD_MS = 48 * HOUR;
/** Under this long to the reset there is nothing left to do about it, so nothing is said. */
export const QUOTA_ALERT_MIN_TIME_TO_ACT_MS = HOUR;
/** A promised reset is expected for this long after its post. */
export const EXPECTED_RESET_WINDOW_MS = 24 * HOUR;
/** An early reset is news for this long. */
export const EARLY_RESET_NOTICE_MS = 6 * HOUR;

export type QuotaAlertKind =
  | "window"
  | "bankedReset"
  | "renewal"
  | "earlyReset"
  | "expectedReset"
  | "spent";

export interface QuotaAlertWindow {
  readonly id: string;
  /** "Weekly", "5-hour": how the window reads in a sentence. */
  readonly title: string;
  readonly leftPercent: number;
  readonly resetsAt: number | null;
  /** Caps one model only (Claude's "Weekly · Fable"), so it is not the subscription's quota. */
  readonly scoped?: boolean;
  /** How long one period of it lasts; null when unknown, and then the pace cannot be read. */
  readonly durationMs?: number | null;
  /** A weekly or monthly window. A short one refills many times before a renewal, so it never ends with one. */
  readonly long: boolean;
  /** Fully used (`usedPercent` at 100), not rounded down to nothing left. */
  readonly spent?: boolean;
  /**
   * Caps the whole account. False for a combined figure that is neither the account's
   * nor one model's (Cursor's "Overall"); such a window never says it is spent.
   */
  readonly accountWide?: boolean;
}

/**
 * The share of a window that will still be unused at its reset if the person
 * keeps the pace of the period so far: what is left now, less what that pace
 * uses in the time that remains. With no known length the pace is unknown and
 * what is left now stands. The period is taken to have begun one length before
 * its reset; after an early reset on an unmoved anchor that overstates the time
 * elapsed and so understates the pace, which errs toward a warning.
 */
export function projectedUnusedPercent(
  window: Pick<QuotaAlertWindow, "leftPercent" | "resetsAt" | "durationMs">,
  now: number,
): number {
  const left = Math.max(0, Math.min(100, window.leftPercent));
  const duration = window.durationMs ?? null;
  if (window.resetsAt === null || duration === null || duration <= 0) return left;
  const remaining = Math.max(0, window.resetsAt - now);
  const elapsed = duration - remaining;
  if (elapsed <= 0) return left;
  return Math.max(0, left - ((100 - left) / elapsed) * remaining);
}

/**
 * Whether a window is worth a warning: a weekly or monthly one in its last two
 * days, with at least an hour to act, whose pace leaves at least 40% of the
 * account's planned share (`plannedShare`, 0..100, default 100) unused. A short
 * window never is: it refills within hours, and by the time anyone reads the
 * warning it has reset.
 */
export function quotaGoingUnused(
  window: QuotaAlertWindow,
  now: number,
  plannedShare = 100,
): boolean {
  if (!window.long || window.scoped === true || window.resetsAt === null) return false;
  const remaining = window.resetsAt - now;
  if (remaining < QUOTA_ALERT_MIN_TIME_TO_ACT_MS || remaining > QUOTA_ALERT_LEAD_MS) return false;
  const target = Math.max(0, Math.min(100, plannedShare));
  const projectedUsed = 100 - projectedUnusedPercent(window, now);
  return target - projectedUsed >= EXPIRING_QUOTA_MIN_LEFT_PERCENT;
}

/** One subscription as the alert rule reads it. */
export interface QuotaAlertAccount {
  readonly accountKey: string | null;
  readonly driver: string;
  readonly machines: readonly string[];
  readonly offline: boolean;
  readonly windows: readonly QuotaAlertWindow[];
  readonly renewal: { readonly at: number } | null;
  readonly credits: {
    readonly count: number;
    readonly nextExpiresAt: number | null;
    /** When the reading that holds this balance was taken; a balance is one per account. */
    readonly checkedAt?: number | null;
  } | null;
  /** The provider keeps running ordinary turns with an account-wide window spent (Copilot's included models). */
  readonly stillRuns?: boolean;
  /** When the machine read these windows; a spent line read long ago says so. */
  readonly checkedAt?: number | null;
}

/** A period the provider ended before its announced time, from the reset ledger. */
export interface QuotaAlertEarlyReset {
  readonly accountKey: string;
  readonly driver: string;
  readonly windowId: string;
  readonly windowTitle: string;
  readonly endedAt: number;
}

/** A reset a named source promised and that has not happened yet, from the announcement feed. */
export interface QuotaAlertExpectedReset {
  readonly id: string;
  /** The provider driver whose accounts it concerns. */
  readonly driver: string;
  readonly publishedAt: number;
  readonly sourceUrl: string;
}

export interface QuotaAlert {
  /** The account and what about it; the same across periods, so a dismissal replaces the last. */
  readonly key: string;
  /** The period this alert is for: a reset, expiry or renewal time, or when the early reset happened. */
  readonly periodEnd: number;
  readonly kind: QuotaAlertKind;
  readonly accountKey: string;
  readonly driver: string;
  readonly machines: readonly string[];
  /** The window whose quota is about to go; absent for a banked reset. */
  readonly windowId?: string;
  /** When that window resets; the period end of a window or renewal alert. */
  readonly windowResetsAt?: number;
  /** When the plan renews, for a renewal alert's sentence. */
  readonly renewsAt?: number;
  /** When an expected reset stops being expected: a day after its post. */
  readonly expectedUntil?: number;
  /** The post behind an expected reset. */
  readonly sourceUrl?: string;
  /** The window's title; absent for a banked reset. */
  readonly windowTitle?: string;
  /** What is left to use, 0..100; absent for a banked reset and an early reset. */
  readonly leftPercent?: number;
  /** Banked resets about to expire. */
  readonly count?: number;
  /** When the banked-reset balance, or the spent window, was read. */
  readonly checkedAt?: number;
  /** A spent limit on one model family, so other models still run. */
  readonly scoped?: boolean;
  /** A spent account-wide limit the provider still runs ordinary turns past. */
  readonly stillRuns?: boolean;
  /**
   * Lines of the same account folded into this one (one login read through two drivers):
   * a dismissal covers them too, each for its own period.
   */
  readonly mergedKeys?: ReadonlyArray<{
    readonly key: string;
    readonly periodEnd: number;
    readonly accountKey: string;
  }>;
}

/**
 * The key an alert, a dismissal and a track priority go by: the account key
 * where there is one, else the subscription the provider names
 * (`<driver>:subscription:<subscriptionKey>`, the renewal key's form). Copilot
 * uses the same login and plan digest as the pooled account, even when one
 * machine also reports an email. This keeps alerts and track priorities aligned.
 */
export function quotaAlertAccountKey(
  driver: ServerProvider["driver"],
  email: string | undefined,
  limits: ServerProvider["usageLimits"] | undefined,
): string | null {
  const key = limitAccountKey(driver, email, limits);
  if (key !== null) return key;
  return limits?.subscriptionKey ? `${driver}:subscription:${limits.subscriptionKey}` : null;
}

/** `key` at `periodEnd`, for a list key. Not a period identity: see `coversQuotaAlertPeriod`. */
export const quotaAlertId = (alert: Pick<QuotaAlert, "key" | "periodEnd">): string =>
  `${alert.key}@${alert.periodEnd}`;

/**
 * Whether a period end recorded earlier (`recorded`, a dismissal or a sent
 * notification) is the period ending at `periodEnd`, allowing for drift
 * between reads. A later period is not covered.
 */
export const coversQuotaAlertPeriod = (recorded: number | undefined, periodEnd: number): boolean =>
  recorded !== undefined && periodEnd <= recorded + QUOTA_ALERT_PERIOD_DRIFT_MS;

export interface QuotaAlertOptions {
  /**
   * Subscriptions that serve the user's active model tracks (pinned model, Daily,
   * Complex, Review), mapped from `accountKey` to priority rank (lower is higher
   * priority). When provided, off-track accounts raise no alerts, and alerts sort
   * by track priority before reset time.
   */
  readonly trackPriorities?: ReadonlyMap<string, number> | undefined;
  /**
   * Planned utilization share (0..100) per `accountKey`, from `subscriptionTargets`.
   * Accounts without an entry default to 100.
   */
  readonly targets?: Readonly<Record<string, number>> | undefined;
}

export interface TrackAccountPriorityInput {
  /** Provider lists from connected machines (main machine first, then others). */
  readonly providerLists: ReadonlyArray<ReadonlyArray<ServerProvider>>;
  readonly modelLanes?: ModelLanes | null | undefined;
  readonly reviewers?: ReadonlyArray<ModelSelection> | null | undefined;
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | null | undefined;
  readonly threadModelMode?: "tracks" | "model" | undefined;
  readonly defaultModelSelection?: ModelSelection | null | undefined;
  /** Models projects pinned: each resolved to `"model"` with its own selection. */
  readonly pinnedModelSelections?: ReadonlyArray<ModelSelection> | undefined;
  readonly now?: number | undefined;
}

const PINNED_MODEL_BAND = 0;
const DAILY_TRACK_BAND = 1_000;
const COMPLEX_TRACK_BAND = 2_000;
const REVIEW_TRACK_BAND = 3_000;

const canServeSubscriptionModel = (provider: ServerProvider, model: string): boolean =>
  provider.enabled &&
  provider.installed &&
  isProviderAvailable(provider) &&
  provider.status === "ready" &&
  provider.auth.status !== "unauthenticated" &&
  provider.models.some((entry) => entry.slug === model && !entry.isCustom) &&
  !isHeldSource(provider, model);

/**
 * Subscription account keys that serve the user's active model tracks (pinned
 * model when `threadModelMode === "model"`, then Daily, Complex, and Review),
 * mapped to their best priority rank (lower number = higher priority). Accounts
 * that do not serve any active track, cannot serve the selected model on that
 * instance, or are held (per-token / unknown billing) are omitted.
 */
export function trackAccountPriorities(input: TrackAccountPriorityInput): Map<string, number> {
  const priorities = new Map<string, number>();
  for (const providers of input.providerLists) {
    const byInstance = new Map<string, ServerProvider>();
    for (const provider of providers) {
      byInstance.set(provider.instanceId, provider);
    }
    const record = (selection: ModelSelection, rank: number) => {
      const provider = byInstance.get(selection.instanceId);
      if (provider === undefined || !canServeSubscriptionModel(provider, selection.model)) return;
      const key = quotaAlertAccountKey(provider.driver, provider.auth.email, provider.usageLimits);
      if (key === null) return;
      const previous = priorities.get(key);
      if (previous === undefined || rank < previous) {
        priorities.set(key, rank);
      }
    };
    if (input.threadModelMode === "model" && input.defaultModelSelection != null) {
      record(input.defaultModelSelection, PINNED_MODEL_BAND);
    }
    // A project pinned to one model keeps its account in the top band even
    // when the machine itself runs on tracks.
    for (const selection of input.pinnedModelSelections ?? []) {
      record(selection, PINNED_MODEL_BAND);
    }
    const lanes = launchTrackLanes(input.modelLanes, providers, input.sourceOrder, input.now);
    for (const [index, entry] of lanes.routine.entries()) {
      record(entry, DAILY_TRACK_BAND + index);
    }
    for (const [index, entry] of lanes.complex.entries()) {
      record(entry, COMPLEX_TRACK_BAND + index);
    }
    const reviewEntries = reviewerChain({
      providers,
      trackOnly: true,
      reviewers: input.reviewers ?? [],
      tier: "frontier",
      sourceOrder: input.sourceOrder ?? undefined,
    });
    for (const [index, entry] of reviewEntries.entries()) {
      record(entry, REVIEW_TRACK_BAND + index);
    }
  }
  return priorities;
}

/**
 * Every alert that holds at `now`, ordered by track priority (when provided)
 * and then soonest loss. An offline machine's reading is stale, so it raises
 * none; an account with no identity cannot be dismissed per period, so it
 * raises none either.
 */
export function quotaAlerts(
  accounts: readonly QuotaAlertAccount[],
  earlyResets: readonly QuotaAlertEarlyReset[],
  now: number,
  expectedResets: readonly QuotaAlertExpectedReset[] = [],
  options?: QuotaAlertOptions,
): QuotaAlert[] {
  const alerts: QuotaAlert[] = [];
  const machinesOf = new Map<string, readonly string[]>();
  const trackPriorities = options?.trackPriorities;
  const targets = options?.targets;
  for (const account of accounts) {
    const { accountKey } = account;
    if (accountKey === null || account.offline) continue;
    if (trackPriorities !== undefined && !trackPriorities.has(accountKey)) continue;
    const rawTarget = targets?.[accountKey];
    const plannedShare =
      typeof rawTarget === "number" && Number.isFinite(rawTarget)
        ? Math.max(0, Math.min(100, rawTarget))
        : 100;
    machinesOf.set(accountKey, account.machines);
    const base = { accountKey, driver: account.driver, machines: account.machines };
    const expiry = account.credits?.nextExpiresAt ?? null;
    if (account.credits && account.credits.count > 0 && expiry !== null) {
      if (expiry > now && expiry - now <= QUOTA_ALERT_HORIZON_MS) {
        alerts.push({
          ...base,
          key: `${accountKey}|banked`,
          periodEnd: expiry,
          kind: "bankedReset",
          count: account.credits.count,
          ...(account.credits.checkedAt != null ? { checkedAt: account.credits.checkedAt } : {}),
        });
      }
    }
    // A reset promised today replaces whatever is left of the subscription's own quota,
    // well before the window's reset, so it speaks first. "Expected", never "announced":
    // it is a promise, and it ends when the window starts over or a day after the post.
    const promise = expectedResets
      .filter(
        (expected) =>
          expected.driver === account.driver &&
          expected.publishedAt <= now &&
          now - expected.publishedAt < EXPECTED_RESET_WINDOW_MS,
      )
      .toSorted((left, right) => right.publishedAt - left.publishedAt)[0];
    const replaced =
      promise === undefined
        ? undefined
        : account.windows
            .filter(
              (window) =>
                window.long &&
                window.scoped !== true &&
                window.resetsAt !== null &&
                // A window that began after the post is the reset having arrived.
                (window.durationMs == null ||
                  window.resetsAt - window.durationMs <= promise.publishedAt) &&
                window.resetsAt - now >= QUOTA_ALERT_MIN_TIME_TO_ACT_MS &&
                plannedShare - (100 - window.leftPercent) >= EXPIRING_QUOTA_MIN_LEFT_PERCENT,
            )
            .toSorted((left, right) => (left.resetsAt ?? 0) - (right.resetsAt ?? 0))[0];
    if (promise !== undefined && replaced !== undefined && replaced.resetsAt !== null) {
      alerts.push({
        ...base,
        key: `${accountKey}|expected`,
        // The period is the window's own: a second post about the same reset is the same
        // warning, so a dismissal or a notification holds across reposts. A chosen limit:
        // it also holds for a different promise posted later in the same window period,
        // since a dismissal records a period end and not which post it was about.
        periodEnd: replaced.resetsAt,
        kind: "expectedReset",
        expectedUntil: promise.publishedAt + EXPECTED_RESET_WINDOW_MS,
        windowId: replaced.id,
        windowResetsAt: replaced.resetsAt,
        windowTitle: replaced.title,
        leftPercent: replaced.leftPercent,
        sourceUrl: promise.sourceUrl,
      });
      continue;
    }
    // One line per subscription: the window that resets first speaks for it.
    const going = account.windows
      .filter((window) => quotaGoingUnused(window, now, plannedShare))
      .toSorted((left, right) => (left.resetsAt ?? 0) - (right.resetsAt ?? 0))[0];
    if (going !== undefined && going.resetsAt !== null) {
      // When the plan renews within a day and this is the window that ends with it (the
      // long window whose reset is nearest the renewal), the line says so. It is still
      // the same window and period, so a dismissal or a notification holds either way.
      const renewsAt = account.renewal?.at ?? null;
      const endsWithRenewal =
        renewsAt !== null &&
        renewsAt - now >= QUOTA_ALERT_MIN_TIME_TO_ACT_MS &&
        renewsAt - now <= QUOTA_ALERT_HORIZON_MS &&
        plannedShare - (100 - going.leftPercent) >= EXPIRING_QUOTA_MIN_LEFT_PERCENT &&
        account.windows
          .flatMap((window) =>
            window.resetsAt === null || !window.long || window.scoped === true
              ? []
              : [{ window, apart: Math.abs(window.resetsAt - renewsAt) }],
          )
          .filter((entry) => entry.apart <= RENEWAL_WINDOW_APART_MS)
          .toSorted((left, right) => left.apart - right.apart)[0]?.window === going;
      alerts.push({
        ...base,
        key: `${accountKey}|window:${going.id}`,
        periodEnd: going.resetsAt,
        kind: endsWithRenewal ? "renewal" : "window",
        windowId: going.id,
        windowResetsAt: going.resetsAt,
        windowTitle: going.title,
        leftPercent: going.leftPercent,
        ...(endsWithRenewal && renewsAt !== null ? { renewsAt } : {}),
      });
    }
    // A weekly or monthly limit used up: what is gone and when it comes back. A short
    // window refills within hours, and under an hour to the reset there is no news. While
    // an account-wide window is spent it speaks (the one back last), since a model
    // family's spent limit changes nothing then; otherwise a model family's does.
    const spentWindows = account.windows.filter(
      (window) =>
        window.spent === true &&
        window.long &&
        (window.scoped === true || window.accountWide !== false) &&
        window.resetsAt !== null &&
        window.resetsAt - now >= QUOTA_ALERT_MIN_TIME_TO_ACT_MS,
    );
    const spent = spentWindows.toSorted(
      (left, right) =>
        Number(left.scoped === true) - Number(right.scoped === true) ||
        (right.resetsAt ?? 0) - (left.resetsAt ?? 0),
    )[0];
    if (spent !== undefined && spent.resetsAt !== null) {
      alerts.push({
        ...base,
        key: `${accountKey}|spent:${spent.id}`,
        periodEnd: spent.resetsAt,
        kind: "spent",
        windowId: spent.id,
        windowResetsAt: spent.resetsAt,
        windowTitle: spent.title,
        leftPercent: 0,
        ...(spent.scoped === true ? { scoped: true } : {}),
        ...(spent.scoped !== true && account.stillRuns === true ? { stillRuns: true } : {}),
        ...(account.checkedAt != null ? { checkedAt: account.checkedAt } : {}),
      });
    }
  }
  for (const reset of earlyResets) {
    if (reset.endedAt > now || now - reset.endedAt > EARLY_RESET_NOTICE_MS) continue;
    // Signed out since, off-track, or only on a machine that is offline: no longer this person's news.
    const machines = machinesOf.get(reset.accountKey);
    if (machines === undefined) continue;
    alerts.push({
      key: `${reset.accountKey}|early:${reset.windowId}`,
      periodEnd: reset.endedAt,
      kind: "earlyReset",
      accountKey: reset.accountKey,
      driver: reset.driver,
      machines,
      windowTitle: reset.windowTitle,
    });
  }
  // Imminent losses come first, then spent limits, then early-reset news; within each,
  // higher-priority tracks come first, then what is about to be lost soonest.
  const isNews = (alert: QuotaAlert) =>
    alert.kind === "earlyReset" ? 2 : alert.kind === "spent" ? 1 : 0;
  const trackRank = (alert: QuotaAlert) =>
    trackPriorities?.get(alert.accountKey) ?? Number.MAX_SAFE_INTEGER;
  const timeRank = (alert: QuotaAlert) =>
    alert.kind === "earlyReset"
      ? trackPriorities !== undefined
        ? alert.periodEnd
        : Number.MAX_SAFE_INTEGER
      : (alert.expectedUntil ?? alert.periodEnd);
  // Two instances signed in to one subscription (Copilot and Copilot Enterprise on one
  // login) are one account: its line shows once, the first reading speaking.
  const seen = new Set<string>();
  const unique = alerts.filter((alert) => {
    if (seen.has(alert.key)) return false;
    seen.add(alert.key);
    return true;
  });
  return unique.sort(
    (left, right) =>
      isNews(left) - isNews(right) ||
      trackRank(left) - trackRank(right) ||
      timeRank(left) - timeRank(right) ||
      left.key.localeCompare(right.key),
  );
}

/**
 * Recorded period ends that a re-read has moved forward within the same
 * period: `{ key: newEnd }` to save, so the tolerance holds between reads and
 * small drifts cannot add up past it.
 */
export function driftedQuotaAlertPeriods(
  alerts: readonly QuotaAlert[],
  recorded: Readonly<Record<string, number>>,
): Record<string, number> {
  const moved: Record<string, number> = {};
  for (const alert of alerts) {
    for (const { key, periodEnd } of [alert, ...(alert.mergedKeys ?? [])]) {
      const end = recorded[key];
      if (end !== undefined && periodEnd > end && coversQuotaAlertPeriod(end, periodEnd)) {
        moved[key] = periodEnd;
      }
    }
  }
  return moved;
}

/**
 * The alerts not dismissed for their period. `dismissed` holds, per alert
 * key, the period end that was dismissed; a later period shows again, and a
 * re-read that moves the same period's end a little does not.
 */
export function visibleQuotaAlerts(
  alerts: readonly QuotaAlert[],
  dismissed: Readonly<Record<string, number>>,
): QuotaAlert[] {
  // A folded line stays hidden while any of its readings is dismissed for its period.
  return alerts.filter(
    (alert) =>
      !coversQuotaAlertPeriod(dismissed[alert.key], alert.periodEnd) &&
      !(alert.mergedKeys ?? []).some((folded) =>
        coversQuotaAlertPeriod(dismissed[folded.key], folded.periodEnd),
      ),
  );
}

/** Two resets within a minute are one: a rejection gives whole seconds, a read milliseconds. */
const SAME_RESET_MS = 60_000;

/** A balance read over an hour ago may have changed since: say when it was read. */
const STALE_READ_MS = 60 * 60_000;
const staleRead = (checkedAt: number | undefined, now: number): string =>
  checkedAt !== undefined && now - checkedAt > STALE_READ_MS
    ? ` (as read ${duration(now - checkedAt)} ago)`
    : "";

const duration = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
};

/**
 * Lines that are one account said twice, folded into one: the same login (`identityOf`
 * returns the same key, such as the provider, plan and lowercased email) with the same
 * kind and window. One Claude login read through the Claude driver on three machines and
 * an ACP agent on a fourth is one quota; two lines would read as two accounts. The later
 * period speaks (the safer "back in"), the machines of both are named, and the folded
 * keys ride along so one dismissal clears both. A line with no identity key never folds.
 */
export function mergeSameAccountAlerts(
  alerts: readonly QuotaAlert[],
  identityOf: (alert: QuotaAlert) => string | null,
): QuotaAlert[] {
  const groups = new Map<string, QuotaAlert[]>();
  const order: Array<QuotaAlert | string> = [];
  for (const alert of alerts) {
    const identity = identityOf(alert);
    if (identity === null) {
      order.push(alert);
      continue;
    }
    const group = [identity, alert.kind, alert.windowTitle ?? "", alert.scoped === true].join("|");
    const members = groups.get(group);
    if (members === undefined) {
      groups.set(group, [alert]);
      order.push(group);
    } else members.push(alert);
  }
  return order.map((entry) => {
    if (typeof entry !== "string") return entry;
    const members = groups.get(entry)!;
    if (members.length === 1) return members[0]!;
    // The later period speaks, its reading whole (key, account, driver and period stay
    // together). Every other reading keeps its own key and period, so a dismissal, a
    // drift or a sent notification of any of them is checked against its own period.
    const latest = members.reduce((best, alert) =>
      alert.periodEnd > best.periodEnd ||
      (alert.periodEnd === best.periodEnd && alert.key < best.key)
        ? alert
        : best,
    );
    // The newest reading says how old the line is.
    const readAt = Math.max(...members.map((alert) => alert.checkedAt ?? -Infinity));
    return {
      ...latest,
      ...(Number.isFinite(readAt) ? { checkedAt: readAt } : {}),
      machines: [...new Set(members.flatMap((alert) => alert.machines))],
      mergedKeys: members
        .filter((alert) => alert !== latest)
        .map((alert) => ({
          key: alert.key,
          periodEnd: alert.periodEnd,
          accountKey: alert.accountKey,
        })),
    };
  });
}

/** Every account key a line speaks for, folded ones included. */
export const quotaAlertAccountKeys = (alert: QuotaAlert): readonly string[] => [
  alert.accountKey,
  ...(alert.mergedKeys ?? []).map((folded) => folded.accountKey),
];

/** Every key and period a dismissal of these lines records, folded ones included. */
export function quotaAlertDismissals(alerts: readonly QuotaAlert[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const alert of alerts) {
    out[alert.key] = alert.periodEnd;
    for (const folded of alert.mergedKeys ?? []) out[folded.key] = folded.periodEnd;
  }
  return out;
}

/**
 * Who the line is about: "Claude Ultra · an••••ov@gmail.com on m4, m5 and mini". The
 * identity names the account (masked; see `accountIdentity`), so two lines on one plan
 * always read apart; without one the plan alone stands, as before. An identity that is
 * already the machine ("account on win") is not followed by the machines again.
 */
export function quotaAlertSubject(
  alert: Pick<QuotaAlert, "machines">,
  label: string,
  identity?: Pick<AccountIdentity, "text" | "kind"> | null,
): string {
  const head = identity?.text ? `${label} · ${identity.text}` : label;
  if (identity?.kind === "machine" || alert.machines.length === 0) return head;
  return `${head} on ${machineList(alert.machines)}`;
}

/**
 * The alert in one sentence, with the subscription and its account already named:
 * "Codex Pro · an••••ov@gmail.com on m4: 62% of its weekly quota resets in 9 h".
 */
export function describeQuotaAlert(
  alert: QuotaAlert,
  label: string,
  now: number,
  identity?: Pick<AccountIdentity, "text" | "kind"> | null,
): string {
  const where = quotaAlertSubject(alert, label, identity);
  const window = (alert.windowTitle ?? "").toLowerCase();
  const left = Math.round(alert.leftPercent ?? 0);
  const inTime = duration(alert.periodEnd - now);
  switch (alert.kind) {
    case "window":
      return `${where}: ${left}% of its ${window} quota resets in ${inTime}`;
    case "bankedReset":
      return `${where}: ${
        alert.count === 1
          ? "1 banked reset on this account, expiring"
          : `${alert.count} banked resets on this account, the next expiring`
      } in ${inTime}${staleRead(alert.checkedAt, now)}`;
    case "renewal":
      return `${where}: renews in ${duration((alert.renewsAt ?? alert.periodEnd) - now)} with ${left}% of its ${window} quota unused`;
    case "earlyReset":
      return `${where} reset early: ${window} back to 100%`;
    case "spent": {
      // "Fable weekly" keeps its model name; "Weekly" reads mid-sentence; requests are
      // their own noun ("premium requests used up").
      const title = alert.windowTitle ?? "";
      const named = alert.scoped === true ? title : title.charAt(0).toLowerCase() + title.slice(1);
      const what = /requests$/i.test(named) ? named : `${named} limit`;
      return `${where}: ${what} used up, back in ${inTime}${
        alert.stillRuns === true ? "; included models still run" : ""
      }${staleRead(alert.checkedAt, now)}`;
    }
    case "expectedReset":
      return `${quotaAlertSubject({ machines: [] }, label, identity)} reset expected today: ${left}% left${
        alert.machines.length === 0 || identity?.kind === "machine"
          ? ""
          : ` on ${machineList(alert.machines)}`
      } will be replaced`;
  }
}

/**
 * Spent lines a newer period of the same login has answered (1755): another
 * online reading, under another account key (another driver or machine), whose
 * same window has room and resets over a minute after the spent one does, so a
 * reset (early, banked or the period's own) started it over. A machine that keeps
 * republishing an old snapshot then no longer says "used up" over a fresh read.
 * A reading's `checkedAt` alone proves nothing: the server stamps it on sparse
 * updates that carry old windows along. `foldKeyOf` names the login an account
 * key belongs to, or null when unknown.
 */
export function dropSupersededSpentAlerts(
  alerts: readonly QuotaAlert[],
  accounts: readonly QuotaAlertAccount[],
  foldKeyOf: (accountKey: string) => string | null,
): QuotaAlert[] {
  return alerts.filter((alert) => {
    if (alert.kind !== "spent" || alert.windowResetsAt === undefined) return true;
    const login = foldKeyOf(alert.accountKey);
    if (login === null) return true;
    const spentUntil = alert.windowResetsAt;
    return !accounts.some(
      (account) =>
        !account.offline &&
        account.accountKey !== null &&
        account.accountKey !== alert.accountKey &&
        foldKeyOf(account.accountKey) === login &&
        account.windows.some(
          (window) =>
            (window.id === alert.windowId || window.title === alert.windowTitle) &&
            (window.scoped === true) === (alert.scoped === true) &&
            window.spent !== true &&
            window.resetsAt !== null &&
            window.resetsAt - spentUntil > SAME_RESET_MS,
        ),
    );
  });
}

/** One subscription's lines, in the order the first of them came. */
export interface QuotaAlertGroup {
  readonly key: string;
  readonly alerts: readonly QuotaAlert[];
}

/**
 * The lines grouped by subscription (1755), so each can be dismissed on its
 * own. `subscriptionOf` names the subscription a line is about; a line it
 * cannot name stands alone under its account key.
 */
export function groupQuotaAlertsBySubscription(
  alerts: readonly QuotaAlert[],
  subscriptionOf: (alert: QuotaAlert) => string | null,
): QuotaAlertGroup[] {
  const groups = new Map<string, QuotaAlert[]>();
  for (const alert of alerts) {
    const key = subscriptionOf(alert) ?? `account|${alert.accountKey}`;
    const members = groups.get(key);
    if (members === undefined) groups.set(key, [alert]);
    else members.push(alert);
  }
  return [...groups].map(([key, members]) => ({ key, alerts: members }));
}
