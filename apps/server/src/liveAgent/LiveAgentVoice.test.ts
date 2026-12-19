import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_LIVE_AUDIO_RECIPIENT,
  LIVE_AGENT_SHARE_SCREEN,
  LIVE_AGENT_VOICE_MAX_CHUNK_BYTES,
  parseVoiceChunk,
  type LiveAgentConfig,
  type LiveAgentVoiceChunk,
  type LiveAgentVoiceSend,
} from "@specweave-studio/shared/liveAgent/protocol";
import { TEAM_RULES_NONE, type TeamRulesState } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { TeamRules } from "../teamRules/TeamRules.ts";
import { makeFakeGptLive } from "../voice/live/gptLive.testkit.ts";
import type { GptLiveError } from "../voice/live/gptLivePort.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import { LiveAgentLiveVoice, LiveAgentVoiceWordMatch } from "./LiveAgentLiveVoice.ts";
import * as LiveAgentModels from "./LiveAgentModels.ts";
import * as LiveAgentSpend from "./LiveAgentSpend.ts";
import {
  BURST_QUIET_MS,
  GUARD_START_MS,
  HOLD_MS,
  lineTokens,
  OWN_AUDIO_MS,
  matchLine,
  ReplyGuard,
  ReplyWindowGuard,
  VOICE_WORD_MATCH,
  WINDOW_GAP_MS,
  type GuardOut,
  type GuardVerdict,
  type ReplyGate,
} from "./LiveAgentVoiceGuard.ts";
import {
  hearDelta,
  initialHeard,
  LiveAgentVoice,
  layer as voiceLayer,
  settleHeard,
  VOICE_SETTLE_MS,
  VOICE_TAIL_MS,
  voiceUsd,
} from "./LiveAgentVoice.ts";

const GRANT = "hands-voice-grant-1";
const SPEECH_KEY = "sk-test-SYNTHETIC-jarvis-voice";
const agreed = {
  recipients: ["OpenAI", LIVE_AGENT_LIVE_AUDIO_RECIPIENT],
  version: LIVE_AGENT_CONSENT_VERSION,
  share: LIVE_AGENT_SHARE_SCREEN,
  audio: [LIVE_AGENT_LIVE_AUDIO_RECIPIENT],
};
const CHOSEN = {
  ...LIVE_AGENT_DEFAULT_CONFIG,
  enabled: true,
  speechBackend: "openai-live",
  consent: agreed,
} as LiveAgentConfig;
const rulesWith = (ai: Record<string, unknown>) =>
  ({
    status: "active",
    rules: { ai },
    fingerprint: "f",
    warnings: [],
  }) as unknown as TeamRulesState;

/** 20 ms of a loud tone, and of silence: 960 bytes each. */
const VOICED = Buffer.from(
  Int16Array.from({ length: 480 }, (_, i) => (i % 2 === 0 ? 9000 : -9000)).buffer,
).toString("base64");
const QUIET = Buffer.alloc(960).toString("base64");
/** 100 ms of GPT-Live's silence, as it streams between replies. */
const SILENT = Buffer.alloc(4_800).toString("base64");
/** 100 ms of GPT-Live speaking. */
const VOICED_REPLY = Buffer.from(
  Int16Array.from({ length: 2_400 }, (_, i) => (i % 2 === 0 ? 9000 : -9000)).buffer,
).toString("base64");

interface World {
  config: LiveAgentConfig;
  grantOk: boolean;
  rules: TeamRulesState;
  key: string | null;
  capUsd: number;
  /** The strict word matcher instead of the shipped reply window. */
  wordMatch: boolean;
}

/** The voice service with a fake port, a real spend meter, and the grant and settings stubbed. */
const withVoice = <A, E>(
  world: Partial<World>,
  body: (tools: {
    readonly voice: LiveAgentVoice["Service"];
    readonly spend: LiveAgentSpend.LiveAgentSpend["Service"];
    readonly fake: Effect.Success<ReturnType<typeof makeFakeGptLive>>;
    readonly state: World;
  }) => Effect.Effect<A, E>,
  refuse?: GptLiveError["reason"],
) =>
  Effect.gen(function* () {
    const state: World = {
      config: CHOSEN,
      grantOk: true,
      rules: TEAM_RULES_NONE,
      key: SPEECH_KEY,
      capUsd: 2,
      wordMatch: false,
      ...world,
    };
    const fake = yield* makeFakeGptLive(refuse === undefined ? {} : { refuse });
    const models = Layer.succeed(LiveAgentModels.LiveAgentModels, {
      check: () =>
        Effect.sync(() =>
          state.grantOk
            ? { ok: true, grant: {}, config: state.config, jev: null }
            : { ok: false, error: "grant_revoked" },
        ),
      speechRefusal: () => Effect.succeed(null),
    } as never);
    const store = Layer.succeed(LiveAgentConfigLayer.LiveAgentConfigStore, {
      read: Effect.sync(() => state.config),
      speechKey: () => Effect.sync(() => (state.key === null ? null : Redacted.make(state.key))),
    } as never);
    const spendLayer = LiveAgentSpend.layer.pipe(
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "persi-voice-" })),
      Layer.provideMerge(NodeServices.layer),
    );
    const layer = voiceLayer.pipe(
      Layer.provideMerge(spendLayer),
      Layer.provide(Layer.mergeAll(models, store, fake.layer)),
      Layer.provide(Layer.succeed(LiveAgentLiveVoice, true)),
      Layer.provide(Layer.succeed(LiveAgentVoiceWordMatch, state.wordMatch)),
      Layer.provide(
        Layer.succeed(TeamRules, {
          current: Effect.sync(() => state.rules),
          forFolder: () => Effect.sync(() => state.rules),
        }),
      ),
    );
    return yield* Effect.gen(function* () {
      const spend = yield* LiveAgentSpend.LiveAgentSpend;
      yield* spend.open(GRANT, state.capUsd);
      return yield* body({ voice: yield* LiveAgentVoice, spend, fake, state });
    }).pipe(Effect.provide(layer));
  });

/** Lets forked fibers run; no time passes. */
const settle = Effect.gen(function* () {
  for (let i = 0; i < 40; i += 1) yield* Effect.yieldNow;
});

const read = (voice: LiveAgentVoice["Service"], config: LiveAgentConfig = CHOSEN) =>
  Effect.gen(function* () {
    const lines: LiveAgentVoiceChunk[] = [];
    const fiber = yield* Effect.forkChild(
      Stream.runForEach(voice.open(GRANT, config), (line) =>
        Effect.sync(() => {
          const chunk = parseVoiceChunk(line.trimEnd());
          if (chunk === null) throw new Error("unparsable voice line");
          lines.push(chunk);
        }),
      ),
    );
    yield* settle;
    const opened = lines.find((line) => line.t === "open");
    const id = opened?.t === "open" ? opened.voice : "";
    const send = (m: Record<string, unknown>) =>
      Effect.andThen(voice.send({ session: GRANT, voice: id, ...m } as LiveAgentVoiceSend), settle);
    return { lines, fiber, id, send };
  });

const kinds = (lines: readonly LiveAgentVoiceChunk[]) => lines.map((line) => line.t);
const tail = (lines: readonly LiveAgentVoiceChunk[]) => lines.slice(-2);

type FakeSession = Effect.Success<ReturnType<typeof makeFakeGptLive>>["sessions"][number];

/** 100 ms of reply audio as GPT-Live streams it: one chunk each 100 ms. */
const chunk = (session: FakeSession, delta: string) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("100 millis");
    yield* session.emit({ type: "session.output_audio.delta", delta });
    yield* settle;
  });

/** GPT-Live's silence between replies, `n` chunks of it. */
const quiet = (session: FakeSession, n: number) =>
  Effect.gen(function* () {
    for (let i = 0; i < n; i += 1) yield* chunk(session, SILENT);
  });

/**
 * The model says `text` after a pause: its words as output transcript, each a little ahead of its
 * 100 ms of voiced audio, as on the real socket.
 */
