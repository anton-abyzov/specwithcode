/**
 * The rules of viewing another machine's screen, on the viewing device (1490).
 * No socket, no canvas and no clock in here: `reduceScreenViewer` takes what
 * happened and answers with the next state and what to do about it, so every
 * rule runs in a plain test.
 *
 * - Nothing is drawn before the machine said `live`, and `live` is believed
 *   only from a machine this device can tell from a stand-in: its key matched
 *   the one saved here, or a person typed the code from its screen and it
 *   matched this device's own.
 * - A typed code is compared here first. One that does not match is never sent.
 * - The machine's key is saved only after that match and once the machine went
 *   live. A wrong code or an ended session saves nothing.
 * - One frame at a time: it is drawn, then confirmed. Nothing is queued.
 * - From the machine only two kinds of record are read. Anything else ends it.
 * - A record slice 1 did not have (1519) goes only to a machine whose sealed
 *   `live` state named it in its features: a slice-1 machine ends the session
 *   on a record it does not know.
 * - Control (1519) is asked for only from a live view of a machine that named
 *   `control`, and input goes only while the machine says it is controlling,
 *   and only for the display shown. The machine's control record is read only
 *   after this device asked.
 */
import {
  SCREEN_SHARE_CLOSE_ENDED,
  SCREEN_SHARE_CLOSE_REFUSED,
  SCREEN_SHARE_CODE_TRIES,
  SCREEN_SHARE_FEATURES,
  SCREEN_SHARE_NO_PICTURE_MS,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_UNLOCK_EVERY_MS,
  SCREEN_SHARE_WINDOW_ACTION_NAMES,
  ScreenShareActionResult,
  ScreenShareApps,
  ScreenShareControlState,
  ScreenShareEndReason,
  type ScreenShareAction,
  type ScreenShareApp,
  ScreenShareSessionState,
  ScreenShareTyped,
  type ScreenShareTyping,
  decodeScreenShareFrame,
  type ScreenShareControlReason,
  type ScreenShareDisplay,
  type ScreenShareInputEvent,
  type ScreenShareInputSource,
  type ScreenShareTimes,
  type ScreenShareTypingBlock,
  type ScreenShareFrameHeader,
  type ScreenSharePicture,
  screenShareControlListName,
} from "@specweave-studio/contracts";
import { screenShareCodeMatches } from "@specweave-studio/shared/screenShareChannel";
import * as Schema from "effect/Schema";
import {
  screenViewerCanUnlock,
  screenViewerLockInput,
  screenViewerLockOf,
  screenViewerLockOptIn,
  screenViewerOffersLeaveUnlocked,
  screenViewerRelockOf,
  type ScreenViewerLockScreen,
} from "./screenViewerLock.logic";

/** How often the last "frame received" is repeated while nothing new arrives. */
export const SCREEN_VIEWER_HEARTBEAT_MS = 20_000;

/**
 * The most bytes of records from the machine that wait here to be read. A machine paces its
 * pictures (one waits for the last to be confirmed), so only a machine that ignores that, or a
 * view that froze for long, gets near it; past it the view ends rather than drop a record.
 */
export const SCREEN_VIEWER_INBOUND_MAX_BYTES = 64 * 1024 * 1024;
/** The server's close for a sign-in that ended. */
export const SCREEN_VIEWER_CLOSE_SIGNED_OUT = 4401;

/** Why a view is over, when the machine did not say so in its own words. */
export type ScreenViewerEnd =
  | { readonly kind: "reason"; readonly reason: ScreenShareEndReason }
  /** The machine answered with another key than the one saved on this device. */
  | { readonly kind: "machine_key_changed" }
  /** The server named a different machine than the one whose card was pressed. */
  | { readonly kind: "wrong_machine" }
  /** The secure session could not be set up, or the other end broke its rules. */
  | { readonly kind: "handshake" }
  /** The codes typed here did not match this device's own, three times. */
  | { readonly kind: "code_mismatch" }
  | { readonly kind: "signed_out" }
  /** The socket never opened: this device is not let in, or the machine is unreachable. */
  | { readonly kind: "not_let_in" }
  | { readonly kind: "connection_lost" }
  /** This device holds no approved device key. */
  | { readonly kind: "no_device_key" }
  | { readonly kind: "ended_here" };

export type ScreenViewerPhase =
  | { readonly kind: "connecting" }
  | { readonly kind: "waiting_for_approval" }
  | {
      readonly kind: "needs_code";
      /** Tries the machine still allows. */
      readonly triesLeft: number;
      /** Tries left on this device before it gives up. */
      readonly triesHere: number;
      /** The last code typed here did not match. */
      readonly wrong: boolean;
      /** The right code was typed and sent; the machine has not answered yet. */
      readonly sent: boolean;
    }
  | {
      readonly kind: "live";
      readonly displays: ReadonlyArray<ScreenShareDisplay>;
      readonly displayId: string;
      /** Epoch milliseconds at which the machine ends the session. */
      readonly endsAt: number;
      /** A plain placard on a hard lock or an older pairing. */
      readonly locked: boolean;
      readonly lockScreen: ScreenViewerLockScreen | null;
      readonly relock: "armed" | "failed" | null;
      /** Live for a while with nothing to show: the display may be asleep. */
      readonly noPicture: boolean;
      /** What the machine said it supports beyond slice 1; empty for a slice-1 machine. */
      readonly features: ReadonlyArray<string>;
      /** `control_status`: why the machine cannot be controlled now; null when it can or has not said. */
      readonly controlBlocked: string | null;
      /** `control_status`: what the machine's macOS calls the list that gives the app control; null when it has not said. */
      readonly controlList: string | null;
    }
  | { readonly kind: "ended"; readonly end: ScreenViewerEnd };

export interface ScreenViewerModel {
  readonly phase: ScreenViewerPhase;
  /** Only a successful machine announcement in this view establishes the link. */
  readonly installedApp: boolean;
  readonly lockOptIn: boolean;
  readonly unlockSentAt?: number;
  readonly unlockPending: boolean;
  /** This device's own first-use code, from the handshake. Never shown. */
  readonly code: string | null;
  /** The key the machine signed this session with. */
  readonly machineKey: string | null;
  /** A key for this machine was saved here before, and the machine's matched it. */
  readonly pinned: boolean;
  /** A person typed the code from the machine's screen here and it matched. */
  readonly codeMatched: boolean;
  /** The key was handed over to be saved. */
  readonly pinSaved: boolean;
  readonly lastSeq: number;
  /** A frame of the display now chosen is on screen. */
  readonly hasPicture: boolean;
  /** Since when there has been nothing to show while live. */
  readonly waitingSince: number;
  /** When this device last said anything about frames. */
  readonly lastSaidAt: number;
  /** The picture area and choice here (1519), sent once the machine supports it. */
  readonly viewport: ScreenViewerViewport | null;
  /** The viewport last sent, as `viewportKey` writes it. */
  readonly viewportSent: string | null;
  /** 1519: whether this device views or controls the machine. */
  readonly control: ScreenViewerControl;
  /**
   * 1519 `actions`: while controlling a machine that reads actions, its open apps (icons by
   * app, kept as they come once each) and how the last action went. Absent otherwise.
   */
  readonly actions?: ScreenViewerActions;
  /** 1519 `text`: a "Type text…" record went, so the machine's answers are read. */
  readonly typingSent?: true;
}

