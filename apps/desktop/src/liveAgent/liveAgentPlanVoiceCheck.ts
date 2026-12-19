// @effect-diagnostics nodeBuiltinImport:off -- Makes the check's test sentence with macOS `say` into a private temporary file.
// @effect-diagnostics globalTimers:off -- The check's waits and frame pacing run outside any Effect fiber.
/**
 * "Check ChatGPT voice" (1953, route B), the desktop's half. Only a click in Settings runs it: it
 * uses a little of the plan's voice allowance. The server judges; this side holds the real hidden
 * voice window and plays the test sentence into it.
 *
 * 1. The sentence is made on this Mac with `say` into a private temporary file, as 24 kHz mono
 *    PCM16, and read back. Nothing plays aloud, and the microphone is never opened.
 * 2. The hidden voice window (the same one a session uses) makes its offer, and the server starts
 *    Codex and realtime with it.
 * 3. Once the server answered and the peer is connected, the sentence goes into the window's
 *    outgoing track in 20 ms frames, at the pace it was spoken, as the helper's frames would.
 * 4. The server's last line is the result. The window goes in every case.
 *
 * A window that fails, a peer that never connects, or no result in time drops the stream: the
 * server then keeps a failed check and stops Codex, and the status is read again.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  LiveAgentBridgeError,
  LiveAgentBridgeResult,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_PLAN_VOICE_CHECK_MS,
  LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE,
  type LiveAgentPlanVoiceCheck,
  type LiveAgentPlanVoiceCheckChunk,
  type LiveAgentPlanVoiceCheckStep,
} from "@specweave-studio/shared/liveAgent/voiceSession";

import type { PlanVoiceCheckStreamResult } from "./LiveAgentServer.ts";
import type { OpenVoiceWindow } from "./LiveAgentVoiceWindow.ts";

/** 20 ms of 24 kHz mono PCM16, the helper's frame size. */
export const CHECK_FRAME_BYTES = 960;
const CHECK_FRAME_MS = 20;
/** Quiet before the sentence, once connected, so its start is heard whole. */
const CHECK_LEAD_MS = 600;
/** After the answer, the peer must connect within this long. */
export const CHECK_CONNECT_MS = 10_000;
/** After a stream dropped here, the server's kept result is read this long later. */
export const CHECK_SETTLE_MS = 500;
/** Stream ends that mean the check stopped midway, not that it was refused before it began. */
const STOPPED = new Set(["aborted", "unavailable", "malformed", "no_end", "too_large"]);
/** The sentence is at most this long: 24 kHz PCM16 for 10 s. */
const MAX_CLIP_BYTES = 24_000 * 2 * 10;

export interface PlanVoiceCheckServer {
  planVoiceCheckStatus(): Promise<LiveAgentBridgeResult<LiveAgentPlanVoiceCheck>>;
  planVoiceCheck(
    sdp: string,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentPlanVoiceCheckChunk) => void,
  ): Promise<PlanVoiceCheckStreamResult>;
}

export interface PlanVoiceCheckDeps {
  readonly server: PlanVoiceCheckServer;
  readonly window: OpenVoiceWindow;
  /** The sentence as 24 kHz mono PCM16, or null when it cannot be made. */
  readonly clip: () => Promise<Buffer | null>;
  readonly after: (ms: number, run: () => void) => () => void;
  /** Whether a Persi Jarvis session runs now: no check beside it. */
  readonly sessionOpen: () => boolean;
}

/** The PCM16 samples of a WAV file `say` wrote, or null unless it is 24 kHz mono 16-bit PCM. */
export function wavPcm(wav: Buffer): Buffer | null {
  if (wav.length < 12 || wav.toString("ascii", 0, 4) !== "RIFF") return null;
  if (wav.toString("ascii", 8, 12) !== "WAVE") return null;
  let format: { channels: number; rate: number; bits: number; tag: number } | null = null;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString("ascii", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (body + size > wav.length) return null;
    if (id === "fmt " && size >= 16)
      format = {
        tag: wav.readUInt16LE(body),
        channels: wav.readUInt16LE(body + 2),
        rate: wav.readUInt32LE(body + 4),
        bits: wav.readUInt16LE(body + 14),
      };
    if (id === "data") {
      if (
        format === null ||
        format.tag !== 1 ||
        format.channels !== 1 ||
        format.rate !== 24_000 ||
        format.bits !== 16 ||
        size === 0 ||
        size % 2 !== 0 ||
        size > MAX_CLIP_BYTES
      )
        return null;
      return Buffer.from(wav.subarray(body, body + size));
    }
    at = body + size + (size % 2);
  }
  return null;
}

