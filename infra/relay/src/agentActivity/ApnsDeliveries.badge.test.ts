import type { RelayAgentActivityState } from "@specweave-studio/contracts/relay";
import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no generateKeyPairSync.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  makeApnsDeliveryJobPayload,
  signApnsDeliveryJob,
  type ApnsNotificationPayload,
  type SignedApnsDeliveryJob,
} from "./apnsDeliveryJobs.ts";
import * as AgentActivityRows from "./AgentActivityRows.ts";
import * as ApnsClient from "./ApnsClient.ts";
import * as ApnsDeliveries from "./ApnsDeliveries.ts";
import * as ApnsDeliveryQueue from "./ApnsDeliveryQueue.ts";
import * as ApnsProviderTokens from "./ApnsProviderTokens.ts";
import * as DeliveryAttempts from "./DeliveryAttempts.ts";
import * as LiveActivities from "./LiveActivities.ts";
import * as RelayConfiguration from "../Config.ts";
import { notificationCollapseId } from "./notificationBadge.ts";

const signingKey = NodeCrypto.generateKeyPairSync("ec", {
  namedCurve: "P-256",
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});

const config = RelayConfiguration.RelayConfiguration.of({
  relayIssuer: "https://relay.example.test",
  apns: {
    environment: "sandbox",
    teamId: "team-id",
    keyId: "key-id",
    privateKey: Redacted.make(signingKey.privateKey),
    bundleId: "com.specweave.studio.dev",
  },
  apnsDeliveryJobSigningSecret: Redacted.make("job-signing-secret"),
  clerkSecretKey: Redacted.make("clerk-secret"),
  clerkPublishableKey: "pk_test_test",
  clerkJwtAudience: "studio-code-relay",
  cloudMintPrivateKey: Redacted.make("cloud-private-key"),
  cloudMintPublicKey: "cloud-public-key",
  managedEndpointBaseDomain: undefined,
  managedEndpointNamespace: undefined,
});

const preferences = (notificationsEnabled: boolean) =>
  JSON.stringify({
    liveActivitiesEnabled: true,
    notificationsEnabled,
    notifyOnApproval: true,
    notifyOnInput: true,
    notifyOnCompletion: true,
    notifyOnFailure: true,
  });

const target: LiveActivities.TargetRow = {
  user_id: "user-1",
  device_id: "phone-1",
  platform: "ios",
  ios_major_version: 18,
  app_version: "1.0.0",
  bundle_id: null,
  aps_environment: null,
  push_token: "apns-device-token",
  push_to_start_token: null,
  preferences_json: preferences(true),
  activity_push_token: null,
  remote_start_queued_at: null,
  remote_started_at: null,
  ended_at: null,
  last_aggregate_json: null,
  last_live_activity_delivery_at: null,
};

function waiting(threadId: string): RelayAgentActivityState {
  return {
    environmentId: "env" as RelayAgentActivityState["environmentId"],
    threadId: threadId as RelayAgentActivityState["threadId"],
    projectTitle: "Project",
    threadTitle: "Thread",
    modelTitle: "model",
    phase: "waiting_for_input",
    headline: "Question",
    updatedAt: "1970-01-01T00:00:00.000Z",
    deepLink: "/",
  };
}

interface Sent {
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

const layerFor = (input: {
  readonly sent: Array<Sent>;
  readonly queued?: Array<SignedApnsDeliveryJob>;
  readonly invalidated?: Array<unknown>;
  readonly waitingRows: Effect.Effect<
    ReadonlyArray<RelayAgentActivityState>,
    AgentActivityRows.AgentActivityRowListPersistenceError
  >;
  readonly response?: () => Response;
}) =>
  ApnsDeliveries.layer.pipe(
    Layer.provide(ApnsClient.layer),
    Layer.provide(ApnsProviderTokens.layer),
    Layer.provide(ApnsDeliveryQueue.layer.pipe(Layer.provide(NodeCryptoLayer.layer))),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(AgentActivityRows.AgentActivityRows, {
          upsert: () => Effect.void,
          remove: () => Effect.void,
          pruneTerminal: () => Effect.void,
          listForUser: () => Effect.succeed([]),
          getForUserThread: () => Effect.succeed(null),
          get: () => Effect.succeed(null),
          listNotifiedForUser: () => input.waitingRows,
        }),
        Layer.succeed(ApnsDeliveryQueue.ApnsDeliveryQueueSender, {
          send: (job) => Effect.sync(() => void input.queued?.push(job)),
        }),
        Layer.succeed(DeliveryAttempts.DeliveryAttempts, {
          pruneExpired: Effect.succeed(0),
          record: () => Effect.void,
          claimSourceJob: () => Effect.succeed("claimed"),
          completeSourceJob: () => Effect.void,
        }),
        Layer.mock(LiveActivities.LiveActivities, {
          listTargets: () => Effect.succeed([target]),
          markDelivery: () => Effect.void,
          invalidateDeliveryToken: (row) => Effect.sync(() => void input.invalidated?.push(row)),
          clearStartQueued: () => Effect.void,
        }),
        RelayConfiguration.layer(config),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
            Effect.sync(() => {
              input.sent.push({
                headers: { ...request.headers },
                body:
                  request.body._tag === "Uint8Array"
                    ? JSON.parse(new TextDecoder().decode(request.body.body))
                    : null,
              });
              return HttpClientResponse.fromWeb(
                request,
                input.response?.() ?? new Response("", { status: 200 }),
              );
            }),
          ),
        ),
      ),
    ),
  );

