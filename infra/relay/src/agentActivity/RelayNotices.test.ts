// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no generateKeyPairSync or sign.
import * as NodeCrypto from "node:crypto";
import type { RelayNotice, RelayNoticeProofPayload } from "@specweave-studio/contracts/relay";
import { RELAY_NOTICE_PUBLISH_TYP } from "@specweave-studio/shared/relayJwt";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as RelayConfiguration from "../Config.ts";
import * as EnvironmentLinks from "../environments/EnvironmentLinks.ts";
import * as Apns from "./ApnsClient.ts";
import * as DeliveryAttempts from "./DeliveryAttempts.ts";
import * as LiveActivities from "./LiveActivities.ts";
import * as RelayNotices from "./RelayNotices.ts";

const keyPair = NodeCrypto.generateKeyPairSync("ed25519", {
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});
const config = RelayConfiguration.RelayConfiguration.of({
  relayIssuer: "https://relay.example.test",
  apns: {
    environment: "sandbox",
    teamId: "team-id",
    keyId: "key-id",
    privateKey: Redacted.make("private-key"),
    bundleId: "com.specweave.studio.dev",
  },
  apnsDeliveryJobSigningSecret: Redacted.make("job-secret"),
  clerkSecretKey: Redacted.make("clerk-secret"),
  clerkPublishableKey: "pk_test_test",
  clerkJwtAudience: "studio-code-relay",
  cloudMintPrivateKey: Redacted.make(keyPair.privateKey),
  cloudMintPublicKey: keyPair.publicKey,
  managedEndpointBaseDomain: undefined,
  managedEndpointNamespace: undefined,
});

const notice: RelayNotice = {
  noticeId: "n-1",
  kind: "full_reset_expiry",
  title: "A full reset expires in 1 day",
  body: "Codex: it expires November 30 at 3:15 PM.",
};

function signTestJwt(payload: object): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "EdDSA", typ: RELAY_NOTICE_PUBLISH_TYP }),
  ).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const input = `${header}.${body}`;
  return `${input}.${NodeCrypto.sign(null, Buffer.from(input), keyPair.privateKey).toString("base64url")}`;
}

const signedRequest = (signed: RelayNotice, sent: RelayNotice = signed) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const payload = {
      iss: "studio-env:env",
      aud: "https://relay.example.test",
      sub: "env",
      jti: "notice-jti",
      iat: Math.floor(now.epochMilliseconds / 1_000),
      exp: Math.floor(DateTime.add(now, { minutes: 5 }).epochMilliseconds / 1_000),
      environmentId: "env" as RelayNoticeProofPayload["environmentId"],
      notice: signed,
    } satisfies RelayNoticeProofPayload;
    return { notice: sent, proof: signTestJwt(payload) };
  });

const target = (
  deviceId: string,
  platform: "ios" | "android",
  notificationsEnabled: boolean,
): LiveActivities.TargetRow =>
  ({
    device_id: deviceId,
    user_id: "user-1",
    platform,
    bundle_id: null,
    aps_environment: null,
    push_token: `token-${deviceId}`,
    preferences_json: JSON.stringify({
      notificationsEnabled,
      liveActivitiesEnabled: false,
      notifyOnApproval: true,
      notifyOnInput: true,
      notifyOnCompletion: true,
      notifyOnFailure: true,
    }),
  }) as unknown as LiveActivities.TargetRow;

function harness(apnsStatuses: number[] = []) {
  const claimed = new Set<string>();
  const completed = new Set<string>();
  const leased = new Set<string>();
  const sent: Array<{ token: string; payload: unknown }> = [];
  const layer = RelayNotices.layer.pipe(
    Layer.provide([
      RelayConfiguration.layer(config),
      Layer.mock(EnvironmentLinks.EnvironmentLinks, {
        listDeliveryUsersForEnvironment: () =>
          Effect.succeed([
            { userId: "user-1", notificationsEnabled: true, liveActivitiesEnabled: false },
          ]),
      }),
      Layer.mock(LiveActivities.LiveActivities, {
        listTargets: () =>
          Effect.succeed([
            target("phone", "ios", true),
            target("phone", "ios", true),
            target("android", "android", true),
            target("quiet", "ios", false),
          ]),
      }),
      Layer.mock(DeliveryAttempts.DeliveryAttempts, {
        claimSourceJob: (input) =>
          Effect.sync(() => {
            if (completed.has(input.sourceJobId)) return "completed" as const;
            if (leased.has(input.sourceJobId)) return "in_flight" as const;
            claimed.add(input.sourceJobId);
            return "claimed" as const;
          }),
        completeSourceJob: (input) => Effect.sync(() => void completed.add(input.sourceJobId)),
      }),
      Layer.mock(Apns.ApnsClient, {
        makeLiveActivityRequest: () => {
          throw new Error("unexpected live activity request");
        },
        makePushNotificationRequest: () => {
          throw new Error("notices build their own request");
        },
        sendPushNotificationRequest: ({ request }) =>
          Effect.sync(() => {
            sent.push(request);
            const status = apnsStatuses.shift() ?? 200;
            return { ok: status === 200, status, apnsId: status === 200 ? "apns-1" : null };
          }),
      }),
    ]),
  );
  return { claimed, completed, leased, sent, layer };
}

