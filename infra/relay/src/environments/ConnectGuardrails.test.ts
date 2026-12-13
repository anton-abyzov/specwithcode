import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import {
  relayConnectEntitlementEvents,
  relayConnectEntitlements,
  relayConnectPromos,
  relayEnvironmentLinks,
} from "../persistence/schema.ts";
import { layerSqliteRelayDb } from "../testing/sqliteD1.ts";
import * as ConnectAccounts from "./ConnectAccounts.ts";
import * as ConnectGuardrails from "./ConnectGuardrails.ts";
import * as ManagedEndpointProvider from "./ManagedEndpointProvider.ts";
import * as ManagedTunnelLimits from "./ManagedTunnelLimits.ts";
import * as TunnelCensus from "./TunnelCensus.ts";

const config = (overrides: Partial<RelayConfiguration.RelayConfiguration["Service"]> = {}) =>
  RelayConfiguration.RelayConfiguration.of({
    relayIssuer: "https://relay.example.test",
    apns: null,
    apnsDeliveryJobSigningSecret: Redacted.make("job-secret"),
    clerkSecretKey: Redacted.make("clerk-secret"),
    clerkPublishableKey: "pk_test_test",
    clerkJwtAudience: "studio-code-relay",
    cloudMintPrivateKey: Redacted.make("private-key"),
    cloudMintPublicKey: "public-key",
    managedEndpointBaseDomain: undefined,
    managedEndpointNamespace: undefined,
    adminUserIds: ["user_owner"],
    ...overrides,
  });

const harness = () => {
  const state = {
    total: 0,
    pushes: [] as Array<{ readonly userId: string; readonly kind: string }>,
    listRequests: [] as Array<ManagedEndpointProvider.ManagedEndpointTunnelListRequest>,
  };
  const tunnels = ManagedEndpointProvider.ManagedEndpointTunnelClient.of({
    get: () => Effect.die("unused"),
    list: (request) =>
      Effect.sync(() => {
        state.listRequests.push(request);
        return { result: [], resultInfo: { totalCount: state.total } };
      }),
    create: () => Effect.die("unused"),
    putConfiguration: () => Effect.die("unused"),
    getToken: () => Effect.die("unused"),
    delete: () => Effect.die("unused"),
  });
  const push = ConnectGuardrails.AccountPush.of({
    push: (input) =>
      Effect.sync(() => {
        state.pushes.push({ userId: input.userId, kind: input.kind });
        return 1;
      }),
  });
  const layer = ConnectGuardrails.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        TunnelCensus.layer,
        ManagedTunnelLimits.layer,
        ConnectAccounts.layer,
        Layer.succeed(ConnectGuardrails.AccountPush, push),
      ),
    ),
    Layer.provideMerge(ManagedEndpointProvider.layerTunnelClient(tunnels)),
    Layer.provideMerge(
      Layer.mergeAll(layerSqliteRelayDb(), RelayConfiguration.layer(config()), NodeServices.layer),
    ),
  );
  return { state, layer };
};

describe("ConnectGuardrails tunnel count", () => {
  it("names the alert level a count has reached", () => {
    expect(ConnectGuardrails.tunnelAlertLevel(799)).toBe(0);
    expect(ConnectGuardrails.tunnelAlertLevel(800)).toBe(800);
    expect(ConnectGuardrails.tunnelAlertLevel(950)).toBe(900);
  });

  it.effect("counts every tunnel in the account and alerts the owners once per level", () => {
    const { state, layer } = harness();
    return Effect.gen(function* () {
      const guardrails = yield* ConnectGuardrails.ConnectGuardrails;
      const census = yield* TunnelCensus.TunnelCensus;

      state.total = 119;
      expect(yield* guardrails.checkTunnelCount).toEqual({ totalTunnels: 119, alertedLevel: 0 });
      // No name prefix: other stages and hand-made tunnels share the limit.
      expect(state.listRequests[0]?.includePrefix).toBeUndefined();
      expect((yield* census.latest)?.totalTunnels).toBe(119);
      expect(state.pushes).toEqual([]);

      state.total = 805;
      yield* guardrails.checkTunnelCount;
      yield* guardrails.checkTunnelCount;
      expect(state.pushes).toEqual([{ userId: "user_owner", kind: "connect_tunnel_count" }]);

      state.total = 901;
      yield* guardrails.checkTunnelCount;
      expect(state.pushes).toHaveLength(2);

      // Back under 750 resets, so the next climb alerts again.
      state.total = 700;
      yield* guardrails.checkTunnelCount;
      state.total = 820;
      yield* guardrails.checkTunnelCount;
      expect(state.pushes).toHaveLength(3);
    }).pipe(Effect.provide(layer));
  });
});

