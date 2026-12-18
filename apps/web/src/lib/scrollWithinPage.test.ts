import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  domLandingHost,
  LANDING_HOLD_MS,
  LANDING_SETTLE_MS,
  type LandingHost,
  landOnPage,
  pageScroller,
  type ScrollBox,
  scrollPageTo,
  undoClippedScroll,
} from "./scrollWithinPage";

interface Box extends ScrollBox {
  readonly overflow: string;
  readonly top: number;
  parentElement: Box | null;
}

const box = (overflow: string, top: number, parent: Box | null, scrollTop = 0): Box => ({
  overflow,
  top,
  scrollTop,
  parentElement: parent,
  getBoundingClientRect: () => ({ top }),
});
const overflowOf = (element: ScrollBox) => (element as Box).overflow;

describe("scrolling inside the page", () => {
  it("moves only the scroller the user can scroll, never a clipped shell", () => {
    const shell = box("hidden", 0, null);
    const scroller = box("auto", 52, shell, 300);
    const section = box("visible", 900, box("visible", 60, scroller));
    expect(pageScroller(section, overflowOf)).toBe(scroller);
    expect(scrollPageTo(section, { smooth: false, margin: 12 }, overflowOf)).toBe(true);
    expect(scroller.scrollTop).toBe(300 + 900 - 52 - 12);
    expect(shell.scrollTop).toBe(0);
  });

  it("puts back a clipped shell that was scrolled, and leaves a real scroller alone", () => {
    const root = box("visible", 0, null, 40);
    const shell = box("hidden", 0, root, 365);
    const scroller = box("auto", -313, shell, 1200);
    const section = box("visible", 10, scroller);
    expect(undoClippedScroll(section, overflowOf)).toBe(2);
    expect([root.scrollTop, shell.scrollTop, scroller.scrollTop]).toEqual([0, 0, 1200]);
    expect(undoClippedScroll(section, overflowOf)).toBe(0);
  });

  it("does nothing without a scroller", () => {
    const section = box("visible", 10, box("hidden", 0, null));
    expect(scrollPageTo(section, { smooth: false }, overflowOf)).toBe(false);
  });
});

/**
 * A page 660 px tall whose content is `height` px: the scroller clamps like a browser does,
 * and the section's top follows the scroll position.
 */
function shortPage(sectionAt: number, height: number, smooth = false) {
  const page = { height, sectionAt };
  const jumps: Array<{ top: number; behavior: string }> = [];
  const scroller: Box & { scrollHeight: number; clientHeight: number } = {
    overflow: "auto",
    top: 52,
    scrollTop: 0,
    get scrollHeight() {
      return page.height;
    },
    clientHeight: 660,
    parentElement: box("hidden", 0, null),
    getBoundingClientRect: () => ({ top: 52 }),
    scrollTo(jump) {
      jumps.push(jump);
      // A smooth jump has not moved yet when the call returns.
      if (jump.behavior === "auto") arrive(jump.top);
    },
  };
  const arrive = (top: number) => {
    scroller.scrollTop = Math.max(0, Math.min(top, page.height - 660));
  };
  const section: Box & { isConnected: boolean } = {
    overflow: "visible",
    top: 0,
    scrollTop: 0,
    isConnected: true,
    parentElement: scroller,
    getBoundingClientRect: () => ({ top: 52 + page.sectionAt - scroller.scrollTop }),
  };
  const calls = {
    layout: () => {},
    scroll: () => {},
    user: () => {},
    /** The newest timer still armed. */
    timer: () => {},
    timers: [] as Array<{ ms: number; run: () => void; cancelled: boolean }>,
    watched: 0,
    stopped: 0,
  };
  const host: LandingHost = {
    watchLayout: (_scroller, _element, onChange) => {
      calls.watched += 1;
      calls.layout = onChange;
      return () => void (calls.stopped += 1);
    },
    watchUser: (_scroller, onInput) => {
      calls.user = onInput;
      return () => void (calls.stopped += 1);
    },
    watchScroll: (_scroller, onScroll) => {
      calls.scroll = onScroll;
      return () => void (calls.stopped += 1);
    },
    after: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      calls.timers.push(timer);
      calls.timer = run;
      return () => void (timer.cancelled = true);
    },
  };
  const land = () => landOnPage(section, { smooth, margin: 12 }, overflowOf, host);
  return { page, scroller, section, jumps, arrive, calls, land };
}

