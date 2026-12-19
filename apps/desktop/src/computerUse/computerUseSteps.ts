import {
  appFullName,
  COMPUTER_USE_MAX_SCREENSHOT_EDGE,
  type ComputerUseAction,
  type ComputerUseModifier,
  type ComputerUseMouseButton,
} from "@specweave-studio/contracts";

import { JXA_SYSTEM_OVERLAY_HELPERS } from "./computerUseJxaScripts.ts";

/**
 * Turns computer-use actions into low-level macOS input steps. Pure, so the
 * coordinate scaling and key mapping are tested without posting events; the
 * JXA executor in `MacComputerUse.ts` only replays the steps.
 */

export type InputStep =
  | {
      readonly type: "mouse";
      /** A Quartz `CGEventType`. */
      readonly event: number;
      /** A Quartz `CGMouseButton`. */
      readonly button: number;
      readonly x: number;
      readonly y: number;
      readonly clickState: number;
      readonly flags: number;
    }
  | {
      readonly type: "key";
      readonly keyCode: number;
      readonly down: boolean;
      readonly flags: number;
      /**
       * "hid" posts the key from the HID system state, so a held modifier is
       * part of the keyboard's state and not only a flag on the event. Only
       * the iPhone Mirroring steps set it; other keys omit the field.
       */
      readonly source?: "hid";
    }
  | {
      readonly type: "scroll";
      readonly vertical: number;
      readonly horizontal: number;
      readonly x?: number | undefined;
      readonly y?: number | undefined;
    }
  | { readonly type: "sleep"; readonly ms: number }
  /**
   * Waits up to `ms` for the app with this bundle id to be frontmost and stops
   * the whole replay, posting nothing after it, when it never comes forward.
   */
  | { readonly type: "awaitFront"; readonly bundleId: string; readonly ms: number };

/** Main display size in points and the scale from points to screenshot pixels. */
export interface DisplayGeometry {
  readonly width: number;
  readonly height: number;
}

/** Screenshot pixels per display point: below 1 when the display is larger than the cap. */
export function screenshotScale(display: DisplayGeometry): number {
  const longest = Math.max(display.width, display.height);
  return longest > COMPUTER_USE_MAX_SCREENSHOT_EDGE
    ? COMPUTER_USE_MAX_SCREENSHOT_EDGE / longest
    : 1;
}

export function screenshotSize(display: DisplayGeometry): { width: number; height: number } {
  const scale = screenshotScale(display);
  return { width: Math.round(display.width * scale), height: Math.round(display.height * scale) };
}

/** A screenshot pixel as a display point, clamped onto the display. */
export function toDisplayPoint(
  display: DisplayGeometry,
  x: number,
  y: number,
): { x: number; y: number } {
  const scale = screenshotScale(display);
  return {
    x: Math.min(Math.max(x / scale, 0), display.width - 1),
    y: Math.min(Math.max(y / scale, 0), display.height - 1),
  };
}

export function toScreenshotPoint(
  display: DisplayGeometry,
  x: number,
  y: number,
): { x: number; y: number } {
  const scale = screenshotScale(display);
  return { x: Math.round(x * scale), y: Math.round(y * scale) };
}

/** A screenshot pixel inside a captured window as a global display point, clamped onto that window. */
export function toWindowDisplayPoint(
  bounds: ScreenArea,
  x: number,
  y: number,
): { x: number; y: number } {
  const local = toDisplayPoint({ width: bounds.width, height: bounds.height }, x, y);
  return {
    x: bounds.x + local.x,
    y: bounds.y + local.y,
  };
}

/** Whether a click action can be delivered in the background through macOS Accessibility. */
export function canAttemptBackgroundAxClick(
  action: Extract<ComputerUseAction, { kind: "click" }>,
): boolean {
  return (
    (action.button ?? "left") === "left" &&
    (action.count ?? 1) === 1 &&
    (action.modifiers?.length ?? 0) === 0
  );
}

/** Options passed as optional argv[1] to `JXA_INPUT_SCRIPT`. */
export interface ReplayOptions {
  /** Wait briefly (bounded at 500ms) while the human is actively moving the pointer or typing. */
  readonly yieldForHumanInput?: boolean;
  /** Restore the physical pointer to its pre-action coordinates once steps finish. */
  readonly restoreCursor?: boolean;
  /** Abort before posting any HID event if this app is not frontmost (case-insensitive). */
  readonly expectedFrontmost?: string;
  /** Abort before posting any HID event unless the frontmost process reports this bundle id. */
  readonly expectedFrontmostBundleId?: string;
  /**
   * Abort before posting any HID event if the topmost window at `(x, y)` is not owned by
   * `application`, or its process does not report `bundleId` (and `windowId`/`bounds` when set).
   */
  readonly expectedPointOwner?: {
    readonly x: number;
    readonly y: number;
    readonly application?: string;
    readonly bundleId?: string;
    readonly windowId?: number;
    readonly bounds?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  };
  /** For drags: abort before starting or cancel before mouse-up if the drop point `(x, y)` is not owned by `application` (and `windowId`/`bounds` when set). */
  readonly expectedDropOwner?: {
    readonly x: number;
    readonly y: number;
    readonly application?: string;
    readonly bundleId?: string;
    readonly windowId?: number;
    readonly bounds?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  };
  /** Abort before posting any HID event if this PID (e.g. Persi) is frontmost or owns the target point. */
  readonly forbidPid?: number;
  /**
   * The real WindowServer's pid. Only its "Window Server" windows count as the
   * menu bar or are passed over; without it, none are. The Dock and
   * MenuBarAgent are told apart in the script, by each pid's executable path.
   */
  readonly windowServerPid?: number;
  /**
   * When set, type this text directly to the verified frontmost PID via public
   * CGEventKeyboardSetUnicodeString + CGEventPostToPid without touching NSPasteboard.
   */
  readonly unicodeText?: string;
}

/** Builds Quartz scroll steps at an already-resolved global display point (no primary-display clamp). */
export function scrollStepsAtPoint(
  point: DisplayPoint,
  direction: "up" | "down" | "left" | "right",
  amount = 3,
): Array<InputStep> {
  const lines = 4;
  const vertical = direction === "up" ? lines : direction === "down" ? -lines : 0;
  const horizontal = direction === "left" ? lines : direction === "right" ? -lines : 0;
  const steps: Array<InputStep> = [move(point.x, point.y), { type: "sleep", ms: 40 }];
  for (let notch = 0; notch < amount; notch++) {
    steps.push(
      { type: "scroll", vertical, horizontal, x: point.x, y: point.y },
      { type: "sleep", ms: 15 },
    );
  }
  return steps;
}

