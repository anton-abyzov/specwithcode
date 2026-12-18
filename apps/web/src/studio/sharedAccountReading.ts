/**
 * The same subscription account read somewhere else. A machine whose own
 * sign-in can't read usage (managed Codex, Copilot without the GitHub CLI
 * sign-in) still shares its quota with every other sign-in to that account,
 * and the Usage page already pools those reads by account. The composer chip
 * borrows the freshest of them, so it shows what the Usage page shows.
 *
 * Only an exact account match counts: the same driver and the same email or
 * credential, and for ACP registry agents also the same agent, because one
 * email can sign in to Copilot and Gemini alike.
 *
 * @module sharedAccountReading
 */
import {
  isProviderAvailable,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import {
  limitAccountKey,
  limitsNotice,
  type LimitPresentations,
} from "@specweave-studio/shared/usageLimits";

import {
  modelAvailability,
  type ModelAvailability,
  type ModelAvailabilityInput,
} from "./modelAvailability";

export interface SharedAccountReading {
  readonly limits: ServerProviderUsageLimits;
  /** Where it was read: a machine's name, or a usage hub's label. */
  readonly readOn: string;
}

/** The kinds a chip can't draw a reading from; a not-signed-in instance has no account. */
export function needsSharedReading(state: ModelAvailability): boolean {
  return (
    state.kind === "unreported" || (state.kind === "unknown" && state.reason !== "notSignedIn")
  );
}

const ACP_REGISTRY = "acpRegistry";

function readable(
  limits: ServerProviderUsageLimits | undefined,
): limits is ServerProviderUsageLimits {
  return limits !== undefined && limits.windows.length > 0 && limitsNotice(limits) === null;
}

/**
 * The freshest reading of `provider`'s account on any other instance or hub,
 * or null when nothing else reads that account. `self` is where the chip's
 * own instance runs, which never counts as a reading of itself.
 */
export function sharedAccountReading(
  provider: ServerProvider | undefined,
  self: { readonly environmentId: string; readonly instanceId: ProviderInstanceId },
  presentations: LimitPresentations,
  machineName?: (environmentId: EnvironmentId, hostLabel: string) => string,
): SharedAccountReading | null {
  if (!provider || provider.auth.status !== "authenticated") return null;
  // An open model bills its own vendor: it never borrows or lends a subscription reading.
  if (provider.openModelPreset) return null;
  const key = limitAccountKey(provider.driver, provider.auth.email, provider.usageLimits);
  if (key === null) return null;
  const acp = provider.driver === ACP_REGISTRY;
  // An ACP agent is told apart only by its registry icon; without one, no match is safe.
  if (acp && !provider.iconUrl) return null;
  let best: SharedAccountReading | null = null;
  const consider = (limits: ServerProviderUsageLimits, readOn: string) => {
    if (best === null || Date.parse(limits.checkedAt) > Date.parse(best.limits.checkedAt)) {
      best = { limits, readOn };
    }
  };
  for (const [environmentId, presentation] of presentations) {
    const label =
      machineName?.(environmentId, presentation.entry.target.label) ??
      presentation.entry.target.label;
    for (const other of presentation.serverConfig?.providers ?? []) {
      if (environmentId === self.environmentId && other.instanceId === self.instanceId) continue;
      if (other.driver !== provider.driver || other.openModelPreset) continue;
      if (acp && other.iconUrl !== provider.iconUrl) continue;
      if (!other.enabled || !other.installed || !isProviderAvailable(other)) continue;
      if (other.auth.status !== "authenticated") continue;
      if (!readable(other.usageLimits)) continue;
      if (limitAccountKey(other.driver, other.auth.email, other.usageLimits) !== key) continue;
      consider(other.usageLimits, label);
    }
    // Hub accounts carry no agent identity, so ACP agents never borrow from them.
    if (acp) continue;
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      for (const account of source.accounts) {
        if (account.driver !== provider.driver || !readable(account.usageLimits)) continue;
        if (limitAccountKey(account.driver, account.email, account.usageLimits) !== key) continue;
        consider(account.usageLimits, source.label);
      }
    }
  }
  return best;
}

/** A stable identity for a reading, so an unchanged one keeps its object. */
export function sharedReadingSignature(reading: SharedAccountReading | null): string {
  return reading === null
    ? ""
    : `${reading.readOn}\u0000${reading.limits.checkedAt}\u0000${reading.limits.nativeAllowanceObservedAt ?? ""}\u0000${reading.limits.windows
        .map((window) => `${window.id}:${window.usedPercent}:${window.resetsAt ?? ""}`)
        .join(",")}`;
}

/**
 * The chip's state: its own when that says anything, else what the shared
 * reading says, marked with where it was read. A shared reading that says
 * nothing either (a switched account on that machine) leaves the own state.
 */
export function withSharedReading(
  own: ModelAvailability,
  input: ModelAvailabilityInput,
  shared: SharedAccountReading | null,
): ModelAvailability {
  if (shared === null || input.provider === undefined || !needsSharedReading(own)) return own;
  const state = modelAvailability({
    ...input,
    provider: { ...input.provider, usageLimits: shared.limits },
    // That account's switch history is the other machine's; this client saw none of it.
    previousAccountReadAt: null,
  });
  switch (state.kind) {
    // A limit that reset since that machine's read says nothing here, and this
    // machine can't read it again: the unknown ring is the honest answer.
    case "stale":
      return state.resetSinceRead && !state.wasExhausted
        ? own
        : { ...state, readOn: shared.readOn };
    case "room":
    case "exhausted":
    case "denied":
      return { ...state, readOn: shared.readOn };
    default:
      return own;
  }
}
