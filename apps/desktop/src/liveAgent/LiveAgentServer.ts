// @effect-diagnostics globalFetch:off -- Authenticated requests to the desktop's own service only.
// @effect-diagnostics globalTimers:off -- Request and stream bounds run outside any Effect fiber.
// @effect-diagnostics globalDate:off -- The grant's expiry is on the server's wall clock.
/**
 * Ask Persi talks to this machine's own server only, through the desktop-only routes:
 * bearer token plus the desktop owner proof, no cookies, no redirects, a URL on this machine.
 * Every body is bounded and checked with the shared contract before anything uses it.
 */
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import {
  parseRouteCheckRequest,
  parseRouteCheckResult,
  type LiveAgentRouteCheckResult,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import {
  LIVE_AGENT_PLAN_CHOICE_ROUTE,
  LIVE_AGENT_PLAN_ROUTE,
  LIVE_AGENT_PLAN_TURN_HEADER,
  LIVE_AGENT_PLAN_WARM_ROUTE,
  parsePlanChoice,
  parsePlanStatus,
  parsePlanTurnHeader,
  parsePlanWarm,
  type LiveAgentPlanStatus,
  type LiveAgentPlanTurn,
  type LiveAgentPlanWarm,
} from "@specweave-studio/shared/liveAgent/planStatus";
import {
  LIVE_AGENT_DECIDE_TIMEOUT_MS,
  LIVE_AGENT_MAX_STREAM_LINE,
  LIVE_AGENT_CONFIG_KEY_SOURCES_QUERY,
  LIVE_AGENT_ROUTES,
  parseVisionModels,
  parseVoiceSample,
  LIVE_AGENT_SAMPLE_LIMIT,
  parseConfig,
  parseConfigPatch,
  parseGrant,
  parseHandoffStatus,
  parseProjectsResponse,
  parseRouteError,
  parseSessionEnded,
  parseSpeechSecret,
  parseStatusResponse,
  parseStreamChunk,
  parseVoiceChunk,
  parseVoiceOpen,
  parseVoiceSend,
  LIVE_AGENT_VOICE_MAX_LINE,
  type LiveAgentVoiceChunk,
  type LiveAgentVoiceEndReason,
  type LiveAgentVoiceSend,
  type LiveAgentBridgeError,
  type LiveAgentBridgeResult,
  type LiveAgentConfig,
  type LiveAgentDecideRequest,
  type LiveAgentGrant,
  type LiveAgentHandoffQuery,
  type LiveAgentHandoffRequest,
  type LiveAgentHandoffStatus,
  type LiveAgentMode,
  type LiveAgentProject,
  type LiveAgentSpeechSecret,
  type LiveAgentStatus,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type StreamEndReason,
  type LiveAgentTurnError,
} from "@specweave-studio/shared/liveAgent/protocol";

import {
  LIVE_AGENT_PLAN_VOICE_MAX_LINE,
  LIVE_AGENT_PLAN_VOICE_ROUTE,
  LIVE_AGENT_PLAN_VOICE_SEND_ROUTE,
  parsePlanVoiceChunk,
  parsePlanVoiceOpen,
  parsePlanVoiceSend,
  type LiveAgentPlanVoiceChunk,
  type LiveAgentPlanVoiceEndReason,
  type LiveAgentPlanVoiceSend,
  LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE,
  parsePlanVoiceCheck,
  parsePlanVoiceCheckChunk,
  parsePlanVoiceCheckOpen,
  type LiveAgentPlanVoiceCheck,
  type LiveAgentPlanVoiceCheckChunk,
} from "@specweave-studio/shared/liveAgent/voiceSession";

import { isThisMachineServiceUrl } from "../backend/desktopServiceCredential.ts";

export interface LiveAgentPlace {
  readonly httpBaseUrl: URL;
  /** The app's owner proof; a secret, never logged and never sent off this machine. */
  readonly proof: string;
}

export interface LiveAgentServerDeps {
  /** This machine's service and the owner proof, or null when there is none yet. */
  readonly place: () => Promise<LiveAgentPlace | null>;
  readonly token: () => Promise<string>;
  readonly fetch?: typeof fetch;
}

type Result<T> = LiveAgentBridgeResult<T>;

/** A JSON answer is small; a turn body is streamed and bounded separately. */
const MAX_JSON_BYTES = 64 * 1024;
/** Up to `LIVE_AGENT_MAX_PROJECTS` names and folder paths. */
const MAX_PROJECTS_BYTES = 1024 * 1024;
/** A connection check can list 500 model IDs with their prices and image support. */
const MAX_ROUTE_CHECK_BYTES = 128 * 1024;
const JSON_TIMEOUT_MS = 10_000;
/** This build parses which saved key pays for speech; an older desktop never asks for it. */
const CONFIG_WITH_KEY_SOURCES = `${LIVE_AGENT_ROUTES.config}?${LIVE_AGENT_CONFIG_KEY_SOURCES_QUERY}`;
/** Allow the server to report its own timeouts (10 s for the list, 60 s for inference). */
const ROUTE_CHECK_TIMEOUT_MS = { connection: 15_000, vision: 65_000 } as const;
/** The plan check starts Codex and asks OpenAI about the sign-in: the server bounds it at 32 s. */
const PLAN_CHECK_TIMEOUT_MS = 35_000;
/** The whole turn stream: 64 KiB of text, escaped, plus timing, usage and end records. */
export const MAX_TURN_BYTES = 1024 * 1024;
export const MAX_TURN_RECORDS = 4_096;
export const MAX_TURN_MS = 90_000;

export interface TurnEnd {
  readonly reason: StreamEndReason;
  readonly code?: LiveAgentTurnError;
}

/** Why a turn stream gave no clean answer: never a provider body, only a fixed word. */
export type TurnFailure = LiveAgentBridgeError | "malformed" | "too_large" | "no_end" | "aborted";

export type TurnResult =
  | {
      readonly ok: true;
      readonly end: TurnEnd;
      /** On the ChatGPT plan: the model, effort and tiers the service named for this turn. */
      readonly plan?: LiveAgentPlanTurn;
    }
  | {
      readonly ok: false;
      readonly error: TurnFailure;
      /** The plan header, when the service sent it before the stream failed (log only). */
      readonly plan?: LiveAgentPlanTurn;
    };

/**
 * How a GPT-Live voice stream ended. Never a provider body: `end` names the server's reason, and
 * any other end is a fixed word the relay turns into a fallback to this Mac.
 */
export type VoiceStreamResult = StreamResult<LiveAgentVoiceEndReason>;

/** How a ChatGPT voice stream ended, in the same words. */
export type PlanVoiceStreamResult = StreamResult<LiveAgentPlanVoiceEndReason>;

/** How the ChatGPT voice check stream ended: `result` when its last line was the result. */
export type PlanVoiceCheckStreamResult = StreamResult<"result">;

type StreamFailure = LiveAgentBridgeError | "malformed" | "too_large" | "no_end" | "aborted";
type StreamResult<End extends string> =
  | { readonly ok: true; readonly end: End }
  | { readonly ok: false; readonly error: StreamFailure };

/** An answer that is exactly `{ok: true}`. */
const parseOk = (value: unknown): { readonly ok: true } | null =>
  value !== null &&
  typeof value === "object" &&
  Object.keys(value).length === 1 &&
  (value as { ok?: unknown }).ok === true
    ? ({ ok: true } as const)
    : null;

function usable(place: LiveAgentPlace | null, token: string): place is LiveAgentPlace {
  if (!place || !token || !place.proof) return false;
  const base = place.httpBaseUrl;
  return (
    isThisMachineServiceUrl(base) &&
    !base.username &&
    !base.password &&
    (base.protocol === "http:" || base.protocol === "https:")
  );
}

function jsonByteLimit(path: string): number {
  if (path === LIVE_AGENT_ROUTES.routeCheck) return MAX_ROUTE_CHECK_BYTES;
  if (path === LIVE_AGENT_ROUTES.voiceSample) return LIVE_AGENT_SAMPLE_LIMIT + 2;
  if (path.startsWith(`${LIVE_AGENT_ROUTES.projects}?`)) return MAX_PROJECTS_BYTES;
  return MAX_JSON_BYTES;
}

async function readBounded(response: Response, max: number, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.length;
    if (signal.aborted || length > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(part.value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

export class LiveAgentServer {
  readonly #deps: LiveAgentServerDeps;

  constructor(deps: LiveAgentServerDeps) {
    this.#deps = deps;
  }

  /** The owner-proved request. Null when there is no usable local service. */
  async #send(
    path: string,
    init: { readonly method: "GET" | "PUT" | "POST"; readonly body?: unknown },
    signal: AbortSignal,
  ): Promise<Response | null> {
    const place = await this.#deps.place();
    const token = place ? await this.#deps.token() : "";
    if (signal.aborted || !usable(place, token)) return null;
    const send = this.#deps.fetch ?? fetch;
    return send(new URL(path, place.httpBaseUrl), {
      method: init.method,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal,
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        authorization: `Bearer ${token}`,
        [DESKTOP_OWNER_PROOF_HEADER]: place.proof,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  }

  async #json<T>(
    path: string,
    init: { readonly method: "GET" | "PUT" | "POST"; readonly body?: unknown },
    parse: (value: unknown) => T | null,
    outer?: AbortSignal,
    timeoutMs = JSON_TIMEOUT_MS,
  ): Promise<Result<T>> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    const signal = outer ? AbortSignal.any([outer, timeout.signal]) : timeout.signal;
    try {
      const response = await this.#send(path, init, signal);
      if (!response) return { ok: false, error: "unavailable" };
      const body = await readBounded(response, jsonByteLimit(path), signal);
      if (timeout.signal.aborted) return { ok: false, error: "timeout" };
      if (!response.ok) return { ok: false, error: parseRouteError(body)?.error ?? "unavailable" };
      const value = parse(body);
      return value === null ? { ok: false, error: "unavailable" } : { ok: true, value };
    } catch {
      return { ok: false, error: timeout.signal.aborted ? "timeout" : "unavailable" };
    } finally {
      clearTimeout(timer);
    }
  }

  voiceSample(signal: AbortSignal): Promise<Result<string>> {
    return this.#json(
      LIVE_AGENT_ROUTES.voiceSample,
      { method: "POST", body: "hear-me" },
      parseVoiceSample,
      signal,
      32_000,
    );
  }

  visionModels(version: unknown): Promise<Result<readonly string[]>> {
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
      return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(
      LIVE_AGENT_ROUTES.visionModels,
      { method: "POST", body: version },
      parseVisionModels,
    );
  }

  /** Only the local service receives the draft. It chooses the provider connection and key. */
  routeCheck(request: unknown): Promise<Result<LiveAgentRouteCheckResult>> {
    const checked = parseRouteCheckRequest(request);
    if (checked === null) return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(
      LIVE_AGENT_ROUTES.routeCheck,
      { method: "POST", body: checked },
      (body) => {
        const result = parseRouteCheckResult(body);
        if (result?.check !== checked.check) return null;
        if (result.check === "vision" && result.saved) {
          const { baseUrl, model, ok } = result.saved;
          if (
            baseUrl !== checked.baseUrl ||
            model !== checked.model ||
            ok !== (result.code === "ok")
          )
            return null;
        }
        return result;
      },
      undefined,
      ROUTE_CHECK_TIMEOUT_MS[checked.check],
    );
  }

  /** The ChatGPT plan check. A recheck starts Codex again and can take a while. */
  planStatus(recheck: boolean): Promise<Result<LiveAgentPlanStatus>> {
    return this.#json(
      LIVE_AGENT_PLAN_ROUTE,
      recheck ? { method: "POST", body: "recheck" } : { method: "GET" },
      parsePlanStatus,
      undefined,
      PLAN_CHECK_TIMEOUT_MS,
    );
  }

  /**
   * Saves the plan's speed tier, its model, or both, and answers the plan status. A model change
   * is a config change: the server ends any session and clears consent.
   */
  planChoose(choice: unknown): Promise<Result<LiveAgentPlanStatus>> {
    const checked = parsePlanChoice(choice);
    if (checked === null) return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(
      LIVE_AGENT_PLAN_CHOICE_ROUTE,
      { method: "PUT", body: checked },
      parsePlanStatus,
      undefined,
      PLAN_CHECK_TIMEOUT_MS,
    );
  }

  /** Speech started in `session`: Codex readies one warm thread. No screen or words are sent. */
  planWarm(session: string, signal?: AbortSignal): Promise<Result<LiveAgentPlanWarm>> {
    return this.#json(
      LIVE_AGENT_PLAN_WARM_ROUTE,
      { method: "POST", body: { session } },
      parsePlanWarm,
      signal,
    );
  }

  getConfig(signal?: AbortSignal): Promise<Result<LiveAgentConfig>> {
    return this.#json(CONFIG_WITH_KEY_SOURCES, { method: "GET" }, parseConfig, signal);
  }

  saveConfig(patch: unknown, signal?: AbortSignal): Promise<Result<LiveAgentConfig>> {
    const checked = parseConfigPatch(patch);
    if (checked === null) return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(
      CONFIG_WITH_KEY_SOURCES,
      { method: "PUT", body: checked },
      parseConfig,
      signal,
    );
  }

  /**
   * A short-lived OpenAI client secret for the helper's speech connection. The service mints it
   * with the key it keeps; the answer goes only to the helper and is never logged.
   */
  speechSecret(signal?: AbortSignal): Promise<Result<LiveAgentSpeechSecret>> {
    return this.#json(
      LIVE_AGENT_ROUTES.speechSecret,
      { method: "POST" },
      parseSpeechSecret,
      signal,
    );
  }

  /**
   * With `about`, the service runs its full grant check for that session in that mode and names
   * the session only while the check passes now (H5); without it, a plain readiness read.
   */
  status(
    signal?: AbortSignal,
    about?: { readonly session: string; readonly mode: LiveAgentMode },
  ): Promise<Result<LiveAgentStatus>> {
    const route =
      about === undefined
        ? LIVE_AGENT_ROUTES.status
        : `${LIVE_AGENT_ROUTES.status}?${new URLSearchParams({ session: about.session, mode: about.mode }).toString()}`;
    return this.#json(route, { method: "GET" }, parseStatusResponse, signal);
  }

  /** `previous`: the grant this one replaces in the same panel session, so its spend carries. */
  startSession(
    mode: LiveAgentMode,
    signal?: AbortSignal,
    previous?: string,
  ): Promise<Result<LiveAgentGrant>> {
    return this.#json(
      LIVE_AGENT_ROUTES.session,
      {
        method: "POST",
        body: { action: "start", mode, ...(previous === undefined ? {} : { previous }) },
      },
      parseGrant,
      signal,
    );
  }

  endSession(session: string, signal?: AbortSignal): Promise<Result<{ readonly ended: true }>> {
    return this.#json(
      LIVE_AGENT_ROUTES.session,
      { method: "POST", body: { action: "end", session } },
      parseSessionEnded,
      signal,
    );
  }

  /** The raw answer; the caller binds it to its request with `decisionScore`. Null on any failure. */
  async decide(request: LiveAgentDecideRequest, signal?: AbortSignal): Promise<unknown> {
    const result = await this.#json(
      LIVE_AGENT_ROUTES.decide,
      { method: "POST", body: request },
      (value) => value ?? null,
      signal,
      LIVE_AGENT_DECIDE_TIMEOUT_MS,
    );
    return result.ok ? result.value : null;
  }

  handoff(
    request: LiveAgentHandoffRequest,
    signal?: AbortSignal,
  ): Promise<Result<LiveAgentHandoffStatus>> {
    return this.#json(
      LIVE_AGENT_ROUTES.handoff,
      { method: "POST", body: request },
      parseHandoffStatus,
      signal,
    );
  }

  handoffStatus(
    query: LiveAgentHandoffQuery,
    signal?: AbortSignal,
  ): Promise<Result<LiveAgentHandoffStatus>> {
    const params = new URLSearchParams({ session: query.session, requestId: query.requestId });
    return this.#json(
      `${LIVE_AGENT_ROUTES.handoff}?${params.toString()}`,
      { method: "GET" },
      parseHandoffStatus,
      signal,
    );
  }

  /**
   * Persi's projects on this Mac, names and folder paths, for opening one by name. The service
   * answers only on a live grant; the list stays in this process and never reaches a model.
   */
  projects(
    session: string,
    signal?: AbortSignal,
  ): Promise<Result<{ readonly projects: readonly LiveAgentProject[] }>> {
    const params = new URLSearchParams({ session });
    return this.#json(
      `${LIVE_AGENT_ROUTES.projects}?${params.toString()}`,
      { method: "GET" },
      parseProjectsResponse,
      signal,
    );
  }

  /**
   * Opens GPT-Live voice on the live grant `session` and reads its NDJSON lines until `end`. It has
   * its own reader: a voice session lasts as long as the person talks, so only each line is bounded
   * (`LIVE_AGENT_VOICE_MAX_LINE`), never the whole stream's bytes, records or time. The caller
   * ends it with `signal`. Nothing may follow `end`, and a stream that stops without it is
   * `no_end`.
   */
  async voice(
    session: string,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentVoiceChunk) => void,
  ): Promise<VoiceStreamResult> {
    const open = parseVoiceOpen({ session });
    if (open === null) return { ok: false, error: "bad_request" };
    return this.#ndjson(
      LIVE_AGENT_ROUTES.voice,
      open,
      parseVoiceChunk,
      LIVE_AGENT_VOICE_MAX_LINE,
      signal,
      onChunk,
    );
  }

  /**
   * Opens ChatGPT voice (1953, route B) on the live grant `session` with the voice window's SDP
   * offer, and reads its NDJSON lines until `end`, as `voice` does. The offer and the answer are
   * secret for the call: never logged, never put in an error.
   */
  async planVoice(
    session: string,
    sdp: string,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentPlanVoiceChunk) => void,
  ): Promise<PlanVoiceStreamResult> {
    const open = parsePlanVoiceOpen({ session, sdp });
    if (open === null) return { ok: false, error: "bad_request" };
    return this.#ndjson(
      LIVE_AGENT_PLAN_VOICE_ROUTE,
      open,
      parsePlanVoiceChunk,
      LIVE_AGENT_PLAN_VOICE_MAX_LINE,
      signal,
      onChunk,
    );
  }

  /** The last ChatGPT voice check for this Mac as it is now. Nothing starts and nothing is spent. */
  planVoiceCheckStatus(): Promise<Result<LiveAgentPlanVoiceCheck>> {
    return this.#json(LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE, { method: "GET" }, parsePlanVoiceCheck);
  }

  /**
   * Runs one ChatGPT voice check with the hidden voice window's offer and reads its NDJSON lines
   * until the `result`. The caller bounds it with `signal`; dropping the stream fails the check
   * on the server and stops Codex. The offer and the answer are never logged.
   */
  async planVoiceCheck(
    sdp: string,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentPlanVoiceCheckChunk) => void,
  ): Promise<PlanVoiceCheckStreamResult> {
    const open = parsePlanVoiceCheckOpen({ sdp });
    if (open === null) return { ok: false, error: "bad_request" };
    return this.#ndjson(
      LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE,
      open,
      parsePlanVoiceCheckChunk,
      LIVE_AGENT_PLAN_VOICE_MAX_LINE,
      signal,
      onChunk,
      (chunk) => (chunk.t === "result" ? "result" : null),
    );
  }

  /** One message into the open ChatGPT voice session; a body the contract refuses is never sent. */
  planVoiceSend(
    body: LiveAgentPlanVoiceSend,
    signal?: AbortSignal,
  ): Promise<Result<{ readonly ok: true }>> {
    if (parsePlanVoiceSend(body) === null)
      return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(LIVE_AGENT_PLAN_VOICE_SEND_ROUTE, { method: "POST", body }, parseOk, signal);
  }

  /**
   * A voice stream's own reader: a voice session lasts as long as the person talks, so only each
   * line is bounded (`maxLine`), never the whole stream's bytes, records or time. The caller ends
   * it with `signal`. Nothing may follow `end`, and a stream that stops without it is `no_end`.
   */
  async #ndjson<Chunk extends { readonly t: string }, End extends string>(
    path: string,
    open: unknown,
    parse: (line: string) => Chunk | null,
    maxLine: number,
    signal: AbortSignal,
    onChunk: (chunk: Chunk) => void,
    endOf: (chunk: Chunk) => End | null = (chunk) =>
      chunk.t === "end" ? (chunk as unknown as { readonly reason: End }).reason : null,
  ): Promise<StreamResult<End>> {
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const fail = async (error: StreamFailure) => {
      await reader?.cancel().catch(() => undefined);
      return { ok: false, error } as const;
    };
    try {
      const response = await this.#send(path, { method: "POST", body: open }, signal);
      if (!response) return { ok: false, error: "unavailable" };
      if (!response.ok) {
        const body = await readBounded(response, MAX_JSON_BYTES, signal);
        return { ok: false, error: parseRouteError(body)?.error ?? "unavailable" };
      }
      reader = response.body?.getReader();
      if (!reader) return { ok: false, error: "unavailable" };
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let pending = "";
      let end: End | null = null;
      const take = (line: string): "malformed" | null => {
        if (line.length === 0) return null;
        if (end !== null) return "malformed";
        const chunk = parse(line);
        if (chunk === null) return "malformed";
        end = endOf(chunk);
        onChunk(chunk);
        return null;
      };
      for (;;) {
        const part = await reader.read();
        if (signal.aborted) return fail("aborted");
        if (part.done) break;
        let text: string;
        try {
          text = decoder.decode(part.value, { stream: true });
        } catch {
          return fail("malformed");
        }
        pending += text;
        let nl: number;
        while ((nl = pending.indexOf("\n")) !== -1) {
          const line = pending.slice(0, nl);
          pending = pending.slice(nl + 1);
          const problem = take(line);
          if (problem) return fail(problem);
          if (signal.aborted) return fail("aborted");
        }
        if (pending.length > maxLine) return fail("too_large");
      }
      try {
        pending += decoder.decode();
      } catch {
        return { ok: false, error: "malformed" };
      }
      if (pending.trim()) {
        const problem = take(pending);
        if (problem) return { ok: false, error: problem };
      }
      return end === null ? { ok: false, error: "no_end" } : { ok: true, end };
    } catch {
      return fail(signal.aborted ? "aborted" : "unavailable");
    }
  }

  /**
   * One message into the open voice session: microphone audio, mute, unmute, a released line, or
   * close. Checked with the shared contract first; a body it refuses is never sent.
   */
  voiceSend(
    body: LiveAgentVoiceSend,
    signal?: AbortSignal,
  ): Promise<Result<{ readonly ok: true }>> {
    if (parseVoiceSend(body) === null) return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(LIVE_AGENT_ROUTES.voiceSend, { method: "POST", body }, parseOk, signal);
  }

  /**
   * Streams a turn. Each NDJSON record is decoded as it arrives and handed to `onChunk` at once,
   * so the first command line can run while the model keeps writing. The stream is bounded in
   * bytes, records and time, must end with exactly one `end` record, and aborts with `signal`;
   * aborting the fetch is how a turn is cancelled.
   */
  async turn(
    request: LiveAgentTurnRequest,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentStreamChunk) => void,
  ): Promise<TurnResult> {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), MAX_TURN_MS);
    const both = AbortSignal.any([signal, limit.signal]);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    // Read from the response headers; a stream that fails later still names its plan.
    let plan: LiveAgentPlanTurn | null = null;
    const failed = (error: TurnFailure): TurnResult =>
      plan === null ? { ok: false, error } : { ok: false, error, plan };
    const fail = async (error: TurnFailure): Promise<TurnResult> => {
      await reader?.cancel().catch(() => undefined);
      return failed(error);
    };
    try {
      const response = await this.#send(
        LIVE_AGENT_ROUTES.turn,
        { method: "POST", body: request },
        both,
      );
      if (!response) return { ok: false, error: "unavailable" };
      if (!response.ok) {
        const body = await readBounded(response, MAX_JSON_BYTES, both);
        return { ok: false, error: parseRouteError(body)?.error ?? "unavailable" };
      }
      reader = response.body?.getReader();
      if (!reader) return { ok: false, error: "unavailable" };
      plan = parsePlanTurnHeader(response.headers.get(LIVE_AGENT_PLAN_TURN_HEADER));
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let pending = "";
      let bytes = 0;
      let records = 0;
      const seen: { end: TurnEnd | null } = { end: null };
      const take = (line: string): TurnFailure | null => {
        if (line.length === 0) return null;
        records++;
        if (records > MAX_TURN_RECORDS) return "too_large";
        // Nothing may follow the end record.
        if (seen.end !== null) return "malformed";
        const chunk = parseStreamChunk(line);
        if (chunk === null) return "malformed";
        if (chunk.t === "end")
          seen.end = chunk.code === undefined ? { reason: chunk.reason } : chunk;
        onChunk(chunk);
        return null;
      };
      for (;;) {
        const part = await reader.read();
        if (both.aborted) return fail(signal.aborted ? "aborted" : "timeout");
        if (part.done) break;
        bytes += part.value.length;
        if (bytes > MAX_TURN_BYTES) return fail("too_large");
        let text: string;
        try {
          text = decoder.decode(part.value, { stream: true });
        } catch {
          return fail("malformed");
        }
        pending += text;
        let nl: number;
        while ((nl = pending.indexOf("\n")) !== -1) {
          const line = pending.slice(0, nl);
          pending = pending.slice(nl + 1);
          const problem = take(line);
          if (problem) return fail(problem);
          if (both.aborted) return fail(signal.aborted ? "aborted" : "timeout");
        }
        if (pending.length > LIVE_AGENT_MAX_STREAM_LINE) return fail("too_large");
      }
      try {
        pending += decoder.decode();
      } catch {
        return failed("malformed");
      }
      // A last record without its newline still counts; a cut record fails to parse.
      if (pending.trim()) {
        const problem = take(pending);
        if (problem) return failed(problem);
      }
      if (seen.end === null) return failed("no_end");
      return plan === null ? { ok: true, end: seen.end } : { ok: true, end: seen.end, plan };
    } catch {
      return fail(signal.aborted ? "aborted" : limit.signal.aborted ? "timeout" : "unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * The session grant, as the desktop holds it. `check` runs before every capture and every
 * effect, instant commands included, and every call asks this Mac's Persi service: there is no
 * cached confirmation (round 3 review, H5), so a hold or revoke stops the next capture, not one
 * up to seconds later. A settings save drops any answer already on its way. Any doubt (no answer,
 * another session, not ready, expired, a newer grant that was not itself confirmed) loses the
 * grant or answers false; nothing is assumed fine.
 */
export class GrantKeeper {
  #grant: LiveAgentGrant | null = null;
  /** The server's idle expiry slides with use, so each confirmation moves the local one too. */
  #expiresAtMs = 0;
  #lifetimeMs = 0;
  #lost = false;
  /**
   * Moves on every set, revoke and settings save: a status answer asked for before the move says
   * nothing about the grant after it (H5), so it is never taken as a confirmation.
   */
  #epoch = 0;
  /** A new grant on its way: checks wait for it instead of judging the one it replaces. */
  #pending: Promise<unknown> | null = null;
  readonly #server: Pick<LiveAgentServer, "status">;
  readonly #wallNow: () => number;

  constructor(
    server: Pick<LiveAgentServer, "status">,
    _now: () => number,
    wallNow: () => number = () => Date.now(),
  ) {
    this.#server = server;
    this.#wallNow = wallNow;
  }

  get grant(): LiveAgentGrant | null {
    return this.#lost ? null : this.#grant;
  }

  set(grant: LiveAgentGrant): void {
    this.#epoch++;
    this.#grant = grant;
    this.#lost = false;
    this.#expiresAtMs = grant.expiresAtMs;
    this.#lifetimeMs = Math.max(0, grant.expiresAtMs - this.#wallNow());
  }

  /** A stop: nothing more runs on this grant. */
  revoke(): void {
    this.#epoch++;
    this.#lost = true;
  }

  /** The settings changed: an answer already on its way is asked again. */
  recheckSoon(): void {
    this.#epoch++;
  }

  /**
   * Runs `work` (the request for the next grant) while every check waits for it. The server ends
   * the old grant when it issues the new one, so judging the old one meanwhile would lose both.
   */
  async during<T>(work: Promise<T>): Promise<T> {
    const pending = work.finally(() => {
      if (this.#pending === pending) this.#pending = null;
    });
    this.#pending = pending;
    return pending;
  }

  /** Asks the server about the grant now. True only for a confirmed, unexpired current grant. */
  async check(signal?: AbortSignal): Promise<boolean> {
    for (;;) {
      while (this.#pending !== null) await this.#pending.catch(() => undefined);
      const grant = this.grant;
      if (grant === null) return false;
      if (this.#wallNow() >= this.#expiresAtMs) {
        this.#lost = true;
        return false;
      }
      const epoch = this.#epoch;
      // The session-scoped read runs the service's full check, mode included, with nothing cached.
      const status = await this.#server
        .status(signal, { session: grant.session, mode: grant.mode })
        .catch(() => null);
      if (signal?.aborted) return false;
      // The grant, a settings save or a new grant request moved while the answer was on its way:
      // the answer says nothing about what holds now, so the grant that holds is asked about.
      if (this.#pending !== null || this.#epoch !== epoch || this.#grant !== grant) {
        if (this.#lost) return false;
        continue;
      }
      if (this.#lost) return false;
      if (!status?.ok || !status.value.ready || status.value.session !== grant.session) {
        this.#lost = true;
        return false;
      }
      this.#expiresAtMs = Math.max(this.#expiresAtMs, this.#wallNow() + this.#lifetimeMs);
      return true;
    }
  }
}
