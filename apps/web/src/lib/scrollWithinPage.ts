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
  /** Content and window height; a scroller has both. Used to tell a jump that stopped short. */
  readonly scrollHeight?: number;
  readonly clientHeight?: number;
  /** False once the element has left the document. */
  readonly isConnected?: boolean;
  readonly parentElement: ScrollBox | null;
  getBoundingClientRect(): { readonly top: number };
  scrollTo?(options: { top: number; behavior: "auto" | "smooth" }): void;
}

export type OverflowOf = (element: ScrollBox) => string;

const computedOverflow: OverflowOf = (element) =>
  typeof getComputedStyle === "function" ? getComputedStyle(element as Element).overflowY : "";

/** The landing each scroller is still holding, if any: how to end it. */
const landingHolds = new WeakMap<ScrollBox, () => void>();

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
  // A new jump replaces whatever an earlier landing was still waiting to finish.
  landingHolds.get(scroller)?.();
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

/** Where a jump to `element` wants the scroller, and the furthest the page lets it go now. */
function landing(scroller: ScrollBox, element: ScrollBox, margin: number) {
  const wanted = Math.max(
    0,
    scroller.scrollTop +
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      margin,
  );
  const furthest =
    scroller.scrollHeight === undefined || scroller.clientHeight === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  return { wanted, reachable: Math.min(wanted, furthest), short: wanted > furthest + 1 };
}

/** What a landing needs from the browser; tests pass their own. */
export interface LandingHost {
  /** Calls `onChange` when the layout around `element` may have changed. Returns a stop. */
  watchLayout(scroller: ScrollBox, element: ScrollBox, onChange: () => void): () => void;
  /** Calls `onScroll` whenever the scroller's position changed. Returns a stop. */
  watchScroll(scroller: ScrollBox, onScroll: () => void): () => void;
  /** Calls `onInput` when the user scrolls or presses something. Returns a stop. */
  watchUser(scroller: ScrollBox, onInput: () => void): () => void;
  /** Calls `run` once after `ms`. Returns a cancel. */
  after(ms: number, run: () => void): () => void;
}

/** A page still loading gets this long to grow under a jump that stopped short. */
export const LANDING_HOLD_MS = 10_000;
/** Once the page has grown and the jump moved on, later parts get this long to arrive. */
export const LANDING_SETTLE_MS = 1_500;
const USER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

export const domLandingHost: LandingHost = {
  watchLayout(scroller, element, onChange) {
    if (typeof ResizeObserver !== "function") return () => {};
    const observer = new ResizeObserver(onChange);
    // The target and everything around it up to the scroller: rows loading into the target
    // and content loading above it both change one of these boxes.
    for (let node: ScrollBox | null = element; node !== null && node !== scroller;) {
      observer.observe(node as Element);
      node = node.parentElement;
    }
    return () => observer.disconnect();
  },
  watchScroll(scroller, onScroll) {
    type Listen = (name: "scroll", run: () => void, options: { passive: boolean }) => void;
    const target = scroller as ScrollBox & {
      readonly addEventListener?: Listen;
      readonly removeEventListener?: Listen;
    };
    if (typeof target.addEventListener !== "function") return () => {};
    const options = { passive: true };
    target.addEventListener("scroll", onScroll, options);
    return () => target.removeEventListener?.("scroll", onScroll, options);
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

/**
 * `scrollPageTo`, then finishes the jump if the page was too short for it. A jump made before
 * the rows arrive stops at the page's end, short of the target; when the page grows, the jump
 * goes on to wherever it can now reach, with the same motion. A jump that reached its target
 * holds nothing. The hold ends when the target is in place, the moment the user scrolls,
 * clicks or types, when anything else moves the scroller away from where the jump is going
 * (the browser keeping content in place counts, which only leaves the page where it is), when
 * the target leaves the page, on the next jump in the same scroller, `LANDING_SETTLE_MS`
 * after the page first grew, or after `LANDING_HOLD_MS` at the latest. Returns a function
 * that ends the hold.
 */
export function landOnPage(
  element: ScrollBox,
  options: { readonly smooth: boolean; readonly margin?: number },
  overflowOf: OverflowOf = computedOverflow,
  host: LandingHost = domLandingHost,
): () => void {
  const scroller = pageScroller(element, overflowOf);
  if (scroller === null) return () => {};
  const margin = options.margin ?? 0;
  // Read before the jump: a smooth one has not moved yet, an instant one already has.
  const start = landing(scroller, element, margin);
  scrollPageTo(element, options, overflowOf);
  if (!start.short) return () => {};

  let aimed = start.reachable;
  // How far the scroller was from `aimed` when last looked at. A jump only ever closes that
  // distance, so anything that widens it is someone else's scroll.
  let away = Math.abs(scroller.scrollTop - aimed);
  let held = true;
  let settling = false;
  const stops: Array<() => void> = [];
  const release = () => {
    if (!held) return;
    held = false;
    for (const stop of stops) stop();
    if (landingHolds.get(scroller) === release) landingHolds.delete(scroller);
  };
  const follow = () => {
    if (!held) return;
    const nowAway = Math.abs(scroller.scrollTop - aimed);
    if (nowAway > away + 1) release();
    else away = nowAway;
  };
  const settle = () => {
    if (!held) return;
    if (element.isConnected === false || scroller.isConnected === false) {
      release();
      return;
    }
    const now = landing(scroller, element, margin);
    // Nothing new to reach: the jump in flight, or a card that only changed its height.
    if (Math.abs(now.reachable - aimed) <= 1) {
      // Further from the aim than before, with the page unchanged: something else scrolled.
      if (now.short) follow();
      else release();
      return;
    }
    const grew = now.reachable > aimed;
    aimed = now.reachable;
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: aimed, behavior: options.smooth ? "smooth" : "auto" });
    } else scroller.scrollTop = aimed;
    undoClippedScroll(scroller, overflowOf);
    away = Math.abs(scroller.scrollTop - aimed);
    if (!now.short) {
      release();
      return;
    }
    // Still short after the page grew. Give the rest a moment, once, not the whole hold: a
    // list that stays too short for the jump must not follow every later sample.
    if (grew && !settling) {
      settling = true;
      stops.push(host.after(LANDING_SETTLE_MS, release));
    }
  };
  landingHolds.set(scroller, release);
  stops.push(host.after(LANDING_HOLD_MS, release));
  stops.push(host.watchUser(scroller, release));
  stops.push(host.watchScroll(scroller, follow));
  stops.push(host.watchLayout(scroller, element, settle));
  return release;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
