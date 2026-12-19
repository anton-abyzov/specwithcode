/**
 * "Type text…" on the machine (1519 `text`), with no Electron and no helper in here.
 *
 * Each "Type text…" record carries its run and its place in the run. The machine types a run's
 * records in order, each whole or not at all, and answers every one: typed, or refused. A run
 * types nothing more after its first refusal or after a lock seen while it lasts, even once the
 * machine is unlocked again, so the text on the machine never has a hole in the middle.
 */
import {
  SCREEN_SHARE_FEATURES,
  type ScreenShareTyped,
  type ScreenShareTyping,
} from "@specweave-studio/contracts";

/** What the machine announces in its live state (1519). */
export const liveFeatures = (input: {
  /** Control could work now (Request control is offered). */
  readonly controlAvailable: boolean;
  /** This app can control the machine at all (the helper is here). */
  readonly canControl: boolean;
}): Array<string> => [
  SCREEN_SHARE_FEATURES.viewport,
  ...(input.controlAvailable ? [SCREEN_SHARE_FEATURES.control] : []),
  ...(input.canControl
    ? [
        SCREEN_SHARE_FEATURES.controlStatus,
        SCREEN_SHARE_FEATURES.gestures,
        SCREEN_SHARE_FEATURES.keys2,
        SCREEN_SHARE_FEATURES.actions,
        // The machine reads `typing` records. Whether text is typed now is said in the
        // controlling state (`text`), from the helper that runs.
        SCREEN_SHARE_FEATURES.text,
        SCREEN_SHARE_FEATURES.heldKeys,
        SCREEN_SHARE_FEATURES.fn,
        SCREEN_SHARE_FEATURES.windowKeys,
      ]
    : []),
];

/** A record's `typing`, or undefined when it has none, or null when it is not what a viewer sends. */
export const parseTyping = (value: unknown): ScreenShareTyping | null | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null) return null;
  const { run, seq } = value as Record<string, unknown>;
  return Number.isSafeInteger(run) &&
    (run as number) >= 1 &&
    Number.isSafeInteger(seq) &&
    (seq as number) >= 0
    ? { run: run as number, seq: seq as number }
    : null;
};

/**
 * Whether a "Type text…" record carries only what the dialog sends: text, and Return or Tab
 * pressed and let go at once. It is typed past the held-key tracking of other input, so a key
 * left down there would stay down, and any other key could let go of one held there; anything
 * else ends the session.
 */
const TYPING_KEYS: ReadonlySet<string> = new Set(["Enter", "Tab"]);

export const isTypingEvents = (
  events: ReadonlyArray<{ readonly t: string; readonly code?: string; readonly down?: boolean }>,
): boolean => {
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    if (event.t === "text") continue;
    const up = events[index + 1];
    if (event.t !== "key" || event.down !== true || !TYPING_KEYS.has(event.code ?? ""))
      return false;
    if (up?.t !== "key" || up.down !== false || up.code !== event.code) return false;
    index += 1;
  }
  return true;
};

/** The "Type text…" runs of one control session on the machine. */
export class HostTyping {
  private run = 0;
  private next = 0;
  /** The run in progress types no more: a record was refused, or the machine locked. */
  private stopped = false;
  private nextId = 1;
  /**
   * Records with the helper, by the number the helper answers with: whether a lock was seen
   * while each waited, and how many events it has.
   */
  private readonly waiting = new Map<
    number,
    { readonly typing: ScreenShareTyping; readonly events: number; lockSeen: boolean }
  >();

  /**
   * Takes one record: the number to give the helper with it, or null when it is refused. `allowed`
   * says whether the machine could take input now (controlling, unlocked, the display shown, in
   * the rate, a helper that posts text). A refusal stops its run.
   */
  admit(typing: ScreenShareTyping, allowed: boolean, events = 0): number | null {
    if (typing.run !== this.run) {
      // A run starts at its first record; an older run, or one joined in the middle, is refused.
      if (typing.run < this.run || typing.seq !== 0) return null;
      this.run = typing.run;
      this.next = 0;
      this.stopped = false;
    }
    if (this.stopped || typing.seq !== this.next || !allowed) {
      this.stopped = true;
      return null;
    }
    this.next += 1;
    const id = this.nextId++;
    this.waiting.set(id, { typing, events, lockSeen: false });
    return id;
  }

  /**
   * The helper answered: what to tell the viewer, or null for a number it was not given here.
   * `posted`: how many events it posted, from the first, before it refused one. A record that
   * waited through a lock is never told as typed: its run stopped there, and the viewer hears
   * how much of it was posted.
   */
  done(id: number, ok: boolean, posted?: number): ScreenShareTyped | null {
    const entry = this.waiting.get(id);
    if (entry === undefined) return null;
    this.waiting.delete(id);
    const { typing } = entry;
    const whole = ok && !entry.lockSeen;
    if (!whole && typing.run === this.run) this.stopped = true;
    if (whole) return { run: typing.run, seq: typing.seq, ok: true };
    const count = ok ? entry.events : posted;
    return {
      run: typing.run,
      seq: typing.seq,
      ok: false,
      ...(count === undefined ? {} : { posted: Math.min(Math.max(0, count), entry.events) }),
    };
  }

  /**
   * The machine locked: the run in progress types nothing more, now or after an unlock, and no
   * record still with the helper is told as typed. Whether any was with the helper (it is then
   * told to drop them).
   */
  locked(): boolean {
    this.stopped = true;
    for (const entry of this.waiting.values()) entry.lockSeen = true;
    return this.waiting.size > 0;
  }

  /** Control ended: what was with the helper is not answered (the viewer is told control ended). */
  clear(): void {
    this.waiting.clear();
    this.stopped = true;
  }
}
