/**
 * What a screen sharing session on this machine is given (`ScreenShareSessions`): looks at the
 * screen, the prompt and banner, the clock, and control. Types only; the rules are in
 * `screenShareSession.logic.ts`, which exports these too.
 */
import type {
  SCREEN_CAPTURE_LOCK,
  ScreenShareActionResult,
  ScreenShareApp,
  ScreenShareControlBlock,
  ScreenShareControlList,
  ScreenShareDisplay,
  ScreenShareEndReason,
  ScreenShareInputSource,
  ScreenShareTypingBlock,
  ScreenShareViewerMachine,
} from "@specweave-studio/contracts";

import type {
  DisplayBounds,
  ScreenControlExit,
  ScreenControlGate,
  ScreenControlStart,
} from "./screenControl.logic.ts";
import type { Viewport } from "./screenSharePicture.logic.ts";
import type { ScreenShareStore } from "./ScreenShareStore.ts";

/** One look at a display. */
export type ScreenShareGrab =
  | {
      readonly kind: "frame";
      readonly jpeg: Uint8Array;
      readonly width: number;
      readonly height: number;
      readonly pointer?: { readonly x: number; readonly y: number };
      /** Equal for two pictures that are the same. */
      readonly digest: string;
      /** 1519: how long the look and the encode took, and the quality it was encoded at. */
      readonly grabMs?: number;
      readonly prepMs?: number;
      readonly encodeMs?: number;
      readonly quality?: number;
    }
  /** 1519: the picture is the one sent last (`previousDigest`); it was not encoded. */
  | { readonly kind: "same" }
  /**
   * 1958: a picture of this session's own lock screen, taken only with `lockScreenView`. Sent as
   * an ordinary frame; the viewer reads it as the lock screen, not as the Mac being unlocked.
   */
  | {
      readonly kind: typeof SCREEN_CAPTURE_LOCK.frame;
      readonly jpeg: Uint8Array;
      readonly width: number;
      readonly height: number;
      readonly pointer?: { readonly x: number; readonly y: number };
      readonly digest: string;
      readonly grabMs?: number;
      readonly prepMs?: number;
      readonly encodeMs?: number;
      readonly quality?: number;
    }
  /** 1958: the lock screen looks as it did in the lock frame sent last; nothing to send. */
  | { readonly kind: typeof SCREEN_CAPTURE_LOCK.same }
  /**
   * The machine is locked, or it cannot be told that it is not.
   * `picture: false` (1958, `lockScreenView` only): a lock-screen look found no picture fit to
   * send (black, failed, or the last unlocked picture again).
   */
  | { readonly kind: "locked"; readonly picture?: false }
  /** No picture this time: the capture failed or the display is asleep. */
  | { readonly kind: "none" };

/** What one look asks of the capture (1519). */
export interface ScreenShareLook {
  /** The viewer's window and choice; null until it said them (slice 1's picture). */
  readonly viewport: Viewport | null;
  /** The digest of the picture sent last: a look that finds it again returns `same`. */
  readonly previousDigest: string | null;
  /**
   * 1958: the viewer opted in, lock mode is on and the helper's last reading is this session's own
   * lock screen: a locked Mac is looked at (`lock_frame`) instead of skipped. Never for a hard lock.
   */
  readonly lockScreenView?: true;
}

export interface ScreenSharePromptView {
  readonly sid: string;
  readonly label: string;
  /** What the device calls itself now, when that is not the approved name. */
  readonly claimedLabel?: string;
  readonly shortId: string;
  /** The owner's machine the device is linked to, as this machine's records name it. */
  readonly machine?: ScreenShareViewerMachine;
  /** `ask`: Deny, Allow once, Always allow. `code`: allowed; the code is being typed on the device. */
  readonly stage: "ask" | "code";
  /** 1519: the device asks to control the screen, not to view it. */
  readonly kind?: "control";
  /** First use only: the six digits to type on the device. */
  readonly code?: string;
  readonly expiresAt: number;
}

export interface ScreenShareBannerView {
  readonly claimedLabel?: string;
  readonly label: string;
  readonly shortId: string;
  readonly machine?: ScreenShareViewerMachine;
  readonly startedAt: number;
  /** 1519: the device controls the screen. */
  readonly controlling?: boolean;
  readonly unlocked?: boolean;
}

