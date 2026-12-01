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
 * different names can type the same letters (ABC and U.S.). The hint names both sides: the Mac's
 * input source as it said it, and this device's layout when its keys match a well-known one.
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

/**
 * Layouts this device can name from what its keys type, for the hint's "this device uses …"
 * (1519 AC-46). The browser gives no input source name, so a layout outside this list is shown
 * by the characters its keys type instead. Each pattern follows
 * `SCREEN_SHARE_LAYOUT_SAMPLE_CODES` (Q W E R T Y A S Z M ; ' [ , . /); `_` matches any key,
 * for punctuation that moves between variants of one language's layout. Layouts that type the
 * same sampled keys (ABC, U.S., British) share the first name.
 */
const KNOWN_LAYOUTS: ReadonlyArray<{ readonly name: string; readonly pattern: string }> = [
  { name: "U.S.", pattern: "qwertyaszm;'[,./" },
  { name: "Russian", pattern: "йцукенфыяьжэ____" },
  { name: "Ukrainian", pattern: "йцукенфіяьжє____" },
  { name: "German", pattern: "qwertzasym\u00f6\u00e4____" },
  { name: "French", pattern: "azertyqsw,m_____" },
];

/** The name of this device's layout when it is a well-known one, else null. */
export const layoutNameOf = (keys: ReadonlyArray<string> | null): string | null => {
  if (keys === null || keys.length !== SCREEN_SHARE_LAYOUT_SAMPLE_CODES.length) return null;
  const typed = keys.map((key) => key.toLowerCase());
  return (
    KNOWN_LAYOUTS.find(({ pattern }) =>
      [...pattern].every((key, index) => key === "_" || key === typed[index]),
    )?.name ?? null
  );
};

export type ScreenViewerLayoutHint =
  /**
   * The same keys type different characters here and there. `ownName` names this device's layout
   * when it is a well-known one; otherwise the keys it types (`ours`) stand for it.
   */
  | {
      readonly kind: "differs";
      readonly name: string;
      readonly ownName: string | null;
      readonly theirs: string;
      readonly ours: string;
    }
  /**
   * The keys cannot be compared: the Mac's input source is named alone. `ownRead` says whether
   * this device's layout was read (the Mac sent no keys) or not (the browser cannot say);
   * `ownName` names it when it was read and is a well-known one.
   */
  | {
      readonly kind: "name";
      readonly name: string;
      readonly ownRead: boolean;
      readonly ownName: string | null;
    };

/**
 * What the bar says about layouts while typing as keys: that the same keys type other characters
 * there, naming both sides, with the keys that differ; or the Mac's input source and that this
 * device's layout cannot be read. Nothing when they match, when the Mac did not say, or when
 * typing as characters.
 */
export const screenViewerLayoutHint = (input: {
  readonly source: ScreenShareInputSource | undefined;
  readonly own: ReadonlyArray<string> | null;
  readonly mode: ScreenViewerKeysMode;
}): ScreenViewerLayoutHint | null => {
  const { source, own, mode } = input;
  if (mode === "characters" || source === undefined) return null;
  const theirs = source.keys;
  if (own === null) return { kind: "name", name: source.name, ownRead: false, ownName: null };
  if (theirs === undefined || theirs.length !== own.length)
    return { kind: "name", name: source.name, ownRead: true, ownName: layoutNameOf(own) };
  const differ = own
    .map((key, index) => [theirs[index]!, key] as const)
    .filter(([there, here]) => there.toLowerCase() !== here.toLowerCase());
  if (differ.length === 0) return null;
  const shown = differ.slice(0, HINT_KEYS);
  return {
    kind: "differs",
    name: source.name,
    ownName: layoutNameOf(own),
    theirs: shown.map(([there]) => there).join(""),
    ours: shown.map(([, here]) => here).join(""),
  };
};

/** The hint as one sentence, with `machine` the controlled Mac's name; `tx` translates. */
export const screenViewerLayoutHintText = (
  hint: ScreenViewerLayoutHint,
  machine: string,
  tx: (text: string, values: Record<string, string>) => string,
): string => {
  if (hint.kind === "name") {
    const values = { machine, name: hint.name };
    if (!hint.ownRead)
      return tx("{machine} types with {name}; this device's layout cannot be read.", values);
    return hint.ownName === null
      ? tx("{machine} types with {name}.", values)
      : // A name that ends in a full stop ("U.S.") ends the sentence too.
        tx("{machine} types with {name}, this device uses {ownName}.", {
          ...values,
          ownName: hint.ownName,
        }).replace(/\.\.$/u, ".");
  }
  const values = { machine, name: hint.name, theirs: hint.theirs, ours: hint.ours };
  return hint.ownName === null
    ? tx(
        "{machine} types with {name}, this device with another layout: these keys type {theirs} there and {ours} here.",
        values,
      )
    : tx(
        "{machine} types with {name}, this device uses {ownName}: these keys type {theirs} there and {ours} here.",
        { ...values, ownName: hint.ownName },
      );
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
  /**
   * The characters typed once each event, from the first, was posted: a character split over
   * events counts with its last part, and Return or Tab with its key-down.
   */
  readonly upTo: ReadonlyArray<number>;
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
  let upTo: Array<number> = [];
  let characters = 0;
  for (const unit of units) {
    if (events.length + unit.events.length > TYPE_TEXT_EVENTS_PER_RECORD) {
      records.push({ events, characters, upTo });
      events = [];
      upTo = [];
      characters = 0;
    }
    events.push(...unit.events);
    // A text event carries its characters; a key press types its one with the key-down.
    characters += unit.characters;
    for (const _event of unit.events) upTo.push(characters);
  }
  if (events.length > 0) records.push({ events, characters, upTo });
  return records;
};

