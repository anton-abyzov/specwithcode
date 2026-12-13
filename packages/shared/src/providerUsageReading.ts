/**
 * One reading of a provider's usage, for every surface that words it: the
 * provider cards in Settings > Models and the Tracks chip render this same
 * value, so they never disagree on room, a spent limit or the reset time.
 *
 * Precedence, first match wins:
 * 1. Live windows that apply give `room`, or `spent` at 100%. This holds
 *    whatever the sign-in state and beside an `unavailable` marker: a failed
 *    probe keeps the last good bars, and an agent that cannot prove sign-in
 *    still published a real read.
 * 2. A native denial (`usageDeniesTurn`: a spend control, a reached rate
 *    limit, ordinary usage refused) on an installed, enabled, ready provider
 *    is `spent` whatever the percents say, as `canTakeTurn` refuses the turn;
 *    its reset is the spent windows' or else `nativeDenialResetsAt`. A denial
 *    whose reset has passed with nothing newer read is a stale `not-read`.
 * 3. A DeepSeek balance gives `balance`.
 * 4. An `unavailable` marker: `unsupported` is `not-reported` (`per-token`
 *    for a per-token sign-in, else `sign-in-type`); anything else is
 *    `check-failed`.
 * 5. A per-token sign-in with nothing read is `not-reported` / `per-token`.
 * 6. Windows that all reset or match nothing are a stale read: `not-read`
 *    with the read's time. An on-demand reader (Antigravity) with no windows,
 *    a provider not ready yet or one signed out, is `not-read` with no time:
 *    a read can still arrive.
 * 7. Anything else installed and ready will never report: `not-reported` /
 *    `no-reader` (ACP agents, Muse with no allowance, Copilot unlimited).
 *
 * Built on the lower helpers only: modelTrackRules imports this file.
 *
 * @module providerUsageReading
 */
