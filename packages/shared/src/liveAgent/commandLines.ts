/**
 * The planner writes one command per line. This module holds the line grammar, a lenient parser
 * for what models actually write, and a streaming `LineParser` that hands out each line as soon as
 * its newline arrives. A line is an `AgentCommand` (input), an `InkCommand` (drawing only), a
 * hand-off offer, `say`, `done` or a note. The parser never lets a cut-off quoted string, an
 * off-frame point or an unknown key through. `drag`, `draw`, `handwrite`, `text`, `ink` and
 * `place` follow the t83 contract, section 3; held keys and releases are not supported.
 */
import {
  DRAG_MODIFIERS,
  INK_COLOURS,
  isVisitUrl,
  WINDOW_ACTIONS,
  type AgentCommand,
  type DragModifier,
  type HistoryOutcome,
  type InkColour,
  type InkCommand,
  type LiveAgentHistoryLine,
  type LiveAgentMode,
  type MouseButton,
  type Point,
  type WindowAction,
} from "./protocol.ts";
import { checkHandwriteText, handwriteAt, handwriteCommands } from "./handwriting.ts";
import {
  countPoints,
  gestureMs,
  parsePath,
  StrokeError,
  strokesBox,
  type DrawCommand,
} from "./strokes.ts";
import { formatSlot, readSlot, type PlaceDisplay, type WindowSlot } from "./windowSlots.ts";
import {
  LIVE_AGENT_DRAG_HOLD_MS,
  LIVE_AGENT_DRAW_SPEED,
  LIVE_AGENT_INK_TEXT_SIZE,
  LIVE_AGENT_INK_WIDTH,
  LIVE_AGENT_MAX_DRAG_HOLD_MS,
  LIVE_AGENT_MAX_DRAG_MS,
  LIVE_AGENT_MAX_DRAG_VIA,
  LIVE_AGENT_MAX_DRAW_SPEED,
  LIVE_AGENT_MAX_GESTURE_MS,
  LIVE_AGENT_MAX_INK_TEXT,
  LIVE_AGENT_MAX_INK_TEXT_LINES,
  LIVE_AGENT_MAX_INK_TEXT_SIZE,
  LIVE_AGENT_MAX_INK_WIDTH,
  LIVE_AGENT_MAX_STROKE_POINTS,
  LIVE_AGENT_MAX_STROKES,
  LIVE_AGENT_MIN_DRAG_MS,
  LIVE_AGENT_MIN_DRAW_SPEED,
  LIVE_AGENT_MIN_INK_TEXT_SIZE,
  LIVE_AGENT_GRID,
  LIVE_AGENT_MAX_COMMAND_LINE,
  LIVE_AGENT_MAX_HANDOFF_TEXT,
  LIVE_AGENT_MAX_HISTORY_LINE,
  LIVE_AGENT_MAX_INK_LABEL,
  LIVE_AGENT_MAX_INK_RADIUS,
  LIVE_AGENT_MAX_OPEN_NAME,
  LIVE_AGENT_MAX_SAY_TEXT,
  LIVE_AGENT_MAX_SCROLL_PX,
  LIVE_AGENT_MAX_TURN_LINES,
  LIVE_AGENT_MAX_TURN_TEXT,
  LIVE_AGENT_MAX_TYPE_TEXT,
  LIVE_AGENT_MAX_TYPING_MS,
  LIVE_AGENT_MAX_WAIT_MS,
  typingBudgetMs,
} from "./limits.ts";

export {
  LIVE_AGENT_GRID,
  LIVE_AGENT_MAX_COMMAND_LINE,
  LIVE_AGENT_MAX_HANDOFF_TEXT,
  LIVE_AGENT_MAX_INK_LABEL,
  LIVE_AGENT_MAX_OPEN_NAME,
  LIVE_AGENT_MAX_SAY_TEXT,
  LIVE_AGENT_MAX_SCROLL_PX,
  LIVE_AGENT_MAX_TURN_LINES,
  LIVE_AGENT_MAX_TURN_TEXT,
  LIVE_AGENT_MAX_TYPE_TEXT,
  LIVE_AGENT_MAX_WAIT_MS,
} from "./limits.ts";

export interface FrameSize {
  readonly width: number;
  readonly height: number;
}

export interface ParseOptions {
  /** The model writes coordinates on a 0-1000 grid; they are converted to frame pixels. */
  readonly grid?: boolean;
  /** Element ids offered this turn. Absent means no table was offered. */
  readonly elements?: ReadonlySet<number> | readonly number[];
  /**
   * What the helper's hello listed. When given, a line that needs a t83 capability the helper
   * lacks is rejected (`gestureCapability`), so no new verb or shape reaches an older helper.
   */
  readonly capabilities?: ReadonlySet<string> | readonly string[];
}

/** The t83 capability a parsed line needs, or null. */
export function gestureCapability(result: LineResult): string | null {
  if (result.kind === "handwrite") return "draw";
  if (result.kind === "place") return "place";
  if (result.kind === "command") {
    const verb = result.command.verb;
    return verb === "drag" || verb === "draw" || verb === "place" ? verb : null;
  }
  if (result.kind !== "ink") return null;
  const ink = result.ink;
  if (ink.shape === "text") return ink.stay ? "inkStay" : "inkText";
  if (ink.shape === "path") return ink.stay ? "inkStay" : "inkPath";
  return "colour" in ink && ink.colour !== undefined ? "inkPath" : null;
}

const CAPABILITY_WORDS: Readonly<Record<string, string>> = {
  drag: "drag",
  draw: "draw",
  place: "place windows",
  inkText: "write on the screen",
  inkPath: "draw on the screen",
  inkStay: "keep marks on the screen",
};

const has = (list: ReadonlySet<string> | readonly string[], item: string) =>
  Array.isArray(list) ? list.includes(item) : (list as ReadonlySet<string>).has(item);

export interface LineParserOptions extends ParseOptions {
  /**
   * Fix 7: the first rejected line ends the reply. It is emitted, `stoppedAtReject` is set and
   * nothing after it is emitted, the tail included; the caller cancels the turn.
   */
  readonly stopAtReject?: boolean;
}

export type LineResult =
  | {
      readonly kind: "command";
      readonly command: AgentCommand;
      /** The command in frame pixels, as the gate, executor and history see it. */
      readonly canonical: string;
      /** The line as the model wrote it after cleanup, in its own coordinate space. */
      readonly written: string;
    }
  | { readonly kind: "ink"; readonly ink: InkCommand; readonly canonical: string }
  /** An offer only: the person edits it and a physical click sends it. */
  | { readonly kind: "handoff"; readonly text: string }
  /**
   * `open folder "name" ["App name"]`: a project or folder by name, never a path. The desktop
   * finds it (`matchFolder`) and runs an `openFolder` command with the path it chose.
   */
  | { readonly kind: "openFolder"; readonly name: string; readonly app: string | null }
  /**
   * `handwrite X Y W H "text"`: the words as the `draw` commands the desktop runs, in order,
   * already made by `handwriteCommands` and checked against every `draw` limit.
   */
  | {
      readonly kind: "handwrite";
      readonly text: string;
      readonly box: {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      };
      readonly slant: number;
      readonly speed: number;
      readonly commands: readonly DrawCommand[];
      readonly canonical: string;
    }
  /**
   * `place "App" ["Title"] SLOT [on ...]`: one window by name. The desktop merges the place lines
   * of a turn, resolves each name among running apps (`matchApp`) and runs one `place` command.
   */
  | { readonly kind: "place"; readonly place: PlaceAsk; readonly canonical: string }
  | { readonly kind: "say"; readonly text: string }
  | { readonly kind: "done"; readonly summary: string }
  | { readonly kind: "note" }
  | { readonly kind: "prose" }
  | { readonly kind: "reject"; readonly reason: string };

export type ParsedLine = LineResult & { readonly line: string };

