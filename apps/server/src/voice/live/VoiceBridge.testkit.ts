/** Fakes and helpers shared by the voice bridge tests (1690). */
import {
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type VoiceConverseError,
  type VoiceLiveDownlink,
  type VoiceLiveUplink,
} from "@specweave-studio/contracts";
import { assert, it } from "@effect/vitest";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { TeamRules, teamRulesOf } from "../../teamRules/TeamRules.ts";
import {
  GptLive,
  GptLiveError,
  type GptLiveClientEvent,
  type GptLiveServerEvent,
  type GptLiveShape,
} from "./gptLivePort.ts";
import { LiveVoices, type LiveVoicesShape } from "./liveVoices.ts";
import * as LiveBudget from "./liveBudget.ts";
import { layer as voiceBridgeLayer, type VoiceBridgeShape } from "./VoiceBridge.ts";
import { VoiceKeyStore, type VoiceKeyStoreShape } from "./VoiceKeyStore.ts";

export const KEY = "sk-test-voice-0000000000000000000000";
export const PHONE = "jkt:phone-key";
export const OTHER_PHONE = "jkt:other-key";
export const PERCY = ProjectId.make("project-percy");
export const PERCY_CHAT = ThreadId.make("thread-percy");
export const START = { turnId: "turn-000001", surface: "carplay" } as const;

export interface PercyRow {
  readonly projectId: ProjectId;
  readonly createdAt: string;
  readonly deletedAt: string | null;
  readonly workspaceSettings: { readonly kind: string; readonly coordinatorThreadId?: ThreadId };
}

export const percyRow: PercyRow = {
  projectId: PERCY,
  createdAt: "2026-11-01T00:00:00.000Z",
  deletedAt: null,
  workspaceSettings: { kind: "personal", coordinatorThreadId: PERCY_CHAT },
};

export const memoryKeys = (
  initial: string | null = null,
): VoiceKeyStoreShape & { value: () => string | null } => {
  let value = initial;
  return {
    get: Effect.sync(() => (value === null ? null : Redacted.make(value))),
    lookup: Effect.sync(() => (value === null ? null : Redacted.make(value))),
    set: (key) => Effect.sync(() => void (value = key)),
    clear: Effect.sync(() => void (value = null)),
    value: () => value,
  };
};