const sign = (notification: ApnsNotificationPayload) =>
  signApnsDeliveryJob({
    secret: config.apnsDeliveryJobSigningSecret,
    payload: makeApnsDeliveryJobPayload({
      kind: "push_notification",
      userId: target.user_id,
      deviceId: target.device_id,
      token: "apns-device-token",
      aggregate: null,
      notification,
      createdAt: "1970-01-01T00:00:00.000Z",
      expiresAt: "1970-01-01T00:10:00.000Z",
      jobId: "job-badge",
    }),
  });

const doneAlert = {
  title: "Thread",
  body: "Done: Project",
  environmentId: "env",
  threadId: "thread",
  deepLink: "/",
};

describe("ApnsDeliveries app badge", () => {
  it.effect("sends an alert with the waiting count and a per-thread collapse id", () => {
    const sent: Array<Sent> = [];
    return Effect.gen(function* () {
      const deliveries = yield* ApnsDeliveries.ApnsDeliveries;
      yield* deliveries.processSignedJob(sign(doneAlert));
      expect(sent).toHaveLength(1);
      expect(sent[0]!.headers["apns-collapse-id"]).toBe(notificationCollapseId("env", "thread"));
      expect(sent[0]!.body).toMatchObject({
        aps: { badge: 2, alert: { title: "Thread" }, sound: "default" },
      });
    }).pipe(
      Effect.provide(layerFor({ sent, waitingRows: Effect.succeed([waiting("a"), waiting("b")]) })),
    );
  });

  it.effect("leaves the badge alone on an alert when the count cannot be read", () => {
    const sent: Array<Sent> = [];
    return Effect.gen(function* () {
      const deliveries = yield* ApnsDeliveries.ApnsDeliveries;
      yield* deliveries.processSignedJob(sign(doneAlert));
      expect(sent).toHaveLength(1);
      expect((sent[0]!.body as { aps: object }).aps).not.toHaveProperty("badge");
    }).pipe(
      Effect.provide(
        layerFor({
          sent,
          waitingRows: Effect.fail(
            new AgentActivityRows.AgentActivityRowListPersistenceError({
              userId: "user-1",
              cause: "down",
            }),
          ),
        }),
      ),
    );
  });

  it.effect("sends a badge-only push with no alert, sound or collapse id, including zero", () => {
    const sent: Array<Sent> = [];
    return Effect.gen(function* () {
      const deliveries = yield* ApnsDeliveries.ApnsDeliveries;
      yield* deliveries.processSignedJob(
        sign({ ...doneAlert, title: "", body: "", badgeOnly: true }),
      );
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toEqual({ aps: { badge: 0 } });
      expect(sent[0]!.headers["apns-priority"]).toBe("5");
      expect(sent[0]!.headers["apns-push-type"]).toBe("alert");
      expect(sent[0]!.headers).not.toHaveProperty("apns-collapse-id");
    }).pipe(Effect.provide(layerFor({ sent, waitingRows: Effect.succeed([]) })));
  });

  it.effect("skips a badge-only push when the count cannot be read", () => {
    const sent: Array<Sent> = [];
    return Effect.gen(function* () {
      const deliveries = yield* ApnsDeliveries.ApnsDeliveries;
      const result = yield* deliveries.processSignedJob(
        sign({ ...doneAlert, title: "", body: "", badgeOnly: true }),
      );
      expect(sent).toHaveLength(0);
      expect(result.apnsStatus).toBeNull();
    }).pipe(
      Effect.provide(
        layerFor({
          sent,
          waitingRows: Effect.fail(
            new AgentActivityRows.AgentActivityRowListPersistenceError({
              userId: "user-1",
              cause: "down",
            }),
          ),
        }),
      ),
    );
  });

  it.effect("never retires the device token over a rejected collapse id", () => {
    const sent: Array<Sent> = [];
    const invalidated: Array<unknown> = [];
    return Effect.gen(function* () {
      const deliveries = yield* ApnsDeliveries.ApnsDeliveries;
      const result = yield* deliveries.processSignedJob(sign(doneAlert));
      expect(result.apnsReason).toBe("BadCollapseId");
      expect(invalidated).toHaveLength(0);
    }).pipe(
      Effect.provide(
        layerFor({
          sent,
          invalidated,
          waitingRows: Effect.succeed([]),
          response: () => Response.json({ reason: "BadCollapseId" }, { status: 400 }),
        }),
      ),
    );
  });

  it.effect("queues a badge-only job only with notifications on and a push token", () => {
    const sent: Array<Sent> = [];
    const queued: Array<SignedApnsDeliveryJob> = [];
    return Effect.gen(function* () {
      const deliveries = yield* ApnsDeliveries.ApnsDeliveries;
      yield* deliveries.sendBadgeForTarget({ target, environmentId: "env", threadId: "thread" });
      yield* deliveries.sendBadgeForTarget({
        target: { ...target, preferences_json: preferences(false) },
        environmentId: "env",
        threadId: "thread",
      });
      yield* deliveries.sendBadgeForTarget({
        target: { ...target, push_token: null },
        environmentId: "env",
        threadId: "thread",
      });
      expect(queued).toHaveLength(1);
      expect(queued[0]!.payload.notification).toMatchObject({
        badgeOnly: true,
        threadId: "thread",
      });
    }).pipe(Effect.provide(layerFor({ sent, queued, waitingRows: Effect.succeed([]) })));
  });
});