/** Builds Quartz mouse steps for a click at an already-resolved display point. */
export function clickStepsAtPoint(
  point: { readonly x: number; readonly y: number },
  options: {
    readonly button?: ComputerUseMouseButton | undefined;
    readonly count?: number | undefined;
    readonly modifiers?: ReadonlyArray<ComputerUseModifier> | undefined;
  } = {},
): Array<InputStep> {
  const button = options.button ?? "left";
  const count = options.count ?? 1;
  const modifiers = options.modifiers ?? [];
  const events = BUTTON_EVENTS[button];
  const flags = modifiers.reduce((mask, modifier) => mask | MODIFIER_FLAGS[modifier], 0);
  const steps: Array<InputStep> = [move(point.x, point.y, flags), { type: "sleep", ms: 20 }];
  for (let click = 1; click <= count; click++) {
    steps.push(
      {
        type: "mouse",
        event: events.down,
        button: events.button,
        x: point.x,
        y: point.y,
        clickState: click,
        flags,
      },
      {
        type: "mouse",
        event: events.up,
        button: events.button,
        x: point.x,
        y: point.y,
        clickState: click,
        flags,
      },
    );
    if (click < count) steps.push({ type: "sleep", ms: 40 });
  }
  return steps;
}

/** Builds Quartz mouse steps for a move at an already-resolved display point. */
export function moveStepsAtPoint(point: {
  readonly x: number;
  readonly y: number;
}): Array<InputStep> {
  return [move(point.x, point.y)];
}

/** Builds Quartz mouse steps for a drag between already-resolved display points. */
export function dragStepsAtPoints(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): Array<InputStep> {
  const events = BUTTON_EVENTS.left;
  const press = (event: number, x: number, y: number): InputStep => ({
    type: "mouse",
    event,
    button: events.button,
    x,
    y,
    clickState: 1,
    flags: 0,
  });
  const steps: Array<InputStep> = [
    move(from.x, from.y),
    { type: "sleep", ms: 40 },
    press(events.down, from.x, from.y),
    { type: "sleep", ms: 60 },
  ];
  const segments = 12;
  for (let index = 1; index <= segments; index++) {
    const x = from.x + ((to.x - from.x) * index) / segments;
    const y = from.y + ((to.y - from.y) * index) / segments;
    steps.push(press(events.dragged, x, y), { type: "sleep", ms: 16 });
  }
  steps.push(press(events.up, to.x, to.y));
  return steps;
}

// Quartz event flags.
const MODIFIER_FLAGS: Record<ComputerUseModifier, number> = {
  shift: 0x20000,
  ctrl: 0x40000,
  alt: 0x80000,
  cmd: 0x100000,
  fn: 0x800000,
};

// Virtual key codes of the modifier keys themselves.
const MODIFIER_KEY_CODES: Record<ComputerUseModifier, number> = {
  cmd: 55,
  shift: 56,
  alt: 58,
  ctrl: 59,
  fn: 63,
};

const MODIFIER_ALIASES: Record<string, ComputerUseModifier> = {
  cmd: "cmd",
  command: "cmd",
  meta: "cmd",
  super: "cmd",
  "⌘": "cmd",
  shift: "shift",
  "⇧": "shift",
  alt: "alt",
  opt: "alt",
  option: "alt",
  "⌥": "alt",
  ctrl: "ctrl",
  control: "ctrl",
  "⌃": "ctrl",
  fn: "fn",
};

/** ANSI virtual key codes. Shortcuts resolve by position, whatever the input layout. */
const KEY_CODES: Record<string, number> = {
  a: 0,
  s: 1,
  d: 2,
  f: 3,
  h: 4,
  g: 5,
  z: 6,
  x: 7,
  c: 8,
  v: 9,
  b: 11,
  q: 12,
  w: 13,
  e: 14,
  r: 15,
  y: 16,
  t: 17,
  "1": 18,
  "2": 19,
  "3": 20,
  "4": 21,
  "6": 22,
  "5": 23,
  "=": 24,
  "9": 25,
  "7": 26,
  "-": 27,
  "8": 28,
  "0": 29,
  "]": 30,
  o: 31,
  u: 32,
  "[": 33,
  i: 34,
  p: 35,
  return: 36,
  l: 37,
  j: 38,
  "'": 39,
  k: 40,
  ";": 41,
  "\\": 42,
  ",": 43,
  "/": 44,
  n: 45,
  m: 46,
  ".": 47,
  tab: 48,
  space: 49,
  "`": 50,
  backspace: 51,
  escape: 53,
  capslock: 57,
  f17: 64,
  f18: 79,
  f19: 80,
  f20: 90,
  f5: 96,
  f6: 97,
  f7: 98,
  f3: 99,
  f8: 100,
  f9: 101,
  f11: 103,
  f13: 105,
  f16: 106,
  f14: 107,
  f10: 109,
  f12: 111,
  f15: 113,
  help: 114,
  home: 115,
  pageup: 116,
  forwarddelete: 117,
  f4: 118,
  end: 119,
  f2: 120,
  pagedown: 121,
  f1: 122,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
};

const KEY_ALIASES: Record<string, string> = {
  enter: "return",
  esc: "escape",
  delete: "backspace",
  del: "forwarddelete",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  backslash: "\\",
  minus: "-",
  hyphen: "-",
  equal: "=",
  equals: "=",
  plus: "=",
  semicolon: ";",
  quote: "'",
  apostrophe: "'",
  grave: "`",
  backtick: "`",
  bracketleft: "[",
  bracketright: "]",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  pgup: "pageup",
  pgdn: "pagedown",
  spacebar: "space",
};

export class ComputerUseInputError extends Error {}

export interface ParsedChord {
  readonly modifiers: ReadonlyArray<ComputerUseModifier>;
  readonly keyCode: number;
}

