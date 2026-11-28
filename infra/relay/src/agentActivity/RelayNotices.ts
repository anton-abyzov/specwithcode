/**
 * Owner notices: alerts an environment asks the relay to show on its owner's
 * iPhones that belong to no thread (a banked full reset about to expire).
 *
 * The notice is signed by the environment like an activity publish. Each
 * notice id goes to each phone at most once, through the delivery-attempt
 * source-job claim, so three machines on one account buzz the phone once.
 * The alert carries no thread and no action: tapping it only opens the app.
 * Android builds its alerts natively from thread data, so notices skip it.
 *
 * @module agentActivity/RelayNotices
 */
import {
  RelayAgentAwarenessPreferences,
  RelayNoticeProofPayload,
  type RelayNotice,
  type RelayNoticePublishRequest,
} from "@specweave-studio/contracts/relay";
import {
  normalizeRelayIssuer,
  RELAY_NOTICE_PUBLISH_TYP,
  verifyRelayJwt,
} from "@specweave-studio/shared/relayJwt";
import { stableStringify } from "@specweave-studio/shared/relaySigning";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as RelayConfiguration from "../Config.ts";
import * as EnvironmentLinks from "../environments/EnvironmentLinks.ts";
import {
  EnvironmentPublishSignatureExpired,
  EnvironmentPublishSignatureInvalid,
} from "../environments/EnvironmentPublishSignatures.ts";
import * as Apns from "./ApnsClient.ts";
import * as DeliveryAttempts from "./DeliveryAttempts.ts";
import * as LiveActivities from "./LiveActivities.ts";

const decodeProof = Schema.decodeUnknownEffect(RelayNoticeProofPayload);
const decodePreferencesJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(RelayAgentAwarenessPreferences),
);

/** The APNs request for a notice: an alert, a sound, nothing to route by. */
export function noticePushRequest(token: string, notice: RelayNotice) {
  return {
    token,
    priority: "10" as const,
    payload: {
      aps: {
        alert: { title: notice.title, body: notice.body },
        sound: "default",
        "thread-id": `specwithcode-notice:${notice.kind}`,
      },
      noticeKind: notice.kind,
    },
  };
}

/** APNs answers that will not change on a retry: a bad request or a token gone for good. */
export const isFinalApnsRefusal = (status: number) => status === 400 || status === 410;

/** A notice names no account: an address in its text is refused, not sent. */
export const noticeNamesAnAccount = (notice: RelayNotice) =>
  /[^\s@]+@[^\s@]+/.test(`${notice.title} ${notice.body}`);

/** One claim per user, phone and notice; the id never holds an email. */
export function noticeSourceJobId(userId: string, deviceId: string, noticeId: string): string {
  return `notice:${userId}:${deviceId}:${noticeId}`;
}

export type RelayNoticeError =
  | EnvironmentPublishSignatureExpired
  | EnvironmentPublishSignatureInvalid
  | EnvironmentLinks.EnvironmentLinkUserListPersistenceError
  | LiveActivities.LiveActivityTargetListPersistenceError
  | DeliveryAttempts.DeliveryAttemptRecordPersistenceError;

export class RelayNotices extends Context.Service<
  RelayNotices,
  {
    readonly publish: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
      readonly request: RelayNoticePublishRequest;
    }) => Effect.Effect<{ readonly sent: number; readonly failed: number }, RelayNoticeError>;
  }
>()("studio-relay/agentActivity/RelayNotices") {}

