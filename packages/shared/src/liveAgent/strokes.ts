/**
 * Strokes for `draw`, `ink` and handwriting, and the event plan the helper posts for a `drag` or a
 * `draw` (t83 contract, sections 3.1, 3.2 and 4.4). Pure: nothing here posts input.
 *
 * Points are frame pixels, origin top left. The plan is one event every 8 ms at even arc-length
 * steps, eased over 40 ms at each end of a stroke. The helper builds the same plan in Swift and
 * both sides refuse a plan over `LIVE_AGENT_MAX_GESTURE_MS` before its first event.
 */
import type { AgentCommand, Point } from "./protocol.ts";
import {
  LIVE_AGENT_DRAG_END_MS,
  LIVE_AGENT_DRAG_NUDGE_PX,
  LIVE_AGENT_DRAG_SPEED,
  LIVE_AGENT_DRAW_SPEED,
  LIVE_AGENT_FLATTEN_PX,
  LIVE_AGENT_GESTURE_EASE_MS,
  LIVE_AGENT_GESTURE_HZ,
  LIVE_AGENT_GESTURE_REPLY_MS,
  LIVE_AGENT_MAX_DRAG_HOLD_MS,
  LIVE_AGENT_MAX_DRAW_SPEED,
  LIVE_AGENT_MAX_PATH_TEXT,
  LIVE_AGENT_MAX_STROKE_POINTS,
  LIVE_AGENT_MAX_STROKES,
  LIVE_AGENT_MIN_DRAW_SPEED,
  LIVE_AGENT_MIN_STROKE_PX,
  LIVE_AGENT_STROKE_DOWN_MS,
  LIVE_AGENT_STROKE_UP_MS,
  LIVE_AGENT_TRAVEL_SPEED,
} from "./limits.ts";

export type Stroke = readonly Point[];
export type DragCommand = Extract<AgentCommand, { verb: "drag" }>;
export type DrawCommand = Extract<AgentCommand, { verb: "draw" }>;

/** A path or stroke the grammar refuses; the message is the reason the model hears. */
export class StrokeError extends Error {}

interface Pt {
  readonly x: number;
  readonly y: number;
}

const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
const round1 = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Reads an absolute SVG path subset: `M L H V Q C Z`, upper case only, numbers split by spaces or
 * commas. Each `M` starts a new stroke. `map` turns a written point into frame pixels and throws
 * for a point off the frame (it also maps the 0-1000 grid). Curves are flattened in frame pixels
 * until the chord error is under 2 px. Returns integer strokes, checked by `checkStrokes`, or by
 * `checkInkStrokes` with `input: false`.
 */
export function parsePath(
  d: string,
  map: (x: number, y: number) => Pt,
  opts: { readonly input?: boolean } = {},
): Point[][] {
  if (typeof d !== "string" || d.trim().length === 0) throw new StrokeError("draw needs a path");
  if (d.length > LIVE_AGENT_MAX_PATH_TEXT)
    throw new StrokeError(`a path is at most ${LIVE_AGENT_MAX_PATH_TEXT} characters`);
  if (/[a-z]/.test(d)) throw new StrokeError("use absolute upper-case path letters M L H V Q C Z");
  if (/[^MLHVQCZ0-9.,\s+-]/.test(d)) throw new StrokeError("a path takes only M L H V Q C Z");
  const tokens = d.match(/[MLHVQCZ]|[^\sMLHVQCZ,]+/g) ?? [];
  const strokes: Pt[][] = [];
  let current: Pt[] | null = null;
  let cmd: string | null = null;
  let pen: Pt | null = null;
  let start: Pt | null = null;
  let i = 0;
  const take = (): number => {
    const token = tokens[i++];
    if (token === undefined || !NUMBER.test(token))
      throw new StrokeError("a path number is missing");
    const value = Number(token);
    if (!Number.isFinite(value)) throw new StrokeError("a path number is out of range");
    return value;
  };
  const at = (): Pt => {
    const x = take();
    const y = take();
    return map(x, y);
  };
  const add = (p: Pt) => {
    if (!current) throw new StrokeError("a path starts with M");
    const last = current[current.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) current.push(p);
    pen = p;
  };
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (/^[MLHVQCZ]$/.test(token)) {
      cmd = token;
      i += 1;
      if (cmd === "Z") {
        if (current && start) add(start);
        continue;
      }
      if (i >= tokens.length) throw new StrokeError("a path number is missing");
    } else if (cmd === null || cmd === "Z") throw new StrokeError("a path starts with M");
    switch (cmd) {
      case "M": {
        const p = at();
        current = [p];
        strokes.push(current);
        pen = p;
        start = p;
        cmd = "L"; // more pairs after M are lines, as in SVG
        break;
      }
      case "L":
        add(at());
        break;
      case "H": {
        const p = map(take(), 0);
        add({ x: p.x, y: pen!.y });
        break;
      }
      case "V": {
        const p = map(0, take());
        add({ x: pen!.x, y: p.y });
        break;
      }
      case "Q": {
        const c = at();
        const e = at();
        for (const p of flatten([pen!, c, e])) add(p);
        break;
      }
      case "C": {
        const c1 = at();
        const c2 = at();
        const e = at();
        for (const p of flatten([pen!, c1, c2, e])) add(p);
        break;
      }
      default:
        throw new StrokeError("a path starts with M");
    }
  }
  const whole = strokes.map(integerStroke);
  return opts.input === false ? checkInkStrokes(whole) : checkStrokes(whole);
}

