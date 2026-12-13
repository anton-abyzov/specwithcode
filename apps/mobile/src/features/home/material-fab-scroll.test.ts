import { describe, expect, it } from "vite-plus/test";

import { updateMaterialFabScroll, type MaterialFabScrollState } from "./material-fab-scroll";

describe("Material FAB scroll direction", () => {
  const initial: MaterialFabScrollState = { anchor: 0, expanded: true };

  it("shrinks scrolling down and expands scrolling up without returning to the top", () => {
    const collapsed = updateMaterialFabScroll(initial, 80, 500);
    expect(collapsed.expanded).toBe(false);
    const lower = updateMaterialFabScroll(collapsed, 180, 500);
    expect(lower.expanded).toBe(false);
    expect(updateMaterialFabScroll(lower, 160, 500).expanded).toBe(true);
  });

  it("expands near the top and when filtering leaves a non-scrollable list", () => {
    const collapsed = updateMaterialFabScroll(initial, 80, 500);
    expect(updateMaterialFabScroll(collapsed, 5, 500).expanded).toBe(true);
    expect(updateMaterialFabScroll(collapsed, 80, -20)).toEqual(initial);
  });
});
