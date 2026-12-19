/**
 * The rules of controlling this machine's screen from another device (1519),
 * with no Electron and no helper in them: which records are well formed, how
 * many a second are read, where a pointer lands on this machine's display, and
 * which keys and buttons are held so they can be let go.
 *
 * The helper (`native/screen-control/main.swift`) checks whether this machine is
 * locked itself, right before each event it posts; nothing else stops input (D-17).
 */
import {
  SCREEN_CONTROL_LOCK,
  SCREEN_SHARE_INPUT_MAX_EVENTS,
  SCREEN_SHARE_KEY_CODES_3,
  SCREEN_SHARE_INPUT_PER_SECOND,
  type ScreenShareAction,
  type ScreenShareActionResult,
  type ScreenShareApp,
  type ScreenShareGesturePhase,
  type ScreenShareInputEvent,
  type ScreenShareInputRecord,
  type ScreenShareInputSource,
  type UnlockReason,
} from "@specweave-studio/contracts";

import { parseHelperActionDone, parseHelperApps } from "./screenShareActions.logic.ts";
import { parseHelperInputSource, parseTextEvent } from "./screenShareText.logic.ts";
import { parseTyping } from "./screenShareTyping.logic.ts";

/** Physical keys the helper can press; the same list is the helper's key table (a test compares them). */
export const CONTROL_KEY_CODES: ReadonlySet<string> = SCREEN_SHARE_KEY_CODES_3;

/** Keys that change other keys. Letting go of Command lets go of every other key still held. */
export const CONTROL_MODIFIER_CODES: ReadonlySet<string> = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
  "Fn",
]);

/**
 * What else is let go with a Command key let go (`keys2`): macOS sends no key-up for a key
 * pressed with Command held (Cmd+C), so it would stay held on the machine. Every held key that
 * is not a modifier is let go with it, here as in the helper.
 */
export const keysLetGoWithCommand = (code: string, held: Iterable<string>): Array<string> =>
  code === "MetaLeft" || code === "MetaRight"
    ? [...held].filter((key) => !CONTROL_MODIFIER_CODES.has(key))
    : [];

export interface DisplayBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An event as the helper takes it: global display points. */
export type HelperEvent =
  /** `push`: the pointer went past the display's bottom edge; posted as a push (an auto-hidden Dock shows). */
  | { readonly t: "move"; readonly x: number; readonly y: number; readonly push?: true }
  | {
      readonly t: "button";
      readonly button: "left" | "right" | "middle";
      readonly down: boolean;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly t: "scroll";
      readonly dx: number;
      readonly dy: number;
      readonly x: number;
      readonly y: number;
      /** `line`: notched wheel steps. Absent: pixels. */
      readonly unit?: "line";
      /** A trackpad scroll's phase; absent for a wheel. */
      readonly phase?: ScreenShareGesturePhase;
    }
  | {
      readonly t: "key";
      readonly code: string;
      readonly down: boolean;
      readonly repeat?: true;
      readonly caps?: boolean;
      /** A Command key-up that lets go of nothing else (`held_keys`). */
      readonly keepPressed?: true;
    }
  | {
      readonly t: "zoom";
      readonly phase: ScreenShareGesturePhase;
      readonly scale: number;
      readonly x: number;
      readonly y: number;
    }
  /** 1519 `text`: characters, posted with no key code (`screenShareText.logic.ts`). */
  | { readonly t: "text"; readonly text: string };

const SCROLL_MAX = 10_000;
/** A pointer a hair outside the picture (a drag past its edge) lands on the edge. */
const EDGE_SLACK = 0.05;

const isFraction = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= -EDGE_SLACK &&
  value <= 1 + EDGE_SLACK;
const isScroll = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= SCROLL_MAX;
/** Notched wheel steps in one event: a fast spin is a few dozen. */
const LINE_MAX = 100;
/** One pinch event's change in size: Chromium's biggest step is well under this. */
const ZOOM_MAX = 1;
const isPhase = (value: unknown): value is ScreenShareGesturePhase =>
  value === "begin" || value === "change" || value === "end";