describe("ConnectGuardrails ended entitlements", () => {
  const at = "1970-01-01T00:00:00.000Z";
  const seed = Effect.gen(function* () {
    const db = yield* RelayDb.RelayDb;
    yield* db
      .update(relayConnectPromos)
      .set({ grantsOpen: false })
      .where(undefined as never);
    for (const [index, environmentId] of ["env-1", "env-2", "env-3", "env-4", "env-5"].entries()) {
      yield* db.insert(relayEnvironmentLinks).values({
        userId: "buyer",
        environmentId,
        environmentPublicKey: `key-${environmentId}`,
        endpointHttpBaseUrl: "https://env.example.test",
        endpointWsBaseUrl: "wss://env.example.test",
        endpointProviderKind: "cloudflare_tunnel",
        managedTunnelsEnabled: true,
        createdAt: `1969-12-0${index + 1}T00:00:00.000Z`,
        updatedAt: at,
      });
    }
    yield* db.insert(relayConnectEntitlements).values({
      id: "ent-1",
      userId: "buyer",
      extraLinks: 2,
      source: "manual",
      periodEnd: "1969-12-31T00:00:00.000Z",
      createdAt: at,
      updatedAt: at,
    });
  });

  it.effect("tells the account, waits 7 days, then unlinks the newest links over the limit", () => {
    const { state, layer } = harness();
    return Effect.gen(function* () {
      yield* seed;
      const guardrails = yield* ConnectGuardrails.ConnectGuardrails;
      const unlinked: Array<string> = [];
      const unlink = (key: { readonly environmentId: string }) =>
        Effect.sync(() => {
          unlinked.push(key.environmentId);
          return true;
        });

      expect(yield* guardrails.endExpiredEntitlements(unlink)).toEqual({ noticed: 1, unlinked: 0 });
      expect(state.pushes).toEqual([{ userId: "buyer", kind: "connect_extra_links_ended" }]);
      // Within the notice period nothing is unlinked, and the notice is sent once.
      expect(yield* guardrails.endExpiredEntitlements(unlink)).toEqual({ noticed: 0, unlinked: 0 });

      const db = yield* RelayDb.RelayDb;
      yield* db
        .update(relayConnectEntitlements)
        .set({ noticeSentAt: "1969-12-01T00:00:00.000Z" })
        .where(undefined as never);
      // 5 links against the free limit of 3: the two newest go.
      expect(yield* guardrails.endExpiredEntitlements(unlink)).toEqual({ noticed: 0, unlinked: 2 });
      expect(unlinked).toEqual(["env-5", "env-4"]);
      expect(yield* db.select().from(relayConnectEntitlements)).toEqual([]);
      const kinds = (yield* db.select().from(relayConnectEntitlementEvents)).map((row) => row.kind);
      expect(kinds.sort()).toEqual([
        "ended",
        "notice_sent",
        "unlinked_over_limit",
        "unlinked_over_limit",
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the entitlement for the next run when an unlink fails", () => {
    const { layer } = harness();
    return Effect.gen(function* () {
      yield* seed;
      const db = yield* RelayDb.RelayDb;
      yield* db
        .update(relayConnectEntitlements)
        .set({ noticeSentAt: "1969-12-01T00:00:00.000Z" })
        .where(undefined as never);
      const guardrails = yield* ConnectGuardrails.ConnectGuardrails;
      const result = yield* guardrails.endExpiredEntitlements(() =>
        Effect.fail({ _tag: "ManagedEndpointDeprovisioningFailed" }),
      );
      expect(result.unlinked).toBe(0);
      expect(yield* db.select().from(relayConnectEntitlements)).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the entitlement when an unlink revoked nothing", () => {
    const { layer } = harness();
    return Effect.gen(function* () {
      yield* seed;
      const db = yield* RelayDb.RelayDb;
      yield* db
        .update(relayConnectEntitlements)
        .set({ noticeSentAt: "1969-12-01T00:00:00.000Z" })
        .where(undefined as never);
      const guardrails = yield* ConnectGuardrails.ConnectGuardrails;
      const result = yield* guardrails.endExpiredEntitlements(() => Effect.succeed(false));
      expect(result.unlinked).toBe(0);
      expect(yield* db.select().from(relayConnectEntitlements)).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });
});