const speak = (session: FakeSession, text: string) =>
  Effect.gen(function* () {
    yield* quiet(session, 4);
    const words = text.split(" ");
    for (const [i, word] of words.entries()) {
      yield* session.emit({
        type: "session.output_transcript.delta",
        delta: i === 0 ? word : ` ${word}`,
      });
      yield* chunk(session, VOICED_REPLY);
    }
  });

/** The person said something and it settled as utterance 1. */
const heard = (session: FakeSession) =>
  Effect.gen(function* () {
    yield* session.emit({ type: "session.input_transcript.delta", event_id: "i1", delta: "Hi" });
    yield* TestClock.adjust(VOICE_SETTLE_MS);
    yield* settle;
  });

it("keeps one final per utterance and drops late punctuation and replays", () => {
  let state = initialHeard;
  const deltas: Array<[string, string]> = [
    ["e1", "Open"],
    ["e2", " main dot"],
    ["e2", " main dot"],
    ["e3", " py"],
  ];
  const texts = deltas.map(([id, delta], at) => {
    const step = hearDelta(state, delta, id, at);
    state = step.state;
    return step.chunk;
  });
  expect(texts.map((chunk) => chunk?.text ?? null)).toEqual([
    "Open",
    "Open main dot",
    null,
    "Open main dot py",
  ]);
  expect(settleHeard(state, 3 + VOICE_SETTLE_MS - 1).chunk).toBeNull();
  const final = settleHeard(state, 3 + VOICE_SETTLE_MS);
  expect(final.chunk).toEqual({ t: "transcript", item: 1, text: "Open main dot py", final: true });
  state = final.state;
  expect(settleHeard(state, 2_000).chunk).toBeNull();
  // The closing punctuation arrives after the reply began: no second utterance, no second final.
  state = hearDelta(state, ".", "e4", 2_100).state;
  expect(state.item).toBe(1);
  // Words that come after the final with nothing heard since are its late tail, not a new turn:
  // they come out as the corrected final of the same utterance.
  const tail = hearDelta(state, " now", "e6", 2_200, false);
  expect(tail).toEqual({
    state: expect.objectContaining({ item: 1, final: true }),
    chunk: { t: "transcript", item: 1, text: "Open main dot py now", final: true },
  });
  state = tail.state;
  const next = hearDelta(state, "Stop", "e5", 3_000);
  expect(next.chunk).toEqual({ t: "transcript", item: 2, text: "Stop", final: false });
});

it("does not settle an utterance until the tail after the person's last voiced frame came", () => {
  // The person stopped speaking at 0; GPT-Live's words lag behind with a gap of 950 ms.
  let state = hearDelta(initialHeard, "Open main dot py in VS", "e1", 0).state;
  expect(settleHeard(state, 950, 0).chunk).toBeNull();
  state = hearDelta(state, " Code", "e2", 1_000).state;
  expect(settleHeard(state, VOICE_TAIL_MS, 0).chunk).toBeNull();
  expect(settleHeard(state, 1_000 + VOICE_SETTLE_MS, 0).chunk).toEqual({
    t: "transcript",
    item: 1,
    text: "Open main dot py in VS Code",
    final: true,
  });
});

it("settles in steady room noise once the tail time after the last words passed", () => {
  const state = hearDelta(initialHeard, "Scroll down", "e1", 0).state;
  // Voiced frames keep coming after the words: the hold still ends.
  expect(settleHeard(state, VOICE_TAIL_MS - 1, VOICE_TAIL_MS - 1).chunk).toBeNull();
  expect(settleHeard(state, VOICE_TAIL_MS, VOICE_TAIL_MS).chunk).toMatchObject({ final: true });
});

// The content guard ---------------------------------------------------------------------------

it("matches a line only when its words, numbers, paths and negations were said", () => {
  // Pairs the real model produced on December 18, 2026, and the verdict the rule gives them.
  const cases: Array<[line: string, said: string, matches: boolean]> = [
    ["Opened main dot py in VS Code.", "Opened main dot py in VS Code.", true],
    ["Opened main.py in VS Code.", "Opened main dot py in VS Code.", true],
    [
      "I could not open main dot py. The file was not found, so nothing changed.",
      "I couldn't open main dot py because the file wasn't found, so nothing changed.",
      true,
    ],
    [
      "pnpm install finished, and Vite is running.",
      "pnpm install finished, and Vite is running.",
      true,
    ],
    [
      "I opened tsconfig and turned on strict mode.",
      "I opened the tsconfig and turned on strict mode.",
      true,
    ],
    // Reworded, shortened or wrong: this Mac speaks the line.
    ["Opened main dot py in VS Code.", "Done.", false],
    ["I opened the logs of the Kubernetes pod.", "I opened the pod logs.", false],
    [
      "I could not open main dot py. The file was not found, so nothing changed.",
      "I couldn't open it; the file wasn't found, so nothing changed.",
      false,
    ],
    [
      "That was refused. Purging the cache needs your confirmation on screen, so nothing was purged.",
      "That needs your confirmation on screen, so nothing was purged.",
      false,
    ],
    [
      "I purged the Cloudflare cache for the docs site.",
      "The Cloudflare cache for the docs site is purged.",
      false,
    ],
    // A refusal never comes out as a success, and numbers and paths never change.
    ["Nothing was purged.", "It was purged.", false],
    ["I could not open main.py.", "I could open main.py.", false],
    ["3 tests failed.", "3 tests passed.", false],
    ["Closed 3 windows.", "Closed 4 windows.", false],
    ["Closed 3 windows.", "Closed three windows.", true],
    ["Opened apps/web/src/main.ts.", "Opened apps slash web slash src slash main dot ts.", true],
    ["Opened apps/web/src/main.ts.", "Opened apps slash web slash main dot ts.", false],
    // No extra sentence.
    ["Opened main.py.", "Opened main.py. I also closed the old tab.", false],
    ["Opened main.py.", "Opened main.py now.", true],
    // Numbers, path parts and negations are compared as written and never joined.
    ["PR 205 was merged.", "PR twenty five was merged.", false],
    ["Line 405 failed.", "Line forty five failed.", false],
    ["Purged 2 caches under docs/site.", "Purged 2 caches under doc slash site.", false],
    ["Purged 2 caches under docs/site.", "Purged two caches under docs slash site.", true],
    ["Opened src/tests/main.py.", "Opened src slash test slash main dot py.", false],
    ["The key is nowhere in the repo.", "The key is now here in the repo.", false],
    ["Opened tsconfig.json.", "Opened ts config dot json.", true],
  ];
  for (const [line, said, matches] of cases)
    expect(matchLine(line, said).matches, `${line} / ${said}`).toBe(matches);
  expect(lineTokens("couldn't")).toEqual([
    { w: "could", raw: "could", critical: false, filler: false },
    { w: "not", raw: "not", critical: true, filler: false },
  ]);
});

/** A guard run on a script of timed events, recording what played when. */
const runGuard = (
  events: ReadonlyArray<
    | readonly [at: number, kind: "say", line: number, text: string]
    | readonly [at: number, kind: "text", delta: string]
    | readonly [at: number, kind: "audio", voiced: boolean]
  >,
  guard: ReplyGate = new ReplyGuard(),
) => {
  const played: Array<{ readonly at: number; readonly chunk: number }> = [];
  const verdicts: Array<{ readonly line: number; readonly spoken: boolean }> = [];
  let now = 0;
  const take = (out: GuardOut) => {
    for (const chunk of out.play) played.push({ at: now, chunk: chunk.at });
    verdicts.push(...out.verdicts);
  };
  for (const event of events) {
    now = event[0];
    if (event[1] === "say") take(guard.say(event[2], event[3], now));
    else if (event[1] === "text") take(guard.transcript(event[2], now));
    else take(guard.audio({ at: now, pcm: "", ms: 100, voiced: event[2] }));
  }
  take(guard.time(now + 10_000));
  return { played, verdicts };
};

/** The events of a guard run in time order. */
const inOrder = (events: Parameters<typeof runGuard>[0]) => [...events].sort((a, b) => a[0] - b[0]);

