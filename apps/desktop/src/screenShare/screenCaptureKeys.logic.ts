import { CONTROL_KEY_CODES } from "./screenControl.logic.ts";

export interface CaptureLease {
  readonly live: boolean;
  readonly keyWindow: boolean;
  readonly pictureFocused: boolean;
  readonly heartbeat: number;
}

export function canCaptureKeys(lease: CaptureLease, now: number): boolean {
  const age = now - lease.heartbeat;
  return lease.live && lease.keyWindow && lease.pictureFocused && age >= 0 && age < 1000;
}

// The child acknowledges on the same run loop as its active event tap.
export const CAPTURE_POLL_MS = 25;
export const CAPTURE_WATCHDOG_MS = 125;

/**
 * One watchdog tick. The helper answers each lease line with a pulse, and that answer is read
 * before the next tick, so a tick that finds no pulse since the previous write counts a round
 * unanswered. A stall in this process delays one answer at most; two unanswered rounds in a row
 * with an old pulse mean the helper has stopped, however late the ticks run (1519 PR 1101).
 */
export function captureWatchdogTick(input: {
  readonly now: number;
  readonly ready: boolean;
  readonly lastPulse: number;
  /** When the previous lease line went to the helper, or null before the first. */
  readonly lastWrite: number | null;
  readonly unanswered: number;
}): { readonly kill: boolean; readonly unanswered: number } {
  // Startup gets longer because the child cannot install its tap until its first lease.
  if (!input.ready) return { kill: input.now - input.lastPulse > 3000, unanswered: 0 };
  const answered = input.lastWrite === null || input.lastPulse >= input.lastWrite;
  const unanswered = answered ? 0 : input.unanswered + 1;
  return {
    kill: unanswered >= 2 && input.now - input.lastPulse > CAPTURE_WATCHDOG_MS,
    unanswered,
  };
}

/**
 * A Command key-up's `held`: the keys still down on this Mac, each a key the machine can take and
 * none twice. Any number of them may be held (a rollover keyboard), so the bound is every key.
 */
export const isHeldList = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) &&
  value.length <= CONTROL_KEY_CODES.size &&
  new Set(value).size === value.length &&
  value.every((code) => typeof code === "string" && CONTROL_KEY_CODES.has(code));

/**
 * Whether an interval tick ran late (1519 PR 1101 round 3): this process stalled, so answers the
 * helper sent during the stall may still wait to be read. The kill check of a late tick runs on
 * `setImmediate`, after the poll phase has read them, so a healthy helper that missed one answer
 * just before the stall is not killed for it.
 */
export function captureTickLate(previousTick: number | null, now: number): boolean {
  return previousTick !== null && now - previousTick > CAPTURE_POLL_MS * 2;
}
