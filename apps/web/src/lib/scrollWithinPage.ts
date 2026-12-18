/**
 * Jumping to a section without `scrollIntoView` (1922).
 *
 * `scrollIntoView` and `focus()` scroll every ancestor that can scroll, and `overflow: hidden`
 * still counts: it hides the scrollbar, not the ability. When a clipped shell around the page
 * has any extra height, the jump slides the whole page up inside it. The top bar leaves the
 * window, the bottom shows blank, and no wheel can bring it back because the shell takes no
 * wheel input. So a jump here moves the page's own scroller and nothing else, and a shell that
 * was moved anyway is put back.
 */

/** The part of an element these functions use; a DOM element fits it. */
export interface ScrollBox {
  scrollTop: number;
  readonly parentElement: ScrollBox | null;
  getBoundingClientRect(): { readonly top: number };
  scrollTo?(options: { top: number; behavior: "auto" | "smooth" }): void;
}

export type OverflowOf = (element: ScrollBox) => string;

const computedOverflow: OverflowOf = (element) =>
  typeof getComputedStyle === "function" ? getComputedStyle(element as Element).overflowY : "";

const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";

/** The nearest ancestor the user can scroll with a wheel or the keyboard. */
export function pageScroller(
  element: ScrollBox,
  overflowOf: OverflowOf = computedOverflow,
): ScrollBox | null {
  for (let node = element.parentElement ?? null; node !== null; node = node.parentElement ?? null) {
    if (scrolls(overflowOf(node))) return node;
  }
  return null;
}

/**
 * Puts back every clipped ancestor that something scrolled. Returns how many it moved.
 * An ancestor the user can scroll is left alone.
 */
export function undoClippedScroll(
  from: ScrollBox | null,
  overflowOf: OverflowOf = computedOverflow,
): number {
  let moved = 0;
  for (let node = from?.parentElement ?? null; node !== null; node = node.parentElement ?? null) {
    if (node.scrollTop !== 0 && !scrolls(overflowOf(node))) {
      node.scrollTop = 0;
      moved += 1;
    }
  }
  return moved;
}

/**
 * Brings `element` to the top of the page's scroller, `margin` pixels below its edge.
 * False when there is no scroller to move.
 */
export function scrollPageTo(
  element: ScrollBox,
  options: { readonly smooth: boolean; readonly margin?: number },
  overflowOf: OverflowOf = computedOverflow,
): boolean {
  const scroller = pageScroller(element, overflowOf);
  if (scroller === null) return false;
  const top = Math.max(
    0,
    scroller.scrollTop +
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      (options.margin ?? 0),
  );
  if (typeof scroller.scrollTo === "function") {
    scroller.scrollTo({ top, behavior: options.smooth ? "smooth" : "auto" });
  } else scroller.scrollTop = top;
  undoClippedScroll(scroller, overflowOf);
  return true;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
