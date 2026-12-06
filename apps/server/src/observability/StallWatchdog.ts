// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - the watchdog lives on a thread of its own, and its heartbeat is a plain timer on the event loop it watches, outside the Effect runtime.
/**
 * Watches the server's event loop from another thread.
 *
 * `EventLoopMonitor` samples on the loop it measures, so it reports a stall
 * only after the loop comes back, and a loop that never comes back reports
 * nothing. This watchdog runs in a `worker_threads` worker. The main thread
 * bumps a shared counter every second; the worker looks at it every second.
 *
 * - Stalled for {@link STALL_RECORD_MS}: one `stall` line in the lifecycle
 *   record while the stall is still happening, and on macOS a process sample
 *   under `<logsDir>/stalls/` (the newest {@link STALL_KEEP_SAMPLES} are kept).
 * - The loop comes back: a `stall-recovered` line with the duration.
 * - Only when `STUDIO_STALL_EXIT_MS` is set: stalled for that long, a
 *   `stall-exit` line, then the process ends itself with SIGKILL so its
 *   supervisor starts a new one.
 *
 * By default the watchdog only records. Ending a process on the strength of a
 * silent event loop is right for a loop that never comes back and wrong for
 * one busy with long synchronous work, and nothing here can tell them apart.
 * The records and samples are what will show whether the exit can be the
 * default. A process that began to exit is another matter: `ProcessExitGuard`
 * ends that one always.
 *
 * Not counted: time the whole process was held (machine sleep, a paused
 * process), a synchronous heap snapshot ({@link pauseStallWatchdog}), an
 * attached debugger, startup before activation, and shutdown.
 *
 * `STUDIO_STALL_RECORD_MS` changes the record threshold. `STUDIO_STALL_EXIT_MS`
 * turns the exit on at that many milliseconds; `0` turns the watchdog off.
 *
 * See "Server lifecycle record" in docs/operations/observability.md.
 *
 * @module StallWatchdog
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import { SERVER_LIFECYCLE_MAX_BYTES, trimServerLifecycleSync } from "./serverLifecycleLog.ts";
import {
  STALL_CELL_BEAT,
  STALL_CELL_INSPECTOR,
  STALL_CELL_MODE,
  STALL_CELLS,
  STALL_MODE_ARMED,
  STALL_MODE_OFF,
  STALL_MODE_PAUSED,
  STALL_SAMPLES_DIR,
  stallWatchdogStep,
  stallWatchdogThreadSource,
  type StallWatchdogThreadData,
} from "./stallWatchdogThread.ts";

const STALL_TICK_MS = 1_000;
/** A stall this long is recorded while it is still happening. */
const STALL_RECORD_MS = 10_000;
const STALL_KEEP_SAMPLES = 10;

export interface StallThresholds {
  readonly recordMs: number;
  /** `null`: the watchdog records and never ends the process (the default). */
  readonly exitMs: number | null;
}

const positiveMs = (raw: string | undefined): number | undefined => {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
};

/** The thresholds for this environment, or `null` when the watchdog is turned off. */
export function stallThresholdsFromEnv(env: NodeJS.ProcessEnv): StallThresholds | null {
  const exitMs = positiveMs(env.STUDIO_STALL_EXIT_MS) ?? null;
  if (exitMs === 0) return null;
  const recordMs = positiveMs(env.STUDIO_STALL_RECORD_MS) ?? STALL_RECORD_MS;
  return {
    recordMs: Math.max(1, exitMs === null ? recordMs : Math.min(recordMs, exitMs)),
    exitMs,
  };
}

/** Whether a debugger is attached to the main thread. A breakpoint is not a stall. */
function inspectorOpen(): boolean {
  try {
    const inspector = process.getBuiltinModule?.("node:inspector");
    return inspector !== undefined && inspector.url() !== undefined;
  } catch {
    return false;
  }
}

export interface StallWatchdogHandle {
  /** Settles once the thread runs. A thread that failed to start settles too. */
  readonly online: Promise<void>;
  /** Starts counting. Before this the watchdog only follows the beat. */
  readonly arm: () => void;
  /** Stops counting until the returned function is called. Calls may nest. */
  readonly pause: () => () => void;
  /** Stops the beat and the thread. */
  readonly stop: () => void;
}

export interface StartStallWatchdogInput {
  readonly logsDir: string;
  readonly platform: string;
  readonly thresholds: StallThresholds;
  readonly pid?: number;
  readonly tickMs?: number;
}

