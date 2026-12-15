import { test } from "vite-plus/test";
import * as NodeAssert from "node:assert/strict";

import {
  ANSWERS_KEPT,
  makeVoiceOut,
  NO_TEXT_MS,
  SLOW_MS,
  type VoiceOutAction,
} from "./voiceOut.ts";

const plays = (actions: ReadonlyArray<VoiceOutAction>) =>
  actions.flatMap((action) => (action.type === "play" ? [action.pcm] : []));

test("ElevenLabs audio replaces an answer's held GPT-Live audio", () => {
  const voice = makeVoiceOut();
  NodeAssert.deepEqual(voice.gptAudio("g1", 0, false), []);
  NodeAssert.deepEqual(voice.gptText("Hi. ", 0, false), [
    { type: "speak", text: "Hi. ", answer: 0 },
  ]);
  voice.elRequested(0, 0);
  NodeAssert.deepEqual(plays(voice.elAudio("e1", 0, 0)), ["e1"]);
  voice.elHeard(0);
  NodeAssert.deepEqual(voice.elDrained(0, 1, 0), []);
  // A failure after it spoke: nothing of its GPT-Live audio plays.
  NodeAssert.deepEqual(plays(voice.elFailed("limit", true)), []);
  NodeAssert.deepEqual(voice.gptAudio("g2", 100, false), []);
  // The next answer is GPT-Live's voice.
  NodeAssert.deepEqual(plays(voice.gptAudio("g3", 2_000, false)), ["g3"]);
});

test("a spent quota plays every answer ElevenLabs had not started, oldest first", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("a", 0, false);
  voice.gptText("A. ", 0, false);
  voice.elRequested(0, 0);
  voice.gptAudio("b", 1_500, false);
  voice.gptText("B. ", 1_500, false);
  const out = voice.elFailed("limit", true);
  NodeAssert.deepEqual(out[0], { type: "stop", reason: "limit" });
  NodeAssert.deepEqual(plays(out), ["a", "b"]);
});

test("an earlier answer's ElevenLabs audio never settles a later one", () => {
  const voice = makeVoiceOut();
  voice.gptText("A. ", 0, false);
  voice.gptAudio("b", 1_500, false);
  voice.gptText("B. ", 1_500, false);
  NodeAssert.deepEqual(plays(voice.elAudio("ea", 0, 0)), ["ea"]);
  voice.elHeard(0);
  NodeAssert.deepEqual(plays(voice.elFailed("limit", true)), ["b"]);
});

test("an answer with no text, or text that came to nothing, plays in GPT-Live's voice", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("g", 0, false);
  NodeAssert.deepEqual(plays(voice.tick(NO_TEXT_MS)), []);
  NodeAssert.deepEqual(plays(voice.tick(NO_TEXT_MS + 1)), ["g"]);
  voice.gptAudio("p", 5_000, false);
  voice.gptText("... ", 5_000, false);
  voice.elDrained(1, 1, 0);
  NodeAssert.deepEqual(plays(voice.tick(5_000 + NO_TEXT_MS + 1)), ["p"]);
});

test("late words of an interrupted answer never take the next answer's voice", () => {
  const voice = makeVoiceOut();
  NodeAssert.deepEqual(voice.personSpoke(), [{ type: "cancel" }]);
  // Dropped by the squelch 50 ms after the interrupt.
  NodeAssert.deepEqual(voice.gptText("Old words. ", 50, true), []);
  NodeAssert.deepEqual(voice.gptAudio("old", 60, true), []);
  // The answer to the person starts 200 ms later: ElevenLabs speaks it.
  NodeAssert.deepEqual(voice.gptAudio("g", 250, false), []);
  NodeAssert.deepEqual(voice.gptText("Fresh. ", 260, false), [
    { type: "speak", text: "Fresh. ", answer: 1 },
  ]);
});

test("audio during the squelch is neither played nor held", () => {
  const voice = makeVoiceOut();
  voice.personSpoke();
  voice.gptAudio("late", 100, true);
  voice.gptText("New. ", 2_000, false);
  NodeAssert.deepEqual(plays(voice.elFailed("refused", true)), []);
});

test("a later answer waits until the one before it is settled", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("a", 0, false);
  voice.gptText("A. ", 0, false);
  voice.elRequested(0, 0);
  voice.gptAudio("b", 1_500, false);
  NodeAssert.deepEqual(plays(voice.tick(1_500 + NO_TEXT_MS + 1)), []);
  NodeAssert.deepEqual(plays(voice.elAudio("ea", 0, 0)), ["ea"]);
  voice.elHeard(0);
  // B plays once A has been spoken whole.
  NodeAssert.deepEqual(plays(voice.elDrained(0, 1, 0)), ["b"]);
});

