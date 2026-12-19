/**
 * Persi Jarvis voice routes (1953): the seam both voices implement, and the wire of route B,
 * ChatGPT voice, on the person's own signed-in Codex CLI.
 *
 * Route A (GPT-Live on an API key) keeps its own `voice` and `voiceSend` wire in `protocol.ts`.
 * Route B has a different shape: the hidden desktop voice window holds the WebRTC peer, the
 * server holds the Codex app-server that posts the offer with its own sign-in, and the
 * transcripts come from the app-server, not from the audio path.
 *
 *  voice window              desktop main                server                  codex app-server
 *  createOffer        ->     POST planVoice {sdp}  ->    thread/realtime/start ->
 *                     <-     chunk {t:"answer"}    <-    thread/realtime/sdp    <-
 *                            chunk {t:"transcript"} <-   transcript/delta|done (role user)
 *                            POST planVoiceSend utterance open/close (helper's own endpoint)
 *                            chunk {t:"transcript", final} <- the model's handoff request ends the turn
 *
 * ChatGPT voice only listens: this Mac speaks every released line. The live check on Codex 0.177.3
 * (December 18, 2026) gave `thread/realtime/appendSpeech` a fixed line twice, and both times the
 * model said words of its own, claiming actions Persi never took. So the server refuses `say`, and
 * no `line` span ever opens; both stay on the wire only so an older desktop is refused plainly.
 *
 * Nothing on this wire starts or approves an action. A turn starts only from an utterance the
 * helper opened (the talk shortcut or its own endpoint). A handoff, a Codex turn or an assistant
 * transcript starts nothing; the server interrupts any Codex turn at once. No SDP, session id, key
 * or token is ever logged; the SDPs live only for one call.
 */
import { LIVE_AGENT_MAX_SAY_TEXT, LIVE_AGENT_MAX_TEXT } from "./limits.ts";
import { LIVE_AGENT_ROUTE_PREFIX } from "./protocol.ts";

// The seam both routes implement ----------------------------------------------------------------

/** Why a voice route closed. */
export type VoiceRouteClosedReason = "requested" | "idle" | "limit" | "refused" | "error";

/**
 * What a voice route reports to the Jarvis loop, whichever route it is. `utterance` is the
 * helper's utterance the words belong to; `revision` counts updates of that utterance. Exactly one
 * `userFinal` per utterance may reach the turn entry.
 */
export type VoiceRouteEvent<Reason extends string = string> =
  | {
      readonly kind: "userPartial";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
    }
  | {
      readonly kind: "userFinal";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
    }
  | { readonly kind: "speaking"; readonly on: boolean }
  | { readonly kind: "fallback"; readonly reason: Reason }
  | { readonly kind: "closed"; readonly reason: VoiceRouteClosedReason };

/**
 * One voice route for one Jarvis grant. `speak` takes only lines the planner released after the
 * turn's effects are known; `interrupt` is the talk shortcut or Stop while it speaks.
 */
export interface VoiceRoute<Grant = string, Refusal extends string = string> {
  start(grant: Grant): Promise<"ready" | Refusal>;
  speak(text: string): Promise<void>;
  interrupt(): void;
  close(reason: VoiceRouteClosedReason): Promise<void>;
}

// Route B: ChatGPT voice through Codex ----------------------------------------------------------

/**
 * POST a `LiveAgentPlanVoiceOpen` on a live grant, only while ChatGPT voice is chosen and on:
 * starts one Codex voice session and answers NDJSON `LiveAgentPlanVoiceChunk` lines until it
 * ends. A refusal past the grant check streams `fallback` then `end`; the turn uses Apple.
 */
export const LIVE_AGENT_PLAN_VOICE_ROUTE = `${LIVE_AGENT_ROUTE_PREFIX}/voice-plan`;
/** POST a `LiveAgentPlanVoiceSend` into an open ChatGPT voice session; answers `{ok: true}`. */
export const LIVE_AGENT_PLAN_VOICE_SEND_ROUTE = `${LIVE_AGENT_ROUTE_PREFIX}/voice-plan-send`;

/** The app-server must answer the offer within this long. */
export const LIVE_AGENT_PLAN_VOICE_SDP_MS = 15_000;
/**
 * After the helper closes utterance U, its user transcript still binds to U this long: the final
 * came 1.7 to 2.2 s after the audio ended in the proven runs. After that the Apple final wins.
 */
