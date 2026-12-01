/**
 * Turning pointer, wheel and key events in a viewer into the input a
 * controlled machine reads (1519). No DOM in here: the hook hands in numbers.
 *
 * Pointer places are fractions of the picture, so they mean the same on the
 * machine whatever size the picture is drawn here. Moves between two sends
 * are folded into the last one. A key or button never waits for the next
 * send: it goes at once, in order, with the moves queued before it (1519).
 * Whatever is held here is let go when this device stops controlling, loses
 * focus or hides the view.
 *
 * Scrolling, for a machine that reads `gestures`: the page sees no trackpad
 * phases, so they are read from the wheel events themselves. A trackpad's
 * scroll (and the momentum after it, which this device's system adds) begins
 * with its first event and ends after `GESTURE_QUIET_MS` without one; the
 * machine posts it as one gesture, so pages there rubber-band and two-finger
 * swipes go back and forward. A notched wheel sends whole steps. A pinch
 * (Chromium's wheel event with ctrlKey and no Control key held) is a zoom.
 * Fractions of a pixel are kept, not rounded away.
 */
import {
  isScreenShareText,
  SCREEN_SHARE_INPUT_MAX_EVENTS,
  SCREEN_SHARE_INPUT_PER_SECOND,
  SCREEN_SHARE_KEY_CODES,
  SCREEN_SHARE_KEY_CODES_2,
  type ScreenShareGesturePhase,
  type ScreenShareInputEvent,
} from "@specweave-studio/contracts";

/** How often batched pointer and wheel input is sent while controlling. Keys and buttons go at once. */
export const CONTROL_SEND_MS = 33;
/**
 * Records this viewer sends per second at most: below the machine's limit
 * (`SCREEN_SHARE_INPUT_PER_SECOND`), which drops whole records past it, a key-up with them.
 * Actions count against the machine's limit too, so some room is left for them.
 */
export const CONTROL_RECORDS_PER_SECOND = Math.floor(SCREEN_SHARE_INPUT_PER_SECOND * 0.8);
const EDGE = 0.05;
/** 1519: a push past the bottom edge goes at most this often (the machine posts each as three moves, 50 ms apart). */
export const EDGE_PUSH_MS = 250;
/** Below the last row: the machine reads it as a push (`actions`); older machines took it as the last row. */
export const EDGE_PUSH_Y = 1 + EDGE;
const SCROLL_MAX = 10_000;

export interface PictureRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Where on the picture a pointer is, as fractions; null when the picture has no size. */
export const pointerFraction = (
  clientX: number,
  clientY: number,
  rect: PictureRect,
): { readonly x: number; readonly y: number } | null => {
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  return {
    x: clamp((clientX - rect.left) / rect.width, -EDGE, 1 + EDGE),
    y: clamp((clientY - rect.top) / rect.height, -EDGE, 1 + EDGE),
  };
};

export const pointerButton = (button: number): "left" | "middle" | "right" | null =>
  button === 0 ? "left" : button === 1 ? "middle" : button === 2 ? "right" : null;

/** A wheel's delta in pixels, whatever unit the browser gave it in. */
export const wheelPixels = (delta: number, deltaMode: number): number => {
  const pixels = deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * 800 : delta;
  return Number.isFinite(pixels) ? clamp(Math.round(pixels), -SCROLL_MAX, SCROLL_MAX) : 0;
};

/** Whether a key can go to the machine: `keys2` machines take a few more. */
export const isControlKey = (code: string, keys2 = false): boolean =>
  (keys2 ? SCREEN_SHARE_KEY_CODES_2 : SCREEN_SHARE_KEY_CODES).has(code);

/** With a key held and nothing else to send, a record this often keeps the machine holding it. */
export const KEEP_HELD_MS = 2_000;

/**
 * How long input waits, after the browser says Command is up, for the Mac shortcut capture's own
 * key events to arrive (they travel separately and happened first). Usually a few milliseconds.
 */
export const COMMAND_WAIT_MS = 100;

