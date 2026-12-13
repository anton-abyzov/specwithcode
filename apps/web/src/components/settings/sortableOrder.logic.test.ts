import { describe, expect, it } from "vite-plus/test";

import { orderMoveForKey, orderMoveTarget } from "./sortableOrder.logic";

const key = (
  key: string,
  mods: Partial<Record<"altKey" | "shiftKey" | "metaKey" | "ctrlKey", boolean>> = {},
) => ({
  key,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  ...mods,
});

describe("orderMoveTarget", () => {
  it("moves one step, to the top or to the end", () => {
    expect(orderMoveTarget(2, 4, "up")).toBe(1);
    expect(orderMoveTarget(2, 4, "down")).toBe(3);
    expect(orderMoveTarget(2, 4, "top")).toBe(0);
    expect(orderMoveTarget(0, 4, "bottom")).toBe(3);
  });

  it("does nothing past either end", () => {
    expect(orderMoveTarget(0, 4, "up")).toBeNull();
    expect(orderMoveTarget(0, 4, "top")).toBeNull();
    expect(orderMoveTarget(3, 4, "down")).toBeNull();
    expect(orderMoveTarget(5, 4, "up")).toBeNull();
  });
});

describe("orderMoveForKey", () => {
  it("reads Option with an arrow", () => {
    expect(orderMoveForKey(key("ArrowUp", { altKey: true }))).toBe("up");
    expect(orderMoveForKey(key("ArrowDown", { altKey: true }))).toBe("down");
    expect(orderMoveForKey(key("ArrowUp", { altKey: true, shiftKey: true }))).toBe("top");
  });

  it("ignores plain arrows and other modifiers", () => {
    expect(orderMoveForKey(key("ArrowUp"))).toBeNull();
    expect(orderMoveForKey(key("ArrowUp", { altKey: true, metaKey: true }))).toBeNull();
    expect(orderMoveForKey(key("a", { altKey: true }))).toBeNull();
  });
});
