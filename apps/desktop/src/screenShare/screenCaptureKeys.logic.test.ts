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
import { canCaptureKeys } from "./screenCaptureKeys.logic.ts";

const live = { live: true, keyWindow: true, pictureFocused: true, heartbeat: 1000 };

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
