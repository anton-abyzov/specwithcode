/**
 * One live GPT-Live session on this machine (1690 AC-03, AC-04, D-08): the
 * phone's audio goes up the WebSocket the machine holds, the model's audio
 * comes back down `voice.liveStream`, and the conversation logic
 * (`liveConversation.ts`) sends each delegated request to Persi and speaks
 * the result. The bridge (`VoiceBridge.ts`) opens it and keeps the per-phone
 * maps; everything a session does after that is here.
 *
 * How a session ends, first reason wins (`endedBy`):
 * - `phone`: `voice.liveEnd`, an uplink `close`, a second start from the
 *   phone, or no downlink subscriber for `GRACE_MS` (a lost phone).
 * - `idle`: nothing heard, said or waited on for `IDLE_CLOSE_MS`. The
 *   WebSocket session has no idle timeout of its own, so the machine closes
 *   it; the next turn opens a new one with the text history.
 * - `session-limit` / `monthly-cap`: the WebSocket is dropped at the limit,
 *   with nothing more billed, and the phone gets `ended` with the reason and
 *   says the notice with its built-in voice (T-06).
 * - `locked-phone-off`: the owner turned locked-phone voice off while a
 *   locked phone was talking; dropped at once the same way.
 * - `openai` / `error`: OpenAI closed it, or the socket dropped. A dropped
 *   primary WebSocket cannot be resumed (a new connection is a new session).
 */
import type {
  VoiceLiveDownlink,
  VoiceLiveEndResult,
  VoiceLiveSendResult,
  VoiceLiveUplink,
  VoiceLiveVoiceId,
  VoiceSurface,
} from "@specweave-studio/contracts";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import type * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import type {
  GptLiveConnection,
  GptLiveHistoryTurn,
  GptLiveServerEvent,
  GptLiveUsage,
} from "./gptLivePort.ts";
import { makeElevenLabsSpeaker, type ElevenLabsSpeaker } from "./elevenLabsSpeaker.ts";
import type { VoiceLiveBudgetShape, VoiceLiveReservation } from "./liveBudget.ts";
import {
  initialLiveConversation,
  stepLiveConversation,
  type LiveConversationCommand,
  type LiveConversationInput,
  type LiveConversationState,
  type PercyOutcome,
} from "./liveConversation.ts";
import {
  downlinkPieces,
  endedDownlink,
  fromBase64,
  initialDownlink,
  initialUplink,
  onAnswerAudio,
  onHeard,
  onInterrupt,
  pcmMillis,
  stepUplinkAudio,
  toBase64,
  type DownlinkState,
  type UplinkState,
} from "./liveRelay.ts";
import { observePercy, sendToPercy, type PercyTarget } from "./percyLink.ts";

/** How long a dropped phone stream may come back with the same session id. */
export const GRACE_MS = 20_000;
/** Nothing heard, said or awaited for this long closes the session. */
const IDLE_CLOSE_MS = 30_000;
const IDLE_CHECK_MS = 5_000;
/** Answer audio waiting for a slow phone beyond this is dropped, not queued. */
const MAX_QUEUED_AUDIO_MS = 8_000;
/** `ended` waits for the phone to play what it was sent, at most this long. */
const ENDED_PLAYOUT_CAP_MS = 15_000;
/** How long a live request may wait for Persi before it is reported as failed. */
const PERCY_LIVE_WAIT_MS = 10 * 60_000;
const PERCY_POLL_MS = 5_000;
/** After `session.close`, how long to wait for OpenAI's `session.closed`. */
const CLOSE_CONFIRM_MS = 15_000;
/**
 * The time limit drops the WebSocket this long before the granted time runs
 * out, so the wall-clock charge of a session cut at its limit stays inside
 * what the spend store granted.
 */
export const LIMIT_MARGIN_MS = 1_000;
const PERCY_UNREACHABLE_LINE = "Persi could not take that request. Try again on your phone.";
const PERCY_NO_ANSWER_LINE = "Persi finished without an answer.";

export type EndedBy = VoiceLiveEndResult["endedBy"];