/** A Bezier of 3 or 4 control points as the points after its first, chord error under 2 px. */
function flatten(ctrl: readonly Pt[]): Pt[] {
  const point = (t: number): Pt => {
    let pts = ctrl;
    while (pts.length > 1) {
      const next: Pt[] = [];
      for (let k = 1; k < pts.length; k += 1) {
        const a = pts[k - 1]!;
        const b = pts[k]!;
        next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
      pts = next;
    }
    return pts[0]!;
  };
  let hull = 0;
  for (let k = 1; k < ctrl.length; k += 1) hull += dist(ctrl[k - 1]!, ctrl[k]!);
  const steps = Math.max(2, Math.min(64, Math.ceil(Math.sqrt(hull / LIVE_AGENT_FLATTEN_PX) * 2)));
  const out: Pt[] = [];
  for (let k = 1; k <= steps; k += 1) out.push(point(k / steps));
  return out;
}

/** Rounds a stroke to whole frame pixels and drops repeated points. */
export function integerStroke(stroke: readonly Pt[]): Point[] {
  const out: Point[] = [];
  for (const p of stroke) {
    const q = { x: Math.round(p.x), y: Math.round(p.y) };
    const last = out[out.length - 1];
    if (!last || last.x !== q.x || last.y !== q.y) out.push(q);
  }
  return out;
}

/** The length of a polyline in frame pixels. */
export function strokeLength(stroke: readonly Pt[]): number {
  let length = 0;
  for (let k = 1; k < stroke.length; k += 1) length += dist(stroke[k - 1]!, stroke[k]!);
  return length;
}

/** The larger side of a stroke's bounding box in frame pixels. */
export function strokeExtent(stroke: readonly Pt[]): number {
  if (stroke.length === 0) return 0;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of stroke) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return Math.max(x1 - x0, y1 - y0);
}

/**
 * Checks the limits of one `draw`: 1 to 64 strokes, at most 4000 points, and every stroke at least
 * 8 px in length and bounding extent with 2 distinct points. A smaller stroke would be a click.
 */
export function checkStrokes<T extends readonly Pt[]>(strokes: readonly T[]): T[] {
  if (strokes.length === 0) throw new StrokeError("draw needs at least one stroke");
  if (strokes.length > LIVE_AGENT_MAX_STROKES)
    throw new StrokeError(`draw is at most ${LIVE_AGENT_MAX_STROKES} strokes; split it`);
  let points = 0;
  for (const stroke of strokes) {
    points += stroke.length;
    if (
      stroke.length < 2 ||
      strokeLength(stroke) < LIVE_AGENT_MIN_STROKE_PX ||
      strokeExtent(stroke) < LIVE_AGENT_MIN_STROKE_PX
    )
      throw new StrokeError("a stroke under 8 pixels is a click; use click");
  }
  if (points > LIVE_AGENT_MAX_STROKE_POINTS)
    throw new StrokeError(`draw is at most ${LIVE_AGENT_MAX_STROKE_POINTS} points; split it`);
  return [...strokes];
}

