// @effect-diagnostics nodeBuiltinImport:off -- Native fixtures run the real helper with a stopped and killed process.
// @effect-diagnostics globalDate:off -- The native fixture lease uses Date.now().
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ScreenCaptureKeys, type ScreenCaptureKeysClock } from "./ScreenCaptureKeys.ts";
import {
  CAPTURE_POLL_MS,
  canCaptureKeys,
  captureTickLate,
  captureWatchdogTick,
  isHeldList,
} from "./screenCaptureKeys.logic.ts";

const live = { live: true, keyWindow: true, pictureFocused: true, heartbeat: 1000 };

const pendingCleanups: Array<() => void> = [];
function registerCleanup(cleanup: () => void) {
  pendingCleanups.push(cleanup);
}
afterEach(() => {
  while (pendingCleanups.length > 0) {
    try {
      pendingCleanups.pop()!();
    } catch {
      // Best-effort teardown so one failed cleanup never strands other children or temp dirs.
    }
  }
});

/** Deterministic watchdog clock: manual time jumps and flushable `setImmediate` rechecks. */
function createWatchdogClock() {
  let current = 0;
  let interval: (() => void) | null = null;
  let intervalMs: number | null = null;
  let immediates: Array<() => void> = [];
  const clock: ScreenCaptureKeysClock = {
    now: () => current,
    setInterval: (callback, ms) => {
      interval = callback;
      intervalMs = ms;
      return 1 as unknown as ReturnType<typeof setInterval>;
    },
    clearInterval: () => {
      interval = null;
    },
    setImmediate: (callback) => {
      immediates.push(callback);
    },
  };
  const step = (ms = CAPTURE_POLL_MS) => {
    current += ms;
    interval?.();
  };
  const flushImmediates = () => {
    while (immediates.length > 0) {
      const pending = immediates;
      immediates = [];
      for (const callback of pending) callback();
    }
  };
  return {
    clock,
    now: () => current,
    intervalMs: () => intervalMs,
    pendingImmediates: () => immediates.length,
    step,
    flushImmediates,
  };
}