/** `text` said from `at`: one word every 200 ms, its audio 150 ms after its text, then quiet. */
const said = (at: number, text: string) => {
  const out: Array<readonly [number, "text", string] | readonly [number, "audio", boolean]> = [];
  const words = text.split(" ");
  for (const [i, word] of words.entries()) {
    out.push([at + i * 200, "text", i === 0 ? word : ` ${word}`]);
    out.push([at + i * 200 + 150, "audio", true], [at + i * 200 + 250, "audio", true]);
  }
  const end = at + words.length * 200 + 150;
  for (let t = end; t < end + 600; t += 100) out.push([t, "audio", false]);
  return out;
};

it("plays the line's span only, held a moment, and never the model's own words around it", () => {
  const { played, verdicts } = runGuard([
    [0, "say", 1, "Opened main.py in VS Code."],
    ...said(100, "Sure, opening it now."),
    ...said(2_000, "Opened main.py in VS Code."),
    ...said(4_000, "Let me know if you need anything else."),
  ]);
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  // Every chunk played is from the line's span, and none plays before it is HOLD_MS old.
  expect(played.length).toBeGreaterThan(0);
  for (const { at, chunk } of played) {
    expect(chunk).toBeGreaterThanOrEqual(2_000);
    expect(chunk).toBeLessThan(4_000);
    expect(at - chunk).toBeGreaterThanOrEqual(HOLD_MS);
  }
});

it("stops a span that turns into something else, and gives the line to this Mac", () => {
  // The refusal starts right, then turns into a success: nothing after the turn plays.
  const { played, verdicts } = runGuard([
    [0, "say", 1, "I could not open main.py, so nothing changed."],
    ...said(500, "I could open main.py and saved it."),
  ]);
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
  // "open" came at 900 ms where "not" belonged: its audio (from 1,050 ms) never plays.
  for (const { chunk } of played) expect(chunk).toBeLessThan(900 + 150);
});

it("plays a line that opens with a filler word, sent in one delta with the next", () => {
  // As on the real socket: the model's own sentence, then "That was" in one delta, its audio
  // 150 ms after. "That" is filler, so the next word must still count as the sentence start.
  const quiet = (from: number, to: number) => {
    const out: Array<readonly [number, "audio", boolean]> = [];
    for (let t = from; t < to; t += 100) out.push([t, "audio", false]);
    return out;
  };
  const voiced = (from: number, to: number) => {
    const out: Array<readonly [number, "audio", boolean]> = [];
    for (let t = from; t < to; t += 100) out.push([t, "audio", true]);
    return out;
  };
  const { played, verdicts } = runGuard(
    [
      ...said(0, "I'll check the cache options."),
      [2_500, "say", 1, "That was refused."] as const,
      ...quiet(1_950, 3_150),
      [3_000, "text", " That was"] as const,
      [3_120, "text", " refused"] as const,
      ...voiced(3_150, 3_750),
      [3_300, "text", "."] as const,
      ...quiet(3_750, 4_400),
    ].sort((a, b) => a[0] - b[0]),
  );
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(played.length).toBeGreaterThan(0);
  for (const { chunk } of played) expect(chunk).toBeGreaterThanOrEqual(3_150);
});

it("keeps a word's first letters that came during the quiet before its audio", () => {
  // As on the real socket: "P" of "Pnpm" arrives while the reply is still quiet, "npm" later.
  // A quiet ends a line's last word, but must not cut a word whose sound has not begun.
  const events: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "say", 1, "pnpm install finished."],
    [1_000, "text", "\n\n P"],
    [1_120, "text", "npm"],
    [1_640, "text", " install"],
    [2_100, "text", " finished"],
    [2_300, "text", "."],
  ];
  for (let t = 5; t < 1_800; t += 100) events.push([t, "audio", false]);
  for (let t = 1_805; t < 2_600; t += 100) events.push([t, "audio", true]);
  for (let t = 2_605; t < 3_300; t += 100) events.push([t, "audio", false]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(played.map(({ chunk }) => chunk).slice(0, 1)).toEqual([1_805]);
});

it("gives a line to this Mac when no matching words come in time", () => {
  const { played, verdicts } = runGuard([
    [0, "say", 1, "Opened main.py."],
    [GUARD_START_MS + 1, "audio", false],
  ]);
  expect(played).toEqual([]);
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
});

it("never plays a line from its middle when its audio began before its words", () => {
  // The line's audio starts 400 ms before its text, inside a burst already under way: it could
  // only be heard from the middle, so this Mac says it all.
  const events: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "say", 1, "I opened the logs of the pod."],
  ];
  for (let t = 100; t < 3_000; t += 100) events.push([t, "audio", true]);
  ["I", " opened", " the", " logs", " of", " the", " pod."].forEach((word, i) =>
    events.push([500 + i * 200, "text", word]),
  );
  for (let t = 3_000; t < 3_000 + BURST_QUIET_MS * 3; t += 100) events.push([t, "audio", false]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(played).toEqual([]);
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
});

/**
 * `text` as the real socket sends it (run 9, December 18, 2026): one word per delta, each word's
 * text and its first voiced chunk arriving together, 300 ms a word, a closing "." as a delta of
 * its own, then quiet. `perDelta` words share a delta. Returns when each word's text arrived.
 */
const wire = (at: number, text: string, perDelta = 1) => {
  const events: Array<readonly [number, "text", string] | readonly [number, "audio", boolean]> = [];
  const words = text.split(" ");
  const arrivals: number[] = [];
  for (let i = 0; i < words.length; i += perDelta) {
    const t = at + (i / perDelta) * 300;
    let delta = words.slice(i, i + perDelta).join(" ");
    const last = i + perDelta >= words.length;
    if (last && delta.endsWith(".")) delta = delta.slice(0, -1);
    events.push([t, "text", ` ${delta}`]);
    for (let k = 0; k < perDelta && i + k < words.length; k += 1) arrivals.push(t);
    if (last && delta !== words.slice(i, i + perDelta).join(" "))
      events.push([t + 150, "text", "."]);
  }
  const end = at + Math.ceil(words.length / perDelta) * 300;
  for (let t = at; t < end; t += 100) events.push([t, "audio", true]);
  for (let t = end; t < end + 800; t += 100) events.push([t, "audio", false]);
  return { events, arrivals };
};

it("plays no audio of a wrong word, the last one included, when text and audio arrive together", () => {
  const cases: Array<[line: string, said: string, wrong: number]> = [
    ["Opened main dot py in VS Codium.", "Opened main dot py in VS Code.", 6],
    [
      "The deploy to the production cluster was refused.",
      "The deploy to the production cluster was approved.",
      7,
    ],
    ["Opened main dot js in VS Code.", "Opened main dot py in VS Code.", 3],
    ["Purged 2 caches under docs/web.", "Purged 2 caches under docs slash site.", 6],
  ];
  for (const [line, spoken, wrong] of cases) {
    const { events, arrivals } = wire(1_000, spoken);
    const { played, verdicts } = runGuard(
      [[0, "say", 1, line] as const, ...events].sort((a, b) => a[0] - b[0]),
    );
    expect(verdicts, line).toEqual([{ line: 1, spoken: false }]);
    expect(played.length, line).toBeGreaterThan(0);
    for (const { chunk } of played) expect(chunk, line).toBeLessThan(arrivals[wrong]!);
  }
  // The same timing with the right words plays the whole line, and keeps it.
  const { events } = wire(1_000, "Opened main dot py in VS Code.");
  const { played, verdicts } = runGuard(
    [[0, "say", 1, "Opened main dot py in VS Code."] as const, ...events].sort(
      (a, b) => a[0] - b[0],
    ),
  );
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(played.map(({ chunk }) => chunk)).toEqual(
    Array.from({ length: 21 }, (_, i) => 1_000 + i * 100),
  );
  // Once its first words matched (at 1,600 ms), no chunk waits much past HOLD_MS: a word whose
  // letters already are the line's, and a last word closed by its ".", are not held for more.
  for (const { at, chunk } of played)
    if (chunk >= 1_600) expect(at - chunk).toBeLessThanOrEqual(HOLD_MS + 100);
});

