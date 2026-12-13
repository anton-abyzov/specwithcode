import type { PreviewMiniPlayerFrame } from "../preview/previewMiniPlayerLayout";
import type { PreviewMiniPlayerSize } from "~/previewMiniPlayerStore";

const GAP = 8;

/**
 * Where "Jump to latest" goes when the floating preview covers its usual
 * place in the middle of the chat lane: beside the preview in the wider free
 * part of the lane, or just above the preview when neither side has room.
 * Coordinates are the chat canvas's; `bottom` is the pill's distance from the
 * canvas's bottom edge.
 */
export function resolveJumpToLatestShift(input: {
  readonly container: PreviewMiniPlayerSize;
  readonly insetStart: number;
  readonly insetEnd: number;
  readonly bottom: number;
  readonly pill: PreviewMiniPlayerSize;
  readonly frame: PreviewMiniPlayerFrame | null;
}): { readonly x: number; readonly lift: number } {
  const { container, insetStart, insetEnd, bottom, pill, frame } = input;
  const none = { x: 0, lift: 0 };
  if (!frame) return none;
  const rowBottom = container.height - bottom;
  const rowTop = rowBottom - pill.height;
  if (frame.y >= rowBottom + GAP || frame.y + frame.height <= rowTop - GAP) return none;
  const laneLeft = insetStart;
  const laneRight = container.width - insetEnd;
  const center = (laneLeft + laneRight) / 2;
  const frameRight = frame.x + frame.width;
  if (frame.x >= center + pill.width / 2 + GAP || frameRight <= center - pill.width / 2 - GAP) {
    return none;
  }
  const left = { start: laneLeft + GAP, end: frame.x - GAP };
  const right = { start: frameRight + GAP, end: laneRight - GAP };
  const wider = right.end - right.start > left.end - left.start ? right : left;
  if (wider.end - wider.start >= pill.width) {
    return { x: Math.round((wider.start + wider.end) / 2 - center), lift: 0 };
  }
  const lift = rowBottom - frame.y + GAP;
  return frame.y - GAP - pill.height >= GAP ? { x: 0, lift: Math.round(lift) } : none;
}
