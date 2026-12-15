import * as NodeAssert from "node:assert/strict";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { VoiceTranscribeError } from "@specweave-studio/contracts";

import * as ServerSettings from "../serverSettings.ts";
import { SCRIBE_MODEL_ID, ScribeFailure, transcribeElevenLabs } from "./elevenLabsTranscribe.ts";
import { scribeTrace, transcribeVoiceUtterance } from "./VoiceSpeech.ts";

const KEY = "xi-private-test-key";
const withKey = ServerSettings.layerTest({ voice: { elevenLabsApiKey: KEY } });
/** One second of silence: 16 kHz, 16-bit, mono. */
const second = Buffer.alloc(32_000).toString("base64");
const json = (body: unknown, status = 200) =>
  (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
const never = (async () => {
  throw new Error("no request expected");
}) as typeof fetch;

it.effect("sends the utterance once to Scribe with the key saved here", () =>
  Effect.gen(function* () {
    const calls: Array<{ url: string; key: string | null; form: FormData }> = [];
    const result = yield* transcribeVoiceUtterance({ pcm: second, language: "ru_RU" }, (async (
      url,
      init,
    ) => {
      calls.push({
        url: String(url),
        key: new Headers(init?.headers).get("xi-api-key"),
        form: init?.body as FormData,
      });
      return new Response(JSON.stringify({ text: " Привет, Перси. ", language_code: "ru" }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch);
    NodeAssert.deepEqual(result, { text: "Привет, Перси.", language: "ru" });
    NodeAssert.equal(calls.length, 1);
    NodeAssert.equal(calls[0]!.url, "https://api.elevenlabs.io/v1/speech-to-text");
    NodeAssert.equal(calls[0]!.key, KEY);
    const form = calls[0]!.form;
    NodeAssert.equal(form.get("model_id"), SCRIBE_MODEL_ID);
    NodeAssert.equal(form.get("file_format"), "pcm_s16le_16");
    NodeAssert.equal(form.get("tag_audio_events"), "false");
    // Only the language subtag of the phone's locale.
    NodeAssert.equal(form.get("language_code"), "ru");
    NodeAssert.equal((form.get("file") as Blob).size, 32_000);
  }).pipe(Effect.provide(withKey)),
);

it.effect("is unavailable, with no request, when no key is saved here", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(transcribeVoiceUtterance({ pcm: second }, never));
    NodeAssert.deepEqual(error, new VoiceTranscribeError({ reason: "unavailable" }));
  }).pipe(Effect.provide(ServerSettings.layerTest())),
);

it.effect("refuses an utterance over 60 s before any request", () =>
  Effect.gen(function* () {
    const tooLong = Buffer.alloc(60 * 32_000 + 2).toString("base64");
    const error = yield* Effect.flip(transcribeVoiceUtterance({ pcm: tooLong }, never));
    NodeAssert.equal(error.reason, "too-large");
  }).pipe(Effect.provide(withKey)),
);

it.effect("names a refusal, a limit, a failure or empty text, never the key or body", () =>
  Effect.gen(function* () {
    const cases = [
      [json({ detail: `${KEY} invalid` }, 401), "refused"],
      [json({}, 429), "limit"],
      [json({}, 500), "failed"],
      [json({ text: "  " }), "empty"],
      [
        (async () => {
          throw new Error(`connect failed ${KEY}`);
        }) as typeof fetch,
        "unreachable",
      ],
    ] as const;
    for (const [request, reason] of cases) {
      const error = yield* Effect.flip(transcribeVoiceUtterance({ pcm: second }, request));
      NodeAssert.equal(error.reason, reason);
      NodeAssert.doesNotMatch(JSON.stringify(error) + error.message, new RegExp(KEY));
    }
  }).pipe(Effect.provide(withKey)),
);

it("calls an ended wait a timeout", async () => {
  const deadline = new AbortController();
  deadline.abort(new DOMException("The operation timed out.", "TimeoutError"));
  const rejected = transcribeElevenLabs(
    { pcm: new Uint8Array(32_000) },
    KEY,
    deadline.signal,
    (async (_url, init) => {
      throw init?.signal?.reason;
    }) as typeof fetch,
  );
  await NodeAssert.rejects(rejected, (cause) => {
    NodeAssert.ok(cause instanceof ScribeFailure);
    NodeAssert.equal(cause.reason, "timeout");
    return true;
  });
});

it("records the transcription's span without its words or audio", () => {
  const ok = scribeTrace({
    pcmBase64Length: second.length,
    engineMs: 640.2,
    result: Result.succeed({ text: "Ship it." }),
  });
  NodeAssert.deepEqual(ok, {
    "voice.engine": "elevenlabs-scribe",
    "voice.audioMs": 1000,
    "voice.engineMs": 640,
    "voice.outcome": "text",
    "voice.characters": 8,
  });
  const failed = scribeTrace({
    pcmBase64Length: second.length,
    engineMs: 3,
    result: Result.fail(new VoiceTranscribeError({ reason: "timeout" })),
  });
  NodeAssert.equal(failed["voice.error"], "timeout");
});
