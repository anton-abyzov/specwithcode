// @effect-diagnostics globalTimers:off - the fake ElevenLabs runs on real timers, as fetch does.
/**
 * Choosing a live voice and ElevenLabs speaking GPT-Live's answers (1705
 * AC-01 to AC-03), through the bridge as the phone uses it.
 */
import { type VoiceLiveDownlink } from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";

import { gptLiveVoices, type LiveVoicesShape } from "./liveVoices.ts";
import { VoiceBridge } from "./VoiceBridge.ts";
import { base64, event, listen, makeHarness, PHONE, START, tick } from "./VoiceBridge.testkit.ts";

const ELEVEN_KEY = "eleven-private-test-key";
const ELEVEN_VOICE = {
  turnId: "turn-000002",
  surface: "watch",
  voice: "elevenlabs:sarah01",
} as const;

/** ElevenLabs answers each sentence with 100 ms of PCM filled with `fill`, after `delayMs`. */
const elevenLabs = (options: {
  readonly status?: number;
  readonly fill?: number;
  readonly delayMs?: number;
  readonly texts?: Array<string>;
}): LiveVoicesShape => ({
  list: Effect.succeed([
    ...gptLiveVoices,
    { id: "elevenlabs:sarah01", name: "Sarah", provider: "elevenLabs" },
  ]),
  elevenLabsKey: Effect.succeed(Redacted.make(ELEVEN_KEY)),
  request: (async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { text: string };
    options.texts?.push(body.text);
    if (options.delayMs !== undefined) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, options.delayMs);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
    }
    if ((options.status ?? 200) !== 200) {
      return new Response("{}", {
        status: options.status ?? 500,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(new Uint8Array(4_800).fill(options.fill ?? 5), {
      headers: { "content-type": "audio/pcm" },
    });
  }) as typeof fetch,
});

/** Lets the fake ElevenLabs (real promises and timers) deliver, then the fibers run. */
const settle = (ms = 30) =>
  Effect.andThen(
    Effect.promise(() => new Promise((resolve) => setTimeout(resolve, ms))),
    tick(0),
  );

const audioFills = (heard: ReadonlyArray<VoiceLiveDownlink>) =>
  heard.flatMap((item) => ("audio" in item ? [Buffer.from(item.audio.pcm, "base64")[0]!] : []));

describe("live voices", () => {
  it.effect("status lists the machine's voices and never the key", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ liveVoices: elevenLabs({}) });
      yield* Effect.gen(function* () {
        const status = yield* (yield* VoiceBridge).status;
        expect(status.voices?.[0]?.id).toBe("gpt:marin");
        expect(status.voices?.at(-1)).toEqual({
          id: "elevenlabs:sarah01",
          name: "Sarah",
          provider: "elevenLabs",
        });
        expect(JSON.stringify(status)).not.toContain(ELEVEN_KEY);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("without a voice list the status still offers GPT-Live's voices", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const status = yield* (yield* VoiceBridge).status;
        expect(status.voices).toEqual(gptLiveVoices);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a GPT-Live voice starts the session in that voice", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      yield* Effect.gen(function* () {
        const started = yield* (yield* VoiceBridge).liveStart(PHONE, {
          ...START,
          voice: "gpt:cedar",
        });
        expect(started.voice).toBe("gpt:cedar");
        expect(harness.connects[0]!.session.voice).toBe("cedar");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("an ElevenLabs voice without a key starts in the default voice", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        liveVoices: { list: Effect.succeed(gptLiveVoices), elevenLabsKey: Effect.succeed(null) },
      });
      yield* Effect.gen(function* () {
        const started = yield* (yield* VoiceBridge).liveStart(PHONE, ELEVEN_VOICE);
        expect(started.voice).toBe("gpt:marin");
        expect(harness.connects[0]!.session.voice).toBe("marin");
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("ElevenLabs speaks the answers", () => {
  it.effect("the phone hears ElevenLabs, not GPT-Live's own audio", () =>
    Effect.gen(function* () {
      const texts: Array<string> = [];
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ fill: 5, texts }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const started = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        expect(started.voice).toBe("elevenlabs:sarah01");
        const phone = yield* listen(bridge, started.sessionId);
        yield* Queue.offer(
          harness.openAi(),
          event({
            type: "session.output_audio.delta",
            delta: base64(new Uint8Array(4_800).fill(7)),
          }),
        );
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_transcript.delta", delta: "Your build passed. " }),
        );
        yield* settle();
        expect(texts).toEqual(["Your build passed."]);
        expect(audioFills(phone.heard)).toEqual([5]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("when ElevenLabs refuses, GPT-Live's held audio plays and its voice stays", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ status: 401 }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        yield* Queue.offer(
          harness.openAi(),
          event({
            type: "session.output_audio.delta",
            delta: base64(new Uint8Array(4_800).fill(7)),
          }),
        );
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_transcript.delta", delta: "Hello. " }),
        );
        yield* settle();
        expect(audioFills(phone.heard)).toEqual([7]);
        // From now on GPT-Live's audio goes straight through.
        yield* Queue.offer(
          harness.openAi(),
          event({
            type: "session.output_audio.delta",
            delta: base64(new Uint8Array(4_800).fill(8)),
          }),
        );
        yield* tick(0);
        expect(audioFills(phone.heard)).toEqual([7, 8]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("the person speaking stops a sentence ElevenLabs has not delivered yet", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ fill: 5, delayMs: 60 }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_transcript.delta", delta: "A long old answer. " }),
        );
        yield* settle(10);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.input_transcript.delta", delta: "Stop" }),
        );
        yield* settle(100);
        expect(audioFills(phone.heard)).toEqual([]);
        expect(phone.heard).toContainEqual({ heard: { text: "Stop" } });
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});