/** Parses `cmd+shift+4`, `Return`, `option+left` into modifiers and a key code. */
export function parseChord(chord: string): ParsedChord {
  const parts = chord
    .trim()
    .toLowerCase()
    .split(/\s*\+\s*/)
    // `cmd++` means the plus key.
    .map((part, index, all) => (part === "" && index === all.length - 1 ? "=" : part))
    .filter((part) => part.length > 0);
  if (parts.length === 0) throw new ComputerUseInputError(`"${chord}" names no key.`);
  const modifiers: Array<ComputerUseModifier> = [];
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIER_ALIASES[part];
    if (modifier === undefined) {
      throw new ComputerUseInputError(`"${part}" in "${chord}" is not a modifier.`);
    }
    if (!modifiers.includes(modifier)) modifiers.push(modifier);
  }
  const last = parts.at(-1)!;
  const keyName = KEY_ALIASES[last] ?? last;
  const keyCode = KEY_CODES[keyName];
  if (keyCode === undefined) {
    const lone = MODIFIER_ALIASES[last];
    if (lone !== undefined && modifiers.length === 0) {
      return { modifiers: [], keyCode: MODIFIER_KEY_CODES[lone] };
    }
    throw new ComputerUseInputError(
      `"${last}" is not a key I can press. Use names such as return, escape, tab, space, up, f5, a, comma.`,
    );
  }
  return { modifiers, keyCode };
}

export const flagsFor = (modifiers: ReadonlyArray<ComputerUseModifier>): number =>
  modifiers.reduce((flags, modifier) => flags | MODIFIER_FLAGS[modifier], 0);

/** Presses a chord: modifiers down, key down and up, modifiers up. */
export function chordSteps(chord: ParsedChord): Array<InputStep> {
  const flags = flagsFor(chord.modifiers);
  const steps: Array<InputStep> = [];
  let held = 0;
  for (const modifier of chord.modifiers) {
    held |= MODIFIER_FLAGS[modifier];
    steps.push({ type: "key", keyCode: MODIFIER_KEY_CODES[modifier], down: true, flags: held });
  }
  steps.push({ type: "key", keyCode: chord.keyCode, down: true, flags });
  steps.push({ type: "key", keyCode: chord.keyCode, down: false, flags });
  for (const modifier of chord.modifiers.toReversed()) {
    held &= ~MODIFIER_FLAGS[modifier];
    steps.push({ type: "key", keyCode: MODIFIER_KEY_CODES[modifier], down: false, flags: held });
  }
  return steps;
}

// Quartz CGEventType and CGMouseButton values.
const MOUSE_MOVED = 5;
const BUTTON_EVENTS: Record<
  ComputerUseMouseButton,
  { down: number; up: number; dragged: number; button: number }
> = {
  left: { down: 1, up: 2, dragged: 6, button: 0 },
  right: { down: 3, up: 4, dragged: 7, button: 1 },
  middle: { down: 25, up: 26, dragged: 27, button: 2 },
};

const move = (x: number, y: number, flags = 0): InputStep => ({
  type: "mouse",
  event: MOUSE_MOVED,
  button: 0,
  x,
  y,
  clickState: 0,
  flags,
});

/** Low-level steps for a pointer or keyboard action; `type`, `open` and reads have none. */
export function actionSteps(action: ComputerUseAction, display: DisplayGeometry): Array<InputStep> {
  switch (action.kind) {
    case "move": {
      const point = toDisplayPoint(display, action.x, action.y);
      return [move(point.x, point.y)];
    }
    case "click": {
      const point = toDisplayPoint(display, action.x, action.y);
      const events = BUTTON_EVENTS[action.button ?? "left"];
      const flags = flagsFor(action.modifiers ?? []);
      const steps: Array<InputStep> = [move(point.x, point.y, flags), { type: "sleep", ms: 40 }];
      const count = action.count ?? 1;
      for (let clickState = 1; clickState <= count; clickState++) {
        for (const event of [events.down, events.up]) {
          steps.push({
            type: "mouse",
            event,
            button: events.button,
            x: point.x,
            y: point.y,
            clickState,
            flags,
          });
        }
        if (clickState < count) steps.push({ type: "sleep", ms: 30 });
      }
      return steps;
    }
    case "drag": {
      const from = toDisplayPoint(display, action.fromX, action.fromY);
      const to = toDisplayPoint(display, action.toX, action.toY);
      return dragStepsAtPoints(from, to);
    }
    case "scroll": {
      const point = toDisplayPoint(display, action.x, action.y);
      return scrollStepsAtPoint(point, action.direction, action.amount ?? 3);
    }
    case "key": {
      const chord = parseChord(action.keys);
      const steps: Array<InputStep> = [];
      for (let index = 0; index < (action.repeat ?? 1); index++) {
        if (index > 0) steps.push({ type: "sleep", ms: 30 });
        steps.push(...chordSteps(chord));
      }
      return steps;
    }
    case "status":
    case "screenshot":
    case "type":
    case "open":
    case "appInfo":
    case "appAt":
    case "appWindow":
      return [];
  }
}

/** Paste: how `computer_type` enters text in any language and keyboard layout. */
export const PASTE_STEPS: ReadonlyArray<InputStep> = chordSteps({
  modifiers: ["cmd"],
  keyCode: KEY_CODES.v!,
});

export {
  JXA_AX_ACTION_SCRIPT,
  JXA_INPUT_SCRIPT,
  JXA_RUNNING_APP_NAME_SCRIPT,
  JXA_WINDOWS_SCRIPT,
} from "./computerUseJxaScripts.ts";

/** One on-screen window as `JXA_WINDOWS_SCRIPT` reports it, front to back. */
export interface ScreenWindow {
  readonly owner: string | null;
  readonly layer: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly windowId?: number | undefined;
  readonly pid?: number | undefined;
  /** The bundle id read from the owner's process; null when it has none. */
  readonly bundleId?: string | null | undefined;
  /**
   * Set only when the owner's executable path, read from the kernel by pid
   * (`proc_pidpath`, which `exec -a` cannot change), is the Dock's or
   * MenuBarAgent's binary on the sealed system volume.
   */
  readonly systemOverlay?: SystemOverlay | null | undefined;
  readonly title?: string | undefined;
}

/** The system processes whose display-wide see-through windows are passed over. */
export type SystemOverlay = "dock" | "menubaragent";

/** A display as `JXA_WINDOWS_SCRIPT` reports it, in global display points. */
export interface ScreenArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScreenDisplay {
  readonly frame: ScreenArea;
  /** The frame without the menu bar and the Dock. */
  readonly visible: ScreenArea;
}

/**
 * The pid of the real WindowServer, read from its system user; undefined when
 * unknown, and then no "Window Server" window is passed over. The Dock and
 * MenuBarAgent are pinned per window instead (`ScreenWindow.systemOverlay`).
 */