/** GPT-Live's own audio held per answer while ElevenLabs has not spoken it (base64 of 24 kHz PCM16): 15 s at most. */
const HELD_GPT_AUDIO_MAX_BYTES = 15 * 64_000;
/** An answer whose audio comes with no text for ElevenLabs for this long is played in GPT-Live's voice. */
const NO_TEXT_HOLD_MAX_BYTES = 3 * 64_000;
/** Answers kept with their held audio until ElevenLabs settles them. */
const ANSWERS_KEPT = 4;
/** GPT-Live sends no "answer done": answer audio or text after this much quiet starts a new answer. */
export const ANSWER_GAP_MS = 1_000;

/** One answer while ElevenLabs speaks the session (1705). */
export interface AnswerVoice {
  readonly id: number;
  /** The phone got ElevenLabs audio for it. */
  spoke: boolean;
  /** Some of its text went to ElevenLabs. */
  pushed: boolean;
  /** GPT-Live's own audio for it, held as its fallback until ElevenLabs speaks it. */
  held: Array<string>;
  heldBytes: number;
  /** Played in GPT-Live's own voice: its text was lost to the interrupt squelch, or never came. */
  ownVoice: boolean;
  /** ElevenLabs failed after it spoke: the rest of it is not played. */
  ended: boolean;
}

/**
 * ElevenLabs speaking GPT-Live's answers (1705 AC-03), tracked per answer.
 * ElevenLabs follows GPT-Live's own turn-taking: what GPT-Live would say in
 * its own voice, ElevenLabs says, and the interrupt squelch drops both alike.
 * Each answer holds GPT-Live's own audio until the phone gets ElevenLabs audio
 * for it. When ElevenLabs fails, every answer it had not spoken yet plays in
 * GPT-Live's voice, oldest first; one it had started ends there, never a
 * switch of voice mid-sentence or a repeat. After any failure the session is
 * GPT-Live's voice (`fallback`).
 */
export interface ElevenLabsVoiceOut {
  readonly speaker: ElevenLabsSpeaker;
  /** Bumped each time the person speaks; ElevenLabs audio queued before it is dropped. */
  epoch: number;
  /** Oldest first; the last is the current answer. */
  answers: Array<AnswerVoice>;
  /** When GPT-Live last sent answer audio or text. */
  lastOutputAt: number;
  fallback: boolean;
}

const freshAnswer = (id: number): AnswerVoice => ({
  id,
  spoke: false,
  pushed: false,
  held: [],
  heldBytes: 0,
  ownVoice: false,
  ended: false,
});

const currentAnswer = (out: ElevenLabsVoiceOut): AnswerVoice => out.answers.at(-1)!;

/** The conversation's inputs, plus the socket's end, kept in the same order. */
type LoopInput = LiveConversationInput | { readonly type: "socket-ended" };

type PercyServices = ThreadManagementService | ProjectStore.ProjectStoreV2;

interface Relay {
  uplink: UplinkState;
  downlink: DownlinkState;
  queuedAudioMs: number;
  /** Increases with each subscription; only the newest one counts. */
  subscriber: number;
  attached: boolean;
  replaced: Deferred.Deferred<void> | null;
  grace: Fiber.Fiber<void> | null;
  lastActivityAt: number;
  finished: boolean;
  /** A locked phone's voice login (1690 AC-02) started or used this session. */
  lockedPhone: boolean;
  /** Ends the session now, socket dropped, without waiting for OpenAI; set once it runs. */
  stop: ((by: EndedBy) => Effect.Effect<void>) | null;
  /** Set while ElevenLabs speaks the answers (1705). */
  voiceOut: ElevenLabsVoiceOut | null;
}

