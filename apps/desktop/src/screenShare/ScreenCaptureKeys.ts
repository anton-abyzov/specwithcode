// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Electron owns the helper and its independent watchdog.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import type { ScreenCaptureKeyMessage } from "@specweave-studio/contracts";
import {
  CAPTURE_POLL_MS,
  captureTickLate,
  captureWatchdogTick,
  isHeldList,
} from "./screenCaptureKeys.logic.ts";

export interface ScreenCaptureKeysClock {
  readonly now: () => number;
  readonly setInterval: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval: (timer: ReturnType<typeof setInterval>) => void;
  readonly setImmediate: (callback: () => void) => void;
}

const defaultClock: ScreenCaptureKeysClock = {
  now: () => performance.now(),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (timer) => clearInterval(timer),
  setImmediate: (callback) => {
    setImmediate(callback);
  },
};

/** A new instance per focused picture. A failed child stays down until another focus gesture. */
export class ScreenCaptureKeys {
  private readonly child;
  private readonly timer;
  private readonly lines;
  private readonly clock: ScreenCaptureKeysClock;
  private ended = false;
  private ready = false;
  private lastPulse: number;
  private lastWrite: number | null = null;
  private unanswered = 0;
  /** When the interval last fired, to tell a late tick. */
  private lastInterval: number | null = null;
  /** A late tick's check waits on `setImmediate`; the interval adds no other meanwhile. */
  private deferred = false;

  private readonly deadline: () => number | null;
  private readonly deliver: (message: ScreenCaptureKeyMessage) => void;

  constructor(
    path: string,
    deadline: () => number | null,
    deliver: (message: ScreenCaptureKeyMessage) => void,
    clock: ScreenCaptureKeysClock = defaultClock,
  ) {
    this.clock = clock;
    this.lastPulse = this.clock.now();
    this.deadline = deadline;
    this.deliver = deliver;
    this.child = NodeChildProcess.spawn(path, ["--capture"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.lines = NodeReadline.createInterface({ input: this.child.stdout });
    this.child.once("error", () => this.stop());
    this.child.once("exit", () => this.stop());
    this.child.stdin.on("error", () => this.stop());
    this.lines.on("line", (line) => {
      if (this.ended) return;
      if (this.deadline() === null) return this.stop();
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return this.stop();
      }
      switch (msg?.t) {
        case "captureReady":
          this.ready = true;
          this.lastPulse = this.clock.now();
          this.tick();
          break;
        case "pulse":
          this.lastPulse = this.clock.now();
          break;
        case "needsAccess":
          return this.stop("needsAccess");
        case "armed":
          this.deliver(msg.sampling === true ? { t: "armed", sampling: true } : { t: "armed" });
          break;
        case "escape":
        case "toggle":
        case "reset":
          this.deliver({ t: msg.t });
          break;
        case "key":
          if (
            typeof msg.code !== "string" ||
            typeof msg.down !== "boolean" ||
            typeof msg.repeat !== "boolean" ||
            typeof msg.caps !== "boolean" ||
            // Only a Command key-up says what is still held.
            !(
              msg.held === undefined ||
              (isHeldList(msg.held) &&
                !msg.down &&
                (msg.code === "MetaLeft" || msg.code === "MetaRight"))
            )
          )
            return this.stop();
          this.deliver({
            t: "key",
            code: msg.code,
            down: msg.down,
            repeat: msg.repeat,
            caps: msg.caps,
            ...(msg.held === undefined ? {} : { held: msg.held }),
          });
          break;
        default:
          this.stop();
      }
    });
    this.timer = this.clock.setInterval(() => this.onInterval(), CAPTURE_POLL_MS);
  }

  /**
   * A late interval tick checks after this turn's poll phase (`setImmediate`): pulses the helper
   * sent while this process stalled are read first. `captureReady` calls `tick` directly.
   */
  private onInterval() {
    const now = this.clock.now();
    const late = captureTickLate(this.lastInterval, now);
    this.lastInterval = now;
    if (this.deferred) return;
    if (!late) return this.tick();
    this.deferred = true;
    this.clock.setImmediate(() => {
      this.deferred = false;
      if (!this.ended) this.tick();
    });
  }

  private tick(recheck = false) {
    const now = this.clock.now();
    const until = this.deadline();
    if (until === null) return this.stop();
    const watch = captureWatchdogTick({
      now,
      ready: this.ready,
      lastPulse: this.lastPulse,
      lastWrite: this.lastWrite,
      unanswered: this.unanswered,
    });
    if (watch.kill && !recheck) {
      // A kill is decided only after this turn's poll phase has read any pulse already waiting
      // (PR 1186 review): the same check runs again on `setImmediate`, nothing written meanwhile.
      if (this.deferred) return;
      this.deferred = true;
      this.clock.setImmediate(() => {
        this.deferred = false;
        if (!this.ended) this.tick(true);
      });
      return;
    }
    this.unanswered = watch.unanswered;
    if (watch.kill) return this.stop();
    if (!this.ready) return;
    this.lastWrite = this.clock.now();
    if (!this.child.stdin.write(String(until) + "\n")) this.stop();
  }

  stop(reason: "disarmed" | "needsAccess" = "disarmed") {
    if (this.ended) return;
    this.ended = true;
    this.clock.clearInterval(this.timer);
    this.lines.close();
    this.child.kill("SIGKILL");
    this.child.stdin.destroy();
    this.deliver({ t: reason });
  }
}