export interface SystemPids {
  /** The real WindowServer's pid. */
  readonly windowServerPid?: number | undefined;
}

/** What `JXA_WINDOWS_SCRIPT` reports: the windows front to back, the displays and the frontmost app. */
export interface ScreenScene extends SystemPids {
  readonly frontmost?: string | null | undefined;
  /** The frontmost app's bundle id; null when it has none. */
  readonly frontmostBundleId?: string | null | undefined;
  readonly windows: ReadonlyArray<ScreenWindow>;
  readonly screens?: ReadonlyArray<ScreenDisplay> | undefined;
}

/** The owner of the menu bar and of system overlays such as the cursor. */
const WINDOW_SERVER = "Window Server";
/** kCGMainMenuWindowLevel and kCGStatusWindowLevel: the menu bar. */
const MENU_BAR_LAYERS: ReadonlySet<number> = new Set([24, 25]);
const DOCK = "Dock";
const DOCK_BUNDLE_ID = "com.apple.dock";
/** macOS 27 draws menu bar extras from one see-through window over its whole display. */
const MENU_BAR_AGENT = "MenuBarAgent";
const MENU_BAR_AGENT_BUNDLE_ID = "com.apple.menubaragent";

/**
 * A menu bar point while macOS 27's MenuBarAgent overlay is on any display.
 * The strip then holds the frontmost app's menus, other apps' status items and
 * Persi's own tray icon, none of them windows of their own, so the window list
 * cannot tell whose item a point is. No grant or name matches it.
 */
export const MENU_BAR_STRIP = "menu-bar-strip";
/** The name a `MENU_BAR_STRIP` point goes by; it is refused by identity, whatever an app is named. */
export const MENU_BAR_STRIP_NAME = "the menu bar";

/**
 * A point on a display-wide window above the normal layer that claims to be
 * the Dock or MenuBarAgent, by name or by bundle id, but whose process is not
 * running that app's system binary (or whose binary could not be read). It
 * may be see-through, so a click there could reach any window below it. No
 * grant or name matches it.
 */
export const UNVERIFIED_SYSTEM_OVERLAY = "unverified-system-overlay";
/** The name an `UNVERIFIED_SYSTEM_OVERLAY` point goes by; it is refused by identity. */
export const UNVERIFIED_SYSTEM_OVERLAY_NAME = "an unverified system overlay";

const contains = (area: ScreenArea, point: { readonly x: number; readonly y: number }) =>
  point.x >= area.x &&
  point.x < area.x + area.width &&
  point.y >= area.y &&
  point.y < area.y + area.height;

/** Whether a window spans a display's frame, within 2 points as the input script reads it. */
const spansFrame = (frame: ScreenArea, window: ScreenArea) =>
  Math.abs(frame.x - window.x) <= 2 &&
  Math.abs(frame.y - window.y) <= 2 &&
  Math.abs(frame.width - window.width) <= 2 &&
  Math.abs(frame.height - window.height) <= 2;

const named = (name: string | null | undefined) => {
  const trimmed = name?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
};

/**
 * The app a click at a display point reaches: the owner of the topmost visible
 * window there, at any layer, so the Dock, Notification Center and banners
 * count as themselves. Three system cases are read differently:
 * - the menu bar belongs to Window Server and shows the frontmost app's menus,
 *   so it counts as the frontmost app; other Window Server windows (the
 *   cursor, screen shields) take no clicks and are passed over; only windows
 *   of the real WindowServer process (`scene.windowServerPid`) count so;
 * - the Dock spans its whole display in one see-through window, so it counts
 *   only outside that display's visible frame, where the Dock is drawn; only
 *   a window named Dock whose process runs the Dock's system binary counts so;
 * - MenuBarAgent's display-wide see-through window is passed over, so the
 *   windows below it count; only one named MenuBarAgent whose process runs
 *   MenuBarAgent's system binary. While that overlay is on any display, a menu
 *   bar point on every display gives `MENU_BAR_STRIP_NAME`, which no grant matches;
 * - a display-wide window above the normal layer that claims the Dock or
 *   MenuBarAgent by name or bundle id but does not run that binary gives
 *   `UNVERIFIED_SYSTEM_OVERLAY_NAME` at every point it covers.
 * Undefined when it cannot tell.
 */
export function applicationAtPoint(
  scene: ScreenScene,
  point: { readonly x: number; readonly y: number },
): string | undefined {
  const hit = windowAtPoint(scene.windows, scene.screens, point, scene);
  if (hit === "menu-bar") return named(scene.frontmost);
  if (hit === MENU_BAR_STRIP) return MENU_BAR_STRIP_NAME;
  if (hit === UNVERIFIED_SYSTEM_OVERLAY) return UNVERIFIED_SYSTEM_OVERLAY_NAME;
  if (hit === undefined) return undefined;
  return hit.owner === DOCK && hit.layer !== 0 ? DOCK : named(hit.owner);
}

/** Whether a window belongs to the system process whose pid is `pid`. */
const ofPid = (window: ScreenWindow, pid: number | undefined) =>
  pid !== undefined && pid > 0 && window.pid === pid;

/** What a window claims to be, at any layer, by its name or its process's bundle id. */
function overlayClaim(window: ScreenWindow): SystemOverlay | "both" | undefined {
  const owner = named(window.owner);
  const id = window.bundleId?.toLowerCase();
  const dock = owner === DOCK || id === DOCK_BUNDLE_ID;
  const agent = owner === MENU_BAR_AGENT || id === MENU_BAR_AGENT_BUNDLE_ID;
  return dock && agent ? "both" : dock ? "dock" : agent ? "menubaragent" : undefined;
}

/**
 * How a window reads: "dock" for the real Dock's, "menubaragent" for the real
 * MenuBarAgent's display-wide overlay, "unverified" for any window, at any
 * layer or size, that claims either but does not run its system binary, else
 * undefined.
 */
function overlayKind(
  window: ScreenWindow,
  screens: ReadonlyArray<ScreenDisplay> | undefined,
): SystemOverlay | "unverified" | undefined {
  const claim = overlayClaim(window);
  if (claim === undefined) return undefined;
  const spans = screens?.some((screen) => spansFrame(screen.frame, window)) === true;
  const pinned =
    claim !== "both" &&
    window.systemOverlay === claim &&
    named(window.owner) === (claim === "dock" ? DOCK : MENU_BAR_AGENT);
  if (pinned) return claim === "dock" || spans ? claim : undefined;
  return "unverified";
}

