/**
 * Window places for `place` (t83 contract, sections 3.6 and 5.4). A slot is a named part of a
 * display's visible area (no menu bar, notch or Dock) or four whole percentages. Pure: the helper
 * computes each goal frame in global points from the target display's visible frame.
 */
import { LIVE_AGENT_MAX_PLACE, LIVE_AGENT_MIN_PLACE_PERCENT } from "./limits.ts";

/** `[x, y, w, h]` as fractions of the visible area. */
type Fractions = readonly [number, number, number, number];

export const WINDOW_SLOTS = {
  fill: [0, 0, 1, 1],
  left: [0, 0, 1 / 2, 1],
  right: [1 / 2, 0, 1 / 2, 1],
  top: [0, 0, 1, 1 / 2],
  bottom: [0, 1 / 2, 1, 1 / 2],
  "top-left": [0, 0, 1 / 2, 1 / 2],
  "top-right": [1 / 2, 0, 1 / 2, 1 / 2],
  "bottom-left": [0, 1 / 2, 1 / 2, 1 / 2],
  "bottom-right": [1 / 2, 1 / 2, 1 / 2, 1 / 2],
  "left-third": [0, 0, 1 / 3, 1],
  "middle-third": [1 / 3, 0, 1 / 3, 1],
  "right-third": [2 / 3, 0, 1 / 3, 1],
  "left-two-thirds": [0, 0, 2 / 3, 1],
  "right-two-thirds": [1 / 3, 0, 2 / 3, 1],
  "top-third": [0, 0, 1, 1 / 3],
  "bottom-third": [0, 2 / 3, 1, 1 / 3],
  center: [1 / 8, 1 / 8, 3 / 4, 3 / 4],
} as const satisfies Record<string, Fractions>;

export type WindowSlotName = keyof typeof WINDOW_SLOTS;
export const WINDOW_SLOT_NAMES = Object.keys(WINDOW_SLOTS) as readonly WindowSlotName[];

/** Whole percentages of the visible area, each side at least 10. */
export interface PercentSlot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A named slot, percentages, or `same`: the window keeps its place as fractions of the visible
 * area and moves to another display. `same` needs a display other than `same`.
 */
export type WindowSlot = WindowSlotName | PercentSlot | "same";

/** The window's own display, the one with the menu bar, the next one, or the Nth from the left. */
export type PlaceDisplay = "same" | "main" | "other" | number;

/** One window to move: a resolved app and, when the app has several, a title to pick one by. */
export interface PlaceTarget {
  readonly bundleId: string;
  /** Matched as a substring among that app's standard windows; a tie moves nothing. */
  readonly title: string | null;
  readonly slot: WindowSlot;
  readonly display: PlaceDisplay;
}

/** Spoken and written forms people use for the named slots. */
const SPOKEN: Readonly<Record<string, WindowSlotName>> = {
  "left half": "left",
  "right half": "right",
  "top half": "top",
  "bottom half": "bottom",
  "upper left": "top-left",
  "upper right": "top-right",
  "lower left": "bottom-left",
  "lower right": "bottom-right",
  "top left": "top-left",
  "top right": "top-right",
  "bottom left": "bottom-left",
  "bottom right": "bottom-right",
  "top left quarter": "top-left",
  "top right quarter": "top-right",
  "bottom left quarter": "bottom-left",
  "bottom right quarter": "bottom-right",
  "left third": "left-third",
  "middle third": "middle-third",
  "center third": "middle-third",
  "right third": "right-third",
  "left two thirds": "left-two-thirds",
  "right two thirds": "right-two-thirds",
  "top third": "top-third",
  "bottom third": "bottom-third",
  "full screen": "fill",
  "whole screen": "fill",
  maximize: "fill",
  middle: "center",
  centre: "center",
};

/** A slot name, a spoken form or `X% Y% W% H%`, or null. */
export function readSlot(text: string): WindowSlot | null {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, " ");
  if (t === "same") return "same";
  if (Object.hasOwn(WINDOW_SLOTS, t)) return t as WindowSlotName;
  if (Object.hasOwn(SPOKEN, t)) return SPOKEN[t]!;
  const pct = /^(\d{1,3})% (\d{1,3})% (\d{1,3})% (\d{1,3})%$/.exec(t);
  if (!pct) return null;
  const [x, y, w, h] = pct.slice(1).map(Number) as [number, number, number, number];
  const slot = { x, y, w, h };
  return isPercentSlot(slot) ? slot : null;
}