export interface ScreenViewerActions {
  readonly apps: ReadonlyArray<Omit<ScreenShareApp, "icon">>;
  /** Only for apps in `apps`, and only icons that are small PNGs. */
  readonly icons: Readonly<Record<string, string>>;
  readonly last?: ScreenShareActionResult;
  /** The open apps were asked for and the machine has not refused. */
  readonly asked: boolean;
  /**
   * The open apps were refused this many times in a row with no list since (an ask that waited
   * too long in the helper, or a lock as control began).
   */
  readonly refusals?: number;
  /** When a refused ask is tried again by the ticks, while this view can act. */
  readonly retryAt?: number;
}

/**
 * A refused open-apps ask is tried again after this long, then twice as long, up to
 * `SCREEN_VIEWER_APPS_RETRIES` times (#1099 round 6): an ask that expired in the helper's queue
 * does not leave the Apps strip empty. A state or control record still asks again past that.
 */
export const SCREEN_VIEWER_APPS_RETRY_MS = 2_000;
export const SCREEN_VIEWER_APPS_RETRIES = 3;

/** The largest app icon kept, in pixels a side (the machine sends 32). */
export const SCREEN_VIEWER_ICON_MAX_PX = 64;

/** Whether base64 is a PNG no larger than the icon limit, read from its header before any decode. */
export const isSmallPng = (base64: string): boolean => {
  try {
    const head = atob(base64.slice(0, 32));
    const bytes = Array.from(head, (char) => char.charCodeAt(0));
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 24 || png.some((value, index) => bytes[index] !== value)) return false;
    const word = (at: number) =>
      ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
    const width = word(16);
    const height = word(20);
    return (
      width > 0 &&
      height > 0 &&
      width <= SCREEN_VIEWER_ICON_MAX_PX &&
      height <= SCREEN_VIEWER_ICON_MAX_PX
    );
  } catch {
    return false;
  }
};

export interface ScreenViewerControl {
  /** `requesting`: asked, no answer yet; `asking`: a person at the machine is being asked. */
  readonly mode: "viewing" | "requesting" | "asking" | "controlling";
  /** This device asked at least once, so it reads the machine's control records. */
  readonly requested: boolean;
  /**
   * While controlling: why the machine is not taking input now. Under D-17 that is its lock (keys
   * and clicks both stop); the other reasons come only from a machine on an older Persi.
   */
  readonly blocked?: ScreenShareTypingBlock;
  /** With `secure_input`: the app on the machine that turned it on, when it was named. */
  readonly holder?: string;
  /** 1519 `text`: the input source the machine types with, once it said. */
  readonly inputSource?: ScreenShareInputSource;
  /** 1519 `text`: the helper running there posts text (its controlling state said `text`). */
  readonly text?: true;
  /** Back to viewing: why. */
  readonly reason?: ScreenShareControlReason;
}

export interface ScreenViewerViewport {
  /** Device pixels: the picture area's size times the pixel ratio. */
  readonly width: number;
  readonly height: number;
  readonly picture: ScreenSharePicture;
}

const viewportKey = (viewport: ScreenViewerViewport) =>
  `${viewport.width}x${viewport.height}:${viewport.picture}`;

export type ScreenViewerEvent =
  /** The machine's challenge checked out and the proof was sent. */
  | {
      readonly t: "handshake";
      readonly code: string;
      readonly machineKey: string;
      readonly pinned: boolean;
    }
  | { readonly t: "handshake_failed"; readonly failure: string }
  | { readonly t: "no_device_key" }
  /**
   * A sealed record from the machine, opened. `stale`: a frame with a newer frame already opened
   * behind it (the viewer fell behind); it is checked and confirmed like any other, not drawn.
   */
  | {
      readonly t: "record";
      readonly type: number;
      readonly data: Uint8Array;
      readonly now: number;
      readonly stale?: true;
    }
  | { readonly t: "typed_code"; readonly text: string }
  | { readonly t: "choose_display"; readonly displayId: string }
  /** The picture area changed size, or the picture choice changed. */
  | { readonly t: "viewport"; readonly viewport: ScreenViewerViewport }
  /** 1519: ask the machine for control, go back to viewing, or input while controlling. */
  | { readonly t: "request_control" }
  | { readonly t: "stop_control" }
  | {
      readonly t: "input";
      readonly displayId: string;
      readonly events: ReadonlyArray<ScreenShareInputEvent>;
      /** 1519: the record's number in this view, for timing input to picture. */
      readonly n?: number;
      /** 1519 `text`: a "Type text…" record: its run and place, answered by the machine. */
      readonly typing?: ScreenShareTyping;
    }
  /** 1519 `actions`: a named action for the machine (Dock, Spotlight, an app to bring forward). */
  | { readonly t: "action"; readonly action: ScreenShareAction }
  /** No field contents enter the reducer or the model. */
  | { readonly t: "submit_unlock"; readonly now: number }
  | { readonly t: "send_failed" }
  | { readonly t: "end_here"; readonly leaveUnlocked?: true }
  | {
      readonly t: "closed";
      readonly code: number;
      readonly reason: string;
      readonly opened: boolean;
    }
  | { readonly t: "tick"; readonly now: number };

export type ScreenViewerEffect =
  | { readonly t: "send_unlock" }
  /** A sealed record for the machine. */
  | { readonly t: "send"; readonly type: number; readonly body: Record<string, unknown> }
  | {
      readonly t: "draw";
      readonly header: ScreenShareFrameHeader;
      readonly jpeg: Uint8Array;
    }
  | { readonly t: "save_machine_key"; readonly machineKey: string }
  | { readonly t: "clear_picture" }
  | { readonly t: "close" }
  /** 1519 `text`: the machine said how a "Type text…" record went. */
  | { readonly t: "typed"; readonly typed: ScreenShareTyped };

export interface ScreenViewerStep {
  readonly model: ScreenViewerModel;
  readonly effects: ReadonlyArray<ScreenViewerEffect>;
}

