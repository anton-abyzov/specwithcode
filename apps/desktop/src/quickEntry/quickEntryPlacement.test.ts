import { describe, expect, it } from "vite-plus/test";

import { quickEntryBounds, quickEntrySize, resizeQuickEntryBounds } from "./quickEntryPlacement.ts";

const laptop = { x: 0, y: 25, width: 1512, height: 920 };
const second = { x: 1512, y: 0, width: 2560, height: 1440 };

describe("quickEntryBounds", () => {
  it("centers in the upper third of the pointer's display by default", () => {
    const bounds = quickEntryBounds({
      workArea: second,
      size: "regular",
      expanded: false,
      position: "upper-third",
      lastPosition: null,
    });
    expect(bounds).toEqual({ x: 1512 + (2560 - 680) / 2, y: 288, width: 680, height: 196 });
    expect(bounds.y + bounds.height).toBeLessThan(second.y + second.height / 2);
  });

  it("returns to the dragged corner on the same display, clamped inside it", () => {
    expect(
      quickEntryBounds({
        workArea: laptop,
        size: "regular",
        expanded: false,
        position: "last",
        lastPosition: { x: 100, y: 300 },
      }),
    ).toMatchObject({ x: 100, y: 300 });
    expect(
      quickEntryBounds({
        workArea: laptop,
        size: "regular",
        expanded: false,
        position: "last",
        lastPosition: { x: 1400, y: 900 },
      }),
    ).toMatchObject({ x: 1512 - 680 - 12, y: 25 + 920 - 196 - 12 });
  });

  it("ignores a dragged corner that is on another display", () => {
    const bounds = quickEntryBounds({
      workArea: second,
      size: "regular",
      expanded: false,
      position: "last",
      lastPosition: { x: 100, y: 300 },
    });
    expect(bounds.x).toBeGreaterThanOrEqual(second.x);
  });
});

describe("quickEntrySize", () => {
  it("never passes seventy percent of the display's height", () => {
    const small = { x: 0, y: 0, width: 1024, height: 600 };
    expect(quickEntrySize({ size: "large", expanded: true, workArea: small })).toEqual({
      width: 820,
      height: 420,
    });
    expect(quickEntrySize({ size: "large", expanded: true, workArea: second }).height).toBe(620);
  });
});

describe("resizeQuickEntryBounds", () => {
  it("keeps the top edge when the taller window still fits", () => {
    const grown = resizeQuickEntryBounds({
      current: { x: 416, y: 209, width: 680, height: 196 },
      workArea: laptop,
      size: "regular",
      expanded: true,
    });
    expect(grown).toEqual({ x: 416, y: 209, width: 680, height: 620 });
  });

  it("slides up when the taller window would leave the display", () => {
    const grown = resizeQuickEntryBounds({
      current: { x: 416, y: 700, width: 680, height: 196 },
      workArea: laptop,
      size: "regular",
      expanded: true,
    });
    expect(grown.y + grown.height).toBe(25 + 920 - 12);
  });
});

describe("quickAskGlassSupported", () => {
  it("is macOS and Windows 11, never Windows 10 or Linux", async () => {
    const { quickAskGlassSupported } = await import("./quickEntryPlacement.ts");
    expect(quickAskGlassSupported("darwin", "27.2.0")).toBe(true);
    expect(quickAskGlassSupported("win32", "10.0.22631")).toBe(true);
    expect(quickAskGlassSupported("win32", "10.0.22000")).toBe(false);
    expect(quickAskGlassSupported("win32", "10.0.19045")).toBe(false);
    expect(quickAskGlassSupported("win32", "")).toBe(false);
    expect(quickAskGlassSupported("linux", "6.8.0")).toBe(false);
  });
});