export const LIVE_AGENT_PLAN_VOICE_AWAIT_MS = 3_000;
/** The session closes after this long with no utterance, line or transcript. */
export const LIVE_AGENT_PLAN_VOICE_IDLE_MS = 60_000;
/** One session is at most this long; the next press opens a new one. */
export const LIVE_AGENT_PLAN_VOICE_LIMIT_MS = 20 * 60_000;
/** A Chromium offer with one audio transceiver and one data channel is about 4 KB. */
export const LIVE_AGENT_PLAN_VOICE_MAX_SDP = 24 * 1024;
/** One NDJSON line or send body, with room for the largest SDP. */
export const LIVE_AGENT_PLAN_VOICE_MAX_LINE = 32 * 1024;

/** Why ChatGPT voice cannot serve this turn. Each one sends the turn to Apple, with a note. */
export const LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS = [
  /** `LIVE_AGENT_PLAN_VOICE` is off. */
  "not_built",
  /** The team rule `openaiLive` (GPT-Live family) refuses it. */
  "team_rules",
  /** The consent on file does not name "OpenAI ChatGPT voice", or Codex home moved since. */
  "consent_required",
  /** Another voice session is open for this grant. */
  "busy",
  /** No Codex CLI is installed, or Codex is off in Settings. */
  "codex_missing",
  /** The Codex release is not in `LIVE_AGENT_VOICE_TESTED_CODEX`. */
  "untested_version",
  /**
   * Codex would not run isolated: a `.env` file in its home, an MCP server it lists or starts, a
   * realtime setting a config.toml set, or a guarded feature or strict setting that did not read
   * back as set.
   */
  "not_isolated",
  /** No kept pass of the voice check covers this Codex release, binary and home. */
  "check_needed",
  /** Codex is signed out. */
  "signed_out",
  /** Codex is signed in with an API key or another account type, not a ChatGPT sign-in. */
  "not_chatgpt",
  /** The plan reports a credits balance, so voice could be paid use, or its limits are unknown. */
  "credits",
  /** The plan's limit is reached. */
  "limit_reached",
  /** Codex refused the realtime start, or reported a realtime error. */
  "refused",
  /** Codex stopped, or did not answer in time. */
  "unreachable",
  /** Codex answered something this server does not accept. */
  "invalid_response",
] as const;
export type LiveAgentPlanVoiceFallbackReason =
  (typeof LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS)[number];

/** Why a ChatGPT voice stream ended. `fallback` follows a `fallback` chunk. */
export const LIVE_AGENT_PLAN_VOICE_END_REASONS = [
  /** The desktop sent `close` (Stop, the session ending). */
  "closed",
  /** `LIVE_AGENT_PLAN_VOICE_IDLE_MS` with nothing heard or said. */
  "idle",
  /** `LIVE_AGENT_PLAN_VOICE_LIMIT_MS` passed. */
  "limit",
  "fallback",
  /** The grant ended or was revoked. */
  "revoked",
] as const;
export type LiveAgentPlanVoiceEndReason = (typeof LIVE_AGENT_PLAN_VOICE_END_REASONS)[number];

/** The `planVoice` body: the live grant and the voice window's SDP offer. */
export interface LiveAgentPlanVoiceOpen {
  readonly session: string;
  readonly sdp: string;
}

/** One NDJSON line of the `planVoice` stream, server to desktop. */
export type LiveAgentPlanVoiceChunk =
  /** First line of a served session: its id for `planVoiceSend`, and the SDP answer. */
  | { readonly t: "answer"; readonly voice: string; readonly sdp: string }
  /**
   * What the person said in the helper's utterance `utterance`, the whole text so far. `final`
   * is the app-server's own user `transcript/done`. Only a final enters the turn entry.
   */
  | {
      readonly t: "transcript";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
      readonly final: boolean;
    }
  /**
   * The playback gate. `on: true` just before Persi's released line `line` is sent to be spoken:
   * the window unmutes. `on: false` once the assistant transcript of every line sent in the span
   * is done, at the span's time cap, on an interrupt or when a new utterance opens: the window
   * mutes. Audio outside a span plays to nobody.
   */
  | { readonly t: "line"; readonly line: number; readonly on: boolean }
  /** ChatGPT voice cannot serve this turn: the turn uses Apple, and the note shows. */
  | { readonly t: "fallback"; readonly reason: LiveAgentPlanVoiceFallbackReason }
  /** Last line. The Codex process is gone. */
  | { readonly t: "end"; readonly reason: LiveAgentPlanVoiceEndReason };