/** One window a `place` line names, before the desktop resolves the app. */
export interface PlaceAsk {
  /** The app's name as written, never a bundle id. */
  readonly app: string;
  /** Picks one of the app's windows by a part of its title; null for its front window. */
  readonly title: string | null;
  readonly slot: WindowSlot;
  readonly display: PlaceDisplay;
  /**
   * The bundle id of the open app the person picked after a question about a tie. Set on this Mac
   * only, never read from a line or written into one.
   */
  readonly chosen?: string;
}

// ---------------------------------------------------------------------------------------------
// Keys

export const MODIFIER_KEYS = ["cmd", "ctrl", "alt", "shift", "fn"] as const;
export type ModifierKey = (typeof MODIFIER_KEYS)[number];
const NAMED_KEYS = [
  "return",
  "enter",
  "tab",
  "space",
  "escape",
  "delete",
  "backspace",
  "up",
  "down",
  "left",
  "right",
  "home",
  "end",
  "pageup",
  "pagedown",
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
] as const;

const KEY_ALIASES: Readonly<Record<string, string>> = {
  cmd: "cmd",
  command: "cmd",
  meta: "cmd",
  "⌘": "cmd",
  ctrl: "ctrl",
  control: "ctrl",
  "⌃": "ctrl",
  alt: "alt",
  option: "alt",
  opt: "alt",
  "⌥": "alt",
  shift: "shift",
  "⇧": "shift",
  fn: "fn",
  esc: "escape",
  spacebar: "space",
  arrowup: "up",
  uparrow: "up",
  arrowdown: "down",
  downarrow: "down",
  arrowleft: "left",
  leftarrow: "left",
  arrowright: "right",
  rightarrow: "right",
  pgup: "pageup",
  pgdn: "pagedown",
  plus: "+",
  minus: "-",
  equals: "=",
};
const NAMED = new Set<string>([...MODIFIER_KEYS, ...NAMED_KEYS]);
const MODIFIER_ORDER = new Map<string, number>(MODIFIER_KEYS.map((key, i) => [key, i]));

const printable = (key: string): boolean => {
  if (key.length !== 1) return false;
  const code = key.charCodeAt(0);
  return code >= 0x21 && code <= 0x7e;
};

/** A canonical key name: a modifier, a named key, or one printable ASCII character in lower case. */
export function isCanonicalKey(key: string): boolean {
  return NAMED.has(key) || (printable(key) && key === key.toLowerCase());
}

export function isModifierKey(key: string): key is ModifierKey {
  return MODIFIER_ORDER.has(key);
}

/** One spoken or written key name to its canonical form, or null when it is not a key. */
export function normalizeKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (printable(trimmed)) return trimmed.toLowerCase();
  const lower = trimmed.toLowerCase().replace(/[\s_-]+/g, "");
  const key = KEY_ALIASES[lower] ?? lower;
  return isCanonicalKey(key) ? key : null;
}

/**
 * `cmd+shift+t` style chord to canonical keys (modifiers first), or null. The plus key itself is
 * written `plus` (`cmd+plus`); a trailing `++` (`cmd++`) or a bare `+` also reads as that key.
 */
export function parseChord(text: string): readonly string[] | null {
  const spelled = text.trim() === "+" ? "plus" : text.replace(/\+\s*\+\s*$/, "+plus");
  const parts = spelled.split("+").map((part) => part.trim());
  if (parts.length === 0 || parts.length > 5) return null;
  const modifiers: string[] = [];
  let main: string | null = null;
  for (const part of parts) {
    if (!part) return null;
    const key = normalizeKey(part);
    if (!key) return null;
    if (isModifierKey(key)) {
      if (modifiers.includes(key)) return null;
      modifiers.push(key);
    } else {
      if (main !== null) return null;
      main = key;
    }
  }
  modifiers.sort((a, b) => (MODIFIER_ORDER.get(a) ?? 0) - (MODIFIER_ORDER.get(b) ?? 0));
  return main === null ? modifiers : [...modifiers, main];
}

// ---------------------------------------------------------------------------------------------
// Formatting

/** Canonical keys as one chord; the plus key is written `plus` so `parseChord` reads it back. */
export function formatKeys(keys: readonly string[]): string {
  return keys.map((key) => (key === "+" ? "plus" : key)).join("+");
}

export function quoteText(text: string): string {
  return `"${text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")}"`;
}

/**
 * One command as a canonical line. Local layouts (`arrange`) are never accepted from the planner;
 * `window` acts only on the front window, so the planner may write it.
 */
export function formatCommand(command: AgentCommand): string {
  switch (command.verb) {
    case "move":
      return `move ${command.x} ${command.y}`;
    case "click":
      if (command.button === "left" && command.count === 2)
        return `double ${command.x} ${command.y}`;
      return [
        `click ${command.x} ${command.y}`,
        ...(command.button === "left" ? [] : [command.button]),
        ...(command.count > 1 ? [`x${command.count}`] : []),
      ].join(" ");
    case "scroll":
      return `scroll ${command.x} ${command.y} ${command.dx} ${command.dy}`;
    case "type":
      return `type ${quoteText(command.text)}`;
    case "press":
      return `press ${formatKeys(command.keys)}`;
    case "wait":
      return `wait ${command.ms}`;
    case "arrange":
      return "arrange " + JSON.stringify([command.layout, ...command.apps]);
    case "window":
      return `window ${command.action}`;
    case "open":
      return `open ${quoteText(command.name)}`;
    case "openFolder": {
      // The folder's own name only: a path never reaches a model, the decider or the history.
      const name = command.path.slice(command.path.lastIndexOf("/") + 1);
      return command.app === null
        ? `open folder ${quoteText(name)}`
        : `open folder ${quoteText(name)} ${quoteText(command.app)}`;
    }
    case "openFile": {
      // The file's own name only. No command line parses back to this verb: only the desktop
      // writes it, with a path it found.
      const name = command.path.slice(command.path.lastIndexOf("/") + 1);
      return command.app === null
        ? `open file ${quoteText(name)}`
        : `open file ${quoteText(name)} ${quoteText(command.app)}`;
    }
    case "visit":
      return command.app === null
        ? `visit ${quoteText(command.url)}`
        : `visit ${quoteText(command.url)} ${quoteText(command.app)}`;
    case "pressElement":
      return `press #${command.n}`;
    case "typeElement":
      return `type #${command.n} ${quoteText(command.text)}`;
    case "focusElement":
      return `focus #${command.n}`;
    case "drag":
      return [
        `drag ${command.x1} ${command.y1} ${command.x2} ${command.y2}`,
        ...(command.via.length > 0 ? ["via", ...command.via.map((p) => `${p.x} ${p.y}`)] : []),
        command.button,
        `hold ${command.holdMs}`,
        ...(command.ms === null ? [] : [`ms ${command.ms}`]),
        ...(command.mods.length > 0 ? [`with ${command.mods.join("+")}`] : []),
      ].join(" ");
    case "draw":
      return `draw ${quoteText(formatPath(command.strokes))} speed ${command.speed}`;
    case "place":
      return command.targets
        .map((target) =>
          formatPlace({
            app: target.bundleId,
            title: target.title,
            slot: target.slot,
            display: target.display,
          }),
        )
        .join("; ");
  }
}

/** Strokes as the `M` and `L` path that reads back to them. */
export function formatPath(strokes: readonly (readonly Point[])[]): string {
  return strokes
    .map((stroke) => stroke.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" "))
    .join(" ");
}

/** One `place` line in canonical form. */
export function formatPlace(place: PlaceAsk): string {
  const display =
    place.display === "same"
      ? ""
      : typeof place.display === "number"
        ? ` on display ${place.display}`
        : ` on ${place.display}`;
  const title = place.title === null ? "" : ` ${quoteText(place.title)}`;
  return `place ${quoteText(place.app)}${title} ${formatSlot(place.slot)}${display}`;
}

/** One `handwrite` line in canonical form. */
export function formatHandwrite(
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  text: string,
  slant: number,
  speed: number,
): string {
  return `handwrite ${box.x} ${box.y} ${box.w} ${box.h} ${quoteText(text)} slant ${slant} speed ${speed}`;
}

const withLabel = (line: string, label: string | undefined, colour?: InkColour) =>
  [
    line,
    ...(colour === undefined ? [] : [colour]),
    ...(label === undefined ? [] : [quoteText(label)]),
  ].join(" ");

