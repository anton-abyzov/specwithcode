import { describe, expect, it } from "vite-plus/test";

import { createOpenComposerRecheck, OPEN_COMPOSER_RECHECK_MS } from "./openComposerRecheck.ts";

function harness() {
  let now = 0;
  const idle: Array<() => void> = [];
  const timers: Array<{ at: number; run: () => void }> = [];
  let runs = 0;
  const trigger = createOpenComposerRecheck({
    run: () => {
      runs += 1;
    },
    now: () => now,
    whenIdle: (run) => idle.push(run),
    schedule: (run, delayMs) => timers.push({ at: now + delayMs, run }),
  });
  return {
    trigger,
    advance: (ms: number) => {
      now += ms;
      for (const timer of timers.filter((each) => each.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
    goIdle: () => {
      for (const run of idle.splice(0)) run();
    },
    runs: () => runs,
  };
}

describe("createOpenComposerRecheck", () => {
  it("checks once per window return for 20 returns that each fire visibility and focus", () => {
    const page = harness();
    for (let back = 0; back < 20; back += 1) {
      // Before 1902 each listener started a check; a check still running was
      // joined, one already answered was not.
      page.trigger();
      page.advance(5);
      page.trigger();
      page.goIdle();
      page.advance(30_000);
      page.goIdle();
    }
    expect(page.runs()).toBe(20);
    // Focus can also land just after the visibility check ran: still one check.
    for (let back = 0; back < 20; back += 1) {
      page.trigger();
      page.goIdle();
      page.advance(20);
      page.trigger();
      page.advance(30_000);
      page.goIdle();
    }
    expect(page.runs()).toBe(40);
  });

  it("waits for the page to go idle and joins triggers meanwhile", () => {
    const page = harness();
    page.trigger();
    page.trigger();
    expect(page.runs()).toBe(0);
    page.goIdle();
    expect(page.runs()).toBe(1);
  });

  it("folds a quick return after a check into one trailing check", () => {
    const page = harness();
    page.trigger();
    page.goIdle();
    page.advance(300);
    page.trigger();
    page.advance(10);
    page.trigger();
    page.goIdle();
    expect(page.runs()).toBe(1);
    page.advance(OPEN_COMPOSER_RECHECK_MS);
    page.goIdle();
    expect(page.runs()).toBe(2);
    page.advance(60_000);
    page.goIdle();
    expect(page.runs()).toBe(2);
  });
});
