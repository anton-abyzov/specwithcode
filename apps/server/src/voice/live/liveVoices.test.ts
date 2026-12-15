import { it } from "@effect/vitest";
import { test } from "vite-plus/test";
import * as NodeAssert from "node:assert/strict";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import {
  elevenLabsVoicesFrom,
  gptLiveVoices,
  makeLiveVoices,
  resolveLiveVoice,
} from "./liveVoices.ts";

test("a start's voice: GPT-Live by name, ElevenLabs only when the account offers it", () => {
  const none = new Set<string>();
  const offered = new Set(["EXAVITQu4vr4xnSDxMaL"]);
  NodeAssert.deepEqual(resolveLiveVoice(undefined, offered), {
    id: "gpt:marin",
    gptVoice: "marin",
    elevenLabsVoiceId: null,
  });
  NodeAssert.deepEqual(resolveLiveVoice("gpt:cedar", none), {
    id: "gpt:cedar",
    gptVoice: "cedar",
    elevenLabsVoiceId: null,
  });
  NodeAssert.equal(resolveLiveVoice("gpt:nobody", offered).id, "gpt:marin");
  NodeAssert.deepEqual(resolveLiveVoice("elevenlabs:EXAVITQu4vr4xnSDxMaL", offered), {
    id: "elevenlabs:EXAVITQu4vr4xnSDxMaL",
    gptVoice: "marin",
    elevenLabsVoiceId: "EXAVITQu4vr4xnSDxMaL",
  });
  // No key, team rules refuse ElevenLabs, or a voice deleted from the account: the default at start.
  NodeAssert.equal(resolveLiveVoice("elevenlabs:EXAVITQu4vr4xnSDxMaL", none).id, "gpt:marin");
  NodeAssert.equal(resolveLiveVoice("elevenlabs:missing123", offered).id, "gpt:marin");
});

test("ElevenLabs voices: own voices first, a clean name and description, bad rows skipped", () => {
  const voices = elevenLabsVoicesFrom({
    voices: [
      {
        voice_id: "premade1",
        name: "Sarah - Mature, Reassuring, Confident",
        category: "premade",
        labels: { accent: "american", gender: "female", age: "young", use_case: "news" },
      },
      { voice_id: "own1", name: "Anton narrator", category: "cloned", description: "Calm." },
      { voice_id: "bare", name: "Bare", category: "premade" },
      { voice_id: "../bad", name: "Bad" },
      { voice_id: "noname" },
    ],
  });
  NodeAssert.deepEqual(voices, [
    { id: "elevenlabs:own1", name: "Anton narrator", provider: "elevenLabs", description: "Calm." },
    {
      id: "elevenlabs:premade1",
      name: "Sarah",
      provider: "elevenLabs",
      description: "Mature, Reassuring, Confident · American, female",
    },
    { id: "elevenlabs:bare", name: "Bare", provider: "elevenLabs" },
  ]);
  NodeAssert.deepEqual(elevenLabsVoicesFrom({ nothing: true }), []);
});

it.effect("the list adds ElevenLabs voices with a key, caches them and never leaks the key", () =>
  Effect.gen(function* () {
    let calls = 0;
    const request = (async (_url, options) => {
      calls += 1;
      NodeAssert.equal(new Headers(options?.headers).get("xi-api-key"), "private-test-key");
      return Response.json({ voices: [{ voice_id: "v1", name: "Roger", category: "premade" }] });
    }) as typeof fetch;
    const voices = yield* makeLiveVoices(Effect.succeed("private-test-key"), request);
    const first = yield* voices.list;
    const second = yield* voices.list;
    NodeAssert.equal(calls, 1);
    NodeAssert.equal(first.length, gptLiveVoices.length + 1);
    NodeAssert.equal(first.at(-1)?.id, "elevenlabs:v1");
    NodeAssert.deepEqual(second, first);
    NodeAssert.ok(!JSON.stringify(first).includes("private-test-key"));
    const key = yield* voices.elevenLabsKey;
    NodeAssert.equal(key === null ? null : Redacted.value(key), "private-test-key");
  }),
);

it.effect("no key or a failed fetch lists GPT-Live voices only", () =>
  Effect.gen(function* () {
    const none = yield* makeLiveVoices(Effect.succeed(null));
    NodeAssert.deepEqual(yield* none.list, gptLiveVoices);
    NodeAssert.equal(yield* none.elevenLabsKey, null);
    const refused = yield* makeLiveVoices(
      Effect.succeed("k"),
      (async () => new Response('{"detail":"bad key"}', { status: 401 })) as typeof fetch,
    );
    NodeAssert.deepEqual(yield* refused.list, gptLiveVoices);
  }),
);

/** Lets a refresh that runs beside the call finish: its promise chain is a few turns long. */
const settled = Effect.promise(async () => {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
});

it.effect("an old list answers at once and is read again beside the call", () =>
  Effect.gen(function* () {
    let calls = 0;
    let release: (() => void) | null = null;
    const request = (async () => {
      calls += 1;
      // The second read hangs until released: the list must not wait for it.
      if (calls === 2) await new Promise<void>((resolve) => (release = resolve));
      return Response.json({
        voices: [{ voice_id: `v${calls}`, name: "Roger", category: "premade" }],
      });
    }) as typeof fetch;
    const voices = yield* makeLiveVoices(Effect.succeed("k"), request);
    NodeAssert.equal((yield* voices.list).at(-1)?.id, "elevenlabs:v1");
    yield* TestClock.adjust("11 minutes");
    NodeAssert.equal((yield* voices.list).at(-1)?.id, "elevenlabs:v1");
    NodeAssert.equal(calls, 2);
    // Still refreshing: no third read is started.
    NodeAssert.equal((yield* voices.list).at(-1)?.id, "elevenlabs:v1");
    NodeAssert.equal(calls, 2);
    release!();
    yield* settled;
    NodeAssert.equal((yield* voices.list).at(-1)?.id, "elevenlabs:v2");
  }),
);

it.effect("a failed refresh keeps the list it had", () =>
  Effect.gen(function* () {
    let calls = 0;
    const request = (async () => {
      calls += 1;
      if (calls > 1) return new Response("{}", { status: 500 });
      return Response.json({ voices: [{ voice_id: "v1", name: "Roger", category: "premade" }] });
    }) as typeof fetch;
    const voices = yield* makeLiveVoices(Effect.succeed("k"), request);
    yield* voices.list;
    yield* TestClock.adjust("11 minutes");
    yield* voices.list;
    yield* settled;
    NodeAssert.equal((yield* voices.list).at(-1)?.id, "elevenlabs:v1");
  }),
);
