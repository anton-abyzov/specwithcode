/**
 * GPT-Live voice for Persi Jarvis, route A (1953): one GPT-Live session per Jarvis grant, opened
 * by this server on the person's own OpenAI API key (the Jarvis speech key slot, never the phone's
 * `VoiceKeyStore`), through the phone's port (`voice/live/gptLivePort.ts`).
 *
 * GPT-Live only hears and talks. What it heard goes to the desktop as `transcript` lines; only a
 * `final` one may enter the existing Jarvis turn entry, and only on a turn the talk shortcut or the
 * helper's own endpoint started. `session.delegation.created` starts nothing here: it is recorded
 * and nothing else. GPT-Live speaks only what the planner released (`say`, sent as
 * `session.commentary.append`): both models answered by themselves in the paid measurement, so
 * reply audio is forwarded only inside the window a released line opened, and only from a burst
 * that began after it (an answer of its own still running when the line arrives stays dropped).
 * The window is also capped at about the time the line takes to say (`sayBudgetMs`), so the model
 * cannot talk on past it as Persi's voice. Every other piece of the model's audio is dropped. What
 * the model says inside the window is its paraphrase of the line: this server bounds its length
 * but does not check its words, so the instructions keep it faithful.
 *
 * Before any socket opens: the build switch and the team rule `openaiLive` (`liveVoiceChoice`),
 * the rules and consent that name "OpenAI GPT-Live" for both the replies and the audio, a key,
 * one session per grant, and a reservation in the Jarvis session cap. Time is reserved ahead in
 * one-minute slices at the published price, with OpenAI's 15 s start charge as the floor, and
 * charged per second at the end (the reported seconds or the wall clock, whichever is more). A
 * slice that does not fit ends the session at once, so nothing bills after the limit.
 *
 * Every refusal or failure after the grant check is streamed as `fallback` then `end`: the desktop
 * serves that turn with the recognizer on this Mac and the system voice and shows the note. Input
 * is muted while reply audio plays (half duplex). The session closes after
 * `LIVE_AGENT_VOICE_IDLE_SECONDS` with no voiced frame, released line or reply audio. No key,
 * audio or transcript text is logged.
 */
import {
  consentCovers,
  encodeVoiceChunk,
  LIVE_AGENT_LIVE_AUDIO_RECIPIENT,
  LIVE_AGENT_LIVE_MIN_SECONDS,
  LIVE_AGENT_LIVE_USD_PER_MINUTE,
  LIVE_AGENT_VOICE_IDLE_SECONDS,
  type LiveAgentConfig,
  type LiveAgentLiveModel,
  type LiveAgentVoiceChunk,
  type LiveAgentVoiceEndReason,
  type LiveAgentVoiceFallbackReason,
  type LiveAgentVoiceSend,
} from "@specweave-studio/shared/liveAgent/protocol";
import { LIVE_AGENT_MAX_TEXT } from "@specweave-studio/shared/liveAgent/limits";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { TeamRules } from "../teamRules/TeamRules.ts";
import {
  GptLive,
  type GptLiveClientEvent,
  type GptLiveConnection,
  type GptLiveError,
  type GptLiveServerEvent,
} from "../voice/live/gptLivePort.ts";
import {
  downlinkPieces,
  fromBase64,
  initialUplink,
  levelDbfs,
  pcmMillis,
  SQUELCH_QUIET_MS,
  stepUplinkAudio,
  toBase64,
  type UplinkState,
} from "../voice/live/liveRelay.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import { LiveAgentLiveVoice } from "./LiveAgentLiveVoice.ts";
import * as LiveAgentModelsLayer from "./LiveAgentModels.ts";
import * as LiveAgentSpend from "./LiveAgentSpend.ts";

