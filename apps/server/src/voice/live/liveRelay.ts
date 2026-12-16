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
 * - GPT-Live has no cancel event. On an interrupt (the phone says the driver
 *   spoke over the answer, or the service heard words while the answer was
 *   still playing) the bridge drops what it queued for the phone and keeps
 *   dropping the model's output until the model goes quiet (1886 AC-06): no
 *   output for `SQUELCH_QUIET_MS`, or the driver's new words were heard and
 *   output starts again after `SQUELCH_TURN_GAP_MS` of quiet (the answer to
 *   them), and never longer than `SQUELCH_CAP_MS`. A fixed 1 s let a model
 *   that kept talking be heard again.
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
/** The model has stopped once it sent nothing for this long after an interrupt. */
export const SQUELCH_QUIET_MS = 400;
/** After the driver's new words, output that follows this much quiet is the new answer. */
export const SQUELCH_TURN_GAP_MS = 150;
/** An interrupt never mutes the model for longer than this. */
export const SQUELCH_CAP_MS = 8_000;
/** A phone's interrupt this soon after the service's own is the same interruption. */
export const INTERRUPT_ECHO_MS = 1_500;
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
}

export const stepUplinkAudio = (state: UplinkState, seq: number, pcm: Uint8Array): UplinkStep => {
  if (seq < state.nextSeq) return { state, forward: [], duplicate: true };
  const nextSeq = seq + 1;
  const voiced = levelDbfs(pcm) >= VOICED_DBFS;
  if (voiced) {
    return {
      state: { nextSeq, quietMs: 0, preroll: [] },
      forward: [...state.preroll, pcm],
      duplicate: false,
    };
  }
  const quietMs = state.quietMs + pcmMillis(pcm.length);
  if (quietMs <= HANGOVER_MS) {
    return { state: { nextSeq, quietMs, preroll: [] }, forward: [pcm], duplicate: false };
  }
  const preroll = [...state.preroll, pcm];
  let held = preroll.reduce((sum, frame) => sum + pcmMillis(frame.length), 0);
  while (preroll.length > 1 && held > PREROLL_MS) held -= pcmMillis(preroll.shift()!.length);
  return { state: { nextSeq, quietMs, preroll }, forward: [], duplicate: false };
};

// ------------------------------------------------------------------ downlink

/** The model's output is being dropped since an interrupt. */
export interface Squelch {
  /** When the interrupt happened. */
  readonly since: number;
  /** The model's last output, dropped or not; the interrupt's time before any. */
  readonly lastOutputAt: number;
  /** The driver's words were heard since the interrupt. */
  readonly heardSince: boolean;
}

export interface DownlinkState {
  /** Set from an interrupt until the model goes quiet; its output is dropped meanwhile. */
  readonly squelch: Squelch | null;
  /** The driver's turn has begun since the model last spoke. */
  readonly driverTurn: boolean;
  /** When the phone should finish playing what it was sent. */
  readonly playoutEndsAt: number;
  /** When the service's own hearing last interrupted; cleared by the phone's echo of it. */
  readonly heardInterruptAt: number | null;
}

export const initialDownlink: DownlinkState = {
  squelch: null,
  driverTurn: false,
  playoutEndsAt: 0,
  heardInterruptAt: null,
};

/** Whether output arriving at `at` would still be dropped. Changes nothing. */
export const isSquelched = (state: DownlinkState, at: number): boolean => {
  const squelch = state.squelch;
  if (squelch === null) return false;
  if (at - squelch.since >= SQUELCH_CAP_MS) return false;
  const quiet = at - squelch.lastOutputAt;
  if (quiet >= SQUELCH_QUIET_MS) return false;
  return !(squelch.heardSince && quiet >= SQUELCH_TURN_GAP_MS);
};

/**
 * One piece of the model's output (audio or its text) at `at`: dropped while
 * the squelch holds, and the squelch ends with the first piece that is not.
 */
export const onModelOutput = (
  state: DownlinkState,
  at: number,
): { readonly state: DownlinkState; readonly squelched: boolean } => {
  if (state.squelch === null) return { state, squelched: false };
  if (!isSquelched(state, at)) return { state: { ...state, squelch: null }, squelched: false };
  return {
    state: { ...state, squelch: { ...state.squelch, lastOutputAt: at } },
    squelched: true,
  };
};

export const onAnswerAudio = (
  state: DownlinkState,
  bytes: number,
  at: number,
): { readonly state: DownlinkState; readonly forward: boolean } => {
  const output = onModelOutput(state, at);
  if (output.squelched) return { state: output.state, forward: false };
  return {
    state: {
      ...output.state,
      driverTurn: false,
      playoutEndsAt: Math.max(at, output.state.playoutEndsAt) + pcmMillis(bytes),
    },
    forward: true,
  };
};

/** The driver's words arrived: the turn begins, and a squelch knows they were heard. */
export const onHeard = (
  state: DownlinkState,
): { readonly state: DownlinkState; readonly speechStarted: boolean } => ({
  state: {
    ...state,
    driverTurn: true,
    squelch: state.squelch === null ? null : { ...state.squelch, heardSince: true },
  },
  speechStarted: !state.driverTurn,
});

/** `heard`: the service heard the driver's words, which is what set this interrupt off. */
export const onInterrupt = (state: DownlinkState, at: number, heard = false): DownlinkState => ({
  ...state,
  squelch: { since: at, lastOutputAt: at, heardSince: heard },
  playoutEndsAt: at,
  heardInterruptAt: heard ? at : null,
});

/**
 * The phone's own interrupt. A phone also sends one back when the service
 * heard the driver first: that echo, inside `INTERRUPT_ECHO_MS`, changes
 * nothing, because a second squelch started there would swallow the start of
 * the next answer. Only the first interrupt after the service's counts as one.
 * So does a repeat before any new output reached the phone (a retried send).
 */
export const onPhoneInterrupt = (
  state: DownlinkState,
  at: number,
): { readonly state: DownlinkState; readonly echo: boolean } => {
  const heardAt = state.heardInterruptAt;
  if (heardAt !== null && at - heardAt < INTERRUPT_ECHO_MS) {
    return { state: { ...state, heardInterruptAt: null }, echo: true };
  }
  // Nothing of the model's has gone to the phone since the last interrupt:
  // there is nothing new to stop, and starting over would forget that the
  // driver's words were heard.
  if (state.squelch !== null) return { state, echo: true };
  return { state: onInterrupt(state, at), echo: false };
};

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
