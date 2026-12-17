/**
 * Handwriting: words drawn by the pen as `draw` strokes, and hand-drawn screen writing (t83
 * contract, sections 3.3 and 3.5). The planner writes `handwrite X Y W H "text"`; this module turns
 * it into strokes, so the planner never plots letters. Pure and deterministic: the same words in
 * the same box always give the same strokes, so a step can be shown, judged and repeated.
 */
import type { Point } from "./protocol.ts";
import {
  LIVE_AGENT_DRAW_SPEED,
  LIVE_AGENT_MAX_GESTURE_MS,
  LIVE_AGENT_MAX_HANDWRITE_LINES,
  LIVE_AGENT_MAX_HANDWRITE_TEXT,
  LIVE_AGENT_MAX_STROKE_POINTS,
  LIVE_AGENT_MAX_STROKES,
  LIVE_AGENT_MIN_HANDWRITE_CAP,
  LIVE_AGENT_MIN_STROKE_PX,
} from "./limits.ts";
import { HANDWRITING_GLYPHS } from "./handwritingGlyphs.ts";
import {
  drawPlan,
  integerStroke,
  StrokeError,
  strokeExtent,
  strokeLength,
  type DrawCommand,
} from "./strokes.ts";

export const HANDWRITE_DEFAULT_SLANT = 8;
export const HANDWRITE_MIN_SLANT = -20;
export const HANDWRITE_MAX_SLANT = 30;

/** Gaps in cap heights: between letters, for a space, and from one line's top to the next. */
const GAP = 0.28;
const SPACE = 0.45;
const LINE = 1.45;
/** Lower case is drawn as small capitals this tall. */
const SMALL = 0.72;

export interface HandwriteOptions {
  /** Degrees the letters lean right, -20 to 30. Default 8. */
  readonly slant?: number;
  /** 0 to 1: how much size and baseline vary. Default 0.5. */
  readonly wobble?: number;
}

export interface HandwriteBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Seeded, so the same words give the same small changes each time. */
function prng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a * 16807) % 2147483647;
    return (a / 2147483647) * 2 - 1;
  };
}

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** The first character with no glyph, or null. Spaces and line breaks need none. */
export function missingGlyph(text: string): string | null {
  for (const ch of text) {
    if (ch === " " || ch === "\n") continue;
    if (!Object.hasOwn(HANDWRITING_GLYPHS, ch.toUpperCase()) || [...ch.toUpperCase()].length !== 1)
      return ch;
  }
  return null;
}

/** Checks the words and the slant; the message is the reason the model hears. */
export function checkHandwriteText(text: string, slant: number): void {
  if (typeof text !== "string" || text.trim().length === 0)
    throw new StrokeError("handwrite needs text");
  if ([...text].length > LIVE_AGENT_MAX_HANDWRITE_TEXT)
    throw new StrokeError(`handwrite is at most ${LIVE_AGENT_MAX_HANDWRITE_TEXT} characters`);
  if (text.split("\n").length > LIVE_AGENT_MAX_HANDWRITE_LINES)
    throw new StrokeError(`handwrite is at most ${LIVE_AGENT_MAX_HANDWRITE_LINES} lines`);
  const missing = missingGlyph(text);
  if (missing !== null) throw new StrokeError(`no handwriting for '${missing}'`);
  if (!Number.isFinite(slant) || slant < HANDWRITE_MIN_SLANT || slant > HANDWRITE_MAX_SLANT)
    throw new StrokeError(`slant is ${HANDWRITE_MIN_SLANT} to ${HANDWRITE_MAX_SLANT} degrees`);
}

interface Laid {
  readonly lines: readonly { readonly strokes: [number, number][][]; readonly width: number }[];
  readonly widest: number;
  readonly tall: number;
  readonly lean: number;
}

/** The words in cap units: x to the right, y down, the first line's cap top at 0. */
function layout(text: string, opts: HandwriteOptions): Laid {
  const slant = opts.slant ?? HANDWRITE_DEFAULT_SLANT;
  checkHandwriteText(text, slant);
  const wobble = Math.min(1, Math.max(0, opts.wobble ?? 0.5));
  const rnd = prng(hash(text));
  const rows = text.split("\n");
  const lines = rows.map((row) => {
    let x = 0;
    const strokes: [number, number][][] = [];
    for (const ch of row) {
      if (ch === " ") {
        x += SPACE;
        continue;
      }
      const [width, list] = HANDWRITING_GLYPHS[ch.toUpperCase()]!;
      const small = ch !== ch.toUpperCase();
      const scale = (small ? SMALL : 1) * (1 + 0.04 * wobble * rnd());
      const base = 0.03 * wobble * rnd();
      for (const stroke of list)
        strokes.push(stroke.map(([u, v]) => [x + u * scale, 1 - (1 - v) * scale + base]));
      x += width * scale + GAP;
    }
    return { strokes, width: Math.max(0, x - GAP) };
  });
  const widest = Math.max(0.001, ...lines.map((line) => line.width));
  return {
    lines,
    widest,
    tall: 1 + LINE * (rows.length - 1),
    lean: Math.tan((slant * Math.PI) / 180),
  };
}