/** One ink command as a canonical line. `parseCommandLine` reads it back to the same ink. */
export function formatInk(ink: InkCommand): string {
  switch (ink.shape) {
    case "point":
      return withLabel(`point ${ink.x} ${ink.y}`, ink.label, ink.colour);
    case "pointElement":
      return withLabel(`point #${ink.n}`, ink.label, ink.colour);
    case "highlight":
      return withLabel(`highlight ${ink.x} ${ink.y} ${ink.w} ${ink.h}`, ink.label, ink.colour);
    case "circle":
      return withLabel(`circle ${ink.x} ${ink.y} ${ink.r}`, undefined, ink.colour);
    case "arrow":
      return withLabel(`arrow ${ink.x1} ${ink.y1} ${ink.x2} ${ink.y2}`, undefined, ink.colour);
    case "text":
      return [
        `text ${ink.x} ${ink.y} ${quoteText(ink.text)} ${ink.colour} size ${ink.size}`,
        ...(ink.hand ? ["hand"] : []),
        ...(ink.stay ? ["stay"] : []),
      ].join(" ");
    case "path":
      return [
        `ink ${quoteText(formatPath(ink.strokes))} ${ink.colour} width ${ink.width}`,
        ...(ink.stay ? ["stay"] : []),
      ].join(" ");
    case "clear":
      return "clear";
  }
}

// ---------------------------------------------------------------------------------------------
// Parsing one line

type Verb =
  | "move"
  | "click"
  | "double"
  | "rightclick"
  | "scroll"
  | "type"
  | "press"
  | "wait"
  | "open"
  | "visit"
  | "focus"
  | "window"
  | "point"
  | "highlight"
  | "circle"
  | "arrow"
  | "clear"
  | "drag"
  | "draw"
  | "handwrite"
  | "text"
  | "ink"
  | "place"
  | "handoff"
  | "unsupported"
  | "held"
  | "say"
  | "done"
  | "note";

const VERBS: Readonly<Record<string, Verb>> = {
  move: "move",
  hover: "move",
  mouse_move: "move",
  click: "click",
  double: "double",
  doubleclick: "double",
  double_click: "double",
  dblclick: "double",
  rightclick: "rightclick",
  right_click: "rightclick",
  scroll: "scroll",
  type: "type",
  write: "type",
  press: "press",
  key: "press",
  hotkey: "press",
  keypress: "press",
  wait: "wait",
  sleep: "wait",
  open: "open",
  launch: "open",
  visit: "visit",
  navigate: "visit",
  focus: "focus",
  window: "window",
  point: "point",
  highlight: "highlight",
  circle: "circle",
  arrow: "arrow",
  clear: "clear",
  drag: "drag",
  drag_to: "drag",
  dragto: "drag",
  drag_and_drop: "drag",
  draw: "draw",
  handwrite: "handwrite",
  text: "text",
  ink: "ink",
  place: "place",
  // Held keys and raw button events under the spellings models use; rejected so the next turn
  // hears why.
  hold: "held",
  release: "held",
  mousedown: "unsupported",
  mouse_down: "unsupported",
  mouseup: "unsupported",
  mouse_up: "unsupported",
  left_mouse_down: "unsupported",
  left_mouse_up: "unsupported",
  keydown: "unsupported",
  key_down: "unsupported",
  keyup: "unsupported",
  key_up: "unsupported",
  say: "say",
  done: "done",
  /** Only with a quoted summary or nothing; `finish typing ...` is narration. */
  finish: "done",
  note: "note",
};

/** Verbs whose argument is free text; written with a capital letter they need quotes. */
const TEXT_VERBS = new Set<Verb>(["say", "done", "note", "open", "visit", "handoff"]);

class LineError {
  readonly reason: string;
  /** Rejected even on a capitalised line, which otherwise reads as prose. */
  readonly always: boolean;
  constructor(reason: string, always = false) {
    this.reason = reason;
    this.always = always;
  }
}

const UNTERMINATED = "unterminated quoted string";

interface Token {
  readonly text: string;
  readonly quoted: boolean;
}

function readQuoted(source: string, start: number): { text: string; end: number } {
  let text = "";
  for (let i = start + 1; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === "\\" && i + 1 < source.length) {
      const next = source[i + 1]!;
      text += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next;
      i += 1;
    } else if (ch === '"') {
      return { text, end: i + 1 };
    } else {
      text += ch;
    }
  }
  throw new LineError(UNTERMINATED, true);
}

/** Splits arguments on spaces and commas outside quotes. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === " " || ch === "\t" || ch === ",") {
      i += 1;
    } else if (ch === '"') {
      const { text, end } = readQuoted(source, i);
      tokens.push({ text, quoted: true });
      i = end;
    } else {
      let j = i;
      while (j < source.length && !' \t,"'.includes(source[j]!)) j += 1;
      tokens.push({ text: source.slice(i, j), quoted: false });
      i = j;
    }
  }
  return tokens;
}

const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const CONTROL_EXCEPT_WHITESPACE = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** A free-text argument: one quoted string, or (lower-case lines only) the raw remainder. */
function textArgument(rest: string, capital: boolean, verb: string): string | null {
  const trimmed = rest.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"')) {
    const { text, end } = readQuoted(trimmed, 0);
    if (trimmed.slice(end).trim()) throw new LineError(`unexpected text after ${verb} string`);
    return text;
  }
  if (trimmed.includes('"')) {
    // An odd quote anywhere in a free-text argument means the stream cut it off.
    if ((trimmed.match(/(?<!\\)"/g) ?? []).length % 2 === 1)
      throw new LineError(UNTERMINATED, true);
  }
  if (capital) throw new LineError(`${verb} needs quoted text`);
  return trimmed;
}

/** A number as written. Callers check its range before they round it. */
function number(token: Token | undefined, what: string): number {
  if (!token || token.quoted || !/^[-+]?\d+(?:\.\d+)?$/.test(token.text))
    throw new LineError(`${what} must be a number`);
  const value = Number(token.text);
  if (!Number.isFinite(value) || Math.abs(value) > 2 ** 31)
    throw new LineError(`${what} is out of range`);
  return value;
}

function elementId(token: Token | undefined, opts: ParseOptions): number | null {
  if (!token || token.quoted) return null;
  const match = /^#(\d{1,6})$/.exec(token.text);
  if (!match) return null;
  const n = Number(match[1]);
  const offered = opts.elements;
  if (offered === undefined) throw new LineError("no element table this turn; use coordinates");
  const has = Array.isArray(offered)
    ? offered.includes(n)
    : (offered as ReadonlySet<number>).has(n);
  if (!has) throw new LineError(`#${n} is not in this turn's element table`);
  return n;
}

function noMore(tokens: readonly Token[], from: number): void {
  const extra = tokens[from];
  if (extra) throw new LineError(`unexpected '${extra.text.slice(0, 20)}'`);
}

class PointReader {
  readonly frame: FrameSize;
  readonly grid: boolean;
  constructor(frame: FrameSize, grid: boolean) {
    this.frame = frame;
    this.grid = grid;
  }

  /** The range is checked on the written value, so -0.4 is refused rather than rounded to 0. */
  axis(value: number, size: number, what: string): number {
    if (this.grid) {
      if (value < 0 || value > LIVE_AGENT_GRID)
        throw new LineError(`${what} is outside the 0-${LIVE_AGENT_GRID} grid`);
      return Math.min(size - 1, Math.floor((value / LIVE_AGENT_GRID) * size));
    }
    const rounded = Math.round(value);
    if (value < 0 || value >= size || rounded >= size)
      throw new LineError(`${what} is outside the screenshot`);
    return rounded;
  }

  point(tokens: readonly Token[], at: number): { x: number; y: number } {
    const x = number(tokens[at], "X");
    const y = number(tokens[at + 1], "Y");
    return {
      x: this.axis(x, this.frame.width, "X"),
      y: this.axis(y, this.frame.height, "Y"),
    };
  }

  /** A path point to frame pixels, refused off the frame like any other point. */
  mapper(): (x: number, y: number) => { x: number; y: number } {
    return (x, y) => ({
      x: this.axis(x, this.frame.width, "X"),
      y: this.axis(y, this.frame.height, "Y"),
    });
  }

  /** A width, height or radius of at least one pixel. */
  length(token: Token | undefined, size: number, what: string): number {
    const value = number(token, what);
    const max = this.grid ? LIVE_AGENT_GRID : size;
    if (value <= 0 || value > max) throw new LineError(`${what} must be 1 to ${max}`);
    const px = Math.round(this.grid ? (value / LIVE_AGENT_GRID) * size : value);
    if (px < 1) throw new LineError(`${what} must be at least one pixel`);
    return px;
  }
}

/** Read lazily: protocol.ts imports this module, so its lists are not ready at load time. */
const COLOURS = { has: (word: string) => (INK_COLOURS as readonly string[]).includes(word) };

function checkInkLabel(text: string): string {
  if (text.length === 0) throw new LineError("an ink label needs text");
  if (text.length > LIVE_AGENT_MAX_INK_LABEL)
    throw new LineError(`an ink label is at most ${LIVE_AGENT_MAX_INK_LABEL} characters`);
  if (CONTROL.test(text)) throw new LineError("an ink label must be one line");
  return text;
}

/**
 * What may follow an ink shape's geometry: one colour word and, for shapes that take one, one
 * quoted label, in either order.
 */
function inkTail(
  tokens: readonly Token[],
  at: number,
  withLabel: boolean,
): { readonly label?: string; readonly colour?: InkColour } {
  let label: string | undefined;
  let colour: InkColour | undefined;
  for (let i = at; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.quoted) {
      if (!withLabel || label !== undefined)
        throw new LineError(`unexpected '${token.text.slice(0, 20)}'`);
      label = checkInkLabel(token.text);
    } else if (COLOURS.has(token.text.toLowerCase()) && colour === undefined) {
      colour = token.text.toLowerCase() as InkColour;
    } else if (withLabel && label === undefined && !COLOURS.has(token.text.toLowerCase())) {
      throw new LineError("an ink label must be quoted");
    } else {
      throw new LineError(`unexpected '${token.text.slice(0, 20)}'`);
    }
  }
  return {
    ...(label === undefined ? {} : { label }),
    ...(colour === undefined ? {} : { colour }),
  };
}

/** Runs a stroke or handwriting step and turns its refusal into the line's reason. */
function strokeStep<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof StrokeError) throw new LineError(error.message);
    throw error;
  }
}