export interface LiveSession {
  readonly device: string;
  readonly sessionId: string;
  readonly turnId: string;
  /** The voice the session speaks in (1705), as `VoiceLiveStartResult.voice`. */
  readonly voice: VoiceLiveVoiceId;
  /** Set when ElevenLabs speaks the answers; the key stays in this process. */
  readonly elevenLabs: {
    readonly apiKey: string;
    readonly voiceId: string;
    readonly request?: typeof fetch;
  } | null;
  readonly startedAt: number;
  readonly grantedSeconds: number;
  readonly monthlySpentUsd: number;
  readonly monthlyCapUsd: number;
  readonly done: Deferred.Deferred<VoiceLiveEndResult>;
  readonly endedBy: Ref.Ref<EndedBy | null>;
  readonly input: Queue.Queue<LoopInput>;
  readonly downlink: Queue.Queue<VoiceLiveDownlink, Cause.Done>;
  readonly conversation: Ref.Ref<LiveConversationState>;
  readonly relay: Relay;
  readonly scope: Scope.Closeable;
  readonly connection: GptLiveConnection;
  /** When the socket was dropped, if it was; the wall-clock charge ends there. */
  readonly closedAt: () => number | null;
  /** A cutoff that closed the socket before the session ran its own stop (1690). */
  readonly cutBy: () => EndedBy | null;
}

export interface LiveSessionDeps {
  readonly surface: VoiceSurface;
  readonly percy: PercyTarget;
  readonly reservation: VoiceLiveReservation;
  readonly budget: VoiceLiveBudgetShape;
  readonly withServices: <A, E>(effect: Effect.Effect<A, E, PercyServices>) => Effect.Effect<A, E>;
  readonly remember: (turn: GptLiveHistoryTurn) => void;
  /** The bridge drops the session from its maps and keeps the result. */
  readonly onFinished: (result: VoiceLiveEndResult) => void;
}

export const makeLiveSession = (input: {
  readonly device: string;
  readonly turnId: string;
  readonly voice?: VoiceLiveVoiceId;
  readonly elevenLabs?: LiveSession["elevenLabs"];
  readonly startedAt: number;
  readonly reservation: VoiceLiveReservation;
  readonly scope: Scope.Closeable;
  readonly connection: GptLiveConnection;
  readonly closedAt?: () => number | null;
  readonly cutBy?: () => EndedBy | null;
}): Effect.Effect<LiveSession> =>
  Effect.gen(function* () {
    return {
      device: input.device,
      sessionId: input.connection.sessionId,
      turnId: input.turnId,
      voice: input.voice ?? "gpt:marin",
      elevenLabs: input.elevenLabs ?? null,
      startedAt: input.startedAt,
      grantedSeconds: input.reservation.grantedSeconds,
      monthlySpentUsd: input.reservation.monthlySpentUsd,
      monthlyCapUsd: input.reservation.monthlyCapUsd,
      done: yield* Deferred.make<VoiceLiveEndResult>(),
      endedBy: yield* Ref.make<EndedBy | null>(null),
      input: yield* Queue.unbounded<LoopInput>(),
      downlink: yield* Queue.unbounded<VoiceLiveDownlink, Cause.Done>(),
      conversation: yield* Ref.make(initialLiveConversation),
      relay: {
        uplink: initialUplink,
        downlink: initialDownlink,
        queuedAudioMs: 0,
        subscriber: 0,
        attached: false,
        replaced: null,
        grace: null,
        lastActivityAt: input.startedAt,
        finished: false,
        lockedPhone: false,
        stop: null,
        voiceOut: null,
      },
      scope: input.scope,
      connection: input.connection,
      closedAt: input.closedAt ?? (() => null),
      cutBy: input.cutBy ?? (() => null),
    };
  });

const endAs = (session: LiveSession, by: EndedBy) =>
  Ref.update(session.endedBy, (current) => current ?? by);

/** Asks OpenAI to end the session and waits for its result. */
export const endLiveSession = (session: LiveSession, by: EndedBy) =>
  Effect.gen(function* () {
    yield* endAs(session, by);
    yield* Queue.offer(session.input, { type: "close", at: yield* Clock.currentTimeMillis });
    return yield* Deferred.await(session.done);
  });

/**
 * Ends the session at once: the WebSocket is dropped and nothing more is
 * billed or sent to the phone but `ended`. For a limit and for the owner's
 * locked-phone switch, where waiting on OpenAI would bill past it.
 */
export const stopLiveSession = (session: LiveSession, by: EndedBy) =>
  Effect.gen(function* () {
    const stop = session.relay.stop;
    if (stop !== null) yield* stop(by);
    return yield* Deferred.await(session.done);
  });

