/**
 * What one view measures (1519), for the stats line and for the receipt the
 * app keeps when the view ends. No DOM and no clock in here: times are handed
 * in, so every rule runs in a plain test.
 *
 * Input to picture: each input record the viewer sends carries a number. The
 * machine writes in each frame the last number it had read when that frame's
 * look began. A record with a key or button pressed is timed from its send to
 * the first frame drawn that the machine looked at after reading it. Moves
 * alone are not timed: the pointer travels beside the picture, so a move can
 * change no frame at all.
 */
import type {
  ScreenShareFrameHeader,
  ScreenShareInputEvent,
  ScreenSharePicture,
  ScreenShareRoute,
  ScreenShareTimes,
  ScreenShareTypingBlock,
  ScreenShareViewReceipt,
} from "@specweave-studio/contracts";

import { holdsPress } from "./screenControlInput.logic";
import type { ScreenViewerModel } from "./screenViewer.logic";

// Input can be queued between a socket update and the next React render.
// Both views must agree that the user is looking at a normal desktop.
export function measureDesktopInput(rendered: ScreenViewerModel, current: ScreenViewerModel) {
  const desktop = ({ phase, control }: ScreenViewerModel) =>
    phase.kind === "live" &&
    !phase.locked &&
    phase.lockScreen === null &&
    control.blocked !== "locked";
  return desktop(rendered) && desktop(current);
}

/** Samples kept per measure: the latest ones, enough for an hour at 1 fps and more. */
const KEEP = 4_096;
/** Input records waiting for a frame; older ones are dropped untimed. */
const WAITING = 512;

type Sample = "confirm" | "grab" | "prep" | "encode" | "kilobytes" | "draw" | "input";

const push = (list: Array<number>, value: number) => {
  if (!Number.isFinite(value) || value < 0) return;
  list.push(value);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
};

/** p50 and p95 of a list, rounded to a tenth; undefined for an empty one. */
export const timesOf = (values: ReadonlyArray<number>): ScreenShareTimes | undefined => {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  const round = (value: number) => Math.round(value * 10) / 10;
  return { p50: round(at(0.5)), p95: round(at(0.95)), count: sorted.length };
};

export class ScreenViewerMeasure {
  announce?: ScreenShareViewReceipt["announce"];
  private readonly startedAt: number;
  private readonly samples: Record<Sample, Array<number>> = {
    confirm: [],
    grab: [],
    prep: [],
    encode: [],
    kilobytes: [],
    draw: [],
    input: [],
  };
  private frames = 0;
  private firstFrameAt: number | null = null;
  private lastFrameAt: number | null = null;
  private size: { width: number; height: number } | null = null;
  private inputs = 0;
  /** Input records with a press, by number: when each was sent. */
  private readonly waiting = new Map<number, number>();
  private keys = 0;
  private readonly keysBlocked: Partial<Record<ScreenShareTypingBlock, number>> = {};
  private controlled = false;

  constructor(now: number) {
    this.startedAt = now;
  }

  /**
   * One key pressed, counted as it is pressed: `blocked` is why typing was
   * off at that moment, not when its record goes out.
   */
  keyPressed(blocked: ScreenShareTypingBlock | undefined): void {
    this.controlled = true;
    this.keys += 1;
    if (blocked !== undefined) this.keysBlocked[blocked] = (this.keysBlocked[blocked] ?? 0) + 1;
  }

  /** Numbers the next input record; `now` is when its first press happened, for timing it. */
  input(events: ReadonlyArray<ScreenShareInputEvent>, now: number): number {
    this.inputs += 1;
    const n = this.inputs;
    this.controlled = true;
    if (holdsPress(events)) {
      this.waiting.set(n, now);
      if (this.waiting.size > WAITING) this.waiting.delete(this.waiting.keys().next().value!);
    }
    return n;
  }

  /**
   * Forgets record `n`: the viewer numbered it, then dropped it unsent (control, the lock or the
   * display changed first). A later frame that read a higher number would otherwise time a
   * press the machine never got. Records that were sent keep their times.
   */
  dropped(n: number): void {
    this.waiting.delete(n);
  }

  /** One frame drawn: `drawMs` from its arrival to the end of its painting. */
  frame(header: ScreenShareFrameHeader, bytes: number, drawMs: number, now: number): void {
    this.frames += 1;
    this.firstFrameAt ??= now;
    this.lastFrameAt = now;
    this.size = { width: header.width, height: header.height };
    push(this.samples.kilobytes, bytes / 1024);
    push(this.samples.draw, drawMs);
    const stats = header.stats;
    if (stats === undefined) return;
    if (stats.confirmMs !== undefined) push(this.samples.confirm, stats.confirmMs);
    push(this.samples.grab, stats.grabMs);
    if (stats.prepMs !== undefined) push(this.samples.prep, stats.prepMs);
    push(this.samples.encode, stats.encodeMs);
    const seen = stats.input;
    if (seen === undefined) return;
    for (const [n, sentAt] of this.waiting) {
      if (n > seen) continue;
      push(this.samples.input, now - sentAt);
      this.waiting.delete(n);
    }
  }

  /** Input to picture over the whole view so far, for the stats line. */
  inputTimes(): ScreenShareTimes | undefined {
    return timesOf(this.samples.input);
  }

  receipt(
    route: ScreenShareRoute,
    picture: ScreenSharePicture,
    now: number,
  ): ScreenShareViewReceipt {
    const seconds = Math.max(0, (now - this.startedAt) / 1000);
    const span =
      this.firstFrameAt !== null && this.lastFrameAt !== null
        ? (this.lastFrameAt - this.firstFrameAt) / 1000
        : 0;
    const times = (name: Sample) => {
      const value = timesOf(this.samples[name]);
      return value === undefined ? {} : { [name]: value };
    };
    return {
      v: 1,
      ...(this.announce && { announce: this.announce }),
      route,
      picture,
      seconds: Math.round(seconds * 10) / 10,
      frames: this.frames,
      fps: span > 0 ? Math.round(((this.frames - 1) / span) * 10) / 10 : 0,
      ...(this.size === null ? {} : this.size),
      ...times("kilobytes"),
      ...times("confirm"),
      ...times("grab"),
      ...times("prep"),
      ...times("encode"),
      ...times("draw"),
      ...times("input"),
      controlled: this.controlled,
      keys: this.keys,
      keysBlocked: { ...this.keysBlocked },
    };
  }
}
