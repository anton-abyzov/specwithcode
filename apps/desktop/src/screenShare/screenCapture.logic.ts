// @effect-diagnostics globalTimers:off -- `withTimeout` bounds a native call that can hang; it runs outside any Effect fiber.
/**
 * The parts of capturing the screen that need no screen (1490): how big a
 * frame is, where the pointer falls in it, and the rule that no picture taken
 * across a lock ever leaves.
 */
import { SCREEN_CAPTURE_LOCK } from "@specweave-studio/contracts";
import type { ScreenShareGrab, ScreenShareLook } from "./screenShareSession.logic.ts";

/** The size that fits within `maxEdge` on its longer side, keeping the shape. Never enlarges. */
export const fitWithin = (
  width: number,
  height: number,
  maxEdge: number,
): { readonly width: number; readonly height: number } => {
  const longer = Math.max(width, height);
  if (longer <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, maxEdge / longer);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The pointer in frame pixels, or nothing when it is on another display.
 * `cursor` and `bounds` are in the same screen points; the frame may be any size.
 */
export const pointerInFrame = (
  cursor: { readonly x: number; readonly y: number },
  bounds: Rect,
  frame: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } | undefined => {
  if (bounds.width <= 0 || bounds.height <= 0) return undefined;
  const x = cursor.x - bounds.x;
  const y = cursor.y - bounds.y;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return undefined;
  return {
    x: Math.round((x / bounds.width) * frame.width),
    y: Math.round((y / bounds.height) * frame.height),
  };
};

/** `unknown` is treated as locked everywhere: no picture is sent on a guess. */
export type LockState = "unlocked" | "locked" | "unknown";

/**
 * Lock state from two sources: the system's lock and unlock events, which
 * arrive at once, and a direct question, which is right even if an event was
 * missed. Either saying locked rules out a desktop frame. An unknown answer
 * rules out both kinds of frame, even after a lock event.
 */
export const makeLockWatch = (ask: () => string) => {
  let lockedByEvent = false;
  let generation = 0;
  return {
    generation: () => generation,
    onLock: () => {
      lockedByEvent = true;
      generation += 1;
    },
    onUnlock: () => {
      lockedByEvent = false;
      generation += 1;
    },
    state: (): LockState => {
      let answer: string;
      try {
        answer = ask();
      } catch {
        return "unknown";
      }
      if (answer === "locked") return "locked";
      if (answer !== "active" && answer !== "idle") return "unknown";
      return lockedByEvent ? "locked" : "unlocked";
    },
  };
};

/** The source pixels of the last validated desktop capture, before any viewer resize.
 * Only dimensions and a digest stay on the host. */
export interface DesktopBaseline {
  readonly via: "thumbnail" | "screencapture";
  readonly width: number;
  readonly height: number;
  readonly digest: string;
}

export interface Still {
  readonly baseline?: DesktopBaseline;
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** 1519: the digest of the picture before encoding, when the capture made one. */
  readonly digest?: string;
  /** Measured before encoding, only for a lock-screen look. */
  readonly nonBlack?: number;
  readonly grabMs?: number;
  /** 1519: resizing and comparing with the picture sent last, before the encode. */
  readonly prepMs?: number;
  readonly encodeMs?: number;
  readonly quality?: number;
}

/** The capture found the picture it sent last and did not encode it again. */
export const SAME_PICTURE = "same" as const;

export const LOCK_FRAME_MIN_NON_BLACK = 0.02;

/** Ignore the alpha channel and near-black noise in an otherwise blank screen. */
export function nonBlackShare(bgra: Uint8Array, width: number, height: number): number {
  if (width <= 0 || height <= 0 || bgra.length !== width * height * 4) return 0;
  const step = width < 64 || height < 64 ? 1 : 8;
  let lit = 0;
  let samples = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const offset = 4 * (y * width + x);
      if (Math.max(bgra[offset] ?? 0, bgra[offset + 1] ?? 0, bgra[offset + 2] ?? 0) > 16) lit += 1;
      samples += 1;
    }
  }
  return lit / samples;
}

/**
 * A look is for either the desktop or this session's lock screen. Never use
 * one as the other, even if the machine changes state during the capture.
 */
export const makeFrameGrabber = (deps: {
  readonly lockState: () => LockState;
  readonly generation?: () => number;
  readonly still: (
    displayId: string,
    look?: ScreenShareLook,
    desktop?: DesktopBaseline,
  ) => Promise<Still | typeof SAME_PICTURE | null>;
  readonly pointer: (
    displayId: string,
    frame: { readonly width: number; readonly height: number },
  ) => { readonly x: number; readonly y: number } | undefined;
  readonly digest: (jpeg: Uint8Array) => string;
}) => {
  // An unchanged picture is safe to keep only if we previously validated it as
  // a lock frame on this display. An old desktop digest is never enough.
  const desktop = new Map<string, { digest: string; baseline: DesktopBaseline | undefined }>();
  const lockFrame = new Map<string, string>();
  return async (displayId: string, look?: ScreenShareLook): Promise<ScreenShareGrab> => {
    const locked = look?.lockScreenView === true;
    const expected = locked ? "locked" : "unlocked";
    const refused = (): ScreenShareGrab => {
      lockFrame.delete(displayId);
      return locked ? { kind: "locked", picture: false } : { kind: "locked" };
    };
    const generation = deps.generation?.();
    if (deps.lockState() !== expected) return refused();
    if (!locked) lockFrame.delete(displayId);
    let still: Still | typeof SAME_PICTURE | null;
    try {
      still = await deps.still(
        displayId,
        look,
        locked ? desktop.get(displayId)?.baseline : undefined,
      );
    } catch {
      still = null;
    }
    if (deps.lockState() !== expected || deps.generation?.() !== generation) return refused();
    if (still === SAME_PICTURE) {
      if (!locked) return { kind: "same" };
      return look.previousDigest !== null && look.previousDigest === lockFrame.get(displayId)
        ? { kind: SCREEN_CAPTURE_LOCK.same }
        : refused();
    }
    if (still === null || still.jpeg.length === 0) return locked ? refused() : { kind: "none" };
    const digest = still.digest ?? deps.digest(still.jpeg);
    if (locked) {
      const visible = (still.nonBlack ?? 0) >= LOCK_FRAME_MIN_NON_BLACK;
      if (!visible || digest === desktop.get(displayId)?.digest) return refused();
      lockFrame.set(displayId, digest);
    } else {
      desktop.set(displayId, { digest, baseline: still.baseline });
    }
    const pointer = deps.pointer(displayId, still);
    return {
      kind: locked ? SCREEN_CAPTURE_LOCK.frame : "frame",
      jpeg: still.jpeg,
      width: still.width,
      height: still.height,
      ...(pointer === undefined ? {} : { pointer }),
      digest,
      ...(still.grabMs === undefined ? {} : { grabMs: still.grabMs }),
      ...(still.prepMs === undefined ? {} : { prepMs: still.prepMs }),
      ...(still.encodeMs === undefined ? {} : { encodeMs: still.encodeMs }),
      ...(still.quality === undefined ? {} : { quality: still.quality }),
    };
  };
};

/** Resolves with `fallback` when `work` has not finished in `ms`. */
export const withTimeout = <T>(work: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
