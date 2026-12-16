import { type VoiceLiveUplink } from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { VoiceOnlyCaller } from "../../auth/voiceOnlyCaller.ts";
import { makeKeychainToken } from "../../cloudEnvironments/keychainToken.ts";
import { GptLiveError, type GptLiveServerEvent, type GptLiveShape } from "./gptLivePort.ts";
import { NEEDS_YOU_LINE, QUEUED_LINE } from "./liveConversation.ts";
import { asksForDetail } from "./percyLink.ts";
import { GRACE_MS, LIMIT_MARGIN_MS } from "./liveSession.ts";
import { VoiceBridge } from "./VoiceBridge.ts";
import { makeVoiceKeyStore } from "./VoiceKeyStore.ts";
import { makeVoiceSpend, type VoiceSpendFile } from "./VoiceSpend.ts";

import {
  KEY,
  PHONE,
  OTHER_PHONE,
  START,
  percyRow,
  makeHarness,
  tick,
  refusal,
  event,
  tone,
  silence,
  base64,
  audio,
  listen,
  appended,
  said,
  openAiCloses,
} from "./VoiceBridge.testkit.ts";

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
        // The words alone; that they were said travels beside them (1886).
        expect(harness.sent[0]!.text).toBe("What needs me?");
        expect(harness.sent[0]!.spoken).toEqual({ surface: "carplay", reply: "short" });
        expect(asked.requestId).not.toContain(PHONE);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect(
    "a find request from Siri goes as the words alone, answer first, detail on request",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeHarness({});
        yield* Effect.gen(function* () {
          const bridge = yield* VoiceBridge;
          const asked = yield* bridge.ask(PHONE, {
            utteranceId: "utterance-find-1",
            text: "Find the thread where we fixed iPhone notifications last week",
            surface: "siri",
          });
          expect(harness.sent[0]!.text).toBe(
            "Find the thread where we fixed iPhone notifications last week",
          );
          expect(harness.sent[0]!.spoken).toEqual({ surface: "siri", reply: "short" });

          // A long answer is cut for the ear; the rest waits for the person to ask.
          const answer = [
            "Best match: Fix iPhone notification badges, in Persi, from last Tuesday.",
            "It changed the push registration and the badge count.",
            ...Array.from(
              { length: 30 },
              (_, index) => `Detail line ${index + 1} about the change.`,
            ),
          ].join(" ");
          harness.percyAnswers(harness.sent[0]!.messageId, answer);
          const done = yield* bridge.reply(PHONE, { requestId: asked.requestId, waitMs: 0 });
          expect(done.state).toBe("done");
          expect(done.spoken).toMatch(/^Best match: Fix iPhone notification badges/);
          expect(done.more).toBe(true);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("asking for more reads the detailed answer within the wire limit", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const asked = yield* bridge.ask(PHONE, {
          utteranceId: "utterance-more-1",
          text: "Tell me more",
          surface: "watch",
        });
        const sent = harness.sent[0]!;
        expect(sent.text).toBe("Tell me more");
        expect(sent.spoken).toEqual({ surface: "watch", reply: "full" });
        const answer =
          "Registration now waits for the device token. ".repeat(24) + "The next push succeeds.";
        harness.percyAnswers(sent.messageId, answer);
        const detailed = yield* bridge.reply(PHONE, { requestId: asked.requestId, waitMs: 0 });
        expect(detailed).toEqual({ state: "done", spoken: answer, more: false });

        const again = yield* bridge.ask(PHONE, {
          utteranceId: "utterance-more-2",
          text: "Explain in detail",
          surface: "siri",
        });
        harness.percyAnswers(harness.sent[1]!.messageId, "word ".repeat(2000));
        const bounded = yield* bridge.reply(PHONE, { requestId: again.requestId, waitMs: 0 });
        expect(bounded.more).toBe(true);
        expect(bounded.spoken!.length).toBeGreaterThan(700);
        expect(bounded.spoken!.length).toBeLessThanOrEqual(4000);
        expect(asksForDetail("Расскажи подробнее")).toBe(true);
        expect(asksForDetail("What is going on with the release?")).toBe(false);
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
          voice: "gpt:marin",
        });
        expect(JSON.stringify(started)).not.toContain(KEY);
        expect(harness.connects[0]!.session.voice).toBe("marin");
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
        // Dropped at once: the new start never waits for OpenAI to confirm (1886 AC-07).
        expect(harness.toOpenAi).toEqual([
          { type: "session.close", event_id: "stop_live_session_1", socket: 1 },
        ]);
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
        // The phone has finished playing it before the driver speaks.
        yield* tick(300);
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

  it.effect("words heard while the answer still plays stop it, phone or no phone (1886)", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        // Two seconds of answer: still playing on the phone when the words arrive.
        const piece = base64(new Uint8Array(4_800).fill(3));
        const answer = Queue.offer(
          harness.openAi(),
          event({ type: "session.output_audio.delta", delta: base64(new Uint8Array(96_000)) }),
        );
        yield* answer;
        yield* tick(500);
        const before = phone.heard.length;
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.input_transcript.delta", delta: "Wait" }),
        );
        // The model has not stopped yet: this piece of the old answer is dropped.
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_audio.delta", delta: piece }),
        );
        yield* tick(0);
        expect(phone.heard.slice(before)).toEqual([
          { speechStarted: {} },
          { interrupted: {} },
          { heard: { text: "Wait" } },
        ]);
        // Quiet, then the answer to the new words plays.
        yield* tick(200);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_audio.delta", delta: piece }),
        );
        yield* tick(0);
        expect(phone.heard.at(-1)).toEqual({ audio: { pcm: piece } });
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
        // The model talks on for two seconds: all of it is dropped, however long
        // it takes to stop (1886 AC-06; a fixed second let the rest be heard).
        for (let spoken = 0; spoken < 2_000; spoken += 200) {
          yield* answer;
          yield* tick(200);
        }
        expect(phone.heard).toEqual([{ audio: { pcm: piece } }, { interrupted: {} }]);
        // It went quiet; what it says next is the new answer.
        yield* tick(400);
        yield* answer;
        yield* tick(0);
        expect(phone.heard).toEqual([
          { audio: { pcm: piece } },
          { interrupted: {} },
          { audio: { pcm: piece } },
        ]);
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
        // The second request waits behind the first one's run, and says so once.
        expect(said(harness).map((sent) => sent.content)).toEqual([
          QUEUED_LINE,
          "The watch build passed.",
        ]);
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

  it.effect(
    "a session the full login opened continues on the voice-only login with the same turn and ends when the Mac switch goes off",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeHarness({ lockedPhoneVoice: true });
        yield* Effect.gen(function* () {
          const bridge = yield* VoiceBridge;
          const voiceOnly = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.provideService(effect, VoiceOnlyCaller, true);
          // The unlocked phone's full login opens the session and listens.
          const opened = yield* bridge.liveStart(PHONE, START);
          const listens = yield* listen(bridge, opened.sessionId);
          yield* bridge.liveSend(PHONE, {
            sessionId: opened.sessionId,
            messages: [audio(0, tone())],
          });
          // An unlocked session on another phone, which the switch must leave alone.
          const other = yield* bridge.liveStart(OTHER_PHONE, START);
          const otherListens = yield* listen(bridge, other.sessionId, OTHER_PHONE);

          // The phone locks: its voice-only login, same device key, retries the same turn.
          const continued = yield* voiceOnly(bridge.liveStart(PHONE, START));
          expect(continued.sessionId).toBe(opened.sessionId);
          expect(continued.nextSeq).toBe(1);
          expect(harness.connects).toHaveLength(2);
          expect(harness.closedSockets).toEqual([]);

          // Marked as a locked phone's session: the Mac's switch going off ends it.
          yield* bridge.updatePreferences({ lockedPhoneVoice: false });
          yield* tick(0);
          expect(harness.closedSockets).toEqual([1]);
          yield* Fiber.join(listens.fiber);
          expect(listens.heard.at(-1)).toEqual({ ended: { reason: "notSetUp" } });
          expect((yield* bridge.liveEnd(PHONE, opened.sessionId)).endedBy).toBe("locked-phone-off");
          expect(otherListens.fiber.pollUnsafe()).toBeUndefined();
          yield* Fiber.interrupt(otherListens.fiber);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("a locked phone joins a session only while the switch is on, and is swept", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ lockedPhoneVoice: false });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const lockedPhone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.provideService(effect, VoiceOnlyCaller, true);
        // An unlocked phone's session; its locked login tries to listen with the switch off.
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const refused = yield* Effect.exit(
          lockedPhone(Stream.runDrain(bridge.liveStream(PHONE, sessionId))),
        );
        expect(refusal(refused).reason).toBe("live-unavailable");
        // With the switch on it joins, marked, so turning it off ends the session.
        yield* bridge.updatePreferences({ lockedPhoneVoice: true });
        const joined = yield* Effect.forkChild(
          lockedPhone(Stream.runDrain(bridge.liveStream(PHONE, sessionId))),
        );
        yield* tick(0);
        yield* bridge.updatePreferences({ lockedPhoneVoice: false });
        yield* tick(0);
        yield* Fiber.join(joined);
        expect(harness.closedSockets).toEqual([1]);
        expect((yield* bridge.liveEnd(PHONE, sessionId)).endedBy).toBe("locked-phone-off");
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

  it.effect("when nothing is said for 2 minutes", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, START);
        const phone = yield* listen(bridge, sessionId);
        yield* tick(10_000);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.input_transcript.delta", delta: "Thanks" }),
        );
        // No words for 115 s: past the old 30 s limit, and still open. Noise
        // above the level gate is not speech and holds nothing open (1883).
        yield* tick(60_000);
        yield* bridge.liveSend(PHONE, { sessionId, messages: [audio(0, tone())] });
        yield* tick(55_000);
        expect(harness.toOpenAi.filter((sent) => sent.type === "session.close")).toEqual([]);
        expect(harness.closedSockets).toEqual([]);
        // The 2 minute idle limit (checked every 5 s) drops the socket at once.
        yield* tick(10_000);
        expect(harness.closedSockets).toEqual([1]);
        expect(harness.commits).toEqual([{ id: "reservation-1", wallSeconds: 130 }]);
        yield* Fiber.join(phone.fiber);
        expect(phone.heard.at(-1)).toEqual({ ended: {} });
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
