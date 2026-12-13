import type {
  RelayClientEnvironmentRecord,
  RelayEnvironmentLinkProofPayload,
  RelayEnvironmentLinkRequest,
  RelayManagedEndpoint,
} from "@specweave-studio/contracts/relay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { and, eq, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/sqlite-core";

import * as RelayDb from "../db.ts";
import { relayEnvironmentCredentials, relayEnvironmentLinks } from "../persistence/schema.ts";

export interface RelayLinkedEnvironmentRecord extends RelayClientEnvironmentRecord {
  readonly environmentPublicKey: string;
}

export interface AgentAwarenessDeliveryUserRecord {
  readonly userId: string;
  readonly notificationsEnabled: boolean;
  readonly liveActivitiesEnabled: boolean;
}

export class EnvironmentLinkUpsertPersistenceError extends Schema.TaggedError<EnvironmentLinkUpsertPersistenceError>()(
  "EnvironmentLinkUpsertPersistenceError",
  {
    userId: Schema.String,
    environmentId: Schema.String,
    deviceId: Schema.optionalKey(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to persist environment link for user '${this.userId}', environment '${this.environmentId}'`;
  }
}

/** The stored link is active under another key, so the write did not apply. */
export class EnvironmentLinkKeyConflict extends Schema.TaggedError<EnvironmentLinkKeyConflict>()(
  "EnvironmentLinkKeyConflict",
  { userId: Schema.String, environmentId: Schema.String },
) {
  override get message(): string {
    return `Environment '${this.environmentId}' is linked for user '${this.userId}' under another key`;
  }
}

export class EnvironmentLinkUserListPersistenceError extends Schema.TaggedError<EnvironmentLinkUserListPersistenceError>()(
  "EnvironmentLinkUserListPersistenceError",
  {
    environmentId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Environment link user query 'list-delivery-users' failed for environment '${this.environmentId}'`;
  }
}

export class EnvironmentLinkListPersistenceError extends Schema.TaggedError<EnvironmentLinkListPersistenceError>()(
  "EnvironmentLinkListPersistenceError",
  {
    userId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to list environment links for user '${this.userId}'`;
  }
}

export class EnvironmentLinkLookupPersistenceError extends Schema.TaggedError<EnvironmentLinkLookupPersistenceError>()(
  "EnvironmentLinkLookupPersistenceError",
  {
    userId: Schema.String,
    environmentId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to look up environment link for user '${this.userId}', environment '${this.environmentId}'`;
  }
}

export class EnvironmentLinkEnvironmentLookupPersistenceError extends Schema.TaggedError<EnvironmentLinkEnvironmentLookupPersistenceError>()(
  "EnvironmentLinkEnvironmentLookupPersistenceError",
  {
    environmentId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to look up active managed links for environment '${this.environmentId}'`;
  }
}

export class EnvironmentLinkRevokePersistenceError extends Schema.TaggedError<EnvironmentLinkRevokePersistenceError>()(
  "EnvironmentLinkRevokePersistenceError",
  {
    userId: Schema.String,
    environmentId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to revoke environment link for user '${this.userId}', environment '${this.environmentId}'`;
  }
}

export class EnvironmentLinks extends Context.Service<
  EnvironmentLinks,
  {
    readonly upsert: (input: {
      readonly userId: string;
      readonly request: RelayEnvironmentLinkRequest;
      readonly proof: RelayEnvironmentLinkProofPayload;
      readonly endpoint: RelayManagedEndpoint;
      /** Account-salted hardware identity; kept as stored when absent. */
      readonly hardwareIdentity?: string | undefined;
      /** The peppered install hash (1649); kept as stored when absent. */
      readonly installHash?: string | undefined;
      /** Carries the webhook-hold opt-in over from a replaced link of the same machine. */
      readonly inheritHoldWebhooksWhileOffline?: boolean | undefined;
    }) => Effect.Effect<void, EnvironmentLinkUpsertPersistenceError | EnvironmentLinkKeyConflict>;
    /**
     * The user's other active links made from the same machine (same
     * account-salted hardware identity), excluding one environment.
     */
    readonly findActiveForHardware: (input: {
      readonly userId: string;
      readonly hardwareIdentity: string;
      readonly excludeEnvironmentId: string;
    }) => Effect.Effect<
      ReadonlyArray<{
        readonly environmentId: string;
        readonly environmentPublicKey: string;
        readonly holdWebhooksWhileOffline: boolean;
      }>,
      EnvironmentLinkLookupPersistenceError
    >;
    /** Active links proven by one environment key that have no hardware identity yet. */
    readonly listActiveWithoutHardware: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
    }) => Effect.Effect<
      ReadonlyArray<{ readonly userId: string }>,
      EnvironmentLinkEnvironmentLookupPersistenceError
    >;
    /** Sets the hardware identity on one active link that has none yet. */
    readonly setHardwareIdentity: (input: {
      readonly userId: string;
      readonly environmentId: string;
      readonly environmentPublicKey: string;
      readonly hardwareIdentity: string;
    }) => Effect.Effect<boolean, EnvironmentLinkEnvironmentLookupPersistenceError>;
    readonly listDeliveryUsersForEnvironment: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
    }) => Effect.Effect<
      ReadonlyArray<AgentAwarenessDeliveryUserRecord>,
      EnvironmentLinkUserListPersistenceError
    >;
    readonly listForUser: (input: {
      readonly userId: string;
    }) => Effect.Effect<
      ReadonlyArray<RelayClientEnvironmentRecord>,
      EnvironmentLinkListPersistenceError
    >;
    readonly getForUser: (input: {
      readonly userId: string;
      readonly environmentId: string;
    }) => Effect.Effect<RelayLinkedEnvironmentRecord | null, EnvironmentLinkLookupPersistenceError>;
    /**
     * Active relay-managed links for an environment, narrowed to one user or to
     * links proven by one environment key. The environment id alone is public
     * and any account can link it, so callers acting on it must narrow.
     */
    readonly findActiveManagedForEnvironment: (input: {
      readonly environmentId: string;
      readonly userId?: string;
      readonly environmentPublicKey?: string;
    }) => Effect.Effect<
      ReadonlyArray<
        RelayLinkedEnvironmentRecord & {
          readonly userId: string;
          readonly holdWebhooksWhileOffline: boolean;
        }
      >,
      EnvironmentLinkEnvironmentLookupPersistenceError
    >;
    /** Sets the webhook-hold opt-in on the active links proven by one environment key. */
    readonly setHoldWebhooksWhileOffline: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
      readonly holdWebhooksWhileOffline: boolean;
    }) => Effect.Effect<void, EnvironmentLinkEnvironmentLookupPersistenceError>;
    /**
     * Revokes the user's active link. With `environmentPublicKey`, the same
     * atomic batch also revokes that key's credentials once no active link
     * uses them.
     */
    readonly revokeForUser: (input: {
      readonly userId: string;
      readonly environmentId: string;
      readonly environmentPublicKey?: string;
    }) => Effect.Effect<boolean, EnvironmentLinkRevokePersistenceError>;
  }
