/**
 * The stall watchdog's thread. It runs from source text in a
 * `worker_threads` worker (see `StallWatchdog.ts`), so the event loop it
 * watches cannot stop it.
 *
 * {@link stallWatchdogStep} travels into that source through `toString()`, so
 * it must stay self-contained: no imports, no references outside its body.
 *
 * @module stallWatchdogThread
 */

/** Cells of the shared `Int32Array`. */
export const STALL_CELL_BEAT = 0;
export const STALL_CELL_MODE = 1;
export const STALL_CELL_INSPECTOR = 2;
export const STALL_CELLS = 3;

/** Values of the mode cell. */
export const STALL_MODE_OFF = 0;
export const STALL_MODE_ARMED = 1;
export const STALL_MODE_PAUSED = 2;

export interface StallWatchdogState {
  /** The beat counter at the last look. */
  readonly lastBeat: number;
  /** When the thread last looked, on its own monotonic clock, in ms. */
  readonly lastTickAt: number;
  /**
   * Time the loop has been seen stalled since the last gap, counted only over
   * ticks that ran on time. The thresholds are measured against this.
   */
  readonly stalledMs: number;
  /** The same, for the whole stall: a gap does not clear it. What a stall's end reports. */
  readonly countedMs: number;
  /** Whether this stall has been recorded. */
  readonly recorded: boolean;
}

export interface StallWatchdogInput {
  readonly now: number;
  readonly beat: number;
  /** True when the watchdog is armed and neither paused nor under a debugger. */
  readonly watching: boolean;
  readonly tickMs: number;
  readonly recordMs: number;
  readonly exitMs: number;
}

export interface StallWatchdogStep {
  readonly state: StallWatchdogState;
  readonly action: "none" | "record" | "recovered" | "exit";
  readonly stalledMs: number;
}

/**
 * One look at the beat counter.
 *
 * A stall is counted only over ticks of this thread that arrived on time. A
 * tick that arrives late, or a clock that moved, means the whole process was
 * held (the machine slept, the process was paused, memory was swapped out).
 * The count then starts over, so a server gets the full time again after a
 * wake. The stall itself stays open: it is one stall with one `stall` line,
 * and its end reports all the time counted, before the gap and after. `now`
 * is the wall clock for that reason: a monotonic clock stands still during
 * sleep and would hide the gap.
 */
export function stallWatchdogStep(
  state: StallWatchdogState,
  input: StallWatchdogInput,
): StallWatchdogStep {
  const gap = input.now - state.lastTickAt;
  if (!input.watching || input.beat !== state.lastBeat) {
    return {
      state: {
        lastBeat: input.beat,
        lastTickAt: input.now,
        stalledMs: 0,
        countedMs: 0,
        recorded: false,
      },
      action: input.watching && state.recorded ? "recovered" : "none",
      stalledMs: state.countedMs,
    };
  }
  const onTime = gap >= 0 && gap <= input.tickMs * 3;
  if (!onTime) {
    return {
      state: { ...state, lastTickAt: input.now, stalledMs: 0 },
      action: "none",
      stalledMs: 0,
    };
  }
  const stalledMs = state.stalledMs + gap;
  const next = { ...state, lastTickAt: input.now, stalledMs, countedMs: state.countedMs + gap };
  if (stalledMs >= input.exitMs) {
    return { state: { ...next, recorded: true }, action: "exit", stalledMs };
  }
  if (!state.recorded && stalledMs >= input.recordMs) {
    return { state: { ...next, recorded: true }, action: "record", stalledMs };
  }
  return { state: next, action: "none", stalledMs };
}

export interface StallWatchdogThreadData {
  readonly cells: SharedArrayBuffer;
  readonly pid: number;
  readonly logsDir: string;
  readonly platform: string;
  readonly tickMs: number;
  readonly recordMs: number;
  readonly exitMs: number;
  /** How many process samples to keep. */
  readonly keepSamples: number;
  /** A line that would take the lifecycle file past this drops the older half first. */
  readonly maxBytes: number;
}

