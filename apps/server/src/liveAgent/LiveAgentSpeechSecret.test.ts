import { expect, it } from "@effect/vitest";
import { LIVE_AGENT_CLOUD_SPEECH_MODEL } from "@specweave-studio/shared/liveAgent/protocol";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import {
  mintSpeechSecret,
  OPENAI_CLIENT_SECRETS_URL,
  SPEECH_SECRET_TIMEOUT_MS,
} from "./LiveAgentSpeechSecret.ts";

const KEY = "sk-test-SYNTHETIC-0000";
const SECRET = "ek_test_SYNTHETIC";
const key = Redacted.make(KEY);

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
}

/** A fetch that records each call and answers with `answer`. */
function fakeFetch(answer: (signal: AbortSignal) => Promise<Response>) {
  const sent: Sent[] = [];
  const send = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    return answer(init.signal!);
  }) as typeof fetch;
  return { send, sent };
}

it.effect("asks OpenAI for a two-hour transcription secret with the key, once", () =>
  Effect.gen(function* () {
    const { send, sent } = fakeFetch(async () =>
      Response.json({ value: SECRET, expires_at: 1_900_000_000, session: {} }),
    );
    expect(yield* mintSpeechSecret(key, send)).toEqual({
      secret: SECRET,
      expiresAtMs: 1_900_000_000_000,
      model: LIVE_AGENT_CLOUD_SPEECH_MODEL,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(OPENAI_CLIENT_SECRETS_URL);
    expect(sent[0]!.init.method).toBe("POST");
    expect(new Headers(sent[0]!.init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({
      expires_after: { anchor: "created_at", seconds: 7200 },
      session: {
        type: "transcription",
        audio: { input: { transcription: { model: LIVE_AGENT_CLOUD_SPEECH_MODEL } } },
      },
    });
  }),
);

it.effect("answers one fixed code for every failure, and never the key or OpenAI's text", () =>
  Effect.gen(function* () {
    const echo = (status: number) => async () =>
      Response.json({ error: { message: `Incorrect API key provided: ${KEY}` } }, { status });
    const cases: ReadonlyArray<readonly [() => Promise<Response>, string]> = [
      [echo(401), "key_rejected"],
      [echo(403), "key_rejected"],
      [echo(429), "speech_unavailable"],
      [echo(500), "speech_unavailable"],
      // A network error that quotes the request.
      [() => Promise.reject(new Error(`connect failed for Bearer ${KEY}`)), "speech_unavailable"],
      [async () => new Response("not json"), "speech_unavailable"],
      [async () => Response.json({ value: "", expires_at: 1 }), "speech_unavailable"],
      [async () => Response.json({ value: SECRET }), "speech_unavailable"],
      [async () => Response.json({ value: "a b", expires_at: 1 }), "speech_unavailable"],
    ];
    for (const [answer, code] of cases) {
      const { send, sent } = fakeFetch(answer);
      const result = yield* mintSpeechSecret(key, send);
      expect(result).toBe(code);
      expect(sent).toHaveLength(1);
    }
  }),
);

it.effect("gives up after ten seconds without an answer and stops the request", () =>
  Effect.gen(function* () {
    let aborted = false;
    const { send, sent } = fakeFetch(
      (signal) =>
        new Promise<Response>((_, reject) =>
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error(`aborted ${KEY}`));
          }),
        ),
    );
    const fiber = yield* Effect.forkChild(mintSpeechSecret(key, send));
    yield* TestClock.adjust(SPEECH_SECRET_TIMEOUT_MS - 1);
    expect(fiber.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust(1);
    expect(yield* Fiber.join(fiber)).toBe("speech_unavailable");
    expect(aborted).toBe(true);
    expect(sent).toHaveLength(1);
  }),
);