const NUMBER_TOKEN = /^[-+]?\d+(?:\.\d+)?$/;
const isNumberToken = (token: Token | undefined) =>
  !!token && !token.quoted && NUMBER_TOKEN.test(token.text);

/** A whole number option such as `hold 200`, checked against its range. */
function optionNumber(token: Token | undefined, what: string, min: number, max: number): number {
  const value = number(token, what);
  if (value < min || value > max) throw new LineError(`${what} is ${min} to ${max}`);
  return Math.round(value);
}

/** Options as `word` or `word VALUE`, each at most once, in any order. */
function readOptions(
  tokens: readonly Token[],
  at: number,
  handle: (word: string, next: Token | undefined) => number,
): void {
  const seen = new Set<string>();
  let i = at;
  while (i < tokens.length) {
    const token = tokens[i]!;
    const word = token.quoted ? "" : token.text.toLowerCase();
    const used = handle(word, tokens[i + 1]);
    if (used === 0) throw new LineError(`unexpected '${token.text.slice(0, 20)}'`);
    const group = COLOURS.has(word)
      ? "colour"
      : /^(?:left|right|middle)$/.test(word)
        ? "button"
        : word;
    if (seen.has(group)) throw new LineError(`'${word}' is given twice`);
    seen.add(group);
    i += used;
  }
}

/** A quoted name for `place`: 1 to 200 characters on one line. */
function placeName(token: Token, what: string): string {
  if (token.text.trim() === "" || token.text.length > LIVE_AGENT_MAX_OPEN_NAME)
    throw new LineError(`${what} must be 1 to ${LIVE_AGENT_MAX_OPEN_NAME} characters`);
  if (CONTROL.test(token.text)) throw new LineError(`${what} has control characters`);
  return token.text;
}

/** Ink text: 1 to 200 characters on at most 3 lines. */
function inkWords(text: string): string {
  if (text.trim().length === 0) throw new LineError("text needs words");
  if (text.length > LIVE_AGENT_MAX_INK_TEXT)
    throw new LineError(`text is at most ${LIVE_AGENT_MAX_INK_TEXT} characters`);
  if (text.split("\n").length > LIVE_AGENT_MAX_INK_TEXT_LINES)
    throw new LineError(`text is at most ${LIVE_AGENT_MAX_INK_TEXT_LINES} lines`);
  if (/[\t\r]/.test(text) || CONTROL_EXCEPT_WHITESPACE.test(text))
    throw new LineError("text has control characters");
  return text;
}

const withTail = <T extends InkCommand>(
  ink: T,
  tail: { readonly label?: string; readonly colour?: InkColour },
): T => ({ ...ink, ...tail });

function boundedText(text: string | null, max: number, verb: string): string {
  if (text === null || text.length === 0) throw new LineError(`${verb} needs text`);
  if (text.length > max) throw new LineError(`${verb} text is longer than ${max} characters`);
  if (CONTROL_EXCEPT_WHITESPACE.test(text))
    throw new LineError(`${verb} text has control characters`);
  return text;
}

/** `say` and `done` text is one line, as the helper wire requires. */
function oneLine(text: string, verb: string): string {
  if (CONTROL.test(text)) throw new LineError(`${verb} text must be one line`);
  return text;
}

