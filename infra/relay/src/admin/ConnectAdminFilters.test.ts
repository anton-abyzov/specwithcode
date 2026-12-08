import { describe, expect, it } from "@effect/vitest";
import { eq } from "drizzle-orm";
import {
  parseRelayAdminAccountsFilter,
  type RelayAdminAccountsFilterParams,
} from "@specweave-studio/contracts/relayAdmin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import * as ConnectAccounts from "../environments/ConnectAccounts.ts";
import * as ManagedTunnelLimits from "../environments/ManagedTunnelLimits.ts";
import {
  relayConnectEntitlements,
  relayConnectPromos,
  relayManagedTunnelLimits,
} from "../persistence/schema.ts";
import { adminTestConfig, seedConnectAdmin } from "../testing/connectAdminFixtures.ts";
import { layerSqliteRelayDb } from "../testing/sqliteD1.ts";
import * as ConnectAdminQueries from "./ConnectAdminQueries.ts";

const layer = (overrides?: Partial<RelayConfiguration.RelayConfiguration["Service"]>) =>
  Layer.mergeAll(ConnectAdminQueries.layer, ManagedTunnelLimits.layer, ConnectAccounts.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(layerSqliteRelayDb(), RelayConfiguration.layer(adminTestConfig(overrides))),
    ),
  );

const list = (
  params: RelayAdminAccountsFilterParams,
  extra: {
    cursor?: string | undefined;
    limit?: number;
    userIds?: ReadonlyArray<string>;
  } = {},
) =>
  Effect.gen(function* () {
    const queries = yield* ConnectAdminQueries.ConnectAdminQueries;
    return yield* queries.listAccounts({
      limit: extra.limit ?? 50,
      cursor: extra.cursor,
      userIds: extra.userIds,
      filter: parseRelayAdminAccountsFilter(params),
    });
  });

const ids = (params: RelayAdminAccountsFilterParams) =>
  list(params).pipe(Effect.map((page) => page.accounts.map((account) => account.userId)));

/**
 * The seed, newest first: user_key (nothing linked), user_phone (one phone),
 * user_founder (#2, one machine), user_free (one machine), user_owner (#1, two
 * machines, one phone, unlimited override).
 */
