import {
  AuthStandardClientScopes,
  EnvironmentId,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type DesktopBridge,
  type DesktopSshEnvironmentTarget,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  PrimaryConnectionRegistration,
  PrimaryConnectionTarget,
  Wakeups,
} from "@specweave-studio/client-runtime/connection";
import { ManagedRelaySessionError } from "@specweave-studio/client-runtime/relay";

import {
  backendRestarts,
  canRetainCachedPlatformRegistrationAfterRefreshFailure,
  canReuseCachedPlatformRegistration,
  isRejectedBootstrapCredentialError,
  isRejectedSecondaryBootstrap,
  layerWakeups,
  nextRejectedSecondaryBootstrap,
  platformRegistrationsEqual,
  primaryRegistrationToRetainAfterTopologyRead,
  provisionDesktopSshEnvironment,
  readConnectClerkToken,
  readPrimaryEnvironmentTargetResult,
  secondaryRegistrationsToRetainAfterTopologyRead,
  secondaryBearerExpiresAtEpochMs,
  secondaryBearerRefreshAtEpochMs,
} from "./platform.ts";

const TARGET: DesktopSshEnvironmentTarget = {
  alias: "devbox",
  hostname: "devbox.example.test",
  username: "developer",
  port: 22,
};

function makeBridge(
  calls: string[],
  options?: { readonly failDescriptor?: boolean },
): DesktopBridge {
  return {
    ensureSshEnvironment: async (target: DesktopSshEnvironmentTarget) => {
      calls.push("ensure");
      return {
        target,
        httpBaseUrl: "http://127.0.0.1:3201/",
        wsBaseUrl: "ws://127.0.0.1:3201/",
        pairingToken: "pairing-token",
      };
    },
    fetchSshEnvironmentDescriptor: async () => {
      calls.push("descriptor");
      if (options?.failDescriptor === true) {
        throw new Error("descriptor unavailable");
      }
      return {
        environmentId: EnvironmentId.make("environment-ssh"),
        label: "SSH environment",
        platform: {
          os: "linux",
          arch: "x64",
        },
        serverVersion: "0.0.0-test",
        capabilities: {
          repositoryIdentity: true,
        },
      };
    },
    bootstrapSshBearerSession: async () => {
      calls.push("token");
      return {
        access_token: "bearer-token",
        issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
        token_type: "Bearer",
        expires_in: 3_600,
        scope: AuthStandardClientScopes.join(" "),
      };
    },
  } as unknown as DesktopBridge;
}

describe("desktop SSH pairing", () => {
  it.effect("fetches the descriptor before consuming the one-time credential", () =>
    Effect.gen(function* () {
      const calls: string[] = [];

      const provisioned = yield* provisionDesktopSshEnvironment(makeBridge(calls), TARGET);

      expect(provisioned.environmentId).toBe(EnvironmentId.make("environment-ssh"));
      expect(calls).toEqual(["ensure", "descriptor", "token"]);
    }),
  );

  it.effect("does not consume the credential when adding a route to a different machine", () =>
    Effect.gen(function* () {
      const calls: string[] = [];

      const error = yield* provisionDesktopSshEnvironment(
        makeBridge(calls),
        TARGET,
        EnvironmentId.make("some-other-machine"),
      ).pipe(Effect.flip);

      expect(error).toMatchObject({ reason: "configuration" });
      expect(calls).toEqual(["ensure", "descriptor"]);
    }),
  );

  it.effect("does not consume the credential when descriptor discovery fails", () =>
    Effect.gen(function* () {
      const calls: string[] = [];

      yield* provisionDesktopSshEnvironment(
        makeBridge(calls, { failDescriptor: true }),
        TARGET,
      ).pipe(Effect.flip);

      expect(calls).toEqual(["ensure", "descriptor"]);
    }),
  );
});

