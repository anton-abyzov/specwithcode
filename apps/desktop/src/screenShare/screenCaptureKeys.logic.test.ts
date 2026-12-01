// @effect-diagnostics nodeBuiltinImport:off -- Native fixtures run the real helper with a stopped and killed process.
// @effect-diagnostics globalDate:off -- The fixture measures wall-clock disarm times.
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { createInterface } from "node:readline";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vite-plus/test";

import { ScreenCaptureKeys } from "./ScreenCaptureKeys.ts";
import {
  CAPTURE_POLL_MS,
  canCaptureKeys,
  captureTickLate,
  captureWatchdogTick,
  isHeldList,
} from "./screenCaptureKeys.logic.ts";

const live = { live: true, keyWindow: true, pictureFocused: true, heartbeat: 1000 };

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
describe.skipIf(process.platform === "win32")("independent watchdog", () => {
  it.each([
    "blur",
    "stop",
    "end",
    "heartbeat expiry",
    "SIGSTOP",
    "SIGKILL",
    ...(process.env.SCREEN_CAPTURE_NULL_FIXTURE ? ["escape"] : []),
  ])("releases on %s", async (reason) => {
    const dir = mkdtempSync(join(tmpdir(), "capture-test-"));
    const executable = join(dir, "capture");
    const native = process.env.SCREEN_CAPTURE_NULL_FIXTURE;
    const tag = randomInt(1, 2 ** 46);
    writeFileSync(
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
    let valid = true;
    let armed = false;
    let disarmed = false;
    let escaped = false;
    const helper = new ScreenCaptureKeys(
      executable,
      () => (valid ? Date.now() + 900 : null),
      (message) => {
        if (message.t === "escape") escaped = true;
        if (message.t === "armed") armed = true;
        if (message.t === "disarmed") disarmed = true;
      },
    );
    const observer =
      native && (reason === "SIGSTOP" || reason === "escape")
        ? spawn(native, ["--observe", String(tag), "unused"], { stdio: ["pipe", "pipe", "ignore"] })
        : undefined;
    let listening = false;
    let delivered = 0;
    if (observer)
      createInterface({ input: observer.stdout }).on("line", (line) => {
        if (line === "ready") listening = true;
        if (line === "delivered") delivered++;
      });
    try {
      const startup = performance.now();
      while (!armed && !disarmed && performance.now() - startup < 2500) await delay(2);
      expect(armed).toBe(true);
      const pid = Number(readFileSync(executable + ".pid", "utf8"));
      if (observer) {
        while (!listening && performance.now() - startup < 3000) await delay(2);
        expect(listening).toBe(true);
        observer.stdin.write("ping\n");
        while (!delivered && performance.now() - startup < 3000) await delay(2);
        expect(delivered).toBe(1);
      }
      const start = performance.now();
      if (observer && reason === "escape") observer.stdin.write("escape\n");
      else if (observer) {
        observer.stdin.write("stop\n");
        while (!existsSync(executable + ".pid.stopped") && performance.now() - start < 500)
          await delay(1);
        expect(existsSync(executable + ".pid.stopped")).toBe(true);
      } else if (reason === "SIGSTOP" || reason === "SIGKILL") process.kill(pid, reason);
      else if (reason === "heartbeat expiry") valid = false;
      else helper.stop();
      for (;;) {
        try {
          process.kill(pid, 0);
        } catch {
          break;
        }
        if (performance.now() - start > 1000) throw Error("child still owns the tap");
        await delay(2);
      }
      if (observer) {
        observer.stdin.write("ping\n");
        while (delivered < 2 && performance.now() - start < 1200) await delay(1);
        expect(delivered).toBe(2);
      }
      if (reason === "escape") expect(escaped).toBe(true);
      const elapsed = performance.now() - start;
      process.stdout.write(`capture child exit after ${reason}: ${elapsed.toFixed(1)} ms\n`);
      expect(elapsed).toBeLessThan(200);
    } finally {
      helper.stop();
      observer?.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** A fake helper that answers every lease line with a pulse except the ones `skip` names. */
const fakeHelper = (dir: string, skip: string) => {
  const executable = join(dir, "capture");
  writeFileSync(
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
});
`,
    { mode: 0o700 },
  );
  return executable;
};

const blockFor = (ms: number) => {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // This process stalls, as a busy main process does.
  }
};

// 1519 PR 1101 round 3: one answer missed just before a main-process stall used to kill a
// healthy helper, because the first tick after the stall ran before the waiting pulses were read.
describe.skipIf(process.platform === "win32")("watchdog after a stall", () => {
  it.each([45, 200])(
    "keeps a healthy helper that missed one answer right before a %i ms stall",
    async (stall) => {
      const dir = mkdtempSync(join(tmpdir(), "capture-stall-"));
      let disarmed = false;
      const helper = new ScreenCaptureKeys(
        fakeHelper(dir, "(n) => n === 6"),
        () => Date.now() + 900,
        (message) => {
          if (message.t === "disarmed") disarmed = true;
        },
      );
      const view = helper as unknown as { unanswered: number };
      try {
        const start = performance.now();
        // Wait for the tick that counted the skipped answer (it has just written the next line).
        while (view.unanswered !== 1 && !disarmed && performance.now() - start < 3000)
          await new Promise((resolve) => setImmediate(resolve));
        expect(view.unanswered).toBe(1);
        blockFor(stall);
        await delay(150);
        expect(disarmed).toBe(false);
        expect(view.unanswered).toBe(0);
      } finally {
        helper.stop();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("still kills a helper that stops answering, with or without a stall", async () => {
    for (const stall of [0, 200]) {
      const dir = mkdtempSync(join(tmpdir(), "capture-mute-"));
      let disarmed = false;
      let at = 0;
      const helper = new ScreenCaptureKeys(
        fakeHelper(dir, "(n) => n >= 6"),
        () => Date.now() + 900,
        (message) => {
          if (message.t === "disarmed" && !disarmed) {
            disarmed = true;
            at = performance.now();
          }
        },
      );
      const view = helper as unknown as { unanswered: number };
      try {
        const start = performance.now();
        while (view.unanswered !== 1 && !disarmed && performance.now() - start < 3000)
          await new Promise((resolve) => setImmediate(resolve));
        const mute = performance.now();
        if (stall > 0) blockFor(stall);
        while (!disarmed && performance.now() - mute < 1000) await delay(2);
        expect(disarmed).toBe(true);
        // About 125 ms after the last pulse once ticks run again; the margin is for a loaded CI
        // runner (the old late-tick rule took a second or more, or never).
        expect(at - mute).toBeLessThan(stall + 500);
      } finally {
        helper.stop();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
