/**
 * Sends owner notices (alerts that belong to no thread) to the Connect relay,
 * which shows them on the owner's iPhones. Uses the same link, key and
 * switches as agent-activity publishing: with phone notifications off, no
 * Connect link, or team rules closing Connect, nothing is sent.
 *
 * @module relay/RelayNoticePublisher
 */
import {
  RelayApi,
  type RelayNotice,
  type RelayNoticeProofPayload,
} from "@specweave-studio/contracts/relay";
import {
  normalizeRelayIssuer,
  RELAY_NOTICE_PUBLISH_TYP,
  signRelayJwt,
} from "@specweave-studio/shared/relayJwt";
import { teamRulesReachOff } from "@specweave-studio/shared/teamRules";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  isAgentActivityPublishingEnabledValue,
  PUBLISH_AGENT_ACTIVITY_SECRET,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_ISSUER_SECRET,
  RELAY_URL_SECRET,
} from "../cloud/config.ts";
import { getOrCreateEnvironmentKeyPairFromSecretStore } from "../cloud/environmentKeys.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { currentTeamRules } from "../teamRules/TeamRules.ts";

/** `sent`: the relay took it. `off`: nothing to send to. `failed`: try again later. */
export type RelayNoticeOutcome = "sent" | "off" | "failed";

export class RelayNoticePublisher extends Context.Service<
  RelayNoticePublisher,
  { readonly publish: (notice: RelayNotice) => Effect.Effect<RelayNoticeOutcome> }
>()("specweave-studio/relay/RelayNoticePublisher") {}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const crypto = yield* Crypto.Crypto;

  const readSecret = (name: string) =>
    secrets.get(name).pipe(
      Effect.map((bytes) => (Option.isSome(bytes) ? new TextDecoder().decode(bytes.value) : null)),
      Effect.orElseSucceed(() => null),
    );

  const publish = (notice: RelayNotice) =>
    Effect.gen(function* () {
      const enabled = isAgentActivityPublishingEnabledValue(
        yield* readSecret(PUBLISH_AGENT_ACTIVITY_SECRET),
      );
      if (!enabled || teamRulesReachOff(yield* currentTeamRules, "connect")) return "off" as const;
      const url = yield* readSecret(RELAY_URL_SECRET);
      const credential = yield* readSecret(RELAY_ENVIRONMENT_CREDENTIAL_SECRET);
      if (!url || !credential) return "off" as const;
      const issuer = (yield* readSecret(RELAY_ISSUER_SECRET)) ?? url;
      const keyPair = yield* getOrCreateEnvironmentKeyPairFromSecretStore(secrets);
      const environmentId = yield* serverEnvironment.getEnvironmentId;
      const now = yield* DateTime.now;
      const payload = {
        iss: `studio-env:${environmentId}`,
        aud: normalizeRelayIssuer(issuer),
        sub: environmentId,
        jti: yield* crypto.randomUUIDv4,
        iat: Math.floor(now.epochMilliseconds / 1_000),
        exp: Math.floor(DateTime.add(now, { minutes: 5 }).epochMilliseconds / 1_000),
        environmentId: environmentId as RelayNoticeProofPayload["environmentId"],
        notice,
      } satisfies RelayNoticeProofPayload;
      const proof = yield* signRelayJwt({
        privateKey: keyPair.privateKey,
        typ: RELAY_NOTICE_PUBLISH_TYP,
        payload,
      });
      const client = yield* HttpApiClient.make(RelayApi, {
        baseUrl: url,
        transformClient: HttpClient.mapRequest(
          HttpClientRequest.setHeader("authorization", `Bearer ${credential}`),
        ),
      }).pipe(Effect.provide(FetchHttpClient.layer));
      const response = yield* client.server.publishNotice({
        params: { environmentId },
        payload: { notice, proof },
      });
      yield* Effect.logInfo("published owner notice", {
        kind: notice.kind,
        sent: response.sent,
        failed: response.failed ?? 0,
      });
      return (response.failed ?? 0) > 0 ? ("failed" as const) : ("sent" as const);
    }).pipe(
      Effect.timeout("20 seconds"),
      Effect.catchCause((cause) =>
        // A relay older than this build answers 404; the next pass tries again.
        Effect.logWarning("owner notice publish failed", { cause }).pipe(
          Effect.as("failed" as const),
        ),
      ),
    );

  return RelayNoticePublisher.of({ publish });
});

export const layer = Layer.effect(RelayNoticePublisher, make);
