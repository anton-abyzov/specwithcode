import { describe, expect, it } from "vite-plus/test";

import { createOpenComposerRecheck, OPEN_COMPOSER_RECHECK_MS } from "./openComposerRecheck.ts";

function harness() {
  let now = 0;
  const idle: Array<() => void> = [];
  let runs = 0;
  const trigger = createOpenComposerRecheck({
    run: () => {
      runs += 1;
    },
    now: () => now,
    whenIdle: (run) => idle.push(run),
  });
  return {
    trigger,
    advance: (ms: number) => {
      now += ms;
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
      // Before 1902 each listener checked every open composer: 40 checks.
      page.trigger();
      page.advance(5);
      page.trigger();
      page.goIdle();
      page.advance(30_000);
    }
    expect(page.runs()).toBe(20);
  });

  it("waits for the page to go idle and merges triggers meanwhile", () => {
    const page = harness();
    expect(page.trigger()).toBe(true);
    expect(page.trigger()).toBe(false);
    expect(page.runs()).toBe(0);
    page.goIdle();
    expect(page.runs()).toBe(1);
  });

  it("drops focus flaps right after a check and checks again after the interval", () => {
    const page = harness();
    page.trigger();
    page.goIdle();
    page.advance(OPEN_COMPOSER_RECHECK_MS - 1);
    expect(page.trigger()).toBe(false);
    page.advance(1);
    expect(page.trigger()).toBe(true);
    page.goIdle();
    expect(page.runs()).toBe(2);
  });
});