/**
 * The topmost window a click at a display point reaches, as `applicationAtPoint`
 * reads it: "menu-bar" for the menu bar, other Window Server windows and the
 * see-through part of the Dock's display-wide window passed over. Each skip
 * is by identity: a window of the real WindowServer's pid (`pids`, read from
 * its system user), or of a process running the Dock's or MenuBarAgent's
 * system binary (`ScreenWindow.systemOverlay`). A display-wide window that
 * claims the Dock or MenuBarAgent without running its binary gives
 * `UNVERIFIED_SYSTEM_OVERLAY`. While MenuBarAgent's overlay, real or not, is
 * on any display (macOS 27), a menu bar point on any display gives
 * `MENU_BAR_STRIP`; without it (before macOS 27) it gives "menu-bar".
 */
export function windowAtPoint<W extends ScreenWindow>(
  windows: ReadonlyArray<W>,
  screens: ReadonlyArray<ScreenDisplay> | undefined,
  point: { readonly x: number; readonly y: number },
  pids: SystemPids,
): W | "menu-bar" | typeof MENU_BAR_STRIP | typeof UNVERIFIED_SYSTEM_OVERLAY | undefined {
  const stripRefused = windows.some((window) => {
    const kind = overlayKind(window, screens);
    return kind === "menubaragent" || (kind === "unverified" && overlayClaim(window) !== "dock");
  });
  for (const window of windows) {
    if (!(window.alpha > 0) || !contains(window, point)) continue;
    const owner = named(window.owner);
    if (owner === WINDOW_SERVER && ofPid(window, pids.windowServerPid)) {
      if (MENU_BAR_LAYERS.has(window.layer)) return stripRefused ? MENU_BAR_STRIP : "menu-bar";
      continue;
    }
    const kind = overlayKind(window, screens);
    if (kind === "unverified") return UNVERIFIED_SYSTEM_OVERLAY;
    if (kind === "menubaragent") continue;
    if (kind === "dock") {
      const display = screens?.find((screen) => spansFrame(screen.frame, window));
      // Above the visible frame is the menu bar's strip; inside it, the windows below.
      if (
        display !== undefined &&
        (contains(display.visible, point) || point.y < display.visible.y)
      ) {
        continue;
      }
    }
    return window;
  }
  return undefined;
}

/**
 * Finds the topmost standard on-screen window owned by `application`
 * (case-insensitive match, exact case preferred). Used for background
 * per-window capture and AXUIElement targeting without raising the window.
 */
export function findWindowForApplication(
  scene: ScreenScene,
  application: string,
): ScreenWindow | undefined {
  const target = application.trim();
  if (target === "") return undefined;
  const lower = target.toLowerCase();
  let fallback: ScreenWindow | undefined;
  for (const window of scene.windows) {
    if (window.layer !== 0 || !(window.alpha > 0) || !(window.width > 0) || !(window.height > 0)) {
      continue;
    }
    const owner = named(window.owner);
    if (owner === undefined) continue;
    if (owner === target) return window;
    if (fallback === undefined && owner.toLowerCase() === lower) fallback = window;
  }
  return fallback;
}

/** Finds the frontmost visible window of `application` that covers `point` (for display-space clicks). */
export function findWindowAtPointForApplication(
  scene: ScreenScene,
  point: DisplayPoint,
  application: string,
): ScreenWindow | undefined {
  const target = application.trim();
  if (target === "") return undefined;
  const lower = target.toLowerCase();
  for (const window of scene.windows) {
    if (window.layer !== 0 || !(window.alpha > 0) || !(window.width > 0) || !(window.height > 0)) {
      continue;
    }
    if (!contains(window, point)) continue;
    const owner = named(window.owner);
    if (owner === undefined) continue;
    if (owner === target || owner.toLowerCase() === lower) return window;
  }
  return undefined;
}

/**
 * Checks whether a previously captured window still exists on screen with the
 * same PID and unchanged bounds so cached window-relative coordinates remain valid.
 */
export function isWindowCaptureFresh(
  scene: ScreenScene,
  capture: { readonly windowId: number; readonly pid: number; readonly bounds: ScreenArea },
): boolean {
  const live = scene.windows.find(
    (w) => w.windowId === capture.windowId && w.pid === capture.pid && w.layer === 0 && w.alpha > 0,
  );
  if (live === undefined) return false;
  return (
    Math.round(live.x) === capture.bounds.x &&
    Math.round(live.y) === capture.bounds.y &&
    Math.round(live.width) === capture.bounds.width &&
    Math.round(live.height) === capture.bounds.height
  );
}

/**
 * Verifies whether a foreground HID click at `point` will actually land on the
 * approved `expectedApplication` (and never on `ownPid` / Persi).
 * When `expectedWindowId` is given, the topmost window at `point` must also be
 * that exact CGWindowID so another window of the same app cannot receive input.
 */
export function canSafelyFallbackHidClick(
  scene: ScreenScene,
  point: { readonly x: number; readonly y: number },
  expectedApplication: string,
  ownPid: number,
  expectedWindowId?: number,
):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly actualOwner: string;
      readonly menuBarStrip?: true;
      readonly unverifiedOverlay?: true;
    } {
  const hit = windowAtPoint(scene.windows, scene.screens, point, scene);
  if (hit === MENU_BAR_STRIP) {
    return { ok: false, actualOwner: MENU_BAR_STRIP_NAME, menuBarStrip: true };
  }
  if (hit === UNVERIFIED_SYSTEM_OVERLAY) {
    return { ok: false, actualOwner: UNVERIFIED_SYSTEM_OVERLAY_NAME, unverifiedOverlay: true };
  }
  if (hit === "menu-bar") {
    if (expectedWindowId !== undefined) {
      return { ok: false, actualOwner: "the menu bar" };
    }
    const front = named(scene.frontmost);
    if (front !== undefined && front.toLowerCase() === expectedApplication.trim().toLowerCase()) {
      return { ok: true };
    }
    return { ok: false, actualOwner: front ?? "the menu bar" };
  }
  if (hit === undefined) {
    return { ok: false, actualOwner: "no visible window" };
  }
  if (hit.pid !== undefined && hit.pid === ownPid) {
    return { ok: false, actualOwner: named(hit.owner) ?? "Persi" };
  }
  const owner = hit.owner === DOCK && hit.layer !== 0 ? DOCK : named(hit.owner);
  if (owner === undefined || owner.toLowerCase() !== expectedApplication.trim().toLowerCase()) {
    return { ok: false, actualOwner: owner ?? "another application" };
  }
  if (expectedWindowId !== undefined && hit.windowId !== expectedWindowId) {
    return { ok: false, actualOwner: `another window of ${owner}` };
  }
  return { ok: true };
}

