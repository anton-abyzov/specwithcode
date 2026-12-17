import { describe, expect, it } from "vite-plus/test";

import {
  createFocusRefreshGate,
  GIT_STATUS_FOCUS_REFRESH_REPEAT_MS,
} from "./gitStatusFocusRefresh.ts";

describe("createFocusRefreshGate", () => {
  it("asks for git status once when two buttons for one repository see the same return", () => {
    let now = 0;
    const gate = createFocusRefreshGate(GIT_STATUS_FOCUS_REFRESH_REPEAT_MS, () => now);
    let refreshes = 0;
    for (let back = 0; back < 20; back += 1) {
      // Two buttons, each debounced to one call per return: 40 before 1902.
      if (gate("env-1", "/repo")) refreshes += 1;
      now += 10;
      if (gate("env-1", "/repo")) refreshes += 1;
      now += 30_000;
    }
    expect(refreshes).toBe(20);
  });

  it("keeps repositories and machines apart and asks again after the interval", () => {
    let now = 0;
    const gate = createFocusRefreshGate(GIT_STATUS_FOCUS_REFRESH_REPEAT_MS, () => now);
    expect(gate("env-1", "/repo")).toBe(true);
    expect(gate("env-1", "/other")).toBe(true);
    expect(gate("env-2", "/repo")).toBe(true);
    now += GIT_STATUS_FOCUS_REFRESH_REPEAT_MS - 1;
    expect(gate("env-1", "/repo")).toBe(false);
    now += 1;
    expect(gate("env-1", "/repo")).toBe(true);
  });
});
