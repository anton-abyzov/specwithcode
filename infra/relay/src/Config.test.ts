import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import {
  adminUserIdsConfig,
  checkProductionTunnelCaps,
  clerkWebhookSigningSecretConfig,
  connectFreeTunnelLimitConfig,
  globalManagedTunnelCapConfig,
  legacyManagedEndpointCleanupModeConfig,
  legacyTunnelGraceMinutesConfig,
  managedEndpointCleanupModeConfig,
} from "./Config.ts";

it.effect.each([
  { name: "missing", env: {}, expected: "off" },
  { name: "empty", env: { RELAY_TUNNEL_CLEANUP_MODE: "" }, expected: "off" },
  { name: "whitespace", env: { RELAY_TUNNEL_CLEANUP_MODE: "  \t" }, expected: "off" },
  { name: "off", env: { RELAY_TUNNEL_CLEANUP_MODE: "off" }, expected: "off" },
  {
    name: "dry-run",
    env: { RELAY_TUNNEL_CLEANUP_MODE: "dry-run" },
    expected: "dry-run",
  },
  { name: "enabled", env: { RELAY_TUNNEL_CLEANUP_MODE: "enabled" }, expected: "enabled" },
] as const)("loads $name cleanup mode as $expected", ({ env, expected }) =>
  Effect.gen(function* () {
    const provider = ConfigProvider.fromEnv({ env });
    expect(yield* managedEndpointCleanupModeConfig.parse(provider)).toBe(expected);
  }),
);

it.effect("rejects an invalid cleanup mode", () =>
  Effect.gen(function* () {
    const provider = ConfigProvider.fromEnv({
      env: { RELAY_TUNNEL_CLEANUP_MODE: "delete-everything" },
    });
    const error = yield* Effect.flip(managedEndpointCleanupModeConfig.parse(provider));

    expect(error._tag).toBe("ConfigError");
    expect(error.message).toContain('Expected "off" | "dry-run" | "enabled"');
  }),
);

it.effect("reads the legacy cleanup mode independently of the main one", () =>
  Effect.gen(function* () {
    const provider = ConfigProvider.fromEnv({
      env: { RELAY_TUNNEL_CLEANUP_MODE: "enabled", RELAY_LEGACY_TUNNEL_CLEANUP_MODE: "dry-run" },
    });
    expect(yield* managedEndpointCleanupModeConfig.parse(provider)).toBe("enabled");
    expect(yield* legacyManagedEndpointCleanupModeConfig.parse(provider)).toBe("dry-run");
    expect(
      yield* legacyManagedEndpointCleanupModeConfig.parse(ConfigProvider.fromEnv({ env: {} })),
    ).toBe("off");
  }),
);

it.effect.each([
  { name: "missing", env: {}, expected: Option.none() },
  {
    name: "positive",
    env: { RELAY_LEGACY_TUNNEL_GRACE_MINUTES: "10" },
    expected: Option.some(10),
  },
] as const)("loads a $name legacy grace override", ({ env, expected }) =>
  Effect.gen(function* () {
    const minutes = yield* legacyTunnelGraceMinutesConfig.parse(ConfigProvider.fromEnv({ env }));
    expect(minutes).toEqual(expected);
  }),
);

it.effect.each(["0", "-10"])("rejects a grace override of %s minutes", (value) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      legacyTunnelGraceMinutesConfig.parse(
        ConfigProvider.fromEnv({ env: { RELAY_LEGACY_TUNNEL_GRACE_MINUTES: value } }),
      ),
    );
    expect(error._tag).toBe("ConfigError");
  }),
);

it.effect.each([
  { name: "missing", env: {}, free: 3, cap: undefined },
  {
    name: "blank",
    env: { RELAY_CONNECT_FREE_TUNNEL_LIMIT: " ", RELAY_GLOBAL_MANAGED_TUNNEL_CAP: "" },
    free: 3,
    cap: undefined,
  },
  {
    name: "set",
    env: { RELAY_CONNECT_FREE_TUNNEL_LIMIT: "5", RELAY_GLOBAL_MANAGED_TUNNEL_CAP: "180" },
    free: 5,
    cap: 180,
  },
] as const)("loads $name Connect limits", ({ env, free, cap }) =>
  Effect.gen(function* () {
    const provider = ConfigProvider.fromEnv({ env });
    expect(yield* connectFreeTunnelLimitConfig.parse(provider)).toBe(free);
    expect(yield* globalManagedTunnelCapConfig.parse(provider)).toBe(cap);
  }),
);

