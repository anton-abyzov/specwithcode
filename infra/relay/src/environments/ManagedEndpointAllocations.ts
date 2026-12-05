import type {
  RelayManagedEndpoint,
  RelayManagedEndpointOrigin,
} from "@specweave-studio/contracts/relay";
import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/sqlite-core";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as RelayDb from "../db.ts";
import { isManagedEndpointHostname, managedEndpointForHostname } from "../deploymentConfig.ts";
import { relayEnvironmentLinks, relayManagedEndpointAllocations } from "../persistence/schema.ts";
import { ManagedTunnelLimitExceeded } from "./ManagedTunnelLimits.ts";

export interface ManagedEndpointAllocation {
  readonly userId: string;
  readonly environmentId: string;
  readonly hostname: string;
  readonly tunnelId: string | null;
  readonly tunnelName: string;
  readonly dnsRecordId: string | null;
  readonly readyAt: string | null;
  readonly origin: RelayManagedEndpointOrigin | null;
  readonly updatedAt: string;
  readonly generation: number;
  /** When cleanup deleted the recorded tunnel; null once a tunnel is recorded again. */
  readonly tunnelReleasedAt: string | null;
}

export interface ManagedEndpointTunnelAllocation extends ManagedEndpointAllocation {
  readonly recoveryEnabled: boolean;
  /** A live link still uses this allocation. Without one the tunnel is only waiting for teardown. */
  readonly linked: boolean;
}

/** The one `relay_tunnel_census` row: the whole Cloudflare account's tunnel count. */
export const CLOUDFLARE_ACCOUNT_CENSUS_ID = "cloudflare-account";

// D1 allows at most 100 bound parameters per statement.
export const MANAGED_ENDPOINT_ALLOCATION_LOOKUP_BATCH_SIZE = 100;

export function resolveReadyManagedEndpoint(input: {
  readonly allocation: ManagedEndpointAllocation;
  readonly baseDomain: string | undefined;
}): RelayManagedEndpoint | null {
  if (
    !input.baseDomain ||
    input.allocation.readyAt === null ||
    input.allocation.tunnelId === null ||
    input.allocation.dnsRecordId === null ||
    !isManagedEndpointHostname(input.allocation.hostname, input.baseDomain)
  ) {
    return null;
  }
  return managedEndpointForHostname(input.allocation.hostname);
}

