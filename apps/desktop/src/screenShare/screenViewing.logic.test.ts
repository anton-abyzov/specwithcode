import { describe, expect, it } from "vite-plus/test";

import { ScreenViewingRegistry } from "./screenViewing.logic.ts";

const A = "token-aaaaaaaa";
const B = "token-bbbbbbbb";

describe("ScreenViewingRegistry", () => {
  it("keeps computer use paused until the last of two views in one window ends", () => {
    const registry = new ScreenViewingRegistry();
    expect(registry.begin(1, A, "mac-a").kind).toBe("ok");
    expect(registry.begin(1, B, "mac-b").kind).toBe("ok");
    registry.end(1, A);
    expect(registry.active()).toBe(true);
    registry.end(1, B);
    expect(registry.active()).toBe(false);
  });

  it("treats a repeated start or end of one view as one", () => {
    const registry = new ScreenViewingRegistry();
    registry.begin(1, A, "mac-a");
    expect(registry.begin(1, A, "mac-a").kind).toBe("ok");
    registry.end(1, A);
    registry.end(1, A);
    expect(registry.active()).toBe(false);
    expect(registry.begin(1, A, "mac-a").kind).toBe("ok");
    expect(registry.begin(1, A, "mac-b").kind).toBe("invalid");
  });

  it("refuses tokens and machine ids it cannot trust", () => {
    const registry = new ScreenViewingRegistry();
    expect(registry.begin(1, "short", "mac-a").kind).toBe("invalid");
    expect(registry.begin(1, A, "").kind).toBe("invalid");
    expect(registry.begin(1, A, "mac-a/../x y").kind).toBe("invalid");
    expect(registry.begin(1, 42, "mac-a").kind).toBe("invalid");
    expect(registry.active()).toBe(false);
  });

  it("sends a second view of the same machine to the window that shows it", () => {
    const registry = new ScreenViewingRegistry();
    registry.begin(1, A, "mac-a");
    expect(registry.begin(2, B, "mac-a")).toEqual({ kind: "elsewhere", owner: 1 });
    expect(registry.begin(1, B, "mac-a")).toEqual({ kind: "elsewhere", owner: 1 });
    expect(registry.begin(2, B, "mac-b").kind).toBe("ok");
  });

  it("drops a page's views when it reloads or crashes", () => {
    const registry = new ScreenViewingRegistry();
    registry.begin(1, A, "mac-a");
    registry.dropViews(1);
    expect(registry.active()).toBe(false);
    expect(registry.ownerOf("mac-a")).toBeUndefined();
  });

  it("counts a viewer window from creation to close whatever its page says", () => {
    const registry = new ScreenViewingRegistry();
    registry.holdWindow(7, "mac-a");
    expect(registry.active()).toBe(true);
    expect(registry.begin(7, A, "mac-a").kind).toBe("ok");
    registry.end(7, A);
    registry.dropViews(7);
    expect(registry.active()).toBe(true);
    expect(registry.begin(1, B, "mac-a")).toEqual({ kind: "elsewhere", owner: 7 });
    registry.release(7);
    expect(registry.active()).toBe(false);
  });

  it("writes the last noted receipt of a view that goes away without ending, once (1519)", () => {
    const kept: Array<unknown> = [];
    const registry = new ScreenViewingRegistry();
    registry.keepReceipts((receipt) => kept.push(receipt));
    registry.begin(1, A, "mac-a");
    expect(registry.note(1, A, { frames: 1 })).toBe(true);
    expect(registry.note(1, A, { frames: 2 })).toBe(true);
    // Not this window's view, or not a view at all: nothing kept.
    expect(registry.note(2, A, { frames: 9 })).toBe(false);
    expect(registry.note(1, B, { frames: 9 })).toBe(false);
    registry.release(1);
    registry.release(1);
    expect(kept).toEqual([{ frames: 2 }]);
  });

  it("gives back the noted receipt when the view ends, and keeps no copy to write later", () => {
    const kept: Array<unknown> = [];
    const registry = new ScreenViewingRegistry();
    registry.keepReceipts((receipt) => kept.push(receipt));
    registry.begin(1, A, "mac-a");
    registry.note(1, A, { frames: 3 });
    expect(registry.end(1, A)).toEqual({ frames: 3 });
    expect(registry.end(1, A)).toBeUndefined();
    registry.release(1);
    expect(kept).toEqual([]);
  });

  it("writes the noted receipt of a page that reloads", () => {
    const kept: Array<unknown> = [];
    const registry = new ScreenViewingRegistry();
    registry.keepReceipts((receipt) => kept.push(receipt));
    registry.begin(1, A, "mac-a");
    registry.note(1, A, { frames: 4 });
    registry.dropViews(1);
    expect(kept).toEqual([{ frames: 4 }]);
    expect(registry.note(1, A, { frames: 5 })).toBe(false);
  });
});
