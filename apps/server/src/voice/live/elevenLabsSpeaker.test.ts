// @effect-diagnostics globalTimers:off - the fake ElevenLabs runs on real timers, as fetch does.
import { test } from "vite-plus/test";
import * as NodeAssert from "node:assert/strict";

import {
  ELEVENLABS_LIVE_MODEL,
  makeElevenLabsSpeaker,
  takeSentences,
  type ElevenLabsFailure,
} from "./elevenLabsSpeaker.ts";

test("sentences are cut at their end; the rest waits unless final", () => {
  NodeAssert.deepEqual(takeSentences("Hello there. How are", { final: false, first: false }), {
    sentences: ["Hello there."],
    rest: "How are",
  });
  NodeAssert.deepEqual(takeSentences("Done! Really? Yes", { final: true, first: false }), {
    sentences: ["Done!", "Really?", "Yes"],
    rest: "",
  });
  // A number like 1.5 is not a sentence end.
  NodeAssert.deepEqual(takeSentences("It took 1.5 seconds", { final: false, first: false }), {
    sentences: [],
    rest: "It took 1.5 seconds",
  });
});

test("a long first piece is cut early at a comma; long text never waits forever", () => {
  const first =
    "Your build on the main branch finished a minute ago, and every check passed except one";
  const cut = takeSentences(`${first} more words here`, { final: false, first: true });
  NodeAssert.equal(cut.sentences[0], "Your build on the main branch finished a minute ago,");
  const long = "word ".repeat(80);
  const pieces = takeSentences(long, { final: false, first: false });
  NodeAssert.ok(pieces.sentences.length >= 1);
  NodeAssert.ok(pieces.sentences.every((piece) => piece.length <= 220));
});

/** A fake ElevenLabs: each request streams its text's bytes back after `delayMs`. */
const fakeElevenLabs = (options: {
  readonly status?: number;
  readonly delays?: Record<string, number>;
  readonly bodies?: Array<Record<string, unknown>>;
  readonly urls?: Array<string>;
  /** A 200 whose stream ends without a single sample. */
  readonly empty?: boolean;
}) =>
  (async (url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    options.bodies?.push(body);
    options.urls?.push(String(url));
    const signal = init?.signal;
    const delay = options.delays?.[String(body.text)] ?? 0;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, delay);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      });
    });
    if (options.status !== undefined && options.status !== 200) {
      return new Response('{"detail":"secret provider text"}', {
        status: options.status,
        headers: { "content-type": "application/json" },
      });
    }
    // Odd-sized chunks: the speaker must keep PCM16 samples whole.
    const bytes =
      options.empty === true
        ? new Uint8Array(1)
        : new TextEncoder().encode(`[${String(body.text)}]`);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 3));
        controller.enqueue(bytes.slice(3));
        controller.close();
      },
    });
    return new Response(stream, { headers: { "content-type": "audio/pcm" } });
  }) as typeof fetch;

const collect = () => {
  const chunks: Array<Uint8Array> = [];
  const failures: Array<ElevenLabsFailure> = [];
  let idle = 0;
  return {
    events: {
      audio: (pcm: Uint8Array) => void chunks.push(pcm),
      idle: () => void (idle += 1),
      failed: (reason: ElevenLabsFailure) => void failures.push(reason),
    },
    text: () => {
      const all = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
      let offset = 0;
      for (const chunk of chunks) {
        all.set(chunk, offset);
        offset += chunk.length;
      }
      return new TextDecoder().decode(all);
    },
    chunks,
    failures,
    idle: () => idle,
  };
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("sentences play in order even when a later one is ready first", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const urls: Array<string> = [];
  const out = collect();
  const speaker = makeElevenLabsSpeaker(
    {
      apiKey: "private-test-key",
      voiceId: "voice1",
      idleFlushMs: 20,
      request: fakeElevenLabs({ delays: { "First one.": 40 }, bodies, urls }),
    },
    out.events,
  );
  speaker.push("First one. Sec");
  speaker.push("ond one.");
  await wait(120);
  // Bytes of "[First one.][Second one.]", each chunk even-sized.
  NodeAssert.ok(out.chunks.every((chunk) => chunk.length % 2 === 0));
  NodeAssert.match(out.text(), /^\[First one\.\]\[Second one\.\]?$/);
  NodeAssert.equal(out.idle(), 1);
  NodeAssert.deepEqual(out.failures, []);
  NodeAssert.equal(bodies[0]?.model_id, ELEVENLABS_LIVE_MODEL);
  NodeAssert.equal(bodies[0]?.previous_text, undefined);
  NodeAssert.equal(bodies[1]?.previous_text, "First one.");
  NodeAssert.match(urls[0]!, /\/text-to-speech\/voice1\/stream\?output_format=pcm_24000$/);
});