export const initialScreenViewer = (now: number, installedApp = false): ScreenViewerModel => ({
  phase: { kind: "connecting" },
  installedApp,
  lockOptIn: false,
  unlockPending: false,
  code: null,
  machineKey: null,
  pinned: false,
  codeMatched: false,
  pinSaved: false,
  lastSeq: 0,
  hasPicture: false,
  waitingSince: now,
  lastSaidAt: now,
  viewport: null,
  viewportSent: null,
  control: { mode: "viewing", requested: false },
});

/** Whether a live view of this machine may ask for control now. */
export const screenViewerCanRequestControl = (model: ScreenViewerModel): boolean =>
  model.phase.kind === "live" &&
  !model.phase.locked &&
  model.phase.features.includes(SCREEN_SHARE_FEATURES.control) &&
  model.phase.controlBlocked === null &&
  model.control.mode === "viewing";

/**
 * Whether to show Request control at all: on a machine that offers control,
 * and on one that says why it cannot (`control_status`), where it shows
 * disabled with the reason. A machine that says neither shows no button.
 */
export const screenViewerShowsControl = (model: ScreenViewerModel): boolean =>
  model.phase.kind === "live" &&
  (model.phase.features.includes(SCREEN_SHARE_FEATURES.control) ||
    model.phase.features.includes(SCREEN_SHARE_FEATURES.controlStatus));

/**
 * The list on the machine that gives the app control, by the name its macOS
 * shows: "{permission}" in the words below.
 */
export const screenViewerControlListName = (model: ScreenViewerModel): string =>
  screenShareControlListName(model.phase.kind === "live" ? model.phase.controlList : null);

/** Why Request control is off, to show under it; null when nothing blocks it. */
export const screenViewerControlBlockWords = (model: ScreenViewerModel): string | null => {
  if (model.phase.kind !== "live" || model.phase.locked || model.control.mode !== "viewing")
    return null;
  switch (model.phase.controlBlocked) {
    case null:
      return null;
    case "accessibility":
      return "On {machine}: turn on Persi in System Settings > Privacy & Security > {permission}. If it already reads as on, turn it off and on again. If control is still refused, macOS is keeping that switch for an older copy: select Persi there, remove it with the minus button, then add it again with the plus button. Request control comes on by itself once it is allowed.";
    case "helper_missing":
      return "On {machine}: update Persi. This version cannot be controlled from another device.";
    default:
      return "{machine} cannot be controlled right now.";
  }
};

/** The opt-in travels on the viewport, even when only the offered features changed. */
const withViewport = (
  model: ScreenViewerModel,
  features: ReadonlyArray<string>,
  repeat = false,
): ScreenViewerStep => {
  const view = model.viewport;
  if (view === null || !features.includes(SCREEN_SHARE_FEATURES.viewport))
    return stay({ ...model, lockOptIn: false, viewportSent: null });
  const lockOptIn = screenViewerLockOptIn(model, features);
  const key = viewportKey(view);
  if (!repeat && model.viewportSent === key && lockOptIn === model.lockOptIn) return stay(model);
  return {
    model: { ...model, lockOptIn, viewportSent: key },
    effects: [
      {
        t: "send",
        type: SCREEN_SHARE_RECORD.viewport,
        body: { ...view, ...(lockOptIn && { lockScreen: true }) },
      },
    ],
  };
};

const decoder = new TextDecoder("utf-8", { fatal: true });
const decodeState = Schema.decodeUnknownSync(ScreenShareSessionState);
const decodeControl = Schema.decodeUnknownSync(ScreenShareControlState);
const decodeApps = Schema.decodeUnknownSync(ScreenShareApps);
const decodeActionResult = Schema.decodeUnknownSync(ScreenShareActionResult);
const decodeTyped = Schema.decodeUnknownSync(ScreenShareTyped);

/**
 * 1519 `text`: whether text can go now: live, not locked, controlling, and the helper running on
 * the machine posts text. A machine whose helper predates `text` gets keys only.
 */
export const screenViewerTextReady = (model: ScreenViewerModel): boolean =>
  model.phase.kind === "live" &&
  !model.phase.locked &&
  model.phase.lockScreen === null &&
  model.phase.features.includes(SCREEN_SHARE_FEATURES.text) &&
  model.control.mode === "controlling" &&
  model.control.text === true;

/** Whether this view may send named actions now: live, not locked, controlling, and the machine reads them. */
export const screenViewerCanAct = (model: ScreenViewerModel): boolean =>
  model.phase.kind === "live" &&
  !model.phase.locked &&
  model.phase.lockScreen === null &&
  model.control.mode === "controlling" &&
  model.phase.features.includes(SCREEN_SHARE_FEATURES.actions);

/**
 * 1975: whether this view may send this action now. A window action goes only to a machine that
 * names `window_keys`: an older one drops it without a reply, so nothing would be seen to happen.
 */
export const screenViewerCanSendAction = (model: ScreenViewerModel, name: string): boolean =>
  screenViewerCanAct(model) &&
  model.phase.kind === "live" &&
  (!SCREEN_SHARE_WINDOW_ACTION_NAMES.includes(name) ||
    model.phase.features.includes(SCREEN_SHARE_FEATURES.windowKeys));

const actionSend = (action: ScreenShareAction): ScreenViewerEffect => ({
  t: "send",
  type: SCREEN_SHARE_RECORD.action,
  body: action,
});

/**
 * Asks for the open apps once this view can act and has not asked yet (or was refused): when
 * control begins, and again when the machine is unlocked after a lock refused the first ask.
 */
/** The model without its Actions bar and app list: control ended here. */
const withoutActions = (model: ScreenViewerModel): ScreenViewerModel => {
  const { actions: _gone, ...rest } = model;
  return rest;
};

/** The lock picture requires live control. A late frame cannot restore it. */
const hideLockPicture = (model: ScreenViewerModel): ScreenViewerStep =>
  model.phase.kind === "live" && model.phase.lockScreen !== null && model.hasPicture
    ? { model: { ...model, hasPicture: false }, effects: [{ t: "clear_picture" }] }
    : stay(model);

// An exit cancels local progress. Keep the last send time for the retry delay and
// honor any "unlocking" state the machine still reports when control resumes.
const leaveControl = (model: ScreenViewerModel): ScreenViewerStep =>
  hideLockPicture(withoutActions({ ...model, unlockPending: false }));

/** Whether the open apps can be asked for: this view can act and the helper reads unlocked too. */
const canAskApps = (model: ScreenViewerModel): boolean =>
  screenViewerCanAct(model) &&
  !(model.control.mode === "controlling" && model.control.blocked === "locked");

