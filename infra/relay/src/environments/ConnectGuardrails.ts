/**
 * The cron half of the Connect cost guardrails (1649):
 *
 * - counts every tunnel in the Cloudflare account and records it, so new
 *   tunnels are checked against the whole account (`TunnelCensus`);
 * - alerts the owners in `RELAY_ADMIN_USER_IDS` on their phones once per climb
 *   past 800 and 900 tunnels, and always logs an error line;
 * - ends extra links whose period is over: the account is told at once, and 7
 *   days later the newest managed links over its new limit are unlinked, so
 *   nothing past the limit keeps a tunnel.
 *
 * @module environments/ConnectGuardrails
 */
import { and, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { RelayAgentAwarenessPreferences } from "@specweave-studio/contracts/relay";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import * as Apns from "../agentActivity/ApnsClient.ts";
import * as LiveActivities from "../agentActivity/LiveActivities.ts";
import {
  relayConnectEntitlementEvents,
  relayConnectEntitlements,
  relayEnvironmentLinks,
  relayTunnelCensus,
} from "../persistence/schema.ts";
import { CLOUDFLARE_ACCOUNT_CENSUS_ID } from "./ManagedEndpointAllocations.ts";
import * as ManagedTunnelLimits from "./ManagedTunnelLimits.ts";
import * as TunnelCensus from "./TunnelCensus.ts";

/** Tunnel counts that alert the owners, lowest first. */
export const TUNNEL_ALERT_LEVELS = [800, 900] as const;
/** Below this the alert levels reset, so a later climb alerts again. */
export const TUNNEL_ALERT_RESET_BELOW = 750;
/** Days between telling an account its extra links ended and unlinking what is over. */
export const ENTITLEMENT_NOTICE_DAYS = 7;
const ENTITLEMENTS_PER_RUN = 50;

/** The highest alert level `total` has reached; 0 for none. */
export function tunnelAlertLevel(total: number): number {
  return TUNNEL_ALERT_LEVELS.findLast((level) => total >= level) ?? 0;
}

const decodePreferencesJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(RelayAgentAwarenessPreferences),
);

export class AccountPush extends Context.Service<
  AccountPush,
  {
    /** Best effort: an alert on each of the account's iPhones that allow notifications. */
    readonly push: (input: {
      readonly userId: string;
      readonly kind: string;
      readonly title: string;
      readonly body: string;
    }) => Effect.Effect<number>;
  }
>()("studio-relay/environments/ConnectGuardrails/AccountPush") {}

export const layerAccountPush = Layer.effect(
  AccountPush,
  Effect.gen(function* () {
    const config = yield* RelayConfiguration.RelayConfiguration;
    const liveActivities = yield* LiveActivities.LiveActivities;
    const apns = yield* Apns.ApnsClient;
    return AccountPush.of({
      push: (input) =>
        Effect.gen(function* () {
          if (!config.apns) return 0;
          const targets = yield* liveActivities.listTargets({ userId: input.userId });
          const phones = new Map<string, LiveActivities.TargetRow>();
          for (const target of targets) {
            if (target.platform !== "ios" || target.push_token === null) continue;
            const preferences = Option.getOrNull(decodePreferencesJson(target.preferences_json));
            if (preferences?.notificationsEnabled !== true) continue;
            if (!phones.has(target.device_id)) phones.set(target.device_id, target);
          }
          let sent = 0;
          for (const phone of phones.values()) {
            if (phone.push_token === null) continue;
            const result = yield* apns
              .sendPushNotificationRequest({
                credentials: {
                  ...config.apns,
                  ...(phone.bundle_id ? { bundleId: phone.bundle_id } : {}),
                  ...(phone.aps_environment ? { environment: phone.aps_environment } : {}),
                },
                request: {
                  token: phone.push_token,
                  priority: "10",
                  payload: {
                    aps: {
                      alert: { title: input.title, body: input.body },
                      sound: "default",
                      "thread-id": `specwithcode-notice:${input.kind}`,
                    },
                    noticeKind: input.kind,
                  },
                },
                issuedAtUnixSeconds: Math.floor((yield* DateTime.now).epochMilliseconds / 1_000),
              })
              .pipe(Effect.option);
            if (Option.isSome(result) && result.value.ok) sent += 1;
          }
          return sent;
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not push a Connect notice", {
              kind: input.kind,
              errorTag: (error as { _tag?: string })._tag ?? "error",
            }).pipe(Effect.as(0)),
          ),
        ),
    });
  }),
);

