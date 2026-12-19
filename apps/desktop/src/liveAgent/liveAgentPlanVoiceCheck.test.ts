import { describe, expect, it } from "vite-plus/test";

import {
  LIVE_AGENT_PLAN_VOICE_CHECK_MS,
  type LiveAgentPlanVoiceCheck,
  type LiveAgentPlanVoiceCheckChunk,
} from "@specweave-studio/shared/liveAgent/voiceSession";

import {
  CHECK_CONNECT_MS,
  CHECK_FRAME_BYTES,
  CHECK_SETTLE_MS,
  makePlanVoiceCheck,
  wavPcm,
  type PlanVoiceCheckDeps,
} from "./liveAgentPlanVoiceCheck.ts";
import type { PlanVoiceCheckStreamResult } from "./LiveAgentServer.ts";
import type { VoiceWindow, VoiceWindowHandlers } from "./LiveAgentVoiceWindow.ts";

const OFFER = "v=0\r\ns=offer\r\n";
const ANSWER = "v=0\r\ns=answer\r\n";
const PASSED: LiveAgentPlanVoiceCheck = { state: "passed", version: "0.177.3", checkedAtMs: 5 };
const FAILED: LiveAgentPlanVoiceCheck = {
  state: "failed",
  version: "0.177.3",
  checkedAtMs: 6,
  failure: "connect",
};