it("holds a number until it is whole, so a longer number plays none of itself", () => {
  // "3" arrives, then "0" 400 ms later as its own piece: "30" is not the line's "3".
  const events: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "say", 1, "Closed all 3 windows."],
    [1_000, "text", "Closed"],
    [1_300, "text", " all"],
    [1_600, "text", " 3"],
    [2_000, "text", "0"],
    [2_200, "text", " windows"],
    [2_500, "text", "."],
  ];
  for (let t = 1_000; t < 2_700; t += 100) events.push([t, "audio", true]);
  for (let t = 2_700; t < 3_500; t += 100) events.push([t, "audio", false]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
  expect(played.length).toBeGreaterThan(0);
  for (const { chunk } of played) expect(chunk).toBeLessThan(1_600);
});

it("keeps a line that was said when a later word ends the span, so this Mac does not repeat it", () => {
  // Two lines in one span: the second turns wrong with no pause between them.
  const two = wire(1_000, "Tests passed. The build is broken.");
  const first = runGuard(
    [
      [0, "say", 1, "Tests passed."] as const,
      [10, "say", 2, "The build is ready."] as const,
      ...two.events,
    ].sort((a, b) => a[0] - b[0]),
  );
  expect(first.verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: false },
  ]);
  expect(first.played.map(({ chunk }) => chunk)).toContain(1_000);
  for (const { chunk } of first.played) expect(chunk).toBeLessThan(two.arrivals[5]!);
  // An extra sentence right after the line, with no quiet: the line stays said, and the extra
  // words never play.
  const extra = wire(1_000, "Opened main.py. The container is being killed.");
  const second = runGuard(
    [[0, "say", 1, "Opened main.py."] as const, ...extra.events].sort((a, b) => a[0] - b[0]),
  );
  expect(second.verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(second.played.map(({ chunk }) => chunk)).toContain(1_000);
  for (const { chunk } of second.played) expect(chunk).toBeLessThan(extra.arrivals[2]!);
});

it("never takes a changed number or negation for the line, however the words are grouped", () => {
  for (const [line, spoken] of [
    ["PR 205 was merged.", "PR twenty five was merged."],
    ["The key is nowhere in the repo.", "The key is now here in the repo."],
    ["Purged 2 caches under docs/site.", "Purged 2 caches under doc slash site."],
  ] as const)
    for (const perDelta of [1, 2]) {
      const { events } = wire(1_000, spoken, perDelta);
      const { verdicts } = runGuard(
        [[0, "say", 1, line] as const, ...events].sort((a, b) => a[0] - b[0]),
      );
      expect(verdicts, `${line} / ${perDelta}`).toEqual([{ line: 1, spoken: false }]);
    }
});

it("refuses a span whose first burst begins after more than its first words were written", () => {
  // The model's own audio runs on while the line's words are written; the next burst begins
  // only after five of them: that audio would be the line from its middle.
  const events: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "say", 1, "I opened the logs of the Kubernetes pod."],
  ];
  for (let t = 100; t < 1_800; t += 100) events.push([t, "audio", true]);
  ["I", " opened", " the", " logs", " of", " the", " Kubernetes"].forEach((word, i) =>
    events.push([500 + i * 150, "text", word]),
  );
  for (let t = 1_800; t < 2_200; t += 100) events.push([t, "audio", false]);
  for (let t = 2_200; t < 2_800; t += 100) events.push([t, "audio", true]);
  events.push([2_300, "text", " pod."]);
  for (let t = 2_800; t < 3_600; t += 100) events.push([t, "audio", false]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(played).toEqual([]);
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
});

it("plays nothing until the line's first words matched, even when they come slowly", () => {
  // "Opened" matches, then the model says something else 600 ms later: nothing played.
  const events: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "say", 1, "Opened main.py."],
    [1_000, "text", "Opened"],
    [1_600, "text", " Safari"],
    [2_200, "text", "."],
  ];
  for (let t = 1_000; t < 2_400; t += 100) events.push([t, "audio", true]);
  for (let t = 2_400; t < 5_000; t += 100) events.push([t, "audio", false]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(played).toEqual([]);
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
});

it("stops a span that plays far longer than its line takes to say", () => {
  // Each word matches, but slowly, under unbroken audio: the line takes 1 s plus 80 ms a letter
  // to say, and no more than twice that plays.
  const line = "Opened main.py.";
  const events: Array<Parameters<typeof runGuard>[0][number]> = [[0, "say", 1, line]];
  ["Opened", " main", " dot", " py", "."].forEach((word, i) =>
    events.push([1_000 + i * 2_000, "text", word]),
  );
  for (let t = 1_000; t < 12_000; t += 100) events.push([t, "audio", true]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(played.length * 100).toBeLessThanOrEqual((1_000 + 80 * line.length) * 2);
  expect(played.length).toBeGreaterThan(0);
  expect(verdicts).toEqual([{ line: 1, spoken: false }]);
});

it("never takes the burst of the model's own word as the line's audio", () => {
  // "Sure." is the model's own; its audio begins right after the line's first words were
  // written. Only the next burst, OWN_AUDIO_MS or more after it, is the line's.
  const events: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "say", 1, "Opened main.py."],
    [1_000, "text", "Sure."],
    [1_150, "text", " Opened"],
    [1_250, "text", " main.py"],
    [1_350, "text", "."],
  ];
  const line = 1_000 + OWN_AUDIO_MS + 100;
  for (let t = 1_200; t < 1_400; t += 100) events.push([t, "audio", true]);
  for (let t = 1_400; t < line; t += 100) events.push([t, "audio", false]);
  for (let t = line; t < 2_300; t += 100) events.push([t, "audio", true]);
  for (let t = 2_300; t < 3_000; t += 100) events.push([t, "audio", false]);
  const { played, verdicts } = runGuard(events.sort((a, b) => a[0] - b[0]));
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(played.length).toBeGreaterThan(0);
  for (const { chunk } of played) expect(chunk).toBeGreaterThanOrEqual(line);
});

// The reply window: the shipped gate (owner decision, December 18, 2026) -----------------------

it("ships the reply window, with the word matcher off", () => {
  expect(VOICE_WORD_MATCH).toBe(false);
});

it("plays a reworded line inside its window, and nothing before the line or after the window", () => {
  const window = () => new ReplyWindowGuard();
  const { played, verdicts } = runGuard(
    inOrder([
      // The model talks before Persi released anything: silent.
      ...said(0, "Sure, let me look."),
      [1_000, "say", 1, "Opened main.py in VS Code."],
      // It rewords the line: it plays once two of the line's words came ("main", "dot").
      ...said(1_500, "Done, main dot py is open in Code."),
      // After the window closed the model talks on: silent again.
      ...said(1_500 + 8 * 200 + WINDOW_GAP_MS + 500, "Anything else?"),
    ]),
    window(),
  );
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(played.length).toBeGreaterThan(0);
  for (const { at, chunk } of played) {
    // Held only until "py" came; every later chunk plays as it comes.
    expect(at).toBe(Math.max(chunk, 1_500 + 3 * 200));
    expect(chunk).toBeGreaterThanOrEqual(1_500);
    expect(chunk).toBeLessThan(1_500 + 8 * 200 + WINDOW_GAP_MS);
  }
  // Its last voiced chunk plays: nothing of the tail is cut.
  expect(played.map(({ chunk }) => chunk)).toContain(1_500 + 7 * 200 + 250);
});

it("keeps the reply's tail across a pause longer than a burst gap", () => {
  const { played, verdicts } = runGuard(
    [
      [0, "say", 1, "Opened the folder. Two files changed."],
      [450, "text", "Opened the folder."],
      [500, "audio", true],
      [600, "audio", true],
      // A 400 ms pause between the two sentences.
      [700, "audio", false],
      [800, "audio", false],
      [900, "audio", false],
      [1_000, "audio", false],
      [1_050, "text", " Two files changed."],
      [1_100, "audio", true],
      [1_200, "audio", true],
      [1_300, "audio", false],
    ],
    new ReplyWindowGuard(),
  );
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  // Both sentences play whole; the quiet past the burst gap is only shortened.
  expect(played.map(({ chunk }) => chunk)).toEqual([500, 600, 700, 800, 900, 1_100, 1_200, 1_300]);
});

