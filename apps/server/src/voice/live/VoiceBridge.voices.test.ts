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
  /** Sentences containing this are refused with a limit (429). */
  readonly limitOn?: string;
  /** Per-sentence delays, by a word the sentence contains. */
  readonly slowOn?: Record<string, number>;
}): LiveVoicesShape => ({
  list: Effect.succeed([
    ...gptLiveVoices,
    { id: "elevenlabs:sarah01", name: "Sarah", provider: "elevenLabs" },
  ]),
  elevenLabsKey: Effect.succeed(Redacted.make(ELEVEN_KEY)),
  request: (async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { text: string };
    options.texts?.push(body.text);
    const slow = Object.entries(options.slowOn ?? {}).find(([word]) => body.text.includes(word));
    const delayMs = slow?.[1] ?? options.delayMs;
    if (delayMs !== undefined) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
    }
    const status =
      options.limitOn !== undefined && body.text.includes(options.limitOn)
        ? 429
        : (options.status ?? 200);
    if (status !== 200) {
      return new Response("{}", {
        status,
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

  it.effect("an ElevenLabs voice the account does not list starts in the default voice", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ liveVoices: elevenLabs({}) });
      yield* Effect.gen(function* () {
        const started = yield* (yield* VoiceBridge).liveStart(PHONE, {
          ...ELEVEN_VOICE,
          voice: "elevenlabs:missing123",
        });
        expect(started.voice).toBe("gpt:marin");
        expect(harness.connects[0]!.session.voice).toBe("marin");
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

  it.effect("a refusal after ElevenLabs spoke ends that answer; the next is GPT-Live's voice", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        liveVoices: elevenLabs({ fill: 5, limitOn: "Second" }),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        const gpt = (fill: number) =>
          Queue.offer(
            harness.openAi(),
            event({
              type: "session.output_audio.delta",
              delta: base64(new Uint8Array(4_800).fill(fill)),
            }),
          );
        const says = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.output_transcript.delta", delta }));
        yield* gpt(7);
        yield* says("First one. ");
        yield* settle();
        expect(audioFills(phone.heard)).toEqual([5]);
        // ElevenLabs refuses the second sentence: no GPT-Live voice mid-answer, no repeat.
        yield* gpt(8);
        yield* says("Second one. ");
        yield* settle();
        yield* gpt(9);
        yield* tick(0);
        expect(audioFills(phone.heard)).toEqual([5]);
        // A new answer after GPT-Live's quiet plays in its own voice.
        yield* tick(1_500);
        yield* gpt(6);
        yield* tick(0);
        expect(audioFills(phone.heard)).toEqual([5, 6]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a slow earlier answer's audio never uses up the next answer's fallback", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        liveVoices: elevenLabs({ fill: 5, limitOn: "Second", slowOn: { First: 80 } }),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        const says = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.output_transcript.delta", delta }));
        yield* says("First answer. ");
        // GPT-Live's quiet, then a second answer while the first is still being voiced.
        yield* tick(1_100);
        yield* Queue.offer(
          harness.openAi(),
          event({
            type: "session.output_audio.delta",
            delta: base64(new Uint8Array(4_800).fill(8)),
          }),
        );
        yield* says("Second answer. ");
        yield* settle(150);
        // The first answer in ElevenLabs, the refused second in GPT-Live's own voice.
        expect(audioFills(phone.heard)).toEqual([5, 8]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("after an interrupt, late answer text is dropped like GPT-Live's own audio", () =>
    Effect.gen(function* () {
      const texts: Array<string> = [];
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ fill: 5, texts }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        const says = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.output_transcript.delta", delta }));
        yield* bridge.liveSend(PHONE, { sessionId, messages: [{ interrupt: {} }] });
        yield* says("Late old words. ");
        yield* Queue.offer(
          harness.openAi(),
          event({
            type: "session.output_audio.delta",
            delta: base64(new Uint8Array(4_800).fill(7)),
          }),
        );
        yield* settle();
        expect(texts).toEqual([]);
        // Once the squelch is over, a new answer is voiced; nothing squelched was held for it.
        yield* tick(1_500);
        yield* says("New answer. ");
        yield* settle();
        expect(texts).toEqual(["New answer."]);
        expect(audioFills(phone.heard)).toEqual([5]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
  it.effect("a quick reply right after the person's words is voiced whole", () =>
    Effect.gen(function* () {
      const texts: Array<string> = [];
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ fill: 5, texts }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        yield* listen(bridge, sessionId);
        const says = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.output_transcript.delta", delta }));
        yield* says("Old answer. ");
        yield* settle();
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.input_transcript.delta", delta: "Thanks" }),
        );
        yield* tick(300);
        yield* says("Quick reply. ");
        yield* settle();
        expect(texts).toEqual(["Old answer.", "Quick reply."]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
  it.effect("when ElevenLabs refuses an earlier answer, every unspoken answer plays in order", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        liveVoices: elevenLabs({ fill: 5, limitOn: "Reply A", slowOn: { "Reply A": 80 } }),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        const gpt = (fill: number) =>
          Queue.offer(
            harness.openAi(),
            event({
              type: "session.output_audio.delta",
              delta: base64(new Uint8Array(4_800).fill(fill)),
            }),
          );
        const says = (delta: string) =>
          Queue.offer(harness.openAi(), event({ type: "session.output_transcript.delta", delta }));
        yield* gpt(7);
        yield* says("Reply A. ");
        yield* tick(1_100);
        yield* gpt(8);
        yield* says("Reply B. ");
        yield* settle(150);
        expect(audioFills(phone.heard)).toEqual([7, 8]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("an answer whose text fell in the interrupt squelch plays in GPT-Live's voice", () =>
    Effect.gen(function* () {
      const texts: Array<string> = [];
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ fill: 5, texts }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        yield* bridge.liveSend(PHONE, { sessionId, messages: [{ interrupt: {} }] });
        yield* tick(900);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_transcript.delta", delta: "Fresh reply. " }),
        );
        yield* tick(200);
        yield* Queue.offer(
          harness.openAi(),
          event({
            type: "session.output_audio.delta",
            delta: base64(new Uint8Array(4_800).fill(6)),
          }),
        );
        yield* settle();
        expect(texts).toEqual([]);
        expect(audioFills(phone.heard)).toEqual([6]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("a short answer with no text, or only punctuation, plays in GPT-Live's voice", () =>
    Effect.gen(function* () {
      const texts: Array<string> = [];
      const harness = yield* makeHarness({ liveVoices: elevenLabs({ fill: 5, texts }) });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        const gpt = (fill: number) =>
          Queue.offer(
            harness.openAi(),
            event({
              type: "session.output_audio.delta",
              delta: base64(new Uint8Array(4_800).fill(fill)),
            }),
          );
        yield* gpt(9);
        yield* tick(1_000);
        expect(audioFills(phone.heard)).toEqual([]);
        yield* tick(1_000);
        expect(audioFills(phone.heard)).toEqual([9]);
        // The next answer says only "..." in text.
        yield* tick(1_500);
        yield* gpt(6);
        yield* Queue.offer(
          harness.openAi(),
          event({ type: "session.output_transcript.delta", delta: "... " }),
        );
        yield* settle(30);
        yield* tick(2_000);
        expect(texts).toEqual([]);
        expect(audioFills(phone.heard)).toEqual([9, 6]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("many answers behind a slow refused one all play, in order", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        liveVoices: elevenLabs({ fill: 5, limitOn: "One", slowOn: { One: 120 } }),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, ELEVEN_VOICE);
        const phone = yield* listen(bridge, sessionId);
        const words = ["One", "Two", "Three", "Four", "Five"];
        for (const [index, word] of words.entries()) {
          if (index > 0) yield* tick(1_100);
          yield* Queue.offer(
            harness.openAi(),
            event({
              type: "session.output_audio.delta",
              delta: base64(new Uint8Array(4_800).fill(10 + index)),
            }),
          );
          yield* Queue.offer(
            harness.openAi(),
            event({ type: "session.output_transcript.delta", delta: `${word}. ` }),
          );
        }
        yield* settle(250);
        expect(audioFills(phone.heard)).toEqual([10, 11, 12, 13, 14]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("an audio-only answer waits for the one before it", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        liveVoices: elevenLabs({ fill: 5, limitOn: "First", slowOn: { First: 120 } }),
      });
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
          event({ type: "session.output_transcript.delta", delta: "First. " }),
        );
        yield* tick(1_100);
        for (let piece = 0; piece < 32; piece += 1) {
          yield* Queue.offer(
            harness.openAi(),
            event({
              type: "session.output_audio.delta",
              delta: base64(new Uint8Array(4_800).fill(9)),
            }),
          );
        }
        // The second answer's no-text wait is over while the first is still with ElevenLabs.
        yield* tick(1_600);
        expect(audioFills(phone.heard)).toEqual([]);
        yield* settle(200);
        expect(audioFills(phone.heard)).toEqual([7, ...Array.from({ length: 32 }, () => 9)]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});
