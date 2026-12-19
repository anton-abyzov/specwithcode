/**
 * The viewing side of 1958 (D-19): working another Mac's own lock screen from
 * the installed app. Plain rules, no DOM: `screenViewer.logic.ts` calls them.
 *
 * - The opt-in (`lockScreen: true` on the viewport record) goes only from the
 *   installed app whose machine link was proven (announce `linked`), and only
 *   to a machine that names `lock_screen`. A browser tab never opts in, so it
 *   keeps the placard.
 * - A `lockScreen` in the machine's live state is read only after this viewer
 *   opted in; any other is read as the placard, so nothing is drawn.
 * - At the lock screen keys pass; clicks only while the frames show it (a blind
 *   click can hit Switch User or Restart). Type text and Actions are off.
 *   While paused or unlocking, only releases go through.
 * - Unlock (`SCREEN_SHARE_RECORD.unlock`) goes at most once per
 *   `SCREEN_SHARE_UNLOCK_EVERY_MS`, only while controlling. Its bytes never pass
 *   through here: the session holds them and zeroes them once sealed.
 */
import {
  SCREEN_SHARE_FEATURES,
  SCREEN_SHARE_UNLOCK_EVERY_MS,
  type ScreenShareInputEvent,
  type ScreenShareSessionState,
} from "@specweave-studio/contracts";

import type { ScreenViewerModel } from "./screenViewer.logic";

/** What the machine says about its lock screen. Any state it adds later reads as `locked`. */
export type ScreenViewerLockState = "locked" | "unlocking" | "still_locked" | "paused";

export interface ScreenViewerLockScreen {
  readonly state: ScreenViewerLockState;
  /** The frames show the lock screen; without it none is drawn and clicks stay here. */
  readonly picture: boolean;
  /** With `paused`: until when, epoch milliseconds on the machine's clock. */
  readonly pausedUntil?: number;
}

type LiveState = Extract<ScreenShareSessionState, { readonly phase: "live" }>;

const KNOWN: ReadonlySet<string> = new Set(["locked", "unlocking", "still_locked", "paused"]);

/** Whether a viewport record sent now carries the opt-in. */
export const screenViewerLockOptIn = (
  model: ScreenViewerModel,
  features: ReadonlyArray<string>,
): boolean =>
  model.installedApp &&
  features.includes(SCREEN_SHARE_FEATURES.viewport) &&
  features.includes(SCREEN_SHARE_FEATURES.lockScreen);

/**
 * How a live state's lock screen is read: `lockScreen` when this viewer opted in and the machine
 * still names `lock_screen`; `placard` when the machine sent one anyway (this view treats it as
 * locked and draws nothing); neither while the Mac is not at its lock screen.
 */
export const screenViewerLockOf = (
  model: ScreenViewerModel,
  state: LiveState,
  features: ReadonlyArray<string>,
): { readonly lockScreen: ScreenViewerLockScreen | null; readonly placard: boolean } => {
  const sent = state.lockScreen;
  if (sent === undefined) return { lockScreen: null, placard: false };
  if (!model.lockOptIn || !screenViewerLockOptIn(model, features))
    return { lockScreen: null, placard: true };
  const known = KNOWN.has(sent.state) ? (sent.state as ScreenViewerLockState) : "locked";
  return {
    lockScreen: {
      state: known,
      picture: sent.picture === true,
      ...(known === "paused" && sent.pausedUntil !== undefined
        ? { pausedUntil: sent.pausedUntil }
        : {}),
    },
    placard: false,
  };
};

/** The re-lock signal, only for a viewer that opted in at a machine that still names `lock_screen`. */
export const screenViewerRelockOf = (
  model: ScreenViewerModel,
  state: LiveState,
  features: ReadonlyArray<string>,
): "armed" | "failed" | null =>
  model.lockOptIn && screenViewerLockOptIn(model, features) ? (state.relock ?? null) : null;

/** The lock screen this live view shows; null when it shows none. */
export const screenViewerLockScreen = (model: ScreenViewerModel): ScreenViewerLockScreen | null =>
  model.phase.kind === "live" ? model.phase.lockScreen : null;

export const screenViewerRelease = (event: ScreenShareInputEvent): boolean =>
  event.t === "key" || event.t === "button"
    ? !event.down
    : (event.t === "scroll" || event.t === "zoom") && event.phase === "end";

/** Control stays active while the panel is open, but no key can interrupt macOS authentication. */
export const screenViewerLockInputReady = (model: ScreenViewerModel): boolean => {
  const lock = screenViewerLockScreen(model);
  return (
    lock !== null &&
    model.phase.kind === "live" &&
    model.lockOptIn &&
    screenViewerLockOptIn(model, model.phase.features) &&
    model.phase.features.includes(SCREEN_SHARE_FEATURES.control) &&
    model.phase.controlBlocked === null &&
    model.control.mode === "controlling" &&
    model.control.blocked === undefined &&
    lock.state !== "unlocking" &&
    lock.state !== "paused" &&
    !model.unlockPending
  );
};

/**
 * What of an input record goes at the lock screen: null when nothing does (the Mac is typing an
 * Unlock, Unlock is paused, an Unlock awaits its answer, or the helper reads a hard lock), else
 * the events without clicks unless the frames show the lock screen. Outside it, all of them.
 */