/** Fakes for the GPT-Live WebSocket, Persi's chat, the project list, the key and the spend store. */
export const makeHarness = (options: {
  readonly key?: string | null;
  readonly keys?: VoiceKeyStoreShape;
  readonly projects?: ReadonlyArray<PercyRow>;
  readonly budget?: "open" | "unavailable";
  /** A real spend store instead of the fake one (T-06). */
  readonly spendStore?: LiveBudget.VoiceLiveBudgetShape;
  readonly grantedSeconds?: number;
  readonly percyOff?: boolean;
  readonly openaiLiveAllowed?: boolean;
  readonly connect?: GptLiveShape["connect"];
  /** The stand-in store's locked-phone switch; off by default, as shipped. */
  readonly lockedPhoneVoice?: boolean;
  /** How long OpenAI takes to start a session. */
  readonly connectDelayMs?: number;
  /** A spend store whose commit waits on this, as a slow file write would. */
  readonly commitGate?: Deferred.Deferred<void>;
  /** A spend store whose open-session write waits on this. */
  readonly openedGate?: Deferred.Deferred<void>;
  readonly limitedBy?: "session-limit" | "monthly-cap";
  /** A spend store whose reservation takes this long, as behind a slow lock. */
  readonly reserveDelayMs?: number;
  /** The machine's voice list and ElevenLabs key (1705); absent: GPT-Live voices only. */
  readonly liveVoices?: LiveVoicesShape;
}) =>
  Effect.gen(function* () {
    const sent: Array<{
      readonly commandId: string;
      readonly messageId: string;
      readonly text: string;
      readonly mode: string;
      readonly createdBy: string;
      readonly creationSource: string;
      readonly spoken?: { readonly surface: string; readonly reply: string };
    }> = [];
    const messages: Array<OrchestrationV2ConversationMessage> = [];
    const runs: Array<OrchestrationV2Run> = [];
    const connects: Array<Parameters<GptLiveShape["connect"]>[0]> = [];
    const toOpenAi: Array<GptLiveClientEvent & { readonly socket: number }> = [];
    const sockets: Array<Queue.Queue<GptLiveServerEvent, Cause.Done>> = [];
    const closedSockets: Array<number> = [];
    const turnItems: Array<Record<string, unknown>> = [];
    const runtimeRequests: Array<Record<string, unknown>> = [];
    const commits: Array<{ readonly id: string; readonly wallSeconds: number }> = [];

    const keys = options.keys ?? memoryKeys(options.key === undefined ? KEY : options.key);

    const gptLive: GptLiveShape = {
      connect: (input) =>
        Effect.gen(function* () {
          connects.push(input);
          if (options.connect !== undefined) return yield* options.connect(input);
          const socket = connects.length;
          // As the real port does: the socket exists at once.
          input.onSocket?.();
          if (options.connectDelayMs !== undefined) {
            // The handshake is an uninterruptible acquire; only `cancel` closes it early.
            const handshake = yield* Deferred.make<void, GptLiveError>();
            yield* Effect.forkDetach(
              Effect.sleep(options.connectDelayMs).pipe(
                Effect.andThen(Deferred.succeed(handshake, undefined)),
              ),
            );
            const cancelled = () => {
              if (
                Deferred.doneUnsafe(handshake, Effect.fail(new GptLiveError({ reason: "refused" })))
              ) {
                closedSockets.push(socket);
              }
            };
            if (input.cancel?.aborted === true) cancelled();
            else input.cancel?.addEventListener("abort", cancelled, { once: true });
            yield* Effect.uninterruptible(Deferred.await(handshake));
          }
          const events = yield* Queue.unbounded<GptLiveServerEvent, Cause.Done>();
          sockets.push(events);
          // The real port closes the socket with the session's scope, or at once on `close`.
          let open = true;
          const close = Effect.suspend(() => {
            if (!open) return Effect.void;
            open = false;
            closedSockets.push(socket);
            return Queue.end(events).pipe(Effect.asVoid);
          });
          yield* Effect.addFinalizer(() => close);
          // As the real port does: the start's signal drops the socket after
          // `session.started` too, before or after admission.
          const dropped = () => {
            if (!open) return;
            open = false;
            closedSockets.push(socket);
            Queue.endUnsafe(events);
          };
          if (input.cancel?.aborted === true) dropped();
          else input.cancel?.addEventListener("abort", dropped, { once: true });
          return {
            sessionId: `live_session_${socket}`,
            events: Stream.fromQueue(events),
            send: (event: GptLiveClientEvent) =>
              Effect.sync(() => void toOpenAi.push({ ...event, socket })),
            close,
          };
        }),
    };

    const preferences: { current: LiveBudget.VoiceLivePreferences } = {
      current: {
        ...LiveBudget.DEFAULT_VOICE_LIVE_PREFERENCES,
        lockedPhoneVoice: options.lockedPhoneVoice ?? false,
      },
    };
    const budget: LiveBudget.VoiceLiveBudgetShape =
      options.spendStore !== undefined
        ? options.spendStore
        : options.budget === "unavailable"
          ? yield* Effect.provide(LiveBudget.VoiceLiveBudget, LiveBudget.layerUnavailable)
          : {
              available: true,
              snapshot: Effect.sync(() => ({
                preferences: preferences.current,
                monthlySpentUsd: 1.25,
              })),
              reserve: Effect.andThen(
                options.reserveDelayMs === undefined
                  ? Effect.void
                  : Effect.sleep(options.reserveDelayMs),
                Effect.sync(() => ({
                  id: `reservation-${commits.length + 1}`,
                  grantedSeconds: options.grantedSeconds ?? 1200,
                  monthlySpentUsd: 1.25,
                  monthlyCapUsd: 10,
                  limitedBy: options.limitedBy ?? "session-limit",
                })),
              ),
              opened: () =>
                options.openedGate === undefined ? Effect.void : Deferred.await(options.openedGate),
              meter: () => Effect.succeed("continue"),
              commit: (id, spend) =>
                Effect.andThen(
                  Effect.sync(() => void commits.push({ id, wallSeconds: spend.wallSeconds })),
                  Effect.as(
                    options.commitGate === undefined
                      ? Effect.void
                      : Deferred.await(options.commitGate),
                    0.05,
                  ),
                ),
              updatePreferences: (patch) =>
                Effect.sync(() => {
                  preferences.current = { ...preferences.current, ...patch };
                  return preferences.current;
                }),
            };
    const threads = {
      sendToThread: (input: {
        commandId: string;
        messageId: MessageId;
        text: string;
        mode: string;
        createdBy: string;
        creationSource: string;
        spoken?: { surface: string; reply: string };
      }) =>
        Effect.sync(() => {
          sent.push(input);
          const existing = messages.find((message) => message.id === input.messageId);
          if (existing !== undefined) {
            return {
              delivery: "started",
              run: runs.find((run) => run.id === existing.runId),
              message: existing,
            };
          }
          const run = {
            id: RunId.make(`run-${runs.length + 1}`),
            threadId: PERCY_CHAT,
            status: "running",
          } as OrchestrationV2Run;
          runs.push(run);
          const message = {
            id: input.messageId,
            runId: run.id,
            role: "user",
            text: input.text,
          } as OrchestrationV2ConversationMessage;
          messages.push(message);
          return { delivery: runs.length > 1 ? "queued" : "started", run, message };
        }),
      getProjectThreadRecords: (
        _key: unknown,
        fields: ReadonlyArray<string>,
        filter: {
          messageIds?: ReadonlyArray<string>;
          messageRunIds?: ReadonlyArray<string>;
          messageRoles?: ReadonlyArray<string>;
          runIds?: ReadonlyArray<string>;
          turnItemRunIds?: ReadonlyArray<string>;
        } = {},
      ) =>
        Effect.sync(() => ({
          messages: fields.includes("messages")
            ? messages.filter(
                (message) =>
                  (filter.messageIds === undefined || filter.messageIds.includes(message.id)) &&
                  (filter.messageRunIds === undefined ||
                    (message.runId !== null && filter.messageRunIds.includes(message.runId))) &&
                  (filter.messageRoles === undefined || filter.messageRoles.includes(message.role)),
              )
            : [],
          runs: runs.filter((run) => filter.runIds === undefined || filter.runIds.includes(run.id)),
          turnItems: turnItems.filter(
            (item) =>
              filter.turnItemRunIds === undefined ||
              filter.turnItemRunIds.includes(item.runId as string),
          ),
          runtimeRequests,
        })),
      waitForThread: (input: { runId: RunId; timeoutMs: number }) =>
        Effect.gen(function* () {
          const done = () => {
            const run = runs.find((candidate) => candidate.id === input.runId);
            return run !== undefined && (run.status === "completed" || run.status === "failed");
          };
          if (!done()) yield* Effect.sleep(input.timeoutMs);
          return {
            threadId: PERCY_CHAT,
            run: runs.find((candidate) => candidate.id === input.runId) ?? null,
            timedOut: !done(),
          };
        }),
    } as unknown as ThreadManagementService["Service"];

    const services = Layer.mergeAll(
      Layer.succeed(GptLive)(gptLive),
      Layer.succeed(LiveBudget.VoiceLiveBudget)(budget),
      Layer.succeed(VoiceKeyStore)(keys),
      options.liveVoices === undefined
        ? Layer.empty
        : Layer.succeed(LiveVoices)(options.liveVoices),
      Layer.succeed(ThreadManagementService)(threads),
      Layer.succeed(ProjectStore.ProjectStoreV2)({
        list: () => Effect.succeed(options.projects ?? [percyRow]),
      } as unknown as ProjectStore.ProjectStoreV2["Service"]),
      Layer.succeed(TeamRules)(
        teamRulesOf(
          options.openaiLiveAllowed === false
            ? {
                status: "active",
                rules: { version: 1, owner: "Example Team", ai: { providers: ["codex"] } },
                fingerprint: "f00d",
                warnings: [],
              }
            : { status: "none" },
        ),
      ),
      options.percyOff === true
        ? Layer.succeed(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({ aideEnabled: false }),
          } as unknown as ServerSettings.ServerSettingsService["Service"])
        : Layer.empty,
    );
    const layer = voiceBridgeLayer.pipe(Layer.provideMerge(services));

    /** Persi's run behind `messageId` waits on an approval card. */
    const percyAsksCard = (messageId: string) => {
      const runId = messages.find((candidate) => candidate.id === messageId)?.runId;
      assert.isDefined(runId);
      turnItems.push({ type: "approval_request", runId, requestId: "request-1" });
      runtimeRequests.push({ id: "request-1", status: "pending" });
    };

    /** Persi finishes the run behind `messageId` with `text`. */
    const percyAnswers = (
      messageId: string,
      text: string,
      status: "completed" | "waiting" = "completed",
    ) => {
      const message = messages.find((candidate) => candidate.id === messageId);
      const index = runs.findIndex((run) => run.id === message?.runId);
      assert.isAbove(index, -1, `no run for ${messageId}`);
      runs[index] = { ...runs[index], status } as OrchestrationV2Run;
      if (status === "completed") {
        messages.push({
          id: MessageId.make(`answer-${index}`),
          runId: runs[index]!.id,
          role: "assistant",
          text,
        } as OrchestrationV2ConversationMessage);
      }
    };

    return {
      layer,
      sent,
      connects,
      toOpenAi,
      /** OpenAI's side of the newest WebSocket. */
      openAi: () => sockets.at(-1)!,
      closedSockets,
      commits,
      /** What reached OpenAI on any socket. */
      openAiSent: () => [...toOpenAi],
      keys,
      percyAnswers,
      percyAsksCard,
    };
  });