/**
 * The laid-out words at cap height `cap` with the first line's top left at `ox oy`. A stroke too
 * short to draw (a dot, a comma at a small size) becomes a small loop, because a stroke under
 * 8 px is a click.
 */
function place(laid: Laid, ox: number, oy: number, cap: number): Point[][] {
  const out: Point[][] = [];
  const dot = Math.max(LIVE_AGENT_MIN_STROKE_PX / 2, 0.06 * cap);
  laid.lines.forEach((line, row) => {
    for (const stroke of line.strokes) {
      const points = stroke.map(([u, v]) => ({
        // The top of a letter moves right by (1 - v) * tan(slant), so letters lean.
        x: ox + (u + (1 - v) * laid.lean) * cap,
        y: oy + (v + row * LINE) * cap,
      }));
      const whole = integerStroke(points);
      if (
        whole.length >= 2 &&
        strokeLength(whole) >= LIVE_AGENT_MIN_STROKE_PX &&
        strokeExtent(whole) >= LIVE_AGENT_MIN_STROKE_PX
      ) {
        out.push(whole);
        continue;
      }
      const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
      const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
      const loop = [];
      for (let k = 0; k <= 8; k += 1) {
        const a = (k / 8) * 2 * Math.PI;
        loop.push({ x: cx + dot * Math.cos(a), y: cy + dot * Math.sin(a) });
      }
      out.push(integerStroke(loop));
    }
  });
  return out;
}

/**
 * Strokes that write `text` centred in `box` (frame pixels), scaled to fit. `\n` splits it into
 * at most 3 lines; at most 80 characters. Lower case is drawn as small capitals. Throws a
 * `StrokeError` for a character with no glyph, a bad slant or a box with a cap height under 10 px.
 */
export function handwrite(text: string, box: HandwriteBox, opts: HandwriteOptions = {}): Point[][] {
  const laid = layout(text, opts);
  const lean = Math.max(0, laid.lean);
  const cap = Math.min(box.h / (laid.tall + 0.1), box.w / (laid.widest + lean));
  if (!(cap >= LIVE_AGENT_MIN_HANDWRITE_CAP))
    throw new StrokeError("the box is too small to write in");
  const usedW = (laid.widest + lean) * cap;
  const usedH = laid.tall * cap;
  // A left lean moves letter tops left of their base: start right by that much.
  const shift = laid.lean < 0 ? -laid.lean * cap : 0;
  const ox = box.x + (box.w - usedW) / 2 + shift;
  const oy = box.y + (box.h - usedH) / 2;
  return place(laid, ox, oy, cap);
}

/** Hand-drawn screen writing (`text ... hand`): cap height `cap`, the first line's top left at x y. */
export function handwriteAt(
  text: string,
  x: number,
  y: number,
  cap: number,
  opts: HandwriteOptions = {},
): Point[][] {
  const laid = layout(text, opts);
  return place(laid, x + (laid.lean < 0 ? -laid.lean * cap : 0), y, cap);
}

/**
 * `handwrite` as the `draw` commands the desktop runs, in writing order. A drawing over one
 * command's limits (64 strokes, 4000 points, 20 s at `speed`) is split between strokes.
 */
export function handwriteCommands(
  text: string,
  box: HandwriteBox,
  opts: HandwriteOptions & { readonly speed?: number } = {},
): DrawCommand[] {
  const speed = opts.speed ?? LIVE_AGENT_DRAW_SPEED;
  const strokes = handwrite(text, box, opts);
  const chars = [...text].length;
  const commands: DrawCommand[] = [];
  let batch: Point[][] = [];
  let points = 0;
  const flush = () => {
    if (batch.length === 0) return;
    commands.push({ verb: "draw", strokes: batch, speed, source: "handwrite", chars });
    batch = [];
    points = 0;
  };
  for (const stroke of strokes) {
    const fits =
      batch.length < LIVE_AGENT_MAX_STROKES &&
      points + stroke.length <= LIVE_AGENT_MAX_STROKE_POINTS &&
      drawPlan([...batch, stroke], speed).ms <= LIVE_AGENT_MAX_GESTURE_MS;
    if (!fits) flush();
    if (drawPlan([stroke], speed).ms > LIVE_AGENT_MAX_GESTURE_MS)
      throw new StrokeError("the writing takes too long; write fewer words or faster");
    batch.push(stroke);
    points += stroke.length;
  }
  flush();
  return commands;
}
