import { Schema } from "effect";

/**
 * Screen sharing (1490): the owner sees the screen of another of their
 * machines from one of their approved devices. Slice 1 is view-only, macOS.
 *
 * The machine's app decides and encrypts; its server only checks who calls and
 * passes sealed bytes between two sockets:
 *
 * - `SCREEN_SHARE_HOST_PATH`: the machine's own app, one socket for all sessions.
 * - `SCREEN_SHARE_VIEW_PATH`: one socket per viewer session.
 *
 * Text messages on either socket are the JSON envelopes below. Binary messages
 * are the session's own bytes (`packages/shared/src/screenShareChannel.ts`):
 * on the viewer socket as they are, on the host socket behind the session id
 * (`encodeScreenShareHostFrame`).
 */

export const SCREEN_SHARE_ROUTE_PREFIX = "/api/screen-share";
export const SCREEN_SHARE_HOST_PATH = `${SCREEN_SHARE_ROUTE_PREFIX}/host`;
export const SCREEN_SHARE_VIEW_PATH = `${SCREEN_SHARE_ROUTE_PREFIX}/view`;
/** 1519: what a machine still needs before it can be viewed and controlled. */
export const SCREEN_SHARE_READINESS_PATH = `${SCREEN_SHARE_ROUTE_PREFIX}/readiness`;
/** 1519: asks the person at a machine to finish setting it up. Grants and changes nothing. */
export const SCREEN_SHARE_ASK_SETUP_PATH = `${SCREEN_SHARE_ROUTE_PREFIX}/ask-setup`;
/** One ask per device per machine in this time, so nobody can fill a Mac with notices. */
export const SCREEN_SHARE_ASK_SETUP_EVERY_MS = 10 * 60_000;

/** Operating systems whose app can show its screen today. */
export const SCREEN_SHARE_SUPPORTED_PLATFORMS: ReadonlyArray<string> = ["darwin"];

/** Longest side of a frame, in pixels. */
export const SCREEN_SHARE_MAX_FRAME_EDGE = 1920;
/** Shortest time between two frames, in milliseconds (about 3 a second). */
export const SCREEN_SHARE_FRAME_MIN_MS = 330;
export const SCREEN_SHARE_JPEG_QUALITY = 60;
/** How long the machine waits for a person to answer the prompt. */
export const SCREEN_SHARE_PROMPT_MS = 60_000;
/** How long a handshake may take before the machine gives up on it. */
export const SCREEN_SHARE_HANDSHAKE_MS = 15_000;
/** The longest a session lasts. */
export const SCREEN_SHARE_SESSION_MAX_MS = 2 * 60 * 60_000;
/** A viewer that confirms no frame for this long is gone. */
export const SCREEN_SHARE_SILENCE_MS = 2 * 60_000;
/** A grant ends this long after its last use. */
export const SCREEN_SHARE_GRANT_IDLE_MS = 30 * 24 * 60 * 60_000;
/** Refusals or timeouts from one device within the window that silence its prompts. */
export const SCREEN_SHARE_COOLDOWN_STRIKES = 3;
export const SCREEN_SHARE_COOLDOWN_WINDOW_MS = 10 * 60_000;
export const SCREEN_SHARE_AUDIT_LIMIT = 500;
/** Bytes the server holds for a slow reader before it drops the session. */
export const SCREEN_SHARE_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
/** The largest single message the server passes. */
export const SCREEN_SHARE_MAX_MESSAGE_BYTES = 4 * 1024 * 1024 + 64;
/** The largest hello, challenge or proof the server passes. */
export const SCREEN_SHARE_MAX_CONTROL_BYTES = 64 * 1024;
/** The largest sealed record the server passes from a viewer: a viewer sends words, never pictures. */
export const SCREEN_SHARE_MAX_VIEWER_RECORD_BYTES = 64 * 1024;
/**
 * The server's own bounds, a little wider than the app's so the app's reason
 * is the one a viewer reads. They hold even when the app enforces nothing.
 */
export const SCREEN_SHARE_RELAY_SLACK_MS = 5_000;
/** Sessions one device may open within `SCREEN_SHARE_COOLDOWN_WINDOW_MS` before the server refuses. */
export const SCREEN_SHARE_RELAY_OPENS = 12;
/** Wrong first-use codes a viewer may send before the session ends. */
export const SCREEN_SHARE_CODE_TRIES = 3;
/** With no frame for this long while live, the viewer says the display may be asleep. */
export const SCREEN_SHARE_NO_PICTURE_MS = 10_000;

/** Local desktop helper messages and gate value. These are never viewer record IDs. */
export const SCREEN_CONTROL_LOCK = Object.freeze({
  unlock: "unlock",
  state: "lock_state",
  gate: "lock_screen",
} as const);

/** Local results shared by the capture source and the session that accepts the frame. */
export const SCREEN_CAPTURE_LOCK = Object.freeze({
  frame: "lock_frame",
  same: "lock_same",
} as const);

/**
 * 1958: an `unlock` record's body is always this long, whatever the password,
 * so its sealed size says nothing about the password's length.
 */
export const SCREEN_SHARE_UNLOCK_RECORD_BYTES = 256;
/** 1958: the longest password, in UTF-8 bytes, an `unlock` record carries. */
export const SCREEN_SHARE_UNLOCK_MAX_BYTES = 200;
/** 1958: one Unlock per device in this time. */
export const SCREEN_SHARE_UNLOCK_EVERY_MS = 10_000;
/** 1958: failed Unlocks in a row that pause Unlock and lock-screen input for one device. */
export const SCREEN_SHARE_UNLOCK_FAILURES = 3;
export const SCREEN_SHARE_UNLOCK_PAUSE_MS = 15 * 60_000;
/**
 * 1958: after a session that unlocked the Mac ends by losing its viewer, the
 * Mac locks again only this long later, so the same device can come back.
 */
export const SCREEN_SHARE_RELOCK_GRACE_MS = 45_000;
/** 1958: how long after a re-lock the machine reads the lock again to confirm it. */
export const SCREEN_SHARE_RELOCK_CHECK_MS = 2_000;
/** 1958: how long after Return the Mac has to read unlocked for an Unlock to count as done. */
export const SCREEN_SHARE_UNLOCK_RESULT_MS = 5_000;

/**
 * The first byte of a binary message on the viewer socket, and after the
 * session id on the host socket. What follows it: for hello, challenge and
 * proof, the message as UTF-8 JSON; for sealed, one sealed record, whose own
 * first byte inside the seal is a `SCREEN_SHARE_RECORD` type. The two number
 * spaces are separate on purpose and share no value (wire 1 to 5, records
 * from 16), so one read as the other is never a valid type.
 */
export const SCREEN_SHARE_WIRE = {
  hello: 1,
  challenge: 2,
  proof: 3,
  sealed: 4,
  /**
   * Viewer to server only, first, and never passed on: the device's signature
   * over the server's nonce (`ScreenShareViewerProve`). Until it holds, the
   * server counts nothing against the device and tells the app nothing.
   */
  knock: 5,
} as const;