/** Answer audio for the phone. Dropped while nobody listens or a slow phone is far behind. */
/** True when any of it went to the phone. */
const offerAnswerAudio = (session: LiveSession, base64: string) =>
  Effect.gen(function* () {
    const relay = session.relay;
    let sent = false;
    if (relay.finished) return sent;
    for (const piece of downlinkPieces(base64)) {
      const at = yield* Clock.currentTimeMillis;
      const step = onAnswerAudio(relay.downlink, piece.length, at);
      relay.downlink = step.state;
      if (!step.forward) continue;
      relay.lastActivityAt = at;
      const ms = pcmMillis(piece.length);
      if (!relay.attached || relay.queuedAudioMs + ms > MAX_QUEUED_AUDIO_MS) continue;
      relay.queuedAudioMs += ms;
      yield* Queue.offer(session.downlink, { audio: { pcm: toBase64(piece) } });
      sent = true;
    }
    return sent;
  });

/** A new answer; earlier ones keep their held audio until ElevenLabs settles them. */
const newAnswer = (out: ElevenLabsVoiceOut) => {
  out.answers.push(freshAnswer(currentAnswer(out).id + 1));
  if (out.answers.length > ANSWERS_KEPT) out.answers.shift();
};

/** The person spoke: ElevenLabs stops and every held answer goes; what follows is a new answer. */
const resetVoiceOut = (session: LiveSession) => {
  const out = session.relay.voiceOut;
  if (out === null) return;
  out.speaker.cancel();
  out.epoch += 1;
  out.answers = [freshAnswer(currentAnswer(out).id + 1)];
};

const holdAudio = (answer: AnswerVoice, base64: string) => {
  answer.held.push(base64);
  answer.heldBytes += base64.length;
  while (answer.heldBytes > HELD_GPT_AUDIO_MAX_BYTES && answer.held.length > 1) {
    answer.heldBytes -= answer.held.shift()!.length;
  }
};

/** Takes an answer's held audio. */
const takeHeld = (answer: AnswerVoice) => {
  const held = answer.held;
  answer.held = [];
  answer.heldBytes = 0;
  return held;
};

/** Drops queued answer audio and keeps everything else, in order. */
const dropQueuedAudio = (session: LiveSession) =>
  Effect.gen(function* () {
    const queued = yield* Queue.clear(session.downlink).pipe(Effect.orElseSucceed(() => []));
    session.relay.queuedAudioMs = 0;
    for (const item of queued) {
      if (!("audio" in item)) yield* Queue.offer(session.downlink, item);
    }
  });

/** The phone's uplink batch: audio up the socket, an interrupt, or the end. */
export const receiveUplink = (
  session: LiveSession,
  messages: ReadonlyArray<VoiceLiveUplink>,
): Effect.Effect<VoiceLiveSendResult> =>
  Effect.gen(function* () {
    const relay = session.relay;
    for (const message of messages) {
      if (relay.finished) break;
      if ("audio" in message) {
        const step = stepUplinkAudio(
          relay.uplink,
          message.audio.seq,
          fromBase64(message.audio.pcm),
        );
        relay.uplink = step.state;
        if (step.voiced) relay.lastActivityAt = yield* Clock.currentTimeMillis;
        for (const frame of step.forward) {
          yield* session.connection
            .send({ type: "session.input_audio.append", audio: toBase64(frame) })
            .pipe(Effect.ignore);
        }
      } else if ("interrupt" in message) {
        const at = yield* Clock.currentTimeMillis;
        relay.downlink = onInterrupt(relay.downlink, at);
        relay.lastActivityAt = at;
        resetVoiceOut(session);
        yield* dropQueuedAudio(session);
      } else {
        yield* Effect.forkIn(endLiveSession(session, "phone"), session.scope);
      }
    }
    return { nextSeq: relay.uplink.nextSeq };
  });

