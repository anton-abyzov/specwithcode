import { describe, expect, it } from "vite-plus/test";

import { coalescedRead } from "./coalescedRead.ts";

function harness(windowMs: number) {
  let nowMs = 10_000;
  let reads = 0;
  const shared = coalescedRead({
    read: () => {
      reads += 1;
      return reads;
    },
    windowMs,
    now: () => nowMs,
  });
  return {
    shared,
    reads: () => reads,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("coalescedRead", () => {
  it("shares one read inside the window and reads again after it", () => {
    const h = harness(1_000);
    expect([h.shared.get(), h.shared.get()]).toEqual([1, 1]);
    h.advance(999);
    expect(h.shared.get()).toBe(1);
    h.advance(1);
    expect(h.shared.get()).toBe(2);
    expect(h.reads()).toBe(2);
  });

  it("reads again after clear and when the clock goes back", () => {
    const h = harness(1_000);
    h.shared.get();
    h.shared.clear();
    expect(h.shared.get()).toBe(2);
    h.advance(-5);
    expect(h.shared.get()).toBe(3);
  });

  it("keeps a value for the process life with an infinite window", () => {
    const h = harness(Number.POSITIVE_INFINITY);
    h.shared.get();
    h.advance(86_400_000);
    expect(h.shared.get()).toBe(1);
    expect(h.reads()).toBe(1);
  });
});
