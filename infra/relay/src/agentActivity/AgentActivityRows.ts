import type { RelayAgentActivityState } from "@specweave-studio/contracts/relay";
import { RelayAgentActivityState as RelayAgentActivityStateSchema } from "@specweave-studio/contracts/relay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  withThreadAlertClaim,
  type DeliveryAttemptRecordPersistenceError,
} from "./DeliveryAttempts.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";

import * as RelayDb from "../db.ts";
import { relayAgentActivityRows, relayEnvironmentLinks } from "../persistence/schema.ts";

export class AgentActivityRowUpsertPersistenceError extends Schema.TaggedError<AgentActivityRowUpsertPersistenceError>()(
  "AgentActivityRowUpsertPersistenceError",
  {
    environmentId: Schema.String,
    threadId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to persist agent activity state for environment ${this.environmentId}, thread ${this.threadId}.`;
  }
}

export class AgentActivityRowDeletePersistenceError extends Schema.TaggedError<AgentActivityRowDeletePersistenceError>()(
  "AgentActivityRowDeletePersistenceError",
  {
    environmentId: Schema.String,
    threadId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to delete agent activity state for environment ${this.environmentId}, thread ${this.threadId}.`;
  }
}

export class AgentActivityRowPruneTerminalPersistenceError extends Schema.TaggedError<AgentActivityRowPruneTerminalPersistenceError>()(
  "AgentActivityRowPruneTerminalPersistenceError",
  {
    updatedBefore: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to prune terminal agent activity rows updated before ${this.updatedBefore}.`;
  }
}

export class AgentActivityRowListPersistenceError extends Schema.TaggedError<AgentActivityRowListPersistenceError>()(
  "AgentActivityRowListPersistenceError",
  {
    userId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to list agent activity state for user ${this.userId}.`;
  }
}

export type ThreadAlertClaim = <A, E>(
  target: { readonly user_id: string; readonly device_id: string },
  enqueue: Effect.Effect<A, E>,
) => Effect.Effect<A | null, E | DeliveryAttemptRecordPersistenceError>;

export class AgentActivityRows extends Context.Service<
  AgentActivityRows,
  {
    readonly upsert: (input: {
      readonly environmentPublicKey: string;
      readonly state: RelayAgentActivityState;
    }) => Effect.Effect<void | ThreadAlertClaim, AgentActivityRowUpsertPersistenceError>;
    readonly pruneTerminal: (input: {
      readonly updatedBefore: string;
    }) => Effect.Effect<void, AgentActivityRowPruneTerminalPersistenceError>;
    readonly remove: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
      readonly threadId: string;
    }) => Effect.Effect<void, AgentActivityRowDeletePersistenceError>;
    readonly listForUser: (input: {
      readonly userId: string;
    }) => Effect.Effect<
      ReadonlyArray<RelayAgentActivityState>,
      AgentActivityRowListPersistenceError
    >;
    readonly getForUserThread: (input: {
      readonly userId: string;
      readonly environmentId: string;
      readonly threadId: string;
    }) => Effect.Effect<RelayAgentActivityState | null, AgentActivityRowListPersistenceError>;
    /** One machine's stored row for a thread, before a publish replaces it. */
    readonly get: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
      readonly threadId: string;
    }) => Effect.Effect<RelayAgentActivityState | null, AgentActivityRowListPersistenceError>;
    /**
     * The rows of every machine the user still links with notifications or
     * Live Activities on: the source of the app badge. The same links get
     * the badge refresh when a wait ends, so a counted wait can always clear.
     */
    readonly listLinkedForUser: (input: {
      readonly userId: string;
    }) => Effect.Effect<
      ReadonlyArray<RelayAgentActivityState>,
      AgentActivityRowListPersistenceError
    >;
  }
>()("studio-relay/agentActivity/AgentActivityRows") {}

// Exact retries can finish a partial fan-out while its transition is fresh.
const TRANSITION_RETRY_WINDOW_MS = 2 * 60_000;

const encodeRelayAgentActivityStateJson = Schema.encodeEffect(
  Schema.fromJsonString(RelayAgentActivityStateSchema),
);

const decodeRelayAgentActivityState = Schema.decodeUnknownOption(RelayAgentActivityStateSchema);