/** The `planVoiceSend` body, desktop to server, into the open session `voice`. */
export type LiveAgentPlanVoiceSend = {
  readonly session: string;
  readonly voice: string;
} &
  /**
   * The helper opened (`open: true`) or closed utterance `utterance` (1, 2, ... per session). User
   * transcripts bind to the open one, and to a closed one for `LIVE_AGENT_PLAN_VOICE_AWAIT_MS`.
   */
  (
    | { readonly m: "utterance"; readonly utterance: number; readonly open: boolean }
    /** A line the planner released for `utterance`; dropped when a later utterance opened. */
    | { readonly m: "say"; readonly utterance: number; readonly text: string }
    /** The talk shortcut or Stop while Persi speaks: the gate closes at once. */
    | { readonly m: "interrupt" }
    /** Stop: `thread/realtime/stop`, and the Codex process ends. */
    | { readonly m: "close" }
  );

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactly = (value: Rec, names: readonly string[]) =>
  Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2 ** 31 - 1;
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;
const VOICE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LINE_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const line = (value: unknown, max: number, allowEmpty: boolean): value is string =>
  typeof value === "string" &&
  value.length <= max &&
  (allowEmpty || value.trim() !== "") &&
  !LINE_CONTROL.test(value);

/**
 * An SDP as WebRTC writes it: starts with `v=0`, CRLF or LF lines of printable ASCII, within the
 * cap. Anything else is refused unread.
 */
export function isPlanVoiceSdp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= LIVE_AGENT_PLAN_VOICE_MAX_SDP &&
    value.startsWith("v=0") &&
    /^[\x20-\x7e\r\n]+$/.test(value)
  );
}

export function parsePlanVoiceOpen(value: unknown): LiveAgentPlanVoiceOpen | null {
  return isRecord(value) &&
    exactly(value, ["session", "sdp"]) &&
    typeof value.session === "string" &&
    SESSION.test(value.session) &&
    isPlanVoiceSdp(value.sdp)
    ? (value as unknown as LiveAgentPlanVoiceOpen)
    : null;
}

function readPlanVoiceChunk(v: unknown): LiveAgentPlanVoiceChunk | null {
  if (!isRecord(v)) return null;
  const ok = (() => {
    switch (v.t) {
      case "answer":
        return (
          exactly(v, ["t", "voice", "sdp"]) &&
          typeof v.voice === "string" &&
          VOICE_ID.test(v.voice) &&
          isPlanVoiceSdp(v.sdp)
        );
      case "transcript":
        return (
          exactly(v, ["t", "utterance", "revision", "text", "final"]) &&
          count(v.utterance) &&
          count(v.revision) &&
          line(v.text, LIVE_AGENT_MAX_TEXT, true) &&
          typeof v.final === "boolean"
        );
      case "line":
        return exactly(v, ["t", "line", "on"]) && count(v.line) && typeof v.on === "boolean";
      case "fallback":
        return (
          exactly(v, ["t", "reason"]) && oneOf(LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS, v.reason)
        );
      case "end":
        return exactly(v, ["t", "reason"]) && oneOf(LIVE_AGENT_PLAN_VOICE_END_REASONS, v.reason);
      default:
        return false;
    }
  })();
  return ok ? (v as LiveAgentPlanVoiceChunk) : null;
}