describe("desktop-local bearer cache", () => {
  const registration = {} as never;

  it("refreshes a secondary bearer before it expires", () => {
    const issuedAtEpochMs = 10_000;
    const refreshAtEpochMs = secondaryBearerRefreshAtEpochMs(issuedAtEpochMs, 60);
    const expiresAtEpochMs = secondaryBearerExpiresAtEpochMs(issuedAtEpochMs, 60);
    const cached = {
      expiresAtEpochMs,
      signature: "secondary-signature",
      registration,
      refreshAtEpochMs,
    };

    expect(refreshAtEpochMs).toBe(65_000);
    expect(canReuseCachedPlatformRegistration(cached, cached.signature, 64_999)).toBe(true);
    expect(canReuseCachedPlatformRegistration(cached, cached.signature, 65_000)).toBe(false);
    expect(
      canRetainCachedPlatformRegistrationAfterRefreshFailure(cached, cached.signature, 69_999),
    ).toBe(true);
    expect(
      canRetainCachedPlatformRegistrationAfterRefreshFailure(cached, cached.signature, 70_000),
    ).toBe(false);
  });

  it("does not cache credentials whose lifetime is shorter than the refresh skew", () => {
    const refreshAtEpochMs = secondaryBearerRefreshAtEpochMs(10_000, 3);
    const cached = {
      expiresAtEpochMs: secondaryBearerExpiresAtEpochMs(10_000, 3),
      signature: "secondary-signature",
      registration,
      refreshAtEpochMs,
    };

    expect(refreshAtEpochMs).toBe(10_000);
    expect(canReuseCachedPlatformRegistration(cached, cached.signature, 10_000)).toBe(false);
  });

  it("retains only unexpired secondaries after a topology read failure", () => {
    const valid = {
      expiresAtEpochMs: 20_000,
      signature: "valid-secondary",
      registration,
      refreshAtEpochMs: 15_000,
    };
    const previous = new Map([
      ["valid-secondary", valid],
      [
        "expired-secondary",
        {
          expiresAtEpochMs: 10_000,
          signature: "expired-secondary",
          registration,
          refreshAtEpochMs: 5_000,
        },
      ],
    ]);

    expect(
      secondaryRegistrationsToRetainAfterTopologyRead(
        previous,
        { _tag: "Failure", cause: new Error("IPC unavailable") },
        10_000,
      ),
    ).toEqual(new Map([["valid-secondary", valid]]));
  });

  it("treats a successful empty topology as authoritative removal", () => {
    const previous = new Map([
      [
        "secondary",
        {
          expiresAtEpochMs: 20_000,
          signature: "secondary",
          registration,
          refreshAtEpochMs: 15_000,
        },
      ],
    ]);

    expect(
      secondaryRegistrationsToRetainAfterTopologyRead(
        previous,
        { _tag: "Success", bootstraps: [] },
        10_000,
      ),
    ).toEqual(new Map());
  });
});

describe("rejected desktop-local bootstrap tokens", () => {
  it("backs off on a rejected signature and retries it on a growing, capped delay", () => {
    const signature = "http://a|ws://a|old-token";
    const first = nextRejectedSecondaryBootstrap(undefined, signature, 0);

    expect(isRejectedSecondaryBootstrap(first, signature, 59_999)).toBe(true);
    // A backend restarted on the same port accepts the same token again, so it is retried.
    expect(isRejectedSecondaryBootstrap(first, signature, 60_000)).toBe(false);

    const second = nextRejectedSecondaryBootstrap(first, signature, 60_000);
    expect(second.retryAtEpochMs).toBe(180_000);

    let backoff = second;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      backoff = nextRejectedSecondaryBootstrap(backoff, signature, 0);
    }
    expect(backoff.delayMs).toBe(30 * 60_000);
  });

  it("retries at once when the token or endpoint changes", () => {
    const rejected = nextRejectedSecondaryBootstrap(undefined, "http://a|ws://a|old-token", 0);

    expect(isRejectedSecondaryBootstrap(rejected, "http://a|ws://a|new-token", 1)).toBe(false);
    expect(isRejectedSecondaryBootstrap(rejected, "http://b|ws://b|old-token", 1)).toBe(false);
    expect(isRejectedSecondaryBootstrap(undefined, "http://a|ws://a|old-token", 1)).toBe(false);
    expect(nextRejectedSecondaryBootstrap(rejected, "http://a|ws://a|new-token", 1).delayMs).toBe(
      60_000,
    );
  });

  it("treats only authentication rejections as a dead credential", () => {
    expect(
      isRejectedBootstrapCredentialError(
        new ConnectionBlockedError({ reason: "authentication", detail: "invalid" }),
      ),
    ).toBe(true);
    expect(
      isRejectedBootstrapCredentialError(
        new ConnectionTransientError({ reason: "endpoint-unavailable", detail: "booting" }),
      ),
    ).toBe(false);
  });
});

