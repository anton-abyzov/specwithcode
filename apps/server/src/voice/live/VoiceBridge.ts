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
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { VoiceOnlyCaller } from "../../auth/voiceOnlyCaller.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ServiceUpdateHold from "../../serviceUpdate/ServiceUpdateHold.ts";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";
import { GptLive, type GptLiveConnection, type GptLiveHistoryTurn } from "./gptLivePort.ts";
import { ServerConfig } from "../../config.ts";
import { readWatchCorrector, watchCorrector } from "./watchVocabulary.ts";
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
  type EndedBy,
  type LiveSession,
} from "./liveSession.ts";
import { gptLiveVoices, LiveVoices, resolveLiveVoice } from "./liveVoices.ts";
import { findPercy, observePercy, percyState, sendToPercy } from "./percyLink.ts";
import { VoiceKeyStore } from "./VoiceKeyStore.ts";
import { VoiceTranscripts } from "./VoiceTranscripts.ts";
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

/**
 * One start's socket, from the start's first step to its end (1690): the one
 * owner every cutoff goes through. `closeSocket` is synchronous and
 * idempotent; the first cutoff's reason wins.
 */
interface LiveStartRecord {
  readonly lockedPhone: boolean;
  readonly abort: AbortController;
  /** The first cutoff, if any. */
  cutBy: EndedBy | null;
  socketCreatedAt: number | null;
  socketClosedAt: number | null;
  readonly socketCreated: () => void;
  readonly now: () => number;
  /** Set when admitted; from then the session's own stop runs the cutoffs. */
  session: LiveSession | null;
}

const makeLiveStartRecord = (clock: Clock.Clock, lockedPhone: boolean): LiveStartRecord => {
  const record: LiveStartRecord = {
    lockedPhone,
    abort: new AbortController(),
    cutBy: null,
    socketCreatedAt: null,
    socketClosedAt: null,
    socketCreated: () => {
      record.socketCreatedAt ??= clock.currentTimeMillisUnsafe();
    },
    now: () => clock.currentTimeMillisUnsafe(),
    session: null,
  };
  return record;
};