/** A phone's subscription to the downlink; a newer one ends it. */
export const subscribeDownlink = (session: LiveSession) =>
  Effect.gen(function* () {
    const relay = session.relay;
    relay.subscriber += 1;
    const generation = relay.subscriber;
    if (relay.replaced !== null) yield* Deferred.succeed(relay.replaced, undefined);
    const replaced = yield* Deferred.make<void>();
    relay.replaced = replaced;
    // Attached first: a grace timer that already fired has claimed the session
    // and finishes it whatever happens here; one still waiting sees this.
    relay.attached = true;
    if (relay.grace !== null) {
      const grace = relay.grace;
      relay.grace = null;
      // Cancels only the wait; never waits on a finish already under way.
      yield* Effect.forkDetach(Fiber.interrupt(grace));
    }
    const detached = Effect.suspend(() =>
      generation !== relay.subscriber || relay.finished
        ? Effect.void
        : Effect.gen(function* () {
            relay.attached = false;
            yield* dropQueuedAudio(session);
            relay.grace = yield* Effect.forkIn(
              Effect.sleep(GRACE_MS).pipe(
                // Dropped at once after the grace: OpenAI's close would keep billing.
                Effect.andThen(
                  Effect.suspend(() =>
                    relay.attached ? Effect.void : stopLiveSession(session, "phone"),
                  ),
                ),
                Effect.asVoid,
              ),
              session.scope,
            );
          }),
    );
    return Stream.fromQueue(session.downlink).pipe(
      Stream.tap((item) =>
        Effect.sync(() => {
          if ("audio" in item) {
            const ms = pcmMillis(Math.floor((item.audio.pcm.length * 3) / 4));
            relay.queuedAudioMs = Math.max(0, relay.queuedAudioMs - ms);
          }
        }),
      ),
      Stream.interruptWhen(Deferred.await(replaced)),
      Stream.ensuring(detached),
    );
  });

