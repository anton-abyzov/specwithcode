// @effect-diagnostics-next-line nodeBuiltinImport:off - temp dir fixture for profile cache persistence tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - temp dir path construction for test fixtures.
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import {
  OrchestratorMcpMachineHardware,
  OrchestratorMcpMachineLoadSample,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { DiskSpaceMonitor } from "../observability/DiskSpaceMonitor.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import {
  deleteFleetMachineProfile,
  readFleetMachineProfiles,
  sameHardwareSpecs,
  writeFleetMachineProfile,
} from "./fleetMachineProfiles.ts";
import {
  evaluateMachineLoad,
  isLoadFresh,
  LOAD_FRESHNESS_MS,
  maxActiveRunsForCores,
} from "./machineLoadPolicy.ts";
import { thisMachineHardware } from "./thisMachineHardware.ts";
import {
  invalidateThisMachineLoadCache,
  readThisMachineRunLoadMarker,
  recordThisMachineRunVisible,
  resetThisMachineLoadCacheForTest,
  thisMachineLoadSample,
} from "./thisMachineLoad.ts";

const decodeHardware = Schema.decodeUnknownSync(OrchestratorMcpMachineHardware);
const decodeLoadSample = Schema.decodeUnknownSync(OrchestratorMcpMachineLoadSample);

const sample = (
  overrides: Partial<OrchestratorMcpMachineLoadSample> = {},
): OrchestratorMcpMachineLoadSample => ({
  observedAt: "2026-12-03T10:00:00.000Z",
  activeRuns: 0,
  ...overrides,
});

describe("machineLoadPolicy", () => {
  it("computes active run caps clamped to [4, 12] from core count", () => {
    expect(maxActiveRunsForCores(undefined)).toBe(4);
    expect(maxActiveRunsForCores(0)).toBe(4);
    expect(maxActiveRunsForCores(4)).toBe(4);
    expect(maxActiveRunsForCores(8)).toBe(6);
    expect(maxActiveRunsForCores(10)).toBe(7);
    expect(maxActiveRunsForCores(14)).toBe(10);
    expect(maxActiveRunsForCores(16)).toBe(12);
    expect(maxActiveRunsForCores(32)).toBe(12);
  });

  it("treats a healthy machine as not busy even with high memoryUsedRatio or short cpuUtilization spike", () => {
    const result = evaluateMachineLoad(
      sample({
        cpuUtilization: 0.96,
        load5mPerCore: 0.42,
        memoryAvailableGiB: 8.5,
        memoryUsedRatio: 0.94,
        diskFreeGiB: 45,
        activeRuns: 2,
      }),
      { cpuCores: 10, memoryGiB: 32 },
    );

    expect(result.busy).toBe(false);
    expect(result.busyReasons).toEqual([]);
  });

  it("marks low disk below 5 GB free as busy including unrounded boundary values", () => {
    const ok = evaluateMachineLoad(sample({ diskFreeGiB: 5.0 }), { cpuCores: 8 });
    const low = evaluateMachineLoad(sample({ diskFreeGiB: 4.9 }), { cpuCores: 8 });
    const nearBoundary = evaluateMachineLoad(sample({ diskFreeGiB: 4.96 }), { cpuCores: 8 });

    expect(ok.busy).toBe(false);
    expect(low.busy).toBe(true);
    expect(low.busyReasons).toEqual(["low disk (4.9 GB free)"]);
    expect(nearBoundary.busy).toBe(true);
  });

  it("marks low available memory using max(2 GB, 5% of total RAM)", () => {
    // 16 GB machine: threshold is 2 GB
    expect(
      evaluateMachineLoad(sample({ memoryAvailableGiB: 2.1 }), { cpuCores: 8, memoryGiB: 16 }).busy,
    ).toBe(false);
    expect(
      evaluateMachineLoad(sample({ memoryAvailableGiB: 1.96 }), { cpuCores: 8, memoryGiB: 16 })
        .busy,
    ).toBe(true);
    expect(
      evaluateMachineLoad(sample({ memoryAvailableGiB: 1.8 }), { cpuCores: 8, memoryGiB: 16 })
        .busyReasons,
    ).toEqual(["low memory (1.8 GB free)"]);

    // 64 GB machine: 5% is 3.2 GB
    expect(
      evaluateMachineLoad(sample({ memoryAvailableGiB: 3.1 }), { cpuCores: 14, memoryGiB: 64 })
        .busyReasons,
    ).toEqual(["low memory (3.1 GB free)"]);

    // Unrounded total RAM preserves the exact 5% threshold rather than shifting it via rounding.
    // 63.4 GiB * 0.05 = 3.17 GiB (whereas rounding to 63 GiB would drop threshold to 3.15 GiB).
    expect(
      evaluateMachineLoad(sample({ memoryAvailableGiB: 3.16 }), { cpuCores: 14, memoryGiB: 63.4 })
        .busy,
    ).toBe(true);
  });

  it("marks sustained 5m CPU load >= 0.85/core as busy and stays neutral when load5mPerCore is omitted (Windows)", () => {
    const under = evaluateMachineLoad(sample({ load5mPerCore: 0.846 }), { cpuCores: 10 });
    const busy = evaluateMachineLoad(sample({ load5mPerCore: 0.85 }), { cpuCores: 10 });
    const win = evaluateMachineLoad(sample({ activeRuns: 1 }), { cpuCores: 10 });

    expect(under.busy).toBe(false);
    expect(busy.busy).toBe(true);
    expect(busy.busyReasons).toEqual(["high CPU load (0.85/core)"]);
    expect(win.busy).toBe(false);
    expect("load5mPerCore" in win).toBe(false);
  });

  it("adds burst extraActiveRuns to activeRuns when checking concurrency capacity", () => {
    const under = evaluateMachineLoad(sample({ activeRuns: 4 }), {
      cpuCores: 8,
      extraActiveRuns: 1,
    });
    const atCap = evaluateMachineLoad(sample({ activeRuns: 4 }), {
      cpuCores: 8,
      extraActiveRuns: 2,
    });

    expect(under.busy).toBe(false);
    expect(under.activeRuns).toBe(5);
    expect(atCap.busy).toBe(true);
    expect(atCap.activeRuns).toBe(6);
    expect(atCap.busyReasons).toEqual(["6/6 active runs"]);
  });

  it("checks load freshness strictly against the 120s TTL", () => {
    const now = 1_000_000;
    expect(isLoadFresh(now - LOAD_FRESHNESS_MS, now)).toBe(true);
    expect(isLoadFresh(now - LOAD_FRESHNESS_MS - 1, now)).toBe(false);
  });
});

