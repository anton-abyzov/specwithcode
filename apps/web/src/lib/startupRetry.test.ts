import { afterEach, expect, it } from "vite-plus/test";

import {
  beginStartupWait,
  endStartupWait,
  readStartupWait,
  startupRetryDelayMs,
} from "./startupRetry";

afterEach(() => endStartupWait());

it("waits 1, 2, 4 and 8 seconds, then every 15 seconds without end", () => {
  expect([0, 1, 2, 3, 4, 5, 50, 10_000].map(startupRetryDelayMs)).toEqual([
    1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000, 15_000,
  ]);
});

it("keeps one wait across views until the service answers", () => {
  const first = beginStartupWait(1_000);
  first.attempts = 3;
  expect(beginStartupWait(9_000)).toBe(first);
  expect(readStartupWait()).toMatchObject({ startedAt: 1_000, attempts: 3 });
  endStartupWait();
  expect(readStartupWait()).toBeNull();
  expect(beginStartupWait(20_000)).toMatchObject({ startedAt: 20_000, attempts: 0 });
});
