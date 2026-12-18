import { describe, expect, it } from "vite-plus/test";

import { createRetryRequestGate } from "./retryRequestGate";

function harness() {
  let at = 1_000_000;
  const timers = new Map<number, { fireAt: number; callback: () => void }>();
  let nextTimer = 1;
  let sent = 0;
  const gate = createRetryRequestGate({
    intervalMs: 2_000,
    send: () => {
      sent += 1;
    },
    now: () => at,
    setTimer: (callback, delayMs) => {
      timers.set(nextTimer, { fireAt: at + delayMs, callback });
      return nextTimer++;
    },
    clearTimer: (timer) => void timers.delete(timer as number),
  });
  return {
    gate,
    sent: () => sent,
    pendingTimers: () => timers.size,
    advance(ms: number) {
      at += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.fireAt <= at) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
  };
}

describe("retry request gate", () => {
  it("delivers a click that comes right after the notice's timer, at the end of the interval", () => {
    const test = harness();
    test.gate.request(); // the notice's timer
    test.advance(500);
    test.gate.request(); // the person clicks "Try again"
    expect(test.sent()).toBe(1);
    test.advance(1_499);
    expect(test.sent()).toBe(1);
    test.advance(1);
    expect(test.sent()).toBe(2);
  });

  it("asks once for notices that mount together, plus one delayed request", () => {
    const test = harness();
    for (let notice = 0; notice < 4; notice += 1) test.gate.request();
    expect(test.sent()).toBe(1);
    test.advance(2_000);
    expect(test.sent()).toBe(2);
    expect(test.pendingTimers()).toBe(0);
  });

  it("drops the delayed request when the layer is released", () => {
    const test = harness();
    test.gate.request();
    test.gate.request();
    test.gate.dispose();
    test.advance(5_000);
    expect(test.sent()).toBe(1);
  });
});