describe("fleetMachineProfiles", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
  });

  const makeHardware = (
    overrides: Partial<OrchestratorMcpMachineHardware> = {},
  ): OrchestratorMcpMachineHardware => ({
    cpuCores: 10,
    memoryGiB: 32,
    arch: "arm64",
    cpuModel: "Apple M4",
    machineKind: "mac-mini",
    observedAt: "2026-12-03T10:00:00.000Z",
    ...overrides,
  });

  it("persists profiles by environmentId, skips redundant writes when unchanged, and deletes on removal", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "fleet-profiles-"));
    dirs.push(dir);

    const hw1 = makeHardware();
    expect(await writeFleetMachineProfile(dir, "env-m4", hw1)).toBe(true);

    // Same hardware with newer observedAt should not rewrite the file.
    const hw1Later = makeHardware({ observedAt: "2026-12-03T10:05:00.000Z" });
    expect(sameHardwareSpecs(hw1, hw1Later)).toBe(true);
    expect(await writeFleetMachineProfile(dir, "env-m4", hw1Later)).toBe(false);

    // Changed memory triggers a write.
    const hw2 = makeHardware({ memoryGiB: 64 });
    expect(await writeFleetMachineProfile(dir, "env-m4", hw2)).toBe(true);

    const stored = await readFleetMachineProfiles(dir);
    expect(stored.get("env-m4")?.memoryGiB).toBe(64);
    expect(stored.get("env-m4")?.cpuModel).toBe("Apple M4");

    // Deleting removes it cleanly; second delete is a no-op.
    expect(await deleteFleetMachineProfile(dir, "env-m4")).toBe(true);
    expect(await deleteFleetMachineProfile(dir, "env-m4")).toBe(false);
    expect((await readFleetMachineProfiles(dir)).size).toBe(0);
  });

  it("returns an empty map for missing or corrupt profile files", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "fleet-profiles-"));
    dirs.push(dir);

    expect((await readFleetMachineProfiles(dir)).size).toBe(0);
    await NodeFSP.writeFile(NodePath.join(dir, "fleet-machine-profiles.json"), "{broken", "utf8");
    expect((await readFleetMachineProfiles(dir)).size).toBe(0);
  });
});