/** Event queue for awaiting asynchronous child messages without polling or sleeps. */
function createSignalQueue() {
  let count = 0;
  let failure: Error | null = null;
  const waiters: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  return {
    push: () => {
      if (failure) return;
      const waiter = waiters.shift();
      if (waiter) waiter.resolve();
      else count += 1;
    },
    fail: (error: Error) => {
      if (failure) return;
      failure = error;
      while (waiters.length > 0) {
        waiters.shift()!.reject(error);
      }
    },
    take: () => {
      if (count > 0) {
        count -= 1;
        return Promise.resolve();
      }
      if (failure) {
        return Promise.reject(failure);
      }
      return new Promise<void>((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },
  };
}

describe("keys still down at a Command key-up (1519 follow-up)", () => {
  it("reads a short list of key codes and nothing else", () => {
    expect(isHeldList([])).toBe(true);
    expect(isHeldList(["KeyC", "KeyV"])).toBe(true);
    expect(isHeldList("KeyC")).toBe(false);
    expect(isHeldList([1])).toBe(false);
    expect(isHeldList([""])).toBe(false);
    expect(isHeldList(["NotAKey"])).toBe(false);
    expect(isHeldList(["KeyC", "KeyC"])).toBe(false);
    // A rollover keyboard may hold many keys at once: 17 different ones are fine.
    const many = [..."ABCDEFGHIJKLMNOPQ"].map((letter) => `Key${letter}`);
    expect(isHeldList(many)).toBe(true);
  });
});

describe("viewer capture lease", () => {
  it.each(["live", "keyWindow", "pictureFocused"] as const)("requires %s", (field) => {
    expect(canCaptureKeys({ ...live, [field]: false }, 1000)).toBe(false);
  });
  it("expires at one second and rejects a future heartbeat", () => {
    expect(canCaptureKeys(live, 1999)).toBe(true);
    expect(canCaptureKeys(live, 2000)).toBe(false);
    expect(canCaptureKeys(live, 999)).toBe(false);
  });
});

/**
 * Runs the watchdog over a schedule of tick times. A healthy helper's pulse answers each write
 * and is read before the next tick; a stopped helper never answers. Returns the kill time.
 */
function watch(ticks: ReadonlyArray<number>, stoppedAt: number): number | null {
  let lastPulse = ticks[0]!;
  let lastWrite: number | null = null;
  let unanswered = 0;
  for (const now of ticks) {
    // The answer to the previous write, read before this tick, if the helper was still running.
    if (lastWrite !== null && lastWrite < stoppedAt) lastPulse = lastWrite + 1;
    const step = captureWatchdogTick({ now, ready: true, lastPulse, lastWrite, unanswered });
    unanswered = step.unanswered;
    if (step.kill) return now;
    lastWrite = now;
  }
  return null;
}
const every = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe("capture watchdog rounds", () => {
  it("kills a stopped helper within 200 ms on time", () => {
    const killed = watch(every(0, 1000, 25), 300);
    expect(killed).not.toBeNull();
    expect(killed! - 300).toBeLessThanOrEqual(200);
  });
  it("keeps a healthy helper through back-to-back stalls", () => {
    const stalls = [0, 25, 50, 160, 270, 380, 490, 515, 540, 700, 860, 885];
    expect(watch(stalls, Number.POSITIVE_INFINITY)).toBeNull();
  });
  it("still kills a stopped helper when every tick runs late", () => {
    const late = every(0, 2000, 55);
    const killed = watch(late, 220);
    expect(killed).not.toBeNull();
    expect(killed! - 220).toBeLessThan(450);
  });
  it("keeps a healthy helper whose one answer is read only after a late tick", () => {
    // The write at 100 is answered at 101, but a 150 ms stall starts before it is read.
    const late = captureWatchdogTick({
      now: 250,
      ready: true,
      lastPulse: 76,
      lastWrite: 100,
      unanswered: 0,
    });
    expect(late).toEqual({ kill: false, unanswered: 1 });
    // Both answers are read before the next tick: the round counts as answered again.
    const next = captureWatchdogTick({
      now: 275,
      ready: true,
      lastPulse: 251,
      lastWrite: 250,
      unanswered: late.unanswered,
    });
    expect(next).toEqual({ kill: false, unanswered: 0 });
  });
  it("calls a tick late only after more than two intervals", () => {
    expect(captureTickLate(null, 1000)).toBe(false);
    expect(captureTickLate(1000, 1000 + CAPTURE_POLL_MS * 2)).toBe(false);
    expect(captureTickLate(1000, 1000 + CAPTURE_POLL_MS * 2 + 1)).toBe(true);
  });
  it("gives startup three seconds", () => {
    const base = { ready: false, lastPulse: 0, lastWrite: null, unanswered: 0 };
    expect(captureWatchdogTick({ ...base, now: 3000 }).kill).toBe(false);
    expect(captureWatchdogTick({ ...base, now: 3001 }).kill).toBe(true);
  });
});

// A portable child for CI. On a trusted Mac the same test can supervise the null-event
// fixture built with tests/main.swift, Capture.swift and CaptureGate.swift. Neither child subscribes to keyboard input.
describe.skipIf(HostProcessPlatform.defaultValue() === "win32")("independent watchdog", () => {
  it.each([
    "blur",
    "stop",
    "end",
    "heartbeat expiry",
    "SIGSTOP",
    "SIGKILL",
    ...(process.env.SCREEN_CAPTURE_NULL_FIXTURE ? ["escape"] : []),
  ])("releases on %s", async (reason) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "capture-test-"));
    registerCleanup(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const executable = NodePath.join(dir, "capture");
    const native = process.env.SCREEN_CAPTURE_NULL_FIXTURE;
    const tag = NodeCrypto.randomInt(1, 2 ** 46);
    NodeFS.writeFileSync(
      executable,
      native
        ? '#!/bin/sh\nexec "$SCREEN_CAPTURE_NULL_FIXTURE" --capture ' + tag + ' "$0.pid"\n'
        : `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(process.argv[1] + ".pid", String(process.pid));
const send = t => console.log(JSON.stringify({t}));
send("captureReady");
let armed = false;
require("node:readline").createInterface({input:process.stdin}).on("line", () => {
 if (!armed) { armed = true; send("armed"); } send("pulse");
});
`,
      { mode: 0o700 },
    );
    const watchdog = createWatchdogClock();
    let valid = true;
    let armed = false;
    let disarmed = false;
    let escaped = false;
    let disarmedAt: number | null = null;
    const armedSignal = createSignalQueue();
    const disarmedSignal = createSignalQueue();
    const helper = new ScreenCaptureKeys(
      executable,
      () => (valid ? Date.now() + 900 : null),
      (message) => {
        if (message.t === "escape") escaped = true;
        if (message.t === "armed") {
          armed = true;
          armedSignal.push();
        }
        if (message.t === "disarmed") {
          if (!armed) {
            armedSignal.fail(new Error("helper disarmed before arming"));
          }
          if (!disarmed) {
            disarmed = true;
            disarmedAt = watchdog.now();
          }
          disarmedSignal.push();
        }
      },
      watchdog.clock,
    );
    registerCleanup(() => helper.stop());
    const observer =
      native && (reason === "SIGSTOP" || reason === "escape")
        ? NodeChildProcess.spawn(native, ["--observe", String(tag), "unused"], {
            stdio: ["pipe", "pipe", "ignore"],
          })
        : undefined;
    if (observer) {
      registerCleanup(() => observer.kill("SIGKILL"));
    }
    let listening = false;
    let delivered = 0;
    const readySignal = createSignalQueue();
    const deliveredSignal = createSignalQueue();
    if (observer) {
      observer.once("exit", (code, signal) => {
        const error = new Error(`observer exited unexpectedly (code=${code}, signal=${signal})`);
        readySignal.fail(error);
        deliveredSignal.fail(error);
      });
      observer.once("error", (error) => {
        readySignal.fail(error);
        deliveredSignal.fail(error);
      });
      NodeReadline.createInterface({ input: observer.stdout }).on("line", (line) => {
        if (line === "ready") {
          listening = true;
          readySignal.push();
        }
        if (line === "delivered") {
          delivered++;
          deliveredSignal.push();
        }
      });
    }
    expect(watchdog.intervalMs()).toBe(CAPTURE_POLL_MS);
    await armedSignal.take();
    expect(armed).toBe(true);
    const pid = Number(NodeFS.readFileSync(executable + ".pid", "utf8"));
    if (observer) {
      await readySignal.take();
      expect(listening).toBe(true);
      observer.stdin.write("ping\n");
      await deliveredSignal.take();
      expect(delivered).toBe(1);
    }
    const start = watchdog.now();
    if (observer && reason === "escape") {
      observer.stdin.write("escape\n");
      await disarmedSignal.take();
    } else if (observer) {
      observer.stdin.write("stop\n");
      await vi.waitFor(() => {
        expect(NodeFS.existsSync(executable + ".pid.stopped")).toBe(true);
      });
      for (let tick = 0; tick < 10; tick++) {
        if (disarmed) break;
        watchdog.step(CAPTURE_POLL_MS);
        watchdog.flushImmediates();
      }
    } else if (reason === "SIGSTOP") {
      process.kill(pid, "SIGSTOP");
      for (let tick = 0; tick < 10; tick++) {
        if (disarmed) break;
        watchdog.step(CAPTURE_POLL_MS);
        watchdog.flushImmediates();
      }
    } else if (reason === "SIGKILL") {
      process.kill(pid, "SIGKILL");
      await disarmedSignal.take();
    } else if (reason === "heartbeat expiry") {
      valid = false;
      watchdog.step(CAPTURE_POLL_MS);
      watchdog.flushImmediates();
    } else {
      helper.stop();
    }
    expect(disarmed).toBe(true);
    await vi.waitFor(() => {
      expect(() => process.kill(pid, 0)).toThrow();
    });
    if (observer) {
      observer.stdin.write("ping\n");
      await deliveredSignal.take();
      expect(delivered).toBe(2);
    }
    if (reason === "escape") expect(escaped).toBe(true);
    const elapsed = disarmedAt! - start;
    expect(elapsed).toBeLessThan(200);
  });
});

