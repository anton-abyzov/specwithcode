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
    on: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    removeListener: (event, listener) =>
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((each) => each !== listener),
      ),
  };
  const emit = (event: string) => {
    for (const listener of [...(listeners.get(event) ?? [])]) listener();
  };
  const count = () => [...listeners.values()].reduce((sum, each) => sum + each.length, 0);
  return { contents, calls, emit, count, destroy: () => (destroyed = true) };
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
    window.emit("did-navigate");
    expect(window.calls).toEqual([true, false]);
  });

  it("comes back on its own when the page reloads or its renderer goes away", () => {
    for (const event of ["did-navigate", "render-process-gone"]) {
      const shortcuts = new ViewerMenuShortcuts();
      const window = fakeContents();
      shortcuts.set(window.contents, true);
      shortcuts.set(window.contents, true);
      window.emit(event);
      expect(window.calls).toEqual([true, true, false]);
    }
  });

  it("takes its listeners off when keys come back, so toggling never piles them up", () => {
    const shortcuts = new ViewerMenuShortcuts();
    const window = fakeContents();
    for (let round = 0; round < 5; round += 1) {
      shortcuts.set(window.contents, true);
      expect(window.count()).toBe(3);
      shortcuts.set(window.contents, false);
      expect(window.count()).toBe(0);
    }
    shortcuts.set(window.contents, true);
    window.emit("did-navigate");
    expect(window.count()).toBe(0);
    // A subframe or same-page navigation fires no did-navigate: nothing comes back.
    shortcuts.set(window.contents, true);
    window.emit("did-navigate-in-page");
    expect(shortcuts.keysAway(window.contents.id)).toBe(true);
  });

  it("forgets a window closed while keys went to the machine", () => {
    const shortcuts = new ViewerMenuShortcuts();
    const window = fakeContents();
    shortcuts.set(window.contents, true);
    window.destroy();
    window.emit("destroyed");
    expect(shortcuts.keysAway(window.contents.id)).toBe(false);
    expect(window.calls).toEqual([true]);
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