test("text that stops arriving is spoken after the idle pause", async () => {
  const out = collect();
  const speaker = makeElevenLabsSpeaker(
    { apiKey: "k", voiceId: "v", idleFlushMs: 20, request: fakeElevenLabs({}) },
    out.events,
  );
  speaker.push("No full stop here");
  await wait(5);
  NodeAssert.equal(out.chunks.length, 0);
  await wait(80);
  NodeAssert.match(out.text(), /^\[No full stop here\]?$/);
});

test("cancel stops everything in flight and nothing old plays after it", async () => {
  const out = collect();
  const speaker = makeElevenLabsSpeaker(
    {
      apiKey: "k",
      voiceId: "v",
      idleFlushMs: 20,
      request: fakeElevenLabs({ delays: { "Old answer.": 50 } }),
    },
    out.events,
  );
  speaker.push("Old answer. ");
  await wait(10);
  speaker.cancel();
  speaker.push("New answer. ");
  await wait(120);
  NodeAssert.doesNotMatch(out.text(), /Old/);
  NodeAssert.match(out.text(), /New answer/);
  NodeAssert.deepEqual(out.failures, []);
});

test("a refusal fails once with a fixed reason and the speaker stops", async () => {
  const out = collect();
  const speaker = makeElevenLabsSpeaker(
    { apiKey: "k", voiceId: "v", idleFlushMs: 20, request: fakeElevenLabs({ status: 401 }) },
    out.events,
  );
  speaker.push("One. Two. ");
  await wait(60);
  NodeAssert.deepEqual(out.failures, ["refused"]);
  NodeAssert.equal(speaker.failed(), true);
  speaker.push("Three. ");
  await wait(30);
  NodeAssert.deepEqual(out.failures, ["refused"]);
  NodeAssert.equal(out.chunks.length, 0);
});

test("limits and unknown voices have their own reasons", async () => {
  for (const [status, reason] of [
    [429, "limit"],
    [404, "voice"],
  ] as const) {
    const out = collect();
    const speaker = makeElevenLabsSpeaker(
      { apiKey: "k", voiceId: "v", idleFlushMs: 20, request: fakeElevenLabs({ status }) },
      out.events,
    );
    speaker.push("Hi. ");
    await wait(40);
    NodeAssert.deepEqual(out.failures, [reason]);
  }
});

test("a silent answer from ElevenLabs is a failure, not a dropped reply", async () => {
  const out = collect();
  const speaker = makeElevenLabsSpeaker(
    { apiKey: "k", voiceId: "v", idleFlushMs: 20, request: fakeElevenLabs({ empty: true }) },
    out.events,
  );
  speaker.push("Hello there. ");
  await wait(40);
  NodeAssert.deepEqual(out.failures, ["invalid"]);
  NodeAssert.equal(out.chunks.length, 0);
});

test("punctuation alone is never sent to ElevenLabs", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const out = collect();
  const speaker = makeElevenLabsSpeaker(
    { apiKey: "k", voiceId: "v", idleFlushMs: 20, request: fakeElevenLabs({ bodies }) },
    out.events,
  );
  speaker.push("... ");
  speaker.flush();
  await wait(40);
  NodeAssert.deepEqual(bodies, []);
  NodeAssert.deepEqual(out.failures, []);
});

test("each answer's text reports its request and when it is all spoken", async () => {
  const out = collect();
  const requested: Array<number> = [];
  const drained: Array<[number, number]> = [];
  const speaker = makeElevenLabsSpeaker(
    { apiKey: "k", voiceId: "v", idleFlushMs: 20, request: fakeElevenLabs({}) },
    {
      ...out.events,
      requested: (tag) => void requested.push(tag),
      drained: (tag, pushes) => void drained.push([tag, pushes]),
    },
  );
  speaker.push("One. Two", 3);
  speaker.push(" more. ", 3);
  await wait(40);
  NodeAssert.deepEqual(requested, [3, 3]);
  NodeAssert.deepEqual(drained.at(-1), [3, 2]);
  // Punctuation only: nothing to request, drained at once.
  speaker.push("... ", 4);
  speaker.flush();
  await wait(10);
  NodeAssert.deepEqual(requested, [3, 3]);
  NodeAssert.deepEqual(drained.at(-1), [4, 1]);
});