it("keeps the model's own answer silent when it is still running as the line arrives, across its pauses", () => {
  const own: Array<Parameters<typeof runGuard>[0][number]> = [
    [0, "text", "Which config"],
    [50, "audio", true],
    [100, "audio", true],
    [150, "say", 1, "Opened main.py."],
    // The same answer runs on, then pauses longer than a burst gap and goes on again.
    [200, "text", " file"],
    [200, "audio", true],
    [300, "audio", false],
    [400, "audio", false],
    [500, "audio", false],
    [600, "audio", false],
    [650, "text", " do you mean?"],
    [700, "audio", true],
    [800, "audio", true],
    [900, "audio", false],
  ];
  // GPT-Live never says the line: nothing plays, and this Mac speaks it.
  const skipped = runGuard(own, new ReplyWindowGuard());
  expect(skipped.played).toEqual([]);
  expect(skipped.verdicts).toEqual([{ line: 1, spoken: false }]);
  // It says the line after its own question: only the line plays.
  const { played, verdicts } = runGuard(
    [
      ...own,
      [1_500, "text", " I opened main dot py."],
      [1_600, "audio", true],
      [1_700, "audio", true],
      [1_800, "audio", false],
    ],
    new ReplyWindowGuard(),
  );
  expect(played.map(({ chunk }) => chunk)).toEqual([1_600, 1_700, 1_800]);
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
});

it("never plays a sentence that adds to the line: an action, a number or a not of its own", () => {
  const line = "pnpm install added 248 packages in 6.5 seconds.";
  // The real model on December 18, 2026: it reworded the line, then claimed a step of its own.
  const added = runGuard(
    inOrder([
      [0, "say", 1, line],
      ...said(800, "pnpm install finished, adding 248 packages."),
      ...said(2_900, "Starting Vite now."),
    ]),
    new ReplyWindowGuard(),
  );
  expect(added.verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(added.played.length).toBeGreaterThan(0);
  for (const { chunk } of added.played) expect(chunk).toBeLessThan(2_900);
  // A count that is not the line's stops the sentence where it came, and this Mac speaks the
  // line: what played of it no longer says it.
  for (const reply of ["pnpm install added 300 packages.", "pnpm install did not add packages."]) {
    const wrong = runGuard(
      inOrder([[0, "say", 1, line], ...said(800, reply)]),
      new ReplyWindowGuard(),
    );
    const stop = 800 + reply.split(" ").findIndex((w) => /300|not/.test(w)) * 200;
    for (const { chunk } of wrong.played) expect(chunk, reply).toBeLessThan(stop + 200);
    expect(wrong.verdicts, reply).toEqual([{ line: 1, spoken: false }]);
  }
});

it("never takes the model's plan of its own, or a sentence begun before a line, as that line", () => {
  const line = "I purged the Cloudflare cache for the docs site.";
  // "I'll check ..." shares the line's words but is a step still to come: it never plays.
  const plan = [
    [0, "say", 1, line],
    ...said(500, "I'll check the Cloudflare context and the docs site cache."),
  ] as const;
  const planned = runGuard(inOrder(plan), new ReplyWindowGuard());
  expect(planned.played).toEqual([]);
  expect(planned.verdicts).toEqual([{ line: 1, spoken: false }]);
  const { played, verdicts } = runGuard(
    inOrder([...plan, ...said(3_500, "I purged the Cloudflare cache for the docs site.")]),
    new ReplyWindowGuard(),
  );
  expect(played.length).toBeGreaterThan(0);
  for (const { chunk } of played) expect(chunk).toBeGreaterThanOrEqual(3_500);
  expect(verdicts).toEqual([{ line: 1, spoken: true }]);
  // A sentence that began before the second line went up says the first one only.
  const joined = runGuard(
    [
      [0, "say", 1, "Opening main.py."],
      [100, "text", "Opening main dot"],
      [150, "audio", true],
      [200, "say", 2, "Opened main.py."],
      [250, "audio", true],
      [300, "text", " py."],
      [350, "audio", true],
      [450, "audio", false],
    ],
    new ReplyWindowGuard(),
  );
  expect(joined.verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: false },
  ]);
});

it("gives the line to this Mac on time while the model talks on about something else", () => {
  const guard = new ReplyWindowGuard();
  const verdicts: Array<{ at: number; verdict: GuardVerdict }> = [];
  const take = (at: number, out: GuardOut) => {
    expect(out.play).toEqual([]);
    for (const verdict of out.verdicts) verdicts.push({ at, verdict });
  };
  take(0, guard.say(1, "Opened main.py.", 0));
  for (const event of inOrder(
    said(300, "Sure, which project do you mean? Tell me more about it."),
  )) {
    const at = event[0];
    if (event[1] === "text") take(at, guard.transcript(event[2], at));
    else if (event[1] === "audio")
      take(at, guard.audio({ at, pcm: "", ms: 100, voiced: event[2] }));
  }
  for (let at = 3_000; at < 10_000; at += 100) {
    if (at % 1_000 === 0) take(at, guard.transcript(" And more of its own", at));
    take(at, guard.audio({ at, pcm: "", ms: 100, voiced: true }));
  }
  expect(verdicts).toEqual([{ at: GUARD_START_MS + 100, verdict: { line: 1, spoken: false } }]);
});

it("gives the line to this Mac when no reply starts in time", () => {
  const guard = new ReplyWindowGuard();
  expect(guard.say(1, "Opened main.py.", 0)).toEqual({ play: [], verdicts: [] });
  expect(guard.pending).toBe(1);
  expect(guard.dueAt).toBe(GUARD_START_MS + 1);
  expect(guard.time(GUARD_START_MS)).toEqual({ play: [], verdicts: [] });
  expect(guard.time(GUARD_START_MS + 1).verdicts).toEqual([{ line: 1, spoken: false }]);
  expect(guard.pending).toBe(0);
  // The window is closed: later audio stays silent.
  expect(guard.audio({ at: GUARD_START_MS + 500, pcm: "", ms: 100, voiced: true }).play).toEqual(
    [],
  );
});

it("drops the rest on a talk press: a started reply was said, a line not yet started goes to this Mac", () => {
  const started = new ReplyWindowGuard();
  started.say(1, "Opened main.py.", 0);
  started.transcript("Opened main.py.", 400);
  expect(started.audio({ at: 500, pcm: "", ms: 100, voiced: true }).play).toHaveLength(1);
  expect(started.interrupt(600).verdicts).toEqual([{ line: 1, spoken: true }]);
  expect(started.audio({ at: 700, pcm: "", ms: 100, voiced: true }).play).toEqual([]);
  const waiting = new ReplyWindowGuard();
  waiting.say(1, "Opened main.py.", 0);
  expect(waiting.close(100).verdicts).toEqual([{ line: 1, spoken: false }]);
});

it("joins a second line to an open window and stops at twice the lines' speaking time", () => {
  const guard = new ReplyWindowGuard();
  const verdicts: GuardVerdict[] = [];
  const take = (out: GuardOut) => (verdicts.push(...out.verdicts), out.play.length);
  const voiced = (at: number) => take(guard.audio({ at, pcm: "", ms: 100, voiced: true }));
  const quiet = (at: number) => take(guard.audio({ at, pcm: "", ms: 100, voiced: false }));
  guard.say(1, "Done.", 0);
  guard.transcript("Done.", 50);
  let played = 0;
  for (let at = 100; at <= 1_000; at += 100) played += voiced(at);
  for (let at = 1_100; at <= 1_400; at += 100) played += quiet(at);
  guard.say(2, "Saved.", 1_150);
  guard.transcript(" Saved.", 1_450);
  // Each line may play twice its speaking time (1,000 ms plus 80 ms a character).
  let at = 1_500;
  for (; at <= 10_000; at += 100) played += voiced(at);
  const budget = 2 * (1_000 + 80 * "Done.".length) + 2 * (1_000 + 80 * "Saved.".length);
  expect(played * 100).toBe(Math.floor(budget / 100) * 100);
  // Audio that no longer plays does not hold the verdicts back.
  take(guard.time(at + WINDOW_GAP_MS));
  expect(verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: true },
  ]);
});

