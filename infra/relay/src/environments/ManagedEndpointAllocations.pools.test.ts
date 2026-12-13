import { describe, expect, it } from "@effect/vitest";
import { and, eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as RelayDb from "../db.ts";
import {
  relayEnvironmentLinks,
  relayManagedEndpointAllocations,
  relayTunnelCensus,
} from "../persistence/schema.ts";
import { layerSqliteRelayDb } from "../testing/sqliteD1.ts";
import * as ManagedEndpointAllocations from "./ManagedEndpointAllocations.ts";

// 1649: tunnels count until Cloudflare confirms them deleted, free links share
// one pool, paid links sit outside it, the kill switch and the account-wide
// Cloudflare count refuse only new machines.

const now = "2026-12-05T00:00:00.000Z";
const layer = () => ManagedEndpointAllocations.layer.pipe(Layer.provideMerge(layerSqliteRelayDb()));

type Capacity = ManagedEndpointAllocations.ManagedEndpointAllocationCapacity;

const reserve = (userId: string, environmentId: string, capacity: Capacity) =>
  Effect.gen(function* () {
    const allocations = yield* ManagedEndpointAllocations.ManagedEndpointAllocations;
    return yield* allocations.reserve({
      userId,
      environmentId,
      hostname: `${userId}-${environmentId}.example.test`,
      tunnelName: `tunnel-${userId}-${environmentId}`,
      capacity,
    });
  });

const link = (userId: string, environmentId: string, revoked = false) =>
  Effect.gen(function* () {
    const db = yield* RelayDb.RelayDb;
    yield* db.insert(relayEnvironmentLinks).values({
      userId,
      environmentId,
      environmentPublicKey: `key-${environmentId}`,
      endpointHttpBaseUrl: "https://env.example.test",
      endpointWsBaseUrl: "wss://env.example.test",
      endpointProviderKind: "cloudflare_tunnel",
      managedTunnelsEnabled: true,
      revokedAt: revoked ? now : null,
      createdAt: now,
      updatedAt: now,
    });
  });

const where = (userId: string, environmentId: string) =>
  and(
    eq(relayManagedEndpointAllocations.userId, userId),
    eq(relayManagedEndpointAllocations.environmentId, environmentId),
  );

/** Records a tunnel and moves the allocation out of the in-flight window. */
const withAgedTunnel = (userId: string, environmentId: string) =>
  Effect.gen(function* () {
    const db = yield* RelayDb.RelayDb;
    yield* db
      .update(relayManagedEndpointAllocations)
      .set({
        tunnelId: `cf-${userId}-${environmentId}`,
        tunnelRecordedAt: now,
        updatedAt: "1900-01-01T00:00:00.000Z",
      })
      .where(where(userId, environmentId));
  });

const linked = (userId: string, environmentId: string, capacity: Capacity) =>
  Effect.gen(function* () {
    yield* reserve(userId, environmentId, capacity);
    yield* link(userId, environmentId);
    yield* withAgedTunnel(userId, environmentId);
  });

const poolOf = (userId: string, environmentId: string) =>
  Effect.gen(function* () {
    const db = yield* RelayDb.RelayDb;
    const [row] = yield* db
      .select({ pool: relayManagedEndpointAllocations.pool })
      .from(relayManagedEndpointAllocations)
      .where(where(userId, environmentId));
    return row?.pool;
  });

describe("tunnels count until Cloudflare confirms them deleted", () => {
  it.effect("an unlinked machine whose tunnel still exists keeps its slots", () =>
    Effect.gen(function* () {
      const capacity = { maxTunnels: 1, globalCap: 1 };
      yield* reserve("user-1", "env-1", capacity);
      yield* link("user-1", "env-1", true);
      yield* withAgedTunnel("user-1", "env-1");

      // Revoked and out of the in-flight window, but the tunnel may exist.
      expect(yield* Effect.flip(reserve("user-1", "env-2", capacity))).toMatchObject({
        reason: "account_limit",
      });
      expect(yield* Effect.flip(reserve("user-2", "env-1", capacity))).toMatchObject({
        reason: "service_capacity",
      });

      const allocations = yield* ManagedEndpointAllocations.ManagedEndpointAllocations;
      yield* allocations.markTunnelDeleted({
        userId: "user-1",
        environmentId: "env-1",
        tunnelId: "cf-user-1-env-1",
      });
      yield* reserve("user-1", "env-2", capacity);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("a deleted marker for an older tunnel does not free a newer one", () =>
    Effect.gen(function* () {
      const capacity = { maxTunnels: 1 };
      yield* reserve("user-1", "env-1", capacity);
      yield* link("user-1", "env-1", true);
      yield* withAgedTunnel("user-1", "env-1");
      const allocations = yield* ManagedEndpointAllocations.ManagedEndpointAllocations;
      yield* allocations.markTunnelDeleted({
        userId: "user-1",
        environmentId: "env-1",
        tunnelId: "some-older-tunnel",
      });
      expect(yield* Effect.flip(reserve("user-1", "env-2", capacity))).toMatchObject({
        reason: "account_limit",
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect("lists allocations no live link uses, oldest first", () =>
    Effect.gen(function* () {
      const capacity = { maxTunnels: 5 };
      yield* linked("user-1", "env-live", capacity);
      yield* reserve("user-1", "env-gone", capacity);
      yield* link("user-1", "env-gone", true);
      yield* withAgedTunnel("user-1", "env-gone");
      yield* reserve("user-1", "env-fresh", capacity);
      const allocations = yield* ManagedEndpointAllocations.ManagedEndpointAllocations;
      const unlinked = yield* allocations.listUnlinked({
        // The test clock starts in 1970; aged rows are from 1900.
        updatedBefore: "1950-01-01T00:00:00.000Z",
        limit: 10,
      });
      expect(unlinked.map((row) => row.environmentId)).toEqual(["env-gone"]);
    }).pipe(Effect.provide(layer())),
  );
});

describe("the shared free pool", () => {
  const free = (maxTunnels: number): Capacity => ({ maxTunnels, freePoolCap: 2 });

  it.effect("new free links wait when the pool is full; linked machines keep theirs", () =>
    Effect.gen(function* () {
      yield* linked("founder", "env-1", free(10));
      yield* linked("user-1", "env-1", free(3));

      const refused = yield* Effect.flip(reserve("user-2", "env-1", free(3)));
      expect(refused).toMatchObject({
        reason: "service_capacity",
        detail: "free_pool_full",
        globalCap: 2,
        globalActiveTunnels: 2,
      });
      // A founder's own 10 wait too.
      expect(yield* Effect.flip(reserve("founder", "env-2", free(10)))).toMatchObject({
        detail: "free_pool_full",
      });
      // A linked machine always gets its slot back, for example after cleanup.
      expect((yield* reserve("user-1", "env-1", free(3))).environmentId).toBe("env-1");
    }).pipe(Effect.provide(layer())),
  );

  it.effect("paid links sit outside the free pool", () =>
    Effect.gen(function* () {
      yield* linked("other", "env-1", free(3));
      yield* linked("other", "env-2", free(3));
      // 3 free plus 1 paid, with the free pool already full.
      const paid: Capacity = { maxTunnels: 4, freeTunnels: 3, freePoolCap: 2 };
      yield* reserve("buyer", "env-1", paid);
      expect(yield* poolOf("buyer", "env-1")).toBe("paid");
      yield* link("buyer", "env-1");
      expect(yield* Effect.flip(reserve("buyer", "env-2", paid))).toMatchObject({
        reason: "service_capacity",
        detail: "free_pool_full",
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect("free links are used first and extra slots are counted from the rows", () =>
    Effect.gen(function* () {
      const capacity: Capacity = { maxTunnels: 2, freeTunnels: 1, freePoolCap: 10 };
      yield* linked("buyer", "env-1", capacity);
      yield* linked("buyer", "env-2", capacity);
      expect(yield* poolOf("buyer", "env-1")).toBe("free");
      expect(yield* poolOf("buyer", "env-2")).toBe("paid");
      expect(yield* Effect.flip(reserve("buyer", "env-3", capacity))).toMatchObject({
        reason: "account_limit",
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect("paid rows left after an entitlement ends still count toward the limit", () =>
    Effect.gen(function* () {
      const bought: Capacity = { maxTunnels: 4, freeTunnels: 1, freePoolCap: 10 };
      yield* linked("buyer", "env-1", { ...bought, freeTunnels: 0 });
      yield* linked("buyer", "env-2", { ...bought, freeTunnels: 0 });
      yield* linked("buyer", "env-3", { ...bought, freeTunnels: 0 });
      expect(yield* poolOf("buyer", "env-3")).toBe("paid");
      // The entitlement ended: back to 3 free links, none of them recorded free.
      expect(
        yield* Effect.flip(
          reserve("buyer", "env-4", { maxTunnels: 3, freeTunnels: 3, freePoolCap: 10 }),
        ),
      ).toMatchObject({ reason: "account_limit" });
    }).pipe(Effect.provide(layer())),
  );

  it.effect("an override's slots are recorded as granted", () =>
    Effect.gen(function* () {
      yield* reserve("vip", "env-1", {
        maxTunnels: 5,
        freeTunnels: 0,
        extraPool: "granted",
        freePoolCap: 0,
      });
      expect(yield* poolOf("vip", "env-1")).toBe("granted");
    }).pipe(Effect.provide(layer())),
  );
});

describe("service-wide refusals", () => {
  it.effect("the kill switch refuses new machines and keeps linked ones", () =>
    Effect.gen(function* () {
      yield* linked("user-1", "env-1", { maxTunnels: 3 });
      const off: Capacity = { maxTunnels: 3, linksDisabled: true };
      expect(yield* Effect.flip(reserve("user-1", "env-2", off))).toMatchObject({
        reason: "service_capacity",
        detail: "links_disabled",
      });
      expect((yield* reserve("user-1", "env-1", off)).environmentId).toBe("env-1");
    }).pipe(Effect.provide(layer())),
  );

  it.effect("a tunnel already in the count is not counted again when its row is touched", () =>
    Effect.gen(function* () {
      const db = yield* RelayDb.RelayDb;
      yield* linked("user-1", "env-1", { maxTunnels: 3 });
      yield* db.insert(relayTunnelCensus).values({
        id: ManagedEndpointAllocations.CLOUDFLARE_ACCOUNT_CENSUS_ID,
        totalTunnels: 4,
        checkedAt: "2999-01-01T00:00:00.000Z",
      });
      // A reconnect or readiness write moves updated_at, not the tunnel.
      yield* db
        .update(relayManagedEndpointAllocations)
        .set({ updatedAt: "2999-06-01T00:00:00.000Z" })
        .where(where("user-1", "env-1"));
      const capped: Capacity = { maxTunnels: 3, globalCap: 5 };
      expect((yield* reserve("user-2", "env-1", capped)).environmentId).toBe("env-1");
      // That reservation is making a tunnel: it counts for the next one.
      expect(yield* Effect.flip(reserve("user-3", "env-1", capped))).toMatchObject({
        reason: "service_capacity",
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect("checks the Cloudflare account's tunnel count, not only this stage's rows", () =>
    Effect.gen(function* () {
      const db = yield* RelayDb.RelayDb;
      yield* linked("user-1", "env-1", { maxTunnels: 3 });
      // Other stages and hand-made tunnels fill the account.
      yield* db.insert(relayTunnelCensus).values({
        id: ManagedEndpointAllocations.CLOUDFLARE_ACCOUNT_CENSUS_ID,
        totalTunnels: 5,
        checkedAt: "2999-01-01T00:00:00.000Z",
      });
      const capped: Capacity = { maxTunnels: 3, globalCap: 5 };
      expect(yield* Effect.flip(reserve("user-2", "env-1", capped))).toMatchObject({
        reason: "service_capacity",
        globalCap: 5,
        globalActiveTunnels: 5,
      });
      expect((yield* reserve("user-1", "env-1", capped)).environmentId).toBe("env-1");
      // Tunnels recorded after the count are added to it.
      yield* db
        .update(relayTunnelCensus)
        .set({ totalTunnels: 4, checkedAt: "1960-01-01T00:00:00.000Z" });
      expect(yield* Effect.flip(reserve("user-2", "env-1", capped))).toMatchObject({
        reason: "service_capacity",
      });
    }).pipe(Effect.provide(layer())),
  );
});
