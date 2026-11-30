import { describe, expect, it } from "vite-plus/test";

import { type MenuShortcutContents, ViewerMenuShortcuts } from "./screenViewerKeys.logic.ts";

let nextId = 1;
const fakeContents = () => {
  const listeners = new Map<string, Array<() => void>>();
  const calls: Array<boolean> = [];
  let destroyed = false;
  const contents: MenuShortcutContents = {
    id: nextId++,
    isDestroyed: () => destroyed,
    setIgnoreMenuShortcuts: (ignore) => calls.push(ignore),
    once: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
  };
  const emit = (event: string) => {
    const waiting = listeners.get(event) ?? [];
    listeners.delete(event);
    for (const listener of waiting) listener();
  };
  return { contents, calls, emit, destroy: () => (destroyed = true) };
};

describe("viewer window menu shortcuts while keys go to the machine (1519 AC-39)", () => {
  it("tells the app window's Cmd+Q handler while keys go to the machine, and after a crash not", () => {
    const shortcuts = new ViewerMenuShortcuts();
    const window = fakeContents();
    expect(shortcuts.keysAway(window.contents.id)).toBe(false);
    shortcuts.set(window.contents, true);
    expect(shortcuts.keysAway(window.contents.id)).toBe(true);
    window.emit("render-process-gone");
    expect(shortcuts.keysAway(window.contents.id)).toBe(false);
    shortcuts.set(window.contents, true);
    shortcuts.set(window.contents, false);
    expect(shortcuts.keysAway(window.contents.id)).toBe(false);
  });

  it("stands aside while keys go there, and comes back when they come back", () => {
    const shortcuts = new ViewerMenuShortcuts();
    const window = fakeContents();
    shortcuts.set(window.contents, true);
    shortcuts.set(window.contents, false);
    expect(window.calls).toEqual([true, false]);
    // Asked back already: a later reload changes nothing.
    window.emit("did-start-navigation");
    expect(window.calls).toEqual([true, false]);
  });

  it("comes back on its own when the page reloads or its renderer goes away", () => {
    for (const event of ["did-start-navigation", "render-process-gone"]) {
      const shortcuts = new ViewerMenuShortcuts();
      const window = fakeContents();
      shortcuts.set(window.contents, true);
      shortcuts.set(window.contents, true);
      window.emit(event);
      expect(window.calls).toEqual([true, true, false]);
    }
  });

  it("leaves a closed window alone", () => {
    const shortcuts = new ViewerMenuShortcuts();
    const window = fakeContents();
    shortcuts.set(window.contents, true);
    window.destroy();
    window.emit("render-process-gone");
    shortcuts.set(window.contents, false);
    expect(window.calls).toEqual([true]);
  });
});