const make = Effect.gen(function* () {
  const config = yield* RelayConfiguration.RelayConfiguration;
  const links = yield* EnvironmentLinks.EnvironmentLinks;
  const liveActivities = yield* LiveActivities.LiveActivities;
  const attempts = yield* DeliveryAttempts.DeliveryAttempts;
  const apns = yield* Apns.ApnsClient;

  const invalid = (
    environmentId: string,
    stage: "verify_proof" | "validate_claims",
    cause?: unknown,
  ) =>
    new EnvironmentPublishSignatureInvalid({
      environmentId,
      threadId: "notice",
      reason: "invalid_signature_or_payload",
      stage,
      ...(cause === undefined ? {} : { cause }),
    });

  const verify = Effect.fnUntraced(function* (input: {
    readonly environmentId: string;
    readonly environmentPublicKey: string;
    readonly request: RelayNoticePublishRequest;
  }) {
    const now = yield* DateTime.now;
    const nowEpochSeconds = Math.floor(now.epochMilliseconds / 1_000);
    const proof = yield* verifyRelayJwt({
      publicKey: input.environmentPublicKey,
      token: input.request.proof,
      typ: RELAY_NOTICE_PUBLISH_TYP,
      issuer: `studio-env:${input.environmentId}`,
      audience: normalizeRelayIssuer(config.relayIssuer),
      nowEpochSeconds,
    }).pipe(
      Effect.flatMap(decodeProof),
      Effect.mapError((cause) => invalid(input.environmentId, "verify_proof", cause)),
    );
    if (proof.exp <= nowEpochSeconds) {
      return yield* new EnvironmentPublishSignatureExpired({
        environmentId: input.environmentId,
        threadId: "notice",
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(proof.exp * 1_000)),
      });
    }
    if (
      proof.environmentId !== input.environmentId ||
      proof.sub !== input.environmentId ||
      stableStringify(proof.notice) !== stableStringify(input.request.notice) ||
      noticeNamesAnAccount(input.request.notice)
    ) {
      return yield* invalid(input.environmentId, "validate_claims");
    }
  });

  const publish: RelayNotices["Service"]["publish"] = Effect.fn("relay.notices.publish")(
    function* (input) {
      yield* verify(input);
      const notice = input.request.notice;
      if (!config.apns) return { sent: 0, failed: 0 };
      const users = yield* links.listDeliveryUsersForEnvironment({
        environmentId: input.environmentId,
        environmentPublicKey: input.environmentPublicKey,
      });
      let sent = 0;
      let failed = 0;
      for (const user of users) {
        if (!user.notificationsEnabled) continue;
        const targets = yield* liveActivities.listTargets({ userId: user.userId });
        const phones = new Map<string, LiveActivities.TargetRow>();
        for (const target of targets) {
          if (target.platform !== "ios" || target.push_token === null) continue;
          const preferences = Option.getOrNull(decodePreferencesJson(target.preferences_json));
          if (preferences?.notificationsEnabled !== true) continue;
          if (!phones.has(target.device_id)) phones.set(target.device_id, target);
        }
        for (const phone of phones.values()) {
          const token = phone.push_token;
          if (token === null) continue;
          const sourceJobId = noticeSourceJobId(user.userId, phone.device_id, notice.noticeId);
          const claim = yield* attempts.claimSourceJob({
            userId: user.userId,
            environmentId: input.environmentId,
            threadId: null,
            deviceId: phone.device_id,
            kind: "owner_notice",
            sourceJobId,
            token,
          });
          if (claim === "completed") continue;
          // Another publish holds the claim (or a failed one has not timed out yet):
          // not sent yet, so the server must try again rather than mark the stage sent.
          if (claim === "in_flight") {
            failed += 1;
            continue;
          }
          const result = yield* apns
            .sendPushNotificationRequest({
              credentials: {
                ...config.apns,
                ...(phone.bundle_id ? { bundleId: phone.bundle_id } : {}),
                ...(phone.aps_environment ? { environment: phone.aps_environment } : {}),
              },
              request: noticePushRequest(token, notice),
              issuedAtUnixSeconds: Math.floor((yield* DateTime.now).epochMilliseconds / 1_000),
            })
            .pipe(
              Effect.catch((cause) =>
                Effect.succeed({
                  ok: false,
                  status: 0,
                  reason: `transport: ${String((cause as { _tag?: string })._tag ?? "error")}`,
                  apnsId: null,
                }),
              ),
            );
          // A transient failure leaves the claim open: its lease runs out and the next
          // publish of the same notice claims it again. Only a sent alert, or a token
          // APNs refuses for good, completes it.
          if (result.ok || isFinalApnsRefusal(result.status)) {
            yield* attempts.completeSourceJob({
              sourceJobId,
              apnsStatus: result.status,
              apnsReason: result.reason ?? (result.ok ? "sent" : "refused"),
              apnsId: result.apnsId,
            });
          } else {
            failed += 1;
          }
          if (result.ok) sent += 1;
        }
      }
      return { sent, failed };
    },
  );

  return RelayNotices.of({ publish });
});

export const layer = Layer.effect(RelayNotices, make);
