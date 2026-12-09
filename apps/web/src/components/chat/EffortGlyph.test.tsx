import { describe, expect, it } from "vite-plus/test";

import { effortGlyphLevel, effortLevelLabel } from "./EffortGlyph";

describe("effortGlyphLevel", () => {

  it("reads provider spellings and rejects values off the ladder", () => {
    expect(effortGlyphLevel("extra-high")?.bars).toBe(4);
    expect(effortGlyphLevel("minimal")?.bars).toBe(1);
    expect(effortGlyphLevel("none")?.bars).toBe(0);
    expect(effortGlyphLevel("build")).toBeNull();
    expect(effortGlyphLevel(null)).toBeNull();
  });
});

it("names raw provider level ids and keeps real labels", () => {
  expect(effortLevelLabel("medium", "medium")).toBe("Medium");
  expect(effortLevelLabel("xhigh", "xhigh")).toBe("Extra High");
  expect(effortLevelLabel("xhigh", "Extra High")).toBe("Extra High");
  expect(effortLevelLabel("high", "Deep")).toBe("Deep");
});
