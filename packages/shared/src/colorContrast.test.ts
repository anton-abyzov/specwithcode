import { describe, expect, it } from "vite-plus/test";

import {
  compositeColor,
  contrastRatio,
  cssColorToRgba,
  MIN_TEXT_CONTRAST,
  relativeLuminance,
  type Rgba,
} from "./colorContrast.ts";

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: Rgba = { r: 1, g: 1, b: 1, a: 1 };

const rgba = (value: string): Rgba => {
  const color = cssColorToRgba(value);
  if (color === null) throw new Error(`unreadable color ${value}`);
  return color;
};

describe("cssColorToRgba", () => {
  it("reads hex colors, short and long, with alpha", () => {
    expect(rgba("#ffffff")).toEqual(WHITE);
    expect(rgba("#000")).toEqual(BLACK);
    const half = rgba("#ff000080");
    expect(half.r).toBe(1);
    expect(half.g).toBe(0);
    expect(half.a).toBeCloseTo(0.5, 2);
  });

  it("reads rgb() and oklch()", () => {
    expect(rgba("rgb(255 0 0)")).toMatchObject({ r: 1, g: 0, b: 0, a: 1 });
    const white = rgba("oklch(1 0 0)");
    expect(white.r).toBeCloseTo(1, 3);
    expect(white.g).toBeCloseTo(1, 3);
    expect(white.b).toBeCloseTo(1, 3);
    const black = rgba("oklch(0% 0 0)");
    expect(black.r).toBeCloseTo(0, 3);
  });

  it("returns null for what it cannot read", () => {
    expect(cssColorToRgba(null)).toBeNull();
    expect(cssColorToRgba(undefined)).toBeNull();
    expect(cssColorToRgba("var(--accent)")).toBeNull();
    expect(cssColorToRgba("color-mix(in srgb, red, blue)")).toBeNull();
    expect(cssColorToRgba("not a color")).toBeNull();
  });
});

describe("relativeLuminance", () => {
  it("is 0 for black and 1 for white", () => {
    expect(relativeLuminance(BLACK)).toBe(0);
    expect(relativeLuminance(WHITE)).toBeCloseTo(1, 10);
  });
});

describe("contrastRatio", () => {
  it("is 21 for black on white, either way round", () => {
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 10);
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 10);
  });

  it("is 1 for a color against itself", () => {
    const gray = rgba("#777777");
    expect(contrastRatio(gray, gray)).toBe(1);
  });

  it("puts #777 on white just under the AA text minimum", () => {
    const ratio = contrastRatio(rgba("#777"), WHITE);
    expect(ratio).toBeCloseTo(4.48, 2);
    expect(ratio).toBeLessThan(MIN_TEXT_CONTRAST);
  });
});

describe("compositeColor", () => {
  it("leaves an opaque top color as it is", () => {
    expect(compositeColor({ r: 0.2, g: 0.4, b: 0.6, a: 1 }, WHITE)).toEqual({
      r: 0.2,
      g: 0.4,
      b: 0.6,
      a: 1,
    });
  });

  it("mixes half-transparent black over white and white over black to mid gray", () => {
    const overWhite = compositeColor({ ...BLACK, a: 0.5 }, WHITE);
    expect(overWhite).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 1 });
    const overBlack = compositeColor({ ...WHITE, a: 0.5 }, BLACK);
    expect(overBlack).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 1 });
  });

  it("multiplies the top alpha by the opacity and clamps it", () => {
    expect(compositeColor({ ...BLACK, a: 0.5 }, WHITE, 0.5).r).toBeCloseTo(0.75, 10);
    expect(compositeColor(BLACK, WHITE, 0)).toEqual(WHITE);
    expect(compositeColor(BLACK, WHITE, 2)).toEqual(BLACK);
  });

  it("shows a fully transparent top color as the bottom one", () => {
    expect(compositeColor({ r: 1, g: 0, b: 0, a: 0 }, BLACK)).toEqual(BLACK);
  });
});
