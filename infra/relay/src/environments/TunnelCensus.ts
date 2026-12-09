/**
 * The count of every tunnel in the Cloudflare account.
 *
 * Cloudflare includes 1,000 tunnels per account and blocks creating more
 * until capacity is bought in advance; every tunnel that exists counts,
 * connected or not, and every relay stage shares the same account. One
 * stage's allocation rows cannot see the others' tunnels or a tunnel left
 * without a row, so the cron reads the total from Cloudflare and new tunnels
 * are checked against it (see `ManagedEndpointAllocations.reserve`).
 *
 * @module environments/TunnelCensus
 */
import { sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as RelayDb from "../db.ts";
import { relayTunnelCensus } from "../persistence/schema.ts";
import { CLOUDFLARE_ACCOUNT_CENSUS_ID } from "./ManagedEndpointAllocations.ts";
import * as ManagedEndpointProvider from "./ManagedEndpointProvider.ts";

export { CLOUDFLARE_ACCOUNT_CENSUS_ID };

export class TunnelCensusError extends Schema.TaggedError<TunnelCensusError>()(
  "TunnelCensusError",
  {
    operation: Schema.Literals(["count", "record", "read"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Tunnel census '${this.operation}' failed`;
  }
}

export interface TunnelCensusReading {
  readonly totalTunnels: number;
  readonly checkedAt: string;
}

export class TunnelCensus extends Context.Service<
  TunnelCensus,
  {
    /** Counts every tunnel in the account at Cloudflare and records the total. */
    readonly refresh: Effect.Effect<TunnelCensusReading, TunnelCensusError>;
    /** The last recorded count; null before the first one. */
    readonly latest: Effect.Effect<TunnelCensusReading | null, TunnelCensusError>;
  }
>()("studio-relay/environments/TunnelCensus") {}

export const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const tunnels = yield* ManagedEndpointProvider.ManagedEndpointTunnelClient;

  const refresh = Effect.gen(function* () {
    // No name prefix: other stages and tunnels made by hand share the limit.
    const page = yield* tunnels
      .list({ isDeleted: false, page: 1, perPage: 1 })
      .pipe(Effect.mapError((cause) => new TunnelCensusError({ operation: "count", cause })));
    const totalTunnels = page.resultInfo?.totalCount;
    if (typeof totalTunnels !== "number" || !Number.isSafeInteger(totalTunnels)) {
      return yield* new TunnelCensusError({
        operation: "count",
        cause: "Cloudflare returned no total tunnel count",
      });
    }
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    yield* db
      .insert(relayTunnelCensus)
      .values({ id: CLOUDFLARE_ACCOUNT_CENSUS_ID, totalTunnels, checkedAt })
      .onConflictDoUpdate({
        target: relayTunnelCensus.id,
        set: { totalTunnels, checkedAt },
      })
      .pipe(Effect.mapError((cause) => new TunnelCensusError({ operation: "record", cause })));
    yield* Effect.annotateCurrentSpan({ "relay.tunnel_census.total": totalTunnels });
    return { totalTunnels, checkedAt };
  }).pipe(Effect.withSpan("relay.tunnel_census.refresh"));

  const latest = db
    .select({
      totalTunnels: relayTunnelCensus.totalTunnels,
      checkedAt: relayTunnelCensus.checkedAt,
    })
    .from(relayTunnelCensus)
    .where(sql`${relayTunnelCensus.id} = ${CLOUDFLARE_ACCOUNT_CENSUS_ID}`)
    .limit(1)
    .pipe(
      Effect.map((rows) => rows[0] ?? null),
      Effect.mapError((cause) => new TunnelCensusError({ operation: "read", cause })),
    );

  return TunnelCensus.of({ refresh, latest });
});

export const layer = Layer.effect(TunnelCensus, make);