import {
  isGitHubCopilotIcon,
  officialAcpRegistryIconUrlForAgentId,
  isPaidModelBilling,
  providerModelBilling,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import {
  fallbackUsageMaxAgeMs,
  isGeminiSpendProvider,
  isPerTokenProvider,
  ON_DEMAND_USAGE_MAX_AGE_MS,
  providerUsedPercent,
  usageDeniesTurn,
  usageResetAt,
} from "./providerFallback.ts";
import { providerUsageLink } from "./providerUsageLinks.ts";
import { isLiveWindow, windowAppliesToModel, windowModelScope } from "./usageWindows.ts";

/** What a window's percent counts, when the provider reports amounts. */
export interface ProviderUsageAmounts {
  readonly used: number;
  readonly limit: number;
  readonly unit: string;
}

/** A page of the vendor's where a person reads their usage. */
export interface ProviderUsageReadingLink {
  readonly url: string;
  readonly label: string;
}

export type ProviderUsageReading =
  /** Room left in the tightest live window that applies. */
  | {
      readonly kind: "room";
      readonly leftPercent: number;
      readonly usedPercent: number;
      /** Reset of the window that sets the percent, in ms. */
      readonly resetsAt: number | null;
      /** The model group the percent came from, when no account-wide window reports. */
      readonly scope: string | null;
      readonly amounts: ProviderUsageAmounts | null;
    }
  /** A window that applies is used up. */
  | {
      readonly kind: "spent";
      /** When every spent window has reset (`usageResetAt`), in ms; null when one gives no time. */
      readonly resetsAt: number | null;
      /**
       * Copilot still takes ordinary turns on its included models. Only
       * Copilot: other drivers' `ordinaryUsageAllowed` has no included models.
       */
      readonly stillRuns: boolean;
      readonly unit: string | null;
      readonly scope: string | null;
    }
  /** Money on a per-token account, with no percent and no reset (DeepSeek). */
  | {
      readonly kind: "balance";
      readonly balances: ReadonlyArray<{ readonly currency: string; readonly total: string }>;
      readonly available: boolean;
    }
  /** Nothing will ever arrive for this sign-in or agent. */
  | {
      readonly kind: "not-reported";
      readonly why: "per-token" | "sign-in-type" | "no-reader";
      readonly link: ProviderUsageReadingLink | null;
      /** The reader's own explanation, for `sign-in-type`. */
      readonly message: string | null;
    }
  /** The last check failed. */
  | { readonly kind: "check-failed"; readonly message: string | null }
  /** No usable read yet; one can still arrive. `readAt` is a stale read's time. */
  | { readonly kind: "not-read"; readonly readAt: number | null };

type Window = ServerProviderUsageWindow;

/**
 * Drivers whose usage is read only on demand (Antigravity's `/usage`). The set
 * in providerFallback is private; its longer reading age is what marks it.
 */
export function readsUsageOnDemand(provider: ServerProvider): boolean {
  return fallbackUsageMaxAgeMs(provider) === ON_DEMAND_USAGE_MAX_AGE_MS;
}

/** Gemini CLI's Google sign-ins: a licensed seat, not a per-token Cloud project. */
const GOOGLE_LOGIN_AUTH_TYPES: ReadonlySet<string> = new Set(["oauth-personal", "oauth-business"]);

/**
 * Billed per token, as Tracks' `sourceHold` decides it, except a Gemini CLI
 * on a Google sign-in, which is held by its name but has no per-token bill.
 */
function billsPerToken(provider: ServerProvider, model: string | null | undefined): boolean {
  const paidModel = isPaidModelBilling(providerModelBilling(provider, model ?? undefined));
  const googleLogin =
    !paidModel &&
    provider.auth.apiKeyBilling !== true &&
    GOOGLE_LOGIN_AUTH_TYPES.has(provider.auth.type ?? "") &&
    isGeminiSpendProvider(provider);
  if (googleLogin) return false;
  return isPerTokenProvider(provider) || paidModel;
}

/**
 * Whether `provider` bills per token, account-wide: the same rule the reading
 * uses, so a card marks it whatever its usage says (room, spent, a failed read).
 */
export function providerBillsPerToken(provider: ServerProvider): boolean {
  return billsPerToken(provider, undefined);
}

/** Amounts only when all three are sound, as the Usage page shows them. */
function amountsOf(window: Window): ProviderUsageAmounts | null {
  const { used, limit } = window;
  const unit = typeof window.unit === "string" ? window.unit.trim() : "";
  const sound = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (!sound(used) || !sound(limit) || unit.length < 1 || unit.length > 24) return null;
  return { used, limit, unit };
}

const resetMs = (window: Window): number | null => {
  const at = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  return Number.isFinite(at) ? at : null;
};

/** The window that sets the percent: the fullest, and of equals the one that resets last. */
function tightest(windows: ReadonlyArray<Window>): Window | null {
  let best: Window | null = null;
  for (const window of windows) {
    if (best === null || window.usedPercent > best.usedPercent) {
      best = window;
      continue;
    }
    if (window.usedPercent === best.usedPercent) {
      const a = resetMs(window) ?? Number.POSITIVE_INFINITY;
      const b = resetMs(best) ?? Number.POSITIVE_INFINITY;
      if (a > b) best = window;
    }
  }
  return best;
}

/** `usageResetAt` at 100% over a chosen set of windows (a model group). */
function spentResetAt(windows: ReadonlyArray<Window>): number | null {
  let latest: number | null = null;
  for (const window of windows) {
    if (window.usedPercent < 100) continue;
    const at = resetMs(window);
    if (at === null) return null;
    latest = latest === null ? at : Math.max(latest, at);
  }
  return latest;
}

/**
 * With no model and no live account-wide window, the tightest live model
 * group that still has room: Antigravity reports only per-group windows, and
 * one spent group does not stop the source (`sourceStatus` stays ready), so
 * the card shows room while any group has it. Only when every group is spent
 * does the tightest spent one stand in.
 */
function tightestScopedGroup(
  windows: ReadonlyArray<Window>,
  nowMs: number,
): { readonly scope: string; readonly windows: ReadonlyArray<Window> } | null {
  const groups = new Map<string, Window[]>();
  for (const window of windows) {
    if (!isLiveWindow(window, nowMs) || windowAppliesToModel(window, null)) continue;
    const scope = windowModelScope(window) ?? window.label;
    const group = groups.get(scope);
    if (group) group.push(window);
    else groups.set(scope, [window]);
  }
  let best: { scope: string; windows: Window[]; used: number; resetsAt: number } | null = null;
  for (const [scope, group] of groups) {
    const used = Math.max(...group.map((window) => window.usedPercent));
    const room = used < 100;
    // A group's reset: when its last spent window resets (spent), or when its
    // binding window resets (room); unknown sorts as never.
    const resetsAt =
      (room ? resetMs(tightest(group)!) : spentResetAt(group)) ?? Number.POSITIVE_INFINITY;
    let better: boolean;
    if (best === null) better = true;
    else if (room !== best.used < 100) better = room;
    else if (used !== best.used) better = used > best.used;
    // Ties: with room the group that resets last binds, as `tightest` does;
    // all spent, the one that resets first is when the source runs again.
    else if (resetsAt !== best.resetsAt)
      better = room ? resetsAt > best.resetsAt : resetsAt < best.resetsAt;
    else better = scope < best.scope;
    if (better) best = { scope, windows: group, used, resetsAt };
  }
  return best;
}

/** Copilot's own window ids (copilotUsageLimits): no other driver publishes them. */
const COPILOT_WINDOW_IDS: ReadonlySet<string> = new Set(["premium_interactions", "chat"]);

/**
 * Whether the snapshot is GitHub Copilot's, read from what its usage reader
 * writes before the icon: a local wrapper command or an older server carries
 * no icon, yet its read still says `copilot:` or names Copilot's windows.
 */
function isCopilotSnapshot(provider: ServerProvider): boolean {
  const limits = provider.usageLimits;
  if (limits?.subscriptionKey?.startsWith("copilot:")) return true;
  if (
    provider.driver === "acpRegistry" &&
    (limits?.windows ?? []).some((window) => COPILOT_WINDOW_IDS.has(window.id))
  )
    return true;
  return isGitHubCopilotIcon(null, provider.iconUrl);
}

/** Copilot with its premium requests spent still runs included models (copilotUsageLimits). */
const stillRunsIncluded = (provider: ServerProvider) =>
  provider.usageLimits?.ordinaryUsageAllowed === true && isCopilotSnapshot(provider);

function windowsReading(
  provider: ServerProvider,
  nowMs: number,
  model: string | null | undefined,
): ProviderUsageReading | null {
  const limits = provider.usageLimits;
  const all = limits?.windows ?? [];
  const applying = all.filter(
    (window) => isLiveWindow(window, nowMs) && windowAppliesToModel(window, model),
  );
  let chosen: ReadonlyArray<Window> = applying;
  let scope: string | null = null;
  if (applying.length === 0) {
    // A provider with any account-wide window, live or reset, is read from
    // those alone: reset ones are a stale read, never a model group's room.
    if (model || all.some((window) => windowAppliesToModel(window, null))) return null;
    const group = tightestScopedGroup(all, nowMs);
    if (group === null) return null;
    chosen = group.windows;
    scope = group.scope;
  }
  const binding = tightest(chosen);
  if (binding === null) return null;
  const usedPercent =
    scope === null
      ? (providerUsedPercent(provider, nowMs, model) ?? binding.usedPercent)
      : binding.usedPercent;
  if (usedPercent >= 100) {
    return {
      kind: "spent",
      resetsAt: scope === null ? usageResetAt(provider, 100, nowMs, model) : spentResetAt(chosen),
      stillRuns: stillRunsIncluded(provider),
      unit: amountsOf(binding)?.unit ?? null,
      scope,
    };
  }
  return {
    kind: "room",
    leftPercent: Math.round(100 - Math.max(0, Math.min(100, usedPercent))),
    usedPercent,
    resetsAt: resetMs(binding),
    scope,
    amounts: amountsOf(binding),
  };
}

const msOf = (iso: string | undefined): number | null => {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isFinite(at) ? at : null;
};

/** The time of the last read, for a stale `not-read`. */
const readAtOf = (limits: ServerProvider["usageLimits"]): number | null =>
  limits === undefined ? null : msOf(limits.nativeAllowanceObservedAt ?? limits.checkedAt);

/**
 * A native denial (`usageDeniesTurn`) as the card reads it: `none` when the
 * provider is off, not installed or not ready (its own state is what stands
 * in the way), `stale` when the reset it named has passed, or every spent
 * window it rested on has reset with nothing newer read, else `live`.
 */
function denialOf(
  provider: ServerProvider,
  nowMs: number,
  model: string | null | undefined,
): "none" | "live" | "stale" {
  if (!provider.installed || !provider.enabled || provider.status !== "ready") return "none";
  if (!usageDeniesTurn(provider, model)) return "none";
  const limits = provider.usageLimits;
  // A spend control is an account setting with no reset: it holds until read again.
  if (limits?.spendControlReached === true) return "live";
  const deniedUntil = msOf(limits?.nativeDenialResetsAt);
  if (deniedUntil !== null) return deniedUntil > nowMs ? "live" : "stale";
  const spent = (limits?.windows ?? []).filter((window) => window.usedPercent >= 100);
  if (spent.length > 0 && !spent.some((window) => isLiveWindow(window, nowMs))) return "stale";
  return "live";
}

function linkFor(provider: ServerProvider, perToken: boolean): ProviderUsageReadingLink | null {
  const external = provider.usageLimits?.externalUsage;
  if (external) return { url: external.url, label: external.label };
  const copilotIcon = isGitHubCopilotIcon(null, provider.iconUrl);
  const link = providerUsageLink({
    driver: provider.driver,
    agentId: copilotIcon
      ? "github-copilot"
      : provider.iconUrl === officialAcpRegistryIconUrlForAgentId("devin")
        ? "devin"
        : null,
    label: provider.displayName ?? provider.instanceId,
    subscription: !perToken,
  });
  return link ? { url: link.url, label: link.label } : null;
}

/**
 * The usage reading for `provider`, on `model` when named. With no model the
 * account-wide windows decide, as `providerUsedPercent` does; only when none
 * is live does the tightest model group stand in, with its name as `scope`.
 * Expired windows never count. See the module comment for precedence.
 */
export function providerUsageReading(
  provider: ServerProvider,
  nowMs: number,
  model?: string | null,
): ProviderUsageReading {
  const fromWindows = windowsReading(provider, nowMs, model);
  if (fromWindows?.kind === "spent" && fromWindows.scope === null) return fromWindows;
  const limits = provider.usageLimits;
  // A native denial outranks percents under 100 and a spent model group, as
  // canTakeTurn does: the whole source is refused. Only on a provider that
  // could otherwise run, and only while the denial is current.
  const denial = denialOf(provider, nowMs, model);
  if (denial === "live") {
    const deniedUntil = msOf(limits?.nativeDenialResetsAt);
    return {
      kind: "spent",
      resetsAt:
        usageResetAt(provider, 100, nowMs, model) ??
        (deniedUntil !== null && deniedUntil > nowMs ? deniedUntil : null),
      stillRuns: false,
      unit: null,
      scope: null,
    };
  }
  if (fromWindows !== null) return fromWindows;
  if (denial === "stale") return { kind: "not-read", readAt: readAtOf(limits) };
  const perToken = billsPerToken(provider, model);
  if (limits?.deepSeekBalance) {
    return {
      kind: "balance",
      balances: limits.deepSeekBalance.balances.map(({ currency, total }) => ({
        currency,
        total,
      })),
      available: limits.deepSeekBalance.isAvailable,
    };
  }
  if (limits?.unavailable) {
    if (limits.unavailable.reason !== "unsupported")
      return { kind: "check-failed", message: limits.unavailable.message ?? null };
    return {
      kind: "not-reported",
      why: perToken ? "per-token" : "sign-in-type",
      link: linkFor(provider, perToken),
      message: limits.unavailable.message ?? null,
    };
  }
  if (perToken)
    return { kind: "not-reported", why: "per-token", link: linkFor(provider, true), message: null };
  if (limits !== undefined && limits.windows.length > 0)
    return { kind: "not-read", readAt: readAtOf(limits) };
  if (
    readsUsageOnDemand(provider) ||
    !provider.installed ||
    provider.status !== "ready" ||
    provider.auth.status === "unauthenticated"
  )
    return { kind: "not-read", readAt: null };
  return { kind: "not-reported", why: "no-reader", link: linkFor(provider, false), message: null };
}