const parseEvent = (value: unknown): ScreenShareInputEvent | null => {
  if (typeof value !== "object" || value === null) return null;
  const event = value as Record<string, unknown>;
  switch (event.t) {
    case "move":
      return isFraction(event.x) && isFraction(event.y)
        ? { t: "move", x: event.x, y: event.y }
        : null;
    case "button":
      return (event.button === "left" || event.button === "right" || event.button === "middle") &&
        typeof event.down === "boolean" &&
        isFraction(event.x) &&
        isFraction(event.y)
        ? { t: "button", button: event.button, down: event.down, x: event.x, y: event.y }
        : null;
    case "scroll": {
      if (
        !isScroll(event.dx) ||
        !isScroll(event.dy) ||
        !isFraction(event.x) ||
        !isFraction(event.y)
      )
        return null;
      if (event.unit !== undefined && event.unit !== "line") return null;
      if (event.phase !== undefined && !isPhase(event.phase)) return null;
      // Steps are whole, and a wheel has no phase.
      if (
        event.unit === "line" &&
        (event.phase !== undefined ||
          !Number.isInteger(event.dx) ||
          !Number.isInteger(event.dy) ||
          Math.abs(event.dx) > LINE_MAX ||
          Math.abs(event.dy) > LINE_MAX)
      )
        return null;
      return {
        t: "scroll",
        dx: event.dx,
        dy: event.dy,
        x: event.x,
        y: event.y,
        ...(event.unit === "line" ? { unit: "line" as const } : {}),
        ...(event.phase === undefined ? {} : { phase: event.phase }),
      };
    }
    case "zoom":
      return isPhase(event.phase) &&
        typeof event.scale === "number" &&
        Number.isFinite(event.scale) &&
        Math.abs(event.scale) <= ZOOM_MAX &&
        isFraction(event.x) &&
        isFraction(event.y)
        ? { t: "zoom", phase: event.phase, scale: event.scale, x: event.x, y: event.y }
        : null;
    case "key":
      if (
        typeof event.code !== "string" ||
        !CONTROL_KEY_CODES.has(event.code) ||
        typeof event.down !== "boolean" ||
        (event.repeat !== undefined && event.repeat !== true) ||
        (event.caps !== undefined && typeof event.caps !== "boolean") ||
        (event.keepPressed !== undefined && event.keepPressed !== true)
      )
        return null;
      return {
        t: "key",
        code: event.code,
        down: event.down,
        ...(event.repeat === true ? { repeat: true as const } : {}),
        ...(typeof event.caps === "boolean" ? { caps: event.caps } : {}),
        // Only a Command key-up keeps anything; elsewhere it means nothing and is not passed on.
        ...(event.keepPressed === true &&
        !event.down &&
        (event.code === "MetaLeft" || event.code === "MetaRight")
          ? { keepPressed: true as const }
          : {}),
      };
    case "text":
      return parseTextEvent(event);
    default:
      return null;
  }
};

/** A whole input record, or null when any part of it is not what a viewer sends. */
export const parseInputRecord = (value: unknown): ScreenShareInputRecord | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.displayId !== "string" || record.displayId.length > 128) return null;
  if (!Array.isArray(record.events) || record.events.length > SCREEN_SHARE_INPUT_MAX_EVENTS)
    return null;
  const events: Array<ScreenShareInputEvent> = [];
  for (const raw of record.events) {
    const event = parseEvent(raw);
    if (event === null) return null;
    events.push(event);
  }
  // 1519: the record's number; anything but a positive whole number is not a number here.
  const n = record.n;
  // 1519 `text`: a "Type text…" record's run and place; anything else there is not a viewer's.
  const typing = parseTyping(record.typing);
  if (typing === null) return null;
  return {
    displayId: record.displayId,
    events,
    ...(typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? { n } : {}),
    ...(typing === undefined ? {} : { typing }),
  };
};

