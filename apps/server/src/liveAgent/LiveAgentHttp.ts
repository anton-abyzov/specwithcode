/**
 * The desktop-only Ask Persi routes (`LIVE_AGENT_ROUTES`). Every route checks, before it reads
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
import { parseRouteCheckRequest } from "@specweave-studio/shared/liveAgent/modelRoutes";
import {
  LIVE_AGENT_MAX_BODY_BYTES,
  LIVE_AGENT_MAX_PROJECTS,
  LIVE_AGENT_MODES,
  LIVE_AGENT_NDJSON_HEADERS,
  LIVE_AGENT_ROUTES,
  LIVE_AGENT_VOICE_MAX_LINE,
  parseVoiceOpen,
  parseVoiceSample,
  parseVoiceSend,
  parseConfigPatch,
  parseDecideRequest,
  parseHandoffQuery,
  parseHandoffRequest,
  parseSessionRequest,
  parseTurnRequest,
  isDisplayOnlyPatch,
  isFolderPath,
  speechChoiceOffered,
  speechBackendOf,
  type LiveAgentMode,
  type LiveAgentProject,
  type LiveAgentRouteError,
  LIVE_AGENT_CONFIG_KEY_SOURCES_QUERY,
  withoutKeySources,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  encodePlanTurnHeader,
  LIVE_AGENT_PLAN_CHOICE_ROUTE,
  LIVE_AGENT_PLAN_ROUTE,
  LIVE_AGENT_PLAN_TURN_HEADER,
  LIVE_AGENT_PLAN_WARM_ROUTE,
  parsePlanChoice,
  parsePlanWarmRequest,
} from "@specweave-studio/shared/liveAgent/planStatus";
import {
  LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE,
  LIVE_AGENT_PLAN_VOICE_MAX_LINE,
  LIVE_AGENT_PLAN_VOICE_ROUTE,
  LIVE_AGENT_PLAN_VOICE_SEND_ROUTE,
  parsePlanVoiceCheckOpen,
  parsePlanVoiceOpen,
  parsePlanVoiceSend,
} from "@specweave-studio/shared/liveAgent/voiceSession";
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
import * as ProjectService from "../project/ProjectService.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { synthesizeVoiceReply, voiceReplyAllowed } from "../voice/VoiceSpeech.ts";
import * as GptLivePort from "../voice/live/gptLivePort.ts";
import * as LiveAgentAskLayer from "./LiveAgentAsk.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import * as LiveAgentDeciderLayer from "./LiveAgentDecider.ts";
import * as LiveAgentModelsLayer from "./LiveAgentModels.ts";
import * as LiveAgentSpendLayer from "./LiveAgentSpend.ts";
import * as LiveAgentVoiceLayer from "./LiveAgentVoice.ts";
import { LiveAgentLiveVoice } from "./LiveAgentLiveVoice.ts";
import { LiveAgentPlanVoice } from "./LiveAgentPlanVoice.ts";
import * as LiveAgentCodexVoiceLayer from "./LiveAgentCodexVoice.ts";
import { LiveAgentLocalSpeech } from "./LiveAgentLocalSpeech.ts";
import { LiveAgentCloudSpeech, mintSpeechSecret } from "./LiveAgentSpeechSecret.ts";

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
  key_rejected: 409,
  provider_auth: 409,
  provider_model: 409,
  provider_rate_limited: 429,
  provider_billing: 402,
  provider_overloaded: 503,
  provider_timeout: 504,
  provider_unavailable: 502,
  no_speech_key: 409,
  speech_unavailable: 502,
  internal: 500,
};

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown) => HttpServerResponse.jsonUnsafe(body, { headers: NO_STORE });
const refuse = (error: LiveAgentRouteError) =>
  HttpServerResponse.jsonUnsafe({ error }, { status: STATUS[error], headers: NO_STORE });

/** A project name as the desktop's parser takes it: one line of 1 to 200 characters. */
const PROJECT_NAME = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;

/**
 * Persi's projects with a folder on this Mac, as the open-by-name lookup reads them. A folder that
 * `isFolderPath` refuses (hidden, a package, Library, a system root) is left out, and so is a name
 * the desktop would refuse. Names and paths stay local: never logged, never sent to a model.
 */
export function projectsForOpen(
  projects: ReadonlyArray<{
    readonly title: string;
    readonly workspaceRoot: string | null;
    readonly deletedAt: string | null;
  }>,
): LiveAgentProject[] {
  const out: LiveAgentProject[] = [];
  const seen = new Set<string>();
  for (const project of projects) {
    const path = project.workspaceRoot;
    if (project.deletedAt !== null || path === null || seen.has(path) || !isFolderPath(path))
      continue;
    const name = project.title.trim();
    if (!PROJECT_NAME.test(name)) continue;
    seen.add(path);
    out.push({ name, path });
    if (out.length >= LIVE_AGENT_MAX_PROJECTS) break;
  }
  return out;
}

