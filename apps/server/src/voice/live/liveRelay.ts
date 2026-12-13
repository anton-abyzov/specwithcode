/**
 * The audio relay between the phone and the GPT-Live WebSocket (1690 D-08),
 * with no I/O, so every rule is tested without sockets. Audio is 24 kHz mono
 * 16-bit little-endian PCM both ways.
 *
 * Uplink (phone to OpenAI):
 * - `seq` counts from 0 per session. A seq below the next expected one is a
 *   duplicate (a batch resent after a reconnect) and is dropped; a gap is
 *   accepted, since lost audio cannot come back.
 * - The WebSocket session has no wake policy or idle timeout (WebRTC only), so
 *   silence is not forwarded: a frame below `VOICED_DBFS` is held back once
 *   `HANGOVER_MS` of quiet has passed after speech. The last `PREROLL_MS` of
 *   held frames go up ahead of the next voiced frame, so a word's first
 *   syllable is never clipped, and the hangover lets the model hear that the
 *   person stopped. Whether OpenAI bills less for a WebSocket session that
 *   receives less audio is unproven; it saves the phone's uplink either way.
 *
 * Downlink (OpenAI to phone):
 * - GPT-Live has no cancel event. When the phone says the driver spoke over
 *   the answer, the bridge drops what it queued for the phone, and drops new
 *   answer audio for `INTERRUPT_SQUELCH_MS` while the model hears the driver
 *   and stops (the Mac test measured about 1 s of overhang).
 * - `speechStarted` comes from the first input transcript fragment of the
 *   driver's turn, never from the audio level, so echo cannot trigger it.
 * - `playoutEndsAt` estimates when the phone finishes playing what it was
 *   sent, so `ended` never cuts off the last words (the limit notice).
 */
import type {
  VoiceLiveDownlink,
  VoiceLiveEndReason,
  VoiceLiveEndResult,
} from "@specweave-studio/contracts";

const SAMPLE_RATE = 24_000;
const BYTES_PER_MS = (SAMPLE_RATE * 2) / 1000;
/** RMS level, in dBFS, at or above which a frame counts as speech. */
const VOICED_DBFS = -45;
export const HANGOVER_MS = 1_500;
export const PREROLL_MS = 300;
export const INTERRUPT_SQUELCH_MS = 1_000;
/** Downlink audio pieces are cut to at most this much (100 ms), under the wire limit. */
export const DOWNLINK_PIECE_BYTES = 4_800;

export const pcmMillis = (bytes: number) => bytes / BYTES_PER_MS;

/** RMS level of little-endian PCM16 in dBFS; silence is -160. */
export const levelDbfs = (pcm: Uint8Array): number => {
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) return -160;
  let sum = 0;
  for (let index = 0; index < samples; index += 1) {
    const low = pcm[index * 2]!;
    const high = pcm[index * 2 + 1]!;
    let value = (high << 8) | low;
    if (value >= 0x8000) value -= 0x10000;
    const normal = value / 32767;
    sum += normal * normal;
  }
  const rms = Math.sqrt(sum / samples);
  return rms > 0 ? 20 * Math.log10(rms) : -160;
};

// ------------------------------------------------------------------ uplink

export interface UplinkState {
  readonly nextSeq: number;
  /** Quiet since the last voiced frame, in ms; Infinity before any speech. */
  readonly quietMs: number;
  /** Held-back quiet frames, newest last, at most `PREROLL_MS` of them. */
  readonly preroll: ReadonlyArray<Uint8Array>;
}

export const initialUplink: UplinkState = { nextSeq: 0, quietMs: Infinity, preroll: [] };

export interface UplinkStep {
  readonly state: UplinkState;
  /** Frames to append to the session, in order. */
  readonly forward: ReadonlyArray<Uint8Array>;
  readonly duplicate: boolean;
  readonly voiced: boolean;
}