/** File name of the lifecycle record; the same as `serverLifecycleLog.ts`. */
const LIFECYCLE_FILE = "server-lifecycle.ndjson";
/** Folder under the logs folder for process samples; the exit helper writes there too. */
export const STALL_SAMPLES_DIR = "stalls";

/** The worker's source. `stepSource` is `stallWatchdogStep.toString()`. */
export const stallWatchdogThreadSource = (stepSource: string): string => `
"use strict";
const { workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const step = (${stepSource});
const cells = new Int32Array(workerData.cells);
const { pid, logsDir, platform, tickMs, recordMs, exitMs, keepSamples, maxBytes } = workerData;
const samplesDir = path.join(logsDir, ${JSON.stringify(STALL_SAMPLES_DIR)});

// This thread writes most of the file's lines while the server runs, so it keeps the cap too.
const trim = (file, adding) => {
  try {
    if (!(maxBytes > 0) || fs.statSync(file).size + adding <= maxBytes) return;
    const text = fs.readFileSync(file, "utf8");
    const cut = text.indexOf("\\n", Math.floor(text.length / 2));
    const temporary = file + "." + pid + ".thread.tmp";
    fs.writeFileSync(temporary, cut === -1 ? "" : text.slice(cut + 1), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch {}
};

const append = (record) => {
  try {
    const file = path.join(logsDir, ${JSON.stringify(LIFECYCLE_FILE)});
    const text = JSON.stringify({ time: new Date().toISOString(), pid, role: "server", ...record }) + "\\n";
    fs.mkdirSync(logsDir, { recursive: true });
    trim(file, Buffer.byteLength(text));
    fs.appendFileSync(file, text, { mode: 0o600 });
  } catch {}
};

// macOS: a two-second sample of every thread's native stack, written by /usr/bin/sample.
const takeSample = () => {
  if (platform !== "darwin") return undefined;
  try {
    fs.mkdirSync(samplesDir, { recursive: true, mode: 0o700 });
    const old = fs.readdirSync(samplesDir).filter((name) => name.endsWith(".sample.txt")).sort();
    for (const name of old.slice(0, Math.max(0, old.length - (keepSamples - 1)))) {
      try { fs.rmSync(path.join(samplesDir, name), { force: true }); } catch {}
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    // The time comes first, so sorting by name is sorting by age.
    const name = stamp + "-stall-" + pid + ".sample.txt";
    const file = path.join(samplesDir, name);
    const child = spawn("/usr/bin/sample", [String(pid), "2", "-mayDie", "-file", file], {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {});
    child.unref();
    // Relative to the logs folder: the line is pasted, and a full path names the home folder.
    return path.basename(samplesDir) + "/" + name;
  } catch {
    return undefined;
  }
};

// Linux: the scheduler state of the main thread (R running, S sleeping, D waiting on I/O).
const mainThreadState = () => {
  if (platform !== "linux") return undefined;
  try {
    const stat = fs.readFileSync("/proc/" + pid + "/task/" + pid + "/stat", "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0];
  } catch {
    return undefined;
  }
};

let state = { lastBeat: Atomics.load(cells, 0), lastTickAt: Date.now(), stalledMs: 0, countedMs: 0, recorded: false };
setInterval(() => {
  const result = step(state, {
    now: Date.now(),
    beat: Atomics.load(cells, 0),
    watching: Atomics.load(cells, 1) === 1 && Atomics.load(cells, 2) === 0,
    tickMs,
    recordMs,
    exitMs,
  });
  state = result.state;
  const stalledMs = Math.round(result.stalledMs);
  if (result.action === "record") {
    const sample = takeSample();
    const threadState = mainThreadState();
    append({
      kind: "stall",
      stalledMs,
      ...(sample === undefined ? {} : { sample }),
      ...(threadState === undefined ? {} : { mainThreadState: threadState }),
    });
  } else if (result.action === "recovered") {
    append({ kind: "stall-recovered", stalledMs });
  } else if (result.action === "exit") {
    append({ kind: "stall-exit", stalledMs });
    try { process.kill(pid, "SIGKILL"); } catch {}
  }
}, tickMs);
`;