/** Runs the session until it ends, then commits its spend and tells the phone. */
export const runLiveSession = (session: LiveSession, deps: LiveSessionDeps) =>
  Effect.gen(function* () {
    const { scope, relay } = session;
    const waits = new Map<string, Fiber.Fiber<void>>();
    let lastUsage: GptLiveUsage | null = null;
    const fork = <A, E>(effect: Effect.Effect<A, E>) => Effect.asVoid(Effect.forkIn(effect, scope));
    const offer = (next: LoopInput) => Queue.offer(session.input, next).pipe(Effect.asVoid);
    const now = Clock.currentTimeMillis;

    /**
     * `finalUsage` is OpenAI's closing report. Without one, the last periodic
     * report is only a lower bound, and the store charges at least the wall
     * clock (`VoiceSpend.ts`). The socket is dropped first, whatever the spend
     * store does next, and the wall clock ends at that drop.
     */
    const finish = (finalUsage: GptLiveUsage | null) =>
      // One step from claim to `done` (1690): an interrupted caller (a phone
      // reconnecting as its grace runs out) never leaves it half done.
      Effect.gen(function* () {
        if (relay.finished) return;
        relay.finished = true;
        yield* session.connection.close;
        const at = session.closedAt() ?? (yield* now);
        const wallSeconds = Math.max(0, (at - session.startedAt) / 1000);
        const spentUsd = yield* deps.budget.commit(deps.reservation.id, {
          usage: finalUsage ?? lastUsage,
          final: finalUsage !== null,
          wallSeconds,
        });
        const endedBy = (yield* Ref.get(session.endedBy)) ?? "openai";
        const result = { spentUsd, endedBy };
        deps.onFinished(result);
        yield* Deferred.succeed(session.done, result);
        yield* Effect.logInfo("voice.live.ended", { endedBy, spentUsd });
        // The phone hears the last words it was sent before `ended`.
        const wait = Math.min(ENDED_PLAYOUT_CAP_MS, Math.max(0, relay.downlink.playoutEndsAt - at));
        yield* Effect.forkDetach(
          Effect.sleep(wait).pipe(
            Effect.andThen(Queue.offer(session.downlink, endedDownlink(endedBy))),
            Effect.andThen(Queue.end(session.downlink)),
          ),
        );
        // Ends every timer and Persi wait, and closes the socket.
        yield* Effect.forkDetach(Scope.close(scope, Exit.void));
      }).pipe(Effect.uninterruptible);

    /**
     * Every cutoff (a limit, the switch, idle, the grace): the socket is
     * dropped first, waiting on nothing, then the session is charged and
     * ended, all in one step nothing interrupts.
     */
    const stop = (by: EndedBy) =>
      Effect.gen(function* () {
        if (relay.finished) return;
        yield* endAs(session, by);
        // Asks OpenAI to end too, in the same step: a write on the socket, no wait.
        yield* session.connection
          .send({ type: "session.close", event_id: `stop_${session.sessionId}` })
          .pipe(Effect.ignore);
        yield* finish(null);
      }).pipe(Effect.uninterruptible);
    relay.stop = stop;

    // The grant ran out before the session could start (a stalled spend write):
    // it ends now, as the limit, before anything else runs.
    const deadline = session.startedAt + session.grantedSeconds * 1000 - LIMIT_MARGIN_MS;
    if ((yield* now) >= deadline) return yield* stop(deps.reservation.limitedBy);
    // Cut between admission and here (the switch, the deadline): it ends as that.
    const cut = session.cutBy();
    if (cut !== null) return yield* stop(cut);

    const percyResult = (delegationId: string, outcome: PercyOutcome) =>
      Effect.flatMap(now, (at) => offer({ type: "percy", delegationId, outcome, at }));

    const askPercy = (delegationId: string, text: string) =>
      deps
        .withServices(
          Effect.gen(function* () {
            const key = `live:${session.sessionId}:${delegationId}`;
            yield* sendToPercy(deps.percy, { key, text, surface: deps.surface });
            const askedAt = yield* now;
            while ((yield* now) - askedAt < PERCY_LIVE_WAIT_MS) {
              const polledAt = yield* now;
              const answer = yield* observePercy(deps.percy, { key, waitMs: PERCY_POLL_MS });
              if (answer.state === "needs-you" || answer.state === "working") {
                if (answer.state === "needs-you") {
                  yield* percyResult(delegationId, { kind: "needs-you" });
                }
                // Never faster than one poll interval, even when a wait fails at once.
                const rest = PERCY_POLL_MS - ((yield* now) - polledAt);
                if (rest > 0) yield* Effect.sleep(rest);
                continue;
              }
              return yield* percyResult(
                delegationId,
                answer.state === "done"
                  ? { kind: "answer", spoken: answer.spoken ?? PERCY_NO_ANSWER_LINE }
                  : { kind: "failed", spoken: answer.spoken ?? PERCY_UNREACHABLE_LINE },
              );
            }
            yield* percyResult(delegationId, { kind: "failed", spoken: PERCY_UNREACHABLE_LINE });
          }),
        )
        .pipe(
          Effect.catch(() =>
            percyResult(delegationId, { kind: "failed", spoken: PERCY_UNREACHABLE_LINE }),
          ),
        );

    const run = (command: LiveConversationCommand): Effect.Effect<void> => {
      switch (command.type) {
        case "settle-later":
          return fork(
            Effect.sleep(command.afterMs).pipe(
              Effect.andThen(now),
              Effect.flatMap((at) =>
                offer({ type: "settle", delegationId: command.delegationId, at }),
              ),
            ),
          );
        case "ask-percy":
          return Effect.forkIn(askPercy(command.delegationId, command.text), scope).pipe(
            Effect.map((fiber) => void waits.set(command.delegationId, fiber)),
          );
        case "stop-waiting": {
          const fiber = waits.get(command.delegationId);
          waits.delete(command.delegationId);
          return fiber === undefined ? Effect.void : Fiber.interrupt(fiber).pipe(Effect.asVoid);
        }
        case "send": {
          const sent = session.connection
            .send(command.event)
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("voice.live.send failed", { reason: error.reason }),
              ),
            );
          if (command.event.type !== "session.close") {
            return Effect.andThen(
              Effect.flatMap(now, (at) => Effect.sync(() => void (relay.lastActivityAt = at))),
              sent,
            );
          }
          return Effect.andThen(
            sent,
            fork(Effect.sleep(CLOSE_CONFIRM_MS).pipe(Effect.andThen(finish(null)))),
          );
        }
        case "dropped":
          return Effect.logInfo("voice.result.dropped", { why: command.why });
        case "usage":
          lastUsage = command.usage;
          return deps.budget
            .meter(deps.reservation.id, command.usage)
            .pipe(
              Effect.flatMap((verdict) => (verdict === "stop" ? stop("monthly-cap") : Effect.void)),
            );
        case "closed":
          return Effect.andThen(endAs(session, "openai"), finish(command.usage));
        case "history":
          return Effect.sync(() => deps.remember({ role: command.role, text: command.text }));
      }
    };

    /** Audio and the driver's words go straight to the phone; the rest to the conversation. */
    const onSocketEvent = (event: GptLiveServerEvent) =>
      Effect.gen(function* () {
        const at = yield* now;
        const out = relay.voiceOut;
        const elevenLabsSpeaks = out !== null && !out.fallback;
        if (
          out !== null &&
          (event.type === "session.output_audio.delta" ||
            event.type === "session.output_transcript.delta")
        ) {
          if (at - out.lastOutputAt > ANSWER_GAP_MS) newAnswer(out);
          out.lastOutputAt = at;
        }
        // After an interrupt GPT-Live's late output is dropped for a moment
        // (`INTERRUPT_SQUELCH_MS`); its text, which ElevenLabs would speak, too.
        const squelched = at < relay.downlink.squelchUntil;
        if (event.type === "session.output_audio.delta") {
          if (typeof event.delta !== "string") return;
          relay.lastActivityAt = at;
          if (out === null) return void (yield* offerAnswerAudio(session, event.delta));
          const answer = currentAnswer(out);
          if (answer.ended || (elevenLabsSpeaks && squelched)) return;
          if (!elevenLabsSpeaks || answer.ownVoice) {
            return void (yield* offerAnswerAudio(session, event.delta));
          }
          // Held as this answer's fallback until ElevenLabs speaks it.
          if (!answer.spoke) holdAudio(answer, event.delta);
          if (!answer.pushed && answer.heldBytes > NO_TEXT_HOLD_MAX_BYTES) {
            // Audio with no text to voice: GPT-Live's own voice for this answer.
            answer.ownVoice = true;
            for (const piece of takeHeld(answer)) yield* offerAnswerAudio(session, piece);
          }
          return;
        }
        if (
          elevenLabsSpeaks &&
          event.type === "session.output_transcript.delta" &&
          typeof event.delta === "string"
        ) {
          const answer = currentAnswer(out);
          if (squelched) {
            // Its text is lost: this answer, if it goes on, plays in GPT-Live's voice.
            answer.ownVoice = true;
          } else if (!answer.ownVoice) {
            answer.pushed = true;
            out.speaker.push(event.delta, answer.id);
          }
        }
        if (event.type === "session.input_transcript.delta" && typeof event.delta === "string") {
          const text = event.delta.trim();
          if (text !== "") resetVoiceOut(session);
          if (text !== "" && relay.attached) {
            const step = onHeard(relay.downlink);
            relay.downlink = step.state;
            if (step.speechStarted) yield* Queue.offer(session.downlink, { speechStarted: {} });
            yield* Queue.offer(session.downlink, { heard: { text: text.slice(0, 2_000) } });
          }
          relay.lastActivityAt = at;
        }
        yield* offer({ type: "event", event, at });
      });

    // ElevenLabs speaks the answers (1705 AC-03): its events come through one
    // queue, so audio reaches the phone in order and after the person's words.
    if (session.elevenLabs !== null) {
      type SpeakerEvent =
        | {
            readonly type: "audio";
            readonly pcm: Uint8Array;
            readonly epoch: number;
            readonly answer: number;
          }
        | { readonly type: "failed"; readonly reason: string };
      const speakerEvents = yield* Queue.unbounded<SpeakerEvent>();
      // The speaker calls back only after a request resolves, once `out` exists.
      const speaker = makeElevenLabsSpeaker(session.elevenLabs, {
        audio: (pcm, answer) =>
          void Queue.offerUnsafe(speakerEvents, { type: "audio", pcm, epoch: out.epoch, answer }),
        // Answers end by GPT-Live's quiet (`ANSWER_GAP_MS`), not by ElevenLabs catching up.
        idle: () => undefined,
        failed: (reason) => void Queue.offerUnsafe(speakerEvents, { type: "failed", reason }),
      });
      const out: ElevenLabsVoiceOut = {
        speaker,
        epoch: 0,
        answers: [freshAnswer(0)],
        lastOutputAt: 0,
        fallback: false,
      };
      relay.voiceOut = out;
      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => speaker.close()),
      );
      yield* fork(
        Effect.forever(
          Effect.gen(function* () {
            const next = yield* Queue.take(speakerEvents);
            if (next.type === "audio") {
              // Audio for an answer the person has since spoke over, or after a failure.
              if (next.epoch !== out.epoch || out.fallback) return;
              const heard = yield* offerAnswerAudio(session, toBase64(next.pcm));
              // Only audio the phone got replaces its own answer's fallback.
              const answer = out.answers.find((kept) => kept.id === next.answer);
              if (heard && answer !== undefined) {
                answer.spoke = true;
                takeHeld(answer);
              }
            } else {
              // GPT-Live's voice from here on. Every answer ElevenLabs had not
              // spoken plays in it, oldest first; the current one, if ElevenLabs
              // had started it, ends there.
              out.fallback = true;
              yield* Effect.logWarning("voice.live.elevenlabs.failed", { reason: next.reason });
              const current = currentAnswer(out);
              for (const answer of out.answers) {
                const held = takeHeld(answer);
                if (answer.spoke) continue;
                for (const piece of held) yield* offerAnswerAudio(session, piece);
              }
              current.ended = current.spoke;
              out.answers = [current];
            }
          }),
        ),
      );
    }

    // The conversation: one input at a time, in order.
    yield* fork(
      Effect.forever(
        Effect.gen(function* () {
          const next = yield* Queue.take(session.input);
          if (next.type === "socket-ended") {
            if (!(yield* Ref.get(session.conversation)).open || relay.finished) return;
            yield* endAs(session, session.cutBy() ?? "error");
            return yield* finish(null);
          }
          const step = stepLiveConversation(yield* Ref.get(session.conversation), next);
          yield* Ref.set(session.conversation, step.state);
          for (const command of step.commands) yield* run(command);
        }),
      ),
    );

    // The socket. Its end goes through the input queue, after every event it
    // delivered, so a `session.closed` just before it is always seen first.
    yield* fork(
      Stream.runForEach(session.connection.events, onSocketEvent).pipe(
        Effect.andThen(offer({ type: "socket-ended" })),
      ),
    );

    // The hard limit: independent of usage events, and never billed past. An
    // absolute deadline from the reservation, so a slow connect or spend write
    // before this point eats into the session, never past the grant. Named
    // after the limit that set the grant: near the month's limit, that one.
    yield* fork(
      Effect.flatMap(now, (at) => Effect.sleep(Math.max(0, deadline - at))).pipe(
        Effect.andThen(stop(deps.reservation.limitedBy)),
      ),
    );

    // Idle close: no wake policy on a WebSocket session, so quiet still bills.
    yield* fork(
      Effect.forever(
        Effect.gen(function* () {
          yield* Effect.sleep(IDLE_CHECK_MS);
          const conversation = yield* Ref.get(session.conversation);
          const waiting = conversation.delegations.some(
            (delegation) => delegation.status === "settling" || delegation.status === "asked",
          );
          if (waiting || conversation.closing !== null) return;
          if ((yield* now) - relay.lastActivityAt < IDLE_CLOSE_MS) return;
          // Dropped at once: waiting on OpenAI's close would keep billing.
          yield* stop("idle");
        }),
      ),
    );

    // A phone that never subscribes is gone after the grace window.
    relay.grace = yield* Effect.forkIn(
      Effect.sleep(GRACE_MS).pipe(
        Effect.andThen(Effect.suspend(() => (relay.attached ? Effect.void : stop("phone")))),
        Effect.asVoid,
      ),
      scope,
    );
  });
