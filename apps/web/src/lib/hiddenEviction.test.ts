import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { HIDDEN_EVICT_MS, HIDDEN_PRESSURE_CHECK_MS, evictWhileHidden } from "./hiddenEviction";

function hiddenDocument() {
  const target = new EventTarget();
  const doc = Object.assign(target, { visibilityState: "visible" as DocumentVisibilityState });
  const setVisibility = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  return { doc, setVisibility };
}

describe("evictWhileHidden", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps caches through a covered window with room, and evicts under pressure or after long", () => {
    vi.useFakeTimers();
    const { doc, setVisibility } = hiddenDocument();
    let pressure = false;
    const evict = vi.fn();
    const stop = evictWhileHidden({
      evict,
      document: doc,
      underPressure: () => pressure,
      now: () => Date.now(),
    });

    setVisibility("hidden");
    vi.advanceTimersByTime(HIDDEN_PRESSURE_CHECK_MS * 5);
    expect(evict).not.toHaveBeenCalled();
    setVisibility("visible");
    vi.advanceTimersByTime(HIDDEN_EVICT_MS * 2);
    expect(evict).not.toHaveBeenCalled();

    setVisibility("hidden");
    vi.advanceTimersByTime(HIDDEN_PRESSURE_CHECK_MS);
    expect(evict).not.toHaveBeenCalled();
    pressure = true;
    vi.advanceTimersByTime(HIDDEN_PRESSURE_CHECK_MS);
    expect(evict).toHaveBeenCalledTimes(1);

    pressure = false;
    setVisibility("visible");
    setVisibility("hidden");
    vi.advanceTimersByTime(HIDDEN_EVICT_MS + HIDDEN_PRESSURE_CHECK_MS);
    expect(evict).toHaveBeenCalledTimes(2);
    stop();
  });

  it("counts from registration when the window is already hidden", () => {
    vi.useFakeTimers();
    const { doc } = hiddenDocument();
    doc.visibilityState = "hidden";
    const evict = vi.fn();
    const stop = evictWhileHidden({
      evict,
      document: doc,
      underPressure: () => true,
      now: () => Date.now(),
    });
    vi.advanceTimersByTime(HIDDEN_PRESSURE_CHECK_MS);
    expect(evict).toHaveBeenCalledTimes(1);
    stop();
  });
});