export const screenViewerLockInput = (
  model: ScreenViewerModel,
  events: ReadonlyArray<ScreenShareInputEvent>,
): ReadonlyArray<ScreenShareInputEvent> | null => {
  const lock = screenViewerLockScreen(model);
  if (lock === null && model.control.blocked !== "locked") return events;
  if (lock === null || !screenViewerLockInputReady(model)) {
    const releases = events.filter(screenViewerRelease);
    return releases.length === 0 ? null : releases;
  }
  // The state precedes its frame. Don't permit a click in that gap.
  return lock.picture && model.hasPicture
    ? events
    : events.filter((each) => each.t !== "button" || !each.down);
};

/** Why Unlock cannot go now; null when it can. */
export type ScreenViewerUnlockBlock =
  | "not_lock_screen"
  | "not_controlling"
  | "hard_lock"
  | "busy"
  | "paused"
  | "too_soon";

export const screenViewerUnlockBlock = (
  model: ScreenViewerModel,
  now: number,
): ScreenViewerUnlockBlock | null => {
  const { phase } = model;
  if (
    phase.kind !== "live" ||
    phase.lockScreen === null ||
    !model.lockOptIn ||
    !screenViewerLockOptIn(model, phase.features)
  )
    return "not_lock_screen";
  if (model.control.mode !== "controlling") return "not_controlling";
  if (
    model.control.blocked !== undefined ||
    phase.controlBlocked !== null ||
    !phase.features.includes(SCREEN_SHARE_FEATURES.control)
  )
    return "hard_lock";
  if (phase.lockScreen.state === "paused") return "paused";
  if (phase.lockScreen.state === "unlocking" || model.unlockPending) return "busy";
  if (model.unlockSentAt !== undefined && now - model.unlockSentAt < SCREEN_SHARE_UNLOCK_EVERY_MS)
    return "too_soon";
  return null;
};

/** Whether an Unlock may go now. */
export const screenViewerCanUnlock = (model: ScreenViewerModel, now: number): boolean =>
  screenViewerUnlockBlock(model, now) === null;

/** Whether End offers "End and leave unlocked": this session unlocked the Mac and ending it re-locks. */
export const screenViewerOffersLeaveUnlocked = (model: ScreenViewerModel): boolean =>
  model.phase.kind === "live" &&
  model.phase.relock === "armed" &&
  model.lockOptIn &&
  screenViewerLockOptIn(model, model.phase.features);

/** "12 min", "under a minute": how long a pause still runs, on the machine's clock as `endsAt` is. */
const minutesLeft = (until: number, now: number): string => {
  const minutes = Math.ceil(Math.max(0, until - now) / 60_000);
  return minutes <= 1 ? (until - now < 60_000 ? "under a minute" : "1 min") : `${minutes} min`;
};

/** The lock panel's words. `{machine}` stands for the machine's name, `{time}` for how long a pause runs. */
export interface ScreenViewerLockWords {
  readonly title: string;
  readonly status: string;
  readonly time?: string;
}

export const screenViewerLockWords = (
  model: ScreenViewerModel,
  now: number,
): ScreenViewerLockWords | null => {
  const lock = screenViewerLockScreen(model);
  if (lock === null) return null;
  const title = "{machine} is locked";
  switch (screenViewerUnlockBlock(model, now)) {
    case "not_controlling":
      return model.control.mode === "viewing"
        ? { title, status: "Request control to unlock it from here." }
        : { title, status: "Waiting for control of {machine}…" };
    case "hard_lock":
      return {
        title,
        status: "Remote unlock is unavailable on this screen. Unlock {machine} there.",
      };
    case "paused":
      return lock.pausedUntil === undefined
        ? { title, status: "Unlock paused after 3 failed attempts." }
        : {
            title,
            status: "Unlock paused for {time} after 3 failed attempts.",
            time: minutesLeft(lock.pausedUntil, now),
          };
    case "busy":
      return { title, status: "Unlocking {machine}…" };
    case "too_soon":
      return lock.state === "still_locked"
        ? { title, status: "{machine} is still locked. Try again in a few seconds." }
        : { title, status: "Wait a few seconds before the next try." };
    default:
      return lock.state === "still_locked"
        ? { title, status: "{machine} is still locked. Check the password and try again." }
        : { title, status: "Enter the login password for {machine}." };
  }
};

/**
 * Under the placard: where unlocking from here is turned on, when the machine could take it but
 * not from this device yet (`lock_screen_available`). A browser tab is told it needs the app.
 */
export const screenViewerLockHint = (model: ScreenViewerModel): string | null => {
  const { phase } = model;
  if (
    phase.kind !== "live" ||
    !phase.locked ||
    !phase.features.includes(SCREEN_SHARE_FEATURES.lockScreenAvailable)
  )
    return null;
  return model.installedApp
    ? "Turn on Can unlock at {machine} in Settings > Machines > Screen sharing."
    : "Use the Persi desktop app with a verified machine link to unlock {machine}.";
};

/** After a re-lock that did not take: the Mac may still be unlocked. */
export const screenViewerRelockWords = (model: ScreenViewerModel): string | null =>
  model.phase.kind === "live" && model.phase.relock === "failed"
    ? "{machine} did not lock again. Lock it at the machine."
    : null;
