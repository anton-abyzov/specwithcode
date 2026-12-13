// @effect-diagnostics-next-line nodeBuiltinImport:off - fallback disk check uses node:fs/promises statfs.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import {
  statfsBytes,
  type OrchestratorMcpMachineLoad,
  type OrchestratorMcpMachineLoadSample,
  type ProjectWorkspaceSettings,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import { DiskSpaceMonitor } from "../observability/DiskSpaceMonitor.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { projectKeepsConversationsNarrow } from "../project/assistantNarrowMode.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import { ServiceUpdatePreparation } from "../serviceUpdate/ServiceUpdatePreparation.ts";
import { evaluateMachineLoad, isLoadFresh } from "./machineLoadPolicy.ts";
import { thisMachineHardware } from "./thisMachineHardware.ts";
import {
  clearCachedLoadSampleIfGeneration,
  clearShellSnapshotBypass,
  commitCachedLoadSample,
  firstInvalidationMarkerAfter,
  invalidateThisMachineLoadCache,
  readLoadCacheState,
  readThisMachineRunLoadMarker,
  recordThisMachineRunVisible,
  resetThisMachineLoadCacheForTest,
} from "./thisMachineLoadCache.ts";

export {
  invalidateThisMachineLoadCache,
  readThisMachineRunLoadMarker,
  recordThisMachineRunVisible,
  resetThisMachineLoadCacheForTest,
};

const GIB = 1024 ** 3;
const LOAD_CACHE_TTL_MS = 5_000;
const ACTIVE_ACTIVITY_RUN_STATUSES = new Set(["preparing", "starting", "running"]);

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

/** The quiet-update check, report only: true when nothing at all runs or waits. */
const readQuiet: Effect.Effect<boolean | undefined> = Effect.gen(function* () {
  const preparation = yield* Effect.serviceOption(ServiceUpdatePreparation);
  if (Option.isNone(preparation)) return undefined;
  const report = yield* preparation.value.prepare({ stopWork: false }).pipe(
    Effect.timeoutOption("1 second"),
    Effect.map(Option.getOrUndefined),
    Effect.catchCause(() => Effect.succeed(undefined)),
  );
  return report?.idle;
});

interface ActiveRunsReading {
  readonly count: number;
  readonly readStartGen: number;
  readonly readStartInvalidatedAtMs: number;
}

const readActiveRunsOnce = (): Effect.Effect<ActiveRunsReading> =>
  Effect.gen(function* () {
    const before = readLoadCacheState();
    const threads = yield* Effect.serviceOption(ThreadManagementService);
    if (Option.isNone(threads)) {
      return {
        count: 0,
        readStartGen: before.cacheGeneration,
        readStartInvalidatedAtMs: before.lastInvalidatedAtMs,
      };
    }
    if (typeof threads.value.countActiveOrRunnableThreads === "function") {
      const count = yield* Effect.suspend(() => threads.value.countActiveOrRunnableThreads!()).pipe(
        Effect.catchCause(() => Effect.succeed(undefined)),
      );
      if (count !== undefined) {
        return {
          count,
          readStartGen: before.cacheGeneration,
          readStartInvalidatedAtMs: before.lastInvalidatedAtMs,
        };
      }
    }
    if (typeof threads.value.getShellSnapshot !== "function") {
      return {
        count: 0,
        readStartGen: before.cacheGeneration,
        readStartInvalidatedAtMs: before.lastInvalidatedAtMs,
      };
    }
    const maxAgeMs =
      before.shellSnapshotBypassGeneration === before.cacheGeneration ? 0 : LOAD_CACHE_TTL_MS;
    clearShellSnapshotBypass(before.cacheGeneration);
    const snapshot = yield* Effect.suspend(() => threads.value.getShellSnapshot({ maxAgeMs })).pipe(
      Effect.catchCause(() => Effect.succeed(undefined)),
    );
    if (snapshot === undefined) {
      return {
        count: 0,
        readStartGen: before.cacheGeneration,
        readStartInvalidatedAtMs: before.lastInvalidatedAtMs,
      };
    }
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
    return {
      count,
      readStartGen: before.cacheGeneration,
      readStartInvalidatedAtMs: before.lastInvalidatedAtMs,
    };
  });