/** Record types inside the sealed session. Slice 1 has no others. */
export const SCREEN_SHARE_RECORD = {
  /** Machine to viewer: `ScreenShareSessionState` as JSON. */
  state: 32,
  /** Machine to viewer: a frame (`encodeScreenShareFrame`). */
  frame: 33,
  /** Viewer to machine: `{ seq }`, the frame it has drawn. */
  frameReceived: 16,
  /** Viewer to machine: `{ displayId }`. */
  showDisplay: 17,
  /** Viewer to machine: the viewer is done. */
  end: 18,
  /** Viewer to machine, first use only: `{ code }`, what a person read off the machine's screen. */
  confirmCode: 19,
  /**
   * Viewer to machine, 1519: `{ width, height, picture }`, the picture area in
   * device pixels and the picture choice. Sent only to a machine whose `live`
   * state lists `viewport` in its features; a slice-1 machine ends the session
   * on any record it does not know.
   */
  viewport: 20,
  /**
   * Viewer to machine, 1519 control: `{}`, asks to control the screen. Sent
   * only to a machine whose `live` state lists `control`, and only from a live view.
   */
  controlRequest: 21,
  /** Viewer to machine, while controlling: `ScreenShareInputRecord`. */
  input: 22,
  /** Viewer to machine: `{}`, back to viewing. Held keys and buttons are let go. */
  controlEnd: 23,
  /**
   * Viewer to machine, while controlling, 1519 `actions`: `ScreenShareAction`, one named
   * action from a fixed list (Dock, Mission Control, an app to bring forward). Never text.
   */
  action: 24,
  /**
   * Viewer to machine, while controlling, 1958 `lock_screen`: the Mac's login
   * password to type at its lock screen (`packScreenShareUnlock`). Binary, not
   * JSON, and always `SCREEN_SHARE_UNLOCK_RECORD_BYTES` long. Sent only to a
   * machine whose `live` state lists `lock_screen`; any other machine ends the
   * session on it.
   */
  unlock: 25,
  /** Machine to viewer, only after a `controlRequest`: `ScreenShareControlState`. */
  control: 34,
  /**
   * Machine to viewer, 1519 `actions`, only after the viewer sent its first `action`: the
   * machine's open apps (`ScreenShareApps`), again whenever they change.
   */
  apps: 35,
  /** Machine to viewer, 1519 `actions`: how an `action` went (`ScreenShareActionResult`). */
  actionResult: 36,
  /**
   * Machine to viewer, 1519 `text`: how one "Type text…" record went (`ScreenShareTyped`), only
   * for a record that carried `typing`. An older viewer never sends one, so never gets this.
   */
  typed: 37,
} as const;

/**
 * What a machine announces in its sealed `live` state (1519). A viewer sends a
 * record of a feature only to a machine that named it, and the machine sends
 * new frame fields only once it heard a new record from that viewer.
 */
export const SCREEN_SHARE_FEATURES = {
  viewport: "viewport",
  control: "control",
  /**
   * The machine says why it cannot be controlled (`controlBlocked` in its live
   * state) and says again when that changes, so a viewer shows Request control
   * even while it is blocked.
   */
  controlStatus: "control_status",
  /**
   * The machine reads scroll phases, notched wheel steps and pinch (`zoom`)
   * events. A viewer sends them only to a machine that names this: an older
   * machine ends the session on an event it does not know.
   */
  gestures: "gestures",
  /**
   * 1519, November 30, 2026: the machine reads the keys in
   * `SCREEN_SHARE_KEY_CODES_2`, `repeat` and `caps` on key events, and lets go
   * of keys still held when Command is let go. A viewer sends those only to a
   * machine that names this: an older one ends the session on a key it does
   * not know.
   */
  keys2: "keys2",
  /**
   * 1519, November 30, 2026: the machine reads `action` records, sends its open apps and how
   * each action went, and posts a pointer pushed past its bottom edge as a push (so an
   * auto-hidden Dock shows). A viewer sends `action` only to a machine that names this.
   */
  actions: "actions",
  /**
   * 1519, November 30, 2026: the machine reads `text` input events (characters typed as text,
   * not as keys) and `typing` records ("Type text…", each answered with `typed`), and says which
   * input source it types with (`inputSource` in its controlling state). A viewer sends `text`
   * only to a machine that names this and whose controlling state says `text` (the helper running
   * there posts it): an older machine ends the session on an event it does not know.
   */
  text: "text",
  /**
   * 1519 follow-up, December 1, 2026: the machine reads `keepPressed` on a Command key-up. A viewing Mac
   * that reads its own keyboard sends it, so C held after Command is let go stays held there. A
   * viewer sends `keepPressed` only to a machine that names this; an older machine lets go of every key
   * pressed under Command with the last Command, as before.
   */
  heldKeys: "held_keys",
  /**
   * 1519, December 1, 2026: the machine reads the Fn (Globe) key, `SCREEN_SHARE_KEY_CODES_3`, and
   * holds it like a modifier: keys pressed while it is held carry macOS's Fn flag. A viewer sends
   * Fn only to a machine that names this: an older one ends the session on a key it does not know.
   */
  fn: "fn",
  /**
   * 1975: the machine reads `SCREEN_SHARE_WINDOW_ACTION_NAMES`. An older machine drops an action
   * it does not know without a reply, so a viewer offers and sends these only to one that names this.
   */
  windowKeys: "window_keys",
  /**
   * 1958: this viewer may work this Mac's own lock screen. The machine reads the
   * viewport's `lockScreen` opt-in, sends `lockScreen` in its live state while
   * it reads locked, takes keys there and reads `unlock` records. Named only to
   * a device allowed to unlock this Mac from the installed app; a viewer sends
   * neither the opt-in nor `unlock` to a machine that does not name this.
   */
  lockScreen: "lock_screen",
  /**
   * 1958: this machine could take Unlock, but not from this device yet (Can
   * unlock is off for it, it has no control grant, or it is not the installed
   * app). The viewer says where to turn it on; it sends nothing new.
   */
  lockScreenAvailable: "lock_screen_available",
} as const;

/**
 * 1958: why an Unlock did not go through, one list for the helper, the host
 * and the viewer. `not_lock_screen` and `caps_lock` do not count toward the
 * pause (`SCREEN_SHARE_UNLOCK_FAILURES`): nothing was typed.
 */
export type UnlockReason =
  | "changed"
  | "not_lock_screen"
  | "busy"
  | "timeout"
  | "malformed"
  | "caps_lock"
  | "still_locked"
  | "stopping";

/**
 * Why a machine that has control cannot be controlled now: the app lacks
 * macOS Accessibility, or this build has no input helper. A viewer reads any
 * other value as plain "not available", so a newer machine can add reasons.
 */
export type ScreenShareControlBlock = "accessibility" | "helper_missing";

/**
 * Which name the machine's macOS gives the list in Privacy & Security that
 * lets an app click and type: macOS 27 calls it "Device Control and Data
 * Access", older macOS "Accessibility". A machine says which (`controlList`
 * in its live state) so a viewer names the list as that machine shows it.
 */
export type ScreenShareControlList = "device_control" | "accessibility";

/** The list's name on a Mac running this macOS version (`process.getSystemVersion()`). */
export const screenShareControlListFor = (macosVersion: string): ScreenShareControlList => {
  const major = Number.parseInt(macosVersion, 10);
  return Number.isFinite(major) && major < 27 ? "accessibility" : "device_control";
};

/**
 * The list as its Mac shows it. A machine that did not say (an older build)
 * gets both names, the current one first.
 */
export const screenShareControlListName = (list: string | null | undefined): string => {
  switch (list) {
    case "device_control":
      return "Device Control and Data Access";
    case "accessibility":
      return "Accessibility";
    default:
      return "Device Control and Data Access (Accessibility on older macOS)";
  }
};

/** Input records a machine reads per second while controlled; more are dropped. */
export const SCREEN_SHARE_INPUT_PER_SECOND = 120;
/** Events in one input record. */
export const SCREEN_SHARE_INPUT_MAX_EVENTS = 64;
/** With a key or button held and no word from the viewer for this long, the machine lets go of it. */
export const SCREEN_SHARE_HELD_SILENCE_MS = 5_000;
/** The input helper exits after this long without a command. */
export const SCREEN_SHARE_HELPER_SILENCE_MS = 2 * 60_000;
/** Times one session may put the control prompt up. */
export const SCREEN_SHARE_CONTROL_ASKS = 2;