export interface ScreenShareSessionDeps {
  readonly store: ScreenShareStore;
  /** This build can share this system's screen at all. */
  readonly platformSupported: boolean;
  /** The Screen Recording grant, asked each time. */
  readonly screenRecording: () => boolean;
  readonly now: () => number;
  /** Runs `run` once after `ms`; the result cancels it. */
  readonly after: (ms: number, run: () => void) => () => void;
  /** A handshake message or sealed record for the viewer of `sid`. */
  readonly send: (sid: string, payload: Uint8Array) => void;
  /** Tells the server the session is over, with the reason the viewer reads. */
  readonly close: (sid: string, reason: ScreenShareEndReason) => void;
  /** The system's own check that a person is here: Touch ID or the account password. */
  readonly authenticate: (reason: string) => Promise<boolean>;
  readonly prompt: {
    readonly show: (view: ScreenSharePromptView) => void;
    readonly hide: () => void;
  };
  readonly banner: {
    /**
     * False when the banner could not be put on screen. A banner already up stays until this one
     * is ready, so a change of wording never leaves the screen without one.
     */
    readonly show: (view: ScreenShareBannerView) => boolean;
    readonly hide: () => void;
    /**
     * 1519 security review: a banner is up whose own page said it is drawn and its Stop works.
     * A window that is merely visible does not count. Capture and control pause while false.
     */
    readonly ready: () => boolean;
    /** Resolves true once the banner last shown is ready, false when it never will be (bounded). */
    readonly whenReady: () => Promise<boolean>;
  };
  readonly capture: {
    readonly lockState?: () => "locked" | "unlocked" | "unknown";
    readonly generation?: () => number;
    readonly displays: () => ReadonlyArray<ScreenShareDisplay>;
    readonly grab: (displayId: string, look?: ScreenShareLook) => Promise<ScreenShareGrab>;
    /** Keeps the display from sleeping while true. */
    readonly keepAwake: (on: boolean) => void;
  };
  /** Something a window or the server shows has changed. */
  readonly changed: () => void;
  /** 1519: control of this screen. Absent where it cannot be controlled. */
  readonly control?: ScreenShareControlDeps;
}

export interface ScreenShareControlDeps {
  /**
   * What stops control now, or null when it can work: the helper is here and
   * the app has Accessibility. Cheap: it is asked every few seconds while a
   * view is live.
   */
  readonly status: () => Promise<ScreenShareControlBlock | null>;
  /** What this Mac's macOS calls the list that gives the app control; told to the viewer. */
  readonly list?: ScreenShareControlList;
  /** Starts the helper for one control session. */
  readonly start: (events: {
    readonly onBlocked: (blocked: ScreenShareTypingBlock | null) => void;
    /**
     * 1958: the helper's raw gate reading. `lock_screen` (this session's own lock screen) reaches
     * `onBlocked` as `locked`; only this callback tells the two apart.
     */
    readonly onGate?: (raw: ScreenControlGate) => void;
    /** The helper went away on its own; `exitedArmed` (1958) says it would have re-locked on exit. */
    readonly onExit: (info?: ScreenControlExit) => void;
    readonly onApps?: (apps: ReadonlyArray<ScreenShareApp>) => void;
    readonly onActionDone?: (result: ScreenShareActionResult) => void;
    readonly onInputSource?: (source: ScreenShareInputSource) => void;
    readonly onInputDone?: (id: number, ok: boolean, posted?: number) => void;
  }) => Promise<ScreenControlStart>;
  /** A display's place in global points, or null when it is gone. */
  readonly bounds: (displayId: string) => DisplayBounds | null;
  /** Lets go of keys and buttons a helper that went away still held. */
  readonly releaseOrphaned: (held: {
    readonly keys: ReadonlyArray<string>;
    readonly buttons: ReadonlyArray<string>;
  }) => Promise<unknown>;
  /** Computer use on this machine holds off while true. */
  readonly controlled: (on: boolean) => void;
  /**
   * True only after this helper executable has reported gate 3 or newer.
   */
  readonly lockScreen?: boolean;
  /**
   * 1958: locks this Mac with a fresh helper, after the one that unlocked it went away; resolves
   * whether the Mac then reads locked, or null when that could not be read.
   */
  readonly relockOrphaned: () => Promise<boolean | null>;
}
