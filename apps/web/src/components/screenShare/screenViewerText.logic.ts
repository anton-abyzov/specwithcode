/**
 * Typing as characters on a controlled Mac (1519 `text`), with no DOM in here.
 *
 * Keys go as physical keys by default, and the controlled Mac's own layout and input method make
 * the characters. "As characters" sends the character each key typed on this device's layout
 * instead, as text the Mac posts whatever its layout. Shortcuts and keys that type no character
 * still go as keys. "Type text…" types a whole text the same way, in paced records.
 *
 * Each viewer remembers its choice. The layout hint compares what the same keys type on both
 * sides, never layout names: names come in each Mac's own language, and two layouts with
 * different names can type the same letters (ABC and U.S.).
 */
import {
  isWellFormedText,
  SCREEN_SHARE_LAYOUT_SAMPLE_CODES,
  SCREEN_SHARE_TEXT_MAX,
  type ScreenShareInputEvent,
  type ScreenShareInputSource,
} from "@specweave-studio/contracts";

export type ScreenViewerKeysMode = "keys" | "characters";

export const KEYS_MODE_STORAGE_KEY = "specwithcode:screen-share:keys";

/** The remembered choice; anything else, or no storage, is keys. */
export const readKeysMode = (
  storage: Pick<Storage, "getItem"> | undefined,
): ScreenViewerKeysMode => {
  try {
    return storage?.getItem(KEYS_MODE_STORAGE_KEY) === "characters" ? "characters" : "keys";
  } catch {
    return "keys";
  }
};

export const writeKeysMode = (
  storage: Pick<Storage, "setItem"> | undefined,
  mode: ScreenViewerKeysMode,
): void => {
  try {
    storage?.setItem(KEYS_MODE_STORAGE_KEY, mode);
  } catch {
    // Not kept: the next view starts with keys.
  }
};

/** As much of `navigator.keyboard` as reading the layout needs. */
export interface LayoutKeyboard {
  readonly getLayoutMap?: () => Promise<{ get(code: string): string | undefined }>;
}

/**
 * What this device's layout types on each sampled key (in `SCREEN_SHARE_LAYOUT_SAMPLE_CODES`
 * order, "" for a key it does not map), or null when the browser cannot say. Only Chromium has
 * `getLayoutMap`, and only some of the time; nothing is guessed when it is missing.
 */
export const readLayoutKeys = async (
  keyboard: LayoutKeyboard | undefined,
): Promise<ReadonlyArray<string> | null> => {
  if (keyboard?.getLayoutMap === undefined) return null;
  try {
    const map = await keyboard.getLayoutMap();
    const keys = SCREEN_SHARE_LAYOUT_SAMPLE_CODES.map((code) => map.get(code) ?? "");
    return keys.every((key) => key === "") ? null : keys;
  } catch {
    return null;
  }
};

/** At most this many differing keys are shown in the hint. */
const HINT_KEYS = 6;

export type ScreenViewerLayoutHint =
  /** The same keys type different characters here and there. */
  | {
      readonly kind: "differs";
      readonly name: string;
      readonly theirs: string;
      readonly ours: string;
    }
  /** This device's layout could not be read: only the Mac's input source is named. */
  | { readonly kind: "name"; readonly name: string };

/**
 * What the bar says about layouts while typing as keys: that the same keys type other characters
 * there, with the keys that differ, or only the Mac's input source when this device's layout
 * cannot be read. Nothing when they match, when the Mac did not say, or when typing as characters.
 */
export const screenViewerLayoutHint = (input: {
  readonly source: ScreenShareInputSource | undefined;
  readonly own: ReadonlyArray<string> | null;
  readonly mode: ScreenViewerKeysMode;
}): ScreenViewerLayoutHint | null => {
  const { source, own, mode } = input;
  if (mode === "characters" || source === undefined) return null;
  const theirs = source.keys;
  if (own === null || theirs === undefined || theirs.length !== own.length)
    return { kind: "name", name: source.name };
  const differ = own
    .map((key, index) => [theirs[index]!, key] as const)
    .filter(([there, here]) => there.toLowerCase() !== here.toLowerCase());
  if (differ.length === 0) return null;
  const shown = differ.slice(0, HINT_KEYS);
  return {
    kind: "differs",
    name: source.name,
    theirs: shown.map(([there]) => there).join(""),
    ours: shown.map(([, here]) => here).join(""),
  };
};

/** The most text "Type text…" takes, in UTF-16 code units. */
export const TYPE_TEXT_MAX = 10_000;
/** "Type text…" sends one record this often: about 20 a second, well under the machine's limit. */
export const TYPE_TEXT_RECORD_MS = 50;
/**
 * Events in one "Type text…" record. The machine's helper takes 64 per command and drops a
 * command that waited over a second; four text events (80 code units at most) each 50 ms keep
 * it far from both.
 */