/** Timers this test moves by hand; nothing waits on the wall clock. */
function clock() {
  let now = 0;
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  return {
    after: (ms: number, run: () => void) => {
      const timer = { at: now + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    advance: async (ms: number) => {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        now = next.at;
        next.live = false;
        next.run();
        await Promise.resolve();
      }
      now = end;
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    },
    pending: () => timers.filter((t) => t.live).length,
  };
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function harness(options: { sessionOpen?: boolean; clip?: Buffer | null } = {}) {
  const time = clock();
  const frames: Buffer[] = [];
  const events: string[] = [];
  let handlers: VoiceWindowHandlers | null = null;
  let push: ((chunk: LiveAgentPlanVoiceCheckChunk) => void) | null = null;
  let finish: ((result: PlanVoiceCheckStreamResult) => void) | null = null;
  let signal: AbortSignal | null = null;
  const windows: string[] = [];
  const steps: string[] = [];
  let status: LiveAgentPlanVoiceCheck = FAILED;
  const window: VoiceWindow = {
    offer: async () => {
      events.push("offer");
      return OFFER;
    },
    answer: (sdp) => events.push(`answer ${sdp === ANSWER}`),
    pcm: (frame) => frames.push(Buffer.from(frame)),
    line: () => events.push("line"),
    interrupt: () => events.push("interrupt"),
    playing: () => events.push("playing"),
    close: () => windows.push("closed"),
    closed: false,
  };
  const deps: PlanVoiceCheckDeps = {
    server: {
      planVoiceCheckStatus: async () => {
        events.push("status");
        return { ok: true, value: status };
      },
      planVoiceCheck: (sdp, given, onChunk) => {
        events.push(`check ${sdp === OFFER}`);
        signal = given;
        push = onChunk;
        return new Promise((resolve) => {
          finish = resolve;
          given.addEventListener("abort", () => resolve({ ok: false, error: "aborted" }));
        });
      },
    },
    window: (given) => {
      windows.push("opened");
      handlers = given;
      return window;
    },
    clip: async () => {
      events.push("clip");
      return options.clip === undefined
        ? Buffer.alloc(CHECK_FRAME_BYTES * 3 + 10, 7)
        : options.clip;
    },
    after: time.after,
    sessionOpen: () => options.sessionOpen === true,
  };
  const check = makePlanVoiceCheck(deps);
  return {
    time,
    frames,
    events,
    windows,
    steps,
    run: (run: boolean) => check(run, (step) => steps.push(step)),
    handlers: () => handlers!,
    push: (chunk: LiveAgentPlanVoiceCheckChunk) => push!(chunk),
    finish: (result: PlanVoiceCheckStreamResult) => finish!(result),
    signal: () => signal,
    setStatus: (next: LiveAgentPlanVoiceCheck) => {
      status = next;
    },
  };
}

describe("ChatGPT voice check, desktop half", () => {
  it("only reads the status unless run is asked, and opens nothing for it", async () => {
    const h = harness();
    expect(await h.run(false)).toEqual({ ok: true, value: FAILED });
    expect(h.events).toEqual(["status"]);
    expect(h.windows).toEqual([]);
  });

  it("plays the made sentence into the hidden window once answered and connected", async () => {
    const h = harness();
    const done = h.run(true);
    await settle();
    expect(h.events).toEqual(["clip", "offer", "check true"]);
    h.push({ t: "step", step: "starting" });
    h.push({ t: "answer", sdp: ANSWER });
    expect(h.events).toContain("answer true");
    // Nothing plays before the peer is connected.
    await h.time.advance(2_000);
    expect(h.frames).toEqual([]);
    h.handlers().connected();
    await h.time.advance(5_000);
    // 20 ms frames of the helper's size, in order, the last one short.
    expect(h.frames.map((f) => f.length)).toEqual([
      CHECK_FRAME_BYTES,
      CHECK_FRAME_BYTES,
      CHECK_FRAME_BYTES,
      10,
    ]);
    h.push({ t: "step", step: "stopping" });
    h.push({ t: "result", check: PASSED });
    h.finish({ ok: true, end: "result" });
    expect(await done).toEqual({ ok: true, value: PASSED });
    expect(h.steps).toEqual(["starting", "connecting", "listening", "stopping"]);
    expect(h.windows).toEqual(["opened", "closed"]);
    // The window never plays anything back and never opens a line.
    expect(h.events).not.toContain("line");
    expect(h.time.pending()).toBe(0);
  });

  it("drops the stream when the window fails or never connects, then reads the kept result", async () => {
    for (const fault of ["failed", "never"] as const) {
      const h = harness();
      const done = h.run(true);
      await settle();
      h.push({ t: "answer", sdp: ANSWER });
      if (fault === "failed") h.handlers().failed();
      else await h.time.advance(CHECK_CONNECT_MS);
      expect(h.signal()?.aborted).toBe(true);
      await settle();
      expect(h.events).not.toContain("status");
      await h.time.advance(CHECK_SETTLE_MS);
      expect(await done).toEqual({ ok: true, value: FAILED });
      expect(h.frames).toEqual([]);
      expect(h.windows).toEqual(["opened", "closed"]);
    }
  });

  it("gives up after the whole check's time", async () => {
    const h = harness();
    const done = h.run(true);
    await settle();
    await h.time.advance(LIVE_AGENT_PLAN_VOICE_CHECK_MS);
    expect(h.signal()?.aborted).toBe(true);
    await h.time.advance(CHECK_SETTLE_MS);
    expect((await done).ok).toBe(true);
    expect(h.windows).toEqual(["opened", "closed"]);
  });

  it("starts nothing beside a session, a second check, or without a sentence", async () => {
    const beside = harness({ sessionOpen: true });
    expect(await beside.run(true)).toEqual({ ok: false, error: "busy" });
    expect(beside.events).toEqual([]);

    const twice = harness();
    const first = twice.run(true);
    await settle();
    expect(await twice.run(true)).toEqual({ ok: false, error: "busy" });
    twice.push({ t: "result", check: PASSED });
    twice.finish({ ok: true, end: "result" });
    expect(await first).toEqual({ ok: true, value: PASSED });

    const mute = harness({ clip: null });
    expect(await mute.run(true)).toEqual({ ok: false, error: "unavailable" });
    expect(mute.windows).toEqual([]);
  });

  it("passes a refusal through when the server would not start a check", async () => {
    const h = harness();
    const done = h.run(true);
    await settle();
    h.finish({ ok: false, error: "busy" });
    expect(await done).toEqual({ ok: false, error: "busy" });
    expect(h.events).not.toContain("status");
    expect(h.windows).toEqual(["opened", "closed"]);
  });
});

describe("wavPcm", () => {
  const wav = (rate: number, extra = true) => {
    const data = Buffer.alloc(8, 1);
    const fmt = Buffer.alloc(16);
    fmt.writeUInt16LE(1, 0);
    fmt.writeUInt16LE(1, 2);
    fmt.writeUInt32LE(rate, 4);
    fmt.writeUInt32LE(rate * 2, 8);
    fmt.writeUInt16LE(2, 12);
    fmt.writeUInt16LE(16, 14);
    const chunk = (id: string, body: Buffer) => {
      const head = Buffer.alloc(8);
      head.write(id, 0, "ascii");
      head.writeUInt32LE(body.length, 4);
      return Buffer.concat([head, body]);
    };
    const body = Buffer.concat([
      Buffer.from("WAVE"),
      chunk("fmt ", fmt),
      // `say` writes a filler chunk before the samples.
      ...(extra ? [chunk("FLLR", Buffer.alloc(12))] : []),
      chunk("data", data),
    ]);
    const head = Buffer.alloc(8);
    head.write("RIFF", 0, "ascii");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
  };

  it("reads 24 kHz mono PCM16 past other chunks, and nothing else", () => {
    expect(wavPcm(wav(24_000))).toEqual(Buffer.alloc(8, 1));
    expect(wavPcm(wav(24_000, false))).toEqual(Buffer.alloc(8, 1));
    expect(wavPcm(wav(22_050))).toBeNull();
    expect(wavPcm(Buffer.from("not a wav file at all"))).toBeNull();
  });
});
