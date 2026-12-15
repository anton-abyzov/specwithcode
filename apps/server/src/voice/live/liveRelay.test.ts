import { describe, expect, it } from "@effect/vitest";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type { GptLiveClientEvent, GptLiveServerEvent } from "./gptLivePort.ts";
import {
  DOWNLINK_PIECE_BYTES,
  downlinkPieces,
  initialDownlink,
  initialUplink,
  INTERRUPT_ECHO_MS,
  levelDbfs,
  isSquelched,
  onAnswerAudio,
  onHeard,
  onInterrupt,
  onModelOutput,
  onPhoneInterrupt,
  pcmMillis,
  PREROLL_MS,
  SQUELCH_CAP_MS,
  SQUELCH_QUIET_MS,
  SQUELCH_TURN_GAP_MS,
  stepUplinkAudio,
  toBase64,
  type UplinkState,
} from "./liveRelay.ts";
import { makeLiveSession, receiveUplink } from "./liveSession.ts";

const FRAME_BYTES = 960;
const tone = (amplitude: number) => {
  const bytes = new Uint8Array(FRAME_BYTES);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < FRAME_BYTES / 2; index += 1) {
    view.setInt16(index * 2, Math.round(amplitude * Math.sin(index / 3)), true);
  }
  return bytes;
};
const quiet = () => new Uint8Array(FRAME_BYTES);

describe("audio levels", () => {
  it("reads 20 ms per 960-byte frame and a level in dBFS", () => {
    expect(pcmMillis(FRAME_BYTES)).toBe(20);
    expect(levelDbfs(quiet())).toBe(-160);
    expect(levelDbfs(new Uint8Array(0))).toBe(-160);
    expect(levelDbfs(tone(8_000))).toBeGreaterThan(-20);
    // Road noise far below speech stays under the gate.
    expect(levelDbfs(tone(100))).toBeLessThan(-45);
  });
});

describe("the uplink", () => {
  const run = (frames: ReadonlyArray<readonly [number, Uint8Array]>) => {
    let state: UplinkState = initialUplink;
    const forwarded: Array<Uint8Array> = [];
    let duplicates = 0;
    for (const [seq, pcm] of frames) {
      const step = stepUplinkAudio(state, seq, pcm);
      state = step.state;
      forwarded.push(...step.forward);
      if (step.duplicate) duplicates += 1;
    }
    return { state, forwarded, duplicates };
  };

  it("holds back quiet before any speech, keeping only the pre-roll", () => {
    const frames = Array.from({ length: 50 }, (_, seq) => [seq, quiet()] as const);
    const result = run(frames);
    expect(result.forwarded).toEqual([]);
    expect(result.state.preroll).toHaveLength(PREROLL_MS / 20);
    const spoken = stepUplinkAudio(result.state, 50, tone(8_000));
    expect(spoken.forward).toHaveLength(PREROLL_MS / 20 + 1);
    expect(spoken.state.preroll).toEqual([]);
  });
});

describe("the downlink", () => {
  it("cuts OpenAI's audio into whole-sample pieces of at most 100 ms", () => {
    const pieces = downlinkPieces(toBase64(new Uint8Array(DOWNLINK_PIECE_BYTES * 2 + 3)));
    expect(pieces.map((piece) => piece.length)).toEqual([4_800, 4_800, 2]);
    expect(downlinkPieces("")).toEqual([]);
  });

  it("says speechStarted once per driver turn", () => {
    const first = onHeard(initialDownlink);
    expect(first.speechStarted).toBe(true);
    expect(onHeard(first.state).speechStarted).toBe(false);
    const answered = onAnswerAudio(first.state, 960, 0).state;
    expect(onHeard(answered).speechStarted).toBe(true);
  });
});

describe("the model's output after an interrupt (1886 AC-06)", () => {
  /** The model sends a piece every `every` ms from `from` until `until`; true where one was dropped. */
  const talk = (state: typeof initialDownlink, from: number, until: number, every: number) => {
    const dropped: boolean[] = [];
    for (let at = from; at <= until; at += every) {
      const step = onModelOutput(state, at);
      state = step.state;
      dropped.push(step.squelched);
    }
    return { state, dropped };
  };

  it("keeps dropping a model that talks on, well past one second", () => {
    const run = talk(onInterrupt(initialDownlink, 1_000), 1_050, 4_000, 100);
    expect(run.dropped.every(Boolean)).toBe(true);
    expect(isSquelched(run.state, 4_050)).toBe(true);
  });

  it("lets the next answer through once the model has been quiet", () => {
    const run = talk(onInterrupt(initialDownlink, 1_000), 1_050, 1_650, 100);
    expect(run.dropped.every(Boolean)).toBe(true);
    // 399 ms after its last piece is still the old answer.
    expect(isSquelched(run.state, 1_650 + SQUELCH_QUIET_MS - 1)).toBe(true);
    const next = onAnswerAudio(run.state, 960, 1_650 + SQUELCH_QUIET_MS);
    expect(next.forward).toBe(true);
    expect(next.state.squelch).toBeNull();
    // Nothing after it is dropped, however close.
    expect(onAnswerAudio(next.state, 960, 1_650 + SQUELCH_QUIET_MS + 1).forward).toBe(true);
  });

  it("an interrupt with the model already quiet mutes nothing that follows the pause", () => {
    const state = onInterrupt(initialDownlink, 1_000);
    expect(onAnswerAudio(state, 960, 1_000 + SQUELCH_QUIET_MS).forward).toBe(true);
  });

  it("after the driver's new words, a short pause is enough for the new answer", () => {
    const old = talk(onInterrupt(initialDownlink, 1_000), 1_050, 1_250, 100);
    const heard = onHeard(old.state).state;
    expect(heard.squelch?.heardSince).toBe(true);
    // The old answer still running: no pause, so still dropped.
    const still = onModelOutput(heard, 1_300);
    expect(still.squelched).toBe(true);
    expect(onModelOutput(still.state, 1_300 + SQUELCH_TURN_GAP_MS - 1).squelched).toBe(true);
    expect(onAnswerAudio(still.state, 960, 1_300 + SQUELCH_TURN_GAP_MS).forward).toBe(true);
    // Without the driver's words the same pause is not enough.
    expect(onModelOutput(old.state, 1_250 + SQUELCH_TURN_GAP_MS).squelched).toBe(true);
  });

  it("never mutes for longer than the cap", () => {
    const run = talk(onInterrupt(initialDownlink, 0), 100, SQUELCH_CAP_MS - 100, 100);
    expect(run.dropped.every(Boolean)).toBe(true);
    expect(onAnswerAudio(run.state, 960, SQUELCH_CAP_MS).forward).toBe(true);
  });

  it("an interrupt the service's own transcript set off already counts the words", () => {
    const state = onInterrupt(initialDownlink, 500, true);
    expect(state.playoutEndsAt).toBe(500);
    expect(onModelOutput(state, 500 + SQUELCH_TURN_GAP_MS).squelched).toBe(false);
  });
});