/**
 * No new words for this long: the utterance settled and its transcript is final. The Live socket
 * has no event that ends an input transcript. On the real-model proof of December 18, 2026
 * (gpt-live-1.2, "Open main dot py in VS Code."), 549 ms passed between " VS" and " Code", so
 * 500 ms cut the sentence in two. The last input words came 1.3 s after the end of speech at the
 * median and 1.6 s at worst (`reports/measurement.md`), so 900 ms still settles inside the
 * desktop's 2.5 s wait.
 */
export const VOICE_SETTLE_MS = 900;
/**
 * GPT-Live's last input words came up to 1.6 s after the end of speech (`reports/measurement.md`):
 * an utterance does not settle sooner than this after the person's last voiced frame, so a slow
 * word at the end of the sentence still joins it before the turn takes its words.
 */
export const VOICE_TAIL_MS = 1_600;
/** How often an open session re-checks its grant, the rules, idle time and its reservation. */
const VOICE_TICK_MS = 1_000;
/** Time reserved in the session cap at a time. */
const VOICE_SLICE_SECONDS = 60;
/** The next slice is reserved once the billed time comes this close to the reserved time. */
const VOICE_MARGIN_SECONDS = 15;
/** A released line opens the reply window: its audio must start within this long. */
const VOICE_SAY_START_MS = 8_000;
/** The reply window closes after this long with no reply audio. */
const VOICE_SAY_GAP_MS = 1_500;
/**
 * The reply window's share of model audio for one released line: a fixed margin plus an
 * estimated slow speaking rate (80 ms a character, about 12 characters a second). The rate was
 * not measured on GPT-Live: a line full of digits or paths ("main.py") may be read slower and cut
 * short. Past it the model is no longer saying the line, so the rest is dropped.
 */
const VOICE_SAY_BASE_MS = 1_000;
const VOICE_SAY_MS_PER_CHAR = 80;
export const sayBudgetMs = (text: string) =>
  VOICE_SAY_BASE_MS + VOICE_SAY_MS_PER_CHAR * text.length;
const SEEN_LIMIT = 512;
/** A reply chunk at or above this level is speech; GPT-Live's silence chunks sit far below. */
const VOICE_REPLY_DBFS = -50;

const USD_PER_SECOND = LIVE_AGENT_LIVE_USD_PER_MINUTE / 60;
/** USD for this many billed seconds of GPT-Live. */
export const voiceUsd = (seconds: number) => seconds * USD_PER_SECOND;

/**
 * What a session is charged once its socket was created: OpenAI's reported seconds or the wall
 * clock from the socket, whichever is more, and never less than the 15 s start charge.
 */
const billedSeconds = (socketAt: number | null, reportedSeconds: number, at: number): number =>
  socketAt === null
    ? 0
    : Math.max(LIVE_AGENT_LIVE_MIN_SECONDS, reportedSeconds, Math.max(0, at - socketAt) / 1000);

/**
 * The voice model's instructions. It never answers, acts or approves: Persi's planner does the
 * work, and the person confirms on screen. It speaks only the commentary the server appends.
 */
const JARVIS_VOICE_INSTRUCTIONS = `You are the voice of Persi Jarvis on the person's Mac. Persi hears the person through you, does the work on screen, and gives you its results as commentary.
You have no tools. You never answer a request, do anything, or decide anything yourself.
Stay silent while the person speaks and after they finish. Do not greet, chat, guess or say that you will do something.
Speak only when you receive commentary. Then say that commentary briefly in plain words, in one or two short sentences, and add nothing to it.
Never say something was done, sent, opened or changed unless the commentary says so.
You cannot approve or confirm anything by voice. Confirmations are clicks on screen.`;

// What the person said ---------------------------------------------------------------------

/** The person's words in the open session, per utterance (`item` 1, 2, ...). */
export interface HeardState {
  /** The current utterance; 0 before any words. */
  readonly item: number;
  /** Its raw text: deltas joined as they came, so no word is glued to the next. */
  readonly text: string;
  readonly lastAt: number;
  /** It settled and its final transcript was sent: the next words start a new utterance. */
  readonly final: boolean;
  /** When it went final; 0 before. */
  readonly finalAt: number;
  readonly seen: ReadonlySet<string>;
}