/** Keeps the newest samples. Their names start with the time, so name order is age order. */
export function pruneSamplesSync(samplesDir: string, keep: number): void {
  try {
    const names = NodeFS.readdirSync(samplesDir)
      .filter((name) => name.endsWith(".sample.txt"))
      .sort();
    for (const name of names.slice(0, Math.max(0, names.length - keep))) {
      NodeFS.rmSync(NodePath.join(samplesDir, name), { force: true });
    }
  } catch {
    // No folder yet.
  }
}

/** Starts the beat and the thread. Throws when the worker cannot be created. */
export function startStallWatchdog(input: StartStallWatchdogInput): StallWatchdogHandle {
  const tickMs = input.tickMs ?? STALL_TICK_MS;
  // The exit helper adds lines and samples without looking at what is there.
  trimServerLifecycleSync(input.logsDir);
  pruneSamplesSync(NodePath.join(input.logsDir, STALL_SAMPLES_DIR), STALL_KEEP_SAMPLES);
  const buffer = new SharedArrayBuffer(STALL_CELLS * Int32Array.BYTES_PER_ELEMENT);
  const cells = new Int32Array(buffer);
  const workerData: StallWatchdogThreadData = {
    cells: buffer,
    pid: input.pid ?? process.pid,
    logsDir: input.logsDir,
    platform: input.platform,
    tickMs,
    recordMs: input.thresholds.recordMs,
    exitMs: input.thresholds.exitMs ?? Number.POSITIVE_INFINITY,
    keepSamples: STALL_KEEP_SAMPLES,
    maxBytes: SERVER_LIFECYCLE_MAX_BYTES,
  };
  const worker = new NodeWorkerThreads.Worker(
    stallWatchdogThreadSource(stallWatchdogStep.toString()),
    { eval: true, workerData },
  );
  // A watchdog that dies must never take the server with it, and never holds up its exit.
  const online = new Promise<void>((resolve) => {
    worker.once("online", () => resolve());
    worker.once("error", () => resolve());
    worker.once("exit", () => resolve());
  });
  worker.on("error", () => {});
  worker.unref();

  const beat = setInterval(() => {
    Atomics.store(cells, STALL_CELL_INSPECTOR, inspectorOpen() ? 1 : 0);
    Atomics.add(cells, STALL_CELL_BEAT, 1);
  }, tickMs);
  beat.unref();

  let armed = false;
  let pauses = 0;
  const publish = () =>
    Atomics.store(
      cells,
      STALL_CELL_MODE,
      !armed ? STALL_MODE_OFF : pauses > 0 ? STALL_MODE_PAUSED : STALL_MODE_ARMED,
    );
  return {
    online,
    arm: () => {
      armed = true;
      publish();
    },
    pause: () => {
      pauses += 1;
      publish();
      let resumed = false;
      return () => {
        if (resumed) return;
        resumed = true;
        pauses -= 1;
        // The beat moves first, so the thread sees a turning loop when counting resumes.
        Atomics.add(cells, STALL_CELL_BEAT, 1);
        publish();
      };
    },
    stop: () => {
      armed = false;
      publish();
      clearInterval(beat);
      void worker.terminate();
    },
  };
}

let current: StallWatchdogHandle | undefined;

/**
 * Stops the watchdog from counting during known synchronous work, such as a
 * heap snapshot. Returns the function that lets it count again. Does nothing
 * when no watchdog runs.
 */
export function pauseStallWatchdog(): () => void {
  return current?.pause() ?? (() => {});
}

/**
 * Starts the watchdog with the server and arms it once the server is active,
 * so migrations and projection bootstrap never count as a stall.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const platform = yield* HostProcessPlatform;
    if (platform === "win32") return;
    const thresholds = stallThresholdsFromEnv(process.env);
    if (thresholds === null) return;
    const { logsDir } = yield* ServerConfig.ServerConfig;
    const handle = yield* Effect.acquireRelease(
      Effect.try(() => {
        const started = startStallWatchdog({ logsDir, platform, thresholds });
        current = started;
        return started;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The stall watchdog could not start.", { cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      ),
      (started) =>
        Effect.sync(() => {
          started?.stop();
          if (current === started) current = undefined;
        }),
    );
    if (handle === undefined) return;
    yield* forkParked(Effect.sync(() => handle.arm()));
  }),
);