describe("desktop-local bearer cache across token changes", () => {
  it("keeps a live bearer when only the bootstrap token rotates", () => {
    // Cached by endpoint: a rotated token reuses the bearer instead of
    // dropping the environment (and its drafts) when the new token is rejected.
    const cached = {
      signature: "http://a|ws://a",
      registration: {} as never,
      expiresAtEpochMs: 20_000,
      refreshAtEpochMs: 15_000,
    };

    expect(canReuseCachedPlatformRegistration(cached, "http://a|ws://a", 10_000)).toBe(true);
    expect(
      canRetainCachedPlatformRegistrationAfterRefreshFailure(cached, "http://a|ws://a", 16_000),
    ).toBe(true);
    expect(canReuseCachedPlatformRegistration(cached, "http://b|ws://b", 10_000)).toBe(false);
  });
});

describe("primary topology cache", () => {
  const registration = {} as never;
  const cached = {
    signature: "primary|http://127.0.0.1:8319/|ws://127.0.0.1:8319/",
    registration,
  };
  const previous = new Map([[PRIMARY_LOCAL_ENVIRONMENT_ID, cached]]);

  it("captures synchronous primary target read failures", () => {
    const cause = new Error("invalid primary target");

    expect(
      readPrimaryEnvironmentTargetResult(() => {
        throw cause;
      }),
    ).toEqual({ _tag: "Failure", cause });
  });

  it("retains the cached primary after a transient topology read failure", () => {
    expect(
      primaryRegistrationToRetainAfterTopologyRead(previous, {
        _tag: "Failure",
        cause: new Error("IPC unavailable"),
      }),
    ).toBe(cached);
  });

  it("treats a successful primary absence as authoritative removal", () => {
    expect(
      primaryRegistrationToRetainAfterTopologyRead(previous, {
        _tag: "Success",
        target: null,
      }),
    ).toBeUndefined();
  });
});

/** A desktop bridge whose backend-ready event the test fires, and how many listen. */
function stubBackendReadyBridge() {
  const listeners = new Set<() => void>();
  const previousWindow = (globalThis as { window?: unknown }).window;
  const previousDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { window?: unknown }).window = {
    desktopBridge: {
      onBackendReady: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { document?: unknown }).document = {
    visibilityState: "visible",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return {
    listeners,
    // Lets the forked subscribers reach the bridge before the test fires it.
    subscribed: Effect.gen(function* () {
      for (let turn = 0; turn < 100 && listeners.size === 0; turn++) yield* Effect.yieldNow;
      for (let turn = 0; turn < 10; turn++) yield* Effect.yieldNow;
    }),
    fire: () => {
      for (const listener of [...listeners]) listener();
    },
    restore: Effect.sync(() => {
      (globalThis as { window?: unknown }).window = previousWindow;
      (globalThis as { document?: unknown }).document = previousDocument;
    }),
  };
}

describe("backendRestarts", () => {
  it.effect("wakes connections to this machine each time the desktop backend answers again", () => {
    const bridge = stubBackendReadyBridge();
    return Effect.gen(function* () {
      const first = yield* Stream.take(backendRestarts, 2).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      const second = yield* Stream.take(backendRestarts, 1).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* bridge.subscribed;
      // Every subscriber shares one bridge listener.
      expect(bridge.listeners.size).toBe(1);
      bridge.fire();
      bridge.fire();
      expect([...(yield* Fiber.join(first))]).toEqual([
        "local-backend-ready",
        "local-backend-ready",
      ]);
      expect([...(yield* Fiber.join(second))]).toEqual(["local-backend-ready"]);
      expect(bridge.listeners.size).toBe(0);
    }).pipe(Effect.ensuring(bridge.restore));
  });

  it.effect("reaches the connection wakeups of the platform layer", () => {
    const bridge = stubBackendReadyBridge();
    return Effect.gen(function* () {
      const wakeups = yield* Wakeups.ConnectionWakeups;
      const next = yield* Stream.take(wakeups.changes, 1).pipe(Stream.runCollect, Effect.forkChild);
      yield* bridge.subscribed;
      bridge.fire();
      expect([...(yield* Fiber.join(next))]).toEqual(["local-backend-ready"]);
    }).pipe(Effect.provide(layerWakeups), Effect.ensuring(bridge.restore));
  });
});

describe("readConnectClerkToken", () => {
  const session = (read: () => Effect.Effect<string | null, ManagedRelaySessionError>) => ({
    accountId: "account-1",
    readClerkToken: read,
  });

  it.effect("returns the token of a signed-in session", () =>
    Effect.gen(function* () {
      const token = yield* readConnectClerkToken(session(() => Effect.succeed("clerk-token")));
      expect(token).toBe("clerk-token");
    }),
  );

  it.effect("keeps a failed token read a network retry, never a sign-out", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        readConnectClerkToken(
          session(() => Effect.fail(new ManagedRelaySessionError({ message: "Failed to fetch" }))),
        ),
      );
      expect(error).toBeInstanceOf(ConnectionTransientError);
      expect(error).toMatchObject({ reason: "network", detail: "Failed to fetch" });
      expect("connectSignInRequired" in error).toBe(false);
    }),
  );

  it.effect("asks for a sign-in when this window has no session", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(readConnectClerkToken(null));
      expect(error).toBeInstanceOf(ConnectionBlockedError);
      expect(error).toMatchObject({ reason: "authentication", connectSignInRequired: true });
    }),
  );

  it.effect("asks for a sign-in when the session has no token", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(readConnectClerkToken(session(() => Effect.succeed(null))));
      expect(error).toBeInstanceOf(ConnectionBlockedError);
      expect(error).toMatchObject({ reason: "authentication", connectSignInRequired: true });
    }),
  );
});