export function isPercentSlot(value: PercentSlot): boolean {
  const whole = (n: number) => Number.isInteger(n) && n >= 0 && n <= 100;
  return (
    whole(value.x) &&
    whole(value.y) &&
    whole(value.w) &&
    whole(value.h) &&
    value.w >= LIVE_AGENT_MIN_PLACE_PERCENT &&
    value.h >= LIVE_AGENT_MIN_PLACE_PERCENT &&
    value.x + value.w <= 100 &&
    value.y + value.h <= 100
  );
}

export function isWindowSlotName(value: unknown): value is WindowSlotName {
  return typeof value === "string" && Object.hasOwn(WINDOW_SLOTS, value);
}

/** The slot as the grammar writes it: a name, `same` or `X% Y% W% H%`. */
export function formatSlot(slot: WindowSlot): string {
  return typeof slot === "string" ? slot : `${slot.x}% ${slot.y}% ${slot.w}% ${slot.h}%`;
}

/** The slot's fractions, or null for `same`. */
export function slotFractions(slot: WindowSlot): Fractions | null {
  if (slot === "same") return null;
  if (typeof slot === "string") return WINDOW_SLOTS[slot];
  return [slot.x / 100, slot.y / 100, slot.w / 100, slot.h / 100];
}

export interface Area {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The rectangle in points of a slot of a visible area. Edges are floored from the same fractions,
 * so neighbouring slots meet exactly and an odd point goes to the right or bottom slot.
 */
export function slotRect(slot: Exclude<WindowSlot, "same">, area: Area): Area {
  const f = slotFractions(slot)!;
  const edge = (start: number, size: number, a: number) => start + Math.floor(size * a + 1e-9);
  const x0 = edge(area.x, area.w, f[0]);
  const y0 = edge(area.y, area.h, f[1]);
  const x1 = f[0] + f[2] >= 1 - 1e-9 ? area.x + area.w : edge(area.x, area.w, f[0] + f[2]);
  const y1 = f[1] + f[3] >= 1 - 1e-9 ? area.y + area.h : edge(area.y, area.h, f[1] + f[3]);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Why a set of windows cannot be placed together, or null. 1 to 4 windows; no window twice (two
 * windows of one app need distinct titles); `same` only with another display; two windows on one
 * display may not overlap. Checked whole before any window moves.
 */
export function checkPlacement(
  targets: readonly Pick<PlaceTarget, "bundleId" | "title" | "slot" | "display">[],
): string | null {
  if (targets.length === 0 || targets.length > LIVE_AGENT_MAX_PLACE)
    return `place takes 1 to ${LIVE_AGENT_MAX_PLACE} windows`;
  const seen = new Map<string, (string | null)[]>();
  for (const target of targets) {
    if (target.slot === "same" && target.display === "same")
      return "same needs another display, like on other";
    const app = target.bundleId.toLowerCase();
    const titles = seen.get(app) ?? [];
    const title = target.title?.trim().toLowerCase() ?? null;
    if (titles.some((other) => other === null || title === null || other === title))
      return "a window is named twice; name each window of one app by its title";
    seen.set(app, [...titles, title]);
  }
  for (let i = 0; i < targets.length; i += 1)
    for (let j = i + 1; j < targets.length; j += 1) {
      const a = targets[i]!;
      const b = targets[j]!;
      if (a.display !== b.display) continue;
      const fa = slotFractions(a.slot);
      const fb = slotFractions(b.slot);
      if (!fa || !fb) continue;
      const e = 1e-9;
      if (
        fa[0] < fb[0] + fb[2] - e &&
        fb[0] < fa[0] + fa[2] - e &&
        fa[1] < fb[1] + fb[3] - e &&
        fb[1] < fa[1] + fa[3] - e
      )
        return "two windows would overlap";
    }
  return null;
}
