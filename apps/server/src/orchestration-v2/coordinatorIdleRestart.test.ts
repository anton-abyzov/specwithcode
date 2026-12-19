import { describe, expect, it } from "vite-plus/test";

import {
  COORDINATOR_IDLE_RESTART_AFTER_MS,
  COORDINATOR_IDLE_RESTART_MIN_TOKENS,
  coordinatorIdleRestart,
  type CoordinatorIdleRestartInput,
} from "./coordinatorIdleRestart.ts";

const LAST_REQUEST_AT = "2026-11-30T10:00:00.000Z";
const LAST_REQUEST = Date.parse(LAST_REQUEST_AT);

const idle = (over: Partial<CoordinatorIdleRestartInput> = {}) =>
  coordinatorIdleRestart({
    isCoordinator: true,
    driver: "claudeAgent",
    usage: { usedTokens: 250_000, reportedAt: LAST_REQUEST_AT },
    pendingNativeWork: 0,
    undeliveredNativeOutput: false,
    nowMs: LAST_REQUEST + COORDINATOR_IDLE_RESTART_AFTER_MS,
    ...over,
  });

describe("coordinatorIdleRestart", () => {
  it("starts a large Claude coordinator fresh once its prompt cache has lapsed", () => {
    expect(idle()).toBe(true);
  });

  it("resumes while the cache is still warm", () => {
    expect(idle({ nowMs: LAST_REQUEST + COORDINATOR_IDLE_RESTART_AFTER_MS - 1 })).toBe(false);
  });

  it("resumes a small context, where a cold read is cheap", () => {
    expect(
      idle({
        usage: {
          usedTokens: COORDINATOR_IDLE_RESTART_MIN_TOKENS - 1,
          reportedAt: LAST_REQUEST_AT,
        },
      }),
    ).toBe(false);
    expect(idle({ usage: undefined })).toBe(false);
    expect(idle({ usage: { usedTokens: 250_000, reportedAt: "not a time" } })).toBe(false);
  });

  it("leaves workers, other providers and sessions with native work alone", () => {
    expect(idle({ isCoordinator: false })).toBe(false);
    expect(idle({ isCoordinator: undefined })).toBe(false);
    expect(idle({ driver: "codex" })).toBe(false);
    expect(idle({ pendingNativeWork: 1 })).toBe(false);
  });

  it("keeps the session that still holds a background result no turn delivered", () => {
    // A background task finished after the hour; its buffered output lives
    // only in the old native session, so a fresh one would drop it.
    expect(idle({ undeliveredNativeOutput: true })).toBe(false);
  });
});

it("restarts a verified cold Claude return only with measured use and no pending native output", () => {
  const back = { isCoordinator: false, fallbackReturn: true };
  expect(idle(back)).toBe(true);
  expect(idle({ ...back, pendingNativeWork: 1 })).toBe(false);
  expect(idle({ ...back, undeliveredNativeOutput: true })).toBe(false);
  expect(idle({ ...back, usage: { usedTokens: Number.NaN, reportedAt: LAST_REQUEST_AT } })).toBe(
    false,
  );
  expect(idle({ ...back, driver: "codex" })).toBe(false);
  expect(idle({ ...back, nowMs: LAST_REQUEST + 100 })).toBe(false);
});