/**
 * Verifies whether a foreground HID paste/type will actually land on the
 * approved `expectedApplication` (and never on `ownPid` / Persi).
 */
export function canSafelyFallbackHidType(
  scene: ScreenScene,
  expectedApplication: string,
): { readonly ok: true } | { readonly ok: false; readonly actualFrontmost: string } {
  const front = named(scene.frontmost);
  if (front !== undefined && front.toLowerCase() === expectedApplication.trim().toLowerCase()) {
    return { ok: true };
  }
  return { ok: false, actualFrontmost: front ?? "another application" };
}

/**
 * The name an app goes by while it runs, the one the access gate sees as the
 * frontmost app or a window's owner: its running name (NSRunningApplication
 * localizedName), else the bundle's display name, its bundle name, its file
 * name, and last the name it was asked for.
 */
export function applicationName(input: {
  readonly requested: string;
  readonly runningName?: string | undefined;
  readonly displayName?: string | undefined;
  readonly bundleName?: string | undefined;
  readonly fileName?: string | undefined;
}): string {
  for (const candidate of [
    input.runningName,
    input.displayName,
    input.bundleName,
    input.fileName,
  ]) {
    const name = candidate?.trim();
    if (name !== undefined && name !== "") return name;
  }
  return input.requested.trim() || input.requested;
}

/**
 * The app's full name for the access card, when the name it runs under is a
 * short form of it: "Visual Studio Code" (the bundle's file name) for "Code".
 * The longest of the bundle's display name and file name that `appFullName`
 * accepts, so a localized running name keeps its own and a name that could
 * hide the running name is never sent.
 */
export function applicationDisplayName(input: {
  readonly name: string;
  readonly displayName?: string | undefined;
  readonly fileName?: string | undefined;
}): string | undefined {
  let best: string | undefined;
  for (const candidate of [input.displayName, input.fileName]) {
    const full = appFullName(input.name, candidate);
    if (full !== undefined && full.length > (best?.length ?? 0)) best = full;
  }
  return best;
}

/**
 * The names an app lookup reports: `name`, the running name grants are keyed
 * by, and `displayName`, the full name the access card adds when it differs.
 * The bundle's own names describe the running app only when it runs from that
 * bundle (`runsFromBundle`): another bundle can claim the same bundle id.
 */
export function applicationNames(input: {
  readonly requested: string;
  readonly runningName?: string | undefined;
  readonly runsFromBundle?: boolean | undefined;
  readonly displayName?: string | undefined;
  readonly bundleName?: string | undefined;
  readonly fileName?: string | undefined;
}): { readonly name: string; readonly displayName?: string } {
  const name = applicationName(input);
  if (input.runsFromBundle !== true) return { name };
  const displayName = applicationDisplayName({
    name,
    displayName: input.displayName,
    fileName: input.fileName,
  });
  return displayName === undefined ? { name } : { name, displayName };
}

// iPhone Mirroring ------------------------------------------------------------

/**
 * macOS's iPhone Mirroring app, by bundle id so the check holds in every
 * language. Its window takes input only while the app is frontmost: a click
 * posted while another app is in front does nothing, and keys reach the phone
 * only while the pointer is inside the window. Paste does not reach the phone,
 * so text is typed key by key, which limits it to a US keyboard's characters.
 */
export const IPHONE_MIRRORING_BUNDLE_ID = "com.apple.ScreenContinuity";

/** How long the steps wait for iPhone Mirroring to come forward before giving up. */
export const MIRRORING_FRONT_WAIT_MS = 1_500;
/** How long a tap holds the button down: the phone ignores a press and release in the same instant. */
export const MIRRORING_TAP_HOLD_MS = 50;
/** The pause between typed characters. */
export const MIRRORING_KEY_GAP_MS = 15;
/**
 * A repeated key holds each press and leaves a gap before the next, the pace
 * of a person pressing it: the phone was seen to take one press fewer than
 * asked when repeats came 30 ms apart without a hold. 50 repeats take 6.5 s.
 */
export const MIRRORING_REPEAT_HOLD_MS = 30;
export const MIRRORING_REPEAT_GAP_MS = 100;
/** The most characters one `computer_type` sends to the phone, well inside the replay's 30 s limit. */
export const MIRRORING_MAX_TYPED_CHARS = 1_000;

/** An on-screen window, front to back, marked when iPhone Mirroring owns it. */
export interface MirroringSceneWindow extends ScreenWindow {
  readonly mirroring: boolean;
}

/** What `JXA_MIRRORING_SCRIPT` reports, with the WindowServer pid as `ScreenScene` carries it. */
export interface MirroringScene extends SystemPids {
  readonly frontmostBundleId: string | null;
  /** Empty when iPhone Mirroring is not running. */
  readonly windows: ReadonlyArray<MirroringSceneWindow>;
  /** The displays, so the Dock's display-wide window is read as `applicationAtPoint` reads it. */
  readonly screens?: ReadonlyArray<ScreenDisplay> | undefined;
}

export interface DisplayPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Reports the frontmost app's bundle id and, while iPhone Mirroring runs, the
 * on-screen windows front to back with the ones it owns marked (by process
 * id), each with its pid and its process's bundle id. Reads only; owner names
 * and bounds need no Screen Recording permission.
 */