export const TYPE_TEXT_EVENTS_PER_RECORD = 4;

/** One record of typed text, and how many characters it carries (for the progress). */
export interface TypeTextRecord {
  readonly events: ReadonlyArray<ScreenShareInputEvent>;
  readonly characters: number;
}

const graphemes = (text: string): Array<string> =>
  typeof Intl.Segmenter === "function"
    ? Array.from(
        new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
        (part) => part.segment,
      )
    : [...text];

/** C0 and C1 controls, and DEL: dropped from typed text unless they are a line break or a tab. */
// oxlint-disable-next-line no-control-regex -- control characters are what this drops
const CONTROL = /^[\u0000-\u001f\u007f-\u009f]$/;

const press = (code: string): Array<ScreenShareInputEvent> => [
  { t: "key", code, down: true },
  { t: "key", code, down: false },
];

/**
 * "Type text…": the text as paced records. Line breaks (`\r\n`, `\r`, `\n`) go as Return and tabs
 * as Tab, pressed and let go; other control characters are dropped; everything else goes as text
 * events of at most `SCREEN_SHARE_TEXT_MAX` code units, never splitting a character (a grapheme
 * longer than that is split between its code points). Text over `TYPE_TEXT_MAX` is cut there.
 */
export const typeTextRecords = (text: string): Array<TypeTextRecord> => {
  const source = text.slice(0, TYPE_TEXT_MAX).replace(/\r\n?/g, "\n");
  // Events, each with the characters it carries; a key's press and release stay together.
  const units: Array<{ events: Array<ScreenShareInputEvent>; characters: number }> = [];
  let buffer = "";
  let buffered = 0;
  const flush = () => {
    if (buffer !== "") units.push({ events: [{ t: "text", text: buffer }], characters: buffered });
    buffer = "";
    buffered = 0;
  };
  for (const part of graphemes(source)) {
    if (part === "\n" || part === "\t") {
      flush();
      units.push({ events: press(part === "\n" ? "Enter" : "Tab"), characters: 1 });
      continue;
    }
    const kept = [...part]
      .filter((point) => !CONTROL.test(point) && isWellFormedText(point))
      .join("");
    if (kept === "") continue;
    if (buffer.length + kept.length > SCREEN_SHARE_TEXT_MAX) flush();
    if (kept.length <= SCREEN_SHARE_TEXT_MAX) {
      buffer += kept;
      buffered += 1;
      continue;
    }
    // One character longer than an event holds (a long emoji sequence): by code points.
    for (const point of kept) {
      if (buffer.length + point.length > SCREEN_SHARE_TEXT_MAX) flush();
      buffer += point;
    }
    buffered += 1;
  }
  flush();
  const records: Array<TypeTextRecord> = [];
  let events: Array<ScreenShareInputEvent> = [];
  let characters = 0;
  for (const unit of units) {
    if (events.length + unit.events.length > TYPE_TEXT_EVENTS_PER_RECORD) {
      records.push({ events, characters });
      events = [];
      characters = 0;
    }
    events.push(...unit.events);
    characters += unit.characters;
  }
  if (events.length > 0) records.push({ events, characters });
  return records;
};

export type TypeTextState = "typing" | "done" | "stopped";

/**
 * One "Type text…" run: a record per step, until the text is typed or it is stopped. It stops
 * for good on the first record that was not sent (control ended, the Mac locked, the display
 * changed) and never goes on after an unlock: the rest of the text is not typed later.
 */
export class TypeTextRun {
  private next = 0;
  private typedCharacters = 0;
  private current: TypeTextState;
  readonly total: number;

  constructor(private readonly records: ReadonlyArray<TypeTextRecord>) {
    this.total = records.reduce((sum, record) => sum + record.characters, 0);
    this.current = records.length === 0 ? "done" : "typing";
  }

  get state(): TypeTextState {
    return this.current;
  }

  get typed(): number {
    return this.typedCharacters;
  }

  /**
   * Sends the next record. One the session did not send stops the run, even after the last
   * record went out, and its characters are not counted as typed.
   */
  step(send: (events: ReadonlyArray<ScreenShareInputEvent>, dropped: () => void) => void): void {
    if (this.current !== "typing") return;
    const record = this.records[this.next];
    if (record === undefined) {
      this.current = "done";
      return;
    }
    this.next += 1;
    this.typedCharacters += record.characters;
    if (this.next >= this.records.length) this.current = "done";
    send(record.events, () => {
      this.current = "stopped";
      this.typedCharacters -= record.characters;
    });
  }

  /** Nothing more is sent. */
  stop(): void {
    if (this.current === "typing") this.current = "stopped";
  }
}
