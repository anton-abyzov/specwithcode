/**
 * The desktop-only Persi Hands routes (`LIVE_AGENT_ROUTES`). Every route checks, before it reads
 * a body: no cookie and no `Origin` (no page), a bearer session of this machine's own app with the
 * operate scope, and the desktop main process's owner proof, as the live selection route does.
 * Failures answer `{"error": code}` with a fixed code. The turn route streams NDJSON.
 *
 * Every route that carries the screen or authorises an effect runs `models.check` on the live
 * grant, with nothing cached: the turn, the risk check (again after its answer, so an answer that
 * outlived its grant is withheld), the hand-off, and a status read that asks about one session
 * (`?session=&mode=`), which names that session only while the check passes.
 */
import { AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import {
  LIVE_AGENT_MAX_BODY_BYTES,
  LIVE_AGENT_MODES,
  LIVE_AGENT_NDJSON_HEADERS,
  LIVE_AGENT_ROUTES,
  parseVoiceSample,
  parseConfigPatch,
  parseDecideRequest,
  parseHandoffQuery,
  parseHandoffRequest,
  parseSessionRequest,
  parseTurnRequest,
  type LiveAgentMode,
  type LiveAgentRouteError,
} from "@specweave-studio/shared/liveAgent/protocol";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { DESKTOP_OWNER_VERIFIER_SECRET, desktopOwnerProofOf } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { isOwnApp, ownAppProofKind } from "../auth/personDevice.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { synthesizeVoiceReply, voiceReplyAllowed } from "../voice/VoiceSpeech.ts";
import * as LiveAgentAskLayer from "./LiveAgentAsk.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import * as LiveAgentDeciderLayer from "./LiveAgentDecider.ts";
import * as LiveAgentModelsLayer from "./LiveAgentModels.ts";
import * as LiveAgentSpendLayer from "./LiveAgentSpend.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const STATUS: Record<LiveAgentRouteError, number> = {
  unauthorized: 401,
  forbidden: 403,
  bad_request: 400,
  too_large: 413,
  not_found: 404,
  disabled: 409,
  not_configured: 409,
  consent_required: 409,
  grant_expired: 409,
  grant_revoked: 409,
  rules_hold: 403,
  budget: 402,
  busy: 429,
  codex_unavailable: 409,
  internal: 500,
};

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown) => HttpServerResponse.jsonUnsafe(body, { headers: NO_STORE });
const refuse = (error: LiveAgentRouteError) =>
  HttpServerResponse.jsonUnsafe({ error }, { status: STATUS[error], headers: NO_STORE });