/** Drops the socket now, at any stage, and notes when; never waits on anything. */
const closeSocket = (record: LiveStartRecord, by: EndedBy) => {
  record.cutBy ??= by;
  if (record.socketCreatedAt !== null) record.socketClosedAt ??= record.now();
  record.abort.abort();
};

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
  /** Absent in tests that do not need it: GPT-Live's voices only (1705). */
  const liveVoices = Option.getOrNull(yield* Effect.serviceOption(LiveVoices));
  /** Absent in tests that do not need it: no transcript is saved (1795 AC-06). */
  const transcripts = Option.getOrNull(yield* Effect.serviceOption(VoiceTranscripts));
  const config = Option.getOrNull(yield* Effect.serviceOption(ServerConfig));
  const bridgeScope = yield* Effect.scope;
  const starting = yield* Semaphore.make(1);
  /**
   * Admission into `live` and the locked-phone switch going off take turns
   * (1690): a start is either live before the switch changes, and the sweep
   * ends it, or sees the switch off and never goes live.
   */
  const admission = yield* Semaphore.make(1);
  /**
   * Every start from its first step until it is live or refused: what the
   * switch-off sweep reaches before admission (1690). Live sessions are in
   * `live`; a start stays here until its call returns, so a sweep never
   * misses one in between.
   */
  const starts = new Set<LiveStartRecord>();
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
        voices: liveVoices === null ? gptLiveVoices : yield* liveVoices.list,
        // The same key test `voice.transcribe` makes (1886).
        transcribeAvailable: liveVoices !== null && (yield* liveVoices.elevenLabsKey) !== null,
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
      voice: session.voice,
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
          // Dropped at once (1886 AC-07): waiting for OpenAI to confirm the close
          // held the new start for up to 15 s.
          if (previous !== undefined) {
            yield* previous.relay.stop === null
              ? endLiveSession(previous, "phone")
              : stopLiveSession(previous, "phone");
          }

          const surface = input.surface ?? "phone";
          const elevenLabsKey = liveVoices === null ? null : yield* liveVoices.elevenLabsKey;
          // Only a voice the account still lists: a deleted or made-up id starts in the default.
          const offered =
            liveVoices === null || elevenLabsKey === null || !input.voice?.startsWith("elevenlabs:")
              ? new Set<string>()
              : new Set(
                  (yield* liveVoices.list).flatMap((listed) =>
                    listed.provider === "elevenLabs" ? [listed.id.slice("elevenlabs:".length)] : [],
                  ),
                );
          const voice = resolveLiveVoice(input.voice, offered);
          const correct =
            surface !== "watch"
              ? undefined
              : config === null
                ? watchCorrector([])
                : yield* Effect.promise(() => readWatchCorrector(config.baseDir));
          // From the reservation on, nothing stops halfway (the phone dropping
          // or cancelling the call): the start either fails with the scope
          // closed and the reservation committed, or leaves a session in `live`
          // with its limit, idle and grace timers running, which a retry with
          // the same turn picks up. The wait is bounded by the 20 s start limit.
          //
          // One record owns the session's socket from the first step (1690):
          // every cutoff (the switch, the deadline, and once live, idle, grace
          // and the phone) closes it through the record's one closer, at once.
          const record = makeLiveStartRecord(yield* Clock.Clock, yield* VoiceOnlyCaller);
          starts.add(record);
          return yield* Effect.uninterruptible(
            Effect.gen(function* () {
              // The deadline counts from here, before the spend write and the connect.
              const startedAt = yield* Clock.currentTimeMillis;
              const reservation = yield* budget.reserve;
              const scope = yield* Scope.fork(bridgeScope);
              const deadline = startedAt + reservation.grantedSeconds * 1000 - LIMIT_MARGIN_MS;
              // Armed before any socket exists and kept through the handshake,
              // the spend write and admission; a live session ends as its limit.
              yield* Effect.forkIn(
                Effect.flatMap(Clock.currentTimeMillis, (at) =>
                  Effect.sleep(Math.max(0, deadline - at)),
                ).pipe(Effect.andThen(cutOff(record, reservation.limitedBy))),
                scope,
              );
              // Nothing went live: the socket closes and the reservation is released,
              // charged from the socket's creation to its close, if it had one.
              const abandon = Effect.gen(function* () {
                closeSocket(record, "error");
                yield* Scope.close(scope, Exit.void);
                const charged = record.socketCreatedAt;
                yield* budget.commit(reservation.id, {
                  usage: null,
                  final: charged === null,
                  wallSeconds:
                    charged === null
                      ? 0
                      : Math.max(0, ((record.socketClosedAt ?? charged) - charged) / 1000),
                });
              });
              // A start cut before it went live; the month's limit says so.
              const refused = (by: EndedBy | null) =>
                voiceRefusal(by === "monthly-cap" ? "monthly-cap" : "live-unavailable");
              // Launched only in the switch change's turn, and only with time left.
              const cutBeforeOpen = yield* admission.withPermits(1)(
                Effect.gen(function* () {
                  if (yield* switchedOff(record)) return "locked-phone-off" as const;
                  if ((yield* Clock.currentTimeMillis) >= deadline) return reservation.limitedBy;
                  return record.cutBy;
                }),
              );
              if (cutBeforeOpen !== null) {
                closeSocket(record, cutBeforeOpen);
                yield* abandon;
                return yield* refused(cutBeforeOpen);
              }
              const opened = yield* gptLive
                .connect({
                  key,
                  session: {
                    instructions: liveInstructions(surface),
                    history: history.get(device) ?? [],
                    voice: voice.gptVoice,
                  },
                  // The record's closer: drops the socket at any stage, even after
                  // OpenAI acknowledged it and before admission.
                  cancel: record.abort.signal,
                  onSocket: () => record.socketCreated(),
                })
                .pipe(Scope.provide(scope), Effect.exit);
              if (Exit.isFailure(opened)) {
                const cut = record.cutBy;
                // A failed connect opened nothing billable, unless a cutoff closed it.
                if (cut === null) record.socketCreatedAt = null;
                yield* abandon;
                return yield* cut === null ? voiceRefusal("upstream") : refused(cut);
              }
              // Dropped through the record's closer, which notes when, for the charge.
              const connection: GptLiveConnection = {
                ...opened.value,
                close: Effect.andThen(
                  Effect.sync(() => closeSocket(record, "error")),
                  opened.value.close,
                ),
              };
              yield* budget.opened(reservation.id, connection.sessionId);
              const admitted = yield* admission.withPermits(1)(
                Effect.gen(function* () {
                  // Checked again in the switch change's turn; any cutoff so far wins.
                  if (yield* switchedOff(record)) closeSocket(record, "locked-phone-off");
                  if (record.cutBy !== null) return null;
                  const session = yield* makeLiveSession({
                    device,
                    turnId: input.turnId,
                    voice: voice.id,
                    ownVoice: `gpt:${voice.gptVoice}`,
                    elevenLabs:
                      voice.elevenLabsVoiceId === null || elevenLabsKey === null
                        ? null
                        : {
                            apiKey: Redacted.value(elevenLabsKey),
                            voiceId: voice.elevenLabsVoiceId,
                            ...(liveVoices?.request === undefined
                              ? {}
                              : { request: liveVoices.request }),
                          },
                    startedAt,
                    reservation,
                    scope,
                    connection,
                    closedAt: () => record.socketClosedAt,
                    cutBy: () => record.cutBy,
                  });
                  if (record.lockedPhone) {
                    session.relay.lockedPhone = true;
                    session.relay.lockedAt = startedAt;
                  }
                  record.session = session;
                  live.set(device, session);
                  return session;
                }),
              );
              if (admitted === null) {
                yield* abandon;
                return yield* refused(record.cutBy);
              }
              const session = admitted;
              yield* runLiveSession(session, {
                ...(correct ? { correct } : {}),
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
                ...(transcripts === null ? {} : { transcripts }),
              });
              // A cutoff between admission and here (the switch, the deadline) has
              // already ended it: the phone hears the refusal, not a dead session.
              if (session.relay.finished) {
                return yield* refused(yield* Ref.get(session.endedBy));
              }
              yield* Effect.logInfo("voice.live.started", {
                surface,
                voice: voice.elevenLabsVoiceId === null ? voice.id : "elevenlabs",
                grantedSeconds: reservation.grantedSeconds,
              });
              return startResult(session, startedAt);
            }),
          ).pipe(Effect.ensuring(Effect.sync(() => void starts.delete(record))));
        }),
      ),
    );

  /** A locked phone's start with the switch now off. */
  const switchedOff = (record: LiveStartRecord) =>
    Effect.gen(function* () {
      if (!record.lockedPhone) return false;
      return record.cutBy === "locked-phone-off" || !(yield* lockedPhoneVoice);
    });

  /**
   * A cutoff, whatever the stage: a live session is stopped (socket dropped,
   * then charged and ended, as one step nothing interrupts); before that the
   * socket is closed at once and the start sees it and is refused.
   */
  const cutOff = (record: LiveStartRecord, by: EndedBy) =>
    Effect.suspend(() =>
      record.session !== null && record.session.relay.stop !== null
        ? stopLiveSession(record.session, by).pipe(Effect.asVoid)
        : Effect.sync(() => closeSocket(record, by)),
    );

  /**
   * Notes that a locked phone's voice login (1690 AC-02) reached this session,
   * so turning locked-phone voice off ends it at once.
   */
  const markLockedPhone = (session: LiveSession) =>
    Effect.gen(function* () {
      if (session.relay.lockedPhone || !(yield* VoiceOnlyCaller)) return;
      // In the switch change's turn, checked again: marked before the switch goes
      // off, and swept, or refused (1690). Never called from inside admission.
      yield* admission.withPermits(1)(
        Effect.gen(function* () {
          if (!(yield* lockedPhoneVoice)) return yield* voiceRefusal("live-unavailable");
          session.relay.lockedPhone = true;
          // The transcript says when the phone locked, not that the whole call was locked.
          session.relay.lockedAt ??= yield* Clock.currentTimeMillis;
        }),
      );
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

  /**
   * Starts not yet live are cut too, at any stage (reserving, connecting,
   * acknowledged by OpenAI, writing the spend): their socket closes at once
   * and nothing goes live. Runs in admission's turn.
   */
  const cancelLockedPhoneStarts = Effect.sync(() => {
    for (const record of starts) {
      // Admitted but not yet running: its own stop is not set, so it is cut here
      // and stops as switched off as soon as it runs.
      if (record.lockedPhone && (record.session === null || record.session.relay.stop === null)) {
        closeSocket(record, "locked-phone-off");
      }
    }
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