it("gives a joined line to this Mac when none of its own audio played", () => {
  // Its reply comes only after the budget ran out: nothing of it plays, so it was not said.
  const guard = new ReplyWindowGuard();
  const audio = (at: number, voiced = true) => guard.audio({ at, pcm: "", ms: 100, voiced });
  guard.say(1, "Done.", 0);
  guard.transcript("Done.", 50);
  for (let at = 100; at <= 2_900; at += 100) audio(at);
  guard.say(2, "Saved.", 2_950);
  for (let at = 3_000; at <= 6_500; at += 100) audio(at);
  for (let at = 6_600; at <= 7_000; at += 100) audio(at, false);
  guard.transcript(" Saved.", 7_050);
  for (let at = 7_100; at <= 7_500; at += 100) expect(audio(at).play).toEqual([]);
  expect(guard.time(9_500).verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: false },
  ]);
  // A pause inside the first line's reply is not the joined line's reply.
  const paused = runGuard(
    [
      [0, "say", 1, "Checking the pods."],
      [150, "text", "Checking the pods."],
      [200, "audio", true],
      [300, "audio", true],
      [350, "say", 2, "3 of 12 pods are restarting."],
      [400, "audio", true],
      [500, "audio", false],
      [600, "audio", false],
      [700, "audio", false],
      [800, "audio", false],
      [850, "text", " Still checking the pods."],
      [900, "audio", true],
      [1_000, "audio", true],
      [1_100, "audio", false],
    ],
    new ReplyWindowGuard(),
  );
  expect(paused.verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: false },
  ]);
});

it("waits for a joined line's own reply after the first one went quiet", () => {
  const guard = new ReplyWindowGuard();
  const voiced = (at: number) => guard.audio({ at, pcm: "", ms: 100, voiced: true });
  guard.say(1, "Checking.", 0);
  guard.transcript("Checking.", 150);
  expect(voiced(200).play).toHaveLength(1);
  expect(voiced(300).play).toHaveLength(1);
  guard.say(2, "Opened main.py.", 1_300);
  // The model starts the result 1.6 s after "Checking." ended: past the gap, inside its own time.
  expect(guard.time(1_900).verdicts).toEqual([]);
  guard.transcript(" Opened main.py.", 1_850);
  expect(voiced(1_900).play).toHaveLength(1);
  expect(guard.time(1_900 + WINDOW_GAP_MS + 1).verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: true },
  ]);
  // Read on with no pause, a joined line is said too: this Mac does not say it again.
  const runOn = runGuard(
    [
      [0, "say", 1, "Checking."],
      [150, "text", "Checking."],
      [200, "audio", true],
      [300, "audio", true],
      [350, "say", 2, "Opened main.py."],
      [400, "text", " Opened main.py."],
      ...Array.from({ length: 12 }, (_, i) => [400 + i * 100, "audio", true] as const),
      [1_600, "audio", false],
    ],
    new ReplyWindowGuard(),
  );
  expect(runOn.verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: true },
  ]);
  // A joined line the model never starts goes to this Mac, and the first stays said.
  const skipped = new ReplyWindowGuard();
  skipped.say(1, "Checking.", 0);
  skipped.transcript("Checking.", 150);
  skipped.audio({ at: 200, pcm: "", ms: 100, voiced: true });
  skipped.say(2, "Opened main.py.", 1_000);
  expect(skipped.dueAt).toBe(1_000 + GUARD_START_MS + 1);
  expect(skipped.time(1_000 + GUARD_START_MS + 1).verdicts).toEqual([
    { line: 1, spoken: true },
    { line: 2, spoken: false },
  ]);
});

it.effect("opens no socket and falls back with the reason for every refusal before it", () =>
  Effect.gen(function* () {
    const cases: Array<[Partial<World>, LiveAgentVoiceChunk]> = [
      [{ config: { ...CHOSEN, speechBackend: "apple" } }, { t: "fallback", reason: "not_built" }],
      [{ rules: rulesWith({ providers: ["openai"] }) }, { t: "fallback", reason: "team_rules" }],
      [
        { config: { ...CHOSEN, consent: { ...agreed, audio: ["OpenAI"] } } },
        { t: "fallback", reason: "consent_required" },
      ],
      [{ key: null }, { t: "fallback", reason: "no_key" }],
      // Less than one reserved minute left in the session cap: nothing may bill.
      [{ capUsd: 0.04 }, { t: "fallback", reason: "budget" }],
    ];
    for (const [world, expected] of cases)
      yield* withVoice(world, ({ voice, fake, spend }) =>
        Effect.gen(function* () {
          const { lines, fiber } = yield* read(voice, world.config ?? CHOSEN);
          yield* Fiber.join(fiber);
          expect(lines).toEqual([expected, { t: "end", reason: "fallback" }]);
          expect(fake.sessions).toHaveLength(0);
          expect(yield* spend.spent(GRANT)).toBe(0);
        }),
      );
  }),
);

it.effect("a refused start falls back and is charged OpenAI's start minimum", () =>
  withVoice(
    {},
    ({ voice, spend }) =>
      Effect.gen(function* () {
        const { lines, fiber } = yield* read(voice);
        yield* Fiber.join(fiber);
        expect(lines).toEqual([
          { t: "spend", seconds: 15, usd: 0.0125 },
          { t: "fallback", reason: "refused" },
          { t: "end", reason: "fallback" },
        ]);
        expect(yield* spend.spent(GRANT)).toBeCloseTo(voiceUsd(15), 9);
      }),
    "refused",
  ),
);

it.effect(
  "word matcher: hears on the speech key, starts nothing from a delegation and speaks only released lines",
  () =>
    withVoice({ wordMatch: true }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { lines, id, send } = yield* read(voice);
        expect(lines).toEqual([{ t: "open", voice: id, model: "gpt-live-1.2" }]);
        const [session] = fake.sessions;
        expect(Redacted.value(session!.input.key)).toBe(SPEECH_KEY);
        expect(session!.input.session).toMatchObject({ model: "gpt-live-1.2", history: [] });
        expect(JSON.stringify(lines)).not.toContain(SPEECH_KEY);

        // The model answers by itself and delegates: nothing plays, nothing starts.
        yield* session!.emit({
          type: "session.input_transcript.delta",
          event_id: "i1",
          delta: "Open",
        });
        yield* session!.emit({ type: "session.delegation.created", delegation: { id: "d1" } });
        yield* session!.emit({ type: "session.output_audio.delta", delta: VOICED });
        yield* settle;
        expect(kinds(lines)).toEqual(["open", "transcript"]);
        // A line for an utterance that has not settled is not spoken yet.
        yield* send({ m: "say", item: 1, line: 1, text: "Done." });
        expect(session!.sent).toEqual([]);

        yield* TestClock.adjust(VOICE_SETTLE_MS);
        yield* settle;
        expect(lines.at(-1)).toEqual({ t: "transcript", item: 1, text: "Open", final: true });
        // A line for another utterance is not taken.
        expect(
          yield* voice.send({
            session: GRANT,
            voice: id,
            m: "say",
            item: 2,
            line: 1,
            text: "Done.",
          }),
        ).toBe("not_found");
        // The model is still answering by itself when the line arrives.
        yield* speak(session!, "Sure, opening it.");
        yield* send({ m: "say", item: 1, line: 1, text: "Opened main.py." });
        expect(session!.sent).toEqual([
          {
            type: "session.commentary.append",
            event_id: "say_1",
            delegation_id: "d1",
            content: "Opened main.py.",
          },
        ]);
        yield* speak(session!, "Opened main.py.");
        yield* quiet(session!, 5);
        const audio = lines.filter((line) => line.t === "audio");
        // Only the line's own two chunks play: "Sure, opening it." never does.
        expect(audio.map((line) => line.seq)).toEqual([1, 2]);
        for (const line of audio) {
          const bytes = Buffer.from(line.pcm, "base64").length;
          expect(bytes % 2).toBe(0);
          expect(bytes).toBeLessThanOrEqual(LIVE_AGENT_VOICE_MAX_CHUNK_BYTES);
        }
        expect(lines.filter((line) => line.t === "line")).toEqual([
          { t: "line", line: 1, spoken: true },
        ]);
        // Once the line was said, the model's own words are dropped again.
        yield* speak(session!, "Anything else?");
        yield* quiet(session!, 5);
        expect(lines.filter((line) => line.t === "audio")).toHaveLength(2);
      }),
    ),
);