/**
 * A fake helper that answers every lease line with a pulse except the ones `skip` names,
 * and follows each line with `toggle` so tests can synchronize after any preceding pulse.
 */
const fakeHelper = (dir: string, skip: string) => {
  const executable = NodePath.join(dir, "capture");
  NodeFS.writeFileSync(
    executable,
    `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(process.argv[1] + ".pid", String(process.pid));
const send = t => console.log(JSON.stringify({t}));
send("captureReady");
let lines = 0;
const skip = ${skip};
require("node:readline").createInterface({input:process.stdin}).on("line", () => {
 lines += 1;
 if (lines === 1) send("armed");
 if (!skip(lines)) send("pulse");
 send("toggle");
});
`,
    { mode: 0o700 },
  );
  return executable;
};

/** Drives a fakeHelper through 5 answered lines, 1 skipped line, and the tick that marks unanswered = 1. */
async function reachFirstMissedAnswer(
  watchdog: ReturnType<typeof createWatchdogClock>,
  ackSignal: ReturnType<typeof createSignalQueue>,
) {
  // Line 1 is written immediately on captureReady.
  await ackSignal.take();
  // Lines 2..5 are answered with pulse; line 6 skips pulse.
  for (let line = 2; line <= 6; line++) {
    watchdog.step(CAPTURE_POLL_MS);
    await ackSignal.take();
  }
  // Tick 7 sees no pulse for line 6 -> unanswered = 1 and writes line 7.
  watchdog.step(CAPTURE_POLL_MS);
}

