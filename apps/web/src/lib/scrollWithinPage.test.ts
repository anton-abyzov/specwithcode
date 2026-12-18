import { describe, expect, it } from "vite-plus/test";

import {
  LANDING_HOLD_MS,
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
function shortPage(sectionAt: number, height: number) {
  const page = { height, sectionAt };
  const scroller: Box = {
    overflow: "auto",
    top: 52,
    scrollTop: 0,
    parentElement: box("hidden", 0, null),
    getBoundingClientRect: () => ({ top: 52 }),
    scrollTo({ top }) {
      scroller.scrollTop = Math.max(0, Math.min(top, page.height - 660));
    },
  };
  const section: Box = {
    overflow: "visible",
    top: 0,
    scrollTop: 0,
    parentElement: scroller,
    getBoundingClientRect: () => ({ top: 52 + page.sectionAt - scroller.scrollTop }),
  };
  const calls = { layout: () => {}, user: () => {}, timer: () => {}, timerMs: 0, stopped: 0 };
  const host: LandingHost = {
    watchLayout: (_scroller, _element, onChange) => {
      calls.layout = onChange;
      return () => void (calls.stopped += 1);
    },
    watchUser: (_scroller, onInput) => {
      calls.user = onInput;
      return () => void (calls.stopped += 1);
    },
    after: (ms, run) => {
      calls.timerMs = ms;
      calls.timer = run;
      return () => void (calls.stopped += 1);
    },
  };
  const land = () => landOnPage(section, { smooth: false, margin: 12 }, overflowOf, host);
  return { page, scroller, calls, land };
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
    // In place: one more report ends the hold, and later growth is left alone.
    calls.layout();
    expect(calls.stopped).toBe(3);
    scroller.scrollTop = 5000;
    calls.layout();
    expect(scroller.scrollTop).toBe(5000);
  });

  it("follows the card when content loads above it", () => {
    const { page, scroller, calls, land } = shortPage(1019, 1351);
    land();
    page.height = 24289;
    page.sectionAt = 1319;
    calls.layout();
    expect(scroller.scrollTop).toBe(1319 - 12);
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

  it("gives up after the hold time, and on the next landing", () => {
    const first = shortPage(1019, 1351);
    first.land();
    expect(first.calls.timerMs).toBe(LANDING_HOLD_MS);
    first.calls.timer();
    first.page.height = 23989;
    first.calls.layout();
    expect(first.scroller.scrollTop).toBe(691);

    const second = shortPage(1019, 1351);
    second.land();
    const third = shortPage(1019, 1351);
    third.land();
    expect(second.calls.stopped).toBe(3);
    second.page.height = 23989;
    second.calls.layout();
    expect(second.scroller.scrollTop).toBe(691);
    third.calls.timer();
  });

  it("holds nothing where there is no scroller", () => {
    const section = box("visible", 10, box("hidden", 0, null));
    const host: LandingHost = {
      watchLayout: () => {
        throw new Error("watched");
      },
      watchUser: () => () => {},
      after: () => () => {},
    };
    landOnPage(section, { smooth: false }, overflowOf, host)();
  });

  it("leaves a card near the top of the page where the page starts", () => {
    const { scroller, calls, land } = shortPage(5, 3000);
    land();
    expect(scroller.scrollTop).toBe(0);
    calls.layout();
    expect(calls.stopped).toBe(3);
  });
});