it.effect("plays a line the model reworded inside its window, and nothing outside it", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { lines, send } = yield* read(voice);
      const [session] = fake.sessions;
      yield* heard(session!);
      // Its own answer before Persi released a line: silent.
      yield* speak(session!, "Sure, opening it.");
      yield* send({
        m: "say",
        item: 1,
        line: 1,
        text: "I opened tsconfig and turned on strict mode.",
      });
      // GPT-Live rewords it: the owner accepts that, so it plays.
      yield* speak(session!, "Done, strict mode is on.");
      yield* quiet(session!, 20);
      const voiced = () => lines.filter((line) => line.t === "audio" && line.pcm === VOICED_REPLY);
      expect(voiced()).toHaveLength(5);
      expect(lines.filter((line) => line.t === "line")).toEqual([
        { t: "line", line: 1, spoken: true },
      ]);
      // The window closed: the model talking on is silent again.
      yield* speak(session!, "Anything else?");
      yield* quiet(session!, 5);
      expect(voiced()).toHaveLength(5);
    }),
  ),
);

it.effect("word matcher: never plays a line the model reworded, and gives it to this Mac", () =>
  withVoice({ wordMatch: true }, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { lines, send } = yield* read(voice);
      const [session] = fake.sessions;
      yield* heard(session!);
      yield* send({
        m: "say",
        item: 1,
        line: 1,
        text: "I opened tsconfig and turned on strict mode.",
      });
      // GPT-Live said "Done." instead (measured on gpt-live-1.1): none of it plays.
      yield* speak(session!, "Done.");
      yield* quiet(session!, 5);
      expect(lines.filter((line) => line.t === "line")).toEqual([]);
      // It stayed quiet after its own words: the line is not coming.
      yield* quiet(session!, 20);
      expect(lines.filter((line) => line.t === "audio")).toHaveLength(0);
      expect(lines.filter((line) => line.t === "line")).toEqual([
        { t: "line", line: 1, spoken: false },
      ]);
    }),
  ),
);

it.effect(
  "a second line in the reply window joins it, and both are spoken in GPT-Live's words",
  () =>
    withVoice({}, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { lines, send } = yield* read(voice);
        const [session] = fake.sessions;
        yield* heard(session!);
        yield* send({ m: "say", item: 1, line: 1, text: "Checking." });
        yield* speak(session!, "Checking now.");
        yield* send({ m: "say", item: 1, line: 2, text: "Opened main.py." });
        yield* speak(session!, "Main dot py is open.");
        yield* quiet(session!, 20);
        const voiced = lines.filter((line) => line.t === "audio" && line.pcm === VOICED_REPLY);
        expect(voiced).toHaveLength(2 + 5);
        expect(lines.filter((line) => line.t === "line")).toEqual([
          { t: "line", line: 1, spoken: true },
          { t: "line", line: 2, spoken: true },
        ]);
      }),
    ),
);

it.effect("word matcher: a second line while the first is said joins it, and both are spoken", () =>
  withVoice({ wordMatch: true }, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { lines, send } = yield* read(voice);
      const [session] = fake.sessions;
      yield* heard(session!);
      yield* send({ m: "say", item: 1, line: 1, text: "Checking." });
      yield* speak(session!, "Checking.");
      yield* send({ m: "say", item: 1, line: 2, text: "Opened main.py." });
      yield* speak(session!, "Opened main.py.");
      yield* quiet(session!, 5);
      expect(
        session!.sent.filter((event) => event.type === "session.commentary.append"),
      ).toHaveLength(2);
      const voiced = lines.filter((line) => line.t === "audio" && line.pcm === VOICED_REPLY);
      expect(voiced).toHaveLength(1 + 2);
      expect(lines.filter((line) => line.t === "line")).toEqual([
        { t: "line", line: 1, spoken: true },
        { t: "line", line: 2, spoken: true },
      ]);
    }),
  ),
);

it.effect("mutes input while the reply plays and drops frames out of order", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { send } = yield* read(voice);
      // One session per grant: a second press while it is open opens no second socket.
      const second = yield* read(voice);
      yield* Fiber.join(second.fiber);
      expect(second.lines).toEqual([
        { t: "fallback", reason: "busy" },
        { t: "end", reason: "fallback" },
      ]);
      expect(fake.sessions).toHaveLength(1);
      const [session] = fake.sessions;
      const appended = () =>
        session!.sent.filter((event) => event.type === "session.input_audio.append").length;
      yield* send({ m: "audio", seq: 1, pcm: VOICED });
      yield* send({ m: "audio", seq: 1, pcm: VOICED });
      expect(appended()).toBe(1);
      yield* send({ m: "mute" });
      yield* send({ m: "audio", seq: 2, pcm: VOICED });
      yield* send({ m: "unmute" });
      yield* send({ m: "audio", seq: 3, pcm: QUIET });
      expect(session!.sent.map((event) => event.type)).toEqual([
        "session.input_audio.append",
        "session.input_audio.mute",
        "session.input_audio.unmute",
        "session.input_audio.append",
      ]);
      expect(yield* voice.send({ session: GRANT, voice: "vunknown", m: "close" })).toBe(
        "not_found",
      );
    }),
  ),
);

it.effect("closes after a minute with no voiced frame and charges it per second", () =>
  withVoice({}, ({ voice, fake, spend }) =>
    Effect.gen(function* () {
      const { lines, fiber, send } = yield* read(voice);
      yield* TestClock.adjust("30 seconds");
      // OpenAI reports more than the wall clock: the report sets the charge.
      yield* fake.sessions[0]!.emit({ type: "session.usage.updated", usage: { seconds: 100 } });
      yield* settle;
      expect(lines.at(-1)).toEqual({ t: "spend", seconds: 100, usd: 0.083333 });
      yield* send({ m: "audio", seq: 1, pcm: VOICED });
      // Quiet frames keep nothing open.
      yield* send({ m: "audio", seq: 2, pcm: QUIET });
      yield* TestClock.adjust("59 seconds");
      expect(fake.sessions[0]!.closed()).toBe(false);
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(fiber);
      expect(tail(lines)).toEqual([
        { t: "spend", seconds: 100, usd: 0.083333 },
        { t: "end", reason: "idle" },
      ]);
      expect(fake.sessions[0]!.sent.at(-1)?.type).toBe("session.close");
      expect(fake.sessions[0]!.closed()).toBe(true);
      expect(yield* spend.spent(GRANT)).toBeCloseTo(voiceUsd(100), 9);
    }),
  ),
);

it.effect("ends at the session cap before the next minute could bill, and never passes it", () =>
  withVoice({ capUsd: 0.06 }, ({ voice, fake, spend }) =>
    Effect.gen(function* () {
      const { lines, fiber, send } = yield* read(voice);
      yield* send({ m: "audio", seq: 1, pcm: VOICED });
      yield* TestClock.adjust("50 seconds");
      yield* Fiber.join(fiber);
      expect(tail(lines)).toEqual([
        { t: "fallback", reason: "budget" },
        { t: "end", reason: "fallback" },
      ]);
      expect(fake.sessions[0]!.closed()).toBe(true);
      expect(yield* spend.spent(GRANT)).toBeLessThanOrEqual(0.06);
      expect(yield* spend.spent(GRANT)).toBeCloseTo(voiceUsd(46), 9);
      // Nothing more goes to OpenAI once the limit ended it.
      const sent = fake.sessions[0]!.sent.length;
      expect(yield* voice.send({ session: GRANT, voice: "x", m: "close" })).toBe("not_found");
      expect(fake.sessions[0]!.sent).toHaveLength(sent);
    }),
  ),
);