/** Unlinks one machine; any failure leaves the entitlement for the next run. */
export type UnlinkOverLimit<R> = (input: {
  readonly userId: string;
  readonly environmentId: string;
}) => Effect.Effect<boolean, { readonly _tag: string }, R>;

// Small, fixed detail objects for the audit rows.
const toJson = (value: unknown): string => JSON.stringify(value);

export class ConnectGuardrailsPersistenceError extends Schema.TaggedError<ConnectGuardrailsPersistenceError>()(
  "ConnectGuardrailsPersistenceError",
  {
    operation: Schema.Literals(["check-tunnel-count", "end-entitlements"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Connect guardrails '${this.operation}' failed`;
  }
}

export class ConnectGuardrails extends Context.Service<
  ConnectGuardrails,
  {
    /** Counts the account's tunnels, records the total and alerts the owners when it climbs. */
    readonly checkTunnelCount: Effect.Effect<
      { readonly totalTunnels: number; readonly alertedLevel: number },
      TunnelCensus.TunnelCensusError | ConnectGuardrailsPersistenceError
    >;
    /** Tells accounts their extra links ended, and unlinks what is over 7 days later. */
    readonly endExpiredEntitlements: <R>(
      unlink: UnlinkOverLimit<R>,
    ) => Effect.Effect<
      { readonly noticed: number; readonly unlinked: number },
      ConnectGuardrailsPersistenceError | ManagedTunnelLimits.ManagedTunnelLimitPersistenceError,
      R
    >;
  }
>()("studio-relay/environments/ConnectGuardrails") {}

export const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const config = yield* RelayConfiguration.RelayConfiguration;
  const census = yield* TunnelCensus.TunnelCensus;
  const limits = yield* ManagedTunnelLimits.ManagedTunnelLimits;
  const push = yield* AccountPush;
  const crypto = yield* Crypto.Crypto;

  const event = (values: {
    readonly userId: string;
    readonly entitlementId: string | null;
    readonly kind: string;
    readonly detail?: unknown;
  }) =>
    Effect.gen(function* () {
      const now = DateTime.formatIso(yield* DateTime.now);
      const id = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
      yield* db.insert(relayConnectEntitlementEvents).values({
        id,
        userId: values.userId,
        entitlementId: values.entitlementId,
        kind: values.kind,
        detailJson: values.detail === undefined ? null : toJson(values.detail),
        actor: "cron",
        createdAt: now,
      });
    });

  const checkTunnelCount = Effect.gen(function* () {
    const reading = yield* census.refresh;
    const level = tunnelAlertLevel(reading.totalTunnels);
    const now = DateTime.formatIso(yield* DateTime.now);
    if (reading.totalTunnels < TUNNEL_ALERT_RESET_BELOW) {
      yield* db
        .update(relayTunnelCensus)
        .set({ alertedLevel: 0 })
        .where(eq(relayTunnelCensus.id, CLOUDFLARE_ACCOUNT_CENSUS_ID));
      return { totalTunnels: reading.totalTunnels, alertedLevel: 0 };
    }
    if (level === 0) return { totalTunnels: reading.totalTunnels, alertedLevel: 0 };
    yield* Effect.logError("Connect tunnel count is past an alert level", {
      totalTunnels: reading.totalTunnels,
      level,
    });
    // One conditional write claims the alert, so overlapping crons send it once.
    const claimed = yield* db
      .update(relayTunnelCensus)
      .set({ alertedLevel: level, alertedAt: now })
      .where(
        and(
          eq(relayTunnelCensus.id, CLOUDFLARE_ACCOUNT_CENSUS_ID),
          sql`${relayTunnelCensus.alertedLevel} < ${level}`,
        ),
      )
      .returning({ id: relayTunnelCensus.id });
    if (claimed.length > 0) {
      for (const userId of config.adminUserIds ?? []) {
        yield* push.push({
          userId,
          kind: "connect_tunnel_count",
          title: `Connect has ${reading.totalTunnels} tunnels`,
          body: `Past ${level} of Cloudflare's 1,000 included tunnels. New free links stop at the free cap; check the pool or buy capacity before it fills.`,
        });
      }
    }
    return { totalTunnels: reading.totalTunnels, alertedLevel: level };
  }).pipe(
    Effect.catchTags({
      EffectDrizzleQueryError: (cause) =>
        Effect.fail(
          new ConnectGuardrailsPersistenceError({ operation: "check-tunnel-count", cause }),
        ),
    }),
    Effect.withSpan("relay.connect_guardrails.check_tunnel_count"),
  );

  const endExpiredEntitlements = Effect.fn("relay.connect_guardrails.end_expired_entitlements")(
    function* <R>(unlink: UnlinkOverLimit<R>) {
      const nowDateTime = yield* DateTime.now;
      const now = DateTime.formatIso(nowDateTime);
      const noticeCutoff = DateTime.formatIso(
        DateTime.subtract(nowDateTime, { days: ENTITLEMENT_NOTICE_DAYS }),
      );
      let noticed = 0;
      let unlinked = 0;

      // 1. Ended, not yet told.
      const ended = yield* db
        .select()
        .from(relayConnectEntitlements)
        .where(
          and(
            isNotNull(relayConnectEntitlements.periodEnd),
            lte(relayConnectEntitlements.periodEnd, now),
            isNull(relayConnectEntitlements.noticeSentAt),
          ),
        )
        .limit(ENTITLEMENTS_PER_RUN);
      for (const entitlement of ended) {
        const marked = yield* db
          .update(relayConnectEntitlements)
          .set({ noticeSentAt: now, updatedAt: now })
          .where(
            and(
              eq(relayConnectEntitlements.id, entitlement.id),
              isNull(relayConnectEntitlements.noticeSentAt),
            ),
          )
          .returning({ id: relayConnectEntitlements.id });
        if (marked.length === 0) continue;
        noticed += 1;
        yield* event({
          userId: entitlement.userId,
          entitlementId: entitlement.id,
          kind: "notice_sent",
          detail: { extraLinks: entitlement.extraLinks, periodEnd: entitlement.periodEnd },
        });
        yield* push.push({
          userId: entitlement.userId,
          kind: "connect_extra_links_ended",
          title: "Your extra Connect links ended",
          body: `In ${ENTITLEMENT_NOTICE_DAYS} days, machines over your link limit are unlinked, newest first. Unlink one yourself or move it to your own route to choose which.`,
        });
      }

      // 2. Told at least 7 days ago: unlink the newest links over the limit.
      const due = yield* db
        .select()
        .from(relayConnectEntitlements)
        .where(
          and(
            isNotNull(relayConnectEntitlements.periodEnd),
            lte(relayConnectEntitlements.periodEnd, now),
            isNotNull(relayConnectEntitlements.noticeSentAt),
            lte(relayConnectEntitlements.noticeSentAt, noticeCutoff),
          ),
        )
        .limit(ENTITLEMENTS_PER_RUN);
      for (const entitlement of due) {
        const limit = yield* limits.resolve({ userId: entitlement.userId });
        if (limit.maxTunnels !== null) {
          const live = yield* db
            .select({ environmentId: relayEnvironmentLinks.environmentId })
            .from(relayEnvironmentLinks)
            .where(
              and(
                eq(relayEnvironmentLinks.userId, entitlement.userId),
                isNull(relayEnvironmentLinks.revokedAt),
                eq(relayEnvironmentLinks.managedTunnelsEnabled, true),
              ),
            )
            .orderBy(desc(relayEnvironmentLinks.createdAt));
          const over = live.slice(0, Math.max(0, live.length - limit.maxTunnels));
          let allRemoved = true;
          for (const { environmentId } of over) {
            // False means the link was not revoked (a concurrent change):
            // keep the row and try again on the next run.
            const removed = yield* unlink({ userId: entitlement.userId, environmentId }).pipe(
              Effect.catch((error) =>
                Effect.logWarning("Could not unlink a machine over its ended link limit", {
                  environmentId,
                  cause: error,
                }).pipe(Effect.as(false)),
              ),
            );
            allRemoved = allRemoved && removed;
            if (removed) {
              unlinked += 1;
              yield* event({
                userId: entitlement.userId,
                entitlementId: entitlement.id,
                kind: "unlinked_over_limit",
                detail: { environmentId, maxTunnels: limit.maxTunnels },
              });
            }
          }
          // Keep the row for the next run until everything over the limit is gone.
          if (!allRemoved) continue;
        }
        yield* db
          .delete(relayConnectEntitlements)
          .where(eq(relayConnectEntitlements.id, entitlement.id));
        yield* event({
          userId: entitlement.userId,
          entitlementId: entitlement.id,
          kind: "ended",
          detail: { extraLinks: entitlement.extraLinks, periodEnd: entitlement.periodEnd },
        });
      }
      return { noticed, unlinked };
    },
    Effect.catchTags({
      EffectDrizzleQueryError: (cause) =>
        Effect.fail(
          new ConnectGuardrailsPersistenceError({ operation: "end-entitlements", cause }),
        ),
    }),
  );

  return ConnectGuardrails.of({ checkTunnelCount, endExpiredEntitlements });
});

export const layer = Layer.effect(ConnectGuardrails, make);