describe("landing on a page that is still loading", () => {
  it("finishes the jump when the rows arrive, then lets go", () => {
    const { page, scroller, calls, land } = shortPage(1019, 1351);
    land();
    // Not tall enough yet: the card stops 316 px short of the top.
    expect(scroller.scrollTop).toBe(691);
    page.height = 23989;
    calls.layout();
    expect(scroller.scrollTop).toBe(1019 - 12);
    expect(calls.stopped).toBe(3);
    // Let go: later reports move nothing.
    scroller.scrollTop = 5000;
    calls.layout();
    expect(scroller.scrollTop).toBe(5000);
  });

  it("holds nothing when the jump reached its target", () => {
    const { scroller, calls, land } = shortPage(1019, 23989);
    land();
    expect(scroller.scrollTop).toBe(1019 - 12);
    expect(calls.watched).toBe(0);
  });

  it("lands on the card where it is once content above has loaded too", () => {
    const { page, scroller, calls, land } = shortPage(1019, 1351);
    land();
    page.height = 24289;
    page.sectionAt = 1319;
    calls.layout();
    expect(scroller.scrollTop).toBe(1319 - 12);
  });

  it("moves nothing on a report that brought nothing new to reach", () => {
    const { page, scroller, jumps, calls, land } = shortPage(1019, 1351);
    land();
    expect(jumps).toHaveLength(1);
    calls.layout();
    expect(jumps).toHaveLength(1);
    expect(calls.stopped).toBe(0);
    // Still held: the rows arriving later finish the jump.
    page.height = 23989;
    calls.layout();
    expect(scroller.scrollTop).toBe(1019 - 12);
  });

  it("goes on with the same smooth motion and never snaps a jump in flight", () => {
    const { page, scroller, jumps, arrive, calls, land } = shortPage(1019, 1351, true);
    land();
    // In flight: the scroller has not moved, and a sample resizes the card.
    expect(scroller.scrollTop).toBe(0);
    calls.layout();
    expect(jumps).toEqual([{ top: 1007, behavior: "smooth" }]);
    arrive(300);
    page.height = 23989;
    calls.layout();
    expect(jumps[1]).toEqual({ top: 1007, behavior: "smooth" });
    expect(calls.stopped).toBe(3);
  });

  it("stops following a page that stays too short for the jump", () => {
    const { page, scroller, calls, land } = shortPage(1019, 1351);
    land();
    expect(calls.timers.map((timer) => timer.ms)).toEqual([LANDING_HOLD_MS]);
    page.height = 1500;
    calls.layout();
    expect(scroller.scrollTop).toBe(840);
    // One short wait, once; the long one stays as the ceiling.
    page.height = 1556;
    calls.layout();
    expect(calls.timers.map((timer) => [timer.ms, timer.cancelled])).toEqual([
      [LANDING_HOLD_MS, false],
      [LANDING_SETTLE_MS, false],
    ]);
    calls.timer();
    expect(calls.stopped).toBe(3);
    expect(calls.timers.every((timer) => timer.cancelled)).toBe(true);
    // A later sample adds a row: the list stays where it is.
    const before = scroller.scrollTop;
    page.height = 1612;
    calls.layout();
    expect(scroller.scrollTop).toBe(before);
  });

  it("does not shorten the wait when the page only shrank", () => {
    const { page, calls, land } = shortPage(1019, 1351);
    land();
    page.height = 1300;
    calls.layout();
    expect(calls.timers.map((timer) => timer.ms)).toEqual([LANDING_HOLD_MS]);
  });

  it("never moves the page after the user scrolls, clicks or types", () => {
    const { page, scroller, calls, land } = shortPage(1019, 1351);
    land();
    calls.user();
    scroller.scrollTop = 200;
    page.height = 23989;
    calls.layout();
    expect(scroller.scrollTop).toBe(200);
    expect(calls.stopped).toBe(3);
  });

  it("gives up after the hold time, on the next landing there, and when told to", () => {
    const first = shortPage(1019, 1351);
    first.land();
    first.calls.timer();
    first.page.height = 23989;
    first.calls.layout();
    expect(first.scroller.scrollTop).toBe(691);

    const second = shortPage(1019, 1351);
    second.land();
    second.land();
    expect(second.calls.stopped).toBe(3);
    const release = second.land();
    release();
    expect(second.calls.stopped).toBe(9);
    second.page.height = 23989;
    second.calls.layout();
    expect(second.scroller.scrollTop).toBe(691);
  });

  it("lets go when something else moved the page", () => {
    const { page, scroller, calls, land } = shortPage(1019, 1351);
    land();
    // Not a wheel or a key: a search in the page, say, scrolled it back up.
    scroller.scrollTop = 120;
    calls.layout();
    expect(calls.stopped).toBe(3);
    page.height = 23989;
    calls.layout();
    expect(scroller.scrollTop).toBe(120);
  });

  it("lets go when something else scrolled back during or after a smooth jump", () => {
    const { page, scroller, arrive, jumps, calls, land } = shortPage(1019, 1351, true);
    land();
    // The jump's own frames close in on the aim.
    for (const top of [200, 500, 691]) {
      arrive(top);
      calls.scroll();
    }
    expect(calls.stopped).toBe(0);
    // Then a search in the page scrolls it back up.
    arrive(120);
    calls.scroll();
    expect(calls.stopped).toBe(3);
    page.height = 23989;
    calls.layout();
    expect(jumps).toHaveLength(1);
    expect(scroller.scrollTop).toBe(120);
  });

  it("lets go when the card has left the page, without moving anything", () => {
    const { page, scroller, section, jumps, calls, land } = shortPage(1019, 1351);
    land();
    section.isConnected = false;
    page.height = 23989;
    calls.layout();
    expect(jumps).toHaveLength(1);
    expect(scroller.scrollTop).toBe(691);
    expect(calls.stopped).toBe(3);
  });

  it("is replaced by a plain jump in the same page, and not by one in another", () => {
    const first = shortPage(1019, 1351);
    first.land();
    const other = shortPage(1019, 1351);
    other.land();
    expect(first.calls.stopped).toBe(0);
    scrollPageTo(first.section, { smooth: false, margin: 300 }, overflowOf);
    expect(first.calls.stopped).toBe(3);
    expect(other.calls.stopped).toBe(0);
    other.calls.user();
  });

  it("holds nothing where there is no scroller", () => {
    const section = box("visible", 10, box("hidden", 0, null));
    const host: LandingHost = {
      watchLayout: () => {
        throw new Error("watched");
      },
      watchScroll: () => () => {},
      watchUser: () => () => {},
      after: () => () => {},
    };
    landOnPage(section, { smooth: false }, overflowOf, host)();
  });
});

