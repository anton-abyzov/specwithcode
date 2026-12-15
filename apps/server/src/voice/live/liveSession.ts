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
 * - `idle`: no words heard, said or waited on for `IDLE_CLOSE_MS`. The
 *   WebSocket session has no idle timeout of its own, so the machine closes
 *   it; the next turn opens a new one with the text history.
 * - `session-limit` / `monthly-cap`: the WebSocket is dropped at the limit,
 *   with nothing more billed, and the phone gets `ended` with the reason and
 *   says the notice with its built-in voice (T-06).
 * - `locked-phone-off`: the owner turned locked-phone voice off while a
 *   locked phone was talking; dropped at once the same way.
 * - `openai` / `error`: OpenAI closed it, or the socket dropped. A dropped
 *   primary WebSocket cannot be resumed (a new connection is a new session).
 *
 * Every session keeps a text transcript (1795 AC-06, `liveTranscript.ts`):
 * the socket's raw deltas, interrupts, and requests to Persi with their
 * outcomes. A session with at least one turn hands it to `deps.transcripts`
 * when it ends, detached, so saving never delays or changes the end.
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
import * as Semaphore from "effect/Semaphore";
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
import { makeVoiceOut, type VoiceOut, type VoiceOutAction } from "./voiceOut.ts";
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
  onModelOutput,
  onPhoneInterrupt,
  pcmMillis,
  stepUplinkAudio,
  toBase64,
  type DownlinkState,
  type UplinkState,
} from "./liveRelay.ts";
import {
  makeLiveTranscript,
  type LiveTranscript,
  type LiveTranscriptSnapshot,
} from "./liveTranscript.ts";
import { observePercy, sendToPercy, type PercyTarget } from "./percyLink.ts";
import type { VoiceTranscriptsShape } from "./VoiceTranscripts.ts";

/** How long a dropped phone stream may come back with the same session id. */
export const GRACE_MS = 20_000;
/** No words heard, said or awaited for this long closes the session. */
// Two minutes: a pause to think no longer ends the conversation (1742 AC-04).
// Session and monthly limits are unchanged.
const IDLE_CLOSE_MS = 120_000;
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

/** How often the ElevenLabs voice checks its deadlines. */
const VOICE_TICK_MS = 250;

/**
 * ElevenLabs speaking GPT-Live's answers (1705 AC-03): the speaker, and
 * `voice`, which decides what reaches the phone and when (`voiceOut.ts`).
 * `lock` keeps each step, a state change and its actions, whole.
 */
export interface ElevenLabsVoiceOut {
  readonly speaker: ElevenLabsSpeaker;
  readonly voice: VoiceOut;
  readonly lock: Semaphore.Semaphore;
}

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
  /** When a locked phone's voice login first reached this session, if it did (1795). */
  lockedAt: number | null;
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
  /** GPT-Live's own voice, which an answer ElevenLabs could not speak is heard in. */
  readonly ownVoice: VoiceLiveVoiceId;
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
  /** What was heard and said, as text (1795 AC-06); never audio. */
  readonly transcript: LiveTranscript;
  readonly scope: Scope.Closeable;
  readonly connection: GptLiveConnection;
  /** When the socket was dropped, if it was; the wall-clock charge ends there. */
  readonly closedAt: () => number | null;
  /** A cutoff that closed the socket before the session ran its own stop (1690). */
  readonly cutBy: () => EndedBy | null;
}

export interface LiveSessionDeps {
  readonly correct?: (text: string) => string;
  readonly surface: VoiceSurface;
  readonly percy: PercyTarget;
  readonly reservation: VoiceLiveReservation;
  readonly budget: VoiceLiveBudgetShape;
  readonly withServices: <A, E>(effect: Effect.Effect<A, E, PercyServices>) => Effect.Effect<A, E>;
  readonly remember: (turn: GptLiveHistoryTurn) => void;
  /** The bridge drops the session from its maps and keeps the result. */
  readonly onFinished: (result: VoiceLiveEndResult) => void;
  /** Saves the transcript (1795 AC-06); absent where nothing is saved. */
  readonly transcripts?: VoiceTranscriptsShape;
}