/** One NDJSON line of the ChatGPT voice stream, without its newline. */
export function parsePlanVoiceChunk(text: string): LiveAgentPlanVoiceChunk | null {
  if (typeof text !== "string" || text.length > LIVE_AGENT_PLAN_VOICE_MAX_LINE) return null;
  try {
    return readPlanVoiceChunk(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The newline-terminated line, or null when the chunk is invalid or would not fit the parser. */
export function encodePlanVoiceChunk(chunk: LiveAgentPlanVoiceChunk): string | null {
  if (!readPlanVoiceChunk(chunk)) return null;
  const text = JSON.stringify(chunk);
  return text.length > LIVE_AGENT_PLAN_VOICE_MAX_LINE ? null : `${text}\n`;
}

export function parsePlanVoiceSend(value: unknown): LiveAgentPlanVoiceSend | null {
  if (
    !isRecord(value) ||
    typeof value.session !== "string" ||
    !SESSION.test(value.session) ||
    typeof value.voice !== "string" ||
    !VOICE_ID.test(value.voice)
  )
    return null;
  const base = ["session", "voice", "m"];
  const ok = (() => {
    switch (value.m) {
      case "utterance":
        return (
          exactly(value, [...base, "utterance", "open"]) &&
          count(value.utterance) &&
          typeof value.open === "boolean"
        );
      case "say":
        return (
          exactly(value, [...base, "utterance", "text"]) &&
          count(value.utterance) &&
          line(value.text, LIVE_AGENT_MAX_SAY_TEXT, false)
        );
      case "interrupt":
      case "close":
        return exactly(value, base);
      default:
        return false;
    }
  })();
  return ok ? (value as unknown as LiveAgentPlanVoiceSend) : null;
}

/**
 * A model id the session itself reported, as the voice window found it on `session.started` or
 * `session.updated`. Only a `gpt-live` id of at most 40 characters passes; null shows no version.
 * Never what Persi sent or the client's default.
 */
export function reportedVoiceModel(value: unknown): string | null {
  return typeof value === "string" &&
    value.length <= 40 &&
    /^gpt-live-[0-9]+(\.[0-9]+)*(-[a-z]+)?$/.test(value)
    ? value
    : null;
}

// Route B: the voice check -------------------------------------------------------------------

/**
 * What the ChatGPT voice check says for this Mac now. Only `passed` makes the choice selectable:
 * the last check passed for the same Codex version, binary, Codex home and account type, on this
 * revision of the check. `needed` means no check ran for that key; `failed` means the last one for
 * it did not pass. The other states name what stops a check before it can run.
 */
export const LIVE_AGENT_PLAN_VOICE_CHECK_STATES = [
  "passed",
  "needed",
  "failed",
  "codex_missing",
  "signed_out",
  "not_chatgpt",
  "untested_version",
  "not_isolated",
] as const;
export type LiveAgentPlanVoiceCheckState = (typeof LIVE_AGENT_PLAN_VOICE_CHECK_STATES)[number];

/**
 * The step a check that ran did not pass, so Settings can say what to do. Never Codex's own text.
 * `start`: Codex did not start voice. `credits`: the plan could charge credits for voice.
 * `limit_reached`: the plan's limit is reached. `connect`: the hidden voice window did not
 * connect. `not_heard`: the test sentence was not heard as said. `handoff`: Codex took the test
 * sentence as work and did not stop it at once. `stop`: voice or Codex did not stop cleanly.
 */
export const LIVE_AGENT_PLAN_VOICE_CHECK_FAILURES = [
  "start",
  "credits",
  "limit_reached",
  "connect",
  "not_heard",
  "handoff",
  "stop",
] as const;
export type LiveAgentPlanVoiceCheckFailure = (typeof LIVE_AGENT_PLAN_VOICE_CHECK_FAILURES)[number];

export interface LiveAgentPlanVoiceCheck {
  readonly state: LiveAgentPlanVoiceCheckState;
  /** The Codex release seen, for example `0.177.3`. Null when Codex was not reached. */
  readonly version: string | null;
  /** When the check of this key last ran, in epoch milliseconds. Null when it never ran. */
  readonly checkedAtMs: number | null;
  /** Only on `failed`: the step that did not pass, when it is known. */
  readonly failure?: LiveAgentPlanVoiceCheckFailure;
}

/** A plain Codex release with an optional pre-release, short enough to show. */
const CHECK_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z.-]{1,20})?$/;

/** The check status, or null when any field is missing, extra or malformed. */
export function parsePlanVoiceCheck(value: unknown): LiveAgentPlanVoiceCheck | null {
  if (!isRecord(value)) return null;
  const failed = Object.hasOwn(value, "failure");
  const names = ["state", "version", "checkedAtMs", ...(failed ? ["failure"] : [])];
  if (!exactly(value, names)) return null;
  const { version, checkedAtMs } = value;
  const ok =
    oneOf(LIVE_AGENT_PLAN_VOICE_CHECK_STATES, value.state) &&
    (!failed ||
      (value.state === "failed" && oneOf(LIVE_AGENT_PLAN_VOICE_CHECK_FAILURES, value.failure))) &&
    (version === null || (typeof version === "string" && CHECK_VERSION.test(version))) &&
    (checkedAtMs === null ||
      (typeof checkedAtMs === "number" && Number.isSafeInteger(checkedAtMs) && checkedAtMs >= 0));
  return ok ? (value as unknown as LiveAgentPlanVoiceCheck) : null;
}

// Route B: the self check ("Check ChatGPT voice") ---------------------------------------------

/**
 * GET: the last check for this Mac as it is now, a `LiveAgentPlanVoiceCheck`; nothing starts.
 * POST a `LiveAgentPlanVoiceCheckOpen`: runs one check and answers NDJSON
 * `LiveAgentPlanVoiceCheckChunk` lines, the last a `result`. Only the desktop main process of
 * this Mac may call it, only on a click in Settings: the check uses a little of the plan's voice
 * allowance. No grant: it hears a generated sentence, never the microphone.
 */
export const LIVE_AGENT_PLAN_VOICE_CHECK_ROUTE = `${LIVE_AGENT_ROUTE_PREFIX}/voice-plan-check`;

/** The sentence the check plays and must hear. A command, because those are what Codex takes. */
export const LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE = "Open main dot py in VS Code.";

/** After the answer, the sentence must be heard within this long: connect, play and transcribe. */
export const LIVE_AGENT_PLAN_VOICE_CHECK_HEAR_MS = 15_000;
/**
 * The desktop waits this long for the check's result. Each server step has its own bound (the
 * handshake, the answer, hearing, the turns, the stop), and together they stay under it.
 */
export const LIVE_AGENT_PLAN_VOICE_CHECK_MS = 60_000;

/** Whether the words the check heard are its sentence: "open", then "main dot py" or "main.py". */
export function planVoiceCheckHeard(words: string): boolean {
  const plain = ` ${words
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
  return plain.includes(" open ") && /\smain (dot )?py\s/.test(plain);
}

/** The check's body: the hidden voice window's SDP offer. */
export interface LiveAgentPlanVoiceCheckOpen {
  readonly sdp: string;
}

export function parsePlanVoiceCheckOpen(value: unknown): LiveAgentPlanVoiceCheckOpen | null {
  return isRecord(value) && exactly(value, ["sdp"]) && isPlanVoiceSdp(value.sdp)
    ? (value as unknown as LiveAgentPlanVoiceCheckOpen)
    : null;
}

/** What the check is doing, for the progress line in Settings. */
export const LIVE_AGENT_PLAN_VOICE_CHECK_STEPS = [
  /** Codex is starting and reading its settings and sign-in. */
  "starting",
  /** The hidden voice window is connecting to ChatGPT voice. */
  "connecting",
  /** The test sentence is playing, and ChatGPT voice is listening. */
  "listening",
  /** Voice and Codex are stopping. */
  "stopping",
] as const;
export type LiveAgentPlanVoiceCheckStep = (typeof LIVE_AGENT_PLAN_VOICE_CHECK_STEPS)[number];

/** One NDJSON line of the check, server to desktop. */
export type LiveAgentPlanVoiceCheckChunk =
  | { readonly t: "step"; readonly step: LiveAgentPlanVoiceCheckStep }
  /** The SDP answer: the window connects, then plays the sentence. */
  | { readonly t: "answer"; readonly sdp: string }
  /** Last line: the check as Settings shows it now. Codex is gone. */
  | { readonly t: "result"; readonly check: LiveAgentPlanVoiceCheck };

function readPlanVoiceCheckChunk(v: unknown): LiveAgentPlanVoiceCheckChunk | null {
  if (!isRecord(v)) return null;
  switch (v.t) {
    case "step":
      return exactly(v, ["t", "step"]) && oneOf(LIVE_AGENT_PLAN_VOICE_CHECK_STEPS, v.step)
        ? (v as LiveAgentPlanVoiceCheckChunk)
        : null;
    case "answer":
      return exactly(v, ["t", "sdp"]) && isPlanVoiceSdp(v.sdp)
        ? (v as LiveAgentPlanVoiceCheckChunk)
        : null;
    case "result":
      return exactly(v, ["t", "check"]) && parsePlanVoiceCheck(v.check) !== null
        ? (v as LiveAgentPlanVoiceCheckChunk)
        : null;
    default:
      return null;
  }
}

/** One NDJSON line of the check stream, without its newline. */
export function parsePlanVoiceCheckChunk(text: string): LiveAgentPlanVoiceCheckChunk | null {
  if (typeof text !== "string" || text.length > LIVE_AGENT_PLAN_VOICE_MAX_LINE) return null;
  try {
    return readPlanVoiceCheckChunk(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The newline-terminated line, or null when the chunk is invalid or would not fit. */
export function encodePlanVoiceCheckChunk(chunk: LiveAgentPlanVoiceCheckChunk): string | null {
  if (!readPlanVoiceCheckChunk(chunk)) return null;
  const text = JSON.stringify(chunk);
  return text.length > LIVE_AGENT_PLAN_VOICE_MAX_LINE ? null : `${text}\n`;
}