export const stepUplinkAudio = (state: UplinkState, seq: number, pcm: Uint8Array): UplinkStep => {
  if (seq < state.nextSeq) return { state, forward: [], duplicate: true, voiced: false };
  const nextSeq = seq + 1;
  const voiced = levelDbfs(pcm) >= VOICED_DBFS;
  if (voiced) {
    return {
      state: { nextSeq, quietMs: 0, preroll: [] },
      forward: [...state.preroll, pcm],
      duplicate: false,
      voiced,
    };
  }
  const quietMs = state.quietMs + pcmMillis(pcm.length);
  if (quietMs <= HANGOVER_MS) {
    return { state: { nextSeq, quietMs, preroll: [] }, forward: [pcm], duplicate: false, voiced };
  }
  const preroll = [...state.preroll, pcm];
  let held = preroll.reduce((sum, frame) => sum + pcmMillis(frame.length), 0);
  while (preroll.length > 1 && held > PREROLL_MS) held -= pcmMillis(preroll.shift()!.length);
  return { state: { nextSeq, quietMs, preroll }, forward: [], duplicate: false, voiced };
};

// ------------------------------------------------------------------ downlink

export interface DownlinkState {
  /** Answer audio before this time is dropped (an interrupt). */
  readonly squelchUntil: number;
  /** The driver's turn has begun since the model last spoke. */
  readonly driverTurn: boolean;
  /** When the phone should finish playing what it was sent. */
  readonly playoutEndsAt: number;
}

export const initialDownlink: DownlinkState = {
  squelchUntil: 0,
  driverTurn: false,
  playoutEndsAt: 0,
};

export const onAnswerAudio = (
  state: DownlinkState,
  bytes: number,
  at: number,
): { readonly state: DownlinkState; readonly forward: boolean } => {
  if (at < state.squelchUntil) return { state, forward: false };
  return {
    state: {
      ...state,
      driverTurn: false,
      playoutEndsAt: Math.max(at, state.playoutEndsAt) + pcmMillis(bytes),
    },
    forward: true,
  };
};

export const onHeard = (
  state: DownlinkState,
): { readonly state: DownlinkState; readonly speechStarted: boolean } => ({
  state: { ...state, driverTurn: true },
  speechStarted: !state.driverTurn,
});

export const onInterrupt = (state: DownlinkState, at: number): DownlinkState => ({
  ...state,
  squelchUntil: at + INTERRUPT_SQUELCH_MS,
  playoutEndsAt: at,
});

/** Cuts base64 PCM from OpenAI into pieces of at most `DOWNLINK_PIECE_BYTES`, whole samples only. */
export const downlinkPieces = (base64: string): ReadonlyArray<Uint8Array> => {
  const bytes = Buffer.from(base64, "base64");
  const usable = bytes.length - (bytes.length % 2);
  const pieces: Uint8Array[] = [];
  for (let start = 0; start < usable; start += DOWNLINK_PIECE_BYTES) {
    pieces.push(bytes.subarray(start, Math.min(usable, start + DOWNLINK_PIECE_BYTES)));
  }
  return pieces;
};

export const toBase64 = (pcm: Uint8Array) => Buffer.from(pcm).toString("base64");
export const fromBase64 = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));

/**
 * The phone's `LiveUnavailable` reason for how a session ended; absent is a
 * normal end (the phone hung up, or the session went idle).
 */
export const endReasonOf = (
  endedBy: VoiceLiveEndResult["endedBy"],
): VoiceLiveEndReason | undefined => {
  switch (endedBy) {
    case "phone":
    case "idle":
      return undefined;
    case "session-limit":
      return "sessionLimit";
    case "monthly-cap":
      return "spendLimit";
    // Locked-phone voice is no longer set up on the Mac; unlocked, the phone talks as before.
    case "locked-phone-off":
      return "notSetUp";
    case "openai":
    case "error":
      return "unreachable";
  }
};

export const endedDownlink = (endedBy: VoiceLiveEndResult["endedBy"]): VoiceLiveDownlink => {
  const reason = endReasonOf(endedBy);
  return { ended: reason === undefined ? {} : { reason } };
};
