// @effect-diagnostics globalFetch:off -- Authenticated requests to the desktop's own service only.
// @effect-diagnostics globalTimers:off -- Request and stream bounds run outside any Effect fiber.
// @effect-diagnostics globalDate:off -- The grant's expiry is on the server's wall clock.
/**
 * Persi Hands talks to this machine's own server only, through the desktop-only routes:
 * bearer token plus the desktop owner proof, no cookies, no redirects, a URL on this machine.
 * Every body is bounded and checked with the shared contract before anything uses it.
 */
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import {
  LIVE_AGENT_DECIDE_TIMEOUT_MS,
  LIVE_AGENT_MAX_STREAM_LINE,
  LIVE_AGENT_ROUTES,
  parseConfig,
  parseConfigPatch,
  parseGrant,
  parseHandoffStatus,
  parseRouteError,
  parseSessionEnded,
  parseStatusResponse,
  parseStreamChunk,
  type LiveAgentBridgeError,
  type LiveAgentBridgeResult,
  type LiveAgentConfig,
  type LiveAgentDecideRequest,
  type LiveAgentGrant,
  type LiveAgentHandoffQuery,
  type LiveAgentHandoffRequest,
  type LiveAgentHandoffStatus,
  type LiveAgentMode,
  type LiveAgentStatus,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type StreamEndReason,
  type LiveAgentTurnError,
} from "@specweave-studio/shared/liveAgent/protocol";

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
const JSON_TIMEOUT_MS = 10_000;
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
  | { readonly ok: true; readonly end: TurnEnd }
  | { readonly ok: false; readonly error: TurnFailure };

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
      const body = await readBounded(response, MAX_JSON_BYTES, signal);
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

  getConfig(signal?: AbortSignal): Promise<Result<LiveAgentConfig>> {
    return this.#json(LIVE_AGENT_ROUTES.config, { method: "GET" }, parseConfig, signal);
  }

  saveConfig(patch: unknown, signal?: AbortSignal): Promise<Result<LiveAgentConfig>> {
    const checked = parseConfigPatch(patch);
    if (checked === null) return Promise.resolve({ ok: false, error: "bad_request" });
    return this.#json(
      LIVE_AGENT_ROUTES.config,
      { method: "PUT", body: checked },
      parseConfig,
      signal,
    );
  }

  status(signal?: AbortSignal): Promise<Result<LiveAgentStatus>> {
    return this.#json(LIVE_AGENT_ROUTES.status, { method: "GET" }, parseStatusResponse, signal);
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
    const fail = async (error: TurnFailure): Promise<TurnResult> => {
      await reader?.cancel().catch(() => undefined);
      return { ok: false, error };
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
        return { ok: false, error: "malformed" };
      }
      // A last record without its newline still counts; a cut record fails to parse.
      if (pending.trim()) {
        const problem = take(pending);
        if (problem) return { ok: false, error: problem };
      }
      return seen.end === null ? { ok: false, error: "no_end" } : { ok: true, end: seen.end };
    } catch {
      return fail(signal.aborted ? "aborted" : limit.signal.aborted ? "timeout" : "unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
}

/** A grant is checked again with the server when it was last confirmed this long ago. */
export const GRANT_RECHECK_MS = 5_000;

/**
 * The session grant, as the desktop holds it. `check` runs before every capture and every
 * effect, instant commands included: it answers from the last confirmation for 5 s, then asks
 * the server again. Every real act asks fresh, and a settings save drops the cache and any answer
 * already on its way. Any doubt (no answer, another session, not ready, expired) loses the grant.
 */
export class GrantKeeper {
  #grant: LiveAgentGrant | null = null;
  #checkedAt = Number.NEGATIVE_INFINITY;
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
  readonly #now: () => number;
  readonly #wallNow: () => number;

  constructor(
    server: Pick<LiveAgentServer, "status">,
    now: () => number,
    wallNow: () => number = () => Date.now(),
  ) {
    this.#server = server;
    this.#now = now;
    this.#wallNow = wallNow;
  }

  get grant(): LiveAgentGrant | null {
    return this.#lost ? null : this.#grant;
  }

  set(grant: LiveAgentGrant): void {
    this.#epoch++;
    this.#grant = grant;
    this.#lost = false;
    this.#checkedAt = this.#now();
    this.#expiresAtMs = grant.expiresAtMs;
    this.#lifetimeMs = Math.max(0, grant.expiresAtMs - this.#wallNow());
  }

  /** A stop: nothing more runs on this grant. */
  revoke(): void {
    this.#epoch++;
    this.#lost = true;
  }

  /** The settings changed: the next check asks the server instead of the 5 s cache. */
  recheckSoon(): void {
    this.#epoch++;
    this.#checkedAt = Number.NEGATIVE_INFINITY;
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

  /** `fresh`: ask the server whatever the cache says (before a planned act). */
  async check(signal?: AbortSignal, fresh = false): Promise<boolean> {
    while (this.#pending !== null) await this.#pending.catch(() => undefined);
    const grant = this.grant;
    if (grant === null) return false;
    if (this.#wallNow() >= this.#expiresAtMs) {
      this.#lost = true;
      return false;
    }
    if (!fresh && this.#now() - this.#checkedAt < GRANT_RECHECK_MS) return true;
    const epoch = this.#epoch;
    const status = await this.#server.status(signal);
    // A new grant was asked for while the answer was on its way: judge whichever holds after it.
    if (this.#pending !== null) return this.check(signal, fresh);
    // A newer grant replaced this one while the answer was on its way: judge that one later.
    if (this.#grant !== grant || this.#lost) return this.grant !== null && this.grant !== grant;
    // A settings save landed meanwhile: this answer may predate it, so ask again.
    if (this.#epoch !== epoch) return this.check(signal, true);
    if (!status.ok || !status.value.ready || status.value.session !== grant.session) {
      this.#lost = true;
      return false;
    }
    this.#checkedAt = this.#now();
    this.#expiresAtMs = Math.max(this.#expiresAtMs, this.#wallNow() + this.#lifetimeMs);
    return true;
  }
}
