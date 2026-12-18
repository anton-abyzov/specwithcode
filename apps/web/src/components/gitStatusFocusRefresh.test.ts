import { describe, expect, it } from "vite-plus/test";

import {
  createFocusRefreshGate,
  GIT_STATUS_FOCUS_REFRESH_REPEAT_MS,
} from "./gitStatusFocusRefresh.ts";

function harness() {
  let now = 0;
  const timers: Array<{ at: number; run: () => void }> = [];
  const gate = createFocusRefreshGate({
    now: () => now,
    schedule: (run, delayMs) => timers.push({ at: now + delayMs, run }),
  });
  return {
    gate,
    advance(ms: number) {
      now += ms;
      for (const timer of timers.filter((each) => each.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
  };
}

describe("createFocusRefreshGate", () => {
  it("folds asks within the interval into one trailing refresh", () => {
    const page = harness();
    let refreshes = 0;
    const refresh = () => {
      refreshes += 1;
    };
    // A return, a focus flap 300 ms later and a second button, then quiet.
    page.gate("env-1", "/repo", refresh);
    page.advance(300);
    page.gate("env-1", "/repo", refresh);
    page.advance(10);
    page.gate("env-1", "/repo", refresh);
    expect(refreshes).toBe(1);
    page.advance(GIT_STATUS_FOCUS_REFRESH_REPEAT_MS);
    expect(refreshes).toBe(2);
    page.advance(60_000);
    expect(refreshes).toBe(2);
  });

  it("refreshes at once for a return after the interval, and keeps repositories apart", () => {
    const page = harness();
    let refreshes = 0;
    const refresh = () => {
      refreshes += 1;
    };
    page.gate("env-1", "/repo", refresh);
    page.gate("env-1", "/other", refresh);
    page.gate("env-2", "/repo", refresh);
    expect(refreshes).toBe(3);
    page.advance(GIT_STATUS_FOCUS_REFRESH_REPEAT_MS);
    page.gate("env-1", "/repo", refresh);
    expect(refreshes).toBe(4);
  });

  it("lets buttons hearing the same focus share one refresh", () => {
    const page = harness();
    let refreshes = 0;
    const refresh = () => {
      refreshes += 1;
    };
    // A header and a pane button show one repository; both hear each focus.
    for (let focus = 0; focus < 3; focus += 1) {
      page.gate("env-1", "/repo", refresh);
      page.gate("env-1", "/repo", refresh);
      page.advance(60_000);
    }
    expect(refreshes).toBe(3);
  });
});