/** Body caps per route; the turn carries one frame. */
const BODY_CAP = {
  config: 8 * 1024,
  session: 1024,
  turn: LIVE_AGENT_MAX_BODY_BYTES,
  decide: 16 * 1024,
  handoff: 16 * 1024,
  voiceSend: LIVE_AGENT_VOICE_MAX_LINE,
  planVoice: LIVE_AGENT_PLAN_VOICE_MAX_LINE,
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
    const send = yield* LiveAgentModelsLayer.LiveAgentFetch;
    const cloudSpeech = yield* LiveAgentCloudSpeech;
    const localSpeech = yield* LiveAgentLocalSpeech;
    const liveVoice = yield* LiveAgentLiveVoice;
    const planVoice = yield* LiveAgentPlanVoice;
    const voice = yield* LiveAgentVoiceLayer.LiveAgentVoice;
    const planVoiceSessions = yield* LiveAgentCodexVoiceLayer.LiveAgentCodexVoice;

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

    /** Whether the client asked for the key source fields an older desktop does not parse. */
    const asksKeySources = Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
      const [name, value] = LIVE_AGENT_CONFIG_KEY_SOURCES_QUERY.split("=");
      return new URLSearchParams(request.url.split("?")[1] ?? "").get(name!) === value;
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
          const answer = yield* synthesizeVoiceReply("Yes, I can hear you.").pipe(Effect.option);
          if (!(yield* voiceReplyAllowed)) return refuse("rules_hold");
          if (Option.isNone(answer)) return refuse("not_configured");
          const audio = parseVoiceSample(answer.value.audio);
          return audio === null ? refuse("too_large") : json(audio);
        }),
      ),
    );

    yield* router.add(
      "GET",
      LIVE_AGENT_ROUTES.config,
      route(
        Effect.gen(function* () {
          const config = yield* store.read;
          return json((yield* asksKeySources) ? config : withoutKeySources(config));
        }),
      ),
    );

    // The ChatGPT plan check. It starts the installed Codex CLI and asks it about the sign-in,
    // models and limits; no screen, request or credential passes. POST "recheck" runs it again.
    yield* router.add(
      "GET",
      LIVE_AGENT_PLAN_ROUTE,
      route(Effect.map(models.planStatus(false), json)),
    );
    yield* router.add(
      "POST",
      LIVE_AGENT_PLAN_ROUTE,
      route(
        Effect.gen(function* () {
          const read = yield* body(32);
          if ("error" in read) return refuse(read.error);
          if (read.value !== "recheck") return refuse("bad_request");
          return json(yield* models.planStatus(true));
        }),
      ),
    );
    // The plan's speed tier and model. A model change is a config change: it ends any session.
    yield* router.add(
      "PUT",
      LIVE_AGENT_PLAN_CHOICE_ROUTE,
      route(
        Effect.gen(function* () {
          const read = yield* body(256);
          if ("error" in read) return refuse(read.error);
          const choice = parsePlanChoice(read.value);
          if (choice === null) return refuse("bad_request");
          const status = yield* models.planChoose(choice);
          return typeof status === "string" ? refuse(status) : json(status);
        }),
      ),
    );
    // Speech started: warm a plan thread for this live grant. No screen or request passes.
    yield* router.add(
      "POST",
      LIVE_AGENT_PLAN_WARM_ROUTE,
      route(
        Effect.gen(function* () {
          const read = yield* body(256);
          if ("error" in read) return refuse(read.error);
          const request = parsePlanWarmRequest(read.value);
          if (request === null) return refuse("bad_request");
          const warm = yield* models.planWarm(request.session);
          return typeof warm === "string" ? refuse(warm) : json(warm);
        }),
      ),
    );

    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.routeCheck,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.config);
          if ("error" in read) return refuse(read.error);
          const request = parseRouteCheckRequest(read.value);
          if (request === null) return refuse("bad_request");
          const result = yield* models.routeCheck(request);
          return typeof result === "string" ? refuse(result) : json(result);
        }),
      ),
    );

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
          // Only a speech choice this build offers can be saved: OpenAI speech needs the cloud
          // route on, so no consent given while it is off covers a choice that only works later.
          // The local model runs on this Mac and sends no audio anywhere.
          if (
            patch.speechBackend !== undefined &&
            !speechChoiceOffered(patch.speechBackend, {
              cloud: cloudSpeech,
              local: localSpeech,
              live: liveVoice,
              plan: planVoice,
            })
          )
            return refuse("bad_request");
          // A check nobody picked follows the planner: OpenAI Decisions where the rules allow it.
          const decisionsAllowed = yield* models.decisionsAllowed;
          // A consent on ChatGPT voice is bound to the Codex home Settings name now.
          const codexHome = yield* models.codexHome;
          const keySources = yield* asksKeySources;
          const saved = yield* store
            .save(patch, { decisionsAllowed, codexHome, keySources })
            .pipe(Effect.result);
          if (Result.isFailure(saved)) {
            // A failed write was rolled back, but a key may have changed for a moment: end every
            // grant anyway, so no session keeps running across a half-saved change.
            if (saved.failure.reason === "persist") yield* models.revokeAll;
            return refuse("bad_request");
          }
          // Any other saved change bumps the version; grants pinned to the old one are over. A
          // display-only change keeps the version and every grant.
          if (!isDisplayOnlyPatch(patch)) yield* models.revokeAll;
          return json(keySources ? saved.success : withoutKeySources(saved.success));
        }),
      ),
    );

    // A short-lived OpenAI secret for the helper's transcription socket. The request carries
    // nothing; the key stays here, and the secret is answered once, uncached and unlogged.
    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.speechSecret,
      route(
        Effect.gen(function* () {
          const current = yield* store.read;
          if (!current.enabled) return refuse("disabled");
          if (speechBackendOf(current, cloudSpeech) !== "openai-realtime")
            return refuse("not_configured");
          // The same rules and consent a session start needs, before the key is even read.
          const refused = yield* models.speechRefusal(current);
          if (refused !== null) return refuse(refused);
          const key = yield* store.speechKey(current);
          if (key === null) return refuse("no_speech_key");
          // A saved choice and consent alone never authorize a connection. The desktop
          // obtains a grant before minting and keeps it alive while the panel is running.
          const active = yield* models.status;
          if (active.session === null || !active.ready) return refuse("grant_revoked");
          if (active.spentUsd >= active.capUsd) return refuse("budget");
          const minted = yield* mintSpeechSecret(key, send);
          if (typeof minted === "string") return refuse(minted);
          // The settings changed while OpenAI answered: the secret was asked for the old ones.
          const after = yield* store.read;
          if (after.version !== current.version) return refuse("busy");
          // The rules or an update hold may have turned on meanwhile.
          const refusedAfter = yield* models.speechRefusal(after);
          if (refusedAfter !== null) return refuse(refusedAfter);
          const latest = yield* models.status;
          if (latest.session !== active.session || !latest.ready) return refuse("grant_revoked");
          if (latest.spentUsd >= latest.capUsd) return refuse("budget");
          return json(minted);
        }),
      ),
    );

    // GPT-Live voice (1953) on a live grant. Grant problems answer the usual route errors; every
    // refusal past the grant (switch, rules, consent, key, spend, OpenAI) is streamed as
    // `fallback` then `end`, so the person sees why the Mac serves the turn instead.
    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.voice,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.session);
          if ("error" in read) return refuse(read.error);
          const request = parseVoiceOpen(read.value);
          if (request === null) return refuse("bad_request");
          const checked = yield* models.check(request.session);
          if (!checked.ok) return refuse(checked.error);
          return HttpServerResponse.stream(
            voice.open(request.session, checked.config).pipe(Stream.encodeText),
            {
              contentType: LIVE_AGENT_NDJSON_HEADERS["content-type"],
              headers: LIVE_AGENT_NDJSON_HEADERS,
            },
          );
        }),
      ),
    );

    // Audio, mute, a released line or Stop, into an open voice session of a live grant.
    yield* router.add(
      "POST",
      LIVE_AGENT_ROUTES.voiceSend,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.voiceSend);
          if ("error" in read) return refuse(read.error);
          const request = parseVoiceSend(read.value);
          if (request === null) return refuse("bad_request");
          const checked = yield* models.check(request.session);
          if (!checked.ok) return refuse(checked.error);
          const sent = yield* voice.send(request);
          return sent === "ok" ? json({ ok: true }) : refuse(sent);
        }),
      ),
    );

    // ChatGPT voice (1953, route B) on a live grant: the voice window's offer goes to the person's
    // own Codex, and its answer comes back as the first line. Every refusal past the grant check
    // is streamed as `fallback` then `end`, so the turn uses Apple and the person sees why.
    yield* router.add(
      "POST",
      LIVE_AGENT_PLAN_VOICE_ROUTE,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.planVoice);
          if ("error" in read) return refuse(read.error);
          const request = parsePlanVoiceOpen(read.value);
          if (request === null) return refuse("bad_request");
          const checked = yield* models.check(request.session);
          if (!checked.ok) return refuse(checked.error);
          return HttpServerResponse.stream(
            planVoiceSessions
              .open(request.session, checked.config, request.sdp)
              .pipe(Stream.encodeText),
            {
              contentType: LIVE_AGENT_NDJSON_HEADERS["content-type"],
              headers: LIVE_AGENT_NDJSON_HEADERS,
            },
          );
        }),
      ),
    );

    // The ChatGPT voice check (1953, route B) for this Mac. GET reads the last result for this
    // Codex release, binary and home; nothing starts. POST runs one check with the hidden voice
    // window's offer, only from a click in Settings: it uses a little of the plan's voice allowance
    // and hears a generated sentence, never the microphone. Only the desktop main process of this
    // Mac passes `authorize`; no grant is needed, since nothing it hears starts anything.
    yield* router.add(
      "GET",
      LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE,
      route(
        Effect.map(planVoiceSessions.checkStatus, (status) =>
          typeof status === "string" ? refuse(status) : json(status),
        ),
      ),
    );
    yield* router.add(
      "POST",
      LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.planVoice);
          if ("error" in read) return refuse(read.error);
          const request = parsePlanVoiceCheckOpen(read.value);
          if (request === null) return refuse("bad_request");
          if (yield* updateHold.isHeld) return refuse("busy");
          const lines = yield* planVoiceSessions.check(request.sdp);
          if (typeof lines === "string") return refuse(lines);
          return HttpServerResponse.stream(lines.pipe(Stream.encodeText), {
            contentType: LIVE_AGENT_NDJSON_HEADERS["content-type"],
            headers: LIVE_AGENT_NDJSON_HEADERS,
          });
        }),
      ),
    );

    // An utterance opening or closing, a released line, an interrupt or Stop, into an open
    // ChatGPT voice session of a live grant.
    yield* router.add(
      "POST",
      LIVE_AGENT_PLAN_VOICE_SEND_ROUTE,
      route(
        Effect.gen(function* () {
          const read = yield* body(BODY_CAP.voiceSend);
          if ("error" in read) return refuse(read.error);
          const request = parsePlanVoiceSend(read.value);
          if (request === null) return refuse("bad_request");
          const checked = yield* models.check(request.session);
          if (!checked.ok) return refuse(checked.error);
          const sent = yield* planVoiceSessions.send(request);
          return sent === "ok" ? json({ ok: true }) : refuse(sent);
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
            headers:
              turn.plan === undefined
                ? LIVE_AGENT_NDJSON_HEADERS
                : {
                    ...LIVE_AGENT_NDJSON_HEADERS,
                    [LIVE_AGENT_PLAN_TURN_HEADER]: encodePlanTurnHeader(turn.plan),
                  },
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

    // Persi's own projects, for "open the billing project": only on a live grant, and only to
    // the desktop of this Mac. The planner never receives this list.
    yield* router.add(
      "GET",
      LIVE_AGENT_ROUTES.projects,
      route(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const query = new URLSearchParams(request.url.split("?")[1] ?? "");
          const asked = query.get("session");
          if (asked === null || [...query.keys()].some((key) => key !== "session"))
            return refuse("bad_request");
          const checked = yield* models.check(asked);
          if (!checked.ok) return refuse(checked.error);
          const projectService = yield* Effect.serviceOption(ProjectService.ProjectService);
          if (Option.isNone(projectService)) return json({ projects: [] });
          const all = yield* projectService.value.snapshot.pipe(
            Effect.map((snapshot) => snapshot.projects),
            Effect.orElseSucceed(() => []),
          );
          return json({ projects: projectsForOpen(all) });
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

/**
 * The routes with their services; the hand-off reaches the assistant's conversation and GPT-Live
 * voice reaches OpenAI.
 */
export const layer = routeLayer.pipe(
  Layer.provide(
    Layer.mergeAll(
      LiveAgentDeciderLayer.layer,
      LiveAgentAskLayer.layer,
      // GPT-Live voice opens the real OpenAI socket here; tests provide a fake port.
      LiveAgentVoiceLayer.layer.pipe(Layer.provide(GptLivePort.layerSocket)),
      // ChatGPT voice starts the person's own Codex CLI; tests provide a fake app-server.
      LiveAgentCodexVoiceLayer.layer,
    ),
  ),
  Layer.provide(LiveAgentModelsLayer.layer),
  Layer.provide(Layer.mergeAll(LiveAgentConfigLayer.layer, LiveAgentSpendLayer.layer)),
);