describe("RelayNotices", () => {
  it.effect("sends one alert per iPhone with notifications on, once per notice id", () => {
    const { sent, claimed, layer } = harness();
    return Effect.gen(function* () {
      const notices = yield* RelayNotices.RelayNotices;
      const request = yield* signedRequest(notice);
      const input = { environmentId: "env", environmentPublicKey: keyPair.publicKey, request };
      expect(yield* notices.publish(input)).toEqual({ sent: 1, failed: 0 });
      // A second machine on the same account publishes the same notice.
      expect((yield* notices.publish(input)).sent).toBe(0);
      expect(sent).toHaveLength(1);
      expect([...claimed]).toEqual([RelayNotices.noticeSourceJobId("user-1", "phone", "n-1")]);
      expect(sent[0]).toEqual(RelayNotices.noticePushRequest("token-phone", notice));
      const payload = sent[0]?.payload as Record<string, unknown>;
      expect(payload.threadId).toBeUndefined();
      expect(payload.deepLink).toBeUndefined();
    }).pipe(Effect.provide(layer));
  });

  it.effect("leaves a transient APNs failure open so the next publish retries it", () => {
    const { sent, layer } = harness([503]);
    return Effect.gen(function* () {
      const notices = yield* RelayNotices.RelayNotices;
      const request = yield* signedRequest(notice);
      const input = { environmentId: "env", environmentPublicKey: keyPair.publicKey, request };
      expect(yield* notices.publish(input)).toEqual({ sent: 0, failed: 1 });
      expect(yield* notices.publish(input)).toEqual({ sent: 1, failed: 0 });
      expect(yield* notices.publish(input)).toEqual({ sent: 0, failed: 0 });
      expect(sent).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reports a claim still in its lease as failed, so the stage is retried", () => {
    const { leased, sent, layer } = harness();
    leased.add(RelayNotices.noticeSourceJobId("user-1", "phone", "n-1"));
    return Effect.gen(function* () {
      const notices = yield* RelayNotices.RelayNotices;
      const request = yield* signedRequest(notice);
      const input = { environmentId: "env", environmentPublicKey: keyPair.publicKey, request };
      expect(yield* notices.publish(input)).toEqual({ sent: 0, failed: 1 });
      expect(sent).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a signed notice whose text names an account", () => {
    const { sent, layer } = harness();
    return Effect.gen(function* () {
      const notices = yield* RelayNotices.RelayNotices;
      const named = { ...notice, body: "owner@example.com: it expires soon." };
      const request = yield* signedRequest(named);
      const error = yield* notices
        .publish({ environmentId: "env", environmentPublicKey: keyPair.publicKey, request })
        .pipe(Effect.flip);
      expect(error._tag).toBe("EnvironmentPublishSignatureInvalid");
      expect(sent).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a notice that differs from the signed one", () => {
    const { sent, layer } = harness();
    return Effect.gen(function* () {
      const notices = yield* RelayNotices.RelayNotices;
      const request = yield* signedRequest(notice, { ...notice, body: "Use reset now" });
      const error = yield* notices
        .publish({ environmentId: "env", environmentPublicKey: keyPair.publicKey, request })
        .pipe(Effect.flip);
      expect(error._tag).toBe("EnvironmentPublishSignatureInvalid");
      expect(sent).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a proof from another environment's key", () => {
    const { layer } = harness();
    const other = NodeCrypto.generateKeyPairSync("ed25519", {
      publicKeyEncoding: { format: "pem", type: "spki" },
      privateKeyEncoding: { format: "pem", type: "pkcs8" },
    });
    return Effect.gen(function* () {
      const notices = yield* RelayNotices.RelayNotices;
      const request = yield* signedRequest(notice);
      const error = yield* notices
        .publish({ environmentId: "env", environmentPublicKey: other.publicKey, request })
        .pipe(Effect.flip);
      expect(error._tag).toBe("EnvironmentPublishSignatureInvalid");
    }).pipe(Effect.provide(layer));
  });
});
