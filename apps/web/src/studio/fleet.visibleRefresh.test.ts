// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Atom, AtomRegistry } from "effect/reactivity";

import { withVisibleRefresh } from "./fleet";

describe("withVisibleRefresh", () => {
  let hidden = false;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T12:00:00.000Z"));
    hidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("pauses periodic refreshes while document.hidden is true and resumes immediately on return", () => {
    let reads = 0;
    const source = Atom.make(() => ++reads);
    const refreshed = source.pipe(withVisibleRefresh(10_000));
    const registry = AtomRegistry.make();
    const values: Array<number> = [];
    const cancel = registry.subscribe(
      refreshed,
      (value) => {
        values.push(value);
      },
      { immediate: true },
    );

    expect(reads).toBe(1);
    expect(values).toEqual([1]);

    // Visible: polls every 10s.
    vi.advanceTimersByTime(10_000);
    expect(reads).toBe(2);
    expect(values).toEqual([1, 2]);

    // Window becomes hidden: zero polls even across 60s, and cached value stays intact.
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(60_000);
    expect(reads).toBe(2);
    expect(registry.get(refreshed)).toBe(2);

    // Window becomes visible again after >=10s hidden: refreshes immediately.
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(reads).toBe(3);

    // And resumes normal 10s polling while visible.
    vi.advanceTimersByTime(10_000);
    expect(reads).toBe(4);

    cancel();
    registry.dispose();
  });
});
