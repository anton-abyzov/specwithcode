/**
 * One live GPT-Live session on this machine (1690 AC-03, AC-04, D-08): the
 * phone's audio goes up the WebSocket the machine holds, the model's audio
 * comes back down `voice.liveStream`, and the conversation logic
 * (`liveConversation.ts`) sends each delegated request to Percy and speaks
 * the result. The bridge (`VoiceBridge.ts`) opens it and keeps the per-phone
 * maps; everything a session does after that is here.
 *
 * How a session ends, first reason wins (`endedBy`):
 * - `phone`: `voice.liveEnd`, an uplink `close`, a second start from the
 *   phone, or no downlink subscriber for `GRACE_MS` (a lost phone).
 * - `idle`: nothing heard, said or waited on for `IDLE_CLOSE_MS`. The
 *   WebSocket session has no idle timeout of its own, so the machine closes
 *   it; the next turn opens a new one with the text history.
 * - `session-limit` / `monthly-cap`: the spoken notice, then close once its
 *   words stop (at most 20 s after it was sent), then `ended` (T-06).
 * - `openai` / `error`: OpenAI closed it, or the socket dropped. A dropped
 *   primary WebSocket cannot be resumed (a new connection is a new session).
 */
import type {
  VoiceLiveDownlink,
  VoiceLiveEndResult,
  VoiceLiveSendResult,
  VoiceLiveUplink,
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
/** How long a live request may wait for Percy before it is reported as failed. */
const PERCY_LIVE_WAIT_MS = 10 * 60_000;
const PERCY_POLL_MS = 5_000;
/** After `session.close`, how long to wait for OpenAI's `session.closed`. */
const CLOSE_CONFIRM_MS = 15_000;

export const SESSION_LIMIT_NOTICE =
  "This voice session has reached its time limit. Persi is switching to the built-in voice.";
export const MONTHLY_CAP_NOTICE =
  "Persi's live voice has reached this month's spend limit. Switching to the built-in voice.";
const PERCY_UNREACHABLE_LINE = "Persi could not take that request. Try again on your phone.";
const PERCY_NO_ANSWER_LINE = "Persi finished without an answer.";

export type EndedBy = VoiceLiveEndResult["endedBy"];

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
}

export interface LiveSession {
  readonly device: string;
  readonly sessionId: string;
  readonly turnId: string;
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
  readonly startedAt: number;
  readonly reservation: VoiceLiveReservation;
  readonly scope: Scope.Closeable;
  readonly connection: GptLiveConnection;
}): Effect.Effect<LiveSession> =>
  Effect.gen(function* () {
    return {
      device: input.device,
      sessionId: input.connection.sessionId,
      turnId: input.turnId,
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
      },
      scope: input.scope,
      connection: input.connection,
    };
  });

const endAs = (session: LiveSession, by: EndedBy) =>
  Ref.update(session.endedBy, (current) => current ?? by);

/** Asks the session to end (said notice first, if any) and waits for its result. */
export const endLiveSession = (session: LiveSession, by: EndedBy) =>
  Effect.gen(function* () {
    yield* endAs(session, by);
    yield* Queue.offer(session.input, { type: "close", at: yield* Clock.currentTimeMillis });
    return yield* Deferred.await(session.done);
  });