const askApps = (model: ScreenViewerModel): ScreenViewerStep =>
  canAskApps(model) && model.actions?.asked !== true
    ? {
        model: { ...model, actions: { apps: [], icons: {}, ...model.actions, asked: true } },
        effects: [actionSend({ name: "apps" })],
      }
    : stay(model);
const isEndReason = Schema.is(ScreenShareEndReason);

const stay = (model: ScreenViewerModel): ScreenViewerStep => ({ model, effects: [] });

const ended = (
  model: ScreenViewerModel,
  end: ScreenViewerEnd,
  effects: ReadonlyArray<ScreenViewerEffect> = [{ t: "close" }],
): ScreenViewerStep => ({
  model: { ...model, phase: { kind: "ended", end }, hasPicture: false },
  effects: [{ t: "clear_picture" }, ...effects],
});

const frameSeen = (seq: number): ScreenViewerEffect => ({
  t: "send",
  type: SCREEN_SHARE_RECORD.frameReceived,
  body: { seq },
});

function onState(
  model: ScreenViewerModel,
  state: ScreenShareSessionState,
  now: number,
): ScreenViewerStep {
  const { phase } = model;
  switch (state.phase) {
    case "ended":
      return ended(model, { kind: "reason", reason: state.reason });
    case "waiting_for_approval":
      return phase.kind === "connecting"
        ? stay({ ...model, phase: { kind: "waiting_for_approval" } })
        : ended(model, { kind: "handshake" });
    case "needs_code": {
      // The machine decides what a first time is, saved key here or not.
      if (phase.kind !== "connecting" && phase.kind !== "waiting_for_approval") {
        // Asked again after the right code went out: the two ends disagree about the
        // code, which they cannot unless something sits between them.
        if (phase.kind === "needs_code" && !phase.sent)
          return stay({ ...model, phase: { ...phase, triesLeft: state.triesLeft } });
        return ended(model, { kind: "handshake" });
      }
      return stay({
        ...model,
        phase: {
          kind: "needs_code",
          triesLeft: state.triesLeft,
          triesHere: SCREEN_SHARE_CODE_TRIES,
          wrong: false,
          sent: false,
        },
      });
    }
    case "locked": {
      if (phase.kind !== "live") return ended(model, { kind: "handshake" });
      // A view can start on the placard before the first viewport is processed.
      // Re-send once per transition, never in response to repeated placards.
      const next = withViewport(
        {
          ...model,
          hasPicture: false,
          unlockPending: false,
          phase: { ...phase, locked: true, lockScreen: null, relock: null, noPicture: false },
        },
        phase.features,
        !phase.locked && model.lockOptIn,
      );
      return { model: next.model, effects: [{ t: "clear_picture" }, ...next.effects] };
    }
    case "live": {
      // Believed only from a machine this device can tell from a stand-in.
      if (!model.pinned && !model.codeMatched) return ended(model, { kind: "handshake" });
      if (phase.kind === "needs_code" && !phase.sent) return ended(model, { kind: "handshake" });
      if (
        state.displays.length === 0 ||
        !state.displays.some((display) => display.id === state.displayId)
      )
        return ended(model, { kind: "handshake" });
      const features = state.features ?? [];
      // Only an earlier opt-in counts. A feature first seen in this record
      // does not authorize displaying lock-screen frames yet.
      const { lockScreen, placard } = screenViewerLockOf(model, state, features);
      const controlBlocked = features.includes(SCREEN_SHARE_FEATURES.controlStatus)
        ? (state.controlBlocked ?? null)
        : null;
      const sameDisplay =
        phase.kind === "live" &&
        phase.displayId === state.displayId &&
        !phase.locked &&
        !placard &&
        phase.lockScreen?.picture === lockScreen?.picture &&
        (!lockScreen?.picture ||
          (controlBlocked === null && features.includes(SCREEN_SHARE_FEATURES.control)));
      const save =
        model.codeMatched && !model.pinned && !model.pinSaved && model.machineKey !== null;
      const viewport = withViewport(model, features);
      // A "turn on Accessibility" from an earlier try is old news once the machine can be controlled.
      const control =
        controlBlocked === null &&
        model.control.mode === "viewing" &&
        model.control.reason === "no_permission" &&
        features.includes(SCREEN_SHARE_FEATURES.controlStatus)
          ? { mode: model.control.mode, requested: model.control.requested }
          : model.control;
      return {
        model: {
          ...viewport.model,
          control,
          // While a retry is in flight a picture update can still describe
          // the previous rejection. Only a change of state answers the retry.
          unlockPending:
            model.unlockPending &&
            (lockScreen?.state === "locked" ||
              (lockScreen?.state === "still_locked" &&
                phase.kind === "live" &&
                phase.lockScreen?.state === "still_locked")),
          pinSaved: model.pinSaved || save,
          hasPicture: sameDisplay && model.hasPicture,
          waitingSince: sameDisplay ? model.waitingSince : now,
          lastSaidAt: phase.kind === "live" ? model.lastSaidAt : now,
          phase: {
            kind: "live",
            displays: state.displays,
            displayId: state.displayId,
            endsAt: state.endsAt,
            locked: placard,
            lockScreen,
            relock: screenViewerRelockOf(model, state, features),
            noPicture: sameDisplay && phase.noPicture,
            features,
            controlBlocked,
            controlList:
              features.includes(SCREEN_SHARE_FEATURES.controlStatus) &&
              state.controlList !== undefined
                ? state.controlList
                : null,
          },
        },
        effects: [
          ...(save ? [{ t: "save_machine_key", machineKey: model.machineKey! } as const] : []),
          ...(sameDisplay ? [] : [{ t: "clear_picture" } as const]),
          ...viewport.effects,
        ],
      };
    }
  }
}

