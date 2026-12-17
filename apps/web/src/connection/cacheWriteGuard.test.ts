import { describe, expect, it } from "vite-plus/test";

import {
  CACHE_SAVE_HEAP_PRESSURE_RATIO,
  fingerprintChunks,
  fingerprintText,
  isHeapUnderPressure,
} from "./cacheWriteGuard";

describe("cacheWriteGuard", () => {
  it("reports pressure only at or above the ratio of the heap limit", () => {
    const limit = 4 * 1024 ** 3;
    expect(isHeapUnderPressure(undefined)).toBe(false);
    expect(isHeapUnderPressure({ usedJSHeapSize: 0, jsHeapSizeLimit: limit })).toBe(false);
    expect(
      isHeapUnderPressure({
        usedJSHeapSize: limit * (CACHE_SAVE_HEAP_PRESSURE_RATIO - 0.01),
        jsHeapSizeLimit: limit,
      }),
    ).toBe(false);
    expect(
      isHeapUnderPressure({
        usedJSHeapSize: limit * CACHE_SAVE_HEAP_PRESSURE_RATIO,
        jsHeapSizeLimit: limit,
      }),
    ).toBe(true);
  });

  it("never reports pressure from a reading it cannot trust", () => {
    expect(isHeapUnderPressure({ usedJSHeapSize: 10, jsHeapSizeLimit: 0 })).toBe(false);
    expect(isHeapUnderPressure({ usedJSHeapSize: Number.NaN, jsHeapSizeLimit: 100 })).toBe(false);
    expect(isHeapUnderPressure({ usedJSHeapSize: 10, jsHeapSizeLimit: Number.NaN })).toBe(false);
  });

  it("preserves the stored hash across a split surrogate pair", () => {
    const value = "a".repeat(262_143) + "𝄞" + "b".repeat(262_144);
    const chunks = fingerprintChunks(value);
    expect(chunks.next().done).toBe(false);
    expect(chunks.next().done).toBe(false);
    expect(chunks.next()).toEqual({ done: true, value: "524289:1ayur14:1rhzb7c" });
  });

  it("gives equal text the same fingerprint and changed text another", () => {
    const text = JSON.stringify({ threads: Array.from({ length: 200 }, (_, id) => ({ id })) });
    expect(fingerprintText(text)).toBe(fingerprintText(`${text}`));
    expect(fingerprintText(text)).not.toBe(fingerprintText(text.replace('"id":7}', '"id":9}')));
    // Same length and the same characters in another order.
    expect(fingerprintText("ab")).not.toBe(fingerprintText("ba"));
    expect(fingerprintText("héllo — мир")).toMatch(/^11:[0-9a-z]+:[0-9a-z]+$/);
  });
});