it.effect.each(["0", "-1", "2.5", "many"])("rejects a global tunnel cap of %s", (value) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      globalManagedTunnelCapConfig.parse(
        ConfigProvider.fromEnv({ env: { RELAY_GLOBAL_MANAGED_TUNNEL_CAP: value } }),
      ),
    );
    expect(error._tag).toBe("ConfigError");
  }),
);

it.effect.each([
  { name: "missing", env: {}, expected: [] },
  { name: "blank", env: { RELAY_ADMIN_USER_IDS: "  " }, expected: [] },
  { name: "one owner", env: { RELAY_ADMIN_USER_IDS: "user_2abcDEF" }, expected: ["user_2abcDEF"] },
  {
    name: "two owners with spaces and a trailing comma",
    env: { RELAY_ADMIN_USER_IDS: " user_a1 , user_b2, " },
    expected: ["user_a1", "user_b2"],
  },
] as const)("loads $name as the admin owners", ({ env, expected }) =>
  Effect.gen(function* () {
    const owners = yield* adminUserIdsConfig.parse(ConfigProvider.fromEnv({ env }));
    expect([...owners]).toEqual(expected);
  }),
);

it.effect.each(["someone@example.com", "user_ok,not an id", "*"])(
  "rejects %s as admin owners instead of admitting nobody silently",
  (value) =>
    Effect.gen(function* () {
      const provider = ConfigProvider.fromEnv({ env: { RELAY_ADMIN_USER_IDS: value } });
      const error = yield* Effect.flip(adminUserIdsConfig.parse(provider));
      expect(error._tag).toBe("ConfigError");
    }),
);

it.effect.each([
  { name: "missing", env: {} },
  { name: "empty", env: { CLERK_WEBHOOK_SIGNING_SECRET: "" } },
  { name: "blank", env: { CLERK_WEBHOOK_SIGNING_SECRET: "  " } },
] as const)(
  "leaves the Clerk webhook secret unset when $name, so the deploy still runs",
  ({ env }) =>
    Effect.gen(function* () {
      const secret = yield* clerkWebhookSigningSecretConfig.parse(ConfigProvider.fromEnv({ env }));
      expect(Option.isNone(secret)).toBe(true);
    }),
);

it.effect("reads the Clerk webhook secret when it is set", () =>
  Effect.gen(function* () {
    const provider = ConfigProvider.fromEnv({
      env: { CLERK_WEBHOOK_SIGNING_SECRET: "whsec_c2VjcmV0" },
    });
    const secret = yield* clerkWebhookSigningSecretConfig.parse(provider);
    expect(Option.map(secret, Redacted.value)).toEqual(Option.some("whsec_c2VjcmV0"));
  }),
);

describe("checkProductionTunnelCaps", () => {
  const ok = { stage: "prod", globalCap: 950, freeCap: 800, cleanupMode: "enabled" } as const;
  it("passes a prod stage with both caps and cleanup on", () => {
    expect(checkProductionTunnelCaps(ok)).toBeUndefined();
  });
  it("refuses a prod deploy without caps, with the free cap above the total, or with cleanup off", () => {
    expect(checkProductionTunnelCaps({ ...ok, globalCap: undefined })?.detail).toContain(
      "RELAY_GLOBAL_MANAGED_TUNNEL_CAP",
    );
    expect(checkProductionTunnelCaps({ ...ok, freeCap: undefined })?.detail).toContain(
      "RELAY_FREE_MANAGED_TUNNEL_CAP",
    );
    expect(checkProductionTunnelCaps({ ...ok, freeCap: 1000 })?.detail).toContain("above");
    expect(checkProductionTunnelCaps({ ...ok, cleanupMode: "dry-run" })?.detail).toContain(
      "RELAY_TUNNEL_CLEANUP_MODE",
    );
  });
  it("leaves other stages alone", () => {
    expect(
      checkProductionTunnelCaps({
        stage: "dev_alice",
        globalCap: undefined,
        freeCap: undefined,
        cleanupMode: "off",
      }),
    ).toBeUndefined();
  });
});