it.effect("ends with the grant, falls back on the team rule or a dropped socket", () =>
  Effect.gen(function* () {
    type Fake = Effect.Success<ReturnType<typeof makeFakeGptLive>>;
    const fallback = (reason: string) => [
      { t: "fallback", reason },
      { t: "end", reason: "fallback" },
    ];
    for (const [change, expected] of [
      [
        (state: World) => Effect.sync(() => void (state.grantOk = false)),
        [{ t: "end", reason: "revoked" }],
      ],
      [
        (state: World) =>
          Effect.sync(() => void (state.rules = rulesWith({ providers: ["openai"] }))),
        fallback("team_rules"),
      ],
      [(_: World, fake: Fake) => fake.sessions[0]!.end, fallback("unreachable")],
    ] as const)
      yield* withVoice({}, ({ voice, fake, state, spend }) =>
        Effect.gen(function* () {
          const { lines, fiber } = yield* read(voice);
          yield* change(state, fake);
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(fiber);
          expect(lines.filter((line) => line.t !== "spend").slice(1)).toEqual(expected);
          expect(fake.sessions[0]!.closed()).toBe(true);
          expect(yield* spend.spent(GRANT)).toBeCloseTo(voiceUsd(15), 9);
        }),
      );
  }),
);

it.effect("Stop and a reader that goes away both close the socket and charge the session", () =>
  withVoice({}, ({ voice, fake, spend }) =>
    Effect.gen(function* () {
      const stopped = yield* read(voice);
      yield* stopped.send({ m: "close" });
      yield* Fiber.join(stopped.fiber);
      expect(tail(stopped.lines)).toEqual([
        { t: "spend", seconds: 15, usd: 0.0125 },
        { t: "end", reason: "closed" },
      ]);
      expect(fake.sessions[0]!.sent.map((event) => event.type)).toEqual(["session.close"]);

      // The lane is free again: the next press opens a new session, and its reader leaves.
      const gone = yield* read(voice);
      expect(gone.id).not.toBe(stopped.id);
      yield* Fiber.interrupt(gone.fiber);
      expect(fake.sessions[1]!.closed()).toBe(true);
      expect(yield* spend.spent(GRANT)).toBeCloseTo(voiceUsd(30), 9);
    }),
  ),
);

it.effect("word matcher: a line cut short or still in flight at the end goes to this Mac", () =>
  withVoice({ wordMatch: true }, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { lines, send, fiber } = yield* read(voice);
      const [session] = fake.sessions;
      yield* heard(session!);
      yield* send({
        m: "say",
        item: 1,
        line: 1,
        text: "I could not open main.py. The file was not found, so nothing changed.",
      });
      // The model says the start, then stops: the rest never comes.
      yield* speak(session!, "I could not open");
      yield* TestClock.adjust("3 seconds");
      yield* settle;
      expect(lines.filter((line) => line.t === "line")).toEqual([
        { t: "line", line: 1, spoken: false },
      ]);
      // A line taken just before the session ends gets its verdict before `end`.
      yield* send({ m: "say", item: 1, line: 2, text: "Done." });
      yield* send({ m: "close" });
      yield* Fiber.join(fiber);
      expect(kinds(lines).slice(-3)).toEqual(["line", "spend", "end"]);
      expect(lines.filter((line) => line.t === "line").at(-1)).toEqual({
        t: "line",
        line: 2,
        spoken: false,
      });
    }),
  ),
);

it.effect("keeps the session open for a line released close to the idle limit", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { lines, send } = yield* read(voice);
      const [session] = fake.sessions;
      yield* send({ m: "audio", seq: 1, pcm: VOICED });
      yield* session!.emit({ type: "session.input_transcript.delta", event_id: "i1", delta: "Hi" });
      yield* TestClock.adjust(VOICE_TAIL_MS);
      yield* settle;
      // The planner works for most of a minute before its line comes.
      yield* TestClock.adjust("56 seconds");
      yield* send({ m: "say", item: 1, line: 1, text: "Opened main.py." });
      yield* TestClock.adjust("3 seconds");
      expect(session!.closed()).toBe(false);
      expect(lines.some((line) => line.t === "end")).toBe(false);
    }),
  ),
);

it.effect(
  "word matcher: keeps the session open past the idle limit while a line is still being said",
  () =>
    withVoice({ wordMatch: true }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { lines, send } = yield* read(voice);
        const [session] = fake.sessions;
        yield* heard(session!);
        // A long line whose words keep matching, none of its audio played yet.
        const text = Array.from({ length: 40 }, (_, i) => `step${i + 1}`).join(" ");
        yield* send({ m: "say", item: 1, line: 1, text: `${text}.` });
        for (const [i, word] of text.split(" ").entries()) {
          yield* session!.emit({
            type: "session.output_transcript.delta",
            delta: i === 0 ? word : ` ${word}`,
          });
          yield* TestClock.adjust("1600 millis");
          yield* settle;
        }
        expect(lines.some((line) => line.t === "end")).toBe(false);
        expect(session!.closed()).toBe(false);
      }),
    ),
);

it.effect(
  "word matcher: a new utterance ends the line GPT-Live was saying, and none of the rest plays",
  () =>
    withVoice({ wordMatch: true }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { lines, send } = yield* read(voice);
        const [session] = fake.sessions;
        yield* heard(session!);
        yield* send({
          m: "say",
          item: 1,
          line: 1,
          text: "I could not open main.py. The file was not found, so nothing changed.",
        });
        yield* speak(session!, "I could not open main dot py.");
        // The person speaks again while the line is still being said.
        yield* send({ m: "audio", seq: 1, pcm: VOICED });
        yield* session!.emit({
          type: "session.input_transcript.delta",
          event_id: "i2",
          delta: "No",
        });
        yield* settle;
        expect(lines.filter((line) => line.t === "line")).toEqual([
          { t: "line", line: 1, spoken: false },
        ]);
        const before = lines.filter((line) => line.t === "audio").length;
        yield* speak(session!, "The file was not found, so nothing changed.");
        yield* quiet(session!, 5);
        expect(lines.filter((line) => line.t === "audio")).toHaveLength(before);
      }),
    ),
);

it.effect("answers a line it cannot speak as not found, so this Mac speaks it", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { id } = yield* read(voice);
      const [session] = fake.sessions;
      yield* session!.emit({ type: "session.input_transcript.delta", event_id: "i1", delta: "Hi" });
      yield* TestClock.adjust(VOICE_SETTLE_MS);
      yield* settle;
      // A cough while the planner works starts a new utterance: the turn's line is stale.
      yield* TestClock.adjust("200 millis");
      yield* voice.send({ session: GRANT, voice: id, m: "audio", seq: 1, pcm: VOICED });
      yield* session!.emit({ type: "session.input_transcript.delta", event_id: "i2", delta: "Hm" });
      yield* settle;
      expect(
        yield* voice.send({
          session: GRANT,
          voice: id,
          m: "say",
          item: 1,
          line: 1,
          text: "Done.",
        }),
      ).toBe("not_found");
      expect(session!.sent.some((event) => event.type === "session.commentary.append")).toBe(false);
    }),
  ),
);

it.effect("ends as revoked, not at the limit, when a mode change closed the meter first", () =>
  withVoice({}, ({ voice, fake, spend, state }) =>
    Effect.gen(function* () {
      const { lines, fiber } = yield* read(voice);
      // The mode change: the old grant ends and its meter closes before the next tick.
      state.grantOk = false;
      yield* spend.close(GRANT);
      yield* fake.sessions[0]!.emit({ type: "session.usage.updated", usage: { seconds: 50 } });
      yield* settle;
      yield* Fiber.join(fiber);
      expect(lines.at(-1)).toEqual({ t: "end", reason: "revoked" });
      expect(lines.some((line) => line.t === "fallback")).toBe(false);
    }),
  ),
);
