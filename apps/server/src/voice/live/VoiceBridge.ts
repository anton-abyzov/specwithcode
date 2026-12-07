/**
 * Voice for Persi on this machine (1690 AC-02, AC-03): the service behind the
 * `voice.*` conversation calls.
 *
 * - Built-in engine (the phone hears and speaks): `ask` queues the words in
 *   Persi's chat, `reply` reads the answer back.
 * - GPT-Live (D-08): `liveStart` opens the GPT-Live WebSocket on the owner's
 *   own voice key; the phone streams its microphone up with `liveSend` and
 *   hears the model on `liveStream`. Each request the voice model delegates
 *   goes to Persi and the result is spoken into the session; results for a
 *   request the person corrected are dropped (`liveConversation.ts`). One
 *   session runs per phone (`liveSession.ts`).
 *
 * Inert by default: nothing runs at boot. A live session starts only from
 * `liveStart`, only with a saved voice key and time granted by the spend store
 * (`VoiceSpend.ts`), and every refusal comes before any call to OpenAI.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - request ids hash the device key with node:crypto.
import * as NodeCrypto from "node:crypto";
import type {
  VoiceAskInput,
  VoiceAskResult,
  VoiceConverseError,
  VoiceLiveDownlink,
  VoiceLiveEndResult,
  VoiceLiveSendInput,
  VoiceLiveSendResult,
  VoiceLiveStartInput,
  VoiceLiveStartResult,
  VoiceReplyInput,
  VoiceReplyResult,
  VoiceStatus,
  VoiceUpdatePreferencesInput,
} from "@specweave-studio/contracts";
import { teamRulesProviderAllowed } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { VoiceOnlyCaller } from "../../auth/voiceOnlyCaller.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ServiceUpdateHold from "../../serviceUpdate/ServiceUpdateHold.ts";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";
import { GptLive, type GptLiveConnection, type GptLiveHistoryTurn } from "./gptLivePort.ts";
import { liveInstructions } from "./instructions.ts";
import { VoiceLiveBudget } from "./liveBudget.ts";
import { endedDownlink } from "./liveRelay.ts";
import {
  endLiveSession,
  makeLiveSession,
  receiveUplink,
  LIMIT_MARGIN_MS,
  runLiveSession,
  stopLiveSession,
  subscribeDownlink,
  type LiveSession,
} from "./liveSession.ts";
import { findPercy, observePercy, percyState, sendToPercy } from "./percyLink.ts";
import { VoiceKeyStore } from "./VoiceKeyStore.ts";
import { voiceRefusal } from "./voiceRefusal.ts";

/** Earlier turns a reopened session is given, per phone. */
const HISTORY_TURNS = 12;
const ENDED_KEPT = 32;

export interface VoiceBridgeShape {
  readonly ask: (
    device: string,
    input: VoiceAskInput,
  ) => Effect.Effect<VoiceAskResult, VoiceConverseError>;
  readonly reply: (
    device: string,
    input: VoiceReplyInput,
  ) => Effect.Effect<VoiceReplyResult, VoiceConverseError>;
  readonly liveStart: (
    device: string,
    input: VoiceLiveStartInput,
  ) => Effect.Effect<VoiceLiveStartResult, VoiceConverseError>;
  /** The session's downlink; a newer subscription for the same session ends this one. */
  readonly liveStream: (
    device: string,
    sessionId: string,
  ) => Stream.Stream<VoiceLiveDownlink, VoiceConverseError>;
  readonly liveSend: (
    device: string,
    input: VoiceLiveSendInput,
  ) => Effect.Effect<VoiceLiveSendResult, VoiceConverseError>;
  readonly liveEnd: (
    device: string,
    sessionId: string,
  ) => Effect.Effect<VoiceLiveEndResult, VoiceConverseError>;
  readonly status: Effect.Effect<VoiceStatus>;
  /** The owner's locked-phone switch, as the spend store holds it now (off when unreadable). */
  readonly lockedPhoneVoice: Effect.Effect<boolean>;
  readonly setLiveKey: (key: string) => Effect.Effect<VoiceStatus>;
  readonly clearLiveKey: Effect.Effect<VoiceStatus>;
  readonly updatePreferences: (
    patch: VoiceUpdatePreferencesInput,
  ) => Effect.Effect<VoiceStatus, VoiceConverseError>;
}

export class VoiceBridge extends Context.Service<VoiceBridge, VoiceBridgeShape>()(
  "specweave-studio/voice/live/VoiceBridge",
) {}

/** A request id names its phone, so one phone never reads another's answers. */
const deviceTag = (device: string) =>
  NodeCrypto.createHash("sha256").update(device, "utf8").digest("hex").slice(0, 16);