function parseVerb(
  verb: Verb,
  rest: string,
  capital: boolean,
  frame: FrameSize,
  opts: ParseOptions,
): AgentCommand | LineResult {
  const points = new PointReader(frame, opts.grid === true);
  switch (verb) {
    case "say": {
      const text = boundedText(textArgument(rest, capital, verb), LIVE_AGENT_MAX_SAY_TEXT, verb);
      if (!text.trim()) throw new LineError("say needs text");
      return { kind: "say", text: oneLine(text, verb) };
    }
    case "done": {
      const text = rest.trim() ? textArgument(rest, capital, verb) : capital ? null : "";
      if (text === null) throw new LineError("done needs a quoted summary");
      if (text.length > LIVE_AGENT_MAX_SAY_TEXT) throw new LineError("done summary is too long");
      return { kind: "done", summary: oneLine(text, "done") };
    }
    case "handoff": {
      const text = boundedText(
        textArgument(rest, capital, "ask persi"),
        LIVE_AGENT_MAX_HANDOFF_TEXT,
        "ask persi",
      );
      if (!text.trim()) throw new LineError("ask persi needs text");
      return { kind: "handoff", text };
    }
    case "note":
      textArgument(rest, capital, verb);
      return { kind: "note" };
    case "open": {
      const folder = /^\s+(?:folder|project)(?=\s+")/i.exec(rest);
      if (folder) {
        const tokens = tokenize(rest.slice(folder[0].length));
        const name = tokens[0];
        const app = tokens[1];
        if (!name?.quoted || (app && !app.quoted))
          throw new LineError('use open folder "Folder name" ["App name"]');
        noMore(tokens, app ? 2 : 1);
        for (const part of app ? [name, app] : [name]) {
          if (part.text.trim() === "" || part.text.length > LIVE_AGENT_MAX_OPEN_NAME)
            throw new LineError("open folder names must be 1 to 200 characters");
          if (CONTROL.test(part.text))
            throw new LineError("open folder name has control characters");
        }
        // A name, never a path: the desktop chooses the folder.
        if (/[/\\~]/.test(name.text)) throw new LineError("open folder takes a name, not a path");
        return { kind: "openFolder", name: name.text, app: app ? app.text : null };
      }
      const name = boundedText(textArgument(rest, capital, verb), LIVE_AGENT_MAX_OPEN_NAME, verb);
      if (CONTROL.test(name)) throw new LineError("open name has control characters");
      // The planner quotes multiword application names. Never split an accidental second
      // command off the end of a line, or pass the joined text to the OS as an app name.
      if (rest.startsWith('"') || (!rest.trimStart().startsWith('"') && /[\s"]/.test(name))) {
        throw new LineError('use open "App name" on a line of its own');
      }
      // A web address is a page, not an app: it opens in the browser like `visit`.
      if (/^https?:\/\//i.test(name)) return visitCommand(name, null);
      return { verb: "open", name };
    }
    case "visit": {
      const tokens = tokenize(rest);
      const url = tokens[0];
      if (!url) throw new LineError('visit needs an address like "https://example.com/"');
      if (capital && !url.quoted) throw new LineError("visit needs a quoted address");
      const app = tokens[1];
      if (app && !app.quoted) throw new LineError('visit takes an optional quoted "App name"');
      noMore(tokens, app ? 2 : 1);
      if (app && (app.text.length === 0 || app.text.length > LIVE_AGENT_MAX_OPEN_NAME))
        throw new LineError("visit app name must be 1 to 200 characters");
      if (app && CONTROL.test(app.text))
        throw new LineError("visit app name has control characters");
      return visitCommand(url.text, app ? app.text : null);
    }
    default:
      break;
  }
  const tokens = tokenize(rest);
  switch (verb) {
    case "move": {
      const p = points.point(tokens, 0);
      noMore(tokens, 2);
      return { verb: "move", ...p };
    }
    case "click": {
      const n = elementId(tokens[0], opts);
      if (n !== null) {
        noMore(tokens, 1);
        return { verb: "pressElement", n };
      }
      const p = points.point(tokens, 0);
      let button: MouseButton = "left";
      let count: 1 | 2 | 3 = 1;
      let at = 2;
      const named = tokens[at]?.text.toLowerCase();
      if (named === "left" || named === "right" || named === "middle") {
        button = named;
        at += 1;
      }
      const extra = tokens[at];
      if (extra) {
        const times = /^(?:[x\u00d7]([1-3])|([1-3])x)$/i.exec(extra.text);
        if (!times || extra.quoted)
          throw new LineError(
            at === 2 && !/\d/.test(extra.text)
              ? `unknown button '${extra.text.slice(0, 20)}'`
              : "click count must be x1, x2 or x3",
          );
        count = Number(times[1] ?? times[2]) as 1 | 2 | 3;
        at += 1;
      }
      noMore(tokens, at);
      return { verb: "click", ...p, button, count };
    }
    case "double":
    case "rightclick": {
      const p = points.point(tokens, 0);
      noMore(tokens, 2);
      return verb === "double"
        ? { verb: "click", ...p, button: "left", count: 2 }
        : { verb: "click", ...p, button: "right", count: 1 };
    }
    case "scroll": {
      const p = points.point(tokens, 0);
      const dx = number(tokens[2], "DX");
      const dy = number(tokens[3], "DY");
      if (Math.abs(dx) > LIVE_AGENT_MAX_SCROLL_PX || Math.abs(dy) > LIVE_AGENT_MAX_SCROLL_PX)
        throw new LineError(`scroll is at most ${LIVE_AGENT_MAX_SCROLL_PX} px`);
      noMore(tokens, 4);
      return { verb: "scroll", ...p, dx: Math.round(dx), dy: Math.round(dy) };
    }
    case "type": {
      const n = elementId(tokens[0], opts);
      const textToken = tokens[n === null ? 0 : 1];
      if (!textToken || !textToken.quoted) throw new LineError("type needs quoted text");
      noMore(tokens, n === null ? 1 : 2);
      const text = boundedText(textToken.text, LIVE_AGENT_MAX_TYPE_TEXT, verb);
      // R3-3: text the helper cannot finish typing within the act's bounded time is refused
      // here, before any of it posts, never cut off part way.
      if (typingBudgetMs(text) > LIVE_AGENT_MAX_TYPING_MS)
        throw new LineError(`${verb} text takes too long to type in one step; split it`);
      return n === null ? { verb: "type", text } : { verb: "typeElement", n, text };
    }
    case "press": {
      const n = elementId(tokens[0], opts);
      if (n !== null) {
        noMore(tokens, 1);
        return { verb: "pressElement", n };
      }
      const chordText =
        tokens.length === 1 && tokens[0]!.quoted
          ? tokens[0]!.text
          : rest.trim().replace(/\s*\+\s*/g, "+");
      if (!chordText) throw new LineError("press needs a key");
      if (/\s/.test(chordText) || chordText.includes('"'))
        throw new LineError("press takes one chord like cmd+l");
      const keys = parseChord(chordText);
      if (!keys) throw new LineError(`unknown key '${chordText.slice(0, 30)}'`);
      return { verb: "press", keys };
    }
    case "wait": {
      const token = tokens[0];
      const stripped = token && /^(\d+(?:\.\d+)?)ms$/i.exec(token.text);
      const ms = number(stripped ? { text: stripped[1]!, quoted: false } : token, "MS");
      noMore(tokens, 1);
      if (ms < 0 || ms > LIVE_AGENT_MAX_WAIT_MS)
        throw new LineError(`wait is 0 to ${LIVE_AGENT_MAX_WAIT_MS} ms`);
      return { verb: "wait", ms: Math.round(ms) };
    }
    case "window": {
      const action = tokens[0]?.quoted ? undefined : tokens[0]?.text.toLowerCase();
      if (!action || !(WINDOW_ACTIONS as readonly string[]).includes(action))
        throw new LineError(`window takes one of ${WINDOW_ACTIONS.join(", ")}`);
      noMore(tokens, 1);
      return { verb: "window", action: action as WindowAction };
    }
    case "focus": {
      const n = elementId(tokens[0], opts);
      if (n === null) throw new LineError("focus needs an element like #3");
      noMore(tokens, 1);
      return { verb: "focusElement", n };
    }
    case "point": {
      const n = elementId(tokens[0], opts);
      if (n !== null)
        return inkResult(withTail({ shape: "pointElement", n }, inkTail(tokens, 1, true)));
      const p = points.point(tokens, 0);
      return inkResult(withTail({ shape: "point", ...p }, inkTail(tokens, 2, true)));
    }
    case "highlight": {
      const p = points.point(tokens, 0);
      const w = points.length(tokens[2], frame.width, "W");
      const h = points.length(tokens[3], frame.height, "H");
      if (p.x + w > frame.width || p.y + h > frame.height)
        throw new LineError("the highlight goes outside the screenshot");
      return inkResult(withTail({ shape: "highlight", ...p, w, h }, inkTail(tokens, 4, true)));
    }
    case "circle": {
      const p = points.point(tokens, 0);
      const r = points.length(tokens[2], Math.min(frame.width, frame.height), "R");
      const tail = inkTail(tokens, 3, false);
      if (
        r > LIVE_AGENT_MAX_INK_RADIUS ||
        p.x - r < 0 ||
        p.y - r < 0 ||
        p.x + r >= frame.width ||
        p.y + r >= frame.height
      )
        throw new LineError("the circle goes outside the screenshot");
      return inkResult(withTail({ shape: "circle", ...p, r }, tail));
    }
    case "arrow": {
      const a = points.point(tokens, 0);
      const b = points.point(tokens, 2);
      const tail = inkTail(tokens, 4, false);
      if (a.x === b.x && a.y === b.y) throw new LineError("an arrow needs two different points");
      return inkResult(withTail({ shape: "arrow", x1: a.x, y1: a.y, x2: b.x, y2: b.y }, tail));
    }
    case "clear":
      noMore(tokens, 0);
      return inkResult({ shape: "clear" });
    case "drag":
      return parseDrag(tokens, points);
    case "draw": {
      const path = tokens[0];
      if (!path?.quoted) throw new LineError('draw needs a quoted path like "M10 10 L200 10"');
      let speed = LIVE_AGENT_DRAW_SPEED;
      readOptions(tokens, 1, (word, next) => {
        if (word !== "speed") return 0;
        speed = optionNumber(next, "speed", LIVE_AGENT_MIN_DRAW_SPEED, LIVE_AGENT_MAX_DRAW_SPEED);
        return 2;
      });
      const strokes = strokeStep(() => parsePath(path.text, points.mapper()));
      const command: DrawCommand = { verb: "draw", strokes, speed, source: "path" };
      if (gestureMs(command) > LIVE_AGENT_MAX_GESTURE_MS)
        throw new LineError("the drawing takes too long for one step; split it");
      return command;
    }
    case "handwrite": {
      const p = points.point(tokens, 0);
      const w = points.length(tokens[2], frame.width, "W");
      const h = points.length(tokens[3], frame.height, "H");
      if (p.x + w > frame.width || p.y + h > frame.height)
        throw new LineError("the box goes outside the screenshot");
      const words = tokens[4];
      if (!words?.quoted) throw new LineError("handwrite needs quoted text");
      let slant = 8;
      let speed = LIVE_AGENT_DRAW_SPEED;
      readOptions(tokens, 5, (word, next) => {
        if (word === "slant") slant = optionNumber(next, "slant", -20, 30);
        else if (word === "speed")
          speed = optionNumber(next, "speed", LIVE_AGENT_MIN_DRAW_SPEED, LIVE_AGENT_MAX_DRAW_SPEED);
        else return 0;
        return 2;
      });
      const box = { x: p.x, y: p.y, w, h };
      const commands = strokeStep(() => handwriteCommands(words.text, box, { slant, speed }));
      return {
        kind: "handwrite",
        text: words.text,
        box,
        slant,
        speed,
        commands,
        canonical: formatHandwrite(box, words.text, slant, speed),
      };
    }
    case "text": {
      const p = points.point(tokens, 0);
      const words = tokens[2];
      if (!words?.quoted) throw new LineError('text needs quoted words: text X Y "words"');
      const text = inkWords(words.text);
      let colour: InkColour = "red";
      let size = LIVE_AGENT_INK_TEXT_SIZE;
      let hand = false;
      let stay = false;
      readOptions(tokens, 3, (word, next) => {
        if (COLOURS.has(word)) colour = word as InkColour;
        else if (word === "hand") hand = true;
        else if (word === "stay") stay = true;
        else if (word === "size") {
          size = points.length(next, frame.height, "size");
          if (size < LIVE_AGENT_MIN_INK_TEXT_SIZE || size > LIVE_AGENT_MAX_INK_TEXT_SIZE)
            throw new LineError(
              `size is ${LIVE_AGENT_MIN_INK_TEXT_SIZE} to ${LIVE_AGENT_MAX_INK_TEXT_SIZE} pixels`,
            );
          return 2;
        } else return 0;
        return 1;
      });
      if (hand) {
        const strokes = strokeStep(() => {
          checkHandwriteText(text, 8);
          return handwriteAt(text, p.x, p.y, size);
        });
        if (
          strokes.length > LIVE_AGENT_MAX_STROKES * 4 ||
          countPoints(strokes) > LIVE_AGENT_MAX_STROKE_POINTS
        )
          throw new LineError("the writing is too long to draw by hand; use fewer words");
        const box = strokesBox(strokes);
        if (box.x < 0 || box.y < 0 || box.x + box.w > frame.width || box.y + box.h > frame.height)
          throw new LineError("the writing goes outside the screenshot");
      }
      return inkResult({ shape: "text", ...p, text, colour, size, hand, stay });
    }
    case "ink": {
      const path = tokens[0];
      if (!path?.quoted) throw new LineError('ink needs a quoted path like "M10 10 L200 10"');
      let colour: InkColour = "red";
      let width = LIVE_AGENT_INK_WIDTH;
      let stay = false;
      readOptions(tokens, 1, (word, next) => {
        if (COLOURS.has(word)) colour = word as InkColour;
        else if (word === "stay") stay = true;
        else if (word === "width") {
          width = optionNumber(next, "width", 1, LIVE_AGENT_MAX_INK_WIDTH);
          return 2;
        } else return 0;
        return 1;
      });
      const strokes = strokeStep(() => parsePath(path.text, points.mapper(), { input: false }));
      return inkResult({ shape: "path", strokes, colour, width, stay });
    }
    case "place":
      return parsePlace(tokens);
    case "unsupported":
      throw new LineError("use drag or draw; held keys are not in this version");
    case "held":
      throw new LineError("held keys are not in this version");
    default:
      throw new LineError("unknown command");
  }
}

/** `drag X1 Y1 X2 Y2 [via X Y ...] [left|right|middle] [hold MS] [ms MS] [with shift|alt]`. */
function parseDrag(tokens: readonly Token[], points: PointReader): AgentCommand {
  const a = points.point(tokens, 0);
  const b = points.point(tokens, 2);
  const via: Point[] = [];
  let button: MouseButton = "left";
  let holdMs = LIVE_AGENT_DRAG_HOLD_MS;
  let ms: number | null = null;
  let mods: DragModifier[] = [];
  let at = 4;
  if (tokens[at]?.text.toLowerCase() === "via" && !tokens[at]!.quoted) {
    at += 1;
    while (isNumberToken(tokens[at])) {
      via.push(points.point(tokens, at));
      at += 2;
    }
    if (via.length === 0) throw new LineError("via needs points");
    if (via.length > LIVE_AGENT_MAX_DRAG_VIA)
      throw new LineError(`a drag goes through at most ${LIVE_AGENT_MAX_DRAG_VIA} points`);
  }
  readOptions(tokens, at, (word, next) => {
    switch (word) {
      case "left":
      case "right":
      case "middle":
        button = word;
        return 1;
      case "hold":
        holdMs = optionNumber(next, "hold", 0, LIVE_AGENT_MAX_DRAG_HOLD_MS);
        return 2;
      case "ms":
        ms = optionNumber(next, "ms", LIVE_AGENT_MIN_DRAG_MS, LIVE_AGENT_MAX_DRAG_MS);
        return 2;
      case "with": {
        const names = next && !next.quoted ? next.text.toLowerCase().split("+") : [];
        const keys = names.map((name) => (name === "option" || name === "opt" ? "alt" : name));
        if (
          keys.length === 0 ||
          !keys.every((key) => (DRAG_MODIFIERS as readonly string[]).includes(key)) ||
          new Set(keys).size !== keys.length
        )
          throw new LineError("a drag holds only shift or alt");
        mods = DRAG_MODIFIERS.filter((key) => keys.includes(key));
        return 2;
      }
      default:
        return 0;
    }
  });
  if (a.x === b.x && a.y === b.y) throw new LineError("a drag needs two different points");
  const command: AgentCommand = {
    verb: "drag",
    x1: a.x,
    y1: a.y,
    x2: b.x,
    y2: b.y,
    via,
    button,
    holdMs,
    ms,
    mods,
  };
  if (gestureMs(command) > LIVE_AGENT_MAX_GESTURE_MS)
    throw new LineError("the drag takes too long for one step");
  return command;
}

/** `place "App" ["Window title"] SLOT [on main|other|display N]`. */
function parsePlace(tokens: readonly Token[]): LineResult {
  const app = tokens[0];
  if (!app?.quoted) throw new LineError('use place "App name" SLOT');
  const name = placeName(app, "place app name");
  let at = 1;
  let title: string | null = null;
  if (tokens[1]?.quoted) {
    title = placeName(tokens[1], "place window title");
    at = 2;
  }
  let slot: WindowSlot | null = null;
  const first = tokens[at];
  if (first && !first.quoted && first.text.endsWith("%")) {
    const four = tokens.slice(at, at + 4);
    if (four.length === 4 && four.every((token) => !token.quoted))
      slot = readSlot(four.map((token) => token.text).join(" "));
    if (!slot) throw new LineError("a slot in percentages is X% Y% W% H%, each side at least 10%");
    at += 4;
  } else if (first && !first.quoted) {
    slot = readSlot(first.text);
    at += 1;
  }
  if (!slot)
    throw new LineError(
      "place takes a slot like left, right, top-left, left-third, center, fill or X% Y% W% H%",
    );
  let display: PlaceDisplay = "same";
  let on = false;
  if (tokens[at]?.text.toLowerCase() === "on" && !tokens[at]!.quoted) {
    on = true;
    at += 1;
  }
  const where = tokens[at];
  if (where && !where.quoted) {
    const word = where.text.toLowerCase();
    if (word === "main" || word === "other") {
      display = word;
      at += 1;
    } else if (word === "display") {
      display = optionNumber(tokens[at + 1], "display", 1, 16);
      at += 2;
    }
  }
  if (on && display === "same") throw new LineError("use on main, on other or on display N");
  noMore(tokens, at);
  if (slot === "same" && display === "same")
    throw new LineError("same needs another display, like on other");
  const place: PlaceAsk = { app: name, title, slot, display };
  return { kind: "place", place, canonical: formatPlace(place) };
}

/** A `visit` command, or a line error naming what the address may not have. */
function visitCommand(url: string, app: string | null): AgentCommand {
  if (!isVisitUrl(url))
    throw new LineError(
      "visit takes an https address on a public host name, with no port, query or fragment, up to 200 characters",
    );
  return { verb: "visit", url, app };
}

const inkResult = (ink: InkCommand): LineResult => ({
  kind: "ink",
  ink,
  canonical: formatInk(ink),
});

const BULLET = /^(?:[-*\u2022>]+\s+|\d{1,3}[.)]\s+)/;

const QUOTE_LIKE = /["\u201c\u201d\u201e\u201f\u2033]/g;

/**
 * Turns curly double quotes into straight ones only where they delimit the argument: the first
 * quote-like mark on the line and the last one. Quotes and apostrophes inside the text are kept, so
 * typed content is never changed.
 */
export function straightenDelimiterQuotes(line: string): string {
  const marks = [...line.matchAll(QUOTE_LIKE)].map((match) => match.index);
  if (marks.length === 0) return line;
  // Every quote-like mark is one UTF-16 unit, so string indexes are safe here.
  let out = line;
  for (const index of [marks[0]!, marks[marks.length - 1]!])
    out = `${out.slice(0, index)}"${out.slice(index + 1)}`;
  return out;
}

/** Removes the decoration models add around a command. */
function clean(line: string): string {
  let s = straightenDelimiterQuotes(line).trim();
  s = s.replace(BULLET, "");
  const inline = /^`{1,3}([^`].*?)`{1,3}$/.exec(s);
  if (inline) s = inline[1]!.trim();
  s = s.replace(BULLET, "");
  s = s.replace(/;+\s*$/, "").trim();
  // click(10, 20) and type("hi") call syntax.
  const call = /^([A-Za-z_]+)\s*\((.*)\)$/.exec(s);
  if (call) s = `${call[1]} ${call[2]}`;
  return s;
}

/**
 * Parses one planner line against the frame the model saw. A capitalised sentence that is not a
 * command is prose; a lower-case line that starts with a verb but does not parse is rejected with a
 * short reason; a cut-off quoted string is always rejected.
 */
export function parseCommandLine(
  line: string,
  frame: FrameSize,
  opts: ParseOptions = {},
): LineResult {
  if (line.length > LIVE_AGENT_MAX_COMMAND_LINE) return { kind: "reject", reason: "line too long" };
  const s = clean(line);
  if (!s || s.startsWith("#") || s.startsWith("//")) return { kind: "note" };
  // A bare "Done", "done." or "Finished!" ends the task with no summary.
  if (/^(?:done|finish|finished)[.!]*$/i.test(s)) return { kind: "done", summary: "" };
  const capital = /^[A-Z]/.test(s);
  let verb: Verb | undefined;
  let rest: string;
  // "double click", "double-click", "right-click" and "left click" before the one-word verbs.
  const compound = /^(left|right|double)(?:-|\s+)click(?=$|[\s"])/i.exec(s);
  const ask = /^ask\s+persi(?=$|[\s"])/i.exec(s);
  if (ask) {
    verb = "handoff";
    rest = s.slice(ask[0].length);
  } else if (compound) {
    const first = compound[1]!.toLowerCase();
    verb = first === "left" ? "click" : first === "right" ? "rightclick" : "double";
    rest = s.slice(compound[0].length);
  } else {
    const word = /^[A-Za-z_]+/.exec(s)?.[0];
    if (!word) return { kind: "prose" };
    rest = s.slice(word.length);
    if (rest && !/^[\s"]/.test(rest)) return { kind: "prose" };
    verb = VERBS[word.toLowerCase()];
    // `write "..."` types; `write X Y "..."` is writing on the screen or in an app.
    if (word.toLowerCase() === "write" && /^\s+[-+]?\d/.test(rest)) {
      if (capital) return { kind: "prose" };
      return {
        kind: "reject",
        reason: 'use text X Y "words" to write on the screen, or handwrite to write in an app',
      };
    }
    // "finish typing the address" is narration; the alias takes a quoted summary or nothing.
    if (word.toLowerCase() === "finish" && rest.trim() && !rest.trim().startsWith('"'))
      return { kind: "prose" };
  }
  if (!verb) return { kind: "prose" };
  if (
    !Number.isInteger(frame.width) ||
    !Number.isInteger(frame.height) ||
    frame.width < 1 ||
    frame.height < 1
  )
    return { kind: "reject", reason: "no frame size" };
  if (capital && TEXT_VERBS.has(verb) && !rest.trim().startsWith('"')) {
    // "Open the settings page to ..." is narration, unless a quote was cut off.
    if ((rest.match(/"/g) ?? []).length % 2 === 1) return { kind: "reject", reason: UNTERMINATED };
    return { kind: "prose" };
  }
  try {
    const parsed = parseVerb(verb, rest, capital, frame, opts);
    const result: LineResult =
      "kind" in parsed
        ? parsed
        : { kind: "command", command: parsed, canonical: formatCommand(parsed), written: s };
    const needs = opts.capabilities === undefined ? null : gestureCapability(result);
    if (needs !== null) {
      const missing =
        !has(opts.capabilities!, needs) ||
        (needs === "inkStay" &&
          !has(
            opts.capabilities!,
            result.kind === "ink" && result.ink.shape === "text" ? "inkText" : "inkPath",
          ));
      if (missing)
        return { kind: "reject", reason: `this Mac cannot ${CAPABILITY_WORDS[needs]} yet` };
    }
    return result;
  } catch (error) {
    if (!(error instanceof LineError)) throw error;
    if (error.always || !capital) return { kind: "reject", reason: error.reason };
    return { kind: "prose" };
  }
}

// ---------------------------------------------------------------------------------------------
// Streaming

/** Double quote marks, straight or curly, that are not escaped by a backslash. */
const unescapedQuotes = (line: string): number =>
  (line.match(/(?<!\\)["\u201c\u201d\u201e\u201f\u2033]/g) ?? []).length;

export const INSIDE_UNTERMINATED = "inside an unterminated quoted string";

/**
 * Feeds planner text in chunks and emits each newline-terminated line as soon as it is complete,
 * so the first command can run while the model keeps writing. Lines after `done` are dropped.
 *
 * A quoted string that runs past its newline is rejected, and every following line up to and
 * including the one that closes the quote (an odd number of unescaped quotes) is rejected with
 * `INSIDE_UNTERMINATED`: those lines are the model's text, never commands to run.
 *
 * A last line with no newline is released only by `end({ clean: true })`, after the stream ended
 * with a normal stop. A broken, over-length, refused or cancelled stream discards it: `click 3 4`
 * cut from `click 3 400` must never run.
 *
 * One turn may write `LIVE_AGENT_MAX_TURN_LINES` non-blank lines and `LIVE_AGENT_MAX_TURN_TEXT`
 * characters, and one line `LIVE_AGENT_MAX_COMMAND_LINE`. Past any of them, the parser emits one
 * reject (`too many lines`, `turn text too long` or `line too long`),
 * sets `overLimit` and ignores everything after it, the tail included; the caller cancels the turn.
 */
export class LineParser {
  #stoppedAtReject = false;
  #buffer = "";
  #done = false;
  #ended = false;
  #inQuote = false;
  #dropped = 0;
  #discardedTail = false;
  #received = 0;
  #lines = 0;
  #overLimit = false;
  readonly #frame: FrameSize;
  readonly #opts: LineParserOptions;

  constructor(frame: FrameSize, opts: LineParserOptions = {}) {
    this.#frame = frame;
    this.#opts = opts;
  }

  /** With `stopAtReject`: a line was rejected and nothing after it was emitted (fix 7). */
  get stoppedAtReject(): boolean {
    return this.#stoppedAtReject;
  }

  /** Non-blank lines dropped because they came after `done`. */
  get droppedAfterDone(): number {
    return this.#dropped;
  }

  /** `end` threw away an unterminated last line because the stream did not end cleanly. */
  get discardedTail(): boolean {
    return this.#discardedTail;
  }

  get finished(): boolean {
    return this.#done;
  }

  /** The turn wrote more lines or text than one turn may; nothing after the limit is emitted. */
  get overLimit(): boolean {
    return this.#overLimit;
  }

  #stopAt(reason: string, line: string, out: ParsedLine[]): void {
    out.push({ kind: "reject", reason, line: line.slice(0, 80) });
    this.#overLimit = true;
    this.#ended = true;
    this.#buffer = "";
  }

  push(chunk: string): ParsedLine[] {
    const out: ParsedLine[] = [];
    if (this.#ended) return out;
    if (this.#done) {
      this.#countDropped(chunk);
      return out;
    }
    this.#received += chunk.length;
    if (this.#received > LIVE_AGENT_MAX_TURN_TEXT) {
      this.#stopAt("turn text too long", this.#buffer + chunk, out);
      return out;
    }
    this.#buffer += chunk;
    for (;;) {
      const nl = this.#buffer.indexOf("\n");
      if (nl < 0) break;
      const line = this.#buffer.slice(0, nl);
      this.#buffer = this.#buffer.slice(nl + 1);
      this.#handle(line, out);
      if (this.#overLimit || this.#stoppedAtReject) return out;
      if (this.#done) {
        this.#countDropped(this.#buffer);
        this.#buffer = "";
        return out;
      }
    }
    if (this.#buffer.length > LIVE_AGENT_MAX_COMMAND_LINE) {
      // Its end is unknown: an open quote may run on for lines, so nothing after it is trusted.
      this.#stopAt("line too long", this.#buffer, out);
    }
    return out;
  }

  /**
   * The stream ended. `clean` is true only for a normal stop (`end` chunk with reason `stop`);
   * otherwise the unterminated last line is discarded and nothing is emitted.
   */
  end(options: { readonly clean: boolean }): ParsedLine[] {
    const out: ParsedLine[] = [];
    if (this.#ended) return out;
    this.#ended = true;
    const tail = this.#buffer;
    this.#buffer = "";
    if (this.#done) {
      this.#countDropped(tail);
      return out;
    }
    if (!options.clean) {
      if (tail.trim()) this.#discardedTail = true;
      return out;
    }
    this.#handle(tail, out);
    return out;
  }

  #countDropped(text: string): void {
    this.#dropped += text.split("\n").filter((line) => line.trim()).length;
  }

  #handle(raw: string, out: ParsedLine[]): void {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const trimmed = line.trim();
    if (trimmed) {
      this.#lines += 1;
      if (this.#lines > LIVE_AGENT_MAX_TURN_LINES) {
        this.#stopAt("too many lines", line, out);
        return;
      }
    }
    if (this.#inQuote) {
      if (unescapedQuotes(line) % 2 === 1) this.#inQuote = false;
      if (trimmed) out.push({ kind: "reject", reason: INSIDE_UNTERMINATED, line });
      return;
    }
    if (!trimmed) return;
    // A fence line (with or without a language tag) carries no command.
    if (/^`{3}[^`]*$/.test(trimmed)) return;
    const result = parseCommandLine(line, this.#frame, this.#opts);
    if (result.kind === "reject" && result.reason === "line too long") {
      // An over-long line may hold an open quote whose body follows as lines: stop the turn here.
      this.#stopAt("line too long", line, out);
      return;
    }
    if (result.kind === "done") this.#done = true;
    if (result.kind === "reject" && result.reason === UNTERMINATED) this.#inQuote = true;
    out.push({ ...result, line });
    if (result.kind === "reject" && this.#opts.stopAtReject === true) {
      this.#stoppedAtReject = true;
      this.#ended = true;
      this.#buffer = "";
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Modes

export type ModeAdmission =
  | { readonly admit: true; readonly simulated: boolean }
  | { readonly admit: false; readonly reason: string };

/**
 * Whether a parsed line may run in a mode. Guide admits only `say`, `done`, notes, ink, a hand-off
 * offer and `wait`: it never posts input. Dry run admits everything and marks every effect, and
 * the hand-off offer, as simulated. The helper refuses acting requests in Guide as well.
 */
export function allowedInMode(result: LineResult, mode: LiveAgentMode): ModeAdmission {
  switch (result.kind) {
    case "reject":
      return { admit: false, reason: result.reason };
    case "command":
      if (result.command.verb === "wait") return { admit: true, simulated: false };
      if (mode === "guide") return { admit: false, reason: "guide mode never acts" };
      return { admit: true, simulated: mode === "dry-run" };
    case "handoff":
      return { admit: true, simulated: mode === "dry-run" };
    case "handwrite":
    case "place":
    case "openFolder":
      // All become input commands: Guide never runs them, dry run only reports them.
      if (mode === "guide") return { admit: false, reason: "guide mode never acts" };
      return { admit: true, simulated: mode === "dry-run" };
    default:
      return { admit: true, simulated: false };
  }
}

// ---------------------------------------------------------------------------------------------
// History

const characters = (n: number) => `[${n} character${n === 1 ? "" : "s"}]`;

/** A drawing for the history: its size and box, so a long path never fills it. */
function strokeSummary(strokes: readonly (readonly Point[])[]): string {
  const box = strokesBox(strokes);
  const n = strokes.length;
  const p = countPoints(strokes);
  return `[${n} stroke${n === 1 ? "" : "s"}, ${p} point${p === 1 ? "" : "s"}] in ${box.x} ${box.y} ${box.w} ${box.h}`;
}

function bound(text: string, max: number): string {
  const flat = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}\u2026`;
}

/**
 * The bounded, redacted summary of a line for the next turn's history. Typed text and hand-off
 * text become their length, so a 2,000-character type fits and no typed secret is sent again.
 */
export function historyLine(
  result: LineResult,
  outcome: HistoryOutcome,
  reason?: string,
): LiveAgentHistoryLine {
  const line = (() => {
    switch (result.kind) {
      case "command": {
        const c = result.command;
        if (c.verb === "type") return `type ${characters(c.text.length)}`;
        if (c.verb === "typeElement") return `type #${c.n} ${characters(c.text.length)}`;
        if (c.verb === "draw") return `draw ${strokeSummary(c.strokes)}`;
        return result.canonical;
      }
      case "ink":
        if (result.ink.shape === "path")
          return `ink ${strokeSummary(result.ink.strokes)} ${result.ink.colour}`;
        return result.canonical;
      case "handwrite": {
        const b = result.box;
        return `handwrite ${b.x} ${b.y} ${b.w} ${b.h} ${characters([...result.text].length)}`;
      }
      case "place":
        return result.canonical;
      case "handoff":
        return `ask persi ${characters(result.text.length)}`;
      case "openFolder":
        return result.app === null
          ? `open folder ${quoteText(result.name)}`
          : `open folder ${quoteText(result.name)} ${quoteText(result.app)}`;
      case "say":
        return `say ${quoteText(result.text)}`;
      case "done":
        return "done";
      case "reject":
        return "rejected line";
      default:
        return result.kind;
    }
  })();
  const why = reason ?? (result.kind === "reject" ? result.reason : undefined);
  const summary = bound(line, LIVE_AGENT_MAX_HISTORY_LINE);
  const trimmedReason = why === undefined ? "" : bound(why, 200).trim();
  return trimmedReason
    ? { line: summary, outcome, reason: trimmedReason }
    : { line: summary, outcome };
}