// 1519 PR 1101 round 3: one answer missed just before a main-process stall used to kill a
// healthy helper, because the first tick after the stall ran before the waiting pulses were read.
describe.skipIf(HostProcessPlatform.defaultValue() === "win32")("watchdog after a stall", () => {
  // 45 ms is non-late and below kill; 60 ms is late (> 50 ms) yet below kill (110 ms < 125 ms),
  // isolating PR 1101's late-tick deferral from PR 1186's kill recheck; 200 ms is both late and past kill.
  it.each([45, 60, 200])(
    "keeps a healthy helper that missed one answer right before a %i ms stall",
    async (stall) => {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "capture-stall-"));
      registerCleanup(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
      const watchdog = createWatchdogClock();
      const ackSignal = createSignalQueue();
      let disarmed = false;
      const helper = new ScreenCaptureKeys(
        fakeHelper(dir, "(n) => n === 6"),
        () => Date.now() + 900,
        (message) => {
          if (message.t === "toggle") ackSignal.push();
          if (message.t === "disarmed") {
            disarmed = true;
            ackSignal.fail(new Error("helper disarmed unexpectedly"));
          }
        },
        watchdog.clock,
      );
      registerCleanup(() => helper.stop());
      const view = helper as unknown as { unanswered: number };
      await reachFirstMissedAnswer(watchdog, ackSignal);
      expect(view.unanswered).toBe(1);
      // Simulate the stall before line 7's waiting pulse is read from stdout.
      watchdog.step(stall);
      if (stall > CAPTURE_POLL_MS * 2) {
        // Late tick defers its check to setImmediate so the waiting pulse is read first.
        expect(watchdog.pendingImmediates()).toBe(1);
        expect(disarmed).toBe(false);
        await ackSignal.take();
        watchdog.flushImmediates();
        await ackSignal.take();
      } else {
        // Short stall is not late; no immediate deferral is queued, and waiting pulses clear unanswered.
        expect(watchdog.pendingImmediates()).toBe(0);
        await ackSignal.take();
        await ackSignal.take();
        watchdog.step(CAPTURE_POLL_MS);
        await ackSignal.take();
      }
      expect(disarmed).toBe(false);
      expect(view.unanswered).toBe(0);
    },
  );

  it("defers a kill check on a non-late tick until waiting pulses are read (PR 1186)", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "capture-recheck-"));
    registerCleanup(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const watchdog = createWatchdogClock();
    const ackSignal = createSignalQueue();
    let disarmed = false;
    const helper = new ScreenCaptureKeys(
      fakeHelper(dir, "(n) => n === 6"),
      () => Date.now() + 900,
      (message) => {
        if (message.t === "toggle") ackSignal.push();
        if (message.t === "disarmed") {
          disarmed = true;
          ackSignal.fail(new Error("helper disarmed unexpectedly"));
        }
      },
      watchdog.clock,
    );
    registerCleanup(() => helper.stop());
    const view = helper as unknown as { unanswered: number };
    await reachFirstMissedAnswer(watchdog, ackSignal);
    expect(view.unanswered).toBe(1);
    // Two non-late 45 ms ticks push now - lastPulse past 125 ms before line 7's pulse is read.
    watchdog.step(45);
    expect(disarmed).toBe(false);
    watchdog.step(45);
    expect(disarmed).toBe(false);
    expect(watchdog.pendingImmediates()).toBe(1);
    // Waiting pulses arrive in the poll phase before the setImmediate recheck runs.
    await ackSignal.take();
    await ackSignal.take();
    watchdog.flushImmediates();
    await ackSignal.take();
    expect(disarmed).toBe(false);
    expect(view.unanswered).toBe(0);
  });

  it("still kills a helper that stops answering, with or without a stall", async () => {
    for (const stall of [0, 200]) {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "capture-mute-"));
      registerCleanup(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
      const watchdog = createWatchdogClock();
      const ackSignal = createSignalQueue();
      let disarmed = false;
      let disarmedAt: number | null = null;
      let expectingKill = false;
      const helper = new ScreenCaptureKeys(
        fakeHelper(dir, "(n) => n >= 6"),
        () => Date.now() + 900,
        (message) => {
          if (message.t === "toggle") ackSignal.push();
          if (message.t === "disarmed") {
            if (!expectingKill) {
              ackSignal.fail(new Error("helper disarmed before mute check"));
            }
            if (!disarmed) {
              disarmed = true;
              disarmedAt = watchdog.now();
            }
          }
        },
        watchdog.clock,
      );
      registerCleanup(() => helper.stop());
      const view = helper as unknown as { unanswered: number };
      try {
        await reachFirstMissedAnswer(watchdog, ackSignal);
        expect(view.unanswered).toBe(1);
        expectingKill = true;
        const pid = Number(NodeFS.readFileSync(NodePath.join(dir, "capture.pid"), "utf8"));
        const mute = watchdog.now();
        if (stall > 0) {
          watchdog.step(stall);
          watchdog.flushImmediates();
        }
        for (let tick = 0; tick < 10; tick++) {
          if (disarmed) break;
          watchdog.step(CAPTURE_POLL_MS);
          watchdog.flushImmediates();
        }
        expect(disarmed).toBe(true);
        // About 125 ms after the last pulse once ticks run again (the old late-tick rule took a
        // second or more, or never).
        expect(disarmedAt! - mute).toBeLessThan(stall + 200);
        await vi.waitFor(() => {
          expect(() => process.kill(pid, 0)).toThrow();
        });
      } finally {
        helper.stop();
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
