/**
 * Whole-machine CPU and memory by owner for the top-bar pill and the Overview leaderboard
 * (increment 1904, AC-02, AC-03, AC-05, AC-06, AC-08).
 *
 * Lease-driven: while at least one client holds `subscribe`, one fiber asks the sidecar for a
 * `machineSample` every 5 s (summary only), every 2 s while a full leaderboard is open, and
 * every 15 s while the host is locked, suspended, in low power or thermally constrained. With
 * no subscriber nothing samples. Everything stays in memory; nothing is written to disk.
 *
 * This service is the only caller of `machineSample`: the sidecar's host utilisation covers
 * the time since its previous machine sample, so a second caller would skew both.
 */
import * as NodeOS from "node:os";

import {
  type MachineResourceDisk,
  type MachineResourcesFrame,
  type MachineResourceSnapshot,
  type MachineResourcesSubscribeInput,
  type ResourceMonitorMachineSnapshotEvent,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import type { PreviewRoot } from "../preview/PreviewProcessOwners.ts";
import * as PreviewProcessOwners from "../preview/PreviewProcessOwners.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as DesktopTelemetryReceiver from "./DesktopTelemetryReceiver.ts";
import { readDiskSpace } from "./DiskSpace.ts";
import {
  advanceMachineResources,
  emptyMachineResourcesState,
  frameFor,
  memoryMetricFor,
  type MachineResourcesModel,
  type MachineResourcesReading,
  type MachineResourcesState,
  type NamedSystemProcess,
  parsePsOutput,
  sharedPreviewOwnerId,
} from "./MachineResourceModel.ts";
import * as NativeTelemetryClient from "./NativeTelemetryClient.ts";
import * as ProcessOwners from "./ProcessOwners.ts";
import * as ThreadOwnerIndex from "./ThreadOwnerIndex.ts";

const MACHINE_RESOURCES_SUMMARY_INTERVAL_MS = 5_000;
const MACHINE_RESOURCES_FULL_INTERVAL_MS = 2_000;
const MACHINE_RESOURCES_CONSTRAINED_INTERVAL_MS = 15_000;
/** A lease's first sample only sets the baseline; the second follows after this. */
const MACHINE_RESOURCES_PRIME_DELAY_MS = 1_000;
/** `ps` names other users' processes at most this often, and only while a leaderboard is open. */
const MACHINE_RESOURCES_PS_INTERVAL_MS = 10_000;
const MACHINE_RESOURCES_DISK_INTERVAL_MS = 30_000;
/** A stalled network volume must not hold up CPU and memory. */
const DISK_READ_TIMEOUT = Duration.seconds(2);
/** A `ps` reading older than this is no longer attached. */
const PS_READING_MAX_AGE_MS = 30_000;
const PS_TIMEOUT = Duration.seconds(5);
const PREVIEW_ROOTS_TIMEOUT = Duration.seconds(2);

export const UNAVAILABLE_SETTING_REASON = "Machine resources are turned off in Settings.";

/** Persi's own processes. The server is this process; tests stand in other pids. */
export const PersiProcessPins = Context.Reference<{
  readonly serverPid: number;
  /** Overrides the desktop app's main pid, which otherwise comes from its telemetry. */
  readonly electronMainPid?: number;
}>("specweave-studio/resourceTelemetry/MachineResources/PersiProcessPins", {
  defaultValue: () => ({ serverPid: process.pid }),
});

export class MachineResources extends Context.Service<
  MachineResources,
  {
    /** Frames while the stream is held: `{summary}` for "summary", `{snapshot}` for "full". */
    readonly subscribe: (
      input: MachineResourcesSubscribeInput,
    ) => Stream.Stream<MachineResourcesFrame>;
    /** Freshly sample and reconcile registered roots before an action. */
    readonly current: Effect.Effect<MachineResourcesModel | undefined>;
  }
>()("specweave-studio/resourceTelemetry/MachineResources") {}

interface Leases {
  summary: number;
  full: number;
}

/** The poll interval for the current leases and host power. */
function machineResourcesIntervalMs(input: {
  readonly fullSubscribers: number;
  readonly constrained: boolean;
}): number {
  if (input.constrained) return MACHINE_RESOURCES_CONSTRAINED_INTERVAL_MS;
  return input.fullSubscribers > 0
    ? MACHINE_RESOURCES_FULL_INTERVAL_MS
    : MACHINE_RESOURCES_SUMMARY_INTERVAL_MS;
}

const plainSidecarReason = (error: { readonly _tag: string }) =>
  error._tag === "NativeTelemetryProtocolMismatch"
    ? "The resource monitor is from another version of Persi. Restart the app."
    : error._tag === "NativeTelemetryRequestTimedOut"
      ? "The resource monitor did not answer in time."
      : "The resource monitor is not running on this machine.";

/** Registry roots for the preview browsers: one thread, a shared owner, or Persi. */
function previewRegistryRoots(
  roots: ReadonlyArray<PreviewRoot>,
): ReadonlyArray<ProcessOwners.ProcessOwnerRootInput> {
  return roots.flatMap((root): ReadonlyArray<ProcessOwners.ProcessOwnerRootInput> => {
    if (root.rootPid === undefined) return [];
    const key = `preview:${root.rootPid}`;
    switch (root.owner._tag) {
      case "thread":
        return [
          {
            key,
            pid: root.rootPid,
            owner: { kind: "thread", threadId: root.owner.threadId, role: "preview-browser" },
          },
        ];
      case "shared":
        return [
          {
            key,
            pid: root.rootPid,
            owner: {
              kind: "shared-preview",
              ownerId: sharedPreviewOwnerId(root.rootPid),
              threadIds: root.owner.threadIds,
              role: "preview-browser",
            },
          },
        ];
      case "persi":
        return [
          {
            key,
            pid: root.rootPid,
            owner: { kind: "persi", role: "preview-browser", detail: "Preview browser" },
          },
        ];
    }
  });
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const client = yield* NativeTelemetryClient.NativeTelemetryClient;
  const desktop = yield* DesktopTelemetryReceiver.DesktopTelemetryReceiver;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* ProcessOwners.ProcessOwnerRegistry;
  const threadIndex = yield* ThreadOwnerIndex.ThreadOwnerIndex;
  const preview = yield* PreviewProcessOwners.PreviewProcessOwners;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcessPlatform;
  const pins = yield* PersiProcessPins;
  const serviceScope = yield* Effect.scope;
  // The disk that holds Persi's data and worktrees; the home folder when no data folder is set.
  const diskPath = Option.match(yield* Effect.serviceOption(ServerConfig.ServerConfig), {
    onNone: () => NodeOS.homedir(),
    onSome: (config) => config.stateDir,
  });

  const readings = yield* PubSub.sliding<MachineResourcesReading>(4);
  const leaseLock = yield* Semaphore.make(1);
  const sampleLock = yield* Semaphore.make(1);
  const leases: Leases = { summary: 0, full: 0 };
  let poller: Fiber.Fiber<unknown> | undefined;

  // Sample state: reset when the last lease ends or the sidecar restarts.
  let accounting: MachineResourcesState = emptyMachineResourcesState;
  // One meta cache for the sidecar's lifetime (it sends meta once per process).
  let metaCache: ProcessOwners.ProcessMetaCache = new Map();
  let sidecarPid: number | undefined;
  let latest: MachineResourcesReading | undefined;
  let psReading: { readonly atMs: number; readonly rows: ReadonlyMap<number, NamedSystemProcess> } =
    { atMs: 0, rows: new Map() };
  let psStartedAtMs = Number.NEGATIVE_INFINITY;
  let psRunning = false;
  let diskReading: { readonly atMs: number; readonly disk: MachineResourceDisk | undefined } = {
    atMs: Number.NEGATIVE_INFINITY,
    disk: undefined,
  };

  /**
   * The last capacity reading. A new one is taken in the background every 30 s (free space
   * moves slowly next to CPU), so a slow volume never delays a CPU and memory sample.
   */
  let diskRunning = false;
  const diskSpace = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    if (!diskRunning && nowMs - diskReading.atMs >= MACHINE_RESOURCES_DISK_INTERVAL_MS) {
      diskRunning = true;
      diskReading = { ...diskReading, atMs: nowMs };
      // The next reading waits for this call itself to settle, not for the timeout: a stalled
      // volume then holds one worker thread, never one more every 30 s.
      yield* Effect.promise(() =>
        readDiskSpace(diskPath).finally(() => {
          diskRunning = false;
        }),
      ).pipe(
        Effect.timeoutOption(DISK_READ_TIMEOUT),
        Effect.map((disk) => {
          diskReading = { atMs: nowMs, disk: Option.getOrUndefined(disk) };
        }),
        Effect.forkIn(serviceScope),
      );
    }
    return diskReading.disk;
  });

  const constrained = desktop.latest.pipe(
    Effect.map(
      Option.match({
        onNone: () => false,
        onSome: (snapshot) =>
          NativeTelemetryClient.resolveNativeSampleIntervalMs(snapshot.power, 1) >=
          MACHINE_RESOURCES_CONSTRAINED_INTERVAL_MS,
      }),
    ),
  );
  const intervalMs = constrained.pipe(
    Effect.map((isConstrained) =>
      machineResourcesIntervalMs({ fullSubscribers: leases.full, constrained: isConstrained }),
    ),
  );

  // Keep the mix at the peak of each minute, not the sum of unrelated per-owner peaks.
  // Missing minutes stay missing when no window is watching. No timer or durable storage.
  type Minute = NonNullable<MachineResourceSnapshot["history"]>[number];
  const history = new Map<number, Minute>();
  const record = (model: MachineResourcesModel) => {
    const minute = Math.floor(model.readAtMs / 60000);
    for (const key of history.keys()) if (key <= minute - 60 || key > minute) history.delete(key);
    const previous = history.get(minute);
    const { byKind, cpuCount, memoryUsedBytes } = model.totals;
    const peak = (
      field: "cpuCores" | "memoryBytes",
      prior: Minute["cpu"] | undefined,
      limit: number,
    ): Minute["cpu"] => {
      const tasks = byKind.thread[field];
      const app = byKind.persi[field];
      const other = byKind.app[field] + byKind.system[field];
      const total = tasks + app + other;
      if (prior && prior[0] + prior[1] + prior[2] >= Math.min(total, limit)) return prior;
      const factor = total > limit ? limit / total : 1;
      return [tasks * factor, app * factor, other * factor];
    };
    history.set(minute, {
      minute,
      cpu: peak("cpuCores", previous?.cpu, cpuCount),
      memory: peak("memoryBytes", previous?.memory, memoryUsedBytes),
    });
  };

  const publish = (reading: MachineResourcesReading) =>
    Effect.suspend(() => {
      if (reading.status === "ok" && reading.model.hasInterval) record(reading.model);
      latest = reading;
      return PubSub.publish(readings, reading);
    });

  const unavailable = (reason: string) =>
    Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      accounting = emptyMachineResourcesState;
      return {
        status: "unavailable",
        reason,
        readAtMs: nowMs,
        intervalMs: yield* intervalMs,
        memoryMetric: memoryMetricFor(platform),
      } satisfies MachineResourcesReading;
    });

  /** One `ps` call for other users' processes, in the background; never part of the totals. */
  const namedSystemProcesses = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const wanted = leases.full > 0 && (platform === "darwin" || platform === "linux");
    if (wanted && !psRunning && nowMs - psStartedAtMs >= MACHINE_RESOURCES_PS_INTERVAL_MS) {
      psRunning = true;
      psStartedAtMs = nowMs;
      yield* processRunner
        .run({
          command: "ps",
          args: ["-axo", "pid=,pcpu=,rss=,comm="],
          env: { LC_ALL: "C" },
          timeout: PS_TIMEOUT,
          maxOutputBytes: 4 * 1024 * 1024,
          outputMode: "truncate",
        })
        .pipe(
          Effect.flatMap((output) =>
            Clock.currentTimeMillis.pipe(
              Effect.map((atMs) => {
                psReading = { atMs, rows: parsePsOutput(output.stdout) };
              }),
            ),
          ),
          Effect.catchCause((cause) =>
            Effect.logDebug("Could not name other users' processes with ps.", { cause }),
          ),
          Effect.ensuring(Effect.sync(() => (psRunning = false))),
          Effect.forkIn(serviceScope),
        );
    }
    return wanted && nowMs - psReading.atMs <= PS_READING_MAX_AGE_MS ? psReading.rows : undefined;
  });

  /** One sample through the whole pipeline. Callers hold `sampleLock`. */
  const step = Effect.gen(function* () {
    const enabled = yield* settings.getSettings.pipe(
      Effect.map((current) => current.machineResourcesEnabled),
      Effect.orElseSucceed(() => true),
    );
    if (!enabled) return yield* unavailable(UNAVAILABLE_SETTING_REASON);

    const health = yield* client.health;
    const currentSidecarPid = Option.getOrUndefined(
      Option.map(health.hello, (hello) => hello.sidecarPid),
    );
    if (currentSidecarPid !== sidecarPid) {
      // A new sidecar sends meta again and starts its host baseline over.
      sidecarPid = currentSidecarPid;
      metaCache = new Map();
      accounting = emptyMachineResourcesState;
    }

    const sampled = yield* Effect.result(client.machineSample);
    if (Result.isFailure(sampled)) return yield* unavailable(plainSidecarReason(sampled.failure));
    const raw: ResourceMonitorMachineSnapshotEvent = sampled.success;
    const rowsByPid = ProcessOwners.mergeProcessMeta(metaCache, raw.processes);
    metaCache = rowsByPid;
    // The native timestamp is taken at the end of collection. A PTY registered after
    // enumeration started can be absent from this table even though it is still alive.
    const startedAtMs = raw.sampledAtUnixMs - Math.ceil(raw.collectionDurationMicros / 1_000);
    yield* registry.reconcile(rowsByPid, startedAtMs - 1);

    const previewRoots = yield* preview.previewRoots.pipe(
      Effect.timeoutOption(PREVIEW_ROOTS_TIMEOUT),
      Effect.map(Option.getOrElse((): ReadonlyArray<PreviewRoot> => [])),
      Effect.catchCause(() => Effect.succeed([] as ReadonlyArray<PreviewRoot>)),
    );
    yield* registry.setPreviewRoots(previewRegistryRoots(previewRoots));
    yield* threadIndex.refresh;
    const threads = yield* threadIndex.get;
    const roots = yield* registry.roots;
    const electronMainPid =
      pins.electronMainPid ??
      Option.getOrUndefined(Option.map(yield* desktop.latest, (snapshot) => snapshot.electronPid));
    const namedSystem = yield* namedSystemProcesses;
    const disk = yield* diskSpace;

    const next = advanceMachineResources(
      accounting,
      { ...raw, processes: Array.from(rowsByPid.values()) },
      {
        roots,
        threads,
        persi: {
          serverPid: pins.serverPid,
          ...(electronMainPid === undefined ? {} : { electronMainPid }),
          ...(currentSidecarPid === undefined ? {} : { sidecarPid: currentSidecarPid }),
        },
        previewRoots,
        platform,
        intervalMs: yield* intervalMs,
        ...(namedSystem === undefined ? {} : { namedSystem }),
        ...(disk === undefined ? {} : { disk }),
      },
      rowsByPid,
    );
    accounting = next.state;
    return { status: "ok", model: next.model } satisfies MachineResourcesReading;
  });

  // Recover inside the loop so a bad reading cannot strand an existing subscription.
  // Interrupting the last lease still cancels the fiber.
  const sample = sampleLock.withPermits(1)(
    step.pipe(
      Effect.catchDefect(() =>
        Effect.logWarning("Machine resource sampling failed.").pipe(
          Effect.andThen(
            unavailable("This machine's resources could not be read. Retrying shortly."),
          ),
        ),
      ),
    ),
  );
  const sampleAndPublish = sample.pipe(Effect.flatMap(publish));

  const pollLoop = Effect.gen(function* () {
    // The first sample of a lease sets the baseline; the next one, a second later, has CPU.
    const first = yield* sample;
    if (first.status === "ok" && !first.model.hasInterval) {
      yield* Effect.sleep(Duration.millis(MACHINE_RESOURCES_PRIME_DELAY_MS));
      yield* sampleAndPublish;
    } else {
      yield* publish(first);
    }
    while (true) {
      yield* Effect.sleep(Duration.millis(yield* intervalMs));
      yield* sampleAndPublish;
    }
  });

  const acquire = (detail: MachineResourcesSubscribeInput["detail"]) =>
    leaseLock.withPermits(1)(
      Effect.gen(function* () {
        leases[detail] += 1;
        if (poller === undefined) {
          poller = yield* pollLoop.pipe(
            // Power-state reads and publication run outside the sample lock. If either
            // fails, back off before restarting on this lease. Never restart on interrupt.
            Effect.catchDefect(() =>
              Effect.logWarning("Restarting machine resource sampling.").pipe(
                Effect.andThen(
                  Effect.sleep(Duration.millis(MACHINE_RESOURCES_SUMMARY_INTERVAL_MS)),
                ),
              ),
            ),
            Effect.forever,
            Effect.forkIn(serviceScope),
          );
        }
      }),
    );

  const release = (detail: MachineResourcesSubscribeInput["detail"]) =>
    leaseLock.withPermits(1)(
      Effect.gen(function* () {
        leases[detail] = Math.max(0, leases[detail] - 1);
        if (leases.summary + leases.full > 0 || poller === undefined) return;
        const stopping = poller;
        poller = undefined;
        yield* Fiber.interrupt(stopping);
        // A later lease starts from a fresh baseline, not one from before the gap.
        accounting = emptyMachineResourcesState;
        latest = undefined;
      }),
    );

  const subscribe: MachineResources["Service"]["subscribe"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        yield* Effect.acquireRelease(acquire(input.detail), () => release(input.detail));
        const subscription = yield* PubSub.subscribe(readings);
        const initial = latest;
        const changes = Stream.fromSubscription(subscription);
        return (
          initial === undefined ? changes : Stream.concat(Stream.make(initial), changes)
        ).pipe(
          Stream.map((reading) => {
            const frame = frameFor(input.detail, reading);
            return "snapshot" in frame && reading.status === "ok"
              ? { snapshot: { ...frame.snapshot, history: [...history.values()] } }
              : frame;
          }),
        );
      }),
    );

  const current: MachineResources["Service"]["current"] = Effect.gen(function* () {
    // Even an active lease can describe a previous process during confirmation.
    const reading = yield* sample;
    if (poller === undefined) accounting = emptyMachineResourcesState;
    return reading.status === "ok" ? reading.model : undefined;
  });

  return MachineResources.of({ subscribe, current });
});

export const layer = Layer.effect(MachineResources, make);