function onRecord(
  model: ScreenViewerModel,
  type: number,
  data: Uint8Array,
  now: number,
  stale = false,
): ScreenViewerStep {
  if (type === SCREEN_SHARE_RECORD.state) {
    let state: ScreenShareSessionState;
    try {
      state = decodeState(JSON.parse(decoder.decode(data)));
    } catch {
      return ended(model, { kind: "handshake" });
    }
    // Unlocked (or live again) while controlling: the open apps are asked for if not yet.
    const step = onState(model, state, now);
    const asked = step.model.phase.kind === "ended" ? stay(step.model) : askApps(step.model);
    return { model: asked.model, effects: [...step.effects, ...asked.effects] };
  }
  if (type === SCREEN_SHARE_RECORD.control) {
    // Only an answer to this device's own request; and only while the view is live.
    if (!model.control.requested || model.phase.kind !== "live")
      return ended(model, { kind: "handshake" });
    let state: ScreenShareControlState;
    try {
      state = decodeControl(JSON.parse(decoder.decode(data)));
    } catch {
      return ended(model, { kind: "handshake" });
    }
    // After Stop, or after an answer, a grant still on its way does not bring control back:
    // the view stays and tells the machine control is over.
    if (model.control.mode === "viewing" && state.mode !== "viewing")
      return state.mode === "controlling"
        ? {
            model,
            effects: [{ t: "send", type: SCREEN_SHARE_RECORD.controlEnd, body: {} }],
          }
        : stay(model);
    const control: ScreenViewerControl =
      state.mode === "asking"
        ? { mode: "asking", requested: true }
        : state.mode === "controlling"
          ? {
              mode: "controlling",
              requested: true,
              ...(state.blocked === undefined ? {} : { blocked: state.blocked }),
              ...(state.blocked === "secure_input" && state.holder !== undefined
                ? { holder: state.holder.slice(0, 80) }
                : {}),
              ...(state.inputSource === undefined ? {} : { inputSource: state.inputSource }),
              ...(state.text === true ? { text: true as const } : {}),
            }
          : {
              mode: "viewing",
              requested: true,
              ...(state.reason === undefined ? {} : { reason: state.reason }),
            };
    const next: ScreenViewerModel = { ...model, control };
    if (control.mode !== "controlling") return leaveControl(next);
    if (control.blocked === "locked") return hideLockPicture(next);
    return askApps(next);
  }
  if (type === SCREEN_SHARE_RECORD.typed) {
    // Only after this device typed text; one that crossed the end of control is dropped.
    if (model.control.requested && model.control.mode !== "controlling") return stay(model);
    if (model.typingSent !== true) return ended(model, { kind: "handshake" });
    try {
      return {
        model,
        effects: [{ t: "typed", typed: decodeTyped(JSON.parse(decoder.decode(data))) }],
      };
    } catch {
      return ended(model, { kind: "handshake" });
    }
  }
  if (type === SCREEN_SHARE_RECORD.apps || type === SCREEN_SHARE_RECORD.actionResult) {
    // Only after this device sent an action, and only while it controls. One that crossed this
    // device's Stop on the way is dropped: the app list is gone with control.
    if (model.control.requested && model.control.mode !== "controlling") return stay(model);
    const actions = model.actions;
    if (actions === undefined) return ended(model, { kind: "handshake" });
    try {
      const body: unknown = JSON.parse(decoder.decode(data));
      if (type === SCREEN_SHARE_RECORD.actionResult) {
        const last = decodeActionResult(body);
        if (last.name !== "apps" || last.ok)
          return stay({ ...model, actions: { ...actions, last } });
        // The open apps were refused (locked as control began, or the ask waited too long in the
        // helper): asked again once it can act, and by the ticks a few times with a wait.
        const refusals = (actions.refusals ?? 0) + 1;
        const { retryAt: _old, ...rest } = actions;
        return stay({
          ...model,
          actions: {
            ...rest,
            last,
            asked: false,
            refusals,
            ...(refusals <= SCREEN_VIEWER_APPS_RETRIES
              ? { retryAt: now + SCREEN_VIEWER_APPS_RETRY_MS * 2 ** (refusals - 1) }
              : {}),
          },
        });
      }
      // One row per app: a second row with the same bundle id is not shown.
      const ids = new Set<string>();
      const apps = decodeApps(body).apps.filter((app) => {
        if (ids.has(app.bundleId)) return false;
        ids.add(app.bundleId);
        return true;
      });
      // Icons only of apps open now, and only small PNGs: nothing grows with each list.
      const icons: Record<string, string> = {};
      for (const app of apps) {
        const icon = app.icon ?? actions.icons[app.bundleId];
        if (icon !== undefined && isSmallPng(icon)) icons[app.bundleId] = icon;
      }
      // A list came: the refusals in a row are over.
      const { refusals: _refusals, retryAt: _retryAt, ...rest } = actions;
      return stay({
        ...model,
        actions: { ...rest, icons, apps: apps.map(({ icon: _icon, ...app }) => app) },
      });
    } catch {
      return ended(model, { kind: "handshake" });
    }
  }
  if (type === SCREEN_SHARE_RECORD.frame) {
    const { phase } = model;
    // A plain placard still means the host must send no frame at all.
    if (phase.kind !== "live" || phase.locked) return ended(model, { kind: "handshake" });
    let frame: ReturnType<typeof decodeScreenShareFrame>;
    try {
      frame = decodeScreenShareFrame(data);
    } catch {
      return ended(model, { kind: "handshake" });
    }
    const { header, jpeg } = frame;
    if (header.seq <= model.lastSeq || header.width <= 0 || header.height <= 0)
      return ended(model, { kind: "handshake" });
    // A frame of the display just left, or one a newer frame already replaced: confirmed so the
    // machine moves on, not drawn.
    if (
      header.displayId !== phase.displayId ||
      stale ||
      (phase.lockScreen !== null &&
        (!phase.lockScreen.picture ||
          model.control.mode !== "controlling" ||
          model.control.blocked !== undefined ||
          phase.controlBlocked !== null ||
          !phase.features.includes(SCREEN_SHARE_FEATURES.control)))
    )
      return {
        model: { ...model, lastSeq: header.seq, lastSaidAt: now },
        effects: [frameSeen(header.seq)],
      };
    return {
      model: {
        ...model,
        lastSeq: header.seq,
        hasPicture: true,
        lastSaidAt: now,
        phase: { ...phase, noPicture: false },
      },
      // Drawn first, confirmed after: the machine sends the next one only then.
      effects: [{ t: "draw", header, jpeg }, frameSeen(header.seq)],
    };
  }
  return ended(model, { kind: "handshake" });
}

/** What the close of the socket says, when the machine did not get to say it sealed. */
export const screenViewerEndOfClose = (
  code: number,
  reason: string,
  opened: boolean,
): ScreenViewerEnd => {
  if (code === SCREEN_VIEWER_CLOSE_SIGNED_OUT) return { kind: "signed_out" };
  if (
    (code === SCREEN_SHARE_CLOSE_REFUSED || code === SCREEN_SHARE_CLOSE_ENDED) &&
    isEndReason(reason)
  )
    return { kind: "reason", reason };
  return opened ? { kind: "connection_lost" } : { kind: "not_let_in" };
};