const readActiveRuns: Effect.Effect<ActiveRunsReading> = Effect.gen(function* () {
  const first = yield* readActiveRunsOnce();
  // If a run became visible while this read was queued behind the SQLite write
  // transaction, re-read once at the new generation so the count and observedAt
  // marker agree on whether that run is included.
  if (readLoadCacheState().cacheGeneration !== first.readStartGen) {
    return yield* readActiveRunsOnce();
  }
  return first;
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
    const initial = readLoadCacheState();
    if (
      initial.cachedSample !== undefined &&
      initial.cachedSample.generation === initial.cacheGeneration &&
      nowMs - initial.cachedSample.at < LOAD_CACHE_TTL_MS
    ) {
      return initial.cachedSample.sample;
    }
    const collected = yield* Effect.all(
      {
        host: readHostMetrics,
        diskFreeGiB: readDiskFreeGiB,
        activeRuns: readActiveRuns,
        quiet: readQuiet,
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.timeoutOption("1500 millis"),
      Effect.catchCause(() => Effect.succeed(Option.none())),
    );
    if (Option.isNone(collected)) {
      const latest = readLoadCacheState();
      if (
        latest.cachedSample !== undefined &&
        latest.cachedSample.generation === initial.cacheGeneration &&
        isLoadFresh(latest.cachedSample.at, nowMs)
      ) {
        return latest.cachedSample.sample;
      }
      clearCachedLoadSampleIfGeneration(initial.cacheGeneration);
      return undefined;
    }
    const cpuCores = Math.max(1, NodeOS.cpus().length);
    const load5m = (yield* HostProcessPlatform) === "win32" ? undefined : NodeOS.loadavg()[1];
    const load5mPerCore =
      load5m !== undefined && Number.isFinite(load5m) && load5m >= 0
        ? load5m / cpuCores
        : undefined;

    const after = readLoadCacheState();
    const {
      count: activeRuns,
      readStartGen,
      readStartInvalidatedAtMs,
    } = collected.value.activeRuns;
    const invalidatedAfterRead = after.cacheGeneration !== readStartGen;
    const lowerBoundMs = readStartInvalidatedAtMs > 0 ? readStartInvalidatedAtMs + 1 : nowMs;
    const sampleObservedMs = invalidatedAfterRead
      ? Math.min(Math.max(nowMs, lowerBoundMs), firstInvalidationMarkerAfter(readStartGen))
      : Math.max(nowMs, lowerBoundMs, after.lastObservedAtMs);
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
      activeRuns,
      ...(collected.value.quiet === undefined ? {} : { quiet: collected.value.quiet }),
    };
    if (!invalidatedAfterRead) {
      commitCachedLoadSample({
        at: nowMs,
        generation: readStartGen,
        sampleObservedMs,
        sample,
      });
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

// The note a launch that ran on a busy machine carries (1789).

/** Grant states in which this machine may start a worker on the other one. */
const ALLOWS_WORKERS = new Set(["ready", "grant_expiring"]);
/** At most this many free machines are named, so the note stays one line. */
const MAX_NAMED = 4;

export interface BusyMachineNoteInput {
  readonly label: string;
  readonly busyReasons: ReadonlyArray<string>;
  /** Machines that allow workers from here and whose recent load reading is free. */
  readonly free: ReadonlyArray<string>;
}

/** The sentence an agent reads when work just started on a busy machine. */
export const formatBusyMachineNote = (input: BusyMachineNoteInput): string => {
  const free = input.free.slice(0, MAX_NAMED);
  const where =
    free.length > 0
      ? `Free now, with this project and allowing workers from here: ${free.join(", ")}.`
      : "studio_machine_list shows which machines allow workers, have this project and are free.";
  return `${input.label} is busy (${input.busyReasons.join(", ")}). ${where} Start further work that needs only what is pushed on a free machine with studio_thread_launch {machine}; work that needs this checkout's unpushed or uncommitted changes stays here.`;
};

/** The machines that hold a copy of this project, or none known. */
export const projectHolders = (
  settings: Pick<ProjectWorkspaceSettings, "logicalProject"> | null | undefined,
): ReadonlySet<string> =>
  new Set((settings?.logicalProject?.members ?? []).map((member) => member.environmentId));

/**
 * Whether a project's threads may be told to start work on another machine:
 * not a personal assistant's project, whose work stays on its machine, and not
 * one that keeps its conversations narrow, whose workers start no threads.
 */
export const projectMayMoveWork = (
  project: Parameters<typeof projectKeepsConversationsNarrow>[0] &
    Parameters<typeof isPersonalAssistantProject>[0],
): boolean =>
  project != null &&
  !isPersonalAssistantProject(project) &&
  !projectKeepsConversationsNarrow(project);

/**
 * What the note reads from the fleet service. Stated here, not imported: this
 * module stays a leaf, so the tools that use it gain no path into the fleet's
 * service graph.
 */
export interface BusyNoteSource<E> {
  readonly localMachineFacts?:
    | Effect.Effect<{ readonly load?: OrchestratorMcpMachineLoad | undefined }>
    | undefined;
  readonly cachedMachineFacts?:
    | Effect.Effect<ReadonlyMap<string, { readonly load?: OrchestratorMcpMachineLoad | undefined }>>
    | undefined;
  readonly listMachines: (input: {
    readonly projectId: undefined;
    readonly probe: boolean;
  }) => Effect.Effect<
    {
      readonly local: { readonly label: string };
      readonly machines: ReadonlyArray<{
        readonly label: string;
        readonly status: string;
        readonly environmentId: string;
      }>;
    },
    E
  >;
}

/**
 * Says that this machine is busy and names the free machines, for the result
 * of a launch that ran here. Reads this machine's own load sample and only
 * what earlier probes left in memory: it never asks another machine, so it
 * costs a launch nothing. Absent while this machine is not busy. Only a
 * machine in `holders` (it has this project) is named, because a launch to a
 * named machine is refused there, never moved, when the project is missing.
 */
export const busyMachineNote = <E>(
  remote: BusyNoteSource<E>,
  holders: ReadonlySet<string>,
  /** Labels of machines this launch just tried and could not use. */
  unusable: ReadonlyArray<string> = [],
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (remote.localMachineFacts === undefined) return undefined;
    const load = (yield* remote.localMachineFacts).load;
    if (load?.busy !== true || load.busyReasons.length === 0) return undefined;
    const listed = yield* remote.listMachines({ projectId: undefined, probe: false });
    // A machine with no other machine to move work to has nothing to act on.
    if (listed.machines.length === 0) return undefined;
    const cached =
      remote.cachedMachineFacts === undefined
        ? new Map<string, { readonly load?: OrchestratorMcpMachineLoad | undefined }>()
        : yield* remote.cachedMachineFacts;
    const free = listed.machines
      .filter(
        (machine) =>
          ALLOWS_WORKERS.has(machine.status) &&
          holders.has(machine.environmentId) &&
          !unusable.includes(machine.label) &&
          cached.get(machine.environmentId)?.load?.busy === false,
      )
      .map((machine) => machine.label);
    return formatBusyMachineNote({
      label: listed.local.label,
      busyReasons: load.busyReasons,
      free,
    });
  }).pipe(Effect.catchCause(() => Effect.succeed(undefined)));