/**
 * Physical keys a viewer may press on the machine (`KeyboardEvent.code`), and
 * the only ones the machine posts. The macOS helper's key table is the same
 * list (`native/screen-control/main.swift`); a test compares the two.
 */
export const SCREEN_SHARE_KEY_CODES: ReadonlySet<string> = new Set([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `Key${letter}`),
  ..."0123456789".split("").map((digit) => `Digit${digit}`),
  ..."0123456789".split("").map((digit) => `Numpad${digit}`),
  ...Array.from({ length: 19 }, (_, index) => `F${index + 1}`),
  "Enter",
  "Escape",
  "Backspace",
  "Tab",
  "Space",
  "Minus",
  "Equal",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "IntlBackslash",
  "Semicolon",
  "Quote",
  "Backquote",
  "Comma",
  "Period",
  "Slash",
  "CapsLock",
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Delete",
  "NumpadDecimal",
  "NumpadMultiply",
  "NumpadAdd",
  "NumpadDivide",
  "NumpadEnter",
  "NumpadSubtract",
  "NumpadEqual",
]);

/**
 * 1519 `keys2`: the keys every machine before it lacked. Sent only to a machine
 * that announced `keys2`; the macOS helper's key table holds all of them.
 */
export const SCREEN_SHARE_KEY_CODES_2: ReadonlySet<string> = new Set([
  ...SCREEN_SHARE_KEY_CODES,
  "NumpadClear",
  "Help",
  "F20",
  "IntlYen",
  "IntlRo",
  "Lang1",
  "Lang2",
  "ContextMenu",
]);

/** 1519 `fn`: `SCREEN_SHARE_KEY_CODES_2` and the Fn (Globe) key. */
export const SCREEN_SHARE_KEY_CODES_3: ReadonlySet<string> = new Set([
  ...SCREEN_SHARE_KEY_CODES_2,
  "Fn",
]);

/**
 * 1519 `text`: the most UTF-16 code units one `text` event carries. macOS takes at most 20 in one
 * key event (`CGEventKeyboardSetUnicodeString`), so each event is one posted key-down and key-up
 * pair, its lock read fresh. Longer text goes as several events.
 */
export const SCREEN_SHARE_TEXT_MAX = 20;

/** C0 and C1 control characters and DEL: Return, Tab and the rest go as keys, never as text. */
// oxlint-disable-next-line no-control-regex -- control characters are what this refuses
const SCREEN_SHARE_TEXT_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** A high surrogate with no low one after it, or a low one with no high one before it. */
const SCREEN_SHARE_LONE_SURROGATE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Whether `text` is well formed UTF-16: no lone surrogate (`String.prototype.isWellFormed`). */
export const isWellFormedText = (text: string): boolean => !SCREEN_SHARE_LONE_SURROGATE.test(text);

/**
 * Whether `text` may go as one `text` event: 1 to `SCREEN_SHARE_TEXT_MAX` UTF-16 code units,
 * well formed (no lone surrogate), and no control character. A machine ends the session on any
 * other.
 */
export const isScreenShareText = (text: unknown): text is string =>
  typeof text === "string" &&
  text.length > 0 &&
  text.length <= SCREEN_SHARE_TEXT_MAX &&
  isWellFormedText(text) &&
  !SCREEN_SHARE_TEXT_CONTROL.test(text);

/**
 * 1519 `text`: the physical keys whose characters a machine and a viewer compare, to tell whether
 * the same key types the same letter on both (`inputSource.keys`, in this order).
 */
export const SCREEN_SHARE_LAYOUT_SAMPLE_CODES = [
  "KeyQ",
  "KeyW",
  "KeyE",
  "KeyR",
  "KeyT",
  "KeyY",
  "KeyA",
  "KeyS",
  "KeyZ",
  "KeyM",
  "Semicolon",
  "Quote",
  "BracketLeft",
  "Comma",
  "Period",
  "Slash",
] as const;

/** The longest input source name a machine sends; a longer one is cut. */
export const SCREEN_SHARE_INPUT_SOURCE_NAME_MAX = 64;

/**
 * 1519 `text`: the input source the controlled Mac types with, as its macOS names it in its own
 * language ("ABC", "Russian", "Русская"), and what its keyboard layout types on each key of
 * `SCREEN_SHARE_LAYOUT_SAMPLE_CODES` with no modifier ("" when the key types nothing). The name
 * is for display only: the keys are what is compared.
 */
export const ScreenShareInputSource = Schema.Struct({
  name: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(SCREEN_SHARE_INPUT_SOURCE_NAME_MAX),
  ),
  keys: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(4))).check(
      Schema.isMaxLength(SCREEN_SHARE_LAYOUT_SAMPLE_CODES.length),
    ),
  ),
});
export type ScreenShareInputSource = typeof ScreenShareInputSource.Type;

/** Where a trackpad gesture is: its first movement, more of it, or the fingers lifted. */
export const ScreenShareGesturePhase = Schema.Literals(["begin", "change", "end"]);
export type ScreenShareGesturePhase = typeof ScreenShareGesturePhase.Type;

/**
 * One input event, viewer to machine. Pointer places are fractions (0 to 1) of
 * the frame, so a picture sized to the viewer's window maps the same way; the
 * machine maps them onto its own display. Keys are physical key codes
 * (`KeyboardEvent.code`), never text. Text goes only as a `text` event, to a
 * machine that announced `text`.
 */
export const ScreenShareInputEvent = Schema.Union([
  Schema.Struct({ t: Schema.Literal("move"), x: Schema.Number, y: Schema.Number }),
  Schema.Struct({
    t: Schema.Literal("button"),
    button: Schema.Literals(["left", "right", "middle"]),
    down: Schema.Boolean,
    x: Schema.Number,
    y: Schema.Number,
  }),
  Schema.Struct({
    t: Schema.Literal("scroll"),
    dx: Schema.Number,
    dy: Schema.Number,
    x: Schema.Number,
    y: Schema.Number,
    /**
     * `gestures` only. `line`: a notched wheel, dx and dy in steps. Absent:
     * pixels, fractions kept.
     */
    unit: Schema.optionalKey(Schema.Literal("line")),
    /**
     * `gestures` only: a trackpad's scroll, which starts, moves and ends like
     * one on the machine (rubber-banding, two-finger swipe between pages).
     */
    phase: Schema.optionalKey(ScreenShareGesturePhase),
  }),
  Schema.Struct({
    t: Schema.Literal("key"),
    code: Schema.String,
    down: Schema.Boolean,
    /** `keys2` only: a press the viewer's system repeats because the key is held. */
    repeat: Schema.optionalKey(Schema.Literal(true)),
    /** `keys2` only: whether Caps Lock is on at the viewer, so letters on the machine follow it. */
    caps: Schema.optionalKey(Schema.Boolean),
    /**
     * `held_keys` only, on a Command key-up: the viewer read its own keyboard, let go of the keys
     * pressed under Command that are up and keeps the ones still down, so the machine lets go of
     * nothing else with this key-up.
     */
    keepPressed: Schema.optionalKey(Schema.Literal(true)),
  }),
  /**
   * `text` only: characters, posted on the machine as typed text with no key code, whatever its
   * keyboard layout. 1 to `SCREEN_SHARE_TEXT_MAX` UTF-16 code units, no control characters
   * (`isScreenShareText`); Return and Tab go as keys. Refused, like a key press, while the
   * machine is locked.
   */
  Schema.Struct({
    t: Schema.Literal("text"),
    text: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(SCREEN_SHARE_TEXT_MAX),
      // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
      Schema.isPattern(/^[^\u0000-\u001f\u007f-\u009f]+$/),
    ),
  }),
  /** `gestures` only: a trackpad pinch; `scale` is the change since the last event (0.1 is 10% bigger). */
  Schema.Struct({
    t: Schema.Literal("zoom"),
    phase: ScreenShareGesturePhase,
    scale: Schema.Number,
    x: Schema.Number,
    y: Schema.Number,
  }),
]);
export type ScreenShareInputEvent = typeof ScreenShareInputEvent.Type;