const MODIFIER_CODES: ReadonlySet<string> = new Set([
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

/** How a key event is told to `ControlInput.key`, as the browser gave it. */
export interface KeySample {
  readonly code: string;
  readonly down: boolean;
  /** The browser repeats a held key. */
  readonly repeat?: boolean;
  /** Caps Lock is on here. */
  readonly caps?: boolean;
  /**
   * A Command key-up from the Mac shortcut capture: the keys this Mac's keyboard says are still
   * down then. Absent from the browser and from an older helper.
   */
  readonly held?: ReadonlyArray<string>;
}

/** The modifier and button state the browser reports with each event. */
export interface HeldFlags {
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  /** `MouseEvent.buttons`: left 1, right 2, middle 4. Absent on key events. */
  readonly buttons?: number;
}

const FLAG_CODES: ReadonlyArray<
  readonly [keyof Omit<HeldFlags, "buttons">, ReadonlyArray<string>]
> = [
  ["shiftKey", ["ShiftLeft", "ShiftRight"]],
  ["ctrlKey", ["ControlLeft", "ControlRight"]],
  ["altKey", ["AltLeft", "AltRight"]],
  ["metaKey", ["MetaLeft", "MetaRight"]],
];
const BUTTON_BITS = { left: 1, right: 2, middle: 4 } as const;

/** A key or button pressed, or text typed: each is timed to the picture and never folded (1519). */
const isPress = (event: ScreenShareInputEvent): boolean =>
  event.t === "text" || ((event.t === "key" || event.t === "button") && event.down);

/** Whether a record holds a key or button press, or text: those are timed to the picture (1519). */
export const holdsPress = (events: ReadonlyArray<ScreenShareInputEvent>): boolean =>
  events.some(isPress);

/** What a key event carries for typing as characters, as the browser gave it. */
export interface CharacterSample {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  /** This device's input method is composing: its keys are not characters yet. */
  readonly isComposing?: boolean;
}

/**
 * 1519 `text`: the character a key typed on this device's layout, to send as text when typing as
 * characters; null when the key goes as a key. Anything with Command or Control held is a
 * shortcut; Space, Return, Tab, arrows, Delete, Escape and F keys name no single character; a
 * dead key (`Dead`) and keys this device's input method takes (`Process`) are not characters
 * yet. An Option chord that types a character (Option+2 is ™ on a US layout) is that character.
 */
export const characterOf = (sample: CharacterSample): string | null => {
  if (sample.metaKey || sample.ctrlKey || sample.isComposing === true) return null;
  const { key } = sample;
  // One character as a person sees it: a letter outside the BMP is two UTF-16 units, and a
  // letter with marks the browser composed (U+1E0D U+0307) is several code points. A named key
  // ("Enter", "F5", "Dead") is several characters, so it is never one.
  if (key === " " || !isScreenShareText(key) || graphemeCount(key) !== 1) return null;
  return key;
};

const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** How many characters a person sees in `text`; code points where the browser cannot say. */
const graphemeCount = (text: string): number => {
  if (graphemeSegmenter === null) return [...text].length;
  let count = 0;
  for (const _part of graphemeSegmenter.segment(text)) count += 1;
  return count;
};

/** A trackpad scroll or pinch with no wheel event for this long has ended. */
export const GESTURE_QUIET_MS = 120;
/** The most one pinch event changes the size by. */
const ZOOM_STEP_MAX = 0.5;
const STEPS_MAX = 100;

/** What a wheel event carries, as the browser gave it. */
export interface WheelSample {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  /** Chromium's older wheelDelta fields, which tell a trackpad from a notched wheel. */
  readonly wheelDeltaX?: number | undefined;
  readonly wheelDeltaY?: number | undefined;
  readonly ctrlKey: boolean;
}

export type WheelKind = "pinch" | "trackpad" | "wheel";

/**
 * What made a wheel event. Chromium sends a trackpad pinch as a wheel event
 * with ctrlKey set, and with no Control key down; on a Mac a trackpad's old
 * wheelDelta is exactly -3 times its delta, and a notched wheel's is a whole
 * number of 120 steps.
 */
export const wheelKind = (sample: WheelSample, controlHeld: boolean): WheelKind => {
  if (sample.ctrlKey && !controlHeld) return "pinch";
  if (sample.deltaMode !== 0) return "wheel";
  const { wheelDeltaX: wx, wheelDeltaY: wy } = sample;
  if (wx === undefined || wy === undefined) return "trackpad";
  if ((wy !== 0 && wy === -3 * sample.deltaY) || (wx !== 0 && wx === -3 * sample.deltaX))
    return "trackpad";
  return (wx !== 0 || wy !== 0) && wx % 120 === 0 && wy % 120 === 0 ? "wheel" : "trackpad";
};

/**
 * A wheel's steps, or null when it gave pixels a step cannot be told from.
 * Line mode counts 3 lines as one step (the usual lines per notch); a source
 * that sends fractions of a line gets fractions here, which `ControlInput`
 * adds up into whole steps.
 */
export const wheelSteps = (
  sample: WheelSample,
): { readonly x: number; readonly y: number } | null => {
  const finite = (value: number) => (Number.isFinite(value) ? value : 0);
  if (sample.deltaMode === 1) return { x: finite(sample.deltaX) / 3, y: finite(sample.deltaY) / 3 };
  if (sample.deltaMode === 2)
    return { x: finite(sample.deltaX) * 10, y: finite(sample.deltaY) * 10 };
  const { wheelDeltaX: wx, wheelDeltaY: wy } = sample;
  if (wx === undefined || wy === undefined || wx % 120 !== 0 || wy % 120 !== 0) return null;
  return { x: -wx / 120, y: -wy / 120 };
};

/** Pixels with their fractions, for a machine that keeps them. */
const exactPixels = (delta: number, deltaMode: number): number => {
  const pixels = deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * 800 : delta;
  return Number.isFinite(pixels)
    ? clamp(Math.round(pixels * 100) / 100, -SCROLL_MAX, SCROLL_MAX)
    : 0;
};

/** How much bigger a pinch makes things: Chromium's delta is -100 times the log of the scale. */
export const pinchScale = (deltaY: number): number =>
  Number.isFinite(deltaY)
    ? clamp(
        Math.round((Math.exp(-deltaY / 100) - 1) * 10_000) / 10_000,
        -ZOOM_STEP_MAX,
        ZOOM_STEP_MAX,
      )
    : 0;

/** Input waiting to be sent, and what is held down. */
export class ControlInput {
  /**
   * `keys2`: the machine reads the newer keys, `repeat` and `caps` (November 30, 2026).
   * `chords`: Option+Tab here is Command+Tab there (default on). Command+Tab typed here acts
   * on this Mac, which the page never sees, so this is how the machine's app switcher is reached.
   */
  constructor(
    private readonly options: {
      readonly keys2?: boolean;
      readonly chords?: boolean;
      /**
       * Each Caps Lock edge the browser gives is one lock change (a Mac: down turning it on, up
       * turning it off). Elsewhere a tap gives a down and an up, and only the down changes it.
       * Default on.
       */
      readonly capsEachEdge?: boolean;
      /**
       * `held_keys`: the machine reads `keepPressed` on a Command key-up. With keys from the capture,
       * which reads this Mac's keyboard, a key still down when Command goes up stays held there.
       */
      readonly heldKeys?: boolean;
    } = {},
  ) {}

  /** The Option key whose Tab became Command+Tab, while it is held; null otherwise. */
  private chord: "AltLeft" | "AltRight" | null = null;
  /** Keys come from the Mac shortcut capture: Command+Tab itself arrives, no chord needed. */
  private captured = false;
  /** The capture reads this Mac's keyboard (a helper from December 1, 2026 says so when armed). */
  private sampling = false;
  /**
   * Command keys let go there before the capture's own key-up for them came (the wait below ran
   * out). The keys pressed under Command wait for the last of those key-ups, which says which of
   * them are still down.
   */
  private readonly lateCommands = new Set<string>();
  /**
   * The browser said Command was up while the capture had not said so yet: its key events may still
   * be on their way, and happened before that pointer event. What comes after `at` waits, and the
   * capture's keys go in at `at`, until the capture lets go of the last Command or `until` passes.
   */
  private barrier: { at: number; readonly until: number } | null = null;
  /** `reconcile` is queuing what the browser's flags say: that goes after, never at the barrier. */
  private fromFlags = false;
  /** Physical Command keys held here during a chord: one still held takes over at its end. */
  private readonly chordMeta = new Set<string>();
  /** The other Option, held here during a chord: still held at its end, it goes down again there. */
  private readonly chordAlt = new Set<string>();

  private queue: Array<ScreenShareInputEvent> = [];
  /** When each press in the queue happened, in queue order (NaN when not told). Presses never fold. */
  private pressTimes: Array<number> = [];
  private readonly keys = new Set<string>();
  /** Keys pressed while Command was held: Command's key-up lets go of these (Cmd+C), no others. */
  private readonly underCommand = new Set<string>();
  private readonly buttons = new Set<"left" | "middle" | "right">();
  private last = { x: 0.5, y: 0.5 };
  /** When the trackpad scroll or pinch under way last moved; null when none is. */
  private scrollAt: number | null = null;
  private zoomAt: number | null = null;
  /** Wheel steps not sent yet: fractions add up until they make a whole step. */
  private stepCarry = { x: 0, y: 0 };

  /** Whether a Control key is held here, so a ctrlKey wheel is Control plus scroll, not a pinch. */
  get controlHeld(): boolean {
    return this.keys.has("ControlLeft") || this.keys.has("ControlRight");
  }

  /**
   * One wheel event. `gestures`: the machine reads phases, steps and pinch;
   * otherwise it gets pixels as slice 1 sent them, and a pinch is not sent.
   */
  wheel(
    sample: WheelSample,
    place: { readonly x: number; readonly y: number },
    now: number,
    gestures: boolean,
  ): void {
    const kind = wheelKind(sample, this.controlHeld);
    if (!gestures) {
      if (kind === "pinch") return;
      this.push({
        t: "scroll",
        dx: wheelPixels(sample.deltaX, sample.deltaMode),
        dy: wheelPixels(sample.deltaY, sample.deltaMode),
        ...place,
      });
      return;
    }
    if (kind === "pinch") {
      this.endScroll();
      const scale = pinchScale(sample.deltaY);
      const phase: ScreenShareGesturePhase = this.zoomAt === null ? "begin" : "change";
      this.zoomAt = now;
      this.push({ t: "zoom", phase, scale, ...place });
      return;
    }
    this.endZoom();
    if (kind === "wheel") {
      this.endScroll();
      const steps = wheelSteps(sample);
      if (steps !== null) {
        const whole = (value: number) =>
          clamp(Math.trunc(Math.round(value * 1_000) / 1_000), -STEPS_MAX, STEPS_MAX) || 0;
        const x = this.stepCarry.x + steps.x;
        const y = this.stepCarry.y + steps.y;
        const send = { x: whole(x), y: whole(y) };
        this.stepCarry = { x: x - send.x, y: y - send.y };
        if (send.x !== 0 || send.y !== 0)
          this.push({ t: "scroll", dx: send.x, dy: send.y, ...place, unit: "line" });
        return;
      }
      this.push({
        t: "scroll",
        dx: exactPixels(sample.deltaX, sample.deltaMode),
        dy: exactPixels(sample.deltaY, sample.deltaMode),
        ...place,
      });
      return;
    }
    const phase: ScreenShareGesturePhase = this.scrollAt === null ? "begin" : "change";
    this.scrollAt = now;
    this.push({
      t: "scroll",
      dx: exactPixels(sample.deltaX, sample.deltaMode),
      dy: exactPixels(sample.deltaY, sample.deltaMode),
      ...place,
      phase,
    });
  }

  /** Ends a trackpad scroll or pinch that has gone quiet. */
  tick(now: number): void {
    // The capture's Command key-up never came in time: Command goes up there now, ahead of what
    // waited, and the keys pressed under it wait for that key-up when it comes (`lateCommands`).
    if (this.barrier !== null && now >= this.barrier.until) {
      for (const code of ["MetaLeft", "MetaRight"])
        if (this.keys.has(code)) {
          this.push({
            t: "key",
            code,
            down: false,
            ...(this.commandHeldBut(code) ? {} : { keepPressed: true as const }),
          });
          this.lateCommands.add(code);
        }
      if (this.underCommand.size === 0) this.lateCommands.clear();
      this.barrier = null;
    }
    if (this.scrollAt !== null && now - this.scrollAt > GESTURE_QUIET_MS) this.endScroll();
    if (this.zoomAt !== null && now - this.zoomAt > GESTURE_QUIET_MS) this.endZoom();
  }

  private endScroll(): void {
    if (this.scrollAt === null) return;
    this.scrollAt = null;
    this.push({ t: "scroll", dx: 0, dy: 0, ...this.last, phase: "end" });
  }

  private endZoom(): void {
    if (this.zoomAt === null) return;
    this.zoomAt = null;
    this.push({ t: "zoom", phase: "end", scale: 0, ...this.last });
  }

  /**
   * One key as the browser told it. For a `keys2` machine a repeat says so and every key says
   * whether Caps Lock is on, and Caps Lock itself goes as a press and a release, never held (the
   * browser tells a lock change, not the key). Letting go of Command lets go first of every other
   * key still held: macOS gives no key-up for a key pressed with Command held (Cmd+C).
   */
  key(sample: KeySample, at?: number): void {
    const keys2 = this.options.keys2 === true;
    if (!isControlKey(sample.code, keys2)) return;
    const extra = {
      ...(keys2 && sample.down && sample.repeat === true ? { repeat: true as const } : {}),
      ...(keys2 && sample.caps !== undefined ? { caps: sample.caps } : {}),
    };
    if (this.chordKey(sample, at)) return;
    if (keys2 && sample.code === "CapsLock") {
      if (!sample.down && this.options.capsEachEdge === false) return;
      if (this.keys.has("CapsLock"))
        this.push({ t: "key", code: "CapsLock", down: false, ...extra });
      this.push({ t: "key", code: "CapsLock", down: true, ...extra }, at);
      this.push({ t: "key", code: "CapsLock", down: false, ...extra });
      return;
    }
    const meta = sample.code === "MetaLeft" || sample.code === "MetaRight";
    if (
      sample.down &&
      !meta &&
      !MODIFIER_CODES.has(sample.code) &&
      !this.keys.has(sample.code) &&
      this.commandHeld
    )
      this.underCommand.add(sample.code);
    if (meta && sample.down) this.lateCommands.delete(sample.code);
    // The capture's own key-up for a Command already let go there: when it is the last of them,
    // only the keys pressed under Command that are up go now.
    if (!sample.down && meta && !this.keys.has(sample.code) && this.lateCommands.has(sample.code)) {
      this.lateCommands.delete(sample.code);
      if (this.lateCommands.size === 0 && !this.commandHeld)
        this.letGoUnderCommand(extra, sample.held === undefined ? undefined : new Set(sample.held));
      return;
    }
    // The last Command let go: the keys pressed with it get no key-up of their own.
    let keep = false;
    if (!sample.down && meta && this.keys.has(sample.code)) {
      const other = sample.code === "MetaLeft" ? "MetaRight" : "MetaLeft";
      if (!this.keys.has(other)) {
        this.lateCommands.clear();
        // The capture read this Mac's keyboard: only keys it says are up go up with Command,
        // and one still down (Command let go before C) stays held until its own key-up.
        keep = this.keepsPressed && sample.held !== undefined;
        this.letGoUnderCommand(extra, keep ? new Set(sample.held) : undefined);
      }
    }
    this.push(
      {
        t: "key",
        code: sample.code,
        down: sample.down,
        ...extra,
        ...(keep ? { keepPressed: true as const } : {}),
      },
      at,
    );
    // The capture let go of the last Command: what waited behind the barrier goes now.
    if (this.barrier !== null && !this.commandHeld) this.barrier = null;
  }

  /** Whether a Command other than `code` is held here. */
  private commandHeldBut(code: string): boolean {
    return code === "MetaLeft" ? this.keys.has("MetaRight") : this.keys.has("MetaLeft");
  }

  private get commandHeld(): boolean {
    return this.keys.has("MetaLeft") || this.keys.has("MetaRight");
  }

  /**
   * Whether Command is held on the machine now: a physical Command sent there, or the one an
   * Option+Tab chord holds there in place of Option. A key typed then is a shortcut there (Q
   * quits the app picked in the switcher), so it goes as a key, never as text (1519 `text`).
   */
  get commandThere(): boolean {
    return this.chord !== null || this.commandHeld;
  }

  /**
   * macOS gives no key-up for a key pressed with Command held: let go of those with Command,
   * except the ones `stillDown` names.
   */
  private letGoUnderCommand(
    extra: { readonly caps?: boolean } = {},
    stillDown?: ReadonlySet<string>,
  ): void {
    for (const code of [...this.underCommand]) {
      if (stillDown?.has(code)) continue;
      this.push({ t: "key", code, down: false, ...("caps" in extra ? { caps: extra.caps } : {}) });
    }
  }

  /**
   * Option+Tab as Command+Tab (Jump Desktop's chord): the first Tab with an Option held and no
   * Command lets go of that Option there and holds Command instead; more Tabs (Shift for back)
   * move through the switcher; letting go of the Option lets go of Command, which picks the app.
   * While the chord holds Command, the physical Command keys are not sent: the chord's own
   * Command is the one held there, and only Option's key-up lets go of it. Whether the key was
   * taken here.
   */
  private chordKey(sample: KeySample, at?: number): boolean {
    if (this.options.chords === false || this.captured) return false;
    if (this.chord !== null && (sample.code === "MetaLeft" || sample.code === "MetaRight")) {
      if (sample.down) this.chordMeta.add(sample.code);
      else this.chordMeta.delete(sample.code);
      return true;
    }
    if (this.chord !== null && sample.code === this.chord) {
      if (!sample.down) this.endChord();
      return true;
    }
    if (this.chord !== null && (sample.code === "AltLeft" || sample.code === "AltRight")) {
      if (sample.down) this.chordAlt.add(sample.code);
      else this.chordAlt.delete(sample.code);
      return true;
    }
    if (sample.code !== "Tab" || !sample.down || this.chord !== null) return false;
    const option = this.keys.has("AltLeft")
      ? "AltLeft"
      : this.keys.has("AltRight")
        ? "AltRight"
        : null;
    if (option === null || this.keys.has("MetaLeft") || this.keys.has("MetaRight")) return false;
    this.chord = option;
    // Both Options held: both go up there, so the Tab goes under Command alone; the other one,
    // still held at the chord's end, goes down again then.
    const other = option === "AltLeft" ? "AltRight" : "AltLeft";
    if (this.keys.has(other)) this.chordAlt.add(other);
    this.push({ t: "key", code: "AltLeft", down: false });
    this.push({ t: "key", code: "AltRight", down: false });
    this.push({ t: "key", code: "MetaLeft", down: true }, at);
    return false;
  }

  /**
   * Option let go: the chord's Command goes up, which picks the app there (with the keys pressed
   * under it, as the machine's helper does). A physical Command still held here then goes down
   * there again, so the next shortcut still has its Command.
   */
  private endChord(): void {
    this.chord = null;
    const kept = [...this.chordMeta, ...this.chordAlt];
    this.chordMeta.clear();
    this.chordAlt.clear();
    this.letGoUnderCommand();
    this.push({ t: "key", code: "MetaLeft", down: false });
    for (const code of kept) this.push({ t: "key", code, down: true });
  }

  /**
   * 1519 `text`: a character typed on this device's layout, sent as text, not as a key. Nothing
   * is held for it, so its key-up is never sent. The caller sends it only to a `text` machine.
   */
  text(text: string, at?: number): void {
    if (isScreenShareText(text)) this.push({ t: "text", text }, at);
  }

  /**
   * Whether keys come from the Mac shortcut capture. While they do, Option+Tab goes as typed:
   * the real Command+Tab reaches the machine, so the fallback chord stands down.
   */
  setCaptured(on: boolean, sampling = false): void {
    this.captured = on;
    this.sampling = on && sampling;
    this.lateCommands.clear();
    this.barrier = null;
  }

  /** Keys come from a capture that reads this Mac's keyboard, to a machine that reads `keepPressed`. */
  private get keepsPressed(): boolean {
    return this.captured && this.sampling && this.options.heldKeys === true;
  }

  /** Queues one event; `at` is when it happened, kept for a press (1519). */
  push(event: ScreenShareInputEvent, at?: number): void {
    // The capture's own keys, while input waits on the barrier, go in at it: they came first.
    const insertAt =
      (event.t === "key" || event.t === "text") && this.barrier !== null && !this.fromFlags
        ? this.barrier.at
        : null;
    const notePress = () => {
      if (insertAt === null) this.pressTimes.push(at ?? Number.NaN);
      else
        this.pressTimes.splice(
          this.queue.slice(0, insertAt).filter(isPress).length,
          0,
          at ?? Number.NaN,
        );
    };
    if (event.t === "text") {
      notePress();
    } else if (event.t === "key") {
      if (!isControlKey(event.code, this.options.keys2 === true)) return;
      // A key let go that was never pressed here is not sent.
      if (!event.down && !this.keys.has(event.code)) return;
      if (event.down) this.keys.add(event.code);
      else {
        this.keys.delete(event.code);
        this.underCommand.delete(event.code);
      }
      if (event.down) notePress();
    } else {
      this.last = { x: event.x, y: event.y };
      if (event.t === "button") {
        if (!event.down && !this.buttons.has(event.button)) return;
        if (event.down) this.buttons.add(event.button);
        else this.buttons.delete(event.button);
        if (event.down) this.pressTimes.push(at ?? Number.NaN);
      }
      // Nothing that waits merges into what may go: the barrier keeps its place.
      const previous =
        this.barrier !== null && this.queue.length <= this.barrier.at
          ? undefined
          : this.queue.at(-1);
      if (event.t === "move" && previous?.t === "move") {
        this.queue[this.queue.length - 1] = event;
        return;
      }
      // More of the same scroll or pinch between two sends is one event: the
      // amounts add up, nothing is lost.
      if (
        event.t === "scroll" &&
        previous?.t === "scroll" &&
        event.phase !== "begin" &&
        event.phase !== "end" &&
        previous.phase !== "end" &&
        event.phase !== undefined &&
        previous.phase !== undefined
      ) {
        this.queue[this.queue.length - 1] = {
          ...previous,
          dx: clamp(Math.round((previous.dx + event.dx) * 100) / 100, -SCROLL_MAX, SCROLL_MAX),
          dy: clamp(Math.round((previous.dy + event.dy) * 100) / 100, -SCROLL_MAX, SCROLL_MAX),
          x: event.x,
          y: event.y,
        };
        return;
      }
      if (
        event.t === "zoom" &&
        previous?.t === "zoom" &&
        event.phase === "change" &&
        previous.phase !== "end"
      ) {
        this.queue[this.queue.length - 1] = {
          ...previous,
          scale: clamp(
            Math.round(((1 + previous.scale) * (1 + event.scale) - 1) * 10_000) / 10_000,
            -ZOOM_STEP_MAX * 2,
            ZOOM_STEP_MAX * 2,
          ),
          x: event.x,
          y: event.y,
        };
        return;
      }
    }
    if (insertAt !== null && this.barrier !== null) {
      this.queue.splice(insertAt, 0, event);
      this.barrier.at += 1;
    } else this.queue.push(event);
  }

  /**
   * Lets go of a modifier or button held here that the browser says is up: its key-up or
   * button-up went to another window or was lost, so no ping keeps it held there (1519). Called
   * before the event's own input is queued, so that input is not sent under a stale modifier or
   * as a drag; `except` is the event's own key or button, which keeps its own transition.
   */
  reconcile(flags: HeldFlags, except?: string, now?: number): void {
    this.fromFlags = true;
    try {
      this.reconcileFlags(flags, except, now);
    } finally {
      this.fromFlags = false;
    }
  }

  private reconcileFlags(flags: HeldFlags, except?: string, now?: number): void {
    // An Option+Tab chord holds Command there while Option is held here: Option let go ends it.
    // A Command whose key-up was lost during the chord is not held at its end.
    if (this.chord !== null && !flags.metaKey) this.chordMeta.clear();
    if (this.chord !== null && !flags.altKey) this.chordAlt.clear();
    if (this.chord !== null && !flags.altKey && except !== this.chord)
      this.chordKey({ code: this.chord, down: false });
    for (const [flag, codes] of FLAG_CODES) {
      if (flags[flag] || (flag === "metaKey" && this.chord !== null)) continue;
      // Command found up before the capture said so: the capture's key events may still be on
      // their way (V of Cmd+V, then Command's key-up), so this event and what follows wait for
      // them, at most `COMMAND_WAIT_MS`. Command then goes up in its place, and the keys pressed
      // under it go only as that key-up says (Command let go before C).
      if (flag === "metaKey" && this.keepsPressed) {
        if (this.commandHeld && this.barrier === null)
          this.barrier = { at: this.queue.length, until: (now ?? 0) + COMMAND_WAIT_MS };
        continue;
      }
      for (const code of codes)
        if (code !== except && this.keys.has(code)) this.key({ code, down: false });
    }
    if (flags.buttons === undefined) return;
    for (const button of [...this.buttons])
      if (button !== except && (flags.buttons & BUTTON_BITS[button]) === 0)
        this.push({ t: "button", button, down: false, ...this.last });
  }

  /** Lets go of every mouse button held here: the picture lost the pointer (1519). */
  releaseButtons(): void {
    for (const button of [...this.buttons])
      this.push({ t: "button", button, down: false, ...this.last });
  }

  /** Lets go of everything held here: queued as key and button ups, and gesture ends. */
  releaseAll(): void {
    this.chord = null;
    this.lateCommands.clear();
    this.barrier = null;
    this.chordMeta.clear();
    this.chordAlt.clear();
    this.endScroll();
    this.endZoom();
    for (const code of [...this.keys]) this.push({ t: "key", code, down: false });
    for (const button of [...this.buttons])
      this.push({ t: "button", button, down: false, ...this.last });
  }

  get buttonsHeld(): boolean {
    return this.buttons.size > 0;
  }

  get held(): boolean {
    return this.keys.size > 0 || this.buttons.size > 0;
  }

  /**
   * Whether the queue holds a key or a button, pressed or let go: then it is sent now, not at the
   * next tick, with the moves queued before it going first in the same record (1519).
   */
  /** How many queued events may go now: those before the barrier, or all. */
  private get sendable(): number {
    return this.barrier === null ? this.queue.length : this.barrier.at;
  }

  get urgent(): boolean {
    return this.queue
      .slice(0, this.sendable)
      .some((event) => event.t === "key" || event.t === "button" || event.t === "text");
  }

  /** Whether anything waits to be sent. */
  get pending(): boolean {
    return this.sendable > 0;
  }

  /** The next record's events, oldest first; the rest wait for the next send. */
  take(): Array<ScreenShareInputEvent> {
    return this.takeRecord().events;
  }

  /** The next record and when its first press happened, if it holds one whose time was told. */
  takeRecord(): { readonly events: Array<ScreenShareInputEvent>; readonly pressedAt?: number } {
    const count = Math.min(SCREEN_SHARE_INPUT_MAX_EVENTS, this.sendable);
    const events = this.queue.slice(0, count);
    this.queue = this.queue.slice(count);
    if (this.barrier !== null) this.barrier.at -= count;
    // Counted as `push` counts them, so each record's first press keeps its own time.
    const presses = events.filter(isPress).length;
    const first = this.pressTimes.splice(0, presses)[0];
    return first === undefined || Number.isNaN(first) ? { events } : { events, pressedAt: first };
  }
}

/**
 * How many records may go now: at most `perSecond` in any second. A record that does not fit
 * waits in the queue, in order, for the next tick; nothing is dropped here.
 */
export class ControlSendPacer {
  private readonly times: Array<number> = [];
  constructor(private readonly perSecond = CONTROL_RECORDS_PER_SECOND) {}

  /** Whether one more record may go at `now`; it is counted when so. */
  take(now: number): boolean {
    while (this.times.length > 0 && now - this.times[0]! >= 1_000) this.times.shift();
    if (this.times.length >= this.perSecond) return false;
    this.times.push(now);
    return true;
  }
}

/**
 * The records to send now, oldest first. `force` (control ends, the view goes away) sends all of
 * them past the pacer: what lets go of a key is better tried than left for the machine's silence.
 */
export const drainControlInput = (
  input: ControlInput,
  pacer: ControlSendPacer,
  now: number,
  force = false,
  busy = false,
): Array<ReturnType<ControlInput["takeRecord"]>> => {
  const records: Array<ReturnType<ControlInput["takeRecord"]>> = [];
  // An earlier record is still on its way (`busy`): one at a time then, so records never pile
  // up behind other work and reach the machine in a burst past its rate.
  if (busy && !force) return records;
  while (input.pending) {
    if (!pacer.take(now) && !force) break;
    records.push(input.takeRecord());
  }
  return records;
};
