// @effect-diagnostics-next-line nodeBuiltinImport:off - fallback disk check uses node:fs/promises statfs.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import {
  statfsBytes,
  type OrchestratorMcpMachineLoad,
  type OrchestratorMcpMachineLoadSample,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import { DiskSpaceMonitor } from "../observability/DiskSpaceMonitor.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import { evaluateMachineLoad, isLoadFresh } from "./machineLoadPolicy.ts";
import { thisMachineHardware } from "./thisMachineHardware.ts";

const GIB = 1024 ** 3;
const LOAD_CACHE_TTL_MS = 5_000;
const ACTIVE_ACTIVITY_RUN_STATUSES = new Set(["preparing", "starting", "running"]);

interface CachedLoadSample {
  readonly at: number;
  readonly generation: number;
  readonly sample: OrchestratorMcpMachineLoadSample;
}

let cachedSample: CachedLoadSample | undefined;
let cacheGeneration = 0;
let shellSnapshotBypassGeneration = -1;
let lastObservedAtMs = 0;
let lastInvalidatedAtMs = 0;

/**
 * Invalidates the 5 s local load cache so the next capability probe or local
 * load read observes a newly started run instead of serving a pre-launch sample.
 * Returns a monotonic ISO timestamp that any subsequent post-invalidation sample
 * strictly exceeds, letting callers tell whether a sample observed this launch.
 */
export function invalidateThisMachineLoadCache(nowMs?: number): string {
  cacheGeneration += 1;
  shellSnapshotBypassGeneration = cacheGeneration;
  cachedSample = undefined;
  const fallbackMs =
    lastObservedAtMs > 0 || lastInvalidatedAtMs > 0
      ? Math.max(lastObservedAtMs, lastInvalidatedAtMs + 1)
      : DateTime.toEpochMillis(DateTime.nowUnsafe());
  const base = nowMs ?? fallbackMs;
  lastInvalidatedAtMs = Math.max(base, lastObservedAtMs, lastInvalidatedAtMs + 1);
  return DateTime.formatIso(DateTime.makeUnsafe(lastInvalidatedAtMs));
}

export function resetThisMachineLoadCacheForTest(): void {
  cachedSample = undefined;
  cacheGeneration = 0;
  shellSnapshotBypassGeneration = -1;
  lastObservedAtMs = 0;
  lastInvalidatedAtMs = 0;
}

const readDiskFreeGiB: Effect.Effect<number | undefined> = Effect.gen(function* () {
  const monitor = yield* Effect.serviceOption(DiskSpaceMonitor);
  if (Option.isSome(monitor) && monitor.value.current !== undefined) {
    const current = yield* Effect.suspend(() => monitor.value.current).pipe(
      Effect.catchCause(() => Effect.succeed(Option.none())),
    );
    if (Option.isSome(current)) {
      return Math.max(0, current.value.freeBytes) / GIB;
    }
  }
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (Option.isNone(config)) return undefined;
  const reading = yield* Effect.tryPromise(() =>
    NodeFSP.statfs(config.value.stateDir, { bigint: true }),
  ).pipe(
    Effect.timeoutOption("500 millis"),
    Effect.catchCause(() => Effect.succeed(Option.none())),
  );
  if (Option.isNone(reading)) return undefined;
  const freeBytes = statfsBytes(reading.value.bavail, reading.value.bsize);
  return Math.max(0, freeBytes) / GIB;
});

const readActiveRuns = (startGeneration: number): Effect.Effect<number> =>
  Effect.gen(function* () {
    const threads = yield* Effect.serviceOption(ThreadManagementService);
    if (Option.isNone(threads)) return 0;
    if (typeof threads.value.countActiveOrRunnableThreads === "function") {
      const count = yield* Effect.suspend(() => threads.value.countActiveOrRunnableThreads!()).pipe(
        Effect.catchCause(() => Effect.succeed(undefined)),
      );
      if (count !== undefined) return count;
    }
    if (typeof threads.value.getShellSnapshot !== "function") return 0;
    const maxAgeMs = shellSnapshotBypassGeneration === startGeneration ? 0 : LOAD_CACHE_TTL_MS;
    if (cacheGeneration === startGeneration && shellSnapshotBypassGeneration === startGeneration) {
      shellSnapshotBypassGeneration = -1;
    }
    const snapshot = yield* Effect.suspend(() => threads.value.getShellSnapshot({ maxAgeMs })).pipe(
      Effect.catchCause(() => Effect.succeed(undefined)),
    );
    if (snapshot === undefined) return 0;
    let count = 0;
    for (const thread of snapshot.threads) {
      if (thread.deletedAt !== null) continue;
      // Fallback when only `getShellSnapshot` is mocked in tests: count active
      // runs and runnable queued threads.
      const activityStatus = thread.activityRunStatus ?? null;
      const hasActiveRun =
        thread.activeRunId !== null ||
        (activityStatus !== null && ACTIVE_ACTIVITY_RUN_STATUSES.has(activityStatus));
      const hasRunnableQueued =
        thread.status === "queued" &&
        (thread.archivedAt ?? null) === null &&
        activityStatus === null &&
        (thread.heldQueuedCount ?? 0) === 0;
      if (hasActiveRun || hasRunnableQueued) {
        count += 1;
      }
    }
    return count;
  });

