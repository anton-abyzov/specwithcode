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