export const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;

  return AgentActivityRows.of({
    upsert: Effect.fn("relay.agent_activity_rows.upsert")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.environment_id": input.state.environmentId,
        "relay.thread_id": input.state.threadId,
      });
      const now = yield* DateTime.now;
      const { state, environmentPublicKey } = input;
      const onError = (cause: unknown) =>
        new AgentActivityRowUpsertPersistenceError({
          environmentId: state.environmentId,
          threadId: state.threadId,
          cause,
        });
      const json = yield* encodeRelayAgentActivityStateJson(state).pipe(Effect.mapError(onError));
      const previous = relayAgentActivityRows.stateJson;
      // The transition's source timestamp identifies exact publish retries.
      // Existing rows without metadata only become eligible on a phase change.
      const transition = sql`json_object('source', ${state.updatedAt}, 'ms', ${now.epochMilliseconds})`;
      const stateJson = sql`json_set(${json}, '$._transition', ${transition})`;
      const result = yield* db
        .insert(relayAgentActivityRows)
        .values({
          environmentId: state.environmentId,
          environmentPublicKey,
          threadId: state.threadId,
          stateJson,
          updatedAt: state.updatedAt,
          createdAt: DateTime.formatIso(now),
        })
        .onConflictDoUpdate({
          target: [
            relayAgentActivityRows.environmentId,
            relayAgentActivityRows.environmentPublicKey,
            relayAgentActivityRows.threadId,
          ],
          set: {
            stateJson: sql`case when ${previous} ->> 'phase' = ${state.phase}
              then json_set(${json}, '$._transition', ${previous} -> '_transition')
              else excluded.state_json end`,
            updatedAt: state.updatedAt,
          },
          setWhere: sql`julianday(${relayAgentActivityRows.updatedAt}) is null
            or julianday(excluded.updated_at) > julianday(${relayAgentActivityRows.updatedAt})
            or (excluded.updated_at = ${relayAgentActivityRows.updatedAt} and ${previous} ->> 'phase' = ${state.phase})`,
        })
        .returning({
          source: sql<string | null>`state_json ->> '$._transition.source'`,
          ms: sql<number | null>`state_json ->> '$._transition.ms'`,
        })
        .pipe(Effect.mapError(onError));
      const marker = result[0];
      if (
        marker?.source !== state.updatedAt ||
        marker.ms === null ||
        now.epochMilliseconds - marker.ms > TRANSITION_RETRY_WINDOW_MS
      ) {
        return;
      }
      const transitionMs = marker.ms;
      const claim: ThreadAlertClaim = (target, enqueue) =>
        withThreadAlertClaim(
          db,
          {
            environmentId: state.environmentId,
            environmentPublicKey,
            threadId: state.threadId,
            transitionMs,
            userId: target.user_id,
            deviceId: target.device_id,
          },
          enqueue,
        );
      return claim;
    }),

    remove: Effect.fn("relay.agent_activity_rows.remove")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.environment_id": input.environmentId,
        "relay.thread_id": input.threadId,
      });
      yield* db
        .delete(relayAgentActivityRows)
        .where(
          and(
            eq(relayAgentActivityRows.environmentId, input.environmentId),
            eq(relayAgentActivityRows.environmentPublicKey, input.environmentPublicKey),
            eq(relayAgentActivityRows.threadId, input.threadId),
          ),
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new AgentActivityRowDeletePersistenceError({
                environmentId: input.environmentId,
                threadId: input.threadId,
                cause,
              }),
          ),
        );
    }),

    pruneTerminal: Effect.fn("relay.agent_activity_rows.prune_terminal")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.agent_activity_prune.before": input.updatedBefore,
      });
      yield* db
        .delete(relayAgentActivityRows)
        .where(
          and(
            sql`${relayAgentActivityRows.stateJson} ->> 'phase' IN ('completed', 'failed')`,
            lt(relayAgentActivityRows.updatedAt, input.updatedBefore),
          ),
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new AgentActivityRowPruneTerminalPersistenceError({
                updatedBefore: input.updatedBefore,
                cause,
              }),
          ),
        );
    }),

    listForUser: Effect.fn("relay.agent_activity_rows.list_for_user")(function* (input) {
      return yield* db
        .select({ stateJson: relayAgentActivityRows.stateJson })
        .from(relayAgentActivityRows)
        .innerJoin(
          relayEnvironmentLinks,
          and(
            eq(relayEnvironmentLinks.environmentId, relayAgentActivityRows.environmentId),
            eq(
              relayEnvironmentLinks.environmentPublicKey,
              relayAgentActivityRows.environmentPublicKey,
            ),
          ),
        )
        .where(
          and(
            eq(relayEnvironmentLinks.userId, input.userId),
            isNull(relayEnvironmentLinks.revokedAt),
            eq(relayEnvironmentLinks.liveActivitiesEnabled, true),
          ),
        )
        .orderBy(desc(relayAgentActivityRows.updatedAt))
        .pipe(
          Effect.map((rows) =>
            rows.flatMap((row) => Option.toArray(decodeRelayAgentActivityState(row.stateJson))),
          ),
          Effect.mapError(
            (cause) =>
              new AgentActivityRowListPersistenceError({
                userId: input.userId,
                cause,
              }),
          ),
        );
    }),

    get: Effect.fn("relay.agent_activity_rows.get")(function* (input) {
      return yield* db
        .select({ stateJson: relayAgentActivityRows.stateJson })
        .from(relayAgentActivityRows)
        .where(
          and(
            eq(relayAgentActivityRows.environmentId, input.environmentId),
            eq(relayAgentActivityRows.environmentPublicKey, input.environmentPublicKey),
            eq(relayAgentActivityRows.threadId, input.threadId),
          ),
        )
        .pipe(
          Effect.map((rows) => {
            for (const row of rows) {
              const decoded = decodeRelayAgentActivityState(row.stateJson);
              if (Option.isSome(decoded)) return decoded.value;
            }
            return null;
          }),
          Effect.mapError(
            (cause) =>
              new AgentActivityRowListPersistenceError({
                userId: `environment:${input.environmentId}`,
                cause,
              }),
          ),
        );
    }),

    listLinkedForUser: Effect.fn("relay.agent_activity_rows.list_linked_for_user")(
      function* (input) {
        return yield* db
          .select({ stateJson: relayAgentActivityRows.stateJson })
          .from(relayAgentActivityRows)
          .innerJoin(
            relayEnvironmentLinks,
            and(
              eq(relayEnvironmentLinks.environmentId, relayAgentActivityRows.environmentId),
              eq(
                relayEnvironmentLinks.environmentPublicKey,
                relayAgentActivityRows.environmentPublicKey,
              ),
            ),
          )
          .where(
            and(
              eq(relayEnvironmentLinks.userId, input.userId),
              isNull(relayEnvironmentLinks.revokedAt),
              or(
                eq(relayEnvironmentLinks.notificationsEnabled, true),
                eq(relayEnvironmentLinks.liveActivitiesEnabled, true),
              ),
            ),
          )
          .pipe(
            Effect.map((rows) =>
              rows.flatMap((row) => Option.toArray(decodeRelayAgentActivityState(row.stateJson))),
            ),
            Effect.mapError(
              (cause) =>
                new AgentActivityRowListPersistenceError({
                  userId: input.userId,
                  cause,
                }),
            ),
          );
      },
    ),

    getForUserThread: Effect.fn("relay.agent_activity_rows.get_for_user_thread")(function* (input) {
      return yield* db
        .select({ stateJson: relayAgentActivityRows.stateJson })
        .from(relayAgentActivityRows)
        .innerJoin(
          relayEnvironmentLinks,
          and(
            eq(relayEnvironmentLinks.environmentId, relayAgentActivityRows.environmentId),
            eq(
              relayEnvironmentLinks.environmentPublicKey,
              relayAgentActivityRows.environmentPublicKey,
            ),
          ),
        )
        .where(
          and(
            eq(relayEnvironmentLinks.userId, input.userId),
            isNull(relayEnvironmentLinks.revokedAt),
            eq(relayAgentActivityRows.environmentId, input.environmentId),
            eq(relayAgentActivityRows.threadId, input.threadId),
          ),
        )
        .orderBy(desc(relayAgentActivityRows.updatedAt))
        .pipe(
          Effect.map((rows) => {
            for (const row of rows) {
              const decoded = decodeRelayAgentActivityState(row.stateJson);
              if (Option.isSome(decoded)) {
                return decoded.value;
              }
            }
            return null;
          }),
          Effect.mapError(
            (cause) =>
              new AgentActivityRowListPersistenceError({
                userId: input.userId,
                cause,
              }),
          ),
        );
    }),
  });
});

export const layer = Layer.effect(AgentActivityRows, make);