const readHostMetrics: Effect.Effect<{
  readonly cpuUtilization?: number;
  readonly memoryAvailableGiB?: number;
  readonly memoryUsedRatio?: number;
}> = Effect.gen(function* () {
  const hostResources = yield* Effect.serviceOption(HostResources);
  if (Option.isSome(hostResources) && hostResources.value.read !== undefined) {
    const snapshot = yield* Effect.suspend(() => hostResources.value.read).pipe(
      Effect.timeoutOption("1 second"),
      Effect.catchCause(() => Effect.succeed(Option.none())),
    );
    if (Option.isSome(snapshot)) {
      const s = snapshot.value;
      const total = s.totalMemoryBytes;
      const avail = s.availableMemoryBytes;
      const usedRatio = total > 0 ? Math.min(1, Math.max(0, 1 - avail / total)) : undefined;
      return {
        ...(s.cpuUtilization === null ? {} : { cpuUtilization: s.cpuUtilization }),
        memoryAvailableGiB: Math.max(0, avail) / GIB,
        ...(usedRatio === undefined ? {} : { memoryUsedRatio: usedRatio }),
      };
    }
  }
  const total = NodeOS.totalmem();
  const free = NodeOS.freemem();
  if (!Number.isFinite(total) || total <= 0) return {};
  const avail = Math.min(total, Math.max(0, free));
  return {
    memoryAvailableGiB: avail / GIB,
    memoryUsedRatio: Math.min(1, Math.max(0, 1 - avail / total)),
  };
});

/**
 * Collects raw host load metrics on demand with a 5 s in-process cache and
 * bounded timeout. Never fails or blocks indefinitely; omits `load5mPerCore`
 * on Windows where `os.loadavg()` is always zero.
 */
export const thisMachineLoadSample: Effect.Effect<OrchestratorMcpMachineLoadSample | undefined> =
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const startGeneration = cacheGeneration;
    const startInvalidatedAtMs = lastInvalidatedAtMs;
    if (
      cachedSample !== undefined &&
      cachedSample.generation === startGeneration &&
      nowMs - cachedSample.at < LOAD_CACHE_TTL_MS
    ) {
      return cachedSample.sample;
    }
    const collected = yield* Effect.all(
      {
        host: readHostMetrics,
        diskFreeGiB: readDiskFreeGiB,
        activeRuns: readActiveRuns(startGeneration),
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.timeoutOption("1500 millis"),
      Effect.catchCause(() => Effect.succeed(Option.none())),
    );
    if (Option.isNone(collected)) {
      if (
        cachedSample !== undefined &&
        cachedSample.generation === startGeneration &&
        isLoadFresh(cachedSample.at, nowMs)
      ) {
        return cachedSample.sample;
      }
      if (cacheGeneration === startGeneration) {
        cachedSample = undefined;
      }
      return undefined;
    }
    const cpuCores = Math.max(1, NodeOS.cpus().length);
    const load5m = (yield* HostProcessPlatform) === "win32" ? undefined : NodeOS.loadavg()[1];
    const load5mPerCore =
      load5m !== undefined && Number.isFinite(load5m) && load5m >= 0
        ? load5m / cpuCores
        : undefined;

    const invalidatedInFlight = cacheGeneration !== startGeneration;
    const sampleObservedMs = invalidatedInFlight
      ? Math.min(nowMs, lastInvalidatedAtMs)
      : Math.max(
          nowMs,
          startInvalidatedAtMs > 0 ? startInvalidatedAtMs + 1 : nowMs,
          lastObservedAtMs,
        );
    if (!invalidatedInFlight) {
      lastObservedAtMs = sampleObservedMs;
    }
    const sample: OrchestratorMcpMachineLoadSample = {
      observedAt: DateTime.formatIso(DateTime.makeUnsafe(sampleObservedMs)),
      ...(collected.value.host.cpuUtilization === undefined
        ? {}
        : { cpuUtilization: collected.value.host.cpuUtilization }),
      ...(load5mPerCore === undefined ? {} : { load5mPerCore }),
      ...(collected.value.host.memoryAvailableGiB === undefined
        ? {}
        : { memoryAvailableGiB: collected.value.host.memoryAvailableGiB }),
      ...(collected.value.host.memoryUsedRatio === undefined
        ? {}
        : { memoryUsedRatio: collected.value.host.memoryUsedRatio }),
      ...(collected.value.diskFreeGiB === undefined
        ? {}
        : { diskFreeGiB: collected.value.diskFreeGiB }),
      activeRuns: collected.value.activeRuns,
    };
    if (
      !invalidatedInFlight &&
      (cachedSample === undefined ||
        cachedSample.generation < startGeneration ||
        (cachedSample.generation === startGeneration && cachedSample.at <= nowMs))
    ) {
      cachedSample = { at: nowMs, generation: startGeneration, sample };
    }
    return sample;
  }).pipe(Effect.catchCause(() => Effect.succeed(undefined)));

/**
 * This machine's evaluated live load (with optional burst `extraActiveRuns`
 * added on top of the 5 s cached activeRuns count).
 */
export const thisMachineLoad = (
  extraActiveRuns = 0,
): Effect.Effect<OrchestratorMcpMachineLoad | undefined> =>
  Effect.gen(function* () {
    const [hardware, sample] = yield* Effect.all([thisMachineHardware, thisMachineLoadSample], {
      concurrency: "unbounded",
    });
    if (sample === undefined) return undefined;
    return evaluateMachineLoad(sample, {
      cpuCores: hardware.cpuCores,
      memoryGiB: hardware.memoryGiB,
      extraActiveRuns,
    });
  }).pipe(Effect.catchCause(() => Effect.succeed(undefined)));
