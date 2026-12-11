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
 *    limit, ordinary usage refused) is `spent` whatever the percents say, as
 *    `canTakeTurn` refuses the turn.
 * 3. A DeepSeek balance gives `balance`.
 * 4. An `unavailable` marker: `unsupported` is `not-reported` (`per-token`
 *    for a per-token sign-in, else `sign-in-type`); anything else is
 *    `check-failed`.
 * 5. A per-token sign-in with nothing read is `not-reported` / `per-token`.
 * 6. Windows that all reset or match nothing are a stale read: `not-read`
 *    with the read's time. An on-demand reader (Antigravity) with no windows,
 *    or a provider not ready yet, is `not-read` with no time: a read can
 *    still arrive.
 * 7. Anything else installed and ready will never report: `not-reported` /
 *    `no-reader` (ACP agents, Muse with no allowance, Copilot unlimited).
 *
 * Built on the lower helpers only: modelTrackRules imports this file.
 *
 * @module providerUsageReading
 */
import {
  isGitHubCopilotIcon,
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
  let best: { scope: string; windows: Window[]; used: number } | null = null;
  for (const [scope, group] of groups) {
    const used = Math.max(...group.map((window) => window.usedPercent));
    const better =
      best === null ||
      (used < 100 && best.used >= 100) ||
      (used < 100 === best.used < 100 && used > best.used);
    if (better) best = { scope, windows: group, used };
  }
  return best;
}

/** Copilot with its premium requests spent still runs included models (copilotUsageLimits). */
const stillRunsIncluded = (provider: ServerProvider) =>
  provider.usageLimits?.ordinaryUsageAllowed === true &&
  isGitHubCopilotIcon(null, provider.iconUrl);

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
    if (model) return null;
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

function linkFor(provider: ServerProvider, perToken: boolean): ProviderUsageReadingLink | null {
  const external = provider.usageLimits?.externalUsage;
  if (external) return { url: external.url, label: external.label };
  const copilotIcon = isGitHubCopilotIcon(null, provider.iconUrl);
  const link = providerUsageLink({
    driver: provider.driver,
    agentId: copilotIcon ? "github-copilot" : null,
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
  // A native denial outranks percents under 100 and a spent model group, as
  // canTakeTurn does: the whole source is refused.
  if (usageDeniesTurn(provider, model)) {
    return {
      kind: "spent",
      resetsAt: usageResetAt(provider, 100, nowMs, model),
      stillRuns: false,
      unit: null,
      scope: null,
    };
  }
  if (fromWindows !== null) return fromWindows;
  const limits = provider.usageLimits;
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
  if (limits !== undefined && limits.windows.length > 0) {
    const readAt = Date.parse(limits.nativeAllowanceObservedAt ?? limits.checkedAt);
    return { kind: "not-read", readAt: Number.isFinite(readAt) ? readAt : null };
  }
  if (readsUsageOnDemand(provider) || !provider.installed || provider.status !== "ready")
    return { kind: "not-read", readAt: null };
  return { kind: "not-reported", why: "no-reader", link: linkFor(provider, false), message: null };
}