export type Harness = Effect.Success<ReturnType<typeof makeHarness>>;

/** Lets forked fibers run, then moves the test clock. */
export const tick = (millis: number) =>
  Effect.gen(function* () {
    for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
    yield* TestClock.adjust(millis);
    for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
  });

export const refusal = <A>(exit: Exit.Exit<A, VoiceConverseError>) => {
  assert.isTrue(Exit.isFailure(exit));
  const error = Exit.isFailure(exit)
    ? Option.getOrUndefined(Exit.findErrorOption(exit))
    : undefined;
  assert.isDefined(error);
  return error!;
};

export let eventCounter = 0;
export const event = (body: Omit<GptLiveServerEvent, "event_id">): GptLiveServerEvent => ({
  ...body,
  event_id: `evt_${(eventCounter += 1)}`,
});

// ------------------------------------------------------------------ audio

/** One 20 ms frame: 480 samples of 24 kHz mono PCM16, 960 bytes. */
export const FRAME_SAMPLES = 480;
export const tone = (amplitude = 8_000): Uint8Array => {
  const bytes = new Uint8Array(FRAME_SAMPLES * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < FRAME_SAMPLES; index += 1) {
    const sample = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * index) / 24_000));
    view.setInt16(index * 2, sample, true);
  }
  return bytes;
};
export const silence = (): Uint8Array => new Uint8Array(FRAME_SAMPLES * 2);
export const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
export const audio = (seq: number, bytes: Uint8Array): VoiceLiveUplink => ({
  audio: { seq, pcm: base64(bytes) },
});

/** A phone listening on `voice.liveStream`; `heard` fills as the downlink arrives. */
export const listen = (bridge: VoiceBridgeShape, sessionId: string, device = PHONE) =>
  Effect.gen(function* () {
    const heard: Array<VoiceLiveDownlink> = [];
    const fiber = yield* Effect.forkChild(
      Stream.runForEach(bridge.liveStream(device, sessionId), (item) =>
        Effect.sync(() => void heard.push(item)),
      ),
    );
    yield* tick(0);
    return { heard, fiber };
  });

export const appended = (harness: Harness) =>
  harness.toOpenAi.filter((sent) => sent.type === "session.input_audio.append");
export const said = (harness: Harness) =>
  harness.toOpenAi.flatMap((sent) => (sent.type === "session.commentary.append" ? [sent] : []));

/** OpenAI confirms the close the bridge asked for. */
export const openAiCloses = (harness: Harness, usage?: Record<string, number>) =>
  Effect.andThen(
    Queue.offer(
      harness.openAi(),
      event({
        type: "session.closed",
        reason: "close_requested",
        ...(usage === undefined ? {} : { usage }),
      }),
    ),
    tick(0),
  );
