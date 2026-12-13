/**
 * Reordering by keys and menu (1709): where a row goes for Option or Alt with
 * an arrow, Move up, Move down and Move to top. Null when the move does
 * nothing, so a row at the top ignores Move up.
 */
export type OrderMove = "up" | "down" | "top" | "bottom";

export function orderMoveTarget(index: number, count: number, move: OrderMove): number | null {
  if (index < 0 || index >= count) return null;
  const to =
    move === "up" ? index - 1 : move === "down" ? index + 1 : move === "top" ? 0 : count - 1;
  return to < 0 || to >= count || to === index ? null : to;
}

/** The move an Option/Alt arrow key asks for; Option+Shift jumps to the end. */
export function orderMoveForKey(event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}): OrderMove | null {
  if (!event.altKey || event.metaKey || event.ctrlKey) return null;
  if (event.key === "ArrowUp") return event.shiftKey ? "top" : "up";
  if (event.key === "ArrowDown") return event.shiftKey ? "bottom" : "down";
  return null;
}

/** Whether motion should be cut to an instant move. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** A soft overshoot, the settle a moved row makes (about 280 ms). */
export const ORDER_SPRING = "cubic-bezier(0.34, 1.56, 0.64, 1)";