describe("thisMachineHardware and thisMachineLoadSample", () => {
  afterEach(() => {
    resetThisMachineLoadCacheForTest();
  });

  it.effect("collects valid hardware profile and omits undefined keys", () =>
    Effect.gen(function* () {
      const hw = yield* thisMachineHardware;
      expect(hw.cpuCores).toBeGreaterThanOrEqual(1);
      expect(hw.memoryGiB).toBeGreaterThan(0);
      expect(decodeHardware(hw)).toEqual(hw);
      expect(Object.values(hw).every((v) => v !== undefined)).toBe(true);
    }),
  );

  it.effect(
    "counts actively working and runnable queued runs (excluding waiting and deleted) and uses HostResources/DiskSpaceMonitor when provided",
    () =>
      Effect.gen(function* () {
        const sampleValue = yield* thisMachineLoadSample.pipe(
          Effect.provideService(HostResources, {
            read: Effect.succeed({
              sampledAt: 1_700_000_000_000,
              cpuUtilization: 0.25,
              cpuCount: 8,
              availableMemoryBytes: 12 * 1024 ** 3,
              totalMemoryBytes: 32 * 1024 ** 3,
            }),
          }),
          Effect.provideService(DiskSpaceMonitor, {
            current: Effect.succeed(
              Option.some({
                level: "ok",
                freeBytes: 50 * 1024 ** 3,
                totalBytes: 500 * 1024 ** 3,
                freeText: "50 GB",
                checkedAt: "2026-12-03T10:00:00.000Z",
                path: "/tmp",
              } as never),
            ),
            changes: undefined as never,
            reportHomeUsage: () => Effect.void,
          }),
          Effect.provideService(ThreadManagementService, {
            getShellSnapshot: () =>
              Effect.succeed({
                threads: [
                  { deletedAt: null, archivedAt: null, activeRunId: "r1", status: "running" },
                  { deletedAt: null, archivedAt: null, activeRunId: "r2", status: "starting" },
                  {
                    deletedAt: null,
                    archivedAt: null,
                    activeRunId: null,
                    status: "queued",
                    heldQueuedCount: 0,
                  },
                  // Active run whose status field was overwritten by a terminal/idle status still counts.
                  {
                    deletedAt: null,
                    archivedAt: null,
                    activeRunId: "r-active-completed",
                    status: "completed",
                  },
                  // Waiting run has activeRunId: null and activityRunStatus: "waiting"; does not count.
                  {
                    deletedAt: null,
                    archivedAt: null,
                    activeRunId: null,
                    status: "waiting",
                    activityRunStatus: "waiting",
                  },
                  // Queued thread blocked behind a waiting activity is not runnable.
                  {
                    deletedAt: null,
                    archivedAt: null,
                    activeRunId: null,
                    status: "queued",
                    activityRunStatus: "waiting",
                    heldQueuedCount: 0,
                  },
                  // Held or archived queued threads are not runnable.
                  {
                    deletedAt: null,
                    archivedAt: null,
                    activeRunId: null,
                    status: "queued",
                    heldQueuedCount: 1,
                  },
                  {
                    deletedAt: null,
                    archivedAt: "2026-12-03T09:30:00.000Z",
                    activeRunId: null,
                    status: "queued",
                    heldQueuedCount: 0,
                  },
                  // Deleted thread is ignored.
                  {
                    deletedAt: "2026-12-03T09:00:00.000Z",
                    archivedAt: null,
                    activeRunId: "r4",
                    status: "running",
                  },
                  { deletedAt: null, archivedAt: null, activeRunId: null, status: "idle" },
                ],
              } as never),
          } as never),
        );

        expect(sampleValue).toBeDefined();
        expect(sampleValue!.activeRuns).toBe(4);
        expect(sampleValue!.cpuUtilization).toBe(0.25);
        expect(sampleValue!.memoryAvailableGiB).toBe(12);
        expect(sampleValue!.diskFreeGiB).toBe(50);
        expect(decodeLoadSample(sampleValue)).toEqual(sampleValue);
        expect(Object.values(sampleValue!).every((v) => v !== undefined)).toBe(true);
      }),
  );

  it.effect(
    "bypasses both load cache and shell snapshot cache on the next sample after invalidateThisMachineLoadCache",
    () =>
      Effect.gen(function* () {
        const seenMaxAges: Array<number | undefined> = [];
        let activeRunCount = 1;
        const provideDeps = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
          eff.pipe(
            Effect.provideService(HostResources, {
              read: Effect.succeed({
                sampledAt: 1_700_000_000_000,
                cpuUtilization: 0.1,
                cpuCount: 8,
                availableMemoryBytes: 16 * 1024 ** 3,
                totalMemoryBytes: 32 * 1024 ** 3,
              }),
            }),
            Effect.provideService(ThreadManagementService, {
              getShellSnapshot: (opts?: { readonly maxAgeMs?: number }) => {
                seenMaxAges.push(opts?.maxAgeMs);
                return Effect.succeed({
                  threads: Array.from({ length: activeRunCount }, (_, index) => ({
                    deletedAt: null,
                    archivedAt: null,
                    activeRunId: `r-${index}`,
                    status: "running",
                  })),
                } as never);
              },
            } as never),
          );

        const first = yield* provideDeps(thisMachineLoadSample);
        expect(first?.activeRuns).toBe(1);
        expect(seenMaxAges).toEqual([5_000]);

        activeRunCount = 2;
        invalidateThisMachineLoadCache();
        const second = yield* provideDeps(thisMachineLoadSample);
        expect(second?.activeRuns).toBe(2);
        expect(seenMaxAges).toEqual([5_000, 0]);
      }),
  );

  it.live(
    "does not let an in-flight pre-launch local load read overwrite cache after invalidation",
    () =>
      Effect.gen(function* () {
        resetThisMachineLoadCacheForTest();
        let activeRunCount = 1;
        let countFinished!: () => void;
        let releaseHostRead!: () => void;
        const countDone = new Promise<void>((resolve) => {
          countFinished = resolve;
        });
        const hostGate = new Promise<void>((resolve) => {
          releaseHostRead = resolve;
        });
        let hostCallIndex = 0;

        const provideDeps = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.provideService(HostResources, {
              read: Effect.suspend(() => {
                hostCallIndex += 1;
                const snapshot = {
                  sampledAt: 1_700_000_000_000,
                  cpuUtilization: 0.1,
                  cpuCount: 8,
                  availableMemoryBytes: 16 * 1024 ** 3,
                  totalMemoryBytes: 32 * 1024 ** 3,
                };
                if (hostCallIndex === 1) {
                  return Effect.promise(() => hostGate.then(() => snapshot));
                }
                return Effect.succeed(snapshot);
              }),
            }),
            Effect.provideService(ThreadManagementService, {
              countActiveOrRunnableThreads: () =>
                Effect.sync(() => {
                  const snapshot = activeRunCount;
                  if (snapshot === 1) {
                    countFinished();
                  }
                  return snapshot;
                }),
              getShellSnapshot: () => Effect.die("should prefer countActiveOrRunnableThreads"),
            } as never),
          );

        const inFlight = yield* Effect.forkChild(provideDeps(thisMachineLoadSample));
        yield* Effect.promise(() => countDone);

        // Launch commits after the active-run count was already read, while host metrics are still in flight.
        activeRunCount = 2;
        const loadObservedAt = invalidateThisMachineLoadCache();

        // Older read finishes after invalidation: must not populate the 5 s cache and must
        // carry observedAt <= loadObservedAt so callers recognize it as pre-launch.
        releaseHostRead();
        const staleSample = yield* Fiber.join(inFlight);
        expect(staleSample?.activeRuns).toBe(1);
        expect(Date.parse(staleSample?.observedAt ?? "")).toBeLessThanOrEqual(
          Date.parse(loadObservedAt),
        );

        // Immediate next read must NOT receive the stale count=1 sample from cache.
        const freshSample = yield* provideDeps(thisMachineLoadSample);
        expect(freshSample?.activeRuns).toBe(2);
        expect(Date.parse(freshSample?.observedAt ?? "")).toBeGreaterThan(
          Date.parse(loadObservedAt),
        );
      }),
  );

  it.live(
    "preserves the commit-time run visibility marker when a probe runs before launch handler completion",
    () =>
      Effect.gen(function* () {
        resetThisMachineLoadCacheForTest();
        let activeRunCount = 7;

        const provideDeps = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.provideService(HostResources, {
              read: Effect.succeed({
                sampledAt: 1_700_000_000_000,
                cpuUtilization: 0.1,
                cpuCount: 8,
                availableMemoryBytes: 16 * 1024 ** 3,
                totalMemoryBytes: 32 * 1024 ** 3,
              }),
            }),
            Effect.provideService(ThreadManagementService, {
              countActiveOrRunnableThreads: () => Effect.sync(() => activeRunCount),
              getShellSnapshot: () => Effect.die("should prefer countActiveOrRunnableThreads"),
            } as never),
          );

        // Run commits in EventSink and records its visibility marker immediately.
        activeRunCount = 8;
        const commitMarker = recordThisMachineRunVisible("run-commit-1");

        // A capability probe arrives before the launch handler finishes post-launch work.
        const postCommitSample = yield* provideDeps(thisMachineLoadSample);
        expect(postCommitSample?.activeRuns).toBe(8);

        // Launch handler reads the commit-time marker instead of minting a newer one.
        const handlerMarker = readThisMachineRunLoadMarker("run-commit-1");
        expect(handlerMarker).toBe(commitMarker);
        expect(Date.parse(postCommitSample?.observedAt ?? "")).toBeGreaterThan(
          Date.parse(handlerMarker ?? ""),
        );
      }),
  );
});