describe("platformRegistrationsEqual", () => {
  const makePrimary = (httpBaseUrl = "http://127.0.0.1:8319/") =>
    new PrimaryConnectionRegistration({
      target: new PrimaryConnectionTarget({
        environmentId: EnvironmentId.make(PRIMARY_LOCAL_ENVIRONMENT_ID),
        label: "This machine",
        httpBaseUrl,
        wsBaseUrl: "ws://127.0.0.1:8319/",
      }),
    });

  const makeBearer = (token = "token-1") =>
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({
        environmentId: EnvironmentId.make("wsl-ubuntu"),
        label: "WSL Ubuntu",
        connectionId: "wsl-ubuntu",
      }),
      profile: new BearerConnectionProfile({
        connectionId: "wsl-ubuntu",
        environmentId: EnvironmentId.make("wsl-ubuntu"),
        label: "WSL Ubuntu",
        httpBaseUrl: "http://127.0.0.1:9319/",
        wsBaseUrl: "ws://127.0.0.1:9319/",
      }),
      credential: new BearerConnectionCredential({ token }),
    });

  it("treats structurally equal registration snapshots as unchanged and detects token or target changes", () => {
    const first = [makePrimary(), makeBearer("token-1")];
    const identicalClone = [makePrimary(), makeBearer("token-1")];
    const rotatedToken = [makePrimary(), makeBearer("token-2")];
    const changedPrimary = [makePrimary("http://127.0.0.1:8320/"), makeBearer("token-1")];

    expect(platformRegistrationsEqual(first, identicalClone)).toBe(true);
    expect(platformRegistrationsEqual(first, rotatedToken)).toBe(false);
    expect(platformRegistrationsEqual(first, changedPrimary)).toBe(false);
    expect(platformRegistrationsEqual(first, [makePrimary()])).toBe(false);
  });

  it.effect("deduplicates repeated equal snapshots via Stream.changesWith", () =>
    Effect.gen(function* () {
      const emissions = yield* Stream.fromIterable([
        [makePrimary(), makeBearer("token-1")],
        [makePrimary(), makeBearer("token-1")],
        [makePrimary(), makeBearer("token-2")],
        [makePrimary(), makeBearer("token-2")],
      ]).pipe(Stream.changesWith(platformRegistrationsEqual), Stream.runCollect);

      expect([...emissions]).toHaveLength(2);
    }),
  );
});