/** The limits of path ink, which posts no input: strokes and points, and no stroke is too short. */
export function checkInkStrokes<T extends readonly Pt[]>(strokes: readonly T[]): T[] {
  if (strokes.length === 0) throw new StrokeError("ink needs at least one stroke");
  if (strokes.length > LIVE_AGENT_MAX_STROKES)
    throw new StrokeError(`ink is at most ${LIVE_AGENT_MAX_STROKES} strokes; split it`);
  if (countPoints(strokes) > LIVE_AGENT_MAX_STROKE_POINTS)
    throw new StrokeError(`ink is at most ${LIVE_AGENT_MAX_STROKE_POINTS} points; split it`);
  return [...strokes];
}

/** The box around every point, in frame pixels: `x y` is the top left, `w h` at least 1. */
export function strokesBox(strokes: readonly (readonly Pt[])[]): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const stroke of strokes)
    for (const p of stroke) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.floor(x0);
  const y = Math.floor(y0);
  return { x, y, w: Math.max(1, Math.ceil(x1) - x + 1), h: Math.max(1, Math.ceil(y1) - y + 1) };
}

export function countPoints(strokes: readonly (readonly Pt[])[]): number {
  return strokes.reduce((n, stroke) => n + stroke.length, 0);
}

// ---------------------------------------------------------------------------------------------
// The event plan

export type GestureEventKind = "move" | "down" | "drag" | "up";

/** One posted event: ms from the first event, and where, in frame pixels to 0.1 px. */
export interface GestureEvent {
  readonly t: number;
  readonly kind: GestureEventKind;
  readonly x: number;
  readonly y: number;
}

export interface GesturePlan {
  readonly events: readonly GestureEvent[];
  /** The whole plan's time, rounded up to a millisecond. */
  readonly ms: number;
}

const STEP_MS = 1000 / LIVE_AGENT_GESTURE_HZ;

/** Points along a stroke for one event each: eased over 40 ms at both ends, even in between. */
function timedPath(poly: readonly Pt[], speed: number, easeMs: number): Pt[] {
  const full = speed / LIVE_AGENT_GESTURE_HZ;
  const length = strokeLength(poly);
  const ramp = Math.max(1, Math.round(easeMs / STEP_MS));
  const lengths: number[] = [];
  let done = 0;
  for (let k = 0; k < 100_000; k += 1) {
    const up = Math.min(1, (k + 1) / ramp);
    const left = length - done;
    const down = Math.min(1, Math.ceil(left / full) / ramp);
    const step = Math.min(left, full * Math.max(0.25, Math.min(up, down)));
    if (step <= 1e-6) break;
    lengths.push(step);
    done += step;
  }
  const out: Pt[] = [];
  let segment = 1;
  let pos = poly[0]!;
  for (const step of lengths) {
    let need = step;
    while (segment < poly.length) {
      const b = poly[segment]!;
      const d = dist(pos, b);
      if (d >= need) {
        pos = { x: pos.x + ((b.x - pos.x) * need) / d, y: pos.y + ((b.y - pos.y) * need) / d };
        break;
      }
      need -= d;
      pos = b;
      segment += 1;
    }
    out.push({ x: round1(pos.x), y: round1(pos.y) });
  }
  return out;
}

/**
 * The plan of a `draw`: per stroke a move with the button up (from the last stroke's end at 2400
 * px/s), 30 ms still, the down, even dragged events at `speed`, 20 ms still, the up. The first
 * stroke starts with one move to its first point.
 */
export function drawPlan(strokes: readonly Stroke[], speed = LIVE_AGENT_DRAW_SPEED): GesturePlan {
  const pace = clamp(speed, LIVE_AGENT_MIN_DRAW_SPEED, LIVE_AGENT_MAX_DRAW_SPEED);
  const events: GestureEvent[] = [];
  let t = 0;
  let pen: Pt | null = null;
  for (const stroke of strokes) {
    const first = stroke[0];
    if (!first) continue;
    if (pen) {
      for (const p of timedPath([pen, first], LIVE_AGENT_TRAVEL_SPEED, 0)) {
        t += STEP_MS;
        events.push({ t, kind: "move", x: p.x, y: p.y });
      }
    } else events.push({ t, kind: "move", x: first.x, y: first.y });
    t += LIVE_AGENT_STROKE_DOWN_MS;
    events.push({ t, kind: "down", x: first.x, y: first.y });
    for (const p of timedPath(stroke, pace, LIVE_AGENT_GESTURE_EASE_MS)) {
      t += STEP_MS;
      events.push({ t, kind: "drag", x: p.x, y: p.y });
    }
    t += LIVE_AGENT_STROKE_UP_MS;
    const last = events[events.length - 1]!;
    events.push({ t, kind: "up", x: last.x, y: last.y });
    pen = { x: last.x, y: last.y };
  }
  return { events, ms: Math.ceil(t - 1e-9) };
}