describe("what a landing watches in the browser", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("observes the target and what surrounds it, up to the scroller", () => {
    const observed: unknown[] = [];
    let disconnected = 0;
    let report = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          report = callback;
        }
        observe(node: unknown) {
          observed.push(node);
        }
        disconnect() {
          disconnected += 1;
        }
      },
    );
    const scroller = box("auto", 52, box("hidden", 0, null));
    const wrapper = box("visible", 60, scroller);
    const section = box("visible", 900, wrapper);
    let changes = 0;
    const stop = domLandingHost.watchLayout(scroller, section, () => void (changes += 1));
    expect(observed).toEqual([section, wrapper]);
    report();
    expect(changes).toBe(1);
    stop();
    expect(disconnected).toBe(1);
  });

  it("hears the scroller's own scroll events, and stops listening", () => {
    const heard: Array<() => void> = [];
    const scroller = Object.assign(box("auto", 0, null), {
      addEventListener: (name: string, run: () => void) => name === "scroll" && heard.push(run),
      removeEventListener: (_name: string, run: () => void) => heard.splice(heard.indexOf(run), 1),
    });
    let scrolls = 0;
    const stop = domLandingHost.watchScroll(scroller, () => void (scrolls += 1));
    heard[0]!();
    expect(scrolls).toBe(1);
    stop();
    expect(heard).toHaveLength(0);
    domLandingHost.watchScroll(box("auto", 0, null), () => {})();
  });

  it("hears a wheel, a touch, a press and a key anywhere, and stops listening", () => {
    const listening = new Map<string, { run: () => void; options: unknown }>();
    vi.stubGlobal("document", {
      addEventListener: (name: string, run: () => void, options: unknown) =>
        void listening.set(name, { run, options }),
      removeEventListener: (name: string, run: () => void, options: unknown) => {
        const entry = listening.get(name);
        if (entry?.run === run && entry.options === options) listening.delete(name);
      },
    });
    let inputs = 0;
    const stop = domLandingHost.watchUser(box("auto", 0, null), () => void (inputs += 1));
    expect([...listening.keys()].toSorted()).toEqual(
      ["keydown", "pointerdown", "touchstart", "wheel"].toSorted(),
    );
    expect(listening.get("wheel")!.options).toEqual({ capture: true, passive: true });
    listening.get("wheel")!.run();
    expect(inputs).toBe(1);
    stop();
    expect(listening.size).toBe(0);
  });
});