/** Makes the check's sentence with macOS `say`, into a private folder that is removed after. */
export async function sayClip(): Promise<Buffer | null> {
  const folder = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "persi-voice-check-"));
  try {
    const file = NodePath.join(folder, "sentence.wav");
    await new Promise<void>((resolve, reject) => {
      NodeChildProcess.execFile(
        "/usr/bin/say",
        [
          "-o",
          file,
          "--file-format=WAVE",
          "--data-format=LEI16@24000",
          LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE,
        ],
        { timeout: 10_000, env: { PATH: "/usr/bin:/bin" } },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    return wavPcm(await NodeFSP.readFile(file));
  } catch {
    return null;
  } finally {
    await NodeFSP.rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The bridge's `planVoiceCheck`: `run: false` reads the status; `run: true` runs one check, with
 * each step passed to `progress`. One at a time, and never beside a session.
 */
export function makePlanVoiceCheck(deps: PlanVoiceCheckDeps) {
  let running = false;
  return async (
    run: unknown,
    progress: (step: LiveAgentPlanVoiceCheckStep) => void,
  ): Promise<LiveAgentBridgeResult<LiveAgentPlanVoiceCheck>> => {
    if (run !== true) return deps.server.planVoiceCheckStatus();
    if (running || deps.sessionOpen()) return { ok: false, error: "busy" };
    running = true;
    try {
      return await checkOnce(deps, progress);
    } finally {
      running = false;
    }
  };
}

async function checkOnce(
  deps: PlanVoiceCheckDeps,
  progress: (step: LiveAgentPlanVoiceCheckStep) => void,
): Promise<LiveAgentBridgeResult<LiveAgentPlanVoiceCheck>> {
  // Made before anything starts, so a sentence that cannot be made spends nothing.
  const clip = await deps.clip();
  if (clip === null) return { ok: false, error: "unavailable" };
  const abort = new AbortController();
  const cancels: Array<() => void> = [];
  let result: LiveAgentPlanVoiceCheck | null = null;
  let answered = false;
  let connected = false;
  let played = false;
  const window = deps.window({
    connected: () => {
      connected = true;
      if (answered) play();
    },
    failed: () => abort.abort(),
    // The check plays nothing: ChatGPT voice only listens.
    audio: () => undefined,
    model: () => undefined,
  });
  const play = () => {
    if (played || abort.signal.aborted) return;
    played = true;
    progress("listening");
    const frames = Math.ceil(clip.length / CHECK_FRAME_BYTES);
    for (let i = 0; i < frames; i += 1)
      cancels.push(
        deps.after(CHECK_LEAD_MS + i * CHECK_FRAME_MS, () => {
          if (!abort.signal.aborted)
            window.pcm(clip.subarray(i * CHECK_FRAME_BYTES, (i + 1) * CHECK_FRAME_BYTES));
        }),
      );
  };
  cancels.push(deps.after(LIVE_AGENT_PLAN_VOICE_CHECK_MS, () => abort.abort()));
  try {
    const sdp = await window.offer();
    if (sdp === null) return { ok: false, error: "unavailable" };
    const ended = await deps.server.planVoiceCheck(sdp, abort.signal, (chunk) => {
      switch (chunk.t) {
        case "step":
          progress(chunk.step);
          return;
        case "answer":
          if (answered) return;
          answered = true;
          progress("connecting");
          window.answer(chunk.sdp);
          cancels.push(
            deps.after(CHECK_CONNECT_MS, () => {
              if (!connected) abort.abort();
            }),
          );
          if (connected) play();
          return;
        case "result":
          result = chunk.check;
          return;
      }
    });
    if (ended.ok && result !== null) return { ok: true, value: result };
    // Refused before it started (busy, team rules, not in this build): nothing was kept.
    if (!ended.ok && !STOPPED.has(ended.error))
      return { ok: false, error: ended.error as LiveAgentBridgeError };
    // Stopped here without a result: the server keeps a failed check as it drops the stream.
    // Read that once it had a moment to.
    await new Promise<void>((resolve) => cancels.push(deps.after(CHECK_SETTLE_MS, resolve)));
    return deps.server.planVoiceCheckStatus();
  } finally {
    for (const cancel of cancels) cancel();
    window.close();
  }
}