/**
 * Named actions a viewer may ask a controlled machine for (1519 `actions`). The machine runs a
 * fixed shortcut or opens a fixed system app for each, never anything a viewer typed.
 * `apps` asks for the machine's open apps; `activate` brings one of them forward; `release_keys`
 * lets go of every key and button held.
 */
export const SCREEN_SHARE_ACTION_NAMES = [
  "show_dock",
  "mission_control",
  "app_grid",
  "spotlight",
  "show_desktop",
  "previous_app",
  "force_quit",
  "lock",
  "screenshot",
  "menu_bar",
  "send_escape_combo",
  "release_keys",
  "apps",
  "activate",
  "next_window",
  "previous_window",
  "app_windows",
] as const;
/** 1975: the front app's windows. A viewer sends these only to a machine that names `window_keys`. */
export const SCREEN_SHARE_WINDOW_ACTION_NAMES: ReadonlyArray<string> = [
  "next_window",
  "previous_window",
  "app_windows",
];
export const ScreenShareActionName = Schema.Literals(SCREEN_SHARE_ACTION_NAMES);
export type ScreenShareActionName = typeof ScreenShareActionName.Type;

/** A bundle identifier as macOS writes them. */
export const SCREEN_SHARE_BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;
const ScreenShareBundleId = Schema.String.check(Schema.isPattern(SCREEN_SHARE_BUNDLE_ID_PATTERN));
/** An app's name as shown, at most this long. */
export const SCREEN_SHARE_APP_NAME_MAX = 80;
/** An app icon's base64, at most this long (a 32 px PNG is a few KB). */
export const SCREEN_SHARE_APP_ICON_MAX = 16 * 1024;

export const ScreenShareAction = Schema.Struct({
  name: ScreenShareActionName,
  /** `activate` only: the app, as the machine named it in its `apps` record. */
  bundleId: Schema.optionalKey(ScreenShareBundleId),
});
export type ScreenShareAction = typeof ScreenShareAction.Type;

/** One open app on a controlled machine. */
export const ScreenShareApp = Schema.Struct({
  bundleId: ScreenShareBundleId,
  name: Schema.String.check(Schema.isMaxLength(SCREEN_SHARE_APP_NAME_MAX)),
  /** In front now. */
  active: Schema.Boolean,
  hidden: Schema.Boolean,
  /** A 32 px PNG, base64, sent once per app per session; later lists leave it out. */
  icon: Schema.optionalKey(
    Schema.String.check(
      Schema.isMaxLength(SCREEN_SHARE_APP_ICON_MAX),
      Schema.isPattern(/^[A-Za-z0-9+/=]+$/),
    ),
  ),
});
export type ScreenShareApp = typeof ScreenShareApp.Type;

/** At most this many apps in one `apps` record. */
export const SCREEN_SHARE_APPS_MAX = 40;

// A machine that sends more, or longer, than this is not believed: the viewer ends the session.
export const ScreenShareApps = Schema.Struct({
  apps: Schema.Array(ScreenShareApp).check(Schema.isMaxLength(SCREEN_SHARE_APPS_MAX)),
});
export type ScreenShareApps = typeof ScreenShareApps.Type;

export const ScreenShareActionResult = Schema.Struct({
  name: ScreenShareActionName,
  /** The machine did it; for `activate`, the app is in front. */
  ok: Schema.Boolean,
  bundleId: Schema.optionalKey(ScreenShareBundleId),
});
export type ScreenShareActionResult = typeof ScreenShareActionResult.Type;

