import { ProviderInstanceId, type ServerProvider } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { provider } from "../studio/fixtures.ts";
import {
  observeSignIns,
  recentSignInRetries,
  signInRetryAllowed,
  SIGN_IN_RETRY_MAX,
  type SignInObservation,
} from "./signInWatch.ts";

/** 1684: what the recovery sweep counts as a sign-in on an instance. */
const MIN = 60_000;
const claudeId = ProviderInstanceId.make("claudeAgent");

const read = (
  options: {
    readonly status?: ServerProvider["auth"]["status"];
    readonly email?: string;
    readonly changed?: string;
    readonly enabled?: boolean;
    readonly pool?: string;
  } = {},
): ServerProvider => {
  const base = provider(claudeId, "claudeAgent", 0);
  return {
    ...base,
    enabled: options.enabled ?? true,
    installed: true,
    auth: {
      ...base.auth,
      status: options.status ?? "authenticated",
      ...(options.email === undefined ? {} : { email: options.email }),
    },
    usageLimits: {
      checkedAt: base.checkedAt,
      windows: [],
      ...(options.pool === undefined ? {} : { quotaPoolId: options.pool }),
      ...(options.changed === undefined ? {} : { accountChangedAt: options.changed }),
    },
  } as ServerProvider;
};

/** Folds the reads one per minute and returns when a sign-in was last seen. */
const seen = (...reads: ReadonlyArray<ServerProvider>) => {
  let state: ReadonlyMap<string, SignInObservation> = new Map();
  reads.forEach((entry, index) => {
    state = observeSignIns(state, [entry], (index + 1) * MIN);
  });
  return state.get(String(claudeId))?.signedInAt ?? null;
};

describe("sign-ins the recovery sweep sees (1684)", () => {
  it("counts signed out, then signed in", () => {
    expect(seen(read(), read({ status: "unauthenticated" }), read())).toBe(3 * MIN);
  });

  it("counts a sign-out the sweep first met the instance in", () => {
    expect(seen(read({ status: "unauthenticated" }), read())).toBe(2 * MIN);
  });

  it("counts another account identity", () => {
    expect(seen(read({ email: "a@example.com" }), read({ email: "B@example.com " }))).toBe(2 * MIN);
    expect(seen(read({ email: "a@example.com" }), read({ email: "A@example.com" }))).toBeNull();
    expect(seen(read({ pool: "claude:one" }), read({ pool: "claude:two" }))).toBe(2 * MIN);
    // An instance that names no account gives nothing to compare.
    expect(seen(read(), read({ email: "a@example.com" }))).toBeNull();
  });

  it("counts a newer account-change stamp on a signed-in instance", () => {
    expect(seen(read(), read({ changed: "2026-12-06T06:35:00.000Z" }))).toBe(2 * MIN);
    expect(
      seen(
        read({ changed: "2026-12-06T06:35:00.000Z" }),
        read({ changed: "2026-12-06T06:35:00.000Z" }),
      ),
    ).toBeNull();
  });

  it("takes the first read after a server start as the baseline", () => {
    expect(seen(read({ changed: "2026-12-06T06:35:00.000Z" }))).toBeNull();
    expect(seen(read(), read(), read())).toBeNull();
  });

  it("ignores a check that failed and recovered", () => {
    expect(seen(read(), read({ status: "unknown" }), read())).toBeNull();
    expect(seen(read(), read({ enabled: false }), read())).toBeNull();
  });

  it("keeps the last sign-in through later reads and sign-outs", () => {
    expect(
      seen(
        read(),
        read({ status: "unauthenticated" }),
        read(),
        read(),
        read({ status: "unknown" }),
      ),
    ).toBe(3 * MIN);
  });
});

describe("the cap on sign-in retries (1684)", () => {
  const HOUR = 60 * MIN;

  it("allows the first at once, the second after 5 minutes, the third after 20", () => {
    expect(signInRetryAllowed([], 0)).toBe(true);
    expect(signInRetryAllowed([0], 4 * MIN)).toBe(false);
    expect(signInRetryAllowed([0], 5 * MIN)).toBe(true);
    expect(signInRetryAllowed([0, 5 * MIN], 24 * MIN)).toBe(false);
    expect(signInRetryAllowed([0, 5 * MIN], 25 * MIN)).toBe(true);
  });

  it("stops at the cap until the window has passed", () => {
    const sent = [0, 5 * MIN, 25 * MIN];
    expect(sent).toHaveLength(SIGN_IN_RETRY_MAX);
    expect(signInRetryAllowed(sent, 4 * HOUR)).toBe(false);
    expect(recentSignInRetries(sent, 5 * HOUR)).toEqual([5 * MIN, 25 * MIN]);
    expect(signInRetryAllowed(sent, 5 * HOUR + 26 * MIN)).toBe(true);
  });
});