export const initialHeard: HeardState = {
  item: 0,
  text: "",
  lastAt: 0,
  final: false,
  finalAt: 0,
  seen: new Set(),
};

const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** A delta with no letter or digit (closing punctuation, a space) never starts an utterance. */
const WORDLESS = /^[^\p{L}\p{N}]*$/u;

const clean = (text: string) =>
  text.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, LIVE_AGENT_MAX_TEXT);

type TranscriptChunk = Extract<LiveAgentVoiceChunk, { t: "transcript" }>;

/**
 * One `session.input_transcript.delta`. A replayed event id is ignored. After an utterance went
 * final, only words start the next one: the closing punctuation OpenAI often sends after the reply
 * began is dropped, so it never produces a second final. Words that come after the final while
 * the person was not heard since (`heardSince` false) are the late tail of that utterance: they
 * join it quietly, so a released line for it still counts, and they start no new turn.
 */
export function hearDelta(
  state: HeardState,
  delta: string,
  eventId: string | undefined,
  at: number,
  heardSince: boolean = true,
): { readonly state: HeardState; readonly chunk: TranscriptChunk | null } {
  if (eventId !== undefined) {
    if (state.seen.has(eventId)) return { state, chunk: null };
    const seen = new Set(state.seen);
    seen.add(eventId);
    if (seen.size > SEEN_LIMIT) {
      const oldest = seen.values().next();
      if (oldest.done !== true) seen.delete(oldest.value);
    }
    state = { ...state, seen };
  }
  if (delta === "") return { state, chunk: null };
  const fresh = state.item === 0 || state.final;
  if (fresh && WORDLESS.test(delta)) return { state, chunk: null };
  if (state.final && !heardSince) {
    const joined: HeardState = {
      ...state,
      text: `${state.text}${delta}`.slice(0, LIVE_AGENT_MAX_TEXT * 2),
      lastAt: at,
    };
    // The corrected final: a turn still waiting for this utterance takes the whole sentence.
    const text = clean(joined.text);
    return {
      state: joined,
      chunk:
        WORDLESS.test(delta) || text === ""
          ? null
          : { t: "transcript", item: joined.item, text, final: true },
    };
  }
  const next: HeardState = fresh
    ? { ...state, item: state.item + 1, text: delta, lastAt: at, final: false }
    : { ...state, text: `${state.text}${delta}`.slice(0, LIVE_AGENT_MAX_TEXT * 2), lastAt: at };
  const text = clean(next.text);
  return {
    state: next,
    chunk: text === "" ? null : { t: "transcript", item: next.item, text, final: false },
  };
}

/**
 * When the current utterance may settle: `VOICE_SETTLE_MS` after its last words, and not before
 * `VOICE_TAIL_MS` after the person's last voiced frame (`spokeAt`, null before any). The hold
 * never runs past `VOICE_TAIL_MS` after the last words, so steady room noise cannot keep an
 * utterance from settling.
 */
export const settleDueAt = (state: HeardState, spokeAt: number | null): number =>
  Math.max(
    state.lastAt + VOICE_SETTLE_MS,
    spokeAt === null ? 0 : Math.min(spokeAt, state.lastAt) + VOICE_TAIL_MS,
  );

/** The utterance settled when no new words came for a while: its one final transcript. */
export function settleHeard(
  state: HeardState,
  at: number,
  spokeAt: number | null = null,
): { readonly state: HeardState; readonly chunk: TranscriptChunk | null } {
  if (state.item === 0 || state.final || at < settleDueAt(state, spokeAt))
    return { state, chunk: null };
  const text = clean(state.text);
  return {
    state: { ...state, final: true, finalAt: at },
    chunk: text === "" ? null : { t: "transcript", item: state.item, text, final: true },
  };
}

// The service ------------------------------------------------------------------------------