/** 1519 `text`: which "Type text…" run a record is from, and its place in it. */
export const ScreenShareTyping = Schema.Struct({
  run: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type ScreenShareTyping = typeof ScreenShareTyping.Type;

/**
 * Machine to viewer (`SCREEN_SHARE_RECORD.typed`): whether the helper typed the whole record.
 * `ok: false` when it was refused (locked, over the input rate, out of order, a run already
 * stopped, waited too long, a lock seen while it waited) or typed only in part; the viewer stops
 * the run. `posted`: how many of the record's events, from its first, were posted before the
 * refusal (0 when none was); what follows the first refused event never is.
 */
export const ScreenShareTyped = Schema.Struct({
  run: Schema.Int,
  seq: Schema.Int,
  ok: Schema.Boolean,
  posted: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type ScreenShareTyped = typeof ScreenShareTyped.Type;

export const ScreenShareInputRecord = Schema.Struct({
  /** The display the events are on; events for another display than the one shown are dropped. */
  displayId: Schema.String,
  events: Schema.Array(ScreenShareInputEvent),
  /**
   * 1519: the record's number in this view, counted from 1. The machine names
   * the last one it had read when a frame's look began (the header's
   * `stats.input`), so the viewer can time input to picture on its own clock.
   * An older machine ignores it.
   */
  n: Schema.optionalKey(Schema.Int),
  /**
   * 1519 `text`: one "Type text…" record, numbered in its run (`seq` from 0). The machine answers
   * each with `SCREEN_SHARE_RECORD.typed`, and types nothing more of a run after a refusal or a
   * lock. Sent only while the controlling state says `text`.
   */
  typing: Schema.optionalKey(ScreenShareTyping),
});
export type ScreenShareInputRecord = typeof ScreenShareInputRecord.Type;

/**
 * Why input is off while controlling. A machine on the app from November 30,
 * 2026 sends only `locked` (keys and clicks stop while it is locked). Older
 * machines also stopped typing for macOS secure input, a system prompt and a
 * browser in front (1490 D-04, since removed), and clicks at a system prompt;
 * viewers still read those values from them.
 */
export const ScreenShareTypingBlock = Schema.Literals([
  "secure_input",
  "system_prompt",
  "browser",
  "locked",
]);
export type ScreenShareTypingBlock = typeof ScreenShareTypingBlock.Type;

/** Why a request to control ended without control, or control ended. */
export const ScreenShareControlReason = Schema.Literals([
  "denied",
  "prompt_timeout",
  "no_permission",
  "unavailable",
  "asked_too_often",
  "ended",
]);
export type ScreenShareControlReason = typeof ScreenShareControlReason.Type;

/** Machine to viewer (`SCREEN_SHARE_RECORD.control`), only to a viewer that asked for control. */
export const ScreenShareControlState = Schema.Union([
  Schema.Struct({ mode: Schema.Literal("asking") }),
  Schema.Struct({
    mode: Schema.Literal("controlling"),
    /** Present while typing (and for some, clicks) is off on the machine. */
    blocked: Schema.optionalKey(ScreenShareTypingBlock),
    /**
     * 1519: with `secure_input`, from a machine before November 30, 2026: the
     * app its window server last recorded turning secure input on. Newer
     * machines never send it.
     */
    holder: Schema.optionalKey(Schema.String),
    /** 1519 `text`: the input source the machine types with, in every controlling state once known. */
    inputSource: Schema.optionalKey(ScreenShareInputSource),
    /**
     * 1519 `text`: the helper running now posts `text` events (its ready line said so). Absent
     * while a helper built before `text` runs: the viewer then sends keys, never text.
     */
    text: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    mode: Schema.Literal("viewing"),
    reason: Schema.optionalKey(ScreenShareControlReason),
  }),
]);
export type ScreenShareControlState = typeof ScreenShareControlState.Type;

/** The picture a viewer asks for: sized to its window, small for slow links, or as slice 1 sent it. */
export const ScreenSharePicture = Schema.Literals(["auto", "low", "classic"]);
export type ScreenSharePicture = typeof ScreenSharePicture.Type;

/** Bounds on the picture a viewer may ask for, in pixels on the long edge. */
export const SCREEN_SHARE_PICTURE_MIN_EDGE = 640;
export const SCREEN_SHARE_PICTURE_MAX_EDGE = 2880;
export const SCREEN_SHARE_PICTURE_LOW_EDGE = 1280;
/** Viewport records a machine reads per second; more are ignored. */
export const SCREEN_SHARE_VIEWPORT_PER_SECOND = 4;
/** While the picture changes the machine looks again this soon. */
export const SCREEN_SHARE_FRAME_FAST_MS = 100;
/** Unchanged looks before the machine slows down to `SCREEN_SHARE_FRAME_MIN_MS`. */
export const SCREEN_SHARE_FAST_LOOKS = 3;
/** A frame body is kept under this, below the record limit, by encoding it smaller. */
export const SCREEN_SHARE_FRAME_BUDGET_BYTES = 3.5 * 1024 * 1024;

/** Why the machine would not start, or ended, a session. Shown to the viewer in words. */
export const ScreenShareEndReason = Schema.Literals([
  "off",
  "busy",
  "cooldown",
  "unsupported",
  "no_host",
  "no_permission",
  "denied",
  "prompt_timeout",
  "stopped_at_machine",
  "viewer_ended",
  "viewer_silent",
  "time_limit",
  "device_removed",
  "handshake_failed",
  "protocol_error",
  "banner_lost",
  "app_quit",
  "turned_off",
  "wrong_code",
  "grant_removed",
  "host_refused",
  "host_replaced",
]);
export type ScreenShareEndReason = typeof ScreenShareEndReason.Type;

/** WebSocket close codes the viewer reads. 4401 stays "session ended" (auth). */
export const SCREEN_SHARE_CLOSE_REFUSED = 4460;
export const SCREEN_SHARE_CLOSE_ENDED = 4461;

/**
 * One of the owner's machines, as the viewed machine's own records name it:
 * its nickname or fleet label, never the viewer's word. Present only once the
 * device was linked to that machine. Display only: it approves nothing.
 */
export const ScreenShareViewerMachine = Schema.Struct({
  environmentId: Schema.String,
  name: Schema.String,
  /** The fleet label, when the name is a nickname that differs from it. */
  detail: Schema.optionalKey(Schema.String),
  /** A machine colour id; one a build does not know is shown without colour. */
  color: Schema.optionalKey(Schema.String),
});
export type ScreenShareViewerMachine = typeof ScreenShareViewerMachine.Type;

export const ScreenShareViewerDevice = Schema.Struct({
  /** RFC 7638 thumbprint of the device's proof key, as the server read it from the session. */
  thumbprint: Schema.String,
  /** The name on this machine's approved list, not what the device says now. */
  label: Schema.String,
  /** What the device calls itself in this sign-in, when that differs from the list. */
  claimedLabel: Schema.optionalKey(Schema.String),
  /** The approved list explicitly marked its label as a stand-in. */
  standIn: Schema.optionalKey(Schema.Literal(true)),
  shortId: Schema.String,
  kind: Schema.Literals(["connect", "phone"]),
  /** The machine this device is a window of, when this machine's records say so. */
  machine: Schema.optionalKey(ScreenShareViewerMachine),
  /**
   * 1958: the server holds a proven link from this device to one of the
   * owner's machines (a window that machine vouched for), whether or not its
   * name resolved. A claimed name alone never sets it. An older server omits it.
   */
  linked: Schema.optionalKey(Schema.Literal(true)),
});
export type ScreenShareViewerDevice = typeof ScreenShareViewerDevice.Type;

/** Server to host. `attached` answers the host's hello; nothing is passed before it. */
export const ScreenShareHostInbound = Schema.Union([
  Schema.Struct({ t: Schema.Literal("attached") }),
  Schema.Struct({
    t: Schema.Literal("open"),
    sid: Schema.String,
    environmentId: Schema.String,
    device: ScreenShareViewerDevice,
  }),
  Schema.Struct({
    t: Schema.Literal("closed"),
    sid: Schema.String,
    reason: Schema.optionalKey(ScreenShareEndReason),
  }),
  /**
   * 1519: a person's device asked the person at this Mac to finish setting
   * up. Sent only to an app whose status carried `readiness`; an older app
   * would drop it anyway (it has no `sid`).
   */
  Schema.Struct({ t: Schema.Literal("setup_request"), device: ScreenShareViewerDevice }),
]);
export type ScreenShareHostInbound = typeof ScreenShareHostInbound.Type;

/**
 * 1519: what this Mac still needs before a device can view and control it.
 * States only: no names, paths, devices or history.
 */
export const ScreenShareReadiness = Schema.Struct({
  /** macOS Screen Recording for the app: without it nothing can be shown. */
  screenRecording: Schema.Boolean,
  /** Why control cannot work (`ScreenShareControlBlock`), or null when it can. */
  control: Schema.NullOr(Schema.String),
  /** What this Mac's macOS calls the list that gives the app control (`ScreenShareControlList`). */
  controlList: Schema.String,
  /**
   * The app saw control allowed before, on another version, and macOS refuses
   * it now: the switch may still read as on while belonging to that build.
   */
  controlWasAllowed: Schema.Boolean,
});
export type ScreenShareReadiness = typeof ScreenShareReadiness.Type;

/** What the app tells its server about itself; the server repeats it to viewers that ask. */
export const ScreenShareHostStatus = Schema.Struct({
  enabled: Schema.Boolean,
  supported: Schema.Boolean,
  busy: Schema.Boolean,
  /** 1519; absent from older apps. */
  readiness: Schema.optionalKey(ScreenShareReadiness),
});
export type ScreenShareHostStatus = typeof ScreenShareHostStatus.Type;

/** The longest proof the server reads from a host's hello. */
export const SCREEN_SHARE_MAX_HOST_PROOF_LENGTH = 512;
/** How long a new host socket has to send its hello. */
export const SCREEN_SHARE_HOST_HELLO_MS = 5_000;
/** How often the app sends its proof again over an open link. */
export const SCREEN_SHARE_HOST_PROOF_RENEW_MS = 4 * 60_000;

/**
 * Host to server. `hello` comes first on every connection and carries the
 * app's proof that it is this machine's app: the desktop owner proof, or the
 * host proof of the secret a backend was launched with. The app sends it
 * again every few minutes; the server checks the latest one when a viewer
 * opens, and drops a host whose proof no longer holds.
 */
export const ScreenShareHostOutbound = Schema.Union([
  Schema.Struct({ t: Schema.Literal("hello"), proof: Schema.String }),
  Schema.Struct({ t: Schema.Literal("status"), status: ScreenShareHostStatus }),
  Schema.Struct({ t: Schema.Literal("close"), sid: Schema.String, reason: ScreenShareEndReason }),
]);
export type ScreenShareHostOutbound = typeof ScreenShareHostOutbound.Type;

/** How long a viewer has to answer the server's nonce with its device key. */
export const SCREEN_SHARE_KNOCK_MS = 5_000;
/** Viewer sockets that may wait to answer at once. One more drops the one that waited longest. */
export const SCREEN_SHARE_MAX_WAITING = 8;

/**
 * Server to viewer, first: sign this nonce with the device's key. A sign-in
 * ticket can be copied; the key cannot, so nothing is opened, counted against
 * the device or shown to the app until the answer holds.
 */
export const ScreenShareViewerProve = Schema.Struct({
  t: Schema.Literal("prove"),
  nonce: Schema.String,
  environmentId: Schema.String,
});
export type ScreenShareViewerProve = typeof ScreenShareViewerProve.Type;

/** Server to viewer, once the nonce was answered, before any other binary message. */
export const ScreenShareViewerOpened = Schema.Struct({
  t: Schema.Literal("open"),
  sid: Schema.String,
  environmentId: Schema.String,
});
export type ScreenShareViewerOpened = typeof ScreenShareViewerOpened.Type;

/** What the server knows about screen sharing on this machine. No route serves it: a viewer reads the refusal from the close. */
export const ScreenShareStatus = Schema.Struct({
  /** False when no app is attached to this server (a service with no desktop). */
  host: Schema.Boolean,
  enabled: Schema.Boolean,
  supported: Schema.Boolean,
  busy: Schema.Boolean,
});
export type ScreenShareStatus = typeof ScreenShareStatus.Type;

/**
 * 1519: a machine's answer at `SCREEN_SHARE_READINESS_PATH`, to a person's
 * approved device only. `app` is "not_running" when no app of this machine
 * is attached to its server, and "connecting" before the app said where it
 * stands.
 */
export const ScreenShareMachineReadiness = Schema.Struct({
  app: Schema.Literals(["attached", "connecting", "not_running"]),
  supported: Schema.Boolean,
  enabled: Schema.Boolean,
  /** Absent when the app is older than 1519 or not attached. */
  readiness: Schema.optionalKey(ScreenShareReadiness),
});
export type ScreenShareMachineReadiness = typeof ScreenShareMachineReadiness.Type;

/** 1519: a machine's answer at `SCREEN_SHARE_ASK_SETUP_PATH`. */
export const ScreenShareAskSetupResult = Schema.Union([
  Schema.Struct({ asked: Schema.Literal(true) }),
  Schema.Struct({
    asked: Schema.Literal(false),
    /** `too_soon`: this device asked within `SCREEN_SHARE_ASK_SETUP_EVERY_MS`. `old_app`: the app predates asking. */
    reason: Schema.Literals(["too_soon", "not_running", "old_app", "nothing_missing"]),
  }),
]);
export type ScreenShareAskSetupResult = typeof ScreenShareAskSetupResult.Type;

export const ScreenShareDisplay = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  primary: Schema.Boolean,
});
export type ScreenShareDisplay = typeof ScreenShareDisplay.Type;

/** What the machine tells the viewer inside the sealed session. */
export const ScreenShareSessionState = Schema.Union([
  Schema.Struct({ phase: Schema.Literal("waiting_for_approval") }),
  /** First use: a person at the machine allowed it; now the code on its screen is typed here. */
  Schema.Struct({ phase: Schema.Literal("needs_code"), triesLeft: Schema.Int }),
  Schema.Struct({
    phase: Schema.Literal("live"),
    displays: Schema.Array(ScreenShareDisplay),
    displayId: Schema.String,
    /** Epoch milliseconds at which the machine will end the session. */
    endsAt: Schema.Number,
    /** 1519: what this machine supports beyond slice 1. A slice-1 viewer ignores it. */
    features: Schema.optionalKey(Schema.Array(Schema.String)),
    /**
     * `control_status` only: why this machine cannot be controlled right now
     * (`ScreenShareControlBlock`, or a reason a newer machine added). Absent
     * when control can be asked for, or while the machine is still checking.
     */
    controlBlocked: Schema.optionalKey(Schema.String),
    /**
     * `control_status` only: what this machine's macOS calls the list that
     * gives the app control (`ScreenShareControlList`). Absent from an older machine.
     */
    controlList: Schema.optionalKey(Schema.String),
    /**
     * 1958 `lock_screen`, only to a viewer that opted in, only while this Mac
     * reads locked: its own lock screen can be worked from this viewer.
     * `state` is a plain string so a later value never ends a session; today
     * `locked`, `unlocking`, `still_locked` or `paused`, and a viewer reads any
     * other as `locked`. `picture`: the frames show the lock screen; without
     * it the viewer draws none. `pausedUntil`: epoch milliseconds, with `paused`.
     */
    lockScreen: Schema.optionalKey(
      Schema.Struct({
        state: Schema.String,
        picture: Schema.Boolean,
        pausedUntil: Schema.optionalKey(Schema.Number),
      }),
    ),
    /**
     * 1958 `lock_screen`: `armed` when this session unlocked the Mac and ending
     * it locks the Mac again (the viewer offers to leave it unlocked);
     * `failed` when a re-lock was tried and the Mac still read unlocked.
     */
    relock: Schema.optionalKey(Schema.Literals(["armed", "failed"])),
  }),
  Schema.Struct({ phase: Schema.Literal("locked") }),
  Schema.Struct({ phase: Schema.Literal("ended"), reason: ScreenShareEndReason }),
]);
export type ScreenShareSessionState = typeof ScreenShareSessionState.Type;

export const ScreenShareFrameHeader = Schema.Struct({
  seq: Schema.Int,
  displayId: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
  /** The pointer in frame pixels, when it is on this display. */
  pointer: Schema.optionalKey(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
  /**
   * 1519, only to a viewer that sent a viewport: how the last frames went, on
   * the machine's own clock. `confirmMs` is from the start of the previous
   * frame's capture to its "frame received".
   */
  stats: Schema.optionalKey(
    Schema.Struct({
      confirmMs: Schema.optionalKey(Schema.Number),
      grabMs: Schema.Number,
      /** Resizing and comparing with the frame sent last, between the look and the encode. */
      prepMs: Schema.optionalKey(Schema.Number),
      encodeMs: Schema.Number,
      quality: Schema.Number,
      /** The last input record (`n`) the machine had read when this frame's look began. */
      input: Schema.optionalKey(Schema.Int),
    }),
  ),
});
export type ScreenShareFrameHeader = typeof ScreenShareFrameHeader.Type;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** A frame record's body: a 4-byte header length, the header as JSON, then the JPEG. */
export const encodeScreenShareFrame = (
  header: ScreenShareFrameHeader,
  jpeg: Uint8Array,
): Uint8Array<ArrayBuffer> => {
  const head = encoder.encode(JSON.stringify(header));
  const out = new Uint8Array(4 + head.length + jpeg.length);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  out.set(jpeg, 4 + head.length);
  return out;
};

const decodeFrameHeader = Schema.decodeUnknownSync(ScreenShareFrameHeader);

/** Throws on anything that is not a frame body. */
export const decodeScreenShareFrame = (
  body: Uint8Array,
): { readonly header: ScreenShareFrameHeader; readonly jpeg: Uint8Array } => {
  if (body.length < 4) throw new Error("Not a frame.");
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0);
  if (length > 4096 || 4 + length > body.length) throw new Error("Not a frame.");
  const header = decodeFrameHeader(JSON.parse(decoder.decode(body.subarray(4, 4 + length))));
  return { header, jpeg: body.subarray(4 + length) };
};

/**
 * 1958: an `unlock` record's body. Byte 0 is the password's UTF-8 length, the
 * bytes follow, the rest is zeros. Encoded straight into the record, so no
 * other copy of the bytes is made; the caller zeroes the record once it is
 * sealed. `empty` and `too_long` leave nothing behind.
 */
export const packScreenShareUnlock = (
  value: string,
): Uint8Array<ArrayBuffer> | "empty" | "too_long" => {
  const out = new Uint8Array(SCREEN_SHARE_UNLOCK_RECORD_BYTES);
  const { read, written } = encoder.encodeInto(value, out.subarray(1));
  if (written === 0 || read < value.length || written > SCREEN_SHARE_UNLOCK_MAX_BYTES) {
    out.fill(0);
    return value.length === 0 ? "empty" : "too_long";
  }
  out[0] = written;
  return out;
};

/**
 * 1958, on the machine: `body` itself when it is a well-formed `unlock` body
 * (`SCREEN_SHARE_UNLOCK_RECORD_BYTES` long, a length of 1 to
 * `SCREEN_SHARE_UNLOCK_MAX_BYTES`, zeros after the password), else null. Never
 * a copy, so zeroing `body` also zeroes what this returned.
 */
export const readScreenShareUnlock = (body: Uint8Array): Uint8Array | null => {
  if (body.length !== SCREEN_SHARE_UNLOCK_RECORD_BYTES) return null;
  const length = body[0]!;
  if (length < 1 || length > SCREEN_SHARE_UNLOCK_MAX_BYTES) return null;
  for (let i = 1 + length; i < body.length; i += 1) if (body[i] !== 0) return null;
  return body;
};

/** One wire message: the type byte, then the body. */
export const encodeScreenShareWire = (type: number, body: Uint8Array): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(1 + body.length);
  out[0] = type;
  out.set(body, 1);
  return out;
};

/** A hello, challenge or proof: the type byte, then the message as UTF-8 JSON. */
export const encodeScreenShareWireJson = (type: number, value: unknown): Uint8Array<ArrayBuffer> =>
  encodeScreenShareWire(type, encoder.encode(JSON.stringify(value)));

/** The type byte and the body of a wire message; null for an empty one. */
export const decodeScreenShareWire = (
  message: Uint8Array,
): { readonly type: number; readonly body: Uint8Array } | null =>
  message.length === 0 ? null : { type: message[0]!, body: message.subarray(1) };

/** A body that is one JSON object, or null for anything else. */
export const decodeScreenShareJson = (body: Uint8Array): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(decoder.decode(body));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isScreenShareSessionId = (value: string): boolean => SESSION_ID.test(value);

/** On the host socket every binary message starts with the 36-character session id. */
export const encodeScreenShareHostFrame = (
  sid: string,
  payload: Uint8Array,
): Uint8Array<ArrayBuffer> => {
  if (!isScreenShareSessionId(sid)) throw new Error("Bad session id.");
  const out = new Uint8Array(36 + payload.length);
  out.set(encoder.encode(sid), 0);
  out.set(payload, 36);
  return out;
};

export const decodeScreenShareHostFrame = (
  message: Uint8Array,
): { readonly sid: string; readonly payload: Uint8Array } | null => {
  if (message.length < 37) return null;
  let sid: string;
  try {
    sid = decoder.decode(message.subarray(0, 36));
  } catch {
    return null;
  }
  return isScreenShareSessionId(sid) ? { sid, payload: message.subarray(36) } : null;
};

// ---------------------------------------------------------------------------
// What the machine's own app shows in its settings (through the desktop bridge only).

export const ScreenShareGrant = Schema.Struct({
  thumbprint: Schema.String,
  label: Schema.String,
  shortId: Schema.String,
  grantedAt: Schema.String,
  lastUsedAt: Schema.String,
  /** The machine the device was linked to when it last opened. An older app ignores it. */
  machine: Schema.optionalKey(ScreenShareViewerMachine),
});
export type ScreenShareGrant = typeof ScreenShareGrant.Type;

export const ScreenShareAuditOutcome = Schema.Literals([
  "allowed_once",
  "allowed_always",
  "allowed_by_grant",
  "refused",
]);
export type ScreenShareAuditOutcome = typeof ScreenShareAuditOutcome.Type;

/**
 * 1958: what happened at this Mac's lock screen. Kinds and times only: never
 * the password, its length or how it was typed.
 */
export const ScreenShareAuditLockEvent = Schema.Literals([
  "unlock_tried",
  "unlock_ok",
  "unlock_failed",
  "relocked",
  "relock_failed",
  "unlock_grant_added",
  "unlock_grant_removed",
]);
export type ScreenShareAuditLockEvent = typeof ScreenShareAuditLockEvent.Type;

/** Distinguishes a grant change made in Settings from an entry for a live session. */
export const SCREEN_SHARE_UNLOCK_GRANT_ID_PREFIX = "unlock-grant-";

export const ScreenShareAuditEntry = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  label: Schema.String,
  shortId: Schema.String,
  /** The machine the device was linked to in this session. An older app ignores it. */
  machine: Schema.optionalKey(ScreenShareViewerMachine),
  mode: Schema.Literal("view"),
  outcome: ScreenShareAuditOutcome,
  startedAt: Schema.optionalKey(Schema.String),
  endedAt: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(ScreenShareEndReason),
  frames: Schema.optionalKey(Schema.Int),
  /**
   * 1519: the device controlled the screen in this session. An optional key,
   * so an older app that opens the list ignores it; `mode` stays "view".
   */
  control: Schema.optionalKey(
    Schema.Struct({
      outcome: ScreenShareAuditOutcome,
      startedAt: Schema.optionalKey(Schema.String),
      endedAt: Schema.optionalKey(Schema.String),
    }),
  ),
  /**
   * 1958: the lock-screen events of this session, in order. A grant change
   * outside a session gets an entry of its own with one event here. An optional
   * key with no new outcome, so an older app that opens the list ignores it.
   */
  lock: Schema.optionalKey(
    Schema.Array(Schema.Struct({ event: ScreenShareAuditLockEvent, at: Schema.String })),
  ),
});
export type ScreenShareAuditEntry = typeof ScreenShareAuditEntry.Type;

