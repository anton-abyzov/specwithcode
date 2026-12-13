/**
 * Sign-ins the usage-limit recovery sweep sees on this machine's provider
 * instances (1684).
 *
 * A stop that names no reset time is tried again on the clock alone. Signing
 * an instance in again is the person's own act and the likeliest moment its
 * limit is gone, so the sweep notes it and tries the threads stopped there at
 * once. Two things count: an instance read signed out and then signed in, and
 * a signed-in instance whose account identity changed. A check that failed
 * and recovered ("unknown", then signed in) and the first read after a server
 * start are no sign-in, so a flapping status check never starts a turn.
 *
 * @module orchestration-v2/signInWatch
 */
import type { ServerProvider } from "@specweave-studio/contracts";

import { LIMIT_STOP_CHAIN_WINDOW_MS, limitRearmDelayMs } from "./usageLimitRecovery.ts";

/** What the sweep last saw of one instance's sign-in. */
export interface SignInObservation {
  /** The last definite answer; a failed check leaves it as it was. */
  readonly state: "in" | "out" | "unknown";
  /** The signed-in account, as far as the instance names one. Never shown or stored. */
  readonly identity: string | null;
  /** The `accountChangedAt` the instance last published (epoch ms), or null. */
  readonly accountChangedMs: number | null;
  /** When the sweep last saw this instance sign in (epoch ms), or null. */
  readonly signedInAt: number | null;
}

const identityOf = (provider: ServerProvider): string | null =>
  provider.usageLimits?.subscriptionKey ??
  provider.usageLimits?.quotaPoolId ??
  provider.auth.email?.trim().toLowerCase() ??
  provider.auth.login?.trim().toLowerCase() ??
  null;

const stateOf = (provider: ServerProvider): SignInObservation["state"] => {
  if (provider.auth.status === "unauthenticated") return "out";
  return provider.enabled && provider.installed && provider.auth.status === "authenticated"
    ? "in"
    : "unknown";
};

/**
 * Folds the instances as they read now into what was seen before. An
 * instance seen for the first time only sets the baseline.
 */
export function observeSignIns(
  previous: ReadonlyMap<string, SignInObservation>,
  providers: ReadonlyArray<ServerProvider>,
  nowMs: number,
): ReadonlyMap<string, SignInObservation> {
  const next = new Map<string, SignInObservation>();
  for (const provider of providers) {
    const key = String(provider.instanceId);
    const before = previous.get(key);
    const state = stateOf(provider);
    const identity = identityOf(provider);
    const changedMs = Date.parse(provider.usageLimits?.accountChangedAt ?? "");
    const accountChangedMs = Number.isFinite(changedMs) ? changedMs : null;
    if (before === undefined) {
      next.set(key, { state, identity, accountChangedMs, signedInAt: null });
      continue;
    }
    if (state === "unknown") {
      next.set(key, before);
      continue;
    }
    if (state === "out") {
      next.set(key, { ...before, state });
      continue;
    }
    const signedIn =
      before.state === "out" ||
      (identity !== null && before.identity !== null && identity !== before.identity) ||
      (accountChangedMs !== null &&
        (before.accountChangedMs === null || accountChangedMs > before.accountChangedMs) &&
        // A stamp first read while the instance was never seen signed in is the baseline.
        before.state === "in");
    next.set(key, {
      state,
      identity: identity ?? before.identity,
      accountChangedMs: accountChangedMs ?? before.accountChangedMs,
      signedInAt: signedIn ? nowMs : before.signedInAt,
    });
  }
  return next;
}

/** Sign-in retries of one thread inside `LIMIT_STOP_CHAIN_WINDOW_MS`, at most. */
export const SIGN_IN_RETRY_MAX = 3;

/** The retries that still count at `nowMs`. */
export function recentSignInRetries(
  retries: ReadonlyArray<number>,
  nowMs: number,
): ReadonlyArray<number> {
  return retries.filter((at) => nowMs - at >= 0 && nowMs - at < LIMIT_STOP_CHAIN_WINDOW_MS);
}

/**
 * Whether one more sign-in retry may go out for a thread whose earlier ones
 * went out at `retries`: at most `SIGN_IN_RETRY_MAX` in the window, and
 * further apart each time (5, then 20 minutes), like the re-arms.
 */
export function signInRetryAllowed(retries: ReadonlyArray<number>, nowMs: number): boolean {
  const recent = recentSignInRetries(retries, nowMs);
  if (recent.length === 0) return true;
  if (recent.length >= SIGN_IN_RETRY_MAX) return false;
  return nowMs - Math.max(...recent) >= limitRearmDelayMs(recent.length - 1);
}