export const JXA_MIRRORING_SCRIPT = `
ObjC.import("Foundation");
ObjC.import("CoreGraphics");
ObjC.import("AppKit");
${JXA_SYSTEM_OVERLAY_HELPERS}
function area(rect, primaryHeight) {
  return {
    x: Number(rect.origin.x),
    y: primaryHeight - Number(rect.origin.y) - Number(rect.size.height),
    width: Number(rect.size.width),
    height: Number(rect.size.height)
  };
}
var bundleIds = {};
// The bundle id a window owner's process reports, read once per pid; null when it has none.
function pidBundleId(pid) {
  if (!(pid > 0)) return null;
  if (bundleIds[pid] === undefined) {
    bundleIds[pid] = null;
    try {
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      var id = app && !app.isNil() ? app.bundleIdentifier : null;
      if (id && typeof id.isNil === "function" && !id.isNil()) bundleIds[pid] = String(id.js);
    } catch (e) {}
  }
  return bundleIds[pid];
}
function run(argv) {
  var bundleId = argv[0];
  var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  var frontId = null;
  if (!front.isNil()) {
    var id = front.bundleIdentifier;
    if (id && typeof id.isNil === "function" && !id.isNil()) frontId = id.js;
  }
  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
  if (apps.count === 0) return JSON.stringify({ frontmostBundleId: frontId, windows: [] });
  var pids = {};
  for (var a = 0; a < apps.count; a++) pids[String(apps.objectAtIndex(a).processIdentifier)] = true;
  var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
  var windows = [];
  for (var i = 0; i < list.length; i++) {
    var w = list[i];
    var b = w.kCGWindowBounds || {};
    var ownerPid = w.kCGWindowOwnerPID === undefined ? undefined : Number(w.kCGWindowOwnerPID);
    windows.push({
      owner: w.kCGWindowOwnerName || null,
      layer: Number(w.kCGWindowLayer),
      alpha: w.kCGWindowAlpha === undefined ? 1 : Number(w.kCGWindowAlpha),
      x: Number(b.X), y: Number(b.Y), width: Number(b.Width), height: Number(b.Height),
      pid: ownerPid,
      bundleId: ownerPid === undefined ? null : pidBundleId(ownerPid),
      systemOverlay: ownerPid === undefined ? undefined : systemOverlayOf(ownerPid) || undefined,
      mirroring: pids[String(w.kCGWindowOwnerPID)] === true
    });
  }
  var screens = [];
  var all = $.NSScreen.screens;
  if (all.count > 0) {
    var primaryHeight = Number(all.objectAtIndex(0).frame.size.height);
    for (var j = 0; j < all.count; j++) {
      var screen = all.objectAtIndex(j);
      screens.push({ frame: area(screen.frame, primaryHeight), visible: area(screen.visibleFrame, primaryHeight) });
    }
  }
  return JSON.stringify({ frontmostBundleId: frontId, windows: windows, screens: screens });
}
`;

const boundsOf = (window: ScreenArea): ScreenArea => ({
  x: window.x,
  y: window.y,
  width: window.width,
  height: window.height,
});

const isMirroringWindow = (window: MirroringSceneWindow) =>
  window.mirroring && window.layer === 0 && window.alpha > 0 && window.width > 0;

/**
 * The iPhone Mirroring window a point falls on: the window a click there
 * reaches, read as `applicationAtPoint` reads it, must be one of its own.
 */
export function mirroringWindowAt(
  scene: MirroringScene,
  point: DisplayPoint,
): ScreenArea | undefined {
  const hit = windowAtPoint(scene.windows, scene.screens, point, scene);
  return typeof hit === "object" && isMirroringWindow(hit) ? boundsOf(hit) : undefined;
}

/** iPhone Mirroring's front window, when the app is frontmost. */
export function frontMirroringWindow(scene: MirroringScene): ScreenArea | undefined {
  if (scene.frontmostBundleId !== IPHONE_MIRRORING_BUNDLE_ID) return undefined;
  const window = scene.windows.find(isMirroringWindow);
  return window === undefined ? undefined : boundsOf(window);
}

/**
 * Where the pointer goes before keys are sent to the phone: nowhere when it
 * is already inside the window, else back to the last point an action used
 * there, else the window's centre.
 */
export function mirroringPointerTarget(
  window: ScreenArea,
  cursor: DisplayPoint | undefined,
  lastPoint: DisplayPoint | undefined,
): DisplayPoint | undefined {
  if (cursor !== undefined && contains(window, cursor)) return undefined;
  if (lastPoint !== undefined && contains(window, lastPoint)) return lastPoint;
  return { x: window.x + window.width / 2, y: window.y + window.height / 2 };
}

const SHIFTED_KEYS: Record<string, string> = {
  "!": "1",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
  _: "-",
  "+": "=",
  "{": "[",
  "}": "]",
  "|": "\\",
  ":": ";",
  '"': "'",
  "<": ",",
  ">": ".",
  "?": "/",
  "~": "`",
};

const TYPED_SPECIAL_KEYS: Record<string, string> = { " ": "space", "\n": "return", "\t": "tab" };

/** The US-keyboard key for one character, or undefined when the phone cannot be sent it. */
export function latinKeystroke(char: string): { keyCode: number; shift: boolean } | undefined {
  const special = TYPED_SPECIAL_KEYS[char];
  if (special !== undefined) return { keyCode: KEY_CODES[special]!, shift: false };
  if (/^[a-z0-9]$/.test(char) || "-=[]\\;',./`".includes(char)) {
    const keyCode = KEY_CODES[char];
    return keyCode === undefined ? undefined : { keyCode, shift: false };
  }
  if (/^[A-Z]$/.test(char)) return { keyCode: KEY_CODES[char.toLowerCase()]!, shift: true };
  const base = SHIFTED_KEYS[char];
  return base === undefined ? undefined : { keyCode: KEY_CODES[base]!, shift: true };
}

const SHIFT_FLAG = MODIFIER_FLAGS.shift;
const SHIFT_KEY = MODIFIER_KEY_CODES.shift;

const awaitMirroring = (): InputStep => ({
  type: "awaitFront",
  bundleId: IPHONE_MIRRORING_BUNDLE_ID,
  ms: MIRRORING_FRONT_WAIT_MS,
});

const pointerSteps = (point: DisplayPoint | undefined): Array<InputStep> =>
  point === undefined ? [] : [move(point.x, point.y), { type: "sleep", ms: 40 }];

const hidKey = (keyCode: number, down: boolean, flags: number): InputStep => ({
  type: "key",
  keyCode,
  down,
  flags,
  source: "hid",
});

/**
 * Types text into the phone key by key. Every character is checked before
 * any key is pressed, so text the phone cannot take changes nothing.
 */
