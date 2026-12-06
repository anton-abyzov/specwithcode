/**
 * Where the quick pop-up goes on screen (1678). Pure geometry: the display under the
 * pointer, the place the settings name, and a clamp that keeps the window on that display.
 */
import type { QuickAskPoint, QuickAskPosition, QuickAskSize } from "@specweave-studio/contracts";

export interface QuickEntryRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const QUICK_ENTRY_WIDTHS: Readonly<Record<QuickAskSize, number>> = {
  compact: 560,
  regular: 680,
  large: 820,
};
/** The input alone, before a conversation is on screen. */
export const QUICK_ENTRY_COMPOSE_HEIGHT = 196;
/** The pop-up never covers more than this share of the display's height. */
export const QUICK_ENTRY_MAX_HEIGHT_SHARE = 0.7;
const QUICK_ENTRY_CONVERSATION_HEIGHT = 620;
const EDGE_MARGIN = 12;
/** The window's top edge sits this far down the work area for "upper third". */
const UPPER_THIRD_TOP_SHARE = 0.2;

export function quickEntrySize(input: {
  readonly size: QuickAskSize;
  readonly expanded: boolean;
  readonly workArea: QuickEntryRect;
}): { readonly width: number; readonly height: number } {
  const width = Math.min(
    QUICK_ENTRY_WIDTHS[input.size],
    Math.max(320, input.workArea.width - EDGE_MARGIN * 2),
  );
  const tallest = Math.max(
    QUICK_ENTRY_COMPOSE_HEIGHT,
    Math.floor(input.workArea.height * QUICK_ENTRY_MAX_HEIGHT_SHARE),
  );
  const height = input.expanded
    ? Math.min(QUICK_ENTRY_CONVERSATION_HEIGHT, tallest)
    : Math.min(QUICK_ENTRY_COMPOSE_HEIGHT, tallest);
  return { width, height };
}

function clamp(value: number, low: number, high: number): number {
  return Math.round(Math.min(Math.max(value, low), Math.max(low, high)));
}

/** The rectangle moved, never resized, until it lies inside the work area. */
export function clampQuickEntryBounds(
  bounds: QuickEntryRect,
  workArea: QuickEntryRect,
): QuickEntryRect {
  return {
    width: bounds.width,
    height: bounds.height,
    x: clamp(
      bounds.x,
      workArea.x + EDGE_MARGIN,
      workArea.x + workArea.width - bounds.width - EDGE_MARGIN,
    ),
    y: clamp(
      bounds.y,
      workArea.y + EDGE_MARGIN,
      workArea.y + workArea.height - bounds.height - EDGE_MARGIN,
    ),
  };
}

/**
 * The pop-up's bounds on the display under the pointer. "last" keeps the corner the
 * person dragged it to when that corner is on this display, and falls back to the upper
 * third on any other display, so the pop-up always opens where the pointer is.
 */
export function quickEntryBounds(input: {
  readonly workArea: QuickEntryRect;
  readonly size: QuickAskSize;
  readonly expanded: boolean;
  readonly position: QuickAskPosition;
  readonly lastPosition: QuickAskPoint | null;
}): QuickEntryRect {
  const { workArea } = input;
  const { width, height } = quickEntrySize(input);
  const centeredX = workArea.x + (workArea.width - width) / 2;
  const last = input.lastPosition;
  const lastIsHere =
    last !== null &&
    last.x >= workArea.x &&
    last.x < workArea.x + workArea.width &&
    last.y >= workArea.y &&
    last.y < workArea.y + workArea.height;
  const origin =
    input.position === "last" && last !== null && lastIsHere
      ? { x: last.x, y: last.y }
      : input.position === "center"
        ? { x: centeredX, y: workArea.y + (workArea.height - height) / 2 }
        : { x: centeredX, y: workArea.y + workArea.height * UPPER_THIRD_TOP_SHARE };
  return clampQuickEntryBounds({ ...origin, width, height }, workArea);
}

/**
 * Growing from the input to a conversation keeps the top edge where it is, unless the
 * taller window would leave the display; then it slides up just enough.
 */
export function resizeQuickEntryBounds(input: {
  readonly current: QuickEntryRect;
  readonly workArea: QuickEntryRect;
  readonly size: QuickAskSize;
  readonly expanded: boolean;
}): QuickEntryRect {
  const { width, height } = quickEntrySize(input);
  return clampQuickEntryBounds(
    {
      x: input.current.x + (input.current.width - width) / 2,
      y: input.current.y,
      width,
      height,
    },
    input.workArea,
  );
}

/** Electron draws acrylic from Windows 11 22H2 (build 22621); older Windows keeps the opaque surface. */
export function quickAskGlassSupported(platform: NodeJS.Platform, osRelease: string): boolean {
  if (platform === "darwin") return true;
  if (platform !== "win32") return false;
  const build = Number(osRelease.split(".")[2]);
  return Number.isFinite(build) && build >= 22621;
}
