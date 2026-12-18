import { describe, expect, it } from "vite-plus/test";

import { pageScroller, type ScrollBox, scrollPageTo, undoClippedScroll } from "./scrollWithinPage";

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
