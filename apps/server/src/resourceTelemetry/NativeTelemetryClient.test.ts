import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import type { HostPowerSnapshot } from "@specweave-studio/contracts";
import { RESOURCE_MONITOR_PROTOCOL_VERSION } from "@specweave-studio/contracts";
import { afterAll, describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ResourceMonitorBinary from "./ResourceMonitorBinary.ts";
import {
  NativeTelemetryClient,
  layer as nativeTelemetryClientLayer,
  canCommandNativeTelemetrySidecar,
  canRequestNativeTelemetryRetry,
  commitCollectionControlUpdate,
  resolveNativeSampleIntervalMs,
  synchronizeCollectionControlOnStart,
} from "./NativeTelemetryClient.ts";

const basePower: HostPowerSnapshot = {
  source: "electron-main",
  idle: "false",
  idleSeconds: 0,
  locked: "false",
  suspended: false,
  onBattery: "false",
  lowPowerMode: "false",
  thermalState: "nominal",
  stale: false,
  updatedAt: DateTime.makeUnsafe("2026-06-17T12:00:00.000Z"),
};

describe("resolveNativeSampleIntervalMs", () => {
  it("keeps a recovery cadence while suspended and backs off under host constraints", () => {
    expect(resolveNativeSampleIntervalMs({ ...basePower, suspended: true }, 1)).toBe(15_000);
    expect(resolveNativeSampleIntervalMs({ ...basePower, locked: "true" }, 1)).toBe(15_000);
    expect(resolveNativeSampleIntervalMs({ ...basePower, lowPowerMode: "true" }, 1)).toBe(15_000);
    expect(resolveNativeSampleIntervalMs({ ...basePower, thermalState: "critical" }, 1)).toBe(
      15_000,
    );
    expect(resolveNativeSampleIntervalMs({ ...basePower, onBattery: "true" }, 1)).toBe(5_000);
  });

  it("slows background telemetry and serves live diagnostics at 1Hz", () => {
    const unknown: HostPowerSnapshot = {
      ...basePower,
      source: "unknown",
      stale: true,
    };
    expect(resolveNativeSampleIntervalMs(unknown, 0)).toBe(5_000);
    expect(resolveNativeSampleIntervalMs(unknown, 1)).toBe(1_000);
    expect(
      resolveNativeSampleIntervalMs(
        { ...basePower, stale: true, locked: "true", suspended: true },
        0,
      ),
    ).toBe(5_000);
    expect(resolveNativeSampleIntervalMs(basePower, 0)).toBe(5_000);
    expect(resolveNativeSampleIntervalMs(basePower, 1)).toBe(1_000);
  });
});

describe("canRequestNativeTelemetryRetry", () => {
  it("only accepts retry while the supervisor is waiting without a live sidecar", () => {
    expect(canRequestNativeTelemetryRetry("degraded", false)).toBe(true);
    expect(canRequestNativeTelemetryRetry("unavailable", false)).toBe(true);
    expect(canRequestNativeTelemetryRetry("degraded", true)).toBe(false);
    expect(canRequestNativeTelemetryRetry("healthy", false)).toBe(false);
    expect(canRequestNativeTelemetryRetry("starting", false)).toBe(false);
  });
});

describe("canCommandNativeTelemetrySidecar", () => {
  it("keeps on-demand recovery commands available while a live sidecar is degraded", () => {
    expect(canCommandNativeTelemetrySidecar("healthy", true)).toBe(true);
    expect(canCommandNativeTelemetrySidecar("degraded", true)).toBe(true);
    expect(canCommandNativeTelemetrySidecar("unavailable", true)).toBe(false);
    expect(canCommandNativeTelemetrySidecar("degraded", false)).toBe(false);
  });
});

describe("commitCollectionControlUpdate", () => {
  it.effect("retains desired demand and retries unapplied sidecar state", () =>
    Effect.gen(function* () {
      const initial = {
        hostPower: basePower,
        liveSubscriberCount: 0,
        sampleIntervalMs: 5_000,
      };
      const desired = yield* Ref.make(initial);
      const applied = yield* Ref.make(initial);
      const failure = new Error("sidecar write failed");
      const receivedStates: Array<readonly [number, number]> = [];

      const received = yield* commitCollectionControlUpdate(
        desired,
        applied,
        (current) => ({
          ...current,
          liveSubscriberCount: 1,
          sampleIntervalMs: 1_000,
        }),
        (previous, next) => {
          receivedStates.push([previous.sampleIntervalMs, next.sampleIntervalMs]);
          return Effect.fail(failure);
        },
      ).pipe(Effect.flip);

      expect(received).toBe(failure);
      expect(yield* Ref.get(desired)).toEqual({
        ...initial,
        liveSubscriberCount: 1,
        sampleIntervalMs: 1_000,
      });
      expect(yield* Ref.get(applied)).toEqual(initial);

      yield* commitCollectionControlUpdate(
        desired,
        applied,
        (current) => current,
        (previous, next) => {
          receivedStates.push([previous.sampleIntervalMs, next.sampleIntervalMs]);
          return Effect.void;
        },
      );
      expect(receivedStates).toEqual([
        [5_000, 1_000],
        [5_000, 1_000],
      ]);
      expect(yield* Ref.get(applied)).toEqual(yield* Ref.get(desired));
    }),
  );

  it.effect("serializes startup synchronization with runtime control updates", () =>
    Effect.gen(function* () {
      const initial = {
        hostPower: basePower,
        liveSubscriberCount: 0,
        sampleIntervalMs: 5_000,
      };
      const desired = yield* Ref.make(initial);
      const applied = yield* Ref.make(initial);
      const ready = yield* Ref.make(false);
      const mutex = yield* Semaphore.make(1);
      const startupApplying = yield* Deferred.make<void>();
      const releaseStartup = yield* Deferred.make<void>();
      const appliedIntervals: Array<number> = [];

      const startupFiber = yield* synchronizeCollectionControlOnStart(
        mutex,
        desired,
        applied,
        (control) =>
          Effect.sync(() => {
            appliedIntervals.push(control.sampleIntervalMs);
          }).pipe(
            Effect.andThen(Deferred.succeed(startupApplying, undefined)),
            Effect.andThen(Deferred.await(releaseStartup)),
            Effect.asVoid,
          ),
        Ref.set(ready, true),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(startupApplying);

      const updateFiber = yield* mutex
        .withPermits(1)(
          commitCollectionControlUpdate(
            desired,
            applied,
            (current) => ({
              ...current,
              liveSubscriberCount: 1,
              sampleIntervalMs: 1_000,
            }),
            (_previous, next) =>
              Effect.gen(function* () {
                expect(yield* Ref.get(ready)).toBe(true);
                appliedIntervals.push(next.sampleIntervalMs);
              }),
          ),
        )
        .pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(yield* Ref.get(desired)).toEqual(initial);

      yield* Deferred.succeed(releaseStartup, undefined);
      yield* Fiber.join(startupFiber);
      yield* Fiber.join(updateFiber);

      expect(appliedIntervals).toEqual([5_000, 1_000]);
      expect(yield* Ref.get(applied)).toEqual(yield* Ref.get(desired));
    }),
  );
});

// A stand-in sidecar: a node script that speaks the NDJSON protocol on stdio.
// It answers machineSample with a machineSnapshot on `replyVersion`, so the
// real client is exercised end to end over a child process.
const fakeSidecarDir = NodeFS.mkdtempSync(
  NodePath.join(NodeOS.tmpdir(), "native-telemetry-fake-sidecar-"),
);
afterAll(() => NodeFS.rmSync(fakeSidecarDir, { recursive: true, force: true }));

function writeFakeSidecar(name: string, replyVersion: number): string {
  const path = NodePath.join(fakeSidecarDir, name);
  const hello = {
    version: RESOURCE_MONITOR_PROTOCOL_VERSION,
    type: "hello",
    sidecarVersion: "0.0.0-test",
    sidecarPid: 4242,
    platform: "darwin",
    arch: "arm64",
    capabilities: {
      cumulativeCpuTime: true,
      currentCpuPercent: true,
      residentMemory: true,
      virtualMemory: true,
      ioBytes: true,
      processStartTime: true,
      processTree: true,
    },
  };
  NodeFS.writeFileSync(
    path,
    `#!${process.execPath}
const hello = ${JSON.stringify(hello)};
const write = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
write(hello);
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const command = JSON.parse(line);
  if (command.type !== "machineSample") return;
  write({
    version: ${replyVersion},
    type: "machineSnapshot",
    requestId: command.requestId,
    sampledAtUnixMs: 1765960000000,
    collectionDurationMicros: 3700,
    memoryMetric: "footprint",
    host: { cpuCount: 18, cpuUtilization: null, totalMemoryBytes: 137438953472, availableMemoryBytes: 1073741824 },
    unreadableProcessCount: 1,
    processes: [
      { pid: 1, ppid: 0, startTimeMs: 1765900000000, name: "launchd", readable: false, cpuTimeMs: 0, childCpuTimeMs: 0, memoryBytes: 0, uid: 0, meta: { exePath: "/sbin/launchd" } },
      { pid: 900, ppid: 1, startTimeMs: 1765950000123, name: "zsh", readable: true, cpuTimeMs: 1500, childCpuTimeMs: 4200, memoryBytes: 5242880, uid: 501,
        meta: { exePath: "/bin/zsh", command: "-zsh", cwd: "/tmp/worktree", threadId: "thread-1", responsiblePid: 900 } },
      { pid: 901, ppid: 900, startTimeMs: 1765950000456, name: "node", readable: true, cpuTimeMs: 20, childCpuTimeMs: 0, memoryBytes: 1048576, uid: 501 },
    ],
  });
});
`,
  );
  NodeFS.chmodSync(path, 0o755);
  return path;
}

const clientWithSidecar = (path: string) =>
  nativeTelemetryClientLayer.pipe(
    Layer.provide(
      Layer.succeed(ResourceMonitorBinary.ResourceMonitorBinary, {
        resolve: Effect.succeed(path),
      }),
    ),
    Layer.provide(ServerConfig.layerTest(fakeSidecarDir, { prefix: "native-telemetry-test-" })),
    Layer.provide(NodeServices.layer),
  );

const awaitHealthy = Effect.gen(function* () {
  const client = yield* NativeTelemetryClient;
  const { latest, changes } = yield* client.subscribeHealth;
  if (latest.status === "healthy") return;
  yield* changes.pipe(
    Stream.filter((health) => health.status === "healthy"),
    Stream.take(1),
    Stream.runDrain,
  );
});

describe("NativeTelemetryClient.machineSample", () => {
  // AC-01, AC-06: one request returns every row, readable or not, with host
  // totals and first-sight meta. Live streaming is never turned on here.
  it.effect("returns the whole-machine snapshot answering its own request", () =>
    Effect.gen(function* () {
      yield* awaitHealthy;
      const client = yield* NativeTelemetryClient;
      const snapshot = yield* client.machineSample;

      expect(snapshot.type).toBe("machineSnapshot");
      expect(snapshot.memoryMetric).toBe("footprint");
      expect(snapshot.host.cpuUtilization).toBeNull();
      expect(snapshot.unreadableProcessCount).toBe(1);
      expect(snapshot.processes.map((row) => [row.pid, row.readable])).toEqual([
        [1, false],
        [900, true],
        [901, true],
      ]);
      expect(snapshot.processes[1]).toMatchObject({
        childCpuTimeMs: 4200,
        meta: { cwd: "/tmp/worktree", threadId: "thread-1", responsiblePid: 900 },
      });
      expect(snapshot.processes[2]?.meta).toBeUndefined();

      const second = yield* client.machineSample;
      expect(second.requestId).not.toBe(snapshot.requestId);
    }).pipe(Effect.scoped, Effect.provide(clientWithSidecar(writeFakeSidecar("sidecar-v4", 4)))),
  );

  // AC-01: a sidecar on another protocol fails the request with the version
  // error instead of a decode failure.
  it.effect("fails with a protocol mismatch when the reply is protocol 3", () =>
    Effect.gen(function* () {
      yield* awaitHealthy;
      const client = yield* NativeTelemetryClient;
      const error = yield* client.machineSample.pipe(Effect.flip);

      expect(error._tag).toBe("NativeTelemetryProtocolMismatch");
      expect(error.message).toBe(
        "Resource monitor protocol 3 is incompatible with expected protocol 4.",
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(clientWithSidecar(writeFakeSidecar("sidecar-v3-reply", 3))),
    ),
  );
});