interface Outcome {
  readonly end: LiveAgentVoiceEndReason;
  readonly fallback?: LiveAgentVoiceFallbackReason;
}

interface VoiceSession {
  readonly voice: string;
  readonly grant: string;
  readonly model: LiveAgentLiveModel;
  readonly cancel: AbortController;
  readonly emit: (chunk: LiveAgentVoiceChunk) => void;
  readonly scope: Scope.Scope;
  connection: GptLiveConnection | null;
  finished: boolean;
  closeSent: boolean;
  muted: boolean;
  uplink: UplinkState;
  lastVoicedAt: number;
  /** The person's last voiced frame; null before any. Only it holds an utterance from settling. */
  spokeAt: number | null;
  /** The last voiced frame, released line or forwarded reply audio: the idle close counts from it. */
  activeAt: number;
  heard: HeardState;
  /** The latest delegation GPT-Live created in the current utterance; it starts nothing. */
  delegation: string | null;
  audioSeq: number;
  /**
   * Open from a released line until its reply stops. Audio outside it is dropped. `lastAudioAt`
   * is the reply's last spoken chunk, null before it started.
   */
  speaking: {
    readonly since: number;
    lastAudioAt: number | null;
    /** Model audio this window may still forward, from the lines it opened for. */
    budgetMs: number;
  } | null;
  /** When the model last sent a spoken (not silent) chunk, played or dropped; null before any. */
  modelAudioAt: number | null;
  reportedSeconds: number;
  socketAt: number | null;
  reservation: LiveAgentSpend.Reservation | null;
  reservedSeconds: number;
  events: number;
}

const portFallback = (reason: GptLiveError["reason"]): LiveAgentVoiceFallbackReason =>
  reason === "invalid-response" ? "invalid_response" : reason;

const round = (value: number, digits: number) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

export class LiveAgentVoice extends Context.Service<
  LiveAgentVoice,
  {
    /**
     * The NDJSON lines of one voice session on grant `session`, whose config the route's grant
     * check returned. Nothing opens until the stream is read; a reader that goes away closes the
     * socket and charges the session.
     */
    readonly open: (session: string, config: LiveAgentConfig) => Stream.Stream<string>;
    /** Into the open session `voice` of grant `session`; `not_found` when there is none. */
    readonly send: (request: LiveAgentVoiceSend) => Effect.Effect<"ok" | "not_found">;
  }
>()("specweave-studio/liveAgent/LiveAgentVoice") {}