test("ElevenLabs too slow to start: that answer falls back, the next is ElevenLabs again", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("a", 0, false);
  voice.gptText("A. ", 0, false);
  voice.elRequested(0, 0);
  voice.tick(100);
  NodeAssert.deepEqual(voice.tick(100 + SLOW_MS), []);
  const out = voice.tick(101 + SLOW_MS);
  // The speaker drops it, the phone is told, then hears GPT-Live's audio.
  NodeAssert.deepEqual(out, [
    { type: "cancel", reason: "slow" },
    { type: "voice", own: true },
    { type: "play", pcm: "a" },
  ]);
  // Its late ElevenLabs audio is stale.
  NodeAssert.deepEqual(voice.elAudio("late", 0, 0), []);
  // The next answer goes to ElevenLabs and, once heard, the phone is told it is back.
  const epoch = voice.epoch();
  voice.gptAudio("b", 5_000, false);
  NodeAssert.deepEqual(voice.gptText("B. ", 5_000, false), [
    { type: "speak", text: "B. ", answer: 1 },
  ]);
  voice.elRequested(1, epoch);
  NodeAssert.deepEqual(voice.elAudio("eb", 1, epoch), [
    { type: "voice", own: false },
    { type: "play", pcm: "eb", heard: 1 },
  ]);
  voice.elHeard(1);
  voice.elDrained(1, 1, epoch);
  NodeAssert.deepEqual(plays(voice.tick(6_000)), []);
});

test("a late failure of a stopped answer leaves the next answer in its voice", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("a", 0, false);
  voice.gptText("A. ", 0, false);
  const stopped = voice.epoch();
  voice.personSpoke();
  voice.gptAudio("b", 1_000, false);
  voice.gptText("B. ", 1_000, false);
  NodeAssert.deepEqual(voice.elFailed("unreachable", false, stopped), []);
});

test("a failure that is not the key or the quota falls back for those answers only", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("a", 0, false);
  voice.gptText("A. ", 0, false);
  const out = voice.elFailed("unreachable", false);
  NodeAssert.deepEqual(out[0], { type: "cancel", reason: "unreachable" });
  NodeAssert.deepEqual(plays(out), ["a"]);
  NodeAssert.deepEqual(voice.gptText("C. ", 3_000, false), [
    { type: "speak", text: "C. ", answer: 1 },
  ]);
  // A refused key ends it for the session.
  NodeAssert.deepEqual(voice.elFailed("refused", true)[0], { type: "stop", reason: "refused" });
  NodeAssert.deepEqual(voice.gptText("D. ", 6_000, false), []);
});

test("ElevenLabs stopping mid-answer ends that answer where it stopped", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("a", 0, false);
  voice.gptText("A. More. ", 0, false);
  voice.elRequested(0, 0);
  voice.elAudio("ea", 0, 0);
  voice.elHeard(0);
  voice.tick(100);
  NodeAssert.deepEqual(voice.tick(100 + SLOW_MS), []);
  const out = voice.tick(101 + SLOW_MS);
  NodeAssert.deepEqual(out[0], { type: "cancel", reason: "stalled" });
  // No GPT-Live audio of it: never a repeat or a switch mid-sentence.
  NodeAssert.deepEqual(plays(out), []);
  NodeAssert.deepEqual(voice.gptAudio("a2", 900, false), []);
});

test("old ElevenLabs events after the person spoke change nothing", () => {
  const voice = makeVoiceOut();
  voice.gptText("A. ", 0, false);
  voice.personSpoke();
  NodeAssert.deepEqual(voice.elAudio("old", 0, 0), []);
  voice.gptAudio("b", 3_000, false);
  voice.gptText("B. ", 3_000, false);
  NodeAssert.deepEqual(plays(voice.elFailed("limit", true)), ["b"]);
});

test("too many answers waiting: the session falls back and plays them in order", () => {
  const voice = makeVoiceOut();
  const out: Array<VoiceOutAction> = [];
  for (let index = 0; index <= ANSWERS_KEPT; index += 1) {
    out.push(...voice.gptAudio(`a${index}`, index * 2_000, false));
    out.push(...voice.gptText(`A${index}. `, index * 2_000, false));
  }
  NodeAssert.ok(out.some((action) => action.type === "cancel" && action.reason === "behind"));
  NodeAssert.deepEqual(
    plays(out),
    Array.from({ length: ANSWERS_KEPT + 1 }, (_, index) => `a${index}`),
  );
});

test("an empty text delta changes nothing", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("g", 0, false);
  NodeAssert.deepEqual(voice.gptText("", 10, false), []);
  NodeAssert.deepEqual(plays(voice.tick(NO_TEXT_MS + 1)), ["g"]);
});

test("ElevenLabs audio the phone never got keeps the answer's own audio", () => {
  const voice = makeVoiceOut();
  voice.gptAudio("g", 0, false);
  voice.gptText("Hi. ", 0, false);
  voice.elRequested(0, 0);
  // Played while the phone was away: no elHeard.
  NodeAssert.deepEqual(voice.elAudio("e", 0, 0).at(-1), { type: "play", pcm: "e", heard: 0 });
  voice.elDrained(0, 1, 0);
  NodeAssert.deepEqual(plays(voice.tick(500)), ["g"]);
  // A refusal later loses nothing more.
  NodeAssert.deepEqual(plays(voice.elFailed("limit", true)), []);
});

test("too many answers by text alone also falls back", () => {
  const voice = makeVoiceOut();
  let out: ReadonlyArray<VoiceOutAction> = [];
  for (let index = 0; index <= ANSWERS_KEPT; index += 1) {
    out = voice.gptText(`A${index}. `, index * 2_000, false);
  }
  NodeAssert.deepEqual(out[0], { type: "cancel", reason: "behind" });
});