export const makeLiveSession = (input: {
  readonly device: string;
  readonly turnId: string;
  readonly voice?: VoiceLiveVoiceId;
  readonly ownVoice?: VoiceLiveVoiceId;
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
      ownVoice: input.ownVoice ?? "gpt:marin",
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
        lockedAt: null,
        stop: null,
        voiceOut: null,
      },
      transcript: makeLiveTranscript(),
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

/** One step of the ElevenLabs voice: a state change, then its actions in order. */
const stepVoiceOut = (
  session: LiveSession,
  step: (voice: VoiceOut) => ReadonlyArray<VoiceOutAction>,
) =>
  Effect.gen(function* () {
    const out = session.relay.voiceOut;
    if (out === null) return;
    yield* out.lock.withPermits(1)(
      Effect.gen(function* () {
        const actions = [...step(out.voice)];
        for (let index = 0; index < actions.length; index += 1) {
          const action = actions[index]!;
          switch (action.type) {
            case "play": {
              const sent = yield* offerAnswerAudio(session, action.pcm);
              // ElevenLabs audio counts once the phone has it, not when it was dropped.
              if (sent && action.heard !== undefined)
                actions.push(...out.voice.elHeard(action.heard));
              break;
            }
            case "speak":
              out.speaker.push(action.text, action.answer);
              break;
            case "cancel":
              out.speaker.cancel();
              // Those answers only; the next one is ElevenLabs again (1886).
              if (action.reason !== undefined) {
                yield* Effect.logInfo("voice.live.elevenlabs.answer-fallback", {
                  reason: action.reason,
                });
              }
              break;
            case "voice":
              // The phone says which voice it hears when it is not the chosen one (1886 AC-13).
              if (session.relay.attached && !session.relay.finished) {
                yield* Queue.offer(session.downlink, {
                  voice: { id: action.own ? session.ownVoice : session.voice },
                });
              }
              break;
            case "stop":
              // GPT-Live's voice from here on; the reason never carries provider text.
              out.speaker.close();
              yield* Effect.logWarning("voice.live.elevenlabs.failed", { reason: action.reason });
              break;
          }
        }
      }),
    );
  });

/** Drops queued answer audio and keeps everything else, in order. */
const dropQueuedAudio = (session: LiveSession) =>
  Effect.gen(function* () {
    const queued = yield* Queue.clear(session.downlink).pipe(Effect.orElseSucceed(() => []));
    session.relay.queuedAudioMs = 0;
    for (const item of queued) {
      if (!("audio" in item)) yield* Queue.offer(session.downlink, item);
    }
  });

/**
 * The answer in progress is over (1886 AC-06): what is queued for the phone
 * goes, and the model's output is dropped until it goes quiet. Set off by the
 * service's own transcript of the driver speaking over the answer.
 */
const interruptAnswer = (session: LiveSession, at: number) =>
  Effect.gen(function* () {
    session.transcript.interrupted(at);
    session.relay.downlink = onInterrupt(session.relay.downlink, at, true);
    yield* dropQueuedAudio(session);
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
        // Sound is not speech: traffic or a TV passes the level gate and used to
        // hold an abandoned call, its microphone and its bill open until the
        // session limit (1883). Words the service heard count, below.
        for (const frame of step.forward) {
          yield* session.connection
            .send({ type: "session.input_audio.append", audio: toBase64(frame) })
            .pipe(Effect.ignore);
        }
      } else if ("interrupt" in message) {
        const at = yield* Clock.currentTimeMillis;
        relay.lastActivityAt = at;
        const step = onPhoneInterrupt(relay.downlink, at);
        relay.downlink = step.state;
        // The echo of an interrupt the service already made: nothing more to stop.
        if (!step.echo) {
          session.transcript.interrupted(at);
          yield* dropQueuedAudio(session);
          yield* stepVoiceOut(session, (voice) => voice.personSpoke());
        }
        // The phone holds back late audio until this arrives (1886 AC-04).
        if (relay.attached) yield* Queue.offer(session.downlink, { interrupted: {} });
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

    const transcriptOf = (
      endedBy: EndedBy | null,
      endedAt: number | null,
    ): LiveTranscriptSnapshot => ({
      meta: {
        sessionId: session.sessionId,
        surface: deps.surface,
        voice: session.voice,
        startedAt: session.startedAt,
        lockedAt: relay.lockedAt,
        endedBy,
        endedAt,
      },
      entries: session.transcript.entries(),
      truncated: session.transcript.truncated(),
    });
    /** A turn closed: the file is rewritten (debounced there), so a restart keeps it. */
    let savedRevision = 0;
    const transcriptProgress = Effect.suspend(() => {
      const transcripts = deps.transcripts;
      const revision = session.transcript.revision();
      if (transcripts === undefined || revision === savedRevision || relay.finished) {
        return Effect.void;
      }
      savedRevision = revision;
      return transcripts.progress(transcriptOf(null, null));
    });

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
        // In the transcript service's scope, not the session's: saving never
        // holds the end, and server shutdown stops a notice still waiting.
        const transcripts = deps.transcripts;
        if (transcripts !== undefined && session.transcript.turns() > 0) {
          yield* transcripts.saveInBackground(transcriptOf(endedBy, at));
        }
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
            const sent = yield* sendToPercy(deps.percy, { key, text, surface: deps.surface });
            const askedAt = yield* now;
            // Persi is in the middle of other work: said once, so the wait is not silence.
            if (sent.delivery === "queued") {
              yield* offer({ type: "queued", delegationId, at: askedAt });
            }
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
          return Effect.flatMap(now, (at) =>
            Effect.sync(() =>
              session.transcript.askedPersi(command.delegationId, command.text, at),
            ),
          ).pipe(
            Effect.andThen(Effect.forkIn(askPercy(command.delegationId, command.text), scope)),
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
        // After an interrupt GPT-Live's output is dropped until it goes quiet
        // (`onModelOutput`); its text, which ElevenLabs would speak, too.
        let squelched = false;
        if (
          event.type === "session.output_audio.delta" ||
          event.type === "session.output_transcript.delta"
        ) {
          const output = onModelOutput(relay.downlink, at);
          relay.downlink = output.state;
          squelched = output.squelched;
        }
        // The transcript gets the raw words with their ids; it joins and dedups them.
        if (event.type === "session.input_transcript.delta" && typeof event.delta === "string") {
          session.transcript.heard(event.event_id, event.delta, at);
        } else if (
          event.type === "session.output_transcript.delta" &&
          typeof event.delta === "string"
        ) {
          session.transcript.said(event.event_id, event.delta, at, squelched);
        }
        yield* transcriptProgress;
        if (event.type === "session.output_audio.delta") {
          const delta = event.delta;
          if (typeof delta !== "string") return;
          if (out === null) {
            if (!squelched) yield* offerAnswerAudio(session, delta);
            return;
          }
          relay.lastActivityAt = at;
          return yield* stepVoiceOut(session, (voice) => voice.gptAudio(delta, at, squelched));
        }
        if (
          out !== null &&
          event.type === "session.output_transcript.delta" &&
          typeof event.delta === "string"
        ) {
          const delta = event.delta;
          yield* stepVoiceOut(session, (voice) => voice.gptText(delta, at, squelched));
        }
        if (event.type === "session.input_transcript.delta" && typeof event.delta === "string") {
          const text = event.delta.trim();
          if (text !== "") {
            yield* stepVoiceOut(session, (voice) => voice.personSpoke());
            // The answer the phone was sent is still playing: the driver spoke
            // over it, whether or not the phone noticed (1886 AC-06).
            const playing = relay.downlink.playoutEndsAt > at;
            const step = onHeard(relay.downlink);
            relay.downlink = step.state;
            const interrupts = step.speechStarted && playing;
            if (interrupts) yield* interruptAnswer(session, at);
            if (relay.attached) {
              if (step.speechStarted) yield* Queue.offer(session.downlink, { speechStarted: {} });
              if (interrupts) yield* Queue.offer(session.downlink, { interrupted: {} });
              yield* Queue.offer(session.downlink, { heard: { text: text.slice(0, 2_000) } });
            }
            relay.lastActivityAt = at;
          }
        }
        yield* offer({ type: "event", event, at });
      });

    // ElevenLabs speaks the answers (1705 AC-03). The speaker's events come
    // through one queue, tagged with the voice's epoch when they happened; a
    // tick runs the voice's deadlines.
    if (session.elevenLabs !== null) {
      type VoiceStep = (voice: VoiceOut) => ReadonlyArray<VoiceOutAction>;
      const steps = yield* Queue.unbounded<VoiceStep>();
      const voice = makeVoiceOut();
      const send = (step: VoiceStep) => void Queue.offerUnsafe(steps, step);
      const speaker = makeElevenLabsSpeaker(session.elevenLabs, {
        audio: (pcm, answer) => {
          const from = voice.epoch();
          const base64 = toBase64(pcm);
          send((next) => next.elAudio(base64, answer, from));
        },
        requested: (answer) => {
          const from = voice.epoch();
          send((next) => next.elRequested(answer, from));
        },
        drained: (answer, pushes) => {
          const from = voice.epoch();
          send((next) => next.elDrained(answer, pushes, from));
        },
        idle: () => undefined,
        failed: (reason, fatal) => {
          const from = voice.epoch();
          send((next) => next.elFailed(reason, fatal, from));
        },
      });
      relay.voiceOut = { speaker, voice, lock: yield* Semaphore.make(1) };
      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => speaker.close()),
      );
      yield* fork(
        Effect.forever(Effect.flatMap(Queue.take(steps), (step) => stepVoiceOut(session, step))),
      );
      yield* fork(
        Effect.forever(
          Effect.andThen(
            Effect.sleep(VOICE_TICK_MS),
            Effect.flatMap(now, (at) => stepVoiceOut(session, (next) => next.tick(at))),
          ),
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
          const step = stepLiveConversation(
            yield* Ref.get(session.conversation),
            next,
            deps.correct,
          );
          yield* Ref.set(session.conversation, step.state);
          if (next.type === "percy") {
            const dropped = step.commands.find((command) => command.type === "dropped");
            if (dropped === undefined) {
              session.transcript.persiOutcome(next.delegationId, next.outcome, next.at);
            } else if (dropped.why === "superseded") {
              session.transcript.persiOutcome(
                next.delegationId,
                { kind: "superseded", was: next.outcome.kind },
                next.at,
              );
            }
          }
          for (const command of step.commands) yield* run(command);
          yield* transcriptProgress;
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
