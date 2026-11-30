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
  SCREEN_SHARE_HELD_SILENCE_MS,
  SCREEN_SHARE_INPUT_MAX_EVENTS,
  SCREEN_SHARE_KEY_CODES_2,
  SCREEN_SHARE_INPUT_PER_SECOND,
  type ScreenShareAction,
  type ScreenShareActionResult,
  type ScreenShareApp,
  type ScreenShareGesturePhase,
  type ScreenShareInputEvent,
  type ScreenShareInputRecord,
} from "@specweave-studio/contracts";

import { parseHelperActionDone, parseHelperApps } from "./screenShareActions.logic.ts";

/** Physical keys the helper can press; the same list is the helper's key table (a test compares them). */
export const CONTROL_KEY_CODES: ReadonlySet<string> = SCREEN_SHARE_KEY_CODES_2;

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
    }
  | {
      readonly t: "zoom";
      readonly phase: ScreenShareGesturePhase;
      readonly scale: number;
      readonly x: number;
      readonly y: number;
    };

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
        (event.caps !== undefined && typeof event.caps !== "boolean")
      )
        return null;
      return {
        t: "key",
        code: event.code,
        down: event.down,
        ...(event.repeat === true ? { repeat: true as const } : {}),
        ...(typeof event.caps === "boolean" ? { caps: event.caps } : {}),
      };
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
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0
    ? { displayId: record.displayId, events, n }
    : { displayId: record.displayId, events };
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
    if (event.t === "key") return event;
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
  /** Each held key, with when it was last pressed, repeated or kept held. */
  private readonly keys = new Map<string, number>();
  private readonly buttons = new Set<"left" | "right" | "middle">();
  /**
   * Whether the viewer's keyboard was seen repeating a held key. Only then does a letter with no
   * repeat for a while mean its key-up was missed: with key repeat off, a long hold sends nothing.
   */
  private repeats = false;

  /**
   * What the helper was sent. A key pressed with Command stays here after Command is let go,
   * though the helper lets go of it then: it is a rescue target until a release is answered,
   * so a helper that dies before posting that key-up never leaves it down.
   */
  note(events: ReadonlyArray<HelperEvent>, now = 0): void {
    for (const event of events) {
      if (event.t === "key") {
        if (event.down && event.repeat === true) this.repeats = true;
        if (event.down) this.keys.set(event.code, now);
        else this.keys.delete(event.code);
      } else if (event.t === "button") {
        if (event.down) this.buttons.add(event.button);
        else this.buttons.delete(event.button);
      }
    }
  }

  /**
   * An empty record from the viewer: what sends nothing while held (a modifier; buttons are
   * kept by any record) stays held. A held letter is kept only by its own repeats.
   */
  keepSilent(now: number): void {
    for (const code of this.keys.keys())
      if (CONTROL_MODIFIER_CODES.has(code)) this.keys.set(code, now);
  }

  /**
   * Keys not pressed, repeated or kept for `ms`: let go of them one by one, the rest stay. A
   * letter whose key-up was missed goes after `ms` though a button or modifier is still held.
   * Only once the keyboard was seen repeating, and at most `max`, so the batch stays in bounds.
   */
  takeStale(now: number, ms: number, max = Number.POSITIVE_INFINITY): Array<string> {
    if (!this.repeats || max <= 0) return [];
    const stale = [...this.keys]
      .filter(([, at]) => now - at >= ms)
      .map(([code]) => code)
      .slice(0, max);
    for (const code of stale) this.keys.delete(code);
    return stale;
  }

  /**
   * Key-ups for the letters whose key-up was missed (no press or repeat for
   * SCREEN_SHARE_HELD_SILENCE_MS on a keyboard seen repeating), at most `room` of them: the helper
   * reads at most SCREEN_SHARE_INPUT_MAX_EVENTS a command, so a release that does not fit waits.
   * Any record keeps modifiers held; the viewer lets go of one its own events say is up.
   */
  staleReleases(now: number, room: number): Array<HelperEvent> {
    return this.takeStale(now, SCREEN_SHARE_HELD_SILENCE_MS, room).map((code) => ({
      t: "key" as const,
      code,
      down: false,
    }));
  }

  get any(): boolean {
    return this.keys.size > 0 || this.buttons.size > 0;
  }

  /** What is held, then nothing. */
  take(): { readonly keys: ReadonlyArray<string>; readonly buttons: ReadonlyArray<string> } {
    const held = { keys: [...this.keys.keys()], buttons: [...this.buttons] };
    this.keys.clear();
    this.buttons.clear();
    return held;
  }
}

/** One running helper, for one control session. */
export interface ScreenControlLink {
  readonly post: (events: ReadonlyArray<HelperEvent>) => void;
  /**
   * Lets go of everything this helper holds; resolves once it said so, or after a short wait.
   * `rescue`: a fresh helper letting go of what another one pressed before it went away; only
   * then does it also release the named keys and buttons it never pressed itself.
   */
  readonly release: (
    held: {
      readonly keys: ReadonlyArray<string>;
      readonly buttons: ReadonlyArray<string>;
    },
    options?: { readonly rescue?: boolean },
  ) => Promise<void>;
  /** 1519 `actions`: one named action; `apps` also starts the helper telling the open apps. */
  readonly action: (action: ScreenShareAction) => void;
  /** The helper said it runs actions (its ready line); an older one does not. */
  readonly actions?: boolean;
  /** Ends the helper. It lets go of anything still held as it exits. */
  readonly stop: () => void;
}

export type ScreenControlStart =
  | { readonly kind: "ok"; readonly link: ScreenControlLink }
  /** The helper runs but macOS has not given the app Accessibility. */
  | { readonly kind: "no_permission" }
  | { readonly kind: "unavailable" };

/** What a helper line says, or null when it says nothing the app reads. */
export const parseHelperLine = (
  line: string,
):
  /** `gate`: 2 when only a lock stops input in the helper (D-17); absent from an older helper. */
  | {
      readonly t: "ready";
      readonly trusted: boolean;
      readonly gate?: number;
      readonly actions?: true;
    }
  | { readonly t: "gate"; readonly blocked: string | null }
  | { readonly t: "released" }
  | { readonly t: "apps"; readonly apps: Array<ScreenShareApp> }
  | { readonly t: "action_done"; readonly result: ScreenShareActionResult }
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
    };
  if (message.t === "released") return { t: "released" };
  if (message.t === "apps") {
    const apps = parseHelperApps(message.apps);
    return apps === null ? null : { t: "apps", apps };
  }
  if (message.t === "action_done") {
    const result = parseHelperActionDone(message);
    return result === null ? null : { t: "action_done", result };
  }
  if (message.t === "gate" && (message.blocked === null || typeof message.blocked === "string"))
    return { t: "gate", blocked: message.blocked };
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