const make = Effect.gen(function* () {
  const models = yield* LiveAgentModelsLayer.LiveAgentModels;
  const store = yield* LiveAgentConfigLayer.LiveAgentConfigStore;
  const spend = yield* LiveAgentSpend.LiveAgentSpend;
  const gptLive = yield* GptLive;
  const crypto = yield* Crypto.Crypto;
  const liveVoice = yield* LiveAgentLiveVoice;
  const teamRules = yield* TeamRules;
  const sessions = new Map<string, VoiceSession>();

  const finish = (s: VoiceSession, outcome: Outcome) =>
    Effect.gen(function* () {
      if (s.finished) return;
      s.finished = true;
      const at = yield* Clock.currentTimeMillis;
      const connection = s.connection;
      if (connection !== null) {
        if (!s.closeSent) {
          s.closeSent = true;
          yield* connection
            .send({ type: "session.close", event_id: `close_${s.events + 1}` })
            .pipe(Effect.ignore);
        }
        yield* connection.close;
      }
      s.cancel.abort();
      sessions.delete(s.voice);
      const seconds = billedSeconds(s.socketAt, s.reportedSeconds, at);
      if (s.reservation !== null) yield* spend.commit(s.reservation, voiceUsd(seconds));
      if (s.socketAt !== null)
        s.emit({ t: "spend", seconds: round(seconds, 1), usd: round(voiceUsd(seconds), 6) });
      if (outcome.fallback !== undefined) s.emit({ t: "fallback", reason: outcome.fallback });
      s.emit({ t: "end", reason: outcome.end });
      yield* Effect.logInfo("live-agent voice ended").pipe(
        Effect.annotateLogs({
          stage: "voice",
          end: outcome.end,
          ...(outcome.fallback === undefined ? {} : { fallback: outcome.fallback }),
          seconds: round(seconds, 1),
        }),
      );
    }).pipe(Effect.uninterruptible);

  const fail = (s: VoiceSession, fallback: LiveAgentVoiceFallbackReason) =>
    finish(s, { end: "fallback", fallback });

  /** One client event on the socket; a socket that will not take it ends the session. */
  const push = (s: VoiceSession, event: GptLiveClientEvent) =>
    s.connection === null || s.finished
      ? Effect.void
      : s.connection.send(event).pipe(Effect.catch(() => fail(s, "unreachable")));

  const eventId = (s: VoiceSession, kind: string) => {
    s.events += 1;
    return `${kind}_${s.events}`;
  };

  /**
   * Reserves slices until the reservation is ahead of the billed time by the margin, so the charge
   * at the end never passes it (a charge above its reservation stops the planner's meter too).
   */
  const keepReserved = (s: VoiceSession, at: number) =>
    Effect.gen(function* () {
      let reservation = s.reservation;
      if (s.finished || reservation === null || s.socketAt === null) return;
      const billed = billedSeconds(s.socketAt, s.reportedSeconds, at);
      while (billed + VOICE_MARGIN_SECONDS > s.reservedSeconds) {
        const grown: LiveAgentSpend.Reservation | null = yield* spend.extend(
          reservation,
          voiceUsd(VOICE_SLICE_SECONDS),
        );
        if (grown === null) {
          // A mode change closes the old grant's meter before the tick ends its session: that is
          // the grant ending, not the spending limit.
          if (!(yield* models.check(s.grant)).ok) return yield* finish(s, { end: "revoked" });
          return yield* fail(s, "budget");
        }
        reservation = grown;
        s.reservation = grown;
        s.reservedSeconds += VOICE_SLICE_SECONDS;
      }
    });

  const settle = (s: VoiceSession): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (s.finished) return;
      const at = yield* Clock.currentTimeMillis;
      const step = settleHeard(s.heard, at, s.spokeAt);
      s.heard = step.state;
      if (step.chunk !== null) return s.emit(step.chunk);
      // The person spoke until recently: look again once the tail had time to come.
      if (s.heard.item !== 0 && !s.heard.final) {
        const due = settleDueAt(s.heard, s.spokeAt);
        if (due > at)
          yield* Effect.forkIn(
            Effect.sleep(due - at).pipe(Effect.andThen(Effect.suspend(() => settle(s)))),
            s.scope,
          );
      }
    });

  const onEvent = (s: VoiceSession, event: GptLiveServerEvent) =>
    Effect.gen(function* () {
      if (s.finished) return;
      const at = yield* Clock.currentTimeMillis;
      switch (event.type) {
        case "session.input_transcript.delta": {
          const before = s.heard.item;
          // A voiced frame since the last final means the person spoke again.
          const heardSince = s.lastVoicedAt > s.heard.finalAt;
          const step = hearDelta(s.heard, event.delta ?? "", event.event_id, at, heardSince);
          if (step.state === s.heard) return;
          s.heard = step.state;
          // A new utterance: an earlier released line no longer opens the reply window.
          if (s.heard.item !== before) {
            s.speaking = null;
            s.delegation = null;
          }
          if (step.chunk === null) return;
          s.emit(step.chunk);
          if (step.chunk.final) return;
          yield* Effect.forkIn(
            Effect.sleep(VOICE_SETTLE_MS).pipe(Effect.andThen(Effect.suspend(() => settle(s)))),
            s.scope,
          );
          return;
        }
        case "session.output_audio.delta": {
          if (typeof event.delta !== "string") return;
          // GPT-Live streams audio the whole session, silence included (the real-model proof of
          // December 18, 2026: one unbroken run of chunks from the start to the close). Only a
          // chunk with sound in it is speech, so quiet is measured by level, not by arrival.
          const voiced = levelDbfs(fromBase64(event.delta)) >= VOICE_REPLY_DBFS;
          const previous = s.modelAudioAt;
          if (voiced) s.modelAudioAt = at;
          const window = s.speaking;
          if (window === null) return;
          if (window.lastAudioAt === null) {
            // Audio no released line asked for (the model answering by itself) is never played.
            if (at - window.since > VOICE_SAY_START_MS) {
              s.speaking = null;
              return;
            }
            // The reply starts with speech after a quiet: speech that runs on from before the line
            // came is the model's own answer still playing out. Silence before it is not sent.
            if (!voiced || (previous !== null && at - previous < SQUELCH_QUIET_MS)) return;
          } else if (at - window.lastAudioAt > VOICE_SAY_GAP_MS) {
            s.speaking = null;
            return;
          } else if (!voiced && at - window.lastAudioAt > SQUELCH_QUIET_MS) {
            // The pause after the reply: the helper's queue drains and it unmutes.
            return;
          }
          // Longer than the line takes to say: what follows is the model talking on by itself.
          const ms = pcmMillis(fromBase64(event.delta).length);
          if (ms > window.budgetMs) {
            s.speaking = null;
            return;
          }
          window.budgetMs -= ms;
          if (voiced) window.lastAudioAt = at;
          s.activeAt = Math.max(s.activeAt, at);
          for (const piece of downlinkPieces(event.delta)) {
            s.audioSeq += 1;
            s.emit({ t: "audio", seq: s.audioSeq, pcm: toBase64(piece) });
          }
          return;
        }
        case "session.delegation.created": {
          // Recorded only: a turn starts from the shortcut or the helper's endpoint, never here.
          const id = event.delegation?.id;
          if (typeof id === "string" && id !== "" && id.length <= 200) s.delegation = id;
          return;
        }
        case "session.usage.updated": {
          const seconds = event.usage?.seconds;
          if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return;
          s.reportedSeconds = Math.max(s.reportedSeconds, seconds);
          const billed = billedSeconds(s.socketAt, s.reportedSeconds, at);
          s.emit({ t: "spend", seconds: round(billed, 1), usd: round(voiceUsd(billed), 6) });
          return yield* keepReserved(s, at);
        }
        case "session.closed": {
          const seconds = event.usage?.seconds;
          if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0)
            s.reportedSeconds = Math.max(s.reportedSeconds, seconds);
          return yield* finish(
            s,
            s.closeSent ? { end: "closed" } : { end: "fallback", fallback: "unreachable" },
          );
        }
        default:
          return;
      }
    });

  /** The grant, the settings, the rules, idle time and the reservation, once a tick. */
  const tick = (s: VoiceSession) =>
    Effect.gen(function* () {
      if (s.finished) return;
      const checked = yield* models.check(s.grant);
      if (!checked.ok) return yield* finish(s, { end: "revoked" });
      const choice = LiveAgentConfigLayer.liveVoiceChoice(
        checked.config,
        liveVoice,
        yield* teamRules.current,
      );
      if (choice === null) return yield* fail(s, "not_built");
      if ("fallback" in choice) return yield* fail(s, choice.fallback);
      if (choice.model !== s.model) return yield* finish(s, { end: "revoked" });
      const at = yield* Clock.currentTimeMillis;
      if (at - s.activeAt >= LIVE_AGENT_VOICE_IDLE_SECONDS * 1000)
        return yield* finish(s, { end: "idle" });
      yield* keepReserved(s, at);
    });

  const run = (queue: Queue.Queue<string, Cause.Done>, grant: string, config: LiveAgentConfig) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const emit = (chunk: LiveAgentVoiceChunk) => {
        const line = encodeVoiceChunk(chunk);
        if (line !== null) Queue.offerUnsafe(queue, line);
        if (chunk.t === "end") Queue.endUnsafe(queue);
      };
      const refuse = (reason: LiveAgentVoiceFallbackReason) =>
        Effect.sync(() => {
          emit({ t: "fallback", reason });
          emit({ t: "end", reason: "fallback" });
        }).pipe(
          Effect.andThen(
            Effect.logInfo("live-agent voice refused").pipe(
              Effect.annotateLogs({ stage: "voice", fallback: reason }),
            ),
          ),
        );

      // Everything that can refuse runs before a key is read or a socket exists.
      const choice = LiveAgentConfigLayer.liveVoiceChoice(
        config,
        liveVoice,
        yield* teamRules.current,
      );
      if (choice === null) return yield* refuse("not_built");
      if ("fallback" in choice) return yield* refuse(choice.fallback);
      const refused = yield* models.speechRefusal(config);
      if (refused !== null) return yield* refuse(refused === "rules_hold" ? "team_rules" : refused);
      // GPT-Live gets the audio and Persi's replies as text: consent names it for both.
      const live = [LIVE_AGENT_LIVE_AUDIO_RECIPIENT];
      if (!consentCovers(config, live, live)) return yield* refuse("consent_required");
      const key = yield* store.speechKey(config);
      if (key === null) return yield* refuse("no_key");
      // One Jarvis grant at a time: a session left on an older grant ends now.
      for (const other of [...sessions.values()])
        if (other.grant !== grant) yield* finish(other, { end: "revoked" });
      if ([...sessions.values()].some((other) => other.grant === grant))
        return yield* refuse("busy");
      const reservation = yield* spend.reserve(
        grant,
        voiceUsd(VOICE_SLICE_SECONDS),
        "voice",
        "reviewed",
      );
      if (reservation === null)
        return yield* refuse(
          [...sessions.values()].some((other) => other.grant === grant) ? "busy" : "budget",
        );
      const voice = `v${(yield* crypto.randomUUIDv4.pipe(Effect.orDie)).replaceAll("-", "")}`;
      const clock = yield* Clock.Clock;
      const openedAt = clock.currentTimeMillisUnsafe();
      const s: VoiceSession = {
        voice,
        grant,
        model: choice.model,
        cancel: new AbortController(),
        emit,
        scope,
        connection: null,
        finished: false,
        closeSent: false,
        muted: false,
        uplink: initialUplink,
        lastVoicedAt: openedAt,
        spokeAt: null,
        activeAt: openedAt,
        heard: initialHeard,
        delegation: null,
        audioSeq: 0,
        speaking: null,
        modelAudioAt: null,
        reportedSeconds: 0,
        socketAt: null,
        reservation,
        reservedSeconds: VOICE_SLICE_SECONDS,
        events: 0,
      };
      sessions.set(voice, s);
      // A reader that goes away (Stop, a dropped desktop) closes the socket and charges it.
      yield* Effect.addFinalizer(() => finish(s, { end: "closed" }));

      const connected = yield* gptLive
        .connect({
          key,
          session: { instructions: JARVIS_VOICE_INSTRUCTIONS, history: [], model: choice.model },
          cancel: s.cancel.signal,
          // The start charge begins when the socket exists.
          onSocket: () => {
            s.socketAt = clock.currentTimeMillisUnsafe();
          },
        })
        .pipe(Effect.result);
      if (s.finished) return;
      if (Result.isFailure(connected))
        return yield* fail(s, portFallback(connected.failure.reason));
      s.connection = connected.success;
      // Finalizers run last-added first: this one sends `session.close` before the port's own
      // release drops the socket, so a reader that goes away still closes the session cleanly.
      yield* Effect.addFinalizer(() => finish(s, { end: "closed" }));
      // The settings or the grant may have changed while OpenAI answered.
      const after = yield* store.read;
      if (after.version !== config.version || !(yield* models.check(grant)).ok)
        return yield* finish(s, { end: "revoked" });
      emit({ t: "open", voice, model: choice.model });

      yield* Effect.forkIn(
        Stream.runForEach(connected.success.events, (event) => onEvent(s, event)).pipe(
          // The socket ended without a close of ours: this turn falls back.
          Effect.andThen(Effect.suspend(() => fail(s, "unreachable"))),
        ),
        scope,
      );
      yield* Effect.forkIn(
        Effect.forever(
          Effect.sleep(VOICE_TICK_MS).pipe(Effect.andThen(Effect.suspend(() => tick(s)))),
        ),
        scope,
      );
    });

  const open = (session: string, config: LiveAgentConfig) =>
    Stream.callback<string>((queue) => run(queue, session, config));

  const send = (request: LiveAgentVoiceSend) =>
    Effect.gen(function* () {
      const s = sessions.get(request.voice);
      if (s === undefined || s.grant !== request.session) return "not_found" as const;
      // A line that cannot be spoken here is answered as such, so the Mac voice speaks it.
      if (s.finished || s.connection === null)
        return request.m === "say" ? ("not_found" as const) : ("ok" as const);
      const at = yield* Clock.currentTimeMillis;
      switch (request.m) {
        case "audio": {
          // Half duplex: nothing the microphone hears while reply audio plays goes up.
          if (s.muted) return "ok" as const;
          const step = stepUplinkAudio(s.uplink, request.seq, fromBase64(request.pcm));
          s.uplink = step.state;
          if (step.duplicate) return "ok" as const;
          if (step.state.quietMs === 0) {
            s.lastVoicedAt = at;
            s.spokeAt = at;
            s.activeAt = Math.max(s.activeAt, at);
          }
          for (const frame of step.forward)
            yield* push(s, { type: "session.input_audio.append", audio: toBase64(frame) });
          return "ok" as const;
        }
        case "mute":
          if (s.muted) return "ok" as const;
          s.muted = true;
          yield* push(s, { type: "session.input_audio.mute", event_id: eventId(s, "mute") });
          return "ok" as const;
        case "unmute":
          if (!s.muted) return "ok" as const;
          s.muted = false;
          // The person could not be heard while the reply played: the idle time starts again.
          s.lastVoicedAt = Math.max(s.lastVoicedAt, at);
          s.activeAt = Math.max(s.activeAt, at);
          yield* push(s, { type: "session.input_audio.unmute", event_id: eventId(s, "unmute") });
          return "ok" as const;
        case "say": {
          // Only the settled utterance the line answers: a later one superseded it.
          // The answer is `not_found`, so the desktop speaks the line with the voice on this Mac.
          if (request.item !== s.heard.item || !s.heard.final) {
            yield* Effect.logInfo("live-agent voice line dropped").pipe(
              Effect.annotateLogs({ stage: "voice", why: "stale" }),
            );
            return "not_found" as const;
          }
          yield* push(s, {
            type: "session.commentary.append",
            event_id: eventId(s, "say"),
            delegation_id: s.delegation,
            content: request.text,
          });
          if (s.finished) return "not_found" as const;
          // The reply has time to start and play: the idle close waits for it.
          s.activeAt = Math.max(s.activeAt, at);
          // A second line of the same turn while the reply to the first still plays keeps that
          // window open: the reply runs on into the next line with no quiet the burst rule needs.
          const window = s.speaking;
          if (
            window === null ||
            window.lastAudioAt === null ||
            at - window.lastAudioAt > VOICE_SAY_GAP_MS
          )
            s.speaking = { since: at, lastAudioAt: null, budgetMs: sayBudgetMs(request.text) };
          else window.budgetMs += sayBudgetMs(request.text);
          return "ok" as const;
        }
        case "close":
          yield* finish(s, { end: "closed" });
          return "ok" as const;
      }
    });

  return LiveAgentVoice.of({ open, send });
});

export const layer = Layer.effect(LiveAgentVoice, make);
