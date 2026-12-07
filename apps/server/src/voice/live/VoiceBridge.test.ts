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
import { assert, describe, expect, it } from "@effect/vitest";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { VoiceOnlyCaller } from "../../auth/voiceOnlyCaller.ts";
import { makeKeychainToken } from "../../cloudEnvironments/keychainToken.ts";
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
import * as LiveBudget from "./liveBudget.ts";
import { NEEDS_YOU_LINE } from "./liveConversation.ts";
import { GRACE_MS, LIMIT_MARGIN_MS } from "./liveSession.ts";
import { layer as voiceBridgeLayer, VoiceBridge, type VoiceBridgeShape } from "./VoiceBridge.ts";
import { makeVoiceKeyStore, VoiceKeyStore, type VoiceKeyStoreShape } from "./VoiceKeyStore.ts";
import { makeVoiceSpend, type VoiceSpendFile } from "./VoiceSpend.ts";

const KEY = "sk-test-voice-0000000000000000000000";
const PHONE = "jkt:phone-key";
const OTHER_PHONE = "jkt:other-key";
const PERCY = ProjectId.make("project-percy");
const PERCY_CHAT = ThreadId.make("thread-percy");
const START = { turnId: "turn-000001", surface: "carplay" } as const;

interface PercyRow {
  readonly projectId: ProjectId;
  readonly createdAt: string;
  readonly deletedAt: string | null;
  readonly workspaceSettings: { readonly kind: string; readonly coordinatorThreadId?: ThreadId };
}

const percyRow: PercyRow = {
  projectId: PERCY,
  createdAt: "2026-11-01T00:00:00.000Z",
  deletedAt: null,
  workspaceSettings: { kind: "personal", coordinatorThreadId: PERCY_CHAT },
};

const memoryKeys = (
  initial: string | null = null,
): VoiceKeyStoreShape & { value: () => string | null } => {
  let value = initial;
  return {
    get: Effect.sync(() => (value === null ? null : Redacted.make(value))),
    set: (key) => Effect.sync(() => void (value = key)),
    clear: Effect.sync(() => void (value = null)),
    value: () => value,
  };
};

/** Fakes for the GPT-Live WebSocket, Persi's chat, the project list, the key and the spend store. */
const makeHarness = (options: {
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
}) =>
  Effect.gen(function* () {
    const sent: Array<{
      readonly commandId: string;
      readonly messageId: string;
      readonly text: string;
      readonly mode: string;
      readonly createdBy: string;
      readonly creationSource: string;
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

type Harness = Effect.Success<ReturnType<typeof makeHarness>>;

/** Lets forked fibers run, then moves the test clock. */
const tick = (millis: number) =>
  Effect.gen(function* () {
    for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
    yield* TestClock.adjust(millis);
    for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
  });

const refusal = <A>(exit: Exit.Exit<A, VoiceConverseError>) => {
  assert.isTrue(Exit.isFailure(exit));
  const error = Exit.isFailure(exit)
    ? Option.getOrUndefined(Exit.findErrorOption(exit))
    : undefined;
  assert.isDefined(error);
  return error!;
};

let eventCounter = 0;
const event = (body: Omit<GptLiveServerEvent, "event_id">): GptLiveServerEvent => ({
  ...body,
  event_id: `evt_${(eventCounter += 1)}`,
});

// ------------------------------------------------------------------ audio

/** One 20 ms frame: 480 samples of 24 kHz mono PCM16, 960 bytes. */
const FRAME_SAMPLES = 480;
const tone = (amplitude = 8_000): Uint8Array => {
  const bytes = new Uint8Array(FRAME_SAMPLES * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < FRAME_SAMPLES; index += 1) {
    const sample = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * index) / 24_000));
    view.setInt16(index * 2, sample, true);
  }
  return bytes;
};
const silence = (): Uint8Array => new Uint8Array(FRAME_SAMPLES * 2);
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const audio = (seq: number, bytes: Uint8Array): VoiceLiveUplink => ({
  audio: { seq, pcm: base64(bytes) },
});

/** A phone listening on `voice.liveStream`; `heard` fills as the downlink arrives. */
const listen = (bridge: VoiceBridgeShape, sessionId: string, device = PHONE) =>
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

const appended = (harness: Harness) =>
  harness.toOpenAi.filter((sent) => sent.type === "session.input_audio.append");
const said = (harness: Harness) =>
  harness.toOpenAi.flatMap((sent) => (sent.type === "session.commentary.append" ? [sent] : []));

/** OpenAI confirms the close the bridge asked for. */
const openAiCloses = (harness: Harness, usage?: Record<string, number>) =>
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

