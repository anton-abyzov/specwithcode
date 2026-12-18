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

/** How far the scroller is from where a jump to `element` puts it; 0 when it is in place. */
function landingOffset(scroller: ScrollBox, element: ScrollBox, margin: number): number {
  const wanted =
    scroller.scrollTop +
    element.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top -
    margin;
  // A target near the top of the page cannot go higher than the page's start.
  return Math.max(0, wanted) - scroller.scrollTop;
}

/** What a landing needs from the browser; tests pass their own. */
export interface LandingHost {
  /** Calls `onChange` when the layout around `element` may have changed. Returns a stop. */
  watchLayout(scroller: ScrollBox, element: ScrollBox, onChange: () => void): () => void;
  /** Calls `onInput` when the user scrolls or presses something. Returns a stop. */
  watchUser(scroller: ScrollBox, onInput: () => void): () => void;
  /** Calls `run` once after `ms`. Returns a cancel. */
  after(ms: number, run: () => void): () => void;
}

/** A page still loading gets this long to grow under a jump. */
export const LANDING_HOLD_MS = 10_000;
const USER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const domLandingHost: LandingHost = {
  watchLayout(scroller, element, onChange) {
    if (typeof ResizeObserver !== "function") return () => {};
    // An observer reports every box once when it starts. That first report is not a change,
    // and acting on it would cut the jump's own animation short, unless the page did grow
    // in the meantime.
    const heightAtStart = (scroller as Element).scrollHeight;
    let started = false;
    const observer = new ResizeObserver(() => {
      const first = !started;
      started = true;
      if (!first || (scroller as Element).scrollHeight !== heightAtStart) onChange();
    });
    // The target and everything around it up to the scroller: rows loading into the target
    // and content loading above it both change one of these boxes.
    for (let node: ScrollBox | null = element; node !== null && node !== scroller;) {
      observer.observe(node as Element);
      node = node.parentElement;
    }
    return () => observer.disconnect();
  },
  watchUser(_scroller, onInput) {
    if (typeof document === "undefined") return () => {};
    const options = { capture: true, passive: true } as const;
    for (const name of USER_EVENTS) document.addEventListener(name, onInput, options);
    return () => {
      for (const name of USER_EVENTS) document.removeEventListener(name, onInput, options);
    };
  },
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

let releaseLanding: (() => void) | null = null;

/**
 * `scrollPageTo`, then keeps the landing while the page is still loading. A jump made before
 * the rows arrive stops short, because the page is not yet tall enough to bring the target to
 * the top; when it grows, the jump is finished. The hold ends once the target is in place, the
 * moment the user scrolls, clicks or types, on the next landing, or after `LANDING_HOLD_MS`.
 * Returns a function that ends the hold.
 */
export function landOnPage(
  element: ScrollBox,
  options: { readonly smooth: boolean; readonly margin?: number },
  overflowOf: OverflowOf = computedOverflow,
  host: LandingHost = domLandingHost,
): () => void {
  releaseLanding?.();
  if (!scrollPageTo(element, options, overflowOf)) return () => {};
  const scroller = pageScroller(element, overflowOf)!;
  const margin = options.margin ?? 0;
  const stops: Array<() => void> = [];
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    for (const stop of stops) stop();
    if (releaseLanding === release) releaseLanding = null;
  };
  const settle = () => {
    if (!held) return;
    const offset = landingOffset(scroller, element, margin);
    if (Math.abs(offset) <= 1) {
      release();
      return;
    }
    // Still short, or pushed away by content that loaded above. No animation: the first jump
    // already showed the movement.
    const top = Math.max(0, scroller.scrollTop + offset);
    if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top, behavior: "auto" });
    else scroller.scrollTop = top;
    undoClippedScroll(scroller, overflowOf);
  };
  stops.push(
    host.watchLayout(scroller, element, settle),
    host.watchUser(scroller, release),
    host.after(LANDING_HOLD_MS, release),
  );
  releaseLanding = release;
  return release;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