/** How this app's link to its own server stands; `refused` and `replaced` mean another program holds it. */
export const ScreenShareHostLink = Schema.Literals([
  "connecting",
  "attached",
  "refused",
  "replaced",
]);
export type ScreenShareHostLink = typeof ScreenShareHostLink.Type;

/**
 * 1958: a device that may also type this Mac's login password at its lock
 * screen. It holds only beside a control grant for the same device, which
 * gives its name.
 */
export const ScreenShareUnlockGrant = Schema.Struct({
  thumbprint: Schema.String,
  grantedAt: Schema.String,
  lastUsedAt: Schema.String,
});
export type ScreenShareUnlockGrant = typeof ScreenShareUnlockGrant.Type;

export const ScreenShareLocalState = Schema.Struct({
  supported: Schema.Boolean,
  enabled: Schema.Boolean,
  link: ScreenShareHostLink,
  /** macOS Screen Recording for the app: without it nothing can be shown. */
  screenRecording: Schema.Boolean,
  /**
   * 1519: allowed in macOS since the app started, but not in effect until it
   * is quit and reopened (macOS applies a new Screen Recording grant only then).
   */
  screenRecordingPending: Schema.optionalKey(Schema.Boolean),
  /** False when the store could not be read; sharing is then off until it is turned on again. */
  storeHealthy: Schema.Boolean,
  /** False while a change could not be written: a choice may not have been kept. */
  storeWritable: Schema.Boolean,
  grants: Schema.Array(ScreenShareGrant),
  /** 1519: devices that may also control this screen with nobody here. */
  controlGrants: Schema.optionalKey(Schema.Array(ScreenShareGrant)),
  /** 1958: devices among `controlGrants` that may also unlock this Mac (Can unlock). */
  unlockGrants: Schema.optionalKey(Schema.Array(ScreenShareUnlockGrant)),
  /**
   * 1519: whether a device could control this screen now. Null when it could;
   * otherwise why not (`ScreenShareControlBlock`). Absent before the first check.
   */
  controlBlocked: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** 1519: what this Mac's macOS calls that list (`ScreenShareControlList`). */
  controlList: Schema.optionalKey(Schema.String),
  /** 1519: control was allowed on another version of the app and is refused now (`ScreenShareReadiness`). */
  controlWasAllowed: Schema.optionalKey(Schema.Boolean),
  audit: Schema.Array(ScreenShareAuditEntry),
  active: Schema.NullOr(
    Schema.Struct({
      label: Schema.String,
      shortId: Schema.String,
      machine: Schema.optionalKey(ScreenShareViewerMachine),
      startedAt: Schema.String,
      /** 1519: the device controls the screen right now. */
      controlling: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type ScreenShareLocalState = typeof ScreenShareLocalState.Type;

/** A view of another machine starting in one of this app's windows (1519). */
export const ScreenShareViewStart = Schema.Struct({
  /** Chosen by the page, one per view: starting or ending it twice changes nothing. */
  token: Schema.String,
  environmentId: Schema.String,
  /** 1519: the picture setting the view starts with, for the receipt the app keeps from the start. */
  picture: Schema.optionalKey(ScreenSharePicture),
});
export type ScreenShareViewStart = typeof ScreenShareViewStart.Type;

/** Where a view's records travel: the hosted Connect relay, the local network, a tailnet, or this machine. */
export const ScreenShareRoute = Schema.Literals([
  "relay",
  "lan",
  "tailnet",
  "loopback",
  "public",
  "unknown",
]);
export type ScreenShareRoute = typeof ScreenShareRoute.Type;

/** Middle and slow end of a set of times, in milliseconds. */
export const ScreenShareTimes = Schema.Struct({
  p50: Schema.Number,
  p95: Schema.Number,
  count: Schema.Int,
});
export type ScreenShareTimes = typeof ScreenShareTimes.Type;

export const ScreenShareViewerAnnounce = Schema.Struct({
  outcome: Schema.Literals(["linked", "unlinked", "skipped", "failed", "timed_out"]),
  step: Schema.Literals(["primary", "windowKey", "sign", "deliver"]),
});
export type ScreenShareViewerAnnounce = typeof ScreenShareViewerAnnounce.Type;

/**
 * 1519: what one view measured, written on the viewing machine when the view
 * ends (`logs/screen-share-sessions.ndjson`). Numbers and states only: no
 * picture, no typed keys, no names. `confirm` is the machine's capture start to
 * the viewer's "received", on the machine's clock; `input` is a sent input
 * record to the first frame drawn that the machine looked at after reading it,
 * on this device's clock.
 */
export const ScreenShareViewReceipt = Schema.Struct({
  announce: Schema.optionalKey(ScreenShareViewerAnnounce),
  v: Schema.Literal(1),
  route: ScreenShareRoute,
  /** The picture setting, and whether the machine sent stats (1519 or later). */
  picture: ScreenSharePicture,
  seconds: Schema.Number,
  frames: Schema.Int,
  fps: Schema.Number,
  width: Schema.optionalKey(Schema.Int),
  height: Schema.optionalKey(Schema.Int),
  kilobytes: Schema.optionalKey(ScreenShareTimes),
  confirm: Schema.optionalKey(ScreenShareTimes),
  grab: Schema.optionalKey(ScreenShareTimes),
  prep: Schema.optionalKey(ScreenShareTimes),
  encode: Schema.optionalKey(ScreenShareTimes),
  draw: Schema.optionalKey(ScreenShareTimes),
  input: Schema.optionalKey(ScreenShareTimes),
  controlled: Schema.Boolean,
  keys: Schema.Int,
  /** Keys pressed while the machine said typing was off, by its reason. */
  keysBlocked: Schema.Struct({
    secure_input: Schema.optionalKey(Schema.Int),
    system_prompt: Schema.optionalKey(Schema.Int),
    browser: Schema.optionalKey(Schema.Int),
    locked: Schema.optionalKey(Schema.Int),
  }),
});
export type ScreenShareViewReceipt = typeof ScreenShareViewReceipt.Type;

/**
 * `elsewhere`: another window already shows that machine and was brought forward. `busy`: Persi
 * Hands is capturing this screen, so no other machine's picture opens on it (1884).
 */
export const ScreenShareViewStartResult = Schema.Literals(["ok", "elsewhere", "invalid", "busy"]);
export type ScreenShareViewStartResult = typeof ScreenShareViewStartResult.Type;

export const ScreenShareOpenViewer = Schema.Struct({
  environmentId: Schema.String,
  /** The machine's name as its card shows it; the window is titled after it. */
  name: Schema.String,
});
export type ScreenShareOpenViewer = typeof ScreenShareOpenViewer.Type;

/** `busy`: Ask Persi is capturing this screen, so no viewer window opens (1884). */
export const ScreenShareOpenViewerResult = Schema.Literals([
  "opened",
  "focused",
  "invalid",
  "limit",
  "failed",
  "busy",
]);
export type ScreenShareOpenViewerResult = typeof ScreenShareOpenViewerResult.Type;

/** What the capture helper tells the focused picture: a key, or a change of capture. */
export type ScreenCaptureKeyMessage =
  | {
      readonly t: "armed";
      /** The capture reads this Mac's keyboard (1519 follow-up). Absent from an older helper. */
      readonly sampling?: true;
    }
  | { readonly t: "disarmed" | "escape" | "toggle" | "reset" | "needsAccess" }
  | {
      readonly t: "key";
      readonly code: string;
      readonly down: boolean;
      readonly repeat: boolean;
      readonly caps: boolean;
      /**
       * On a Command key-up only: the keys other than modifiers that this Mac's keyboard says are
       * down now. Absent from an older helper.
       */
      readonly held?: ReadonlyArray<string>;
    };

/**
 * What the app's own window may ask its main process about screen sharing on
 * this machine. It reaches only the machine the app runs on: a window showing
 * another machine has no way to that machine's switch.
 */
export interface ScreenShareBridge {
  readonly captureKeys?: (lease: {
    token: string;
    focus: string;
    on: boolean;
    heartbeat: number;
  }) => Promise<void>;
  readonly onCaptureKey?: (
    listener: (focus: string, message: ScreenCaptureKeyMessage) => void,
  ) => () => void;
  readonly getState: () => Promise<ScreenShareLocalState>;
  /** Turning on asks the system for Touch ID or the password; the answer says what is true afterwards. */
  readonly setEnabled: (enabled: boolean) => Promise<ScreenShareLocalState>;
  readonly removeGrant: (thumbprint: string) => Promise<ScreenShareLocalState>;
  /**
   * 1958: Can unlock for one device with a control grant. Turning on asks the
   * system for Touch ID or the password; turning off asks nothing. The answer
   * says what is true afterwards. Absent on builds before 1958.
   */
  readonly setUnlock?: (thumbprint: string, on: boolean) => Promise<ScreenShareLocalState>;
  /**
   * This window starts showing another machine's screen, so computer use here
   * holds off until every view has ended. Absent on builds before 1519.
   */
  readonly beginView?: (input: ScreenShareViewStart) => Promise<ScreenShareViewStartResult>;
  /** 1519: `receipt` is what the view measured; the app writes it to its logs. */
  readonly endView?: (token: string, receipt?: ScreenShareViewReceipt) => Promise<void>;
  /**
   * 1519: what the view has measured so far. The app keeps the latest one and
   * writes it if the view goes away without `endView` (a window closing first).
   */
  readonly noteView?: (token: string, receipt: ScreenShareViewReceipt) => Promise<void>;
  /** Opens the machine's screen in a window of its own, or brings forward the one that shows it. */
  readonly openViewer?: (input: ScreenShareOpenViewer) => Promise<ScreenShareOpenViewerResult>;
  /**
   * 1519: keys go to the machine being controlled (`true`) or stay here. While they go there,
   * this window's menu shortcuts (Cmd+Q, Cmd+W, Cmd+H, Cmd+M) do nothing here and reach it.
   */
  readonly keysToMachine?: (on: boolean) => Promise<void>;
}