export class ManagedEndpointAllocationPersistenceError extends Schema.TaggedError<ManagedEndpointAllocationPersistenceError>()(
  "ManagedEndpointAllocationPersistenceError",
  {
    operation: Schema.Literals([
      "get",
      "reserve",
      "record-tunnel",
      "record-dns",
      "mark-ready",
      "enable-recovery",
      "list-tunnels",
      "lock-tunnel",
      "claim-release",
      "claim-deprovision",
      "clear-dns",
      "remove",
      "remove-claimed",
      "get-by-tunnel-name",
      "mark-tunnel-deleted",
      "list-unlinked",
    ]),
    stage: Schema.Literals(["database-request", "resolve-reservation"]),
    userId: Schema.String,
    environmentId: Schema.String,
    hostname: Schema.optionalKey(Schema.String),
    tunnelName: Schema.optionalKey(Schema.String),
    tunnelId: Schema.optionalKey(Schema.String),
    dnsRecordId: Schema.optionalKey(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Managed endpoint allocation '${this.operation}' failed during '${this.stage}' for user '${this.userId}', environment '${this.environmentId}'`;
  }
}

interface ManagedEndpointAllocationKey {
  readonly userId: string;
  readonly environmentId: string;
}

/** The capacity a slot outside the account's free links draws on. */
export type ManagedEndpointExtraPool = "paid" | "granted";

/**
 * Caps a new allocation must fit under. An allocation with a live managed
 * link always resolves, whatever these say: a linked machine whose tunnel was
 * cleaned up while it slept must always get it back.
 */
export interface ManagedEndpointAllocationCapacity {
  /** Managed machines the account may hold; null means no per-account cap. */
  readonly maxTunnels: number | null;
  /**
   * How many of those draw on the shared free pool. The rest are paid or
   * granted and never wait on the free pool. Unset: all of a finite limit,
   * none of an unlimited one.
   */
  readonly freeTunnels?: number | undefined;
  /** What the slots past `freeTunnels` are recorded as. Default "paid". */
  readonly extraPool?: ManagedEndpointExtraPool | undefined;
  /**
   * Tunnels across all accounts, checked against this stage's rows and against
   * the last Cloudflare count of the whole account; undefined means no cap.
   */
  readonly globalCap?: number | undefined;
  /** Free-pool slots across all accounts; undefined means no free-pool cap. */
  readonly freePoolCap?: number | undefined;
  /** The kill switch: no new managed link at all. */
  readonly linksDisabled?: boolean | undefined;
}

interface ReserveManagedEndpointAllocationInput extends ManagedEndpointAllocationKey {
  readonly hostname: string;
  readonly tunnelName: string;
  readonly capacity?: ManagedEndpointAllocationCapacity;
}

interface RecordManagedEndpointTunnelInput extends ManagedEndpointAllocationKey {
  readonly tunnelId: string;
  readonly generation: number;
}

interface RecordManagedEndpointDnsInput extends ManagedEndpointAllocationKey {
  readonly dnsRecordId: string;
  readonly tunnelId: string;
  readonly generation: number;
}

interface MarkManagedEndpointReadyInput extends ManagedEndpointAllocationKey {
  readonly tunnelId: string;
  readonly generation: number;
  readonly origin: RelayManagedEndpointOrigin;
}

interface ClaimManagedEndpointReleaseInput extends ManagedEndpointAllocationKey {
  readonly tunnelId: string;
  readonly generation: number;
  /** Record that the tunnel is being deleted; set only by the claim that deletes it. */
  readonly markReleased?: boolean;
}

interface EnableManagedEndpointRecoveryInput extends ManagedEndpointAllocationKey {
  readonly tunnelId: string;
  readonly environmentPublicKey: string;
  readonly origin: RelayManagedEndpointOrigin;
}

interface ClaimManagedEndpointDeprovisionInput extends ManagedEndpointAllocationKey {
  readonly generation: number;
}

interface RemoveClaimedManagedEndpointAllocationInput extends ManagedEndpointAllocationKey {
  readonly generation: number;
}

interface ClearClaimedManagedEndpointDnsInput extends ManagedEndpointAllocationKey {
  readonly generation: number;
}

interface MarkManagedEndpointTunnelDeletedInput extends ManagedEndpointAllocationKey {
  readonly tunnelId: string;
}

/** An allocation no live managed link uses any more. */
export interface UnlinkedManagedEndpointAllocation extends ManagedEndpointAllocationKey {
  readonly tunnelName: string;
}

export class ManagedEndpointAllocations extends Context.Service<
  ManagedEndpointAllocations,
  {
    readonly get: (
      input: ManagedEndpointAllocationKey,
    ) => Effect.Effect<ManagedEndpointAllocation | null, ManagedEndpointAllocationPersistenceError>;
    /** The allocation that owns a tunnel name; tunnel names are unique. */
    readonly getByTunnelName: (
      tunnelName: string,
    ) => Effect.Effect<ManagedEndpointAllocation | null, ManagedEndpointAllocationPersistenceError>;
    /**
     * Returns the environment's allocation, inserting it if it does not exist.
     * With `capacity`, the writes themselves check the account and global
     * counts, so concurrent reservations can never exceed either cap. An
     * environment whose allocation has a live managed link still resolves at
     * the limit; an existing allocation without one (in flight, left by a
     * failed link, or revoked with a failed teardown) must fit the caps again.
     * No allocation is created once the account's deletion has started.
     */
    readonly reserve: (
      input: ReserveManagedEndpointAllocationInput,
    ) => Effect.Effect<
      ManagedEndpointAllocation,
      ManagedEndpointAllocationPersistenceError | ManagedTunnelLimitExceeded
    >;
    readonly recordTunnel: (
      input: RecordManagedEndpointTunnelInput,
    ) => Effect.Effect<number | null, ManagedEndpointAllocationPersistenceError>;
    readonly recordDns: (
      input: RecordManagedEndpointDnsInput,
    ) => Effect.Effect<number | null, ManagedEndpointAllocationPersistenceError>;
    readonly markReady: (
      input: MarkManagedEndpointReadyInput,
    ) => Effect.Effect<boolean, ManagedEndpointAllocationPersistenceError>;
    readonly enableRecovery: (
      input: EnableManagedEndpointRecoveryInput,
    ) => Effect.Effect<boolean, ManagedEndpointAllocationPersistenceError>;
    readonly listByTunnelNames: (
      tunnelNames: ReadonlyArray<string>,
    ) => Effect.Effect<
      ReadonlyArray<ManagedEndpointTunnelAllocation>,
      ManagedEndpointAllocationPersistenceError
    >;
    /**
     * Atomically claims the right to delete the allocation's tunnel: succeeds
     * only while the recorded tunnel and generation still match what the
     * caller loaded. A concurrent provision increments `generation` when it
     * records its tunnel, which makes a stale claim fail and keeps the freshly
     * issued tunnel alive.
     */
    readonly claimRelease: (
      input: ClaimManagedEndpointReleaseInput,
    ) => Effect.Effect<number | null, ManagedEndpointAllocationPersistenceError>;
    readonly withClaimedTunnel: <A, E, R>(
      input: ClaimManagedEndpointReleaseInput,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<Option.Option<A>, E | ManagedEndpointAllocationPersistenceError, R>;
    /**
     * Claims the complete allocation for teardown only if its generation still
     * matches the snapshot captured by the unlink operation.
     *
     * Returns the claim generation used by `removeClaimed`, or null when a
     * concurrent provision has already superseded the snapshot.
     */
    readonly claimDeprovision: (
      input: ClaimManagedEndpointDeprovisionInput,
    ) => Effect.Effect<number | null, ManagedEndpointAllocationPersistenceError>;
    /**
     * Forgets the DNS record of an allocation claimed for teardown, once that
     * record is deleted, so a tunnel that could not be deleted yet stops
     * counting toward the global cap. The allocation keeps its tunnel.
     *
     * Returns false when a concurrent provision has superseded the claim.
     */
    readonly clearClaimedDns: (
      input: ClearClaimedManagedEndpointDnsInput,
    ) => Effect.Effect<boolean, ManagedEndpointAllocationPersistenceError>;
    /**
     * Records that Cloudflare confirmed the recorded tunnel deleted, so the
     * allocation stops holding a slot for it. Does nothing once another tunnel
     * is recorded.
     */
    readonly markTunnelDeleted: (
      input: MarkManagedEndpointTunnelDeletedInput,
    ) => Effect.Effect<void, ManagedEndpointAllocationPersistenceError>;
    /**
     * Allocations without a live managed link that were last provisioned
     * before `updatedBefore`: left by an unlink whose teardown did not finish,
     * or by a link that failed part way. Oldest first.
     */
    readonly listUnlinked: (input: {
      readonly updatedBefore: string;
      readonly limit: number;
    }) => Effect.Effect<
      ReadonlyArray<UnlinkedManagedEndpointAllocation>,
      ManagedEndpointAllocationPersistenceError
    >;
    readonly remove: (
      input: ManagedEndpointAllocationKey,
    ) => Effect.Effect<void, ManagedEndpointAllocationPersistenceError>;
    readonly removeClaimed: (
      input: RemoveClaimedManagedEndpointAllocationInput,
    ) => Effect.Effect<boolean, ManagedEndpointAllocationPersistenceError>;
  }
>()("studio-relay/environments/ManagedEndpointAllocations") {}

const allocationSelection = {
  userId: relayManagedEndpointAllocations.userId,
  environmentId: relayManagedEndpointAllocations.environmentId,
  hostname: relayManagedEndpointAllocations.hostname,
  tunnelId: relayManagedEndpointAllocations.tunnelId,
  tunnelName: relayManagedEndpointAllocations.tunnelName,
  dnsRecordId: relayManagedEndpointAllocations.dnsRecordId,
  readyAt: relayManagedEndpointAllocations.readyAt,
  origin: relayManagedEndpointAllocations.origin,
  updatedAt: relayManagedEndpointAllocations.updatedAt,
  generation: relayManagedEndpointAllocations.generation,
  tunnelReleasedAt: relayManagedEndpointAllocations.tunnelReleasedAt,
};

/**
 * How long an allocation without a live managed link still counts as being
 * provisioned. `reserve` runs before the tunnel exists and the link row is
 * written last, so in-flight allocations must count, or two concurrent first
 * links could both fit under the last slot. After this window an allocation
 * left behind by a failed link stops holding the account's slot.
 */
export const MANAGED_ENDPOINT_IN_FLIGHT_WINDOW_MINUTES = 15;

/** The allocation has a live link with managed tunnels enabled. */
const liveManagedLink = sql`exists (
  select 1 from relay_environment_links l
  where l.user_id = a.user_id
    and l.environment_id = a.environment_id
    and l.revoked_at is null
    and l.managed_tunnels_enabled = 1
)`;

/**
 * A tunnel is recorded and Cloudflare has not confirmed it deleted. Cloudflare
 * counts every tunnel that exists, connected or not, so such a tunnel holds
 * its slots whether or not a link still uses it.
 */
const tunnelMayExist = sql`(a.tunnel_id is not null and a.tunnel_deleted_at is null)`;

/**
 * Allocations that hold one of the account's managed machine slots: a live
 * managed link, reserved or touched within the in-flight window, or a tunnel
 * that may still exist (an unlink whose teardown has not finished).
 */
const occupiesAccountSlot = (inFlightSince: string) =>
  sql`(${liveManagedLink} or a.updated_at > ${inFlightSince} or ${tunnelMayExist})`;

/**
 * Allocations that count toward the global cap, which protects the tunnel
 * limit and the DNS zone: every account slot plus any allocation that still
 * holds a DNS record, whether or not a link remains.
 */
const occupiesGlobalSlot = (inFlightSince: string) =>
  sql`(${occupiesAccountSlot(inFlightSince)} or a.dns_record_id is not null)`;

const accountSlotCount = (input: ManagedEndpointAllocationKey, inFlightSince: string) => sql`(
  select count(*) from relay_managed_endpoint_allocations a
  where a.user_id = ${input.userId}
    and a.environment_id <> ${input.environmentId}
    and ${occupiesAccountSlot(inFlightSince)}
)`;

/** The account's other slots recorded against the free pool. */
const accountFreeSlotCount = (input: ManagedEndpointAllocationKey, inFlightSince: string) => sql`(
  select count(*) from relay_managed_endpoint_allocations a
  where a.user_id = ${input.userId}
    and a.environment_id <> ${input.environmentId}
    and a.pool = 'free'
    and ${occupiesAccountSlot(inFlightSince)}
)`;

const globalSlotCount = (input: ManagedEndpointAllocationKey, inFlightSince: string) => sql`(
  select count(*) from relay_managed_endpoint_allocations a
  where not (a.user_id = ${input.userId} and a.environment_id = ${input.environmentId})
    and ${occupiesGlobalSlot(inFlightSince)}
)`;

/** Every account's slots recorded against the free pool, this one excluded. */
const freePoolSlotCount = (input: ManagedEndpointAllocationKey, inFlightSince: string) => sql`(
  select count(*) from relay_managed_endpoint_allocations a
  where not (a.user_id = ${input.userId} and a.environment_id = ${input.environmentId})
    and a.pool = 'free'
    and ${occupiesGlobalSlot(inFlightSince)}
)`;

/**
 * Cloudflare's last count of every tunnel in the account, plus this stage's
 * tunnels recorded since that count and its reservations still making one.
 * The caller's own row is left out. Zero before the first count, so a fresh
 * stage is not refused.
 */
const cloudflareTunnelCount = (
  input: ManagedEndpointAllocationKey,
  inFlightSince: string,
) => sql`coalesce((
  select c.total_tunnels + (
    select count(*) from relay_managed_endpoint_allocations n
    where not (n.user_id = ${input.userId} and n.environment_id = ${input.environmentId})
      and (
        (n.tunnel_recorded_at > c.checked_at and n.tunnel_deleted_at is null)
        or (
          (n.tunnel_id is null or (n.tunnel_deleted_at is not null and n.updated_at > n.tunnel_deleted_at))
          and n.updated_at > ${inFlightSince}
        )
      )
  )
  from relay_tunnel_census c where c.id = ${CLOUDFLARE_ACCOUNT_CENSUS_ID}
), 0)`;

/** No new allocation once the account's deletion has started. */
const notDeleting = (input: ManagedEndpointAllocationKey) => sql`not exists (
  select 1 from relay_account_deletions d where d.user_id = ${input.userId}
)`;

const whereAllocation = (input: ManagedEndpointAllocationKey) =>
  and(
    eq(relayManagedEndpointAllocations.userId, input.userId),
    eq(relayManagedEndpointAllocations.environmentId, input.environmentId),
  );

export const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;

  return ManagedEndpointAllocations.of({
    get: Effect.fn("relay.managed_endpoint_allocations.get")(function* (
      input: ManagedEndpointAllocationKey,
    ) {
      return yield* db
        .select(allocationSelection)
        .from(relayManagedEndpointAllocations)
        .where(whereAllocation(input))
        .limit(1)
        .pipe(
          Effect.map((rows) => rows[0] ?? null),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "get",
                stage: "database-request",
                ...input,
                cause,
              }),
          ),
        );
    }),
    getByTunnelName: Effect.fn("relay.managed_endpoint_allocations.get_by_tunnel_name")(function* (
      tunnelName: string,
    ) {
      return yield* db
        .select(allocationSelection)
        .from(relayManagedEndpointAllocations)
        .where(eq(relayManagedEndpointAllocations.tunnelName, tunnelName))
        .limit(1)
        .pipe(
          Effect.map((rows) => rows[0] ?? null),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "get-by-tunnel-name",
                stage: "database-request",
                userId: "",
                environmentId: "",
                tunnelName,
                cause,
              }),
          ),
        );
    }),
    reserve: Effect.fn("relay.managed_endpoint_allocations.reserve")(function* (
      input: ReserveManagedEndpointAllocationInput,
    ) {
      const { capacity, ...key } = input;
      const reserveError = (cause: unknown) =>
        new ManagedEndpointAllocationPersistenceError({
          operation: "reserve",
          stage: "database-request",
          ...key,
          cause,
        });
      const nowDateTime = yield* DateTime.now;
      const now = DateTime.formatIso(nowDateTime);
      if (capacity === undefined) {
        yield* db
          .insert(relayManagedEndpointAllocations)
          .values({ ...key, createdAt: now, updatedAt: now })
          .onConflictDoNothing()
          .pipe(Effect.mapError(reserveError));
        const allocation = yield* db
          .select(allocationSelection)
          .from(relayManagedEndpointAllocations)
          .where(whereAllocation(key))
          .limit(1)
          .pipe(
            Effect.map((rows) => rows[0]),
            Effect.mapError(reserveError),
          );
        if (allocation !== undefined) {
          return allocation;
        }
        return yield* new ManagedEndpointAllocationPersistenceError({
          operation: "reserve",
          stage: "resolve-reservation",
          ...key,
        });
      }

      // D1 has no row locks or interactive transactions, so the caps are
      // part of the writes, and the batch is one implicit transaction:
      // 1. an existing allocation without a live managed link (in flight, left
      //    by a failed link, or revoked with a failed teardown) is checked
      //    against the caps again, and claims a slot by touching updated_at;
      // 2. a new allocation is inserted only under both caps;
      // 3. an allocation with a live managed link resolves at the limit.
      const inFlightSince = DateTime.formatIso(
        DateTime.subtract(nowDateTime, { minutes: MANAGED_ENDPOINT_IN_FLIGHT_WINDOW_MINUTES }),
      );
      // The account's free links come first and wait on the shared free pool.
      // Slots past them are paid or granted: they never wait on the free pool,
      // so a full pool cannot crowd out what someone paid for.
      const freeTunnels = Math.max(
        0,
        capacity.maxTunnels === null
          ? (capacity.freeTunnels ?? 0)
          : Math.min(capacity.freeTunnels ?? capacity.maxTunnels, capacity.maxTunnels),
      );
      const extraTunnels = capacity.maxTunnels === null ? null : capacity.maxTunnels - freeTunnels;
      const extraPool = capacity.extraPool ?? "paid";
      const accountFree = accountFreeSlotCount(key, inFlightSince);
      const hasFreeLink = freeTunnels > 0 ? sql`${accountFree} < ${freeTunnels}` : sql`0`;
      const freePoolHasRoom =
        capacity.freePoolCap === undefined
          ? sql`1`
          : sql`${freePoolSlotCount(key, inFlightSince)} < ${capacity.freePoolCap}`;
      const takesFreeSlot = sql`(${hasFreeLink} and ${freePoolHasRoom})`;
      // Counted from the rows, not their labels: a slot the free links do not
      // cover is an extra one, however it was recorded when it was linked.
      const takesExtraSlot =
        extraTunnels === null
          ? sql`1`
          : extraTunnels <= 0
            ? sql`0`
            : sql`(${accountSlotCount(key, inFlightSince)} - min(${accountFree}, ${freeTunnels})) < ${extraTunnels}`;
      const slotPool = sql`case when ${takesFreeSlot} then 'free' else ${extraPool} end`;
      const fitsCaps =
        capacity.linksDisabled === true
          ? sql`0`
          : sql`${notDeleting(key)}
        and (${takesFreeSlot} or ${takesExtraSlot})
        ${
          // Leftover paid or granted rows (an ended entitlement, a removed
          // override) still count toward the account's limit.
          capacity.maxTunnels === null
            ? sql``
            : sql`and ${accountSlotCount(key, inFlightSince)} < ${capacity.maxTunnels}`
        }
        ${
          capacity.globalCap === undefined
            ? sql``
            : sql`and ${globalSlotCount(key, inFlightSince)} < ${capacity.globalCap}
              and ${cloudflareTunnelCount(key, inFlightSince)} < ${capacity.globalCap}`
        }`;
      const results = yield* RelayDb.batch(db, [
        RelayDb.rawQuery(sql`
          update relay_managed_endpoint_allocations as a
          set updated_at = ${now}, pool = ${slotPool}, generation = a.generation + 1
          where a.user_id = ${key.userId}
            and a.environment_id = ${key.environmentId}
            and not ${liveManagedLink}
            and ${fitsCaps}
          returning user_id
        `),
        RelayDb.rawQuery(sql`
          insert into relay_managed_endpoint_allocations
            (user_id, environment_id, hostname, tunnel_name, pool, created_at, updated_at)
          select ${key.userId}, ${key.environmentId}, ${key.hostname}, ${key.tunnelName}, ${slotPool}, ${now}, ${now}
          where ${fitsCaps}
          on conflict do nothing
          returning user_id
        `),
        RelayDb.rawQuery(sql`
          select count(*) as live from relay_managed_endpoint_allocations a
          where a.user_id = ${key.userId}
            and a.environment_id = ${key.environmentId}
            and ${liveManagedLink}
        `),
      ]).pipe(Effect.mapError(reserveError));
      const claimed =
        (results[0]?.length ?? 0) > 0 ||
        (results[1]?.length ?? 0) > 0 ||
        Number(results[2]?.[0]?.live ?? 0) > 0;

      if (claimed) {
        const allocation = yield* db
          .select(allocationSelection)
          .from(relayManagedEndpointAllocations)
          .where(whereAllocation(key))
          .limit(1)
          .pipe(
            Effect.map((rows) => rows[0]),
            Effect.mapError(reserveError),
          );
        if (allocation !== undefined) {
          return allocation;
        }
      } else {
        // Nothing was claimed: report which cap refused it. A read here is
        // only for the error; it never decides whether to write.
        const counted = yield* RelayDb.batch(db, [
          RelayDb.rawQuery(
            sql`select ${accountSlotCount(key, inFlightSince)} as account_count,
              ${accountFree} as account_free_count,
              ${globalSlotCount(key, inFlightSince)} as global_count,
              ${freePoolSlotCount(key, inFlightSince)} as free_pool_count,
              ${cloudflareTunnelCount(key, inFlightSince)} as cloudflare_count`,
          ),
        ]).pipe(Effect.mapError(reserveError));
        const count = (column: string) => Number(counted[0]?.[0]?.[column] ?? 0);
        const accountCount = count("account_count");
        const accountFreeCount = count("account_free_count");
        const globalCount = Math.max(count("global_count"), count("cloudflare_count"));
        const freePoolCount = count("free_pool_count");
        const refused = (
          fields: Pick<ManagedTunnelLimitExceeded, "reason"> &
            Partial<
              Pick<ManagedTunnelLimitExceeded, "detail" | "globalCap" | "globalActiveTunnels">
            >,
        ) =>
          new ManagedTunnelLimitExceeded({
            userId: key.userId,
            environmentId: key.environmentId,
            // An unlimited account reports the cap it hit instead.
            maxTunnels: capacity.maxTunnels ?? fields.globalCap ?? accountCount,
            activeTunnels: accountCount,
            ...fields,
          });
        if (capacity.linksDisabled === true) {
          return yield* refused({ reason: "service_capacity", detail: "links_disabled" });
        }
        const accountHasFreeLink = accountFreeCount < freeTunnels;
        const accountHasExtraLink =
          extraTunnels === null ||
          accountCount - Math.min(accountFreeCount, freeTunnels) < extraTunnels;
        if (
          capacity.maxTunnels !== null &&
          ((!accountHasFreeLink && !accountHasExtraLink) || accountCount >= capacity.maxTunnels)
        ) {
          return yield* refused({ reason: "account_limit" });
        }
        if (capacity.globalCap !== undefined && globalCount >= capacity.globalCap) {
          return yield* refused({
            reason: "service_capacity",
            globalCap: capacity.globalCap,
            globalActiveTunnels: globalCount,
          });
        }
        if (capacity.freePoolCap !== undefined && freePoolCount >= capacity.freePoolCap) {
          return yield* refused({
            reason: "service_capacity",
            detail: "free_pool_full",
            globalCap: capacity.freePoolCap,
            globalActiveTunnels: freePoolCount,
          });
        }
      }

      return yield* new ManagedEndpointAllocationPersistenceError({
        operation: "reserve",
        stage: "resolve-reservation",
        ...key,
      });
    }),
    recordTunnel: Effect.fn("relay.managed_endpoint_allocations.record_tunnel")(function* (
      input: RecordManagedEndpointTunnelInput,
    ) {
      const recordedAt = DateTime.formatIso(yield* DateTime.now);
      return yield* db
        .update(relayManagedEndpointAllocations)
        .set({
          tunnelId: input.tunnelId,
          readyAt: sql`case when ${relayManagedEndpointAllocations.tunnelId} = ${input.tunnelId} then ${relayManagedEndpointAllocations.readyAt} else null end`,
          origin: sql`case when ${relayManagedEndpointAllocations.tunnelId} = ${input.tunnelId} then ${relayManagedEndpointAllocations.origin} else null end`,
          // Recovery registration is per tunnel: a replacement must register
          // again before the reaper may treat it as recoverable.
          recoveryEnabledAt: sql`case when ${relayManagedEndpointAllocations.tunnelId} = ${input.tunnelId} then ${relayManagedEndpointAllocations.recoveryEnabledAt} else null end`,
          recoveryEnvironmentPublicKey: sql`case when ${relayManagedEndpointAllocations.tunnelId} = ${input.tunnelId} then ${relayManagedEndpointAllocations.recoveryEnvironmentPublicKey} else null end`,
          tunnelReleasedAt: null,
          tunnelDeletedAt: null,
          updatedAt: recordedAt,
          tunnelRecordedAt: sql`case when ${relayManagedEndpointAllocations.tunnelId} = ${input.tunnelId} then ${relayManagedEndpointAllocations.tunnelRecordedAt} else ${recordedAt} end`,
          generation: sql`${relayManagedEndpointAllocations.generation} + 1`,
        })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ generation: relayManagedEndpointAllocations.generation })
        .pipe(
          Effect.map((rows) => rows[0]?.generation ?? null),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "record-tunnel",
                stage: "database-request",
                ...input,
                cause,
              }),
          ),
        );
    }),
    recordDns: Effect.fn("relay.managed_endpoint_allocations.record_dns")(function* (
      input: RecordManagedEndpointDnsInput,
    ) {
      return yield* db
        .update(relayManagedEndpointAllocations)
        .set({
          dnsRecordId: input.dnsRecordId,
          updatedAt: DateTime.formatIso(yield* DateTime.now),
          generation: sql`${relayManagedEndpointAllocations.generation} + 1`,
        })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.tunnelId, input.tunnelId),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ generation: relayManagedEndpointAllocations.generation })
        .pipe(
          Effect.map((rows) => rows[0]?.generation ?? null),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "record-dns",
                stage: "database-request",
                ...input,
                cause,
              }),
          ),
        );
    }),
    markReady: Effect.fn("relay.managed_endpoint_allocations.mark_ready")(function* (
      input: MarkManagedEndpointReadyInput,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      return yield* db
        .update(relayManagedEndpointAllocations)
        .set({
          readyAt: now,
          origin: input.origin,
          updatedAt: now,
          generation: sql`${relayManagedEndpointAllocations.generation} + 1`,
        })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.tunnelId, input.tunnelId),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ environmentId: relayManagedEndpointAllocations.environmentId })
        .pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "mark-ready",
                stage: "database-request",
                ...input,
                cause,
              }),
          ),
        );
    }),
    enableRecovery: Effect.fn("relay.managed_endpoint_allocations.enable_recovery")(function* (
      input: EnableManagedEndpointRecoveryInput,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      return yield* db
        .update(relayManagedEndpointAllocations)
        .set({
          recoveryEnabledAt: now,
          recoveryEnvironmentPublicKey: input.environmentPublicKey,
          updatedAt: now,
          generation: sql`${relayManagedEndpointAllocations.generation} + 1`,
        })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.tunnelId, input.tunnelId),
            // JSON text equality depends on key order; compare the fields.
            sql`json_extract(${relayManagedEndpointAllocations.origin}, '$.localHttpHost') = ${input.origin.localHttpHost}`,
            sql`json_extract(${relayManagedEndpointAllocations.origin}, '$.localHttpPort') = ${input.origin.localHttpPort}`,
            // One UPDATE statement is atomic in D1, so the link check and the
            // write cannot interleave with a concurrent revoke.
            exists(
              new QueryBuilder()
                .select({ userId: relayEnvironmentLinks.userId })
                .from(relayEnvironmentLinks)
                .where(
                  and(
                    eq(relayEnvironmentLinks.userId, input.userId),
                    eq(relayEnvironmentLinks.environmentId, input.environmentId),
                    eq(relayEnvironmentLinks.environmentPublicKey, input.environmentPublicKey),
                    eq(relayEnvironmentLinks.endpointProviderKind, "cloudflare_tunnel"),
                    isNull(relayEnvironmentLinks.revokedAt),
                  ),
                ),
            ),
          ),
        )
        .returning({ environmentId: relayManagedEndpointAllocations.environmentId })
        .pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "enable-recovery",
                stage: "database-request",
                ...input,
                cause,
              }),
          ),
        );
    }),
    listByTunnelNames: Effect.fn("relay.managed_endpoint_allocations.list_by_tunnel_names")(
      function* (tunnelNames: ReadonlyArray<string>) {
        if (tunnelNames.length === 0) {
          return [];
        }
        const batches = Array.from(
          { length: Math.ceil(tunnelNames.length / MANAGED_ENDPOINT_ALLOCATION_LOOKUP_BATCH_SIZE) },
          (_, index) =>
            tunnelNames.slice(
              index * MANAGED_ENDPOINT_ALLOCATION_LOOKUP_BATCH_SIZE,
              (index + 1) * MANAGED_ENDPOINT_ALLOCATION_LOOKUP_BATCH_SIZE,
            ),
        );
        const results = yield* Effect.forEach(
          batches,
          (batch) =>
            db
              .select({
                ...allocationSelection,
                recoveryEnabledAt: relayManagedEndpointAllocations.recoveryEnabledAt,
                recoveryEnvironmentPublicKey:
                  relayManagedEndpointAllocations.recoveryEnvironmentPublicKey,
                linkedEnvironmentPublicKey: relayEnvironmentLinks.environmentPublicKey,
              })
              .from(relayManagedEndpointAllocations)
              .leftJoin(
                relayEnvironmentLinks,
                and(
                  eq(relayEnvironmentLinks.userId, relayManagedEndpointAllocations.userId),
                  eq(
                    relayEnvironmentLinks.environmentId,
                    relayManagedEndpointAllocations.environmentId,
                  ),
                  isNull(relayEnvironmentLinks.revokedAt),
                ),
              )
              .where(inArray(relayManagedEndpointAllocations.tunnelName, batch))
              .pipe(
                Effect.map((rows) =>
                  rows.map(
                    ({
                      recoveryEnabledAt,
                      recoveryEnvironmentPublicKey,
                      linkedEnvironmentPublicKey,
                      ...allocation
                    }) => ({
                      ...allocation,
                      recoveryEnabled:
                        recoveryEnabledAt !== null &&
                        recoveryEnvironmentPublicKey !== null &&
                        recoveryEnvironmentPublicKey === linkedEnvironmentPublicKey,
                      linked: linkedEnvironmentPublicKey !== null,
                    }),
                  ),
                ),
                Effect.mapError(
                  (cause) =>
                    new ManagedEndpointAllocationPersistenceError({
                      operation: "list-tunnels",
                      stage: "database-request",
                      userId: "*",
                      environmentId: "*",
                      cause,
                    }),
                ),
              ),
          { concurrency: 1 },
        );
        return results.flat();
      },
    ),
    claimRelease: Effect.fn("relay.managed_endpoint_allocations.claim_release")(function* (
      input: ClaimManagedEndpointReleaseInput,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const claimed = yield* db
        .update(relayManagedEndpointAllocations)
        .set({
          generation: sql`${relayManagedEndpointAllocations.generation} + 1`,
          ...(input.markReleased === true ? { tunnelReleasedAt: now, updatedAt: now } : {}),
        })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.tunnelId, input.tunnelId),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ generation: relayManagedEndpointAllocations.generation })
        .pipe(
          Effect.map((rows) => rows[0]?.generation ?? null),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "claim-release",
                stage: "database-request",
                userId: input.userId,
                environmentId: input.environmentId,
                tunnelId: input.tunnelId,
                cause,
              }),
          ),
        );
      return claimed;
    }),
    withClaimedTunnel: Effect.fn("relay.managed_endpoint_allocations.with_claimed_tunnel")(
      function* <A, E, R>(
        input: ClaimManagedEndpointReleaseInput,
        effect: Effect.Effect<A, E, R>,
      ): Effect.fn.Return<Option.Option<A>, E | ManagedEndpointAllocationPersistenceError, R> {
        const lockError = (cause: unknown) =>
          new ManagedEndpointAllocationPersistenceError({
            operation: "lock-tunnel",
            stage: "database-request",
            userId: input.userId,
            environmentId: input.environmentId,
            tunnelId: input.tunnelId,
            cause,
          });
        // D1 has no row locks. Check that the claim is still current, then run
        // the effect. Its writes are conditional on this same generation and
        // bump it, so a competing claim that ran concurrently loses its write.
        const rows = yield* db
          .select({ generation: relayManagedEndpointAllocations.generation })
          .from(relayManagedEndpointAllocations)
          .where(
            and(
              whereAllocation(input),
              eq(relayManagedEndpointAllocations.tunnelId, input.tunnelId),
              eq(relayManagedEndpointAllocations.generation, input.generation),
            ),
          )
          .limit(1)
          .pipe(Effect.mapError(lockError));
        return rows.length === 0 ? Option.none() : Option.some(yield* effect);
      },
    ),
    claimDeprovision: Effect.fn("relay.managed_endpoint_allocations.claim_deprovision")(function* (
      input: ClaimManagedEndpointDeprovisionInput,
    ) {
      const claimed = yield* db
        .update(relayManagedEndpointAllocations)
        // Claims move only the generation: updated_at moves only on provisioning writes,
        // which the in-flight window of the tunnel limit reads.
        .set({ generation: sql`${relayManagedEndpointAllocations.generation} + 1` })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ generation: relayManagedEndpointAllocations.generation })
        .pipe(
          Effect.map((rows) => rows[0]?.generation ?? null),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "claim-deprovision",
                stage: "database-request",
                userId: input.userId,
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
      return claimed;
    }),
    clearClaimedDns: Effect.fn("relay.managed_endpoint_allocations.clear_claimed_dns")(function* (
      input: ClearClaimedManagedEndpointDnsInput,
    ) {
      return yield* db
        .update(relayManagedEndpointAllocations)
        // Like a claim, this leaves updated_at alone: it is not a provisioning write.
        .set({ dnsRecordId: null })
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ userId: relayManagedEndpointAllocations.userId })
        .pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "clear-dns",
                stage: "database-request",
                userId: input.userId,
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
    }),
    markTunnelDeleted: Effect.fn("relay.managed_endpoint_allocations.mark_tunnel_deleted")(
      function* (input: MarkManagedEndpointTunnelDeletedInput) {
        yield* db
          .update(relayManagedEndpointAllocations)
          // Not a provisioning write: updated_at and generation stay as they are.
          .set({ tunnelDeletedAt: DateTime.formatIso(yield* DateTime.now) })
          .where(
            and(
              whereAllocation(input),
              eq(relayManagedEndpointAllocations.tunnelId, input.tunnelId),
            ),
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new ManagedEndpointAllocationPersistenceError({
                  operation: "mark-tunnel-deleted",
                  stage: "database-request",
                  userId: input.userId,
                  environmentId: input.environmentId,
                  tunnelId: input.tunnelId,
                  cause,
                }),
            ),
          );
      },
    ),
    listUnlinked: Effect.fn("relay.managed_endpoint_allocations.list_unlinked")(function* (input: {
      readonly updatedBefore: string;
      readonly limit: number;
    }) {
      const rows = yield* RelayDb.batch(db, [
        RelayDb.rawQuery(sql`
          select a.user_id, a.environment_id, a.tunnel_name
          from relay_managed_endpoint_allocations a
          where not ${liveManagedLink}
            and a.updated_at <= ${input.updatedBefore}
          order by a.updated_at
          limit ${input.limit}
        `),
      ]).pipe(
        Effect.mapError(
          (cause) =>
            new ManagedEndpointAllocationPersistenceError({
              operation: "list-unlinked",
              stage: "database-request",
              userId: "*",
              environmentId: "*",
              cause,
            }),
        ),
      );
      return (rows[0] ?? []).map((row) => ({
        userId: String(row.user_id),
        environmentId: String(row.environment_id),
        tunnelName: String(row.tunnel_name),
      }));
    }),
    remove: Effect.fn("relay.managed_endpoint_allocations.remove")(function* (
      input: ManagedEndpointAllocationKey,
    ) {
      yield* db
        .delete(relayManagedEndpointAllocations)
        .where(whereAllocation(input))
        .pipe(
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "remove",
                stage: "database-request",
                ...input,
                cause,
              }),
          ),
        );
    }),
    removeClaimed: Effect.fn("relay.managed_endpoint_allocations.remove_claimed")(function* (
      input: RemoveClaimedManagedEndpointAllocationInput,
    ) {
      return yield* db
        .delete(relayManagedEndpointAllocations)
        .where(
          and(
            whereAllocation(input),
            eq(relayManagedEndpointAllocations.generation, input.generation),
          ),
        )
        .returning({ userId: relayManagedEndpointAllocations.userId })
        .pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.mapError(
            (cause) =>
              new ManagedEndpointAllocationPersistenceError({
                operation: "remove-claimed",
                stage: "database-request",
                userId: input.userId,
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
    }),
  });
});

export const layer = Layer.effect(ManagedEndpointAllocations, make);