describe("the Connect admin's account filters", () => {
  it.effect("filters by machines and phones over every account, and counts the matches", () =>
    Effect.gen(function* () {
      yield* seedConnectAdmin;
      const twoOrMore = yield* list({ machinesMin: "2" });
      expect(twoOrMore.accounts.map((account) => account.userId)).toEqual(["user_owner"]);
      expect(twoOrMore.total).toBe(1);
      expect(yield* ids({ machinesMin: "1" })).toEqual(["user_founder", "user_free", "user_owner"]);
      expect(yield* ids({ machinesMax: "0" })).toEqual(["user_key", "user_phone"]);
      expect(yield* ids({ phonesMin: "1" })).toEqual(["user_phone", "user_owner"]);
      expect(yield* ids({ machinesMin: "1", phonesMax: "0" })).toEqual([
        "user_founder",
        "user_free",
      ]);
      expect((yield* list({})).total).toBe(5);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("filters founders by seat and number, and by plan and machine limit", () =>
    Effect.gen(function* () {
      yield* seedConnectAdmin;
      expect(yield* ids({ founder: "yes" })).toEqual(["user_founder", "user_owner"]);
      expect(yield* ids({ founder: "no" })).toEqual(["user_key", "user_phone", "user_free"]);
      expect(yield* ids({ founderMin: "2", founderMax: "5" })).toEqual(["user_founder"]);
      // A number range means nothing for non-founders, so it is dropped with "no".
      expect(yield* ids({ founder: "no", founderMin: "2" })).toHaveLength(3);
      expect(yield* ids({ plan: "override" })).toEqual(["user_owner"]);
      // Seats are still being granted, so everyone without an override has the founder limit.
      expect(yield* ids({ plan: "free" })).toEqual([]);
      // No limit is above any number.
      expect(yield* ids({ limitMin: "100" })).toEqual(["user_owner"]);
      expect(yield* ids({ limitMax: "100" })).toHaveLength(4);
    }).pipe(Effect.provide(layer({ connectFreeTunnelLimit: 4 }))),
  );

  it.effect("filters by first and last seen", () =>
    Effect.gen(function* () {
      yield* seedConnectAdmin;
      expect(yield* ids({ firstSeenFrom: "2026-10-10T00:00:00.000Z" })).toEqual([
        "user_key",
        "user_phone",
        "user_founder",
      ]);
      expect(yield* ids({ firstSeenBefore: "2026-10-10T00:00:00.000Z" })).toEqual([
        "user_free",
        "user_owner",
      ]);
      // The owner's phone was seen on November 11.
      expect(yield* ids({ lastSeenFrom: "2026-11-01" })).toEqual(["user_owner"]);
      expect(yield* ids({ lastSeenFrom: "2026-10-12", lastSeenBefore: "2026-10-16" })).toEqual([
        "user_key",
        "user_phone",
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("sorts by each field, founders before others, and pages in that order", () =>
    Effect.gen(function* () {
      yield* seedConnectAdmin;
      expect(yield* ids({ sort: "machines" })).toEqual([
        "user_owner",
        "user_free",
        "user_founder",
        "user_phone",
        "user_key",
      ]);
      expect(yield* ids({ sort: "founder", order: "asc" })).toEqual([
        "user_owner",
        "user_founder",
        "user_free",
        "user_key",
        "user_phone",
      ]);
      expect((yield* ids({ sort: "founder", order: "desc" })).slice(0, 2)).toEqual([
        "user_founder",
        "user_owner",
      ]);
      expect((yield* ids({ sort: "last_seen" }))[0]).toBe("user_owner");
      expect((yield* ids({ sort: "limit" }))[0]).toBe("user_owner");
      // Every sort pages without repeating or skipping an account.
      for (const sort of ["first_seen", "last_seen", "machines", "phones", "founder", "limit"]) {
        for (const order of ["asc", "desc"]) {
          const whole = yield* ids({ sort, order });
          const paged: Array<string> = [];
          let cursor: string | undefined;
          for (let guard = 0; guard < 10; guard += 1) {
            const page = yield* list({ sort, order }, { limit: 2, cursor });
            expect(page.total).toBe(5);
            paged.push(...page.accounts.map((account) => account.userId));
            if (page.nextCursor === null) break;
            cursor = page.nextCursor;
          }
          expect(paged).toEqual(whole);
        }
      }
    }).pipe(Effect.provide(layer())),
  );

  it.effect(
    "ends the list on a cursor made for another sort, and keeps the filter on later pages",
    () =>
      Effect.gen(function* () {
        yield* seedConnectAdmin;
        const first = yield* list({ sort: "machines" }, { limit: 2 });
        expect(first.nextCursor).not.toBeNull();
        expect(
          yield* list({ sort: "phones" }, { limit: 2, cursor: first.nextCursor ?? undefined }),
        ).toEqual({ accounts: [], nextCursor: null, total: 0 });
        // A value of the wrong kind for its sort ends the list too.
        const crafted = (parts: ReadonlyArray<unknown>) =>
          btoa(JSON.stringify(parts)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
        for (const [sort, order, value] of [
          ["machines", "desc", "0"],
          ["first_seen", "asc", 0],
          ["constructor", "asc", 0],
        ] as const) {
          expect(
            yield* list(
              { sort, order },
              { limit: 2, cursor: crafted([sort, order, value, "user_1"]) },
            ),
          ).toEqual({ accounts: [], nextCursor: null, total: 0 });
        }
        const filtered = yield* list({ machinesMin: "1" }, { limit: 2 });
        const rest = yield* list(
          { machinesMin: "1" },
          { limit: 2, cursor: filtered.nextCursor ?? undefined },
        );
        expect(rest.accounts.map((account) => account.userId)).toEqual(["user_owner"]);
        expect(rest.nextCursor).toBeNull();
      }).pipe(Effect.provide(layer())),
  );

  it.effect("narrows a search's ids by the filter too", () =>
    Effect.gen(function* () {
      yield* seedConnectAdmin;
      const page = yield* list(
        { machinesMin: "1" },
        { userIds: ["user_owner", "user_phone", "user_key"] },
      );
      expect(page.accounts.map((account) => account.userId)).toEqual(["user_owner"]);
      expect(page.total).toBe(1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("filters on the same plan and limit each row shows, paid links included", () =>
    Effect.gen(function* () {
      yield* seedConnectAdmin;
      const db = yield* RelayDb.RelayDb;
      yield* db.insert(relayManagedTunnelLimits).values({
        userId: "user_phone",
        maxTunnels: 7,
        unlimited: false,
        createdAt: "2026-10-12T00:00:00.000Z",
        updatedAt: "2026-10-12T00:00:00.000Z",
      });
      yield* db.insert(relayConnectEntitlements).values([
        {
          id: "ent-1",
          userId: "user_free",
          extraLinks: 3,
          source: "manual",
          periodEnd: null,
          createdAt: "2026-10-05T00:00:00.000Z",
          updatedAt: "2026-10-05T00:00:00.000Z",
        },
        {
          id: "ent-2",
          userId: "user_key",
          extraLinks: 9,
          source: "manual",
          periodEnd: "2020-01-01T00:00:00.000Z",
          createdAt: "2026-10-05T00:00:00.000Z",
          updatedAt: "2026-10-05T00:00:00.000Z",
        },
      ]);
      const agree = Effect.gen(function* () {
        const { accounts } = yield* list({});
        for (const account of accounts) {
          const { maxMachines, source } = account.limit;
          const exact =
            maxMachines === null
              ? { plan: source, limitMin: "1000000" }
              : { plan: source, limitMin: String(maxMachines), limitMax: String(maxMachines) };
          expect(yield* ids(exact)).toContain(account.userId);
          // One below the shown limit no longer matches it.
          if (maxMachines !== null && maxMachines > 0) {
            expect(yield* ids({ limitMax: String(maxMachines - 1) })).not.toContain(account.userId);
          }
        }
        return accounts.length;
      });
      expect(yield* agree).toBe(5);
      yield* db
        .update(relayConnectPromos)
        .set({ grantsOpen: false })
        .where(eq(relayConnectPromos.id, ConnectAccounts.FOUNDERS_PROMO_ID));
      expect(yield* agree).toBe(5);
      // The closed promo: user_free is on the free plan with its 3 paid links.
      expect(yield* ids({ plan: "free", limitMin: "7", limitMax: "7" })).toEqual(["user_free"]);
      // The test clock starts in 1970, so the 2020 period has not ended: 4 + 9.
      expect(yield* ids({ plan: "free", limitMin: "13" })).toEqual(["user_key"]);
    }).pipe(Effect.provide(layer({ connectFreeTunnelLimit: 4 }))),
  );
});

describe("reading the filters", () => {
  it("drops values that are not whole numbers, known words or ISO times", () => {
    const filter = parseRelayAdminAccountsFilter({
      machinesMin: "2",
      machinesMax: "-1",
      phonesMin: "1.5",
      phonesMax: "abc",
      founder: "maybe",
      plan: "gold",
      limitMin: "99999999",
      firstSeenFrom: "yesterday",
      lastSeenFrom: "2026-12-01",
      sort: "email",
      order: "sideways",
    });
    expect(filter).toMatchObject({
      machines: { min: 2, max: null },
      phones: { min: null, max: null },
      founder: null,
      plan: null,
      limit: { min: null, max: null },
      firstSeen: { from: null, before: null },
      lastSeen: { from: "2026-12-01T00:00:00.000Z", before: null },
      sort: "first_seen",
      order: "desc",
    });
  });
});