/** True when another input record may be read now; `times` is the session's own list. */
export const takeInputTurn = (times: Array<number>, now: number): boolean => {
  while (times.length > 0 && now - times[0]! >= 1_000) times.shift();
  if (times.length >= SCREEN_SHARE_INPUT_PER_SECOND) return false;
  times.push(now);
  return true;
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** A place on the frame, as fractions, on the display in global points. */
export const toDisplayPoint = (
  bounds: DisplayBounds,
  x: number,
  y: number,
): { readonly x: number; readonly y: number } => ({
  // The last point is width - 1 of a point inside, never the next display's first.
  x: bounds.x + Math.min(clamp01(x) * bounds.width, bounds.width - 1),
  y: bounds.y + Math.min(clamp01(y) * bounds.height, bounds.height - 1),
});

export const toHelperEvents = (
  bounds: DisplayBounds,
  events: ReadonlyArray<ScreenShareInputEvent>,
): Array<HelperEvent> =>
  events.map((event): HelperEvent => {
    if (event.t === "key" || event.t === "text") return event;
    const point = toDisplayPoint(bounds, event.x, event.y);
    if (event.t === "move")
      return event.y > 1 ? { t: "move", ...point, push: true } : { t: "move", ...point };
    if (event.t === "button")
      return { t: "button", button: event.button, down: event.down, ...point };
    if (event.t === "zoom") return { t: "zoom", phase: event.phase, scale: event.scale, ...point };
    return {
      t: "scroll",
      dx: event.dx,
      dy: event.dy,
      ...point,
      ...(event.unit === undefined ? {} : { unit: event.unit }),
      ...(event.phase === undefined ? {} : { phase: event.phase }),
    };
  });

/**
 * The keys and buttons a viewer pressed and has not let go, as this machine
 * forwarded them. Kept here as well as in the helper, so they can be let go
 * when the helper is gone.
 */
export class HeldInput {
  private readonly keys = new Set<string>();
  private readonly buttons = new Set<"left" | "right" | "middle">();

  /**
   * What the helper was sent. A key pressed with Command stays here after Command is let go,
   * though the helper lets go of it then: it is a rescue target until a release is answered,
   * so a helper that dies before posting that key-up never leaves it down. Only the viewer can
   * tell a hold from a missed key-up, so nothing held is let go here while records keep coming.
   */
  note(events: ReadonlyArray<HelperEvent>): void {
    for (const event of events) {
      if (event.t === "key") {
        if (event.down) this.keys.add(event.code);
        else this.keys.delete(event.code);
      } else if (event.t === "button") {
        if (event.down) this.buttons.add(event.button);
        else this.buttons.delete(event.button);
      }
    }
  }

  get any(): boolean {
    return this.keys.size > 0 || this.buttons.size > 0;
  }

  /** Of these events, only those that let go of a key or button held here, in order. */
  releasesIn(events: ReadonlyArray<HelperEvent>): Array<HelperEvent> {
    return events.filter(
      (event) =>
        (event.t === "key" && !event.down && this.keys.has(event.code)) ||
        (event.t === "button" && !event.down && this.buttons.has(event.button)),
    );
  }

  /** What is held, then nothing. */
  take(): { readonly keys: ReadonlyArray<string>; readonly buttons: ReadonlyArray<string> } {
    const held = { keys: [...this.keys], buttons: [...this.buttons] };
    this.keys.clear();
    this.buttons.clear();
    return held;
  }
}

/**
 * The keys of the shortcut each named action presses, as `actionChord` in
 * `native/screen-control/Actions.swift` lists them (a test compares the two). A helper that dies
 * between such a shortcut's key-down and key-up leaves the key down, so these are rescue targets
 * until the helper has acknowledged the action.
 */
export const ACTION_CHORD_KEYS: Readonly<Record<string, ReadonlyArray<string>>> = {
  show_dock: ["ControlLeft", "F3"],
  spotlight: ["MetaLeft", "Space"],
  show_desktop: ["F11"],
  previous_app: ["MetaLeft", "Tab"],
  force_quit: ["MetaLeft", "AltLeft", "Escape"],
  lock: ["ControlLeft", "MetaLeft", "KeyQ"],
  screenshot: ["MetaLeft", "ShiftLeft", "Digit5"],
  menu_bar: ["ControlLeft", "F2"],
  send_escape_combo: ["ControlLeft", "AltLeft", "Escape"],
  next_window: ["MetaLeft", "Backquote"],
  previous_window: ["MetaLeft", "ShiftLeft", "Backquote"],
  app_windows: ["ControlLeft", "ArrowDown"],
};

/** The key a `text` event is posted on: the helper posts its characters on virtual key 0 (`postText`). */
export const TEXT_EVENT_KEY = "KeyA";

/**
 * 1958: every key an Unlock run can post. The unlock line carries no number (it is a fixed 534
 * bytes) and the host never learns which characters it types, so while a run is going every key
 * it could hold is a rescue target: Backspace, Return, each key of the layout, Shift and Option.
 */
export const UNLOCK_RESCUE_KEYS: ReadonlyArray<string> = [
  ...new Set([
    ...[...CONTROL_KEY_CODES].filter((code) => !CONTROL_MODIFIER_CODES.has(code)),
    "ShiftLeft",
    "ShiftRight",
    "AltLeft",
    "AltRight",
    TEXT_EVENT_KEY,
  ]),
];

/** 1958: a re-lock posts the lock shortcut, as the `lock` action does. */
export const RELOCK_RESCUE_KEYS: ReadonlyArray<string> = ACTION_CHORD_KEYS.lock ?? [];

/** Lines kept for rescue at most; past that the oldest is folded into the held set, which only grows. */
const RESCUE_PENDING_MAX = 4_096;

interface Targets {
  readonly keys: Set<string>;
  readonly buttons: Set<string>;
}

/**
 * 1519 security review (v1.1.12): what a helper that dies now could leave pressed. Each line that
 * can press something is numbered (`a`) and kept until the helper says it handled that line
 * (`handled`); only then do its edges count. A key-up written but not yet handled is
 * still a rescue target, and so is every key of a shortcut or a typed character not yet handled.
 * It may name more than is down (a key Command already let go of); it never names less.
 */
export class HelperRescue {
  private next = 0;
  private readonly held: Targets = { keys: new Set(), buttons: new Set() };
  private pending: Array<{
    readonly seq: number;
    readonly touched: Targets;
    readonly settle: (held: Targets) => void;
  }> = [];
  /** 1958: lines with no number (unlock, relock), each a target until the helper answered it. */
  private readonly unnumbered = new Set<ReadonlyArray<string>>();

  private add(touched: Targets, settle: (held: Targets) => void): number {
    this.next += 1;
    this.pending.push({ seq: this.next, touched, settle });
    while (this.pending.length > RESCUE_PENDING_MAX) {
      const oldest = this.pending.shift()!;
      for (const key of oldest.touched.keys) this.held.keys.add(key);
      for (const button of oldest.touched.buttons) this.held.buttons.add(button);
    }
    return this.next;
  }

  /** An input line about to be written; its number. */
  input(events: ReadonlyArray<HelperEvent>): number {
    const touched: Targets = { keys: new Set(), buttons: new Set() };
    for (const event of events) {
      if (event.t === "key") touched.keys.add(event.code);
      else if (event.t === "button") touched.buttons.add(event.button);
      else if (event.t === "text") touched.keys.add(TEXT_EVENT_KEY);
    }
    return this.add(touched, (held) => {
      for (const event of events) {
        if (event.t === "key") {
          if (event.down) held.keys.add(event.code);
          else held.keys.delete(event.code);
        } else if (event.t === "button") {
          if (event.down) held.buttons.add(event.button);
          else held.buttons.delete(event.button);
        }
      }
    });
  }

  /** A named action about to be written: its shortcut goes down and up inside the helper. */
  action(name: string): number {
    return this.add({ keys: new Set(ACTION_CHORD_KEYS[name] ?? []), buttons: new Set() }, () => {});
  }

  /** A release about to be written: once handled, what it names is up. */
  release(held: {
    readonly keys: ReadonlyArray<string>;
    readonly buttons: ReadonlyArray<string>;
  }): number {
    return this.add({ keys: new Set(held.keys), buttons: new Set(held.buttons) }, (state) => {
      for (const key of held.keys) state.keys.delete(key);
      for (const button of held.buttons) state.buttons.delete(button);
    });
  }

  /**
   * The helper handled line `through`. It answers every line it handles, in order, so an earlier
   * line still waiting here was dropped by its queue and posted nothing: a key-up in it never went,
   * so what it names stays a target. Only the answered line's own edges count.
   */
  handled(through: number): void {
    while (this.pending.length > 0 && this.pending[0]!.seq <= through) {
      const line = this.pending.shift()!;
      if (line.seq === through) line.settle(this.held);
      else {
        for (const key of line.touched.keys) this.held.keys.add(key);
        for (const button of line.touched.buttons) this.held.buttons.add(button);
      }
    }
  }

  /**
   * 1958: a line with no number that presses `keys` and lets go of them before its answer (an
   * unlock run, a re-lock). They stay targets until `answered` is called; a helper that dies or
   * never answers leaves them targets.
   */
  pressing(keys: ReadonlyArray<string>): { readonly answered: () => void } {
    const span = [...keys];
    this.unnumbered.add(span);
    return { answered: () => this.unnumbered.delete(span) };
  }

  /** What a fresh helper lets go of if this one is gone now. */
  targets(): { readonly keys: Array<string>; readonly buttons: Array<string> } {
    const keys = new Set(this.held.keys);
    const buttons = new Set(this.held.buttons);
    for (const span of this.unnumbered) for (const key of span) keys.add(key);
    for (const line of this.pending) {
      for (const key of line.touched.keys) keys.add(key);
      for (const button of line.touched.buttons) buttons.add(button);
    }
    return { keys: [...keys], buttons: [...buttons] };
  }
}

/**
 * 1958: the helper's gate as it said it. `lock_screen` is this session's own lock screen (gate 3
 * only); `locked` is a hard lock (or any lock, from an older helper).
 */
export type ScreenControlGate = "locked" | typeof SCREEN_CONTROL_LOCK.gate | null;

/** 1958: how the helper went away. `exitedArmed`: it was to lock this Mac again as it exited. */
export interface ScreenControlExit {
  readonly exitedArmed: boolean;
}

/** 1958: a gate-3 `config` line. Each one is a full statement; the helper reads a missing key as false. */
export interface ScreenControlConfig {
  /** Keys, text, moves and gesture steps pass at this session's own lock screen. */
  readonly lockScreen: boolean;
  /** Button presses and drags pass there too (a lock-screen picture is shown). */
  readonly lockClicks: boolean;
  /** The helper locks this Mac again on stdin EOF, SIGTERM or its idle exit. */
  readonly relockOnExit: boolean;
}

export interface ScreenControlUnlockResult {
  readonly ok: boolean;
  readonly reason?: UnlockReason;
}

/** 1958: the helper's own lock reading. `screenLocked` null: the session could not be read. */
export interface ScreenControlLockState {
  readonly screenLocked: boolean | null;
  readonly lockScreen: boolean;
}

/** One running helper, for one control session. */
export interface ScreenControlLink {
  /**
   * `id`, 1519 `text`: a "Type text…" record. The helper types it whole or stops at its first
   * refused event, and answers `input_done` with the id (`onInputDone`).
   */
  readonly post: (events: ReadonlyArray<HelperEvent>, id?: number) => void;
  /**
   * The viewer is still there (a ping while it holds something): renews the helper's idle
   * deadline, so a long hold does not end control. It says nothing about what is held.
   */
  readonly keep?: () => void;
  /**
   * 1519 `text`: the Mac locked. Every numbered command ("Type text…") the helper has not handled
   * yet is answered refused, with nothing of it posted, even when the Mac is unlocked by then.
   */
  readonly stopTyping?: () => void;
  /**
   * Lets go of everything this helper holds; resolves true once it said so, false after a short
   * wait or when it is gone.
   * `rescue`: a fresh helper letting go of what another one pressed before it went away; only
   * then does it also release the named keys and buttons it never pressed itself.
   */
  readonly release: (
    held: {
      readonly keys: ReadonlyArray<string>;
      readonly buttons: ReadonlyArray<string>;
    },
    /** `waitMs`: how long to wait for the answer (a rescue waits longer). */
    options?: { readonly rescue?: boolean; readonly waitMs?: number },
  ) => Promise<boolean>;
  /** 1519 `actions`: one named action; `apps` also starts the helper telling the open apps. */
  readonly action: (action: ScreenShareAction) => void;
  /** The helper said it runs actions (its ready line); an older one does not. */
  readonly actions?: boolean;
  /** 1519: the helper said it posts `text` events (its ready line); an older one does not. */
  readonly text?: boolean;
  /**
   * 1519 security review: the helper acknowledges each line (`handled`), and this link itself has a
   * fresh helper let go of everything an abnormal exit could have left pressed. The session then
   * starts no rescue of its own.
   */
  readonly rescues?: boolean;
  /** 1958: the helper said gate 3 (its ready line): it knows the lock screen and Unlock. */
  readonly lockScreen: boolean;
  /** 1958: tells a gate-3 helper what may pass at the lock screen; nothing to an older one. */
  readonly configure: (options: ScreenControlConfig) => void;
  /**
   * 1958: types the password in `record` (`SCREEN_SHARE_UNLOCK_RECORD_BYTES`, a length byte, the
   * UTF-8 password, zero padding) at this session's lock screen. `record` is zeroed before this
   * returns, whatever the outcome. One run at a time; a second is answered `busy`.
   */
  readonly unlock: (record: Uint8Array) => Promise<ScreenControlUnlockResult>;
  /** 1958: locks this Mac (the lock shortcut); true once the helper said it did. */
  readonly relock: () => Promise<boolean>;
  /** 1958: the helper will not lock this Mac as it exits; true once it said so. */
  readonly leaveUnlocked: () => Promise<boolean>;
  /** 1958: the helper's own lock reading, or null when it gave none. */
  readonly lockState: () => Promise<ScreenControlLockState | null>;
  /** 1958: renews the helper's idle deadline while nothing is held (a viewer watching an unlocked Mac). */
  readonly keepAlive: () => void;
  /**
   * Ends the helper. Its input is cut off at once, out of band from the lines still queued for it
   * (SIGTERM sets its stop flag off its input queue), and it lets go of anything still held as it
   * exits. Resolves only once it really exited and any rescue after an abnormal exit finished;
   * never on a timer, so a caller that must not hang bounds the wait itself.
   */
  readonly stop: () => Promise<void>;
}

export type ScreenControlStart =
  | { readonly kind: "ok"; readonly link: ScreenControlLink }
  /** The helper runs but macOS has not given the app Accessibility. */
  | { readonly kind: "no_permission"; readonly exited?: Promise<void> }
  /**
   * `exited`, on a failure after the process was spawned (1519 security review round 3): settles
   * once that process really exited. Until then it is waited on like any other helper's exit.
   */
  | { readonly kind: "unavailable"; readonly exited?: Promise<void> };

/** Every `UnlockReason`, so a helper's reason is read only when this app knows it. */
const UNLOCK_REASONS = {
  changed: true,
  not_lock_screen: true,
  busy: true,
  timeout: true,
  malformed: true,
  caps_lock: true,
  still_locked: true,
  stopping: true,
} as const satisfies Record<UnlockReason, true>;

/** What a helper line says, or null when it says nothing the app reads. */
export const parseHelperLine = (
  line: string,
):
  /** `gate`: 3 for gated lock-screen control, 2 for D-17, absent from an older helper. */
  | {
      readonly t: "ready";
      readonly trusted: boolean;
      readonly gate?: number;
      readonly actions?: true;
      readonly text?: true;
      /** The helper acknowledges numbered lines (`handled`). */
      readonly ack?: true;
    }
  | { readonly t: "gate"; readonly blocked: string | null }
  | { readonly t: "handled"; readonly through: number }
  | { readonly t: "released" }
  | { readonly t: "apps"; readonly apps: Array<ScreenShareApp> }
  | { readonly t: "action_done"; readonly result: ScreenShareActionResult }
  | { readonly t: "input_source"; readonly source: ScreenShareInputSource }
  | {
      readonly t: "input_done";
      readonly id: number;
      readonly ok: boolean;
      readonly posted?: number;
    }
  /** 1958: how an Unlock run went. A reason this app does not know is dropped, never echoed. */
  | {
      readonly t: typeof SCREEN_CONTROL_LOCK.unlock;
      readonly ok: boolean;
      readonly reason?: UnlockReason;
    }
  | { readonly t: "relocked"; readonly ok: boolean }
  | { readonly t: "left_unlocked" }
  | {
      readonly t: typeof SCREEN_CONTROL_LOCK.state;
      readonly screenLocked: boolean | null;
      readonly lockScreen: boolean;
    }
  | null => {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const message = value as Record<string, unknown>;
  if (message.t === "ready")
    return {
      t: "ready",
      trusted: message.trusted === true,
      ...(typeof message.gate === "number" && Number.isInteger(message.gate)
        ? { gate: message.gate }
        : {}),
      ...(message.actions === true ? { actions: true as const } : {}),
      ...(message.text === true ? { text: true as const } : {}),
      ...(message.ack === true ? { ack: true as const } : {}),
    };
  if (message.t === "released") return { t: "released" };
  if (message.t === "handled" && Number.isSafeInteger(message.a) && (message.a as number) > 0)
    return { t: "handled", through: message.a as number };
  if (message.t === "apps") {
    const apps = parseHelperApps(message.apps);
    return apps === null ? null : { t: "apps", apps };
  }
  if (message.t === "action_done") {
    const result = parseHelperActionDone(message);
    return result === null ? null : { t: "action_done", result };
  }
  if (message.t === "input_source") {
    const source = parseHelperInputSource(message);
    return source === null ? null : { t: "input_source", source };
  }
  if (
    message.t === "input_done" &&
    Number.isSafeInteger(message.k) &&
    typeof message.ok === "boolean"
  )
    return {
      t: "input_done",
      id: message.k as number,
      ok: message.ok,
      ...(Number.isSafeInteger(message.posted) && (message.posted as number) >= 0
        ? { posted: message.posted as number }
        : {}),
    };
  if (message.t === "gate" && (message.blocked === null || typeof message.blocked === "string"))
    return { t: "gate", blocked: message.blocked };
  if (
    message.t === SCREEN_CONTROL_LOCK.unlock &&
    typeof message.ok === "boolean" &&
    (!message.ok || message.reason === undefined)
  )
    return {
      t: SCREEN_CONTROL_LOCK.unlock,
      ok: message.ok,
      ...(typeof message.reason === "string" && Object.hasOwn(UNLOCK_REASONS, message.reason)
        ? { reason: message.reason as UnlockReason }
        : {}),
    };
  if (message.t === "relocked" && typeof message.ok === "boolean")
    return { t: "relocked", ok: message.ok };
  if (message.t === "left_unlocked") return { t: "left_unlocked" };
  if (
    message.t === SCREEN_CONTROL_LOCK.state &&
    (message.screenLocked === null || typeof message.screenLocked === "boolean") &&
    typeof message.lockScreen === "boolean"
  )
    return {
      t: SCREEN_CONTROL_LOCK.state,
      screenLocked: message.screenLocked,
      lockScreen: message.lockScreen,
    };
  return null;
};

/**
 * Whether a device controls this machine's screen right now. Computer use on
 * this machine holds off while it does, so an agent and a person never move
 * the same pointer.
 */
class ScreenControlled {
  private on = false;
  get active(): boolean {
    return this.on;
  }
  set(on: boolean): void {
    this.on = on;
  }
}
export const screenControlled = new ScreenControlled();
