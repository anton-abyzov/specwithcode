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
  endReasonOf,
  endedDownlink,
  HANGOVER_MS,
  initialDownlink,
  initialUplink,
  INTERRUPT_SQUELCH_MS,
  levelDbfs,
  onAnswerAudio,
  onHeard,
  onInterrupt,
  pcmMillis,
  PREROLL_MS,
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

  it("drops a resent seq and accepts a gap", () => {
    const voice = tone(8_000);
    const result = run([
      [0, voice],
      [1, voice],
      [1, voice],
      [0, voice],
      [5, voice],
    ]);
    expect(result.duplicates).toBe(2);
    expect(result.forwarded).toHaveLength(3);
    expect(result.state.nextSeq).toBe(6);
  });

  it("holds back quiet before any speech, keeping only the pre-roll", () => {
    const frames = Array.from({ length: 50 }, (_, seq) => [seq, quiet()] as const);
    const result = run(frames);
    expect(result.forwarded).toEqual([]);
    expect(result.state.preroll).toHaveLength(PREROLL_MS / 20);
    const spoken = stepUplinkAudio(result.state, 50, tone(8_000));
    expect(spoken.forward).toHaveLength(PREROLL_MS / 20 + 1);
    expect(spoken.state.preroll).toEqual([]);
  });

  it("forwards the hangover after speech so the model hears the pause", () => {
    const frames: Array<readonly [number, Uint8Array]> = [[0, tone(8_000)]];
    for (let seq = 1; seq <= 100; seq += 1) frames.push([seq, quiet()]);
    const result = run(frames);
    expect(result.forwarded).toHaveLength(1 + HANGOVER_MS / 20);
  });
});

describe("the downlink", () => {
  it("cuts OpenAI's audio into whole-sample pieces of at most 100 ms", () => {
    const pieces = downlinkPieces(toBase64(new Uint8Array(DOWNLINK_PIECE_BYTES * 2 + 3)));
    expect(pieces.map((piece) => piece.length)).toEqual([4_800, 4_800, 2]);
    expect(downlinkPieces("")).toEqual([]);
  });

  it("drops answer audio for a moment after an interrupt", () => {
    let state = onAnswerAudio(initialDownlink, 4_800, 0).state;
    expect(state.playoutEndsAt).toBe(100);
    state = onInterrupt(state, 50);
    expect(state.playoutEndsAt).toBe(50);
    expect(onAnswerAudio(state, 4_800, 50 + INTERRUPT_SQUELCH_MS - 1).forward).toBe(false);
    expect(onAnswerAudio(state, 4_800, 50 + INTERRUPT_SQUELCH_MS).forward).toBe(true);
  });

  it("says speechStarted once per driver turn", () => {
    const first = onHeard(initialDownlink);
    expect(first.speechStarted).toBe(true);
    expect(onHeard(first.state).speechStarted).toBe(false);
    const answered = onAnswerAudio(first.state, 960, 0).state;
    expect(onHeard(answered).speechStarted).toBe(true);
  });

  it("maps how a session ended to the phone's reason", () => {
    expect(endReasonOf("phone")).toBeUndefined();
    expect(endReasonOf("idle")).toBeUndefined();
    expect(endReasonOf("session-limit")).toBe("sessionLimit");
    expect(endReasonOf("monthly-cap")).toBe("spendLimit");
    expect(endReasonOf("openai")).toBe("unreachable");
    expect(endReasonOf("error")).toBe("unreachable");
    expect(endedDownlink("phone")).toEqual({ ended: {} });
    expect(endedDownlink("monthly-cap")).toEqual({ ended: { reason: "spendLimit" } });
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
