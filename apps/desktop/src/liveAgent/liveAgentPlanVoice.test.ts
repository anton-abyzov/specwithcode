import {
  LIVE_AGENT_PLAN_VOICE_AWAIT_MS,
  LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS,
  type LiveAgentPlanVoiceChunk,
  type LiveAgentPlanVoiceSend,
} from "@specweave-studio/shared/liveAgent/voiceSession";
import { describe, expect, it, vi } from "vite-plus/test";

import type { PlanVoiceStreamResult } from "./LiveAgentServer.ts";
import type { VoiceWindowHandlers } from "./LiveAgentVoiceWindow.ts";
import {
  PLAN_VOICE_OPEN_WAIT_MS,
  PLAN_VOICE_SLOW_TEXT,
  PlanVoiceRelay,
  planSpanCapMs,
  planVoiceFallbackText,
} from "./liveAgentPlanVoice.ts";
import type { FinalEvent } from "./liveAgentVoice.ts";

const SESSION = "grant-1";
const SDP = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n";
const ANSWER = "v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\ns=-\r\n";
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const pcm = (bytes: number) => Buffer.alloc(bytes, 1).toString("base64");
const final = (utterance: number, text: string): FinalEvent => ({
  event: "final",
  utterance,
  revision: 2,
  text,
  audioEndMsAgo: 300,
});

