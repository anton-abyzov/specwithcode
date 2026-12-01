// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Electron owns the helper and its independent watchdog.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { ScreenCaptureKeyMessage } from "@specweave-studio/contracts";
import { CAPTURE_POLL_MS, captureWatchdogTick, isHeldList } from "./screenCaptureKeys.logic.ts";

/** A new instance per focused picture. A failed child stays down until another focus gesture. */
export class ScreenCaptureKeys {
  private readonly child;
  private readonly timer;
  private readonly lines;
  private ended = false;
  private ready = false;
  private lastPulse = performance.now();
  private lastWrite: number | null = null;
  private unanswered = 0;

  private readonly deadline: () => number | null;
  private readonly deliver: (message: ScreenCaptureKeyMessage) => void;

  constructor(
    path: string,
    deadline: () => number | null,
    deliver: (message: ScreenCaptureKeyMessage) => void,
  ) {
    this.deadline = deadline;
    this.deliver = deliver;
    this.child = spawn(path, ["--capture"], { stdio: ["pipe", "pipe", "ignore"] });
    this.lines = createInterface({ input: this.child.stdout });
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
          this.lastPulse = performance.now();
          this.tick();
          break;
        case "pulse":
          this.lastPulse = performance.now();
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
    this.timer = setInterval(() => this.tick(), CAPTURE_POLL_MS);
  }

  private tick() {
    const now = performance.now();
    const until = this.deadline();
    if (until === null) return this.stop();
    const watch = captureWatchdogTick({
      now,
      ready: this.ready,
      lastPulse: this.lastPulse,
      lastWrite: this.lastWrite,
      unanswered: this.unanswered,
    });
    this.unanswered = watch.unanswered;
    if (watch.kill) return this.stop();
    if (!this.ready) return;
    this.lastWrite = performance.now();
    if (!this.child.stdin.write(String(until) + "\n")) this.stop();
  }

  stop(reason: "disarmed" | "needsAccess" = "disarmed") {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.timer);
    this.lines.close();
    this.child.kill("SIGKILL");
    this.child.stdin.destroy();
    this.deliver({ t: reason });
  }
}