describe("built-in engine: ask and reply", () => {
  it.effect("queues the words in Persi's chat as the owner's own message from a phone", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const asked = yield* bridge.ask(PHONE, {
          utteranceId: "utterance-001",
          text: "What needs me?",
          surface: "carplay",
        });
        // A retry with the same utterance id is the same command, never a second message.
        const retried = yield* bridge.ask(PHONE, {
          utteranceId: "utterance-001",
          text: "What needs me?",
          surface: "carplay",
        });
        expect(retried.requestId).toBe(asked.requestId);
        expect(harness.sent).toHaveLength(2);
        expect(harness.sent[0]!.commandId).toBe(harness.sent[1]!.commandId);
        expect(harness.sent[0]).toMatchObject({
          mode: "queue",
          createdBy: "user",
          creationSource: "mobile",
          commandId: `voice:${asked.requestId.slice("voice:".length)}`,
        });
        expect(harness.sent[0]!.text).toContain("What needs me?");
        expect(harness.sent[0]!.text).toContain("(Sent by voice from CarPlay.");
        expect(asked.requestId).not.toContain(PHONE);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect(
    "reads the answer back, shortened for listening, and only to the phone that asked",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeHarness({});
        yield* Effect.gen(function* () {
          const bridge = yield* VoiceBridge;
          const asked = yield* bridge.ask(PHONE, {
            utteranceId: "utterance-002",
            text: "Is the release green?",
            surface: "phone",
          });
          const working = yield* bridge.reply(PHONE, { requestId: asked.requestId, waitMs: 0 });
          expect(working).toEqual({ state: "working", spoken: null, more: false });

          harness.percyAnswers(harness.sent[0]!.messageId, "**Yes.** The `release` build passed.");
          const done = yield* bridge.reply(PHONE, { requestId: asked.requestId, waitMs: 0 });
          expect(done).toEqual({
            state: "done",
            spoken: "Yes. The release build passed.",
            more: false,
          });

          const stranger = yield* Effect.exit(
            bridge.reply(OTHER_PHONE, { requestId: asked.requestId, waitMs: 0 }),
          );
          expect(refusal(stranger).reason).toBe("not-found");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("says Persi needs a tap on the phone and never answers the card", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const asked = yield* bridge.ask(PHONE, {
          utteranceId: "utterance-003",
          text: "Ship it",
          surface: "siri",
        });
        // A run that waits on something other than a card is still working.
        harness.percyAnswers(harness.sent[0]!.messageId, "", "waiting");
        const working = yield* bridge.reply(PHONE, { requestId: asked.requestId, waitMs: 0 });
        expect(working.state).toBe("working");

        harness.percyAsksCard(harness.sent[0]!.messageId);
        const reply = yield* bridge.reply(PHONE, { requestId: asked.requestId, waitMs: 1_000 });
        expect(reply).toEqual({ state: "needs-you", spoken: NEEDS_YOU_LINE, more: false });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("refuses when Persi is off, missing or never started", () =>
    Effect.gen(function* () {
      const ask = { utteranceId: "utterance-004", text: "Hello", surface: "phone" } as const;
      const cases = [
        { options: { percyOff: true }, reason: "percy-off" },
        { options: { projects: [] }, reason: "percy-missing" },
        {
          options: { projects: [{ ...percyRow, workspaceSettings: { kind: "personal" } }] },
          reason: "percy-not-started",
        },
      ] as const;
      for (const { options, reason } of cases) {
        const harness = yield* makeHarness(options);
        const exit = yield* Effect.exit(
          Effect.gen(function* () {
            return yield* (yield* VoiceBridge).ask(PHONE, ask);
          }).pipe(Effect.provide(harness.layer)),
        );
        expect(refusal(exit).reason).toBe(reason);
        expect(harness.sent).toEqual([]);
      }
    }),
  );
});

describe("GPT-Live: the voice key and refusals", () => {
  it.effect("refuses live voice without a saved key, before any call to OpenAI", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ key: null });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const error = refusal(yield* Effect.exit(bridge.liveStart(PHONE, START)));
        expect(error.reason).toBe("no-live-key");
        expect(error.fallback).toBe("builtin");
        expect(harness.connects).toEqual([]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("never uses the Codex or ChatGPT sign-in or OPENAI_API_KEY as the voice key", () =>
    Effect.gen(function* () {
      const values = new Map<string, Uint8Array>([
        ["provider-auth-codex-0001", new TextEncoder().encode('{"apiKey":"sk-test-codex-000000"}')],
      ]);
      const secrets = {
        get: (name: string) => Effect.sync(() => Option.fromNullishOr(values.get(name))),
        set: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
        remove: (name: string) => Effect.sync(() => void values.delete(name)),
      } as unknown as ServerSecretStore.ServerSecretStore["Service"];
      const previous = process.env.OPENAI_API_KEY;
      process.env.OPENAI_API_KEY = "sk-test-environment-0000000000";
      try {
        const harness = yield* makeHarness({
          keys: makeVoiceKeyStore(makeKeychainToken("/state", "linux"), secrets),
        });
        yield* Effect.gen(function* () {
          const bridge = yield* VoiceBridge;
          expect((yield* bridge.status).liveKeySaved).toBe(false);
          const exit = yield* Effect.exit(bridge.liveStart(PHONE, START));
          expect(refusal(exit).reason).toBe("no-live-key");
          expect(harness.connects).toEqual([]);
        }).pipe(Effect.provide(harness.layer));
      } finally {
        if (previous === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = previous;
      }
    }),
  );

  it.effect("fails closed until a spend store is installed", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ budget: "unavailable" });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const exit = yield* Effect.exit(bridge.liveStart(PHONE, START));
        expect(refusal(exit)).toMatchObject({ reason: "live-unavailable", fallback: "builtin" });
        expect(harness.connects).toEqual([]);
        const status = yield* bridge.status;
        expect(status).toMatchObject({
          liveKeySaved: true,
          liveAvailable: false,
          unavailable: "live-unavailable",
          lockedPhoneVoice: false,
          percy: "ready",
        });
        const update = yield* Effect.exit(bridge.updatePreferences({ lockedPhoneVoice: true }));
        expect(refusal(update).reason).toBe("live-unavailable");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("refuses when the team's rules do not approve live voice", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ openaiLiveAllowed: false });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const exit = yield* Effect.exit(bridge.liveStart(PHONE, START));
        expect(refusal(exit).reason).toBe("team-rules");
        expect(harness.connects).toEqual([]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("keeps provider text and the key out of a refused WebSocket, and refunds", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        connect: () => Effect.fail(new GptLiveError({ reason: "refused" })),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const error = refusal(yield* Effect.exit(bridge.liveStart(PHONE, START)));
        expect(error).toMatchObject({ reason: "upstream", fallback: "builtin" });
        expect(JSON.stringify(error)).not.toContain(KEY);
        // The reservation is given back: nothing was billed.
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 0 }]);
        // The phone has no session to stream from.
        const stream = yield* Effect.exit(Stream.runDrain(bridge.liveStream(PHONE, "live_x")));
        expect(refusal(stream).reason).toBe("not-found");
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("GPT-Live: starting a session", () => {
  it.effect("opens the WebSocket on this machine and gives the phone only a session id", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const started = yield* bridge.liveStart(PHONE, START);
        expect(started).toEqual({
          sessionId: "live_session_1",
          secondsLeft: 1200,
          nextSeq: 0,
          endsAt: "1970-01-01T00:20:00.000Z",
          monthlySpentUsd: 1.25,
          monthlyCapUsd: 10,
        });
        expect(JSON.stringify(started)).not.toContain(KEY);
        expect(Redacted.value(harness.connects[0]!.key)).toBe(KEY);
        expect(harness.connects[0]!.session.instructions).toContain("driving right now");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("answers a retried start for the same turn with the open session", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const started = yield* bridge.liveStart(PHONE, START);
        yield* bridge.liveSend(PHONE, {
          sessionId: started.sessionId,
          messages: [audio(0, tone()), audio(1, tone())],
        });
        yield* tick(3_000);
        const again = yield* bridge.liveStart(PHONE, START);
        expect(again).toMatchObject({
          sessionId: started.sessionId,
          nextSeq: 2,
          secondsLeft: 1197,
        });
        expect(harness.connects).toHaveLength(1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("ends the phone's previous session when it starts a new turn", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const first = yield* bridge.liveStart(PHONE, START);
        const listener = yield* listen(bridge, first.sessionId);
        const second = yield* Effect.forkChild(
          bridge.liveStart(PHONE, { ...START, turnId: "turn-000002" }),
        );
        yield* tick(0);
        expect(harness.toOpenAi).toEqual([
          { type: "session.close", event_id: "close_1", socket: 1 },
        ]);
        yield* openAiCloses(harness);
        const opened = yield* Fiber.join(second);
        expect(opened.sessionId).toBe("live_session_2");
        expect(harness.closedSockets).toEqual([1]);
        yield* Fiber.join(listener.fiber);
        expect(listener.heard.at(-1)).toEqual({ ended: {} });
        expect(yield* bridge.liveEnd(PHONE, first.sessionId)).toEqual({
          spentUsd: 0.05,
          endedBy: "phone",
        });
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("GPT-Live: a start the phone gives up on", () => {
  /** A WebSocket that takes 2 s to start and closes with its scope, as the real port does. */
  const slowConnect = () => {
    const acquired: Array<number> = [];
    const closed: Array<number> = [];
    const connect: GptLiveShape["connect"] = () =>
      Effect.acquireRelease(
        Effect.gen(function* () {
          yield* Effect.sleep(2_000);
          const socket = acquired.length + 1;
          acquired.push(socket);
          const events = yield* Queue.unbounded<GptLiveServerEvent, Cause.Done>();
          return {
            socket,
            events,
            connection: {
              sessionId: `live_slow_${socket}`,
              events: Stream.fromQueue(events),
              send: () => Effect.void,
              close: Effect.void,
            },
          };
        }),
        ({ socket, events }) =>
          Effect.andThen(
            Effect.sync(() => void closed.push(socket)),
            Queue.end(events),
          ),
      ).pipe(Effect.map(({ connection }) => connection));
    return { acquired, closed, connect };
  };

  it.effect("keeps the started session managed, so it closes and is charged", () =>
    Effect.gen(function* () {
      const slow = slowConnect();
      const harness = yield* makeHarness({ connect: slow.connect });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(500);
        // The phone drops the call while OpenAI is still starting the session.
        const interrupting = yield* Effect.forkChild(Fiber.interrupt(starting));
        yield* tick(1_500);
        yield* Fiber.join(interrupting);
        expect(Exit.isFailure(yield* Fiber.await(starting))).toBe(true);
        expect(slow.acquired).toEqual([1]);
        // Nobody listens: the grace window ends it and drops the socket.
        yield* tick(GRACE_MS);
        yield* tick(15_000);
        expect(slow.closed).toEqual([1]);
        expect(harness.commits).toHaveLength(1);
        expect(harness.commits[0]!.wallSeconds).toBeGreaterThan(0);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a retry for the same turn gets that session, never a second socket", () =>
    Effect.gen(function* () {
      const slow = slowConnect();
      const harness = yield* makeHarness({ connect: slow.connect });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(500);
        yield* Effect.forkChild(Fiber.interrupt(starting));
        const retry = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(1_500);
        expect((yield* Fiber.join(retry)).sessionId).toBe("live_slow_1");
        expect(slow.acquired).toEqual([1]);
        expect(harness.connects).toHaveLength(1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("GPT-Live: the phone's audio", () => {
  it.effect("relays speech up the socket, drops resent frames and holds back silence", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        yield* listen(bridge, sessionId);
        const send = (messages: ReadonlyArray<VoiceLiveUplink>) =>
          bridge.liveSend(PHONE, { sessionId, messages });

        const speech = [0, 1, 2, 3, 4].map((seq) => audio(seq, tone()));
        expect(yield* send(speech)).toEqual({ nextSeq: 5 });
        expect(appended(harness)).toHaveLength(5);
        expect(appended(harness)[0]).toEqual({
          type: "session.input_audio.append",
          audio: base64(tone()),
          socket: 1,
        });
        // A batch resent after a reconnect is dropped by seq.
        expect(yield* send(speech.slice(2))).toEqual({ nextSeq: 5 });
        expect(appended(harness)).toHaveLength(5);

        // 2 s of quiet: the first 1.5 s go up so the model hears the pause; the rest is held.
        const quiet = Array.from({ length: 100 }, (_, index) => audio(5 + index, silence()));
        for (let start = 0; start < quiet.length; start += 25) {
          yield* send(quiet.slice(start, start + 25));
        }
        expect(appended(harness)).toHaveLength(5 + 75);
        // The next word brings the last 300 ms of held quiet with it, then itself.
        expect(yield* send([audio(105, tone())])).toEqual({ nextSeq: 106 });
        expect(appended(harness)).toHaveLength(5 + 75 + 15 + 1);
        // A gap (frames lost on the phone) is accepted.
        expect(yield* send([audio(200, tone())])).toEqual({ nextSeq: 201 });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("only the phone that started a session may send to it", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const stranger = yield* Effect.exit(
          bridge.liveSend(OTHER_PHONE, { sessionId, messages: [audio(0, tone())] }),
        );
        expect(refusal(stranger).reason).toBe("not-found");
        const listening = yield* Effect.exit(
          Stream.runDrain(bridge.liveStream(OTHER_PHONE, sessionId)),
        );
        expect(refusal(listening).reason).toBe("not-found");
        expect(appended(harness)).toEqual([]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("GPT-Live: what the phone hears", () => {
  it.effect("streams the answer in 100 ms pieces and tells when the driver starts speaking", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        const answer = new Uint8Array(9_600).fill(7);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_audio.delta", delta: base64(answer) }),
        );
        const heard = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.input_transcript.delta", delta }));
        yield* heard("Is CI");
        yield* heard(" green?");
        yield* tick(0);
        expect(phone.heard).toEqual([
          { audio: { pcm: base64(answer.subarray(0, 4_800)) } },
          { audio: { pcm: base64(answer.subarray(4_800)) } },
          { speechStarted: {} },
          { heard: { text: "Is CI" } },
          { heard: { text: "green?" } },
        ]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("stops the answer when the driver speaks over it", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        const piece = base64(new Uint8Array(4_800).fill(1));
        const answer = Queue.offer(
          harness.openAi(),
          event({ type: "session.output_audio.delta", delta: piece }),
        );
        yield* answer;
        yield* tick(0);
        yield* bridge.liveSend(PHONE, { sessionId, messages: [{ interrupt: {} }] });
        // The model takes about a second to stop; what it still sends is dropped.
        yield* answer;
        yield* tick(900);
        yield* answer;
        yield* tick(200);
        yield* answer;
        yield* tick(0);
        expect(phone.heard).toEqual([{ audio: { pcm: piece } }, { audio: { pcm: piece } }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("GPT-Live: Persi behind the voice", () => {
  it.effect("sends a delegated request to Persi and speaks the answer into the session", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        yield* listen(bridge, sessionId);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.input_transcript.delta", delta: "Is the release green?" }),
        );
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.delegation.created", delegation: { id: "dlg_1" } }),
        );
        yield* tick(600);
        expect(harness.sent).toHaveLength(1);
        expect(harness.sent[0]).toMatchObject({
          commandId: "voice:live:live_session_1:dlg_1",
          mode: "queue",
          createdBy: "user",
          creationSource: "mobile",
        });
        expect(harness.sent[0]!.text).toContain("Is the release green?");

        harness.percyAnswers(harness.sent[0]!.messageId, "Yes, the release build passed.");
        yield* tick(5_000);
        expect(said(harness)).toEqual([
          {
            type: "session.commentary.append",
            event_id: "say_1",
            delegation_id: "dlg_1",
            content: "Yes, the release build passed.",
            socket: 1,
          },
        ]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("drops Persi's answer to a request the driver corrected (AC-03)", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        yield* listen(bridge, sessionId);
        const say = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.input_transcript.delta", delta }));
        yield* say("Is CI green?");
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.delegation.created", delegation: { id: "dlg_1" } }),
        );
        yield* tick(600);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_transcript.delta", delta: "Checking." }),
        );
        yield* say("Actually, the watch build.");
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.delegation.created", delegation: { id: "dlg_2" } }),
        );
        yield* tick(600);
        expect(harness.sent.map((input) => input.commandId)).toEqual([
          "voice:live:live_session_1:dlg_1",
          "voice:live:live_session_1:dlg_2",
        ]);
        harness.percyAnswers(harness.sent[0]!.messageId, "CI is green.");
        harness.percyAnswers(harness.sent[1]!.messageId, "The watch build passed.");
        yield* tick(5_000);
        expect(said(harness).map((sent) => sent.content)).toEqual(["The watch build passed."]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("says Persi needs an OK on the phone when Persi waits on a card", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        yield* listen(bridge, sessionId);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.input_transcript.delta", delta: "Ship it" }),
        );
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.delegation.created", delegation: { id: "dlg_1" } }),
        );
        yield* tick(600);
        harness.percyAsksCard(harness.sent[0]!.messageId);
        yield* tick(5_000);
        expect(said(harness).map((sent) => sent.content)).toEqual([NEEDS_YOU_LINE]);
        expect(NEEDS_YOU_LINE).toContain("Persi");
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("GPT-Live: how a session ends", () => {
  it.effect("at the session limit: the socket is dropped at once and the phone told why", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ grantedSeconds: 20 });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const started = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, started.sessionId);
        yield* tick(20_000 - LIMIT_MARGIN_MS - 1);
        expect(harness.closedSockets).toEqual([]);
        yield* tick(1);
        // No notice is billed as GPT-Live time: the phone says it with its built-in voice.
        expect(said(harness)).toEqual([]);
        expect(harness.toOpenAi.at(-1)).toMatchObject({ type: "session.close" });
        expect(harness.closedSockets).toEqual([1]);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard.at(-1)).toEqual({ ended: { reason: "sessionLimit" } });
        expect(yield* bridge.liveEnd(PHONE, started.sessionId)).toEqual({
          spentUsd: 0.05,
          endedBy: "session-limit",
        });
        // Charged up to the drop, inside the granted 20 s.
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 19 }]);
        // Audio OpenAI still sends after the drop never reaches the phone.
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_audio.delta", delta: base64(tone()) }),
        ).pipe(Effect.ignore);
        // A phone that reconnects after the end still learns how it ended.
        const late = yield* Stream.runCollect(bridge.liveStream(PHONE, started.sessionId));
        expect(Array.from(late)).toEqual([{ ended: { reason: "sessionLimit" } }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a slow start and a stuck spend write still drop the socket by the deadline", () =>
    Effect.gen(function* () {
      const commitGate = yield* Deferred.make<void>();
      const harness = yield* makeHarness({ grantedSeconds: 20, connectDelayMs: 5_000, commitGate });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(5_000);
        const started = yield* Fiber.join(starting);
        // The deadline counts from the reservation, before the 5 s connect.
        yield* tick(20_000 - LIMIT_MARGIN_MS - 5_000 - 1);
        expect(harness.closedSockets).toEqual([]);
        yield* tick(1);
        // Dropped while the spend write is still stuck, and charged up to the drop.
        expect(harness.closedSockets).toEqual([1]);
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 19 }]);
        yield* Deferred.succeed(commitGate, undefined);
        expect((yield* bridge.liveEnd(PHONE, started.sessionId)).endedBy).toBe("session-limit");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect(
    "a grant cut short by the month's limit ends as the spend limit, not the session's",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeHarness({ grantedSeconds: 20, limitedBy: "monthly-cap" });
        yield* Effect.gen(function* () {
          const bridge = yield* VoiceBridge;
          const started = yield* bridge.liveStart(PHONE, START);
          const phone = yield* listen(bridge, started.sessionId);
          // No usage report reached the cap: the deadline alone ends it.
          yield* tick(20_000 - LIMIT_MARGIN_MS);
          expect(harness.closedSockets).toEqual([1]);
          yield* Fiber.join(phone.fiber);
          expect(phone.heard.at(-1)).toEqual({ ended: { reason: "spendLimit" } });
          expect((yield* bridge.liveEnd(PHONE, started.sessionId)).endedBy).toBe("monthly-cap");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("turning locked-phone voice off cancels a locked phone's start still connecting", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ lockedPhoneVoice: true, connectDelayMs: 5_000 });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(
          Effect.provideService(bridge.liveStart(PHONE, START), VoiceOnlyCaller, true),
        );
        yield* tick(1_000);
        expect(harness.connects).toHaveLength(1);
        expect(harness.closedSockets).toEqual([]);
        yield* bridge.updatePreferences({ lockedPhoneVoice: false });
        // The handshake socket closes at once, with no wait for OpenAI.
        expect(harness.closedSockets).toEqual([1]);
        yield* tick(0);
        // Never live; charged from the socket's creation to its close, 1 s.
        expect(refusal(yield* Fiber.await(starting)).reason).toBe("live-unavailable");
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 1 }]);
        expect(harness.openAiSent()).toEqual([]);
        yield* tick(10_000);
        expect(harness.commits).toHaveLength(1);
        // An unlocked phone still starts.
        const unlocked = yield* Effect.forkChild(bridge.liveStart(OTHER_PHONE, START));
        yield* tick(5_000);
        expect((yield* Fiber.join(unlocked)).sessionId).toBe("live_session_2");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a locked phone's start with the switch already off opens no socket", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ lockedPhoneVoice: false });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const exit = yield* Effect.exit(
          Effect.provideService(bridge.liveStart(PHONE, START), VoiceOnlyCaller, true),
        );
        expect(refusal(exit).reason).toBe("live-unavailable");
        // No socket, so no setup and no history ever left this machine.
        expect(harness.connects).toEqual([]);
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 0 }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a stalled open-session write still drops the socket at the deadline", () =>
    Effect.gen(function* () {
      const openedGate = yield* Deferred.make<void>();
      const harness = yield* makeHarness({ grantedSeconds: 20, openedGate });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(20_000 - LIMIT_MARGIN_MS - 1);
        expect(harness.closedSockets).toEqual([]);
        yield* tick(1);
        // The spend write is still stuck; the socket is dropped anyway.
        expect(harness.closedSockets).toEqual([1]);
        yield* tick(10_000);
        yield* Deferred.succeed(openedGate, undefined);
        yield* tick(0);
        // Cut before it went live: refused, charged up to the drop, not to the write.
        expect(refusal(yield* Fiber.await(starting)).reason).toBe("live-unavailable");
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 19 }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("turning locked-phone voice off drops a start OpenAI already started", () =>
    Effect.gen(function* () {
      const openedGate = yield* Deferred.make<void>();
      const harness = yield* makeHarness({ lockedPhoneVoice: true, openedGate });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(
          Effect.provideService(bridge.liveStart(PHONE, START), VoiceOnlyCaller, true),
        );
        // OpenAI acknowledged the session; the open-session write is still stuck.
        yield* tick(3_000);
        expect(harness.connects).toHaveLength(1);
        expect(harness.closedSockets).toEqual([]);
        yield* bridge.updatePreferences({ lockedPhoneVoice: false });
        // Dropped before the switch call returns, with no wait on the write.
        expect(harness.closedSockets).toEqual([1]);
        yield* tick(10_000);
        yield* Deferred.succeed(openedGate, undefined);
        yield* tick(0);
        // Never live; charged from the socket's creation to the drop, 3 s.
        expect(refusal(yield* Fiber.await(starting)).reason).toBe("live-unavailable");
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 3 }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a reservation that outlasts the grant opens no socket", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ grantedSeconds: 20, reserveDelayMs: 20_000 });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(20_000);
        expect(refusal(yield* Fiber.await(starting)).reason).toBe("live-unavailable");
        expect(harness.connects).toEqual([]); // No setup or history left; nothing billed.
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 0 }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("the deadline holds through a handshake that runs past it", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        grantedSeconds: 20,
        reserveDelayMs: 5_000,
        connectDelayMs: 30_000,
      });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const starting = yield* Effect.forkChild(bridge.liveStart(PHONE, START));
        yield* tick(20_000 - LIMIT_MARGIN_MS - 1);
        expect(harness.closedSockets).toEqual([]);
        // Dropped mid-handshake at the deadline, which counts from the start.
        yield* tick(1);
        expect(harness.closedSockets).toEqual([1]);
        expect(refusal(yield* Fiber.await(starting)).reason).toBe("live-unavailable");
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 14 }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("turning locked-phone voice off ends a locked phone's session at once", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ lockedPhoneVoice: true });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const lockedPhone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.provideService(effect, VoiceOnlyCaller, true);
        // A locked phone's voice login talks; an unlocked phone's full session too.
        const locked = yield* lockedPhone(bridge.liveStart(PHONE, START));
        const lockedListens = yield* listen(bridge, locked.sessionId);
        const unlocked = yield* bridge.liveStart(OTHER_PHONE, START);
        const unlockedListens = yield* listen(bridge, unlocked.sessionId, OTHER_PHONE);

        // The owner turns the switch off (the stand-in store saves it off).
        expect(
          (yield* bridge.updatePreferences({ lockedPhoneVoice: false })).lockedPhoneVoice,
        ).toBe(false);
        yield* tick(0);
        expect(harness.closedSockets).toEqual([1]);
        yield* Fiber.join(lockedListens.fiber);
        expect(lockedListens.heard.at(-1)).toEqual({ ended: { reason: "notSetUp" } });
        expect((yield* bridge.liveEnd(PHONE, locked.sessionId)).endedBy).toBe("locked-phone-off");
        // The unlocked phone's session goes on.
        expect(unlockedListens.fiber.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(unlockedListens.fiber);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("at the monthly spend limit, metered from a WebSocket's seconds (AC-04)", () =>
    Effect.gen(function* () {
      let saved: string | null = null;
      const file: VoiceSpendFile = {
        read: Effect.sync(() =>
          saved === null ? { type: "missing" as const } : { type: "text" as const, text: saved },
        ),
        write: (text) => Effect.sync(() => ((saved = text), true)),
      };
      const spend = yield* makeVoiceSpend(file);
      const harness = yield* makeHarness({ spendStore: spend });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const started = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, started.sessionId);
        expect(started.monthlyCapUsd).toBe(10);
        // The owner lowers the limit mid-drive; the next usage report reaches it.
        yield* bridge.updatePreferences({ monthlyCapUsd: 0.1 });
        const usage = (seconds: number) =>
          Queue.offer(
            harness.openAi(),
            event({ type: "session.usage.updated", usage: { seconds } }),
          );
        yield* usage(30);
        yield* tick(0);
        expect(harness.closedSockets).toEqual([]);
        yield* usage(120);
        yield* tick(0);
        // Dropped at the report that reached the limit: nothing said, nothing more billed.
        expect(said(harness)).toEqual([]);
        expect(harness.closedSockets).toEqual([1]);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard.at(-1)).toEqual({ ended: { reason: "spendLimit" } });
        const ended = yield* bridge.liveEnd(PHONE, started.sessionId);
        expect(ended.endedBy).toBe("monthly-cap");
        // No closing report: the last report (120 s) is charged, never more than the limit.
        expect(ended.spentUsd).toBeCloseTo(0.1, 6);
        expect(ended.spentUsd).toBeLessThanOrEqual(0.1);
        // Nothing more starts this month: the phone stays on the built-in engine.
        const again = yield* Effect.exit(
          bridge.liveStart(PHONE, { ...START, turnId: "turn-000002" }),
        );
        expect(refusal(again)).toMatchObject({ reason: "monthly-cap", fallback: "builtin" });
        expect(harness.connects).toHaveLength(1);
        expect((yield* bridge.status).monthlySpentUsd).toBeCloseTo(0.1, 6);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("when the phone hangs up, and only for the phone that started it", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const started = yield* bridge.liveStart(PHONE, START);
        const stranger = yield* Effect.exit(bridge.liveEnd(OTHER_PHONE, started.sessionId));
        expect(refusal(stranger).reason).toBe("not-found");

        const ending = yield* Effect.forkChild(bridge.liveEnd(PHONE, started.sessionId));
        yield* tick(0);
        expect(harness.toOpenAi).toEqual([
          { type: "session.close", event_id: "close_1", socket: 1 },
        ]);
        yield* openAiCloses(harness);
        expect(yield* Fiber.join(ending)).toEqual({ spentUsd: 0.05, endedBy: "phone" });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("when the phone sends close on the uplink", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* bridge.liveSend(PHONE, { sessionId, messages: [{ close: {} }] });
        yield* tick(0);
        expect(harness.toOpenAi.at(-1)).toMatchObject({ type: "session.close" });
        yield* openAiCloses(harness);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard).toEqual([{ ended: {} }]);
        expect(yield* bridge.liveEnd(PHONE, sessionId)).toMatchObject({ endedBy: "phone" });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("keeps a session through a phone reconnect inside the grace window", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const first = yield* listen(bridge, sessionId);
        // A second subscription (the phone reconnected) replaces the first.
        const second = yield* listen(bridge, sessionId);
        expect(Exit.isSuccess(yield* Fiber.await(first.fiber))).toBe(true);
        // The socket drops; the phone comes back 10 s later with the same id.
        yield* Fiber.interrupt(second.fiber);
        yield* tick(10_000);
        expect(harness.toOpenAi).toEqual([]);
        yield* listen(bridge, sessionId);
        yield* bridge.liveSend(PHONE, { sessionId, messages: [audio(0, tone())] });
        yield* tick(GRACE_MS);
        expect(harness.toOpenAi.filter((sent) => sent.type === "session.close")).toEqual([]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("when the phone stays away past the grace window", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* Fiber.interrupt(phone.fiber);
        yield* tick(GRACE_MS - 1_000);
        expect(harness.toOpenAi).toEqual([]);
        expect(harness.closedSockets).toEqual([]);
        yield* tick(1_000);
        // Dropped at once, not after OpenAI confirms a close: it would keep billing.
        expect(harness.closedSockets).toEqual([1]);
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: GRACE_MS / 1000 }]);
        expect(yield* bridge.liveEnd(PHONE, sessionId)).toMatchObject({ endedBy: "phone" });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a reconnect as the grace runs out never strands a slow finish", () =>
    Effect.gen(function* () {
      const commitGate = yield* Deferred.make<void>();
      const harness = yield* makeHarness({ commitGate });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* Fiber.interrupt(phone.fiber);
        // The grace runs out: the socket drops and the spend write stalls.
        yield* tick(GRACE_MS);
        expect(harness.closedSockets).toEqual([1]);
        expect(harness.commits).toHaveLength(1);
        // The phone comes back that moment, which cancels the grace timer.
        yield* listen(bridge, sessionId);
        yield* Deferred.succeed(commitGate, undefined);
        yield* tick(0);
        // The finish completed anyway: the session ended and left the bridge.
        expect(yield* bridge.liveEnd(PHONE, sessionId)).toMatchObject({ endedBy: "phone" });
        // Another phone's start is not held behind it, nor is this phone's next turn.
        expect((yield* bridge.liveStart(OTHER_PHONE, START)).sessionId).toBe("live_session_2");
        expect((yield* bridge.liveStart(PHONE, { ...START, turnId: "turn-2" })).sessionId).toBe(
          "live_session_3",
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("when a phone never listens, after the grace window", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        yield* bridge.liveStart(PHONE, START);
        yield* tick(GRACE_MS - 1);
        expect(harness.closedSockets).toEqual([]);
        // Dropped at the grace's end and charged up to it, with no wait on OpenAI.
        yield* tick(1);
        expect(harness.closedSockets).toEqual([1]);
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: GRACE_MS / 1000 }]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("when nothing is said for 30 seconds", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* tick(10_000);
        yield* bridge.liveSend(PHONE, { sessionId, messages: [audio(0, tone())] });
        yield* tick(25_000);
        expect(harness.toOpenAi.filter((sent) => sent.type === "session.close")).toEqual([]);
        expect(harness.closedSockets).toEqual([]);
        // The 30 s idle limit (checked every 5 s) drops the socket at once.
        yield* tick(10_000);
        expect(harness.closedSockets).toEqual([1]);
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 40 }]);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard).toEqual([{ ended: {} }]);
        expect(yield* bridge.liveEnd(PHONE, sessionId)).toMatchObject({ endedBy: "idle" });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("as unreachable when the OpenAI socket drops, and commits", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* Queue.end(harness.openAi());
        yield* tick(0);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard).toEqual([{ ended: { reason: "unreachable" } }]);
        expect(yield* bridge.liveEnd(PHONE, sessionId)).toEqual({
          spentUsd: 0.05,
          endedBy: "error",
        });
        expect(harness.commits).toHaveLength(1);
        // A dropped primary socket cannot be resumed: nothing reconnects.
        expect(harness.connects).toHaveLength(1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("as openai when OpenAI closes the session itself", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* Queue.offer(harness.openAi(), event({ type: "session.closed", reason: "expired" }));
        yield* Queue.end(harness.openAi());
        yield* tick(0);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard).toEqual([{ ended: { reason: "unreachable" } }]);
        expect(yield* bridge.liveEnd(PHONE, sessionId)).toMatchObject({ endedBy: "openai" });
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});