describe("an interrupt on a live session", () => {
  it.effect("clears queued answer audio and keeps the driver's words", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const events = yield* Queue.unbounded<GptLiveServerEvent, Cause.Done>();
      const sent: Array<GptLiveClientEvent> = [];
      const session = yield* makeLiveSession({
        device: "jkt:phone",
        turnId: "turn-000001",
        startedAt: 0,
        reservation: {
          id: "r",
          grantedSeconds: 60,
          monthlySpentUsd: 0,
          monthlyCapUsd: 10,
          limitedBy: "session-limit",
        },
        scope,
        connection: {
          sessionId: "live_1",
          events: Stream.fromQueue(events),
          send: (event) => Effect.sync(() => void sent.push(event)),
          close: Effect.void,
        },
      });
      // A slow phone: answer audio is still queued when the driver speaks.
      yield* Queue.offer(session.downlink, { audio: { pcm: "AAAA" } });
      yield* Queue.offer(session.downlink, { heard: { text: "stop" } });
      yield* Queue.offer(session.downlink, { audio: { pcm: "AAAA" } });
      session.relay.queuedAudioMs = 2_000;
      const result = yield* receiveUplink(session, [{ interrupt: {} }]);
      expect(result).toEqual({ nextSeq: 0 });
      expect(yield* Queue.clear(session.downlink)).toEqual([{ heard: { text: "stop" } }]);
      expect(session.relay.queuedAudioMs).toBe(0);
      expect(sent).toEqual([]);
      yield* Scope.close(scope, Exit.void);
    }),
  );
});

describe("the phone's own interrupt", () => {
  it("starts a squelch, playing or not: late old words can still arrive", () => {
    const playing = onAnswerAudio(initialDownlink, 48_000, 1_000).state;
    expect(onPhoneInterrupt(playing, 1_200).state.squelch).not.toBeNull();
    const idle = onPhoneInterrupt(initialDownlink, 1_200);
    expect(idle.echo).toBe(false);
    expect(onAnswerAudio(idle.state, 4_800, 1_300).forward).toBe(false);
  });

  it("never mutes the next answer when the service already stopped this one", () => {
    // The service heard the driver first; the phone's echo arrives 200 ms later.
    const playing = onAnswerAudio(initialDownlink, 48_000, 1_000).state;
    const stopped = onHeard(onInterrupt(playing, 1_500, true)).state;
    const echoed = onPhoneInterrupt(stopped, 1_700);
    expect(echoed.echo).toBe(true);
    expect(echoed.state.squelch).toEqual(stopped.squelch);
    // The model answers the driver 300 ms after going quiet: it is heard.
    expect(onAnswerAudio(echoed.state, 4_800, 1_900).forward).toBe(true);
  });

  it("takes a repeat before any new output as the same interruption", () => {
    const first = onPhoneInterrupt(initialDownlink, 1_000).state;
    const heard = onHeard(first).state;
    const again = onPhoneInterrupt(heard, 1_200);
    expect(again.echo).toBe(true);
    expect(again.state).toBe(heard);
    // The driver's words were heard: the answer 200 ms later is not dropped.
    expect(onAnswerAudio(again.state, 4_800, 1_400).forward).toBe(true);
  });

  it("counts an interrupt of the next answer, or long after the service's, as its own", () => {
    const stopped = onHeard(onInterrupt(initialDownlink, 1_500, true)).state;
    const echoed = onPhoneInterrupt(stopped, 1_700).state;
    const answering = onAnswerAudio(echoed, 48_000, 2_000).state;
    expect(onPhoneInterrupt(answering, 2_300).echo).toBe(false);
    const late = onAnswerAudio(stopped, 48_000, 2_000).state;
    expect(onPhoneInterrupt(late, 1_500 + INTERRUPT_ECHO_MS).echo).toBe(false);
  });
});