const make = Effect.gen(function* () {
  const services = yield* Effect.context<
    | ThreadManagementService
    | ProjectStore.ProjectStoreV2
    | GptLive
    | VoiceLiveBudget
    | VoiceKeyStore
  >();
  const gptLive = yield* GptLive;
  const budget = yield* VoiceLiveBudget;
  const keys = yield* VoiceKeyStore;
  const bridgeScope = yield* Effect.scope;
  const starting = yield* Semaphore.make(1);
  /**
   * Admission into `live` and the locked-phone switch going off take turns
   * (1690): a start is either live before the switch changes, and the sweep
   * ends it, or sees the switch off and never goes live.
   */
  const admission = yield* Semaphore.make(1);
  /** Locked-phone starts still connecting; the switch going off cancels them. */
  const pendingLocked = new Set<AbortController>();
  const live = new Map<string, LiveSession>();
  const ended = new Map<string, { readonly device: string; readonly result: VoiceLiveEndResult }>();
  const history = new Map<string, ReadonlyArray<GptLiveHistoryTurn>>();

  const withServices = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | ThreadManagementService
      | ProjectStore.ProjectStoreV2
      | GptLive
      | VoiceLiveBudget
      | VoiceKeyStore
    >,
  ) => Effect.provideContext(effect, services);

  const remember = (device: string, turn: GptLiveHistoryTurn) => {
    history.set(device, [...(history.get(device) ?? []), turn].slice(-HISTORY_TURNS));
  };

  const keepEnded = (sessionId: string, device: string, result: VoiceLiveEndResult) => {
    ended.set(sessionId, { device, result });
    if (ended.size > ENDED_KEPT) {
      const oldest = ended.keys().next();
      if (oldest.done !== true) ended.delete(oldest.value);
    }
  };

  // ---------------------------------------------------------------- built-in

  const ask: VoiceBridgeShape["ask"] = (device, input) =>
    withServices(
      Effect.gen(function* () {
        const percy = yield* findPercy;
        const key = `${deviceTag(device)}:${input.utteranceId}`;
        const sent = yield* sendToPercy(percy, {
          key,
          text: input.text,
          surface: input.surface,
        });
        return { requestId: `voice:${key}`, delivery: sent.delivery };
      }),
    );

  const reply: VoiceBridgeShape["reply"] = (device, input) =>
    withServices(
      Effect.gen(function* () {
        const prefix = `voice:${deviceTag(device)}:`;
        if (!input.requestId.startsWith(prefix)) return yield* voiceRefusal("not-found");
        const percy = yield* findPercy;
        return yield* observePercy(percy, {
          key: input.requestId.slice("voice:".length),
          waitMs: input.waitMs,
        });
      }),
    );

  // ---------------------------------------------------------------- status

  const status: VoiceBridgeShape["status"] = withServices(
    Effect.gen(function* () {
      const liveKeySaved = (yield* keys.get) !== null;
      const snapshot = yield* budget.snapshot;
      const percy = yield* percyState;
      const ruled = !teamRulesProviderAllowed(yield* currentTeamRules, "openaiLive");
      const unavailable = ruled
        ? "team-rules"
        : !budget.available
          ? "live-unavailable"
          : !liveKeySaved
            ? "no-live-key"
            : percy !== "ready"
              ? `percy-${percy}`
              : null;
      return {
        liveKeySaved,
        liveAvailable: unavailable === null,
        ...(unavailable === null ? {} : { unavailable }),
        monthlySpentUsd: snapshot.monthlySpentUsd,
        monthlyCapUsd: snapshot.preferences.monthlyCapUsd,
        sessionLimitMinutes: snapshot.preferences.sessionLimitMinutes,
        lockedPhoneVoice: snapshot.preferences.lockedPhoneVoice,
        percy,
      } satisfies VoiceStatus;
    }),
  );

  // ---------------------------------------------------------------- live

  const startResult = (session: LiveSession, now: number): VoiceLiveStartResult => {
    const endsAt = session.startedAt + session.grantedSeconds * 1000;
    return {
      sessionId: session.sessionId,
      secondsLeft: Math.max(0, Math.floor((endsAt - now) / 1000)),
      nextSeq: session.relay.uplink.nextSeq,
      endsAt: DateTime.formatIso(DateTime.makeUnsafe(endsAt)),
      monthlySpentUsd: session.monthlySpentUsd,
      monthlyCapUsd: session.monthlyCapUsd,
    };
  };

  const liveStart: VoiceBridgeShape["liveStart"] = (device, input) =>
    starting.withPermits(1)(
      withServices(
        Effect.gen(function* () {
          if (!teamRulesProviderAllowed(yield* currentTeamRules, "openaiLive")) {
            return yield* voiceRefusal("team-rules");
          }
          if (yield* (yield* ServiceUpdateHold.optional).isHeld) {
            return yield* voiceRefusal("update-hold", { live: true });
          }
          const percy = yield* findPercy;
          const key = yield* keys.get;
          if (key === null) return yield* voiceRefusal("no-live-key");
          const previous = live.get(device);
          // A retried start for the same turn gets the session already open.
          if (previous !== undefined && previous.turnId === input.turnId) {
            yield* markLockedPhone(previous);
            return startResult(previous, yield* Clock.currentTimeMillis);
          }
          if (previous !== undefined) yield* endLiveSession(previous, "phone");

          const surface = input.surface ?? "phone";
          // From the reservation on, nothing stops halfway (the phone dropping
          // or cancelling the call): the start either fails with the scope
          // closed and the reservation committed, or leaves a session in `live`
          // with its limit, idle and grace timers running, which a retry with
          // the same turn picks up. The wait is bounded by the 20 s start limit.
          const voiceOnly = yield* VoiceOnlyCaller;
          // A locked phone's start is cancellable from here on, before the spend
          // write: the switch going off aborts it, and an aborted start never
          // opens a socket, or closes the one it has mid-handshake.
          const cancel = voiceOnly ? new AbortController() : null;
          if (cancel !== null) pendingLocked.add(cancel);
          return yield* Effect.uninterruptible(
            Effect.gen(function* () {
              // The deadline counts from here, before the spend write and the connect.
              const startedAt = yield* Clock.currentTimeMillis;
              const reservation = yield* budget.reserve;
              const scope = yield* Scope.fork(bridgeScope);
              const deadline = startedAt + reservation.grantedSeconds * 1000 - LIMIT_MARGIN_MS;
              const socket = {
                launchedAt: startedAt,
                created: false,
                closedAt: null as number | null,
                running: false,
              };
              // Nothing went live: the socket closes and the reservation is released,
              // charged from the socket's creation to its close, if it had one.
              const abandon = Effect.gen(function* () {
                yield* Scope.close(scope, Exit.void);
                const closedAt = socket.closedAt ?? (yield* Clock.currentTimeMillis);
                yield* budget.commit(reservation.id, {
                  usage: null,
                  final: !socket.created,
                  wallSeconds: socket.created
                    ? Math.max(0, (closedAt - socket.launchedAt) / 1000)
                    : 0,
                });
              });
              const switchedOff = Effect.gen(function* () {
                if (cancel === null) return false;
                return cancel.signal.aborted || !(yield* lockedPhoneVoice);
              });
              // Launched only in the switch change's turn: off now, nothing opens.
              if (yield* admission.withPermits(1)(switchedOff)) {
                yield* abandon;
                return yield* voiceRefusal("live-unavailable");
              }
              socket.launchedAt = yield* Clock.currentTimeMillis;
              const opened = yield* gptLive
                .connect({
                  key,
                  session: {
                    instructions: liveInstructions(surface),
                    history: history.get(device) ?? [],
                  },
                  ...(cancel === null ? {} : { cancel: cancel.signal }),
                  onSocket: () => void (socket.created = true),
                })
                .pipe(Scope.provide(scope), Effect.exit);
              if (Exit.isFailure(opened)) {
                const cancelled = cancel?.signal.aborted === true;
                // A failed connect opened nothing billable, unless the switch cut it.
                if (!cancelled) socket.created = false;
                yield* abandon;
                return yield* voiceRefusal(cancelled ? "live-unavailable" : "upstream");
              }
              // Drops the socket at once and notes when, for the charge.
              const connection: GptLiveConnection = {
                ...opened.value,
                close: Effect.gen(function* () {
                  socket.closedAt ??= yield* Clock.currentTimeMillis;
                  yield* opened.value.close;
                }),
              };
              // The hard stop, armed as soon as the socket exists: a stalled spend
              // write or admission below never holds it open past the grant. Once
              // the session runs, its own limit timer takes over.
              yield* Effect.forkIn(
                Effect.flatMap(Clock.currentTimeMillis, (at) =>
                  Effect.sleep(Math.max(0, deadline - at)),
                ).pipe(
                  Effect.andThen(
                    Effect.suspend(() => (socket.running ? Effect.void : connection.close)),
                  ),
                ),
                scope,
              );
              yield* budget.opened(reservation.id, connection.sessionId);
              const admitted = yield* admission.withPermits(1)(
                Effect.gen(function* () {
                  // Checked again in the switch change's turn.
                  if (yield* switchedOff) return null;
                  const session = yield* makeLiveSession({
                    device,
                    turnId: input.turnId,
                    startedAt,
                    reservation,
                    scope,
                    connection,
                    closedAt: () => socket.closedAt,
                  });
                  if (voiceOnly) session.relay.lockedPhone = true;
                  live.set(device, session);
                  return session;
                }),
              );
              if (admitted === null) {
                yield* connection.close;
                yield* abandon;
                return yield* voiceRefusal("live-unavailable");
              }
              const session = admitted;
              socket.running = true;
              yield* runLiveSession(session, {
                surface,
                percy,
                reservation,
                budget,
                withServices,
                remember: (turn) => remember(device, turn),
                onFinished: (result) => {
                  if (live.get(device) === session) live.delete(device);
                  keepEnded(session.sessionId, device, result);
                },
              });
              yield* Effect.logInfo("voice.live.started", {
                surface,
                grantedSeconds: reservation.grantedSeconds,
              });
              return startResult(session, startedAt);
            }),
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (cancel !== null) pendingLocked.delete(cancel);
              }),
            ),
          );
        }),
      ),
    );

  /**
   * Notes that a locked phone's voice login (1690 AC-02) reached this session,
   * so turning locked-phone voice off ends it at once.
   */
  const markLockedPhone = (session: LiveSession) =>
    Effect.map(VoiceOnlyCaller, (voiceOnly) => {
      if (voiceOnly) session.relay.lockedPhone = true;
    });

  /** This phone's open session with that id, if any. */
  const ownSession = (device: string, sessionId: string) => {
    const session = live.get(device);
    return session !== undefined && session.sessionId === sessionId ? session : undefined;
  };

  const liveStream: VoiceBridgeShape["liveStream"] = (device, sessionId) =>
    Stream.unwrap(
      Effect.suspend(() => {
        const session = ownSession(device, sessionId);
        if (session !== undefined) {
          return Effect.andThen(markLockedPhone(session), subscribeDownlink(session));
        }
        // A phone coming back after the end still learns how it ended.
        const done = ended.get(sessionId);
        if (done !== undefined && done.device === device) {
          return Effect.succeed(Stream.make(endedDownlink(done.result.endedBy)));
        }
        return Effect.fail(voiceRefusal("not-found"));
      }),
    );

  const liveSend: VoiceBridgeShape["liveSend"] = (device, input) =>
    Effect.suspend(() => {
      const session = ownSession(device, input.sessionId);
      return session === undefined
        ? Effect.fail(voiceRefusal("not-found"))
        : Effect.andThen(markLockedPhone(session), receiveUplink(session, input.messages));
    });

  const liveEnd: VoiceBridgeShape["liveEnd"] = (device, sessionId) =>
    Effect.gen(function* () {
      const active = ownSession(device, sessionId);
      if (active !== undefined) return yield* endLiveSession(active, "phone");
      const done = ended.get(sessionId);
      if (done !== undefined && done.device === device) return done.result;
      return yield* voiceRefusal("not-found");
    });

  const lockedPhoneVoice: VoiceBridgeShape["lockedPhoneVoice"] = Effect.map(
    budget.snapshot,
    (snapshot) => snapshot.preferences.lockedPhoneVoice,
  );

  const setLiveKey: VoiceBridgeShape["setLiveKey"] = (key) => Effect.andThen(keys.set(key), status);

  const clearLiveKey: VoiceBridgeShape["clearLiveKey"] = Effect.andThen(keys.clear, status);

  /**
   * Turning locked-phone voice off (1690 AC-02, D-09) ends every live session
   * a locked phone reached, now: the WebSocket is dropped and the phone's
   * stream gets `ended`. New calls from those logins are refused in `rpc.ts`.
   */
  const endLockedPhoneSessions = Effect.suspend(() =>
    Effect.forEach(
      [...live.values()].filter((session) => session.relay.lockedPhone),
      (session) => stopLiveSession(session, "locked-phone-off"),
      { discard: true, concurrency: "unbounded" },
    ),
  );

  /** Starts still connecting are cancelled too: their socket closes and nothing goes live. */
  const cancelLockedPhoneStarts = Effect.sync(() => {
    for (const cancel of pendingLocked) cancel.abort();
  });

  const updatePreferences: VoiceBridgeShape["updatePreferences"] = (patch) =>
    Effect.gen(function* () {
      // Saved in admission's turn: a start is live by now, and swept, or sees it off.
      const saved = yield* admission.withPermits(1)(
        Effect.tap(budget.updatePreferences(patch), (saved) =>
          saved.lockedPhoneVoice ? Effect.void : cancelLockedPhoneStarts,
        ),
      );
      if (!saved.lockedPhoneVoice) yield* endLockedPhoneSessions;
      return yield* status;
    });

  return VoiceBridge.of({
    ask,
    reply,
    liveStart,
    liveStream,
    liveSend,
    liveEnd,
    status,
    lockedPhoneVoice,
    setLiveKey,
    clearLiveKey,
    updatePreferences,
  });
});

export const layer = Layer.effect(VoiceBridge, make);