>()("studio-relay/environments/EnvironmentLinks") {}

function agentAwarenessDeliveryUserKeyCondition(input: {
  readonly environmentId: string;
  readonly environmentPublicKey: string;
}) {
  return and(
    eq(relayEnvironmentLinks.environmentId, input.environmentId),
    isNull(relayEnvironmentLinks.revokedAt),
    or(
      eq(relayEnvironmentLinks.notificationsEnabled, true),
      eq(relayEnvironmentLinks.liveActivitiesEnabled, true),
    ),
    eq(relayEnvironmentLinks.environmentPublicKey, input.environmentPublicKey),
  );
}

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;

  return EnvironmentLinks.of({
    upsert: Effect.fn("relay.environment_links.upsert")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.environment_id": input.proof.environmentId,
      });
      const now = DateTime.formatIso(yield* DateTime.now);
      const { request, proof } = input;
      const environmentId = proof.environmentId;
      // The webhook-hold opt-in belongs to the environment: a new or re-made
      // link carries it over from the environment's other active links. Only
      // links proven by the same key count; an environment id is public, so
      // anyone can link one and switch the opt-in on for their own link.
      const inheritedHoldWebhooks = input.inheritHoldWebhooksWhileOffline
        ? sql<boolean>`1`
        : sql<boolean>`EXISTS (
        SELECT 1 FROM ${relayEnvironmentLinks} AS other
        WHERE other.environment_id = ${environmentId}
          AND other.environment_public_key = ${proof.environmentPublicKey}
          AND other.revoked_at IS NULL
          AND other.hold_webhooks_while_offline
      )`;
      const { endpoint } = input;
      const upsertLink = db
        .insert(relayEnvironmentLinks)
        .values({
          userId: input.userId,
          environmentId,
          holdWebhooksWhileOffline: inheritedHoldWebhooks,
          environmentLabel: proof.descriptor.label,
          environmentPublicKey: proof.environmentPublicKey,
          endpointHttpBaseUrl: endpoint.httpBaseUrl,
          endpointWsBaseUrl: endpoint.wsBaseUrl,
          endpointProviderKind: endpoint.providerKind,
          notificationsEnabled: request.notificationsEnabled,
          liveActivitiesEnabled: request.liveActivitiesEnabled,
          managedTunnelsEnabled: request.managedTunnelsEnabled,
          createdByDeviceId: request.deviceId ?? null,
          hardwareIdentity: input.hardwareIdentity ?? null,
          installHash: input.installHash ?? null,
          revokedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [relayEnvironmentLinks.userId, relayEnvironmentLinks.environmentId],
          set: {
            environmentPublicKey: proof.environmentPublicKey,
            environmentLabel: proof.descriptor.label,
            endpointHttpBaseUrl: endpoint.httpBaseUrl,
            endpointWsBaseUrl: endpoint.wsBaseUrl,
            endpointProviderKind: endpoint.providerKind,
            notificationsEnabled: request.notificationsEnabled,
            liveActivitiesEnabled: request.liveActivitiesEnabled,
            managedTunnelsEnabled: request.managedTunnelsEnabled,
            createdByDeviceId: request.deviceId ?? null,
            revokedAt: null,
            updatedAt: now,
            holdWebhooksWhileOffline: inheritedHoldWebhooks,
            ...(input.hardwareIdentity === undefined
              ? {}
              : { hardwareIdentity: input.hardwareIdentity }),
            ...(input.installHash === undefined ? {} : { installHash: input.installHash }),
          },
          // The linker checked the stored key before provisioning, but two
          // links can race past that read. The write keeps the check: an
          // active link moves to no other key.
          setWhere: sql`${relayEnvironmentLinks.revokedAt} IS NOT NULL OR ${relayEnvironmentLinks.environmentPublicKey} = ${proof.environmentPublicKey}`,
        })
        .returning({ userId: relayEnvironmentLinks.userId });
      // One machine key belongs to one account at a time. A machine that links
      // under another account ends the previous account's link in the same
      // atomic batch, so no moment has both accounts receiving its pushes and
      // routes. Runs after the upsert, whose webhook-hold inheritance still sees
      // the previous link. Credentials stay: they belong to the key, which the
      // new link uses.
      const revokeOtherAccounts = db
        .update(relayEnvironmentLinks)
        .set({ revokedAt: now, updatedAt: now })
        .where(
          and(
            eq(relayEnvironmentLinks.environmentId, environmentId),
            eq(relayEnvironmentLinks.environmentPublicKey, proof.environmentPublicKey),
            ne(relayEnvironmentLinks.userId, input.userId),
            isNull(relayEnvironmentLinks.revokedAt),
            // Only when the upsert applied: a refused write ends nothing.
            sql`EXISTS (
        SELECT 1 FROM ${relayEnvironmentLinks} AS own
        WHERE own.user_id = ${input.userId}
          AND own.environment_id = ${environmentId}
          AND own.environment_public_key = ${proof.environmentPublicKey}
          AND own.revoked_at IS NULL
      )`,
          ),
        );
      const [applied] = yield* RelayDb.batch(db, [upsertLink, revokeOtherAccounts]).pipe(
        Effect.mapError(
          (cause) =>
            new EnvironmentLinkUpsertPersistenceError({
              userId: input.userId,
              environmentId,
              ...(request.deviceId === undefined ? {} : { deviceId: request.deviceId }),
              cause,
            }),
        ),
      );
      if (applied === undefined || applied.length === 0) {
        return yield* new EnvironmentLinkKeyConflict({ userId: input.userId, environmentId });
      }
    }),

    findActiveForHardware: Effect.fn("relay.environment_links.find_active_for_hardware")(
      function* (input) {
        return yield* db
          .select({
            environmentId: relayEnvironmentLinks.environmentId,
            environmentPublicKey: relayEnvironmentLinks.environmentPublicKey,
            holdWebhooksWhileOffline: relayEnvironmentLinks.holdWebhooksWhileOffline,
          })
          .from(relayEnvironmentLinks)
          .where(
            and(
              eq(relayEnvironmentLinks.userId, input.userId),
              eq(relayEnvironmentLinks.hardwareIdentity, input.hardwareIdentity),
              isNull(relayEnvironmentLinks.revokedAt),
              ne(relayEnvironmentLinks.environmentId, input.excludeEnvironmentId),
            ),
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new EnvironmentLinkLookupPersistenceError({
                  userId: input.userId,
                  environmentId: input.excludeEnvironmentId,
                  cause,
                }),
            ),
          );
      },
    ),

    listActiveWithoutHardware: Effect.fn("relay.environment_links.list_active_without_hardware")(
      function* (input) {
        return yield* db
          .select({ userId: relayEnvironmentLinks.userId })
          .from(relayEnvironmentLinks)
          .where(
            and(
              eq(relayEnvironmentLinks.environmentId, input.environmentId),
              eq(relayEnvironmentLinks.environmentPublicKey, input.environmentPublicKey),
              isNull(relayEnvironmentLinks.revokedAt),
              isNull(relayEnvironmentLinks.hardwareIdentity),
            ),
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new EnvironmentLinkEnvironmentLookupPersistenceError({
                  environmentId: input.environmentId,
                  cause,
                }),
            ),
          );
      },
    ),

    setHardwareIdentity: Effect.fn("relay.environment_links.set_hardware_identity")(
      function* (input) {
        const rows = yield* db
          .update(relayEnvironmentLinks)
          .set({ hardwareIdentity: input.hardwareIdentity })
          .where(
            and(
              eq(relayEnvironmentLinks.userId, input.userId),
              eq(relayEnvironmentLinks.environmentId, input.environmentId),
              eq(relayEnvironmentLinks.environmentPublicKey, input.environmentPublicKey),
              isNull(relayEnvironmentLinks.revokedAt),
              isNull(relayEnvironmentLinks.hardwareIdentity),
            ),
          )
          .returning({ environmentId: relayEnvironmentLinks.environmentId })
          .pipe(
            Effect.mapError(
              (cause) =>
                new EnvironmentLinkEnvironmentLookupPersistenceError({
                  environmentId: input.environmentId,
                  cause,
                }),
            ),
          );
        return rows.length > 0;
      },
    ),

    listDeliveryUsersForEnvironment: Effect.fn(
      "relay.environment_links.list_delivery_users_for_environment",
    )(function* (input) {
      yield* Effect.annotateCurrentSpan({ "relay.environment_id": input.environmentId });
      return yield* db
        .select({
          userId: relayEnvironmentLinks.userId,
          notificationsEnabled: relayEnvironmentLinks.notificationsEnabled,
          liveActivitiesEnabled: relayEnvironmentLinks.liveActivitiesEnabled,
        })
        .from(relayEnvironmentLinks)
        .where(agentAwarenessDeliveryUserKeyCondition(input))
        .pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              userId: row.userId,
              notificationsEnabled: row.notificationsEnabled,
              liveActivitiesEnabled: row.liveActivitiesEnabled,
            })),
          ),
          Effect.mapError(
            (cause) =>
              new EnvironmentLinkUserListPersistenceError({
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
    }),

    listForUser: Effect.fn("relay.environment_links.list_for_user")(function* (input) {
      return yield* db
        .select({
          environmentId: relayEnvironmentLinks.environmentId,
          environmentLabel: relayEnvironmentLinks.environmentLabel,
          endpointHttpBaseUrl: relayEnvironmentLinks.endpointHttpBaseUrl,
          endpointWsBaseUrl: relayEnvironmentLinks.endpointWsBaseUrl,
          endpointProviderKind: relayEnvironmentLinks.endpointProviderKind,
          createdAt: relayEnvironmentLinks.createdAt,
        })
        .from(relayEnvironmentLinks)
        .where(
          and(
            eq(relayEnvironmentLinks.userId, input.userId),
            isNull(relayEnvironmentLinks.revokedAt),
          ),
        )
        .pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              environmentId: row.environmentId as RelayClientEnvironmentRecord["environmentId"],
              label:
                row.environmentLabel.trim().length > 0 ? row.environmentLabel : row.environmentId,
              endpoint: {
                httpBaseUrl: row.endpointHttpBaseUrl,
                wsBaseUrl: row.endpointWsBaseUrl,
                providerKind:
                  row.endpointProviderKind as RelayClientEnvironmentRecord["endpoint"]["providerKind"],
              },
              linkedAt: row.createdAt,
            })),
          ),
          Effect.mapError(
            (cause) =>
              new EnvironmentLinkListPersistenceError({
                userId: input.userId,
                cause,
              }),
          ),
        );
    }),

    getForUser: Effect.fn("relay.environment_links.get_for_user")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.environment_id": input.environmentId,
      });
      return yield* db
        .select({
          environmentId: relayEnvironmentLinks.environmentId,
          environmentLabel: relayEnvironmentLinks.environmentLabel,
          environmentPublicKey: relayEnvironmentLinks.environmentPublicKey,
          endpointHttpBaseUrl: relayEnvironmentLinks.endpointHttpBaseUrl,
          endpointWsBaseUrl: relayEnvironmentLinks.endpointWsBaseUrl,
          endpointProviderKind: relayEnvironmentLinks.endpointProviderKind,
          createdAt: relayEnvironmentLinks.createdAt,
        })
        .from(relayEnvironmentLinks)
        .where(
          and(
            eq(relayEnvironmentLinks.userId, input.userId),
            eq(relayEnvironmentLinks.environmentId, input.environmentId),
            isNull(relayEnvironmentLinks.revokedAt),
          ),
        )
        .limit(1)
        .pipe(
          Effect.map((rows) => {
            const row = rows[0];
            return row
              ? {
                  environmentId: row.environmentId as RelayClientEnvironmentRecord["environmentId"],
                  label:
                    row.environmentLabel.trim().length > 0
                      ? row.environmentLabel
                      : row.environmentId,
                  endpoint: {
                    httpBaseUrl: row.endpointHttpBaseUrl,
                    wsBaseUrl: row.endpointWsBaseUrl,
                    providerKind:
                      row.endpointProviderKind as RelayClientEnvironmentRecord["endpoint"]["providerKind"],
                  },
                  environmentPublicKey: row.environmentPublicKey,
                  linkedAt: row.createdAt,
                }
              : null;
          }),
          Effect.mapError(
            (cause) =>
              new EnvironmentLinkLookupPersistenceError({
                userId: input.userId,
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
    }),

    findActiveManagedForEnvironment: Effect.fn(
      "relay.environment_links.find_active_managed_for_environment",
    )(function* (input) {
      yield* Effect.annotateCurrentSpan({ "relay.environment_id": input.environmentId });
      return yield* db
        .select({
          userId: relayEnvironmentLinks.userId,
          environmentId: relayEnvironmentLinks.environmentId,
          environmentLabel: relayEnvironmentLinks.environmentLabel,
          environmentPublicKey: relayEnvironmentLinks.environmentPublicKey,
          endpointHttpBaseUrl: relayEnvironmentLinks.endpointHttpBaseUrl,
          endpointWsBaseUrl: relayEnvironmentLinks.endpointWsBaseUrl,
          endpointProviderKind: relayEnvironmentLinks.endpointProviderKind,
          createdAt: relayEnvironmentLinks.createdAt,
          holdWebhooksWhileOffline: relayEnvironmentLinks.holdWebhooksWhileOffline,
        })
        .from(relayEnvironmentLinks)
        .where(
          and(
            eq(relayEnvironmentLinks.environmentId, input.environmentId),
            isNull(relayEnvironmentLinks.revokedAt),
            eq(relayEnvironmentLinks.endpointProviderKind, "cloudflare_tunnel"),
            eq(relayEnvironmentLinks.managedTunnelsEnabled, true),
            input.userId === undefined ? undefined : eq(relayEnvironmentLinks.userId, input.userId),
            input.environmentPublicKey === undefined
              ? undefined
              : eq(relayEnvironmentLinks.environmentPublicKey, input.environmentPublicKey),
          ),
        )
        // At most one row per user who linked this environment.
        .pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              userId: row.userId,
              environmentId: row.environmentId as RelayClientEnvironmentRecord["environmentId"],
              label:
                row.environmentLabel.trim().length > 0 ? row.environmentLabel : row.environmentId,
              endpoint: {
                httpBaseUrl: row.endpointHttpBaseUrl,
                wsBaseUrl: row.endpointWsBaseUrl,
                providerKind:
                  row.endpointProviderKind as RelayClientEnvironmentRecord["endpoint"]["providerKind"],
              },
              environmentPublicKey: row.environmentPublicKey,
              linkedAt: row.createdAt,
              holdWebhooksWhileOffline: row.holdWebhooksWhileOffline,
            })),
          ),
          Effect.mapError(
            (cause) =>
              new EnvironmentLinkEnvironmentLookupPersistenceError({
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
    }),

    setHoldWebhooksWhileOffline: Effect.fn(
      "relay.environment_links.set_hold_webhooks_while_offline",
    )(function* (input) {
      yield* Effect.annotateCurrentSpan({ "relay.environment_id": input.environmentId });
      yield* db
        .update(relayEnvironmentLinks)
        .set({ holdWebhooksWhileOffline: input.holdWebhooksWhileOffline })
        .where(
          and(
            eq(relayEnvironmentLinks.environmentId, input.environmentId),
            eq(relayEnvironmentLinks.environmentPublicKey, input.environmentPublicKey),
            isNull(relayEnvironmentLinks.revokedAt),
          ),
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new EnvironmentLinkEnvironmentLookupPersistenceError({
                environmentId: input.environmentId,
                cause,
              }),
          ),
        );
    }),

    revokeForUser: Effect.fn("relay.environment_links.revoke_for_user")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.environment_id": input.environmentId,
      });
      const revokedAt = DateTime.formatIso(yield* DateTime.now);
      const revokeLink = db
        .update(relayEnvironmentLinks)
        .set({
          revokedAt,
          updatedAt: revokedAt,
        })
        .where(
          and(
            eq(relayEnvironmentLinks.userId, input.userId),
            eq(relayEnvironmentLinks.environmentId, input.environmentId),
            isNull(relayEnvironmentLinks.revokedAt),
          ),
        )
        .returning({ environmentId: relayEnvironmentLinks.environmentId });
      const mapError = (cause: unknown) =>
        new EnvironmentLinkRevokePersistenceError({
          userId: input.userId,
          environmentId: input.environmentId,
          cause,
        });
      if (input.environmentPublicKey === undefined) {
        const rows = yield* revokeLink.pipe(Effect.mapError(mapError));
        return rows.length > 0;
      }
      const publicKey = input.environmentPublicKey;
      const activeLinks = new QueryBuilder()
        .select({ userId: relayEnvironmentLinks.userId })
        .from(relayEnvironmentLinks)
        .where(
          and(
            eq(relayEnvironmentLinks.environmentId, input.environmentId),
            eq(relayEnvironmentLinks.environmentPublicKey, publicKey),
            isNull(relayEnvironmentLinks.revokedAt),
          ),
        );
      // Replaces the old transaction: the batch commits both updates or none.
      // `changes()` is the row count of the link update just before it in the
      // batch, so credentials are revoked only when this call revoked the link.
      const revokeCredentials = db
        .update(relayEnvironmentCredentials)
        .set({ revokedAt, updatedAt: revokedAt })
        .where(
          and(
            sql`changes() > 0`,
            eq(relayEnvironmentCredentials.environmentId, input.environmentId),
            eq(relayEnvironmentCredentials.environmentPublicKey, publicKey),
            isNull(relayEnvironmentCredentials.revokedAt),
            notExists(activeLinks),
          ),
        );
      const [rows] = yield* RelayDb.batch(db, [revokeLink, revokeCredentials]).pipe(
        Effect.mapError(mapError),
      );
      return (rows?.length ?? 0) > 0;
    }),
  });
});

export const layer = Layer.effect(EnvironmentLinks, make);