export function reduceScreenViewer(
  model: ScreenViewerModel,
  event: ScreenViewerEvent,
): ScreenViewerStep {
  const { phase } = model;
  // Over is over: nothing that arrives late brings a view back or draws.
  if (phase.kind === "ended") return stay(model);
  switch (event.t) {
    case "handshake":
      return phase.kind === "connecting" && model.machineKey === null
        ? stay({
            ...model,
            code: event.code,
            machineKey: event.machineKey,
            pinned: event.pinned,
          })
        : ended(model, { kind: "handshake" });
    case "handshake_failed":
      return ended(
        model,
        event.failure === "machine_key_changed"
          ? { kind: "machine_key_changed" }
          : event.failure === "wrong_machine"
            ? { kind: "wrong_machine" }
            : { kind: "handshake" },
      );
    case "no_device_key":
      return ended(model, { kind: "no_device_key" });
    case "record":
      // Sealed records mean the handshake finished; before that there is no session to read.
      return model.machineKey === null
        ? ended(model, { kind: "handshake" })
        : onRecord(model, event.type, event.data, event.now, event.stale === true);
    case "typed_code": {
      if (phase.kind !== "needs_code" || phase.sent || model.code === null) return stay(model);
      if (!screenShareCodeMatches(event.text, model.code)) {
        // Not sent. A typing slip, or the machine on the other end is not the one in front of them.
        const triesHere = phase.triesHere - 1;
        return triesHere <= 0
          ? ended(model, { kind: "code_mismatch" }, [
              { t: "send", type: SCREEN_SHARE_RECORD.end, body: {} },
              { t: "close" },
            ])
          : stay({ ...model, phase: { ...phase, triesHere, wrong: true } });
      }
      return {
        model: { ...model, codeMatched: true, phase: { ...phase, wrong: false, sent: true } },
        effects: [{ t: "send", type: SCREEN_SHARE_RECORD.confirmCode, body: { code: model.code } }],
      };
    }
    case "choose_display":
      return phase.kind === "live" &&
        event.displayId !== phase.displayId &&
        phase.displays.some((display) => display.id === event.displayId)
        ? {
            model,
            effects: [
              {
                t: "send",
                type: SCREEN_SHARE_RECORD.showDisplay,
                body: { displayId: event.displayId },
              },
            ],
          }
        : stay(model);
    case "viewport": {
      const next = { ...model, viewport: event.viewport };
      return phase.kind === "live" ? withViewport(next, phase.features) : stay(next);
    }
    case "request_control":
      return screenViewerCanRequestControl(model)
        ? {
            model: { ...model, control: { mode: "requesting", requested: true } },
            effects: [{ t: "send", type: SCREEN_SHARE_RECORD.controlRequest, body: {} }],
          }
        : stay(model);
    case "stop_control": {
      if (phase.kind !== "live" || model.control.mode === "viewing") return stay(model);
      const next = leaveControl({
        ...model,
        control: { mode: "viewing", requested: true },
      });
      return {
        model: next.model,
        effects: [...next.effects, { t: "send", type: SCREEN_SHARE_RECORD.controlEnd, body: {} }],
      };
    }
    case "submit_unlock":
      return screenViewerCanUnlock(model, event.now)
        ? {
            model: { ...model, unlockPending: true, unlockSentAt: event.now },
            effects: [{ t: "send_unlock" }],
          }
        : stay(model);
    case "input": {
      // 1519 `text`: text goes only while the machine's running helper posts it; an older
      // machine ends the session on it. A record that held only text is not sent at all.
      const text = screenViewerTextReady(model);
      // Ordinary layout characters are keys. The numbered Type text command
      // below, including the rest of a run that started earlier, stays off.
      const characters =
        text ||
        (phase.kind === "live" &&
          phase.lockScreen !== null &&
          phase.features.includes(SCREEN_SHARE_FEATURES.text) &&
          model.control.text === true);
      const events = screenViewerLockInput(
        model,
        characters ? event.events : event.events.filter((each) => each.t !== "text"),
      );
      if (events === null) return stay(model);
      if (events.length === 0 && event.events.length > 0) return stay(model);
      // "Type text…" goes whole or not at all: never once the helper says the Mac is locked.
      const typing = event.typing;
      if (typing !== undefined && (!text || model.control.blocked === "locked")) return stay(model);
      // Only while the machine says this device controls it, and only for the display shown. A
      // record with no events is a ping: a key is held and the machine keeps holding it.
      return phase.kind === "live" &&
        !phase.locked &&
        model.control.mode === "controlling" &&
        event.displayId === phase.displayId
        ? {
            model:
              typing === undefined || model.typingSent ? model : { ...model, typingSent: true },
            effects: [
              {
                t: "send",
                type: SCREEN_SHARE_RECORD.input,
                body: {
                  displayId: event.displayId,
                  events,
                  ...(event.n === undefined || phase.lockScreen !== null ? {} : { n: event.n }),
                  ...(typing === undefined ? {} : { typing }),
                },
              },
            ],
          }
        : stay(model);
    }
    case "action":
      return screenViewerCanSendAction(model, event.action.name)
        ? {
            model: { ...model, actions: model.actions ?? { apps: [], icons: {}, asked: false } },
            effects: [actionSend(event.action)],
          }
        : stay(model);
    case "end_here":
      return ended(
        model,
        { kind: "ended_here" },
        model.machineKey === null
          ? [{ t: "close" }]
          : [
              {
                t: "send",
                type: SCREEN_SHARE_RECORD.end,
                body:
                  event.leaveUnlocked && screenViewerOffersLeaveUnlocked(model)
                    ? { leaveUnlocked: true }
                    : {},
              },
              { t: "close" },
            ],
      );
    case "send_failed":
      return ended(model, { kind: "connection_lost" });
    case "closed":
      return ended(model, screenViewerEndOfClose(event.code, event.reason, event.opened), []);
    case "tick": {
      if (phase.kind !== "live") return stay(model);
      // A refused open-apps ask is tried again when its wait is over and this view can act; while
      // it cannot (locked, not controlling) the wait does not count against it.
      const retryAt = model.actions?.retryAt;
      if (
        retryAt !== undefined &&
        model.actions?.asked === false &&
        event.now >= retryAt &&
        canAskApps(model)
      ) {
        const { retryAt: _due, ...actions } = model.actions;
        const retried = askApps({ ...model, actions });
        const rest = reduceScreenViewer(retried.model, event);
        return { model: rest.model, effects: [...retried.effects, ...rest.effects] };
      }
      const noPicture =
        !phase.locked &&
        phase.lockScreen === null &&
        !model.hasPicture &&
        event.now - model.waitingSince >= SCREEN_SHARE_NO_PICTURE_MS;
      const say = event.now - model.lastSaidAt >= SCREEN_VIEWER_HEARTBEAT_MS;
      const unlockPending =
        model.unlockPending &&
        model.unlockSentAt !== undefined &&
        event.now - model.unlockSentAt < SCREEN_SHARE_UNLOCK_EVERY_MS;
      if (!say && noPicture === phase.noPicture && model.unlockPending === unlockPending)
        return stay(model);
      return {
        model: {
          ...model,
          unlockPending,
          lastSaidAt: say ? event.now : model.lastSaidAt,
          phase: { ...phase, noPicture },
        },
        // The same "seen" again: it tells the machine this device is still here.
        effects: say ? [frameSeen(model.lastSeq)] : [],
      };
    }
  }
}