const rig = (session: () => string | null = () => SESSION) => {
  const clock = { now: 0 };
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const streams: {
    session: string;
    sdp: string;
    signal: AbortSignal;
    emit: (chunk: LiveAgentPlanVoiceChunk) => void;
    end: (result: PlanVoiceStreamResult) => void;
  }[] = [];
  const sent: LiveAgentPlanVoiceSend[] = [];
  const server = {
    planVoice: vi.fn(
      (
        session: string,
        sdp: string,
        signal: AbortSignal,
        onChunk: (chunk: LiveAgentPlanVoiceChunk) => void,
      ) =>
        new Promise<PlanVoiceStreamResult>((end) =>
          streams.push({ session, sdp, signal, emit: onChunk, end }),
        ),
    ),
    planVoiceSend: vi.fn(async (body: LiveAgentPlanVoiceSend) => {
      sent.push(body);
      return { ok: true, value: { ok: true } } as const;
    }),
  };
  const windows: {
    handlers: VoiceWindowHandlers;
    offer: ReturnType<typeof vi.fn>;
    answer: ReturnType<typeof vi.fn>;
    pcm: ReturnType<typeof vi.fn>;
    line: ReturnType<typeof vi.fn>;
    interrupt: ReturnType<typeof vi.fn>;
    playing: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    closed: boolean;
  }[] = [];
  let offerSdp: string | null = SDP;
  const window = vi.fn((handlers: VoiceWindowHandlers) => {
    const made = {
      handlers,
      offer: vi.fn(async () => offerSdp),
      answer: vi.fn(),
      pcm: vi.fn(),
      line: vi.fn(),
      interrupt: vi.fn(),
      playing: vi.fn(),
      close: vi.fn(() => {
        made.closed = true;
      }),
      closed: false,
    };
    windows.push(made);
    return made;
  });
  const helper = vi.fn(async (_request: unknown) => ({ ok: true }));
  const fallback = vi.fn();
  const note = vi.fn();
  const delivered: FinalEvent[] = [];
  const relay = new PlanVoiceRelay({
    server,
    window,
    session,
    helper,
    now: () => clock.now,
    after: (ms, run) => {
      const timer = { at: clock.now + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    fallback,
    note,
  });
  const advance = async (ms: number) => {
    clock.now += ms;
    for (const timer of timers)
      if (timer.live && timer.at <= clock.now) {
        timer.live = false;
        timer.run();
      }
    await flush();
  };
  /** Opens a session: the window offers, the server answers, the peer connects. */
  const opened = async () => {
    relay.open();
    await flush();
    streams.at(-1)!.emit({ t: "answer", voice: "voice-1", sdp: ANSWER });
    windows.at(-1)!.handlers.connected();
    await flush();
  };
  const played = () =>
    helper.mock.calls
      .map(([request]) => request as { op: string; seq?: number; pcm?: string })
      .filter((request) => request.op === "voicePlay");
  return {
    clock,
    server,
    streams,
    sent,
    windows,
    window,
    noOffer: () => {
      offerSdp = null;
    },
    helper,
    fallback,
    note,
    relay,
    advance,
    opened,
    played,
    delivered,
    take: (event: FinalEvent) => relay.final(event, (ready) => delivered.push(ready)),
  };
};

describe("ChatGPT voice on the desktop (1953, route B)", () => {
  it("opens a hidden window, sends its offer to the server and answers the window", async () => {
    const r = rig();
    // Speech before the peer is up is dropped: the track plays in real time.
    r.relay.input(pcm(960));
    r.relay.open();
    await flush();
    expect(r.window).toHaveBeenCalledTimes(1);
    expect(r.server.planVoice).toHaveBeenCalledWith(
      SESSION,
      SDP,
      expect.any(AbortSignal),
      expect.any(Function),
    );
    r.streams[0]!.emit({ t: "answer", voice: "voice-1", sdp: ANSWER });
    await flush();
    expect(r.windows[0]!.answer).toHaveBeenCalledWith(ANSWER);
    r.relay.input(pcm(960));
    expect(r.windows[0]!.pcm).not.toHaveBeenCalled();
    r.windows[0]!.handlers.connected();
    r.relay.input(pcm(960));
    expect(r.windows[0]!.pcm).toHaveBeenCalledTimes(1);
    // Opening again while open makes no second window.
    r.relay.open();
    expect(r.window).toHaveBeenCalledTimes(1);
  });

  it("serves an utterance that began before the peer connected with this Mac's words, once", async () => {
    const r = rig();
    r.relay.utteranceOpened(1);
    await flush();
    r.streams[0]!.emit({ t: "answer", voice: "voice-1", sdp: ANSWER });
    r.windows[0]!.handlers.connected();
    await flush();
    // The server never hears of utterance 1, so no fragment of it can bind.
    expect(r.sent).toEqual([]);
    r.take(final(1, "open the downloads folder"));
    expect(r.delivered).toEqual([expect.objectContaining({ text: "open the downloads folder" })]);
    expect(r.delivered[0]!.speech).toBeUndefined();
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 1,
      text: "the downloads folder",
      final: true,
    });
    expect(r.delivered).toHaveLength(1);
    expect(r.note).not.toHaveBeenCalled();
    expect(await r.relay.say("Opened Downloads.")).toBe(false);
    // The next utterance is heard from its start and binds.
    r.relay.utteranceOpened(2);
    await flush();
    expect(r.sent).toEqual([
      { session: SESSION, voice: "voice-1", m: "utterance", utterance: 2, open: true },
    ]);
  });

  it("starts a turn only from the helper's final, with ChatGPT voice's words, exactly once", async () => {
    const r = rig();
    await r.opened();
    // A transcript for an utterance the helper never opened starts nothing.
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 7,
      revision: 1,
      text: "open the terminal",
      final: true,
    });
    r.relay.utteranceOpened(1);
    await flush();
    r.take(final(1, "open main dot pie"));
    await flush();
    expect(r.sent.map((body) => body.m === "utterance" && [body.utterance, body.open])).toEqual([
      [1, true],
      [1, false],
    ]);
    expect(r.delivered).toEqual([]);
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 1,
      text: "Open main",
      final: false,
    });
    expect(r.delivered).toEqual([]);
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 2,
      text: "Open main dot py in VS Code",
      final: true,
    });
    expect(r.delivered).toEqual([
      expect.objectContaining({
        utterance: 1,
        text: "Open main dot py in VS Code",
        speech: "chatgpt-voice",
      }),
    ]);
    // A corrected final for the same utterance changes nothing: the turn already went.
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 3,
      text: "Open main dot py",
      final: true,
    });
    expect(r.delivered).toHaveLength(1);
    expect(r.note).not.toHaveBeenCalled();
  });

  it("takes an early final for the utterance when the helper's final comes after it", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened(1);
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 1,
      text: "Scroll down",
      final: true,
    });
    r.take(final(1, "scroll town"));
    expect(r.delivered).toEqual([
      expect.objectContaining({ text: "Scroll down", speech: "chatgpt-voice" }),
    ]);
  });

  it("uses the words from this Mac, with a note, when ChatGPT voice is slow, and drops its late words", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened(1);
    r.take(final(1, "scroll down"));
    await r.advance(LIVE_AGENT_PLAN_VOICE_AWAIT_MS - 1);
    expect(r.delivered).toEqual([]);
    await r.advance(1);
    expect(r.delivered).toEqual([
      expect.objectContaining({
        text: "scroll down",
        audioEndMsAgo: 300 + LIVE_AGENT_PLAN_VOICE_AWAIT_MS,
      }),
    ]);
    expect(r.delivered[0]!.speech).toBeUndefined();
    expect(r.note).toHaveBeenCalledWith(PLAN_VOICE_SLOW_TEXT);
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 1,
      text: "Scroll down",
      final: true,
    });
    expect(r.delivered).toHaveLength(1);
  });

  it("does not wait for words the server cannot bind: the final goes at once", async () => {
    const r = rig();
    // Still opening: the server does not know utterance 1.
    r.relay.utteranceOpened(1);
    r.take(final(1, "what time is it"));
    expect(r.delivered).toEqual([expect.objectContaining({ text: "what time is it" })]);
    expect(r.note).not.toHaveBeenCalled();
    // Its reply is spoken on this Mac.
    expect(await r.relay.say("It is noon.")).toBe(false);
  });

  it("sends a released line for its utterance, plays only gated audio, and returns the line on refusal", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened(1);
    r.take(final(1, "what is two plus two"));
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 1,
      text: "What is 2 + 2?",
      final: true,
    });
    expect(await r.relay.say("2 + 2 is 4.")).toBe(true);
    expect(r.sent.at(-1)).toEqual({
      session: SESSION,
      voice: "voice-1",
      m: "say",
      utterance: 1,
      text: "2 + 2 is 4.",
    });
    // The server opens the gate; the window caps the span as the server does.
    r.streams[0]!.emit({ t: "line", line: 1, on: true });
    expect(r.windows[0]!.line).toHaveBeenLastCalledWith(true, planSpanCapMs("2 + 2 is 4."));
    r.windows[0]!.handlers.audio(Buffer.alloc(4_800, 2));
    r.windows[0]!.handlers.audio(Buffer.alloc(4_800, 3));
    await flush();
    expect(r.played().map((request) => request.seq)).toEqual([1, 2]);
    expect(Buffer.from(r.played()[0]!.pcm!, "base64").length).toBe(4_800);
    r.streams[0]!.emit({ t: "line", line: 1, on: false });
    expect(r.windows[0]!.line).toHaveBeenLastCalledWith(false);
    // The helper's playback turns the outgoing track silent (half duplex).
    r.relay.playing(true);
    expect(r.windows[0]!.playing).toHaveBeenCalledWith(true);
    // A line the server does not take is spoken on this Mac.
    r.server.planVoiceSend.mockImplementationOnce(
      async () => ({ ok: false, error: "not_found" }) as never,
    );
    expect(await r.relay.say("Anything else?")).toBe(false);
  });

  it("speaks nothing through ChatGPT voice for a typed request or a superseded utterance", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened(1);
    r.take(final(1, "open notes"));
    r.relay.typed();
    expect(await r.relay.say("Opened Notes.")).toBe(false);
    r.relay.utteranceOpened(2);
    r.take(final(2, "close it"));
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 2,
      revision: 1,
      text: "Close it",
      final: true,
    });
    r.relay.utteranceOpened(3);
    // Utterance 3 superseded the turn of utterance 2.
    expect(await r.relay.say("Closed.")).toBe(false);
    expect(r.sent.filter((body) => body.m === "say")).toEqual([]);
  });

  it("stops the line on a talk press and drops what still comes until the next line", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened(1);
    r.take(final(1, "read it"));
    r.streams[0]!.emit({
      t: "transcript",
      utterance: 1,
      revision: 1,
      text: "Read it",
      final: true,
    });
    await r.relay.say("Here it is.");
    r.streams[0]!.emit({ t: "line", line: 1, on: true });
    r.relay.interrupt();
    await flush();
    expect(r.windows[0]!.interrupt).toHaveBeenCalled();
    expect(r.sent.at(-1)).toMatchObject({ m: "interrupt" });
    expect(r.helper).toHaveBeenCalledWith({ op: "voiceStop" });
    r.windows[0]!.handlers.audio(Buffer.alloc(4_800));
    await flush();
    expect(r.played()).toEqual([]);
    r.streams[0]!.emit({ t: "line", line: 2, on: true });
    r.windows[0]!.handlers.audio(Buffer.alloc(4_800));
    await flush();
    expect(r.played()).toHaveLength(1);
  });

  it("falls back to this Mac for the rest of the session on a server fallback", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened(1);
    r.take(final(1, "open safari"));
    r.streams[0]!.emit({ t: "fallback", reason: "limit_reached" });
    await flush();
    expect(r.fallback).toHaveBeenCalledWith("limit_reached");
    // The held final goes with this Mac's words, and the window is gone.
    expect(r.delivered).toEqual([expect.objectContaining({ text: "open safari" })]);
    expect(r.windows[0]!.closed).toBe(true);
    expect(r.helper).toHaveBeenCalledWith({ op: "voiceStop", fallback: true });
    expect(r.sent.at(-1)).toMatchObject({ m: "close" });
    expect(r.relay.state).toBe("fallback");
    r.relay.utteranceOpened(2);
    r.relay.input(pcm(960));
    expect(r.window).toHaveBeenCalledTimes(1);
    expect(await r.relay.say("Opened Safari.")).toBe(false);
  });

  it("falls back when the window fails, when it makes no offer, and when nothing connects in time", async () => {
    const failed = rig();
    await failed.opened();
    failed.windows[0]!.handlers.failed();
    expect(failed.fallback).toHaveBeenCalledWith("unreachable");

    const silent = rig();
    silent.noOffer();
    silent.relay.open();
    await flush();
    expect(silent.server.planVoice).not.toHaveBeenCalled();
    expect(silent.fallback).toHaveBeenCalledWith("unreachable");

    const stuck = rig();
    stuck.relay.open();
    await flush();
    stuck.streams[0]!.emit({ t: "answer", voice: "voice-1", sdp: ANSWER });
    await stuck.advance(PLAN_VOICE_OPEN_WAIT_MS);
    expect(stuck.fallback).toHaveBeenCalledWith("unreachable");
    expect(stuck.windows[0]!.closed).toBe(true);
  });

  it("maps a refusal before any stream to its reason", async () => {
    const r = rig();
    r.relay.open();
    await flush();
    r.streams[0]!.end({ ok: false, error: "consent_required" });
    await flush();
    expect(r.fallback).toHaveBeenCalledWith("consent_required");
  });

  it("closes for quiet and opens a new window on the next speech", async () => {
    const r = rig();
    await r.opened();
    r.streams[0]!.emit({ t: "end", reason: "idle" });
    r.streams[0]!.end({ ok: true, end: "idle" });
    await flush();
    expect(r.relay.state).toBe("closed");
    expect(r.windows[0]!.closed).toBe(true);
    r.relay.utteranceOpened(4);
    await flush();
    expect(r.window).toHaveBeenCalledTimes(2);
    expect(r.fallback).not.toHaveBeenCalled();
  });

  it("on Stop sends close first, then drops the stream and the window", async () => {
    const r = rig();
    await r.opened();
    r.relay.close();
    expect(r.sent.at(-1)).toEqual({ session: SESSION, voice: "voice-1", m: "close" });
    await flush();
    expect(r.streams[0]!.signal.aborted).toBe(true);
    expect(r.windows[0]!.closed).toBe(true);
    expect(r.helper).toHaveBeenCalledWith({ op: "voiceStop" });
    r.relay.open();
    expect(r.window).toHaveBeenCalledTimes(1);
  });

  it("keeps a model id only when the session reported a gpt-live one", async () => {
    const r = rig();
    await r.opened();
    r.windows[0]!.handlers.model("gpt-live-1.2");
    expect(r.relay.model).toBe("gpt-live-1.2");
    r.windows[0]!.handlers.model("gpt-4o");
    expect(r.relay.model).toBeNull();
  });

  it("has a plain note for every fallback reason", () => {
    for (const reason of LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS) {
      const text = planVoiceFallbackText(reason);
      expect(text).toMatch(/Using speech recognition and the voice on this Mac\.$/);
      expect(text).not.toMatch(/Studio|SpecWithCode|experimental|beta|fastest|\u2014/i);
    }
  });
});