/** Body caps per route; the turn carries one frame. */
const BODY_CAP = {
  config: 8 * 1024,
  session: 1024,
  turn: LIVE_AGENT_MAX_BODY_BYTES,
  decide: 16 * 1024,
  handoff: 16 * 1024,
} as const;

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const config = yield* ServerConfig.ServerConfig;
    const store = yield* LiveAgentConfigLayer.LiveAgentConfigStore;
    const models = yield* LiveAgentModelsLayer.LiveAgentModels;
    const decider = yield* LiveAgentDeciderLayer.LiveAgentDecider;
    const ask = yield* LiveAgentAskLayer.LiveAgentAsk;
    const updateHold = yield* ServiceUpdateHold.optional;

    /** The refusal for this request, or null when it is the desktop main process of this Mac. */
    const authorize = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.headers.cookie !== undefined || request.headers.origin !== undefined)
        return "forbidden" as const;
      if (!/^Bearer \S+$/.test(request.headers.authorization ?? "")) return "unauthorized" as const;
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
      if (Option.isNone(session)) return "unauthorized" as const;
      const proof = desktopOwnerProofOf(request);
      if (
        !proof ||
        !isOwnApp(session.value, request) ||
        !session.value.scopes.includes(AuthOrchestrationOperateScope) ||
        ownAppProofKind({
          proof,
          launchSecret: config.desktopBootstrapSecret,
          verifier: yield* secrets.get(DESKTOP_OWNER_VERIFIER_SECRET).pipe(
            Effect.map(Option.getOrNull),
            Effect.orElseSucceed(() => null),
          ),
          nowMs: yield* Clock.currentTimeMillis,
        }) === null
      )
        return "forbidden" as const;
      return null;
    });

    /** The JSON body, after authorization, within the route's cap; a code on refusal. */
    const body = (cap: number) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const length = Number(request.headers["content-length"]);
        if (!Number.isSafeInteger(length) || length < 1 || length > cap)
          return { error: "too_large" as const };
        const text = yield* request.text.pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(cap)),
          Effect.option,
        );
        if (Option.isNone(text)) return { error: "too_large" as const };
        return { value: Option.getOrNull(decode(text.value)) as unknown };
      });

    const route = <R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>) =>
      Effect.gen(function* () {
        const refused = yield* authorize;
        if (refused !== null) return refuse(refused);
        return yield* handler;
      }).pipe(Effect.catchCause(() => Effect.succeed(refuse("internal"))));

    // The local check remains free. For an explicit paid rehearsal the client can only
    // request this one script. No microphone audio, transcription or screen enters this route.
    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.voiceSample,
      route(
        Effect.gen(function* () {
          const read = yield* body(32);
          if ("error" in read) return refuse(read.error);
          if (read.value !== "hear-me") return refuse("bad_request");
          if (!(yield* voiceReplyAllowed)) return refuse("rules_hold");
          if (yield* updateHold.isHeld) return refuse("busy");
          const answer = yield* synthesizeVoiceReply(
            "Yes, I can hear you. Click the square to finish.",
          ).pipe(Effect.option);
          if (!(yield* voiceReplyAllowed)) return refuse("rules_hold");
          if (Option.isNone(answer)) return refuse("not_configured");
          const audio = parseVoiceSample(answer.value.audio);
          return audio === null ? refuse("too_large") : json(audio);
        }),
      ),
    );

    yield* router.add("GET", LIVE_AGENT_ROUTES.config, route(Effect.map(store.read, json)));

    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.visionModels,
      route(
        Effect.gen(function* () {
          const read = yield* body(32);
          if ("error" in read) return refuse(read.error);
          const version = read.value;
          if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
            return refuse("bad_request");
          const result = yield* models.visionModels(version);
          return typeof result === "string" ? refuse(result) : json(result);
        }),
      ),
    );

    yield* router.add(
      "PUT",
      LIVE_AGENT_ROUTES.config,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.config);
          if ("error" in read) return refuse(read.error);
          const patch = parseConfigPatch(read.value);
          if (patch === null) return refuse("bad_request");
          // The plan planner ships off until the installed client is shown isolated and to keep
          // frames off disk (H-02): it cannot be chosen, not only refused at start.
          if (patch.provider === "codex-plan" && !(yield* models.codexAvailable))
            return refuse("codex_unavailable");
          const saved = yield* store.save(patch).pipe(Effect.result);
          if (Result.isFailure(saved)) {
            // A failed write was rolled back, but a key may have changed for a moment: end every
            // grant anyway, so no session keeps running across a half-saved change.
            if (saved.failure.reason === "persist") yield* models.revokeAll;
            return refuse("bad_request");
          }
          // Any saved change bumps the version; grants pinned to the old one are over.
          yield* models.revokeAll;
          return json(saved.success);
        }),
      ),
    );

    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.session,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.session);
          if ("error" in read) return refuse(read.error);
          const request = parseSessionRequest(read.value);
          if (request === null) return refuse("bad_request");
          if (request.action === "end") {
            yield* models.end(request.session);
            return json({ ended: true });
          }
          const started = yield* models.start(request.mode, request.previous);
          return started.ok ? json(started.grant) : refuse(started.error);
        }),
      ),
    );

    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.turn,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.turn);
          if ("error" in read) return refuse(read.error);
          const request = parseTurnRequest(read.value);
          if (request === null) return refuse("bad_request");
          const turn = yield* models.turn(request);
          if (!turn.ok) return refuse(turn.error);
          return HttpServerResponse.stream(turn.lines.pipe(Stream.encodeText), {
            contentType: LIVE_AGENT_NDJSON_HEADERS["content-type"],
            headers: LIVE_AGENT_NDJSON_HEADERS,
          });
        }),
      ),
    );

    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.decide,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.decide);
          if ("error" in read) return refuse(read.error);
          const request = parseDecideRequest(read.value);
          if (request === null) return refuse("bad_request");
          const checked = yield* models.check(request.session);
          if (!checked.ok) return refuse(checked.error);
          const answer = yield* decider.decide(request, checked.config, checked.jev);
          // The grant may have ended while the check ran: its answer authorises nothing then.
          const still = yield* models.check(request.session);
          if (!still.ok) return refuse(still.error);
          return json(answer);
        }),
      ),
    );

    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.handoff,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.handoff);
          if ("error" in read) return refuse(read.error);
          const request = parseHandoffRequest(read.value);
          if (request === null) return refuse("bad_request");
          const checked = yield* models.check(request.session);
          if (!checked.ok) return refuse(checked.error);
          const result = yield* ask.send(request.session, request.requestId, request.text);
          return typeof result === "string"
            ? refuse(result === "not_found" ? "not_found" : "not_configured")
            : json(result);
        }),
      ),
    );

    yield* router.add(
      "GET",
      LIVE_AGENT_ROUTES.handoff,
      route(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = HttpServerRequest.toURL(request);
          if (Option.isNone(url)) return refuse("bad_request");
          const query = parseHandoffQuery(url.value.searchParams);
          if (query === null) return refuse("bad_request");
          const checked = yield* models.check(query.session);
          if (!checked.ok) return refuse(checked.error);
          const result = yield* ask.status(query.session, query.requestId);
          return typeof result === "string"
            ? refuse(result === "not_found" ? "not_found" : "not_configured")
            : json(result);
        }),
      ),
    );

    yield* router.add(
      "GET",
      LIVE_AGENT_ROUTES.status,
      route(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          // Only the query matters here; the host is not needed to read it.
          const query = new URLSearchParams(request.url.split("?")[1] ?? "");
          const asked = query.get("session");
          const mode = query.get("mode");
          if (asked === null) {
            if (mode !== null) return refuse("bad_request");
            return json(yield* models.status);
          }
          if (mode !== null && !(LIVE_AGENT_MODES as readonly string[]).includes(mode))
            return refuse("bad_request");
          // A fresh check of this grant before a capture or an act: the session is named only
          // while it passes now, in the asked mode. Any doubt names no session.
          const checked = yield* models.check(
            asked,
            mode === null ? undefined : (mode as LiveAgentMode),
          );
          const status = yield* models.status;
          return json({
            ...status,
            session: checked.ok && status.session === asked ? asked : null,
          });
        }),
      ),
    );
  }),
);

/** The routes with their services; the hand-off reaches the assistant's conversation. */
export const layer = routeLayer.pipe(
  Layer.provide(Layer.mergeAll(LiveAgentDeciderLayer.layer, LiveAgentAskLayer.layer)),
  Layer.provide(LiveAgentModelsLayer.layer),
  Layer.provide(Layer.mergeAll(LiveAgentConfigLayer.layer, LiveAgentSpendLayer.layer)),
);