/** The key under which this device keeps a machine's screen sharing key. It is a public key. */
export const screenShareMachineKeyStorageKey = (environmentId: string): string =>
  `specwithcode:screen-share:machine-key:${environmentId}`;

/** Six digits as a person reads them: "482 913". */
export const formatScreenShareCode = (digits: string): string =>
  digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;

/** What was typed, down to at most six digits. */
export const screenShareCodeDigits = (typed: string): string =>
  typed.replace(/\D/g, "").slice(0, 6);

/** "1 h 59 min", "12 min", "under a minute". */
export const screenViewerTimeLeft = (endsAt: number, now: number): string => {
  const minutes = Math.floor(Math.max(0, endsAt - now) / 60_000);
  if (minutes < 1) return "under a minute";
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
};

const REASON_WORDS: Readonly<Record<ScreenShareEndReason, string>> = {
  off: "Screen sharing is off on {machine}. It can only be turned on at that machine, in Persi under Settings > Machines.",
  busy: "{machine} is already being viewed, or someone there is being asked. Try again in a moment.",
  cooldown: "{machine} was asked too often from this device. Wait 10 minutes, then try again.",
  unsupported: "{machine} cannot show its screen yet. Screen sharing needs the Persi app on a Mac.",
  no_host:
    "The Persi app is not open on {machine}. Its screen can be viewed only while the app runs there.",
  no_permission:
    "Persi is not allowed to record the screen on {machine}. Allow it at that machine in System Settings > Privacy & Security > Screen & System Audio Recording.",
  denied: "The request was denied at {machine}.",
  prompt_timeout: "Nobody answered at {machine}. The request ran out after a minute.",
  stopped_at_machine: "Someone at {machine} pressed Stop.",
  viewer_ended: "You ended the view.",
  viewer_silent: "{machine} stopped hearing from this device and ended the view.",
  time_limit: "The view reached its 2 hour limit. You can start another.",
  device_removed: "This device was removed from the devices that can use {machine}.",
  handshake_failed: "The secure session with {machine} could not be set up. Try again.",
  protocol_error: "Something unexpected arrived, so the view was ended to be safe.",
  banner_lost:
    "{machine} could not keep its notice that the screen is being viewed on screen, so it stopped showing it.",
  app_quit: "The Persi app on {machine} was closed.",
  turned_off: "Screen sharing was turned off at {machine}.",
  wrong_code:
    "The code did not match three times. Start again and read the code from the screen of {machine}.",
  grant_removed: "This device was removed from the always allowed devices at {machine}.",
  host_refused:
    "Another program holds the screen sharing link of {machine}. Check at that machine.",
  host_replaced:
    "Another program took over the screen sharing link of {machine}. Check at that machine.",
};

/** Why the view is over, in words. `{machine}` stands for the machine's name. */
export const screenViewerEndWords = (
  end: ScreenViewerEnd,
): { readonly title: string; readonly detail: string } => {
  switch (end.kind) {
    case "reason":
      return {
        title:
          end.reason === "viewer_ended" || end.reason === "stopped_at_machine"
            ? "The view has ended"
            : "The screen is not being shown",
        detail: REASON_WORDS[end.reason],
      };
    case "machine_key_changed":
      return {
        title: "This is not the key {machine} used before",
        detail:
          "{machine} answered with a different screen sharing key than the one this device saved. Nothing was shown. If screen sharing was set up again on that machine, forget the saved key and view again: you will be asked for the code on its screen. If it was not, something between this device and that machine may be answering in its place.",
      };
    case "wrong_machine":
      return {
        title: "Another machine answered",
        detail:
          "The server named a different machine than {machine}. Nothing was signed or shown. Check the machine you are connected to before trying again.",
      };
    case "code_mismatch":
      return {
        title: "The code did not match",
        detail:
          "What was typed here did not match three times, so nothing was sent or shown. If the code was read from the screen of {machine} without a slip, the machine that answered may not be yours.",
      };
    case "handshake":
      return {
        title: "The screen is not being shown",
        detail:
          "The secure session with {machine} could not be set up or broke its rules. Nothing more is shown. Try again.",
      };
    case "signed_out":
      return {
        title: "You are signed out",
        detail: "Your sign-in on this device ended. Sign in again, then view the screen.",
      };
    case "not_let_in":
      return {
        title: "The screen could not be opened",
        detail:
          "{machine} did not let this device in, or cannot be reached. A device can view a screen when it is signed in to Persi and is on that machine's list of devices that can use it.",
      };
    case "connection_lost":
      return {
        title: "The connection dropped",
        detail: "The connection to {machine} was lost. View again to continue.",
      };
    case "no_device_key":
      return {
        title: "This device is not set up for it",
        detail:
          "This device has no device key. Sign in to Persi here and approve this device on {machine} first.",
      };
    case "ended_here":
      return { title: "The view has ended", detail: "You ended the view." };
  }
};

/** One line under the picture area for every phase that is not over. */
export const screenViewerPhaseWords = (phase: ScreenViewerPhase): string => {
  switch (phase.kind) {
    case "connecting":
      return "Connecting to {machine}…";
    case "waiting_for_approval":
      return "Waiting for someone at {machine} to allow it. A request is on its screen for one minute.";
    case "needs_code":
      return phase.sent
        ? "Checking the code with {machine}…"
        : "Allowed at {machine}. Type the 6-digit code its screen shows.";
    case "live":
      return phase.locked
        ? "{machine} is locked. Its screen is shown again once someone unlocks it there."
        : phase.noPicture
          ? "No picture yet. The display of {machine} may be asleep."
          : "";
    case "ended":
      return "";
  }
};

/** Whether "View again" makes sense after this end. */
export const screenViewerCanRetry = (end: ScreenViewerEnd): boolean =>
  end.kind !== "no_device_key" &&
  end.kind !== "signed_out" &&
  end.kind !== "machine_key_changed" &&
  end.kind !== "wrong_machine" &&
  !(end.kind === "reason" && (end.reason === "unsupported" || end.reason === "device_removed"));