/** Answer audio for the phone. Dropped while nobody listens or a slow phone is far behind. */
const offerAnswerAudio = (session: LiveSession, base64: string) =>
  Effect.gen(function* () {
    const relay = session.relay;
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
    }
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
    if (relay.grace !== null) {
      const grace = relay.grace;
      relay.grace = null;
      yield* Fiber.interrupt(grace);
    }
    relay.attached = true;
    const detached = Effect.suspend(() =>
      generation !== relay.subscriber || relay.finished
        ? Effect.void
        : Effect.gen(function* () {
            relay.attached = false;
            yield* dropQueuedAudio(session);
            relay.grace = yield* Effect.forkIn(
              Effect.sleep(GRACE_MS).pipe(
                Effect.andThen(
                  Effect.suspend(() =>
                    relay.attached ? Effect.void : endLiveSession(session, "phone"),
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

    const finish = (usage: GptLiveUsage | null) =>
      Effect.gen(function* () {
        if (relay.finished) return;
        relay.finished = true;
        const at = yield* now;
        const wallSeconds = Math.max(0, (at - session.startedAt) / 1000);
        const spentUsd = yield* deps.budget.commit(deps.reservation.id, {
          usage: usage ?? lastUsage,
          wallSeconds,
        });
        const endedBy = (yield* Ref.get(session.endedBy)) ?? "openai";
        const result = { spentUsd, endedBy };
        deps.onFinished(result);
        yield* Deferred.succeed(session.done, result);
        yield* Effect.logInfo("voice.live.ended", { endedBy, spentUsd });
        // The phone hears the last words (the limit notice) before `ended`.
        const wait = Math.min(ENDED_PLAYOUT_CAP_MS, Math.max(0, relay.downlink.playoutEndsAt - at));
        yield* Effect.forkDetach(
          Effect.sleep(wait).pipe(
            Effect.andThen(Queue.offer(session.downlink, endedDownlink(endedBy))),
            Effect.andThen(Queue.end(session.downlink)),
          ),
        );
        // Ends every timer and Percy wait, and closes the socket.
        yield* Effect.forkDetach(Scope.close(scope, Exit.void));
      });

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
        case "close-later":
          return fork(
            Effect.sleep(command.afterMs).pipe(
              Effect.andThen(now),
              Effect.flatMap((at) => offer({ type: "close", at })),
            ),
          );
        case "notice-check-later":
          return fork(
            Effect.sleep(command.afterMs).pipe(
              Effect.andThen(now),
              Effect.flatMap((at) => offer({ type: "notice-check", at })),
            ),
          );
        case "dropped":
          return Effect.logInfo("voice.result.dropped", { why: command.why });
        case "usage":
          lastUsage = command.usage;
          return deps.budget.meter(deps.reservation.id, command.usage).pipe(
            Effect.flatMap((verdict) =>
              verdict === "stop"
                ? Effect.andThen(
                    endAs(session, "monthly-cap"),
                    Effect.flatMap(now, (at) =>
                      offer({ type: "limit", notice: MONTHLY_CAP_NOTICE, at }),
                    ),
                  )
                : Effect.void,
            ),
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
        if (event.type === "session.output_audio.delta") {
          if (typeof event.delta === "string") yield* offerAnswerAudio(session, event.delta);
          return;
        }
        if (event.type === "session.input_transcript.delta" && typeof event.delta === "string") {
          const text = event.delta.trim();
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

    // The conversation: one input at a time, in order.
    yield* fork(
      Effect.forever(
        Effect.gen(function* () {
          const next = yield* Queue.take(session.input);
          if (next.type === "socket-ended") {
            if (!(yield* Ref.get(session.conversation)).open || relay.finished) return;
            yield* endAs(session, "error");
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

    // The hard limit: independent of usage events.
    yield* fork(
      Effect.sleep(session.grantedSeconds * 1000).pipe(
        Effect.andThen(endAs(session, "session-limit")),
        Effect.andThen(now),
        Effect.flatMap((at) => offer({ type: "limit", notice: SESSION_LIMIT_NOTICE, at })),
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
          yield* endAs(session, "idle");
          yield* offer({ type: "close", at: yield* now });
        }),
      ),
    );

    // A phone that never subscribes is gone after the grace window.
    relay.grace = yield* Effect.forkIn(
      Effect.sleep(GRACE_MS).pipe(
        Effect.andThen(
          Effect.suspend(() => (relay.attached ? Effect.void : endLiveSession(session, "phone"))),
        ),
        Effect.asVoid,
      ),
      scope,
    );
  });