/**
 * The plan of a `drag`: a move to the start, 30 ms still, the down, `holdMs` still, a 6 px nudge
 * toward the next point (past the system drag threshold), even dragged events through `via` to
 * the end, 120 ms of dragged events still over the target, then the up there. `ms` sets the
 * whole move time; without it the speed is 1200 px/s.
 */
export function dragPlan(
  command: Pick<DragCommand, "x1" | "y1" | "x2" | "y2" | "via" | "holdMs" | "ms">,
): GesturePlan {
  const a = { x: command.x1, y: command.y1 };
  const b = { x: command.x2, y: command.y2 };
  const events: GestureEvent[] = [{ t: 0, kind: "move", x: a.x, y: a.y }];
  let t = LIVE_AGENT_STROKE_DOWN_MS;
  events.push({ t, kind: "down", x: a.x, y: a.y });
  t += clamp(command.holdMs, 0, LIVE_AGENT_MAX_DRAG_HOLD_MS);
  const next = command.via[0] ?? b;
  const d = dist(a, next) || 1;
  const nudge = {
    x: round1(a.x + ((next.x - a.x) / d) * LIVE_AGENT_DRAG_NUDGE_PX),
    y: round1(a.y + ((next.y - a.y) / d) * LIVE_AGENT_DRAG_NUDGE_PX),
  };
  events.push({ t, kind: "drag", x: nudge.x, y: nudge.y });
  const path = [nudge, ...command.via, b];
  const length = strokeLength(path);
  const speed =
    command.ms === null
      ? LIVE_AGENT_DRAG_SPEED
      : clamp(length / (command.ms / 1000), LIVE_AGENT_MIN_DRAW_SPEED, LIVE_AGENT_MAX_DRAW_SPEED);
  for (const p of timedPath(path, speed, LIVE_AGENT_GESTURE_EASE_MS)) {
    t += STEP_MS;
    events.push({ t, kind: "drag", x: p.x, y: p.y });
  }
  const still = Math.max(2, Math.round(LIVE_AGENT_DRAG_END_MS / STEP_MS));
  for (let k = 0; k < still; k += 1) {
    t += STEP_MS;
    events.push({ t, kind: "drag", x: b.x, y: b.y });
  }
  events.push({ t, kind: "up", x: b.x, y: b.y });
  return { events, ms: Math.ceil(t - 1e-9) };
}

/** The planned time of a drag or draw. Both sides refuse one over 20 s before any event posts. */
export function gestureMs(command: DragCommand | DrawCommand): number {
  return command.verb === "drag"
    ? dragPlan(command).ms
    : drawPlan(command.strokes, command.speed).ms;
}

/** The desktop's reply deadline for a drag or draw act: the plan plus 2 s and per-stroke AX headroom. */
export function gestureReplyMs(command: DragCommand | DrawCommand): number {
  const strokeHeadroom =
    command.verb === "draw" ? Math.max(0, command.strokes.length - 1) * 150 : 0;
  return gestureMs(command) + LIVE_AGENT_GESTURE_REPLY_MS + strokeHeadroom;
}

/**
 * Where the button goes up when a gesture stops after `posted` events of its plan (Stop, a
 * takeover, an error or exit). Null when no button is down then. A drag first presses Esc, which
 * cancels a native or HTML5 drag session, then lets go at its start, so a stopped drop never
 * lands at the target. A draw lets go at the last posted point, so the stroke ends where it was.
 * Never at the live pointer, which the person's hand may have moved.
 */
export function stopRelease(
  verb: "drag" | "draw",
  plan: GesturePlan,
  posted: number,
): { readonly escape: boolean; readonly x: number; readonly y: number } | null {
  const sent = plan.events.slice(0, Math.max(0, Math.min(posted, plan.events.length)));
  let down: GestureEvent | null = null;
  for (const event of sent) {
    if (event.kind === "down") down = event;
    else if (event.kind === "up") down = null;
  }
  if (!down) return null;
  if (verb === "drag") return { escape: true, x: down.x, y: down.y };
  const last = sent[sent.length - 1]!;
  return { escape: false, x: last.x, y: last.y };
}