export function mirroringTypeSteps(
  text: string,
  pointer: DisplayPoint | undefined,
): Array<InputStep> {
  const chars = Array.from(text.replace(/\r\n?/g, "\n"));
  if (chars.length > MIRRORING_MAX_TYPED_CHARS) {
    throw new ComputerUseInputError(
      `iPhone Mirroring types key by key, so one computer_type sends at most ${MIRRORING_MAX_TYPED_CHARS} characters to the phone; this text has ${chars.length} and nothing was typed. Send it in parts.`,
    );
  }
  const strokes = chars.map((char) => ({ char, stroke: latinKeystroke(char) }));
  const refused = [
    ...new Set(strokes.filter((entry) => entry.stroke === undefined).map((e) => e.char)),
  ];
  if (refused.length > 0) {
    const shown = refused
      .slice(0, 5)
      .map((char) => JSON.stringify(char))
      .join(", ");
    throw new ComputerUseInputError(
      `iPhone Mirroring passes only the keys of a US keyboard to the phone, so ${shown} cannot be typed there and nothing was typed. Type Latin letters, digits and US punctuation, or ask the user to type the rest on the phone.`,
    );
  }
  const steps: Array<InputStep> = [awaitMirroring(), ...pointerSteps(pointer)];
  for (const { stroke } of strokes) {
    const { keyCode, shift } = stroke!;
    if (shift) steps.push(hidKey(SHIFT_KEY, true, SHIFT_FLAG));
    const flags = shift ? SHIFT_FLAG : 0;
    steps.push(hidKey(keyCode, true, flags), hidKey(keyCode, false, flags));
    if (shift) steps.push(hidKey(SHIFT_KEY, false, 0));
    steps.push({ type: "sleep", ms: MIRRORING_KEY_GAP_MS });
  }
  return steps;
}

/** What `mirroringActionSteps` needs besides the action: where things are on screen. */
export interface MirroringContext {
  readonly scene: MirroringScene;
  /** The pointer, in display points. */
  readonly cursor?: DisplayPoint | undefined;
  /** The last point an action used on the Mirroring window, in display points. */
  readonly lastPoint?: DisplayPoint | undefined;
  /** Pre-resolved global display point (e.g. from a targeted window capture on a secondary display). */
  readonly displayPoint?: DisplayPoint | undefined;
  /** Pre-resolved global display drop point for window-captured drags. */
  readonly displayToPoint?: DisplayPoint | undefined;
}

export interface MirroringPlan {
  readonly steps: Array<InputStep>;
  /** The display point the action used inside the window, to remember for the next keys. */
  readonly point?: DisplayPoint;
  /** A drag's drop point inside the window. */
  readonly dropPoint?: DisplayPoint;
  /** Whether iPhone Mirroring has to be brought forward before the steps run. */
  readonly activate: boolean;
}

/**
 * Steps for an action that lands on the iPhone Mirroring window, or undefined
 * when it does not, and the action takes its usual steps. Clicks, scrolls and
 * drags count when their point is on the window; keys when iPhone Mirroring is
 * frontmost. Every plan waits for iPhone Mirroring to be frontmost first, so a
 * click is never spent bringing the window forward, and the replay stops at
 * the first event after it leaves the front, so the rest never reaches
 * another app. Taps hold the button for a moment; keys come from the HID state
 * with the pointer inside the window.
 */
export function mirroringActionSteps(
  action: ComputerUseAction,
  display: DisplayGeometry,
  context: MirroringContext,
): MirroringPlan | undefined {
  const activate = context.scene.frontmostBundleId !== IPHONE_MIRRORING_BUNDLE_ID;
  switch (action.kind) {
    case "click": {
      const point = context.displayPoint ?? toDisplayPoint(display, action.x, action.y);
      if (mirroringWindowAt(context.scene, point) === undefined) return undefined;
      const events = BUTTON_EVENTS[action.button ?? "left"];
      const flags = flagsFor(action.modifiers ?? []);
      const steps: Array<InputStep> = [
        awaitMirroring(),
        move(point.x, point.y, flags),
        { type: "sleep", ms: 40 },
      ];
      const count = action.count ?? 1;
      for (let clickState = 1; clickState <= count; clickState++) {
        const press = (event: number): InputStep => ({
          type: "mouse",
          event,
          button: events.button,
          x: point.x,
          y: point.y,
          clickState,
          flags,
        });
        steps.push(press(events.down), { type: "sleep", ms: MIRRORING_TAP_HOLD_MS });
        steps.push(press(events.up));
        if (clickState < count) steps.push({ type: "sleep", ms: 30 });
      }
      return { steps, point, activate };
    }
    case "scroll": {
      const point = context.displayPoint ?? toDisplayPoint(display, action.x, action.y);
      if (mirroringWindowAt(context.scene, point) === undefined) return undefined;
      return {
        steps: [
          awaitMirroring(),
          ...scrollStepsAtPoint(point, action.direction, action.amount ?? 3),
        ],
        point,
        activate,
      };
    }
    case "drag": {
      const from = context.displayPoint ?? toDisplayPoint(display, action.fromX, action.fromY);
      const to = context.displayToPoint ?? toDisplayPoint(display, action.toX, action.toY);
      if (mirroringWindowAt(context.scene, from) === undefined) return undefined;
      if (mirroringWindowAt(context.scene, to) === undefined) return undefined;
      const steps = [awaitMirroring(), ...dragStepsAtPoints(from, to)];
      return { steps, point: from, dropPoint: to, activate };
    }
    case "key": {
      const window = frontMirroringWindow(context.scene);
      if (window === undefined) return undefined;
      const chord = parseChord(action.keys);
      const steps: Array<InputStep> = [
        awaitMirroring(),
        ...pointerSteps(mirroringPointerTarget(window, context.cursor, context.lastPoint)),
      ];
      const repeat = action.repeat ?? 1;
      for (let index = 0; index < repeat; index++) {
        if (index > 0) steps.push({ type: "sleep", ms: MIRRORING_REPEAT_GAP_MS });
        for (const step of chordSteps(chord)) {
          steps.push(step.type === "key" ? { ...step, source: "hid" } : step);
          if (repeat > 1 && step.type === "key" && step.down && step.keyCode === chord.keyCode) {
            steps.push({ type: "sleep", ms: MIRRORING_REPEAT_HOLD_MS });
          }
        }
      }
      return { steps, activate: false };
    }
    case "type": {
      const window = frontMirroringWindow(context.scene);
      if (window === undefined) return undefined;
      const pointer = mirroringPointerTarget(window, context.cursor, context.lastPoint);
      return { steps: mirroringTypeSteps(action.text, pointer), activate: false };
    }
    default:
      return undefined;
  }
}
