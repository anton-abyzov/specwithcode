import { describe, expect, it } from "vite-plus/test";

import {
  CACHE_SAVE_HEAP_PRESSURE_RATIO,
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

  it("gives equal text the same fingerprint and changed text another", () => {
    const text = JSON.stringify({ threads: Array.from({ length: 200 }, (_, id) => ({ id })) });
    expect(fingerprintText(text)).toBe(fingerprintText(`${text}`));
    expect(fingerprintText(text)).not.toBe(fingerprintText(text.replace('"id":7}', '"id":9}')));
    // Same length and the same characters in another order.
    expect(fingerprintText("ab")).not.toBe(fingerprintText("ba"));
    expect(fingerprintText("héllo — мир")).toMatch(/^11:[0-9a-z]+:[0-9a-z]+$/);
  });
});