export type TypeTextState = "typing" | "done" | "stopped";

/**
 * How one "Type text…" record went: typed whole on the machine (it said so), refused there (it
 * said so), or never sent from here (the run was stopped, control ended, the Mac locked, the
 * socket would not take it).
 */
export type TypeTextOutcome = "typed" | "refused" | "unsent";

/**
 * Why a run stopped before the end. `refused`: the machine refused a record and said how much of
 * it was posted first; `refused_partly`: it did not say, so the last record may be partly typed.
 */
export type TypeTextStop =
  | "stopped"
  | "refused"
  | "refused_partly"
  | "unsent"
  | "no_answer"
  | "ended";

/**
 * A record with no answer from the machine for this long stops the run: whether it was typed is
 * not known. Well past the helper's one second for a command that waited, and a picture being
 * drawn here first.
 */
export const TYPE_TEXT_ANSWER_MS = 5_000;

/** What "Type text…" needs of the view's session. */
export interface TypeTextLink {
  /** A new run: its number. */
  readonly start: () => number;
  /** An earlier input record has not gone yet: the next one waits (it never piles up). */
  readonly busy: () => boolean;
  /**
   * Sends one record; `done` is told once how it went, with a refusal how many of its events the
   * machine posted first.
   */
  readonly send: (
    typing: { readonly run: number; readonly seq: number },
    events: ReadonlyArray<ScreenShareInputEvent>,
    done: (outcome: TypeTextOutcome, posted?: number) => void,
  ) => void;
  /** Nothing more of the run is sent, including a record still waiting to go. */
  readonly stop: (run: number) => void;
}

/**
 * One "Type text…" run. One record at a time: the next goes only once the machine said the one
 * before was typed, and at most one each `TYPE_TEXT_RECORD_MS`. Only what the machine confirmed
 * counts as typed, and the run is done only once it confirmed the last record. A refusal, a
 * record not sent, no answer in time, a lock or the end of control stops it for good: the rest
 * of the text is never typed later, so it never lands with a hole in it.
 */
export class TypeTextRun {
  private nextIndex = 0;
  private typedCharacters = 0;
  private current: TypeTextState;
  private waiting: { readonly seq: number; readonly since: number } | null = null;
  private sentAt = Number.NEGATIVE_INFINITY;
  private stopReason: TypeTextStop | null = null;
  readonly total: number;

  constructor(
    private readonly records: ReadonlyArray<TypeTextRecord>,
    /** The run's number in the view's session. */
    readonly run: number,
  ) {
    this.total = records.reduce((sum, record) => sum + record.characters, 0);
    this.current = records.length === 0 ? "done" : "typing";
  }

  get state(): TypeTextState {
    return this.current;
  }

  /** Characters the machine said it typed. */
  get typed(): number {
    return this.typedCharacters;
  }

  get reason(): TypeTextStop | null {
    return this.stopReason;
  }

  /** The next record to send now, or null: still waiting on the last one, too soon, or over. */
  take(
    now: number,
  ): { readonly seq: number; readonly events: ReadonlyArray<ScreenShareInputEvent> } | null {
    if (this.current !== "typing" || this.waiting !== null) return null;
    if (now - this.sentAt < TYPE_TEXT_RECORD_MS) return null;
    const record = this.records[this.nextIndex];
    if (record === undefined) return null;
    const seq = this.nextIndex;
    this.nextIndex += 1;
    this.waiting = { seq, since: now };
    this.sentAt = now;
    return { seq, events: record.events };
  }

  /**
   * How record `seq` went. Typed: its characters count, even when Stop came after it was sent.
   * Refused: the characters of the events the machine posted before it refused count. Anything
   * but typed stops the run.
   */
  settle(seq: number, outcome: TypeTextOutcome, posted?: number): void {
    if (this.waiting?.seq !== seq) return;
    this.waiting = null;
    const record = this.records[seq]!;
    if (outcome === "refused") {
      if (posted !== undefined && posted > 0)
        this.typedCharacters += record.upTo[Math.min(posted, record.upTo.length) - 1]!;
      this.stop(posted === undefined ? "refused_partly" : "refused");
      // Stopped already (Stop came first): the reason still says a part may be typed.
      if (posted === undefined && this.stopReason === "stopped") this.stopReason = "refused_partly";
      return;
    }
    if (outcome !== "typed") return this.stop(outcome);
    this.typedCharacters += record.characters;
    if (this.current === "typing" && this.nextIndex >= this.records.length) this.current = "done";
  }

  /** No answer in time: whether the record was typed is not known, and the run stops. */
  expire(now: number): void {
    if (this.waiting === null || now - this.waiting.since <= TYPE_TEXT_ANSWER_MS) return;
    this.waiting = null;
    this.stop("no_answer");
  }

  /** Nothing more is sent. An answer already on its way still counts. */
  stop(reason: TypeTextStop = "stopped"): void {
    if (this.current !== "typing") return;
    this.current = "stopped";
    this.stopReason = reason;
  }
}
