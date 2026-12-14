// @vitest-environment jsdom
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { refreshRemoteWorkersAfterSettled } from "./remoteWorkerRequests";

describe("refreshRemoteWorkersAfterSettled while hidden", () => {
  let hidden = false;
  const setHidden = (value: boolean) => {
    hidden = value;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => vi.useRealTimers());

  it("holds the next read while hidden and runs it once visible", async () => {
    const registry = AtomRegistry.make();
    let reads = 0;
    const source = Atom.make(
      Effect.sync(() => {
        reads += 1;
      }),
    );
    const view = refreshRemoteWorkersAfterSettled(source);
    const stop = registry.subscribe(view, () => {});
    try {
      registry.get(view);
      await vi.advanceTimersByTimeAsync(0);
      expect(reads).toBe(1);
      setHidden(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(reads).toBe(1);
      setHidden(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(reads).toBe(2);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(reads).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(reads).toBe(3);
    } finally {
      stop();
      registry.dispose();
    }
  });
});
