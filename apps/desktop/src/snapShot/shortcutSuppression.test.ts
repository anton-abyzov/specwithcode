import { describe, expect, it } from "vite-plus/test";

import {
  ShortcutSuppression,
  type SuppressionOwner,
  type SuppressionReset,
} from "./shortcutSuppression.ts";

function fakeWindow(id: number) {
  const listeners = new Map<string, Set<() => void>>();
  let destroyed = false;
  const add = (event: string, listener: () => void) => {
    const set = listeners.get(event) ?? new Set();
    set.add(listener);
    listeners.set(event, set);
  };
  const remove = (event: string, listener: () => void) => listeners.get(event)?.delete(listener);
  const owner: SuppressionOwner = {
    contents: { id, isDestroyed: () => destroyed, on: add, removeListener: remove },
    window: { on: add, removeListener: remove },
  };
  const fire = (event: SuppressionReset | "hide") => {
    if (event === "destroyed") destroyed = true;
    for (const listener of [...(listeners.get(event) ?? [])]) listener();
  };
  const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { owner, fire, count };
}

describe("shortcut suppression per window", () => {
  for (const event of ["destroyed", "render-process-gone", "did-navigate", "hide"] as const) {
    it(`gives the shortcuts back when the window that asked is gone (${event})`, () => {
      const applied: boolean[] = [];
      const suppression = new ShortcutSuppression((on) => applied.push(on));
      const window = fakeWindow(1);
      suppression.set(window.owner, true);
      expect(suppression.suppressed).toBe(true);
      window.fire(event);
      expect(suppression.suppressed).toBe(false);
      expect(applied).toEqual([true, false]);
      if (event !== "destroyed") expect(window.count()).toBe(0);
    });
  }

  it("stays suppressed while another window still holds a claim, and never piles up listeners", () => {
    const applied: boolean[] = [];
    const suppression = new ShortcutSuppression((on) => applied.push(on));
    const first = fakeWindow(1);
    const second = fakeWindow(2);
    suppression.set(first.owner, true);
    suppression.set(first.owner, true);
    suppression.set(second.owner, true);
    expect(first.count()).toBe(4);
    first.fire("destroyed");
    expect(suppression.suppressed).toBe(true);
    suppression.set(second.owner, false);
    expect(suppression.suppressed).toBe(false);
    expect(second.count()).toBe(0);
    expect(applied).toEqual([true, false]);
    // A late release from a window that is already gone changes nothing.
    suppression.set(first.owner, false);
    expect(applied).toEqual([true, false]);
  });
});