/** What the viewer counts about the frames it drew (1519). */
export interface ScreenViewerStats {
  /** `performance.now()` of each frame drawn in the last 5 seconds. */
  drawnAt: Array<number>;
  /** Size of the last frame's JPEG. */
  bytes: number;
  header?: ScreenShareFrameHeader;
}

/**
 * "4.8 fps · 212 KB · 140 ms": frames drawn per second over the last 5
 * seconds, the last frame's size, and the machine's capture-to-confirm time
 * for the frame before it, on the machine's own clock. 1519 adds the time
 * spent preparing the picture, input to picture (middle and slow end, this
 * device's clock) and the way to the machine.
 */
export const screenViewerStatsLine = (
  stats: ScreenViewerStats,
  now: number,
  extra: { readonly route?: string; readonly input?: ScreenShareTimes | undefined } = {},
): string => {
  const recent = stats.drawnAt.filter((at) => now - at < 5_000);
  // Frame gaps over the time from the oldest recent frame to now, so the first seconds of a
  // view do not read low, a moment right after a frame does not read high, and a picture that
  // stopped changing reads lower as time passes.
  const oldest = recent.length >= 2 ? Math.min(...recent) : undefined;
  const fps =
    oldest === undefined
      ? recent.length / 5
      : (recent.length - 1) / (Math.max(now - oldest, 1) / 1000);
  const parts = [`${fps.toFixed(1)} fps`, `${Math.round(stats.bytes / 1024)} KB`];
  const machine = stats.header?.stats;
  if (machine?.confirmMs !== undefined) parts.push(`${Math.round(machine.confirmMs)} ms`);
  if (stats.header !== undefined) parts.push(`${stats.header.width}x${stats.header.height}`);
  if (machine !== undefined)
    parts.push(
      `capture ${machine.grabMs} ms`,
      ...(machine.prepMs === undefined ? [] : [`prepare ${machine.prepMs} ms`]),
      `encode ${machine.encodeMs} ms`,
      `q${machine.quality}`,
    );
  if (extra.input !== undefined)
    parts.push(`input ${Math.round(extra.input.p50)}/${Math.round(extra.input.p95)} ms`);
  if (extra.route !== undefined) parts.push(extra.route);
  return parts.join(" · ");
};

/** What the viewer says about control, in words; null when there is nothing to say. */
export const screenViewerControlWords = (control: ScreenViewerControl): string | null => {
  if (control.mode === "requesting" || control.mode === "asking")
    return "Waiting for a person at {machine} to allow control…";
  if (control.mode === "controlling")
    switch (control.blocked) {
      // Only a host (or helper) before November 30, 2026 stops typing or clicks for these: since
      // then every key and click reaches the machine (1490 D-04 removed). Updating ends them.
      // Secure input is on for a password field or Secure Keyboard Entry; the holder is a hint.
      case "secure_input":
        return "Typing is off: macOS secure input is on at {machine}, and its older Persi stops typing then. Update Persi on {machine} to type anywhere.";
      case "system_prompt":
        return "Typing and clicks are off: a system prompt is open on {machine}, and its older Persi stops input there. Update Persi on {machine} to answer it from here.";
      case "browser":
        return "Typing is off while a browser is in front on {machine}: its older Persi stops it. Update Persi on {machine} to type anywhere.";
      case "locked":
        return "{machine} is locked. Unlock it at the machine.";
      default:
        return null;
    }
  switch (control.reason) {
    case "denied":
      return "Control was not allowed at {machine}.";
    case "prompt_timeout":
      return "Nobody answered at {machine}, so control was not allowed.";
    case "no_permission":
      return "{machine} cannot be controlled yet: turn on Persi there, in System Settings > Privacy & Security > {permission}.";
    case "unavailable":
      return "Control is not available on {machine} right now.";
    case "asked_too_often":
      return "Control was asked for too often. Try again later.";
    default:
      return null;
  }
};

/** 1519 `actions`: the Keys bar's buttons, then its menu, in order. */
export const SCREEN_VIEWER_KEY_BUTTONS = [
  { name: "show_dock", label: "Dock" },
  { name: "mission_control", label: "Mission Control" },
  { name: "app_grid", label: "Apps" },
  { name: "spotlight", label: "Spotlight" },
  { name: "show_desktop", label: "Desktop" },
  { name: "next_window", label: "Next window" },
] as const;

export const SCREEN_VIEWER_KEY_MENU = [
  { name: "previous_app", label: "Switch app (Command+Tab)" },
  { name: "next_window", label: "Next window (Command+`)" },
  { name: "previous_window", label: "Previous window (Command+Shift+`)" },
  { name: "app_windows", label: "App windows (Control+Down Arrow)" },
  { name: "force_quit", label: "Force Quit (Command+Option+Escape)" },
  { name: "screenshot", label: "Screenshot (Command+Shift+5)" },
  { name: "menu_bar", label: "Menu bar (Control+F2)" },
  { name: "send_escape_combo", label: "Send Control+Option+Escape" },
  { name: "lock", label: "Lock screen (Control+Command+Q)" },
  { name: "release_keys", label: "Let go of all keys" },
] as const;

/** 1975: the Keys bar buttons and Keys menu items this machine can run, in order. */
export const screenViewerKeyItems = (
  model: ScreenViewerModel,
): {
  readonly buttons: ReadonlyArray<(typeof SCREEN_VIEWER_KEY_BUTTONS)[number]>;
  readonly menu: ReadonlyArray<(typeof SCREEN_VIEWER_KEY_MENU)[number]>;
} => {
  const windows =
    model.phase.kind === "live" && model.phase.features.includes(SCREEN_SHARE_FEATURES.windowKeys);
  const offered = (item: { readonly name: string }) =>
    windows || !SCREEN_SHARE_WINDOW_ACTION_NAMES.includes(item.name);
  return {
    buttons: SCREEN_VIEWER_KEY_BUTTONS.filter(offered),
    menu: SCREEN_VIEWER_KEY_MENU.filter(offered),
  };
};

/**
 * What the last action came to, when it did not work: the machine was locked, or an app did
 * not come forward. A working action says nothing (the picture shows it).
 */
export const screenViewerActionNote = (model: ScreenViewerModel): string | null => {
  const last = model.actions?.last;
  if (last === undefined || last.ok) return null;
  if (last.name === "activate") {
    const app = model.actions?.apps.find((one) => one.bundleId === last.bundleId);
    return app === undefined
      ? "That app did not come forward on {machine}."
      : `${app.name} did not come forward on {machine}.`;
  }
  return "{machine} did not take that. It may be locked.";
};
