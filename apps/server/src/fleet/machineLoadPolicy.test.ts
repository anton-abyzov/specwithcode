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
import { resetThisMachineLoadCacheForTest, thisMachineLoadSample } from "./thisMachineLoad.ts";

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
                  { deletedAt: null, activeRunId: "r1", status: "running" },
                  { deletedAt: null, activeRunId: "r2", status: "starting" },
                  { deletedAt: null, activeRunId: null, status: "queued" },
                  { deletedAt: null, activeRunId: "r3", status: "waiting" },
                  { deletedAt: "2026-12-03T09:00:00.000Z", activeRunId: "r4", status: "running" },
                  { deletedAt: null, activeRunId: null, status: "idle" },
                ],
              } as never),
          } as never),
        );

        expect(sampleValue).toBeDefined();
        expect(sampleValue!.activeRuns).toBe(3);
        expect(sampleValue!.cpuUtilization).toBe(0.25);
        expect(sampleValue!.memoryAvailableGiB).toBe(12);
        expect(sampleValue!.diskFreeGiB).toBe(50);
        expect(decodeLoadSample(sampleValue)).toEqual(sampleValue);
        expect(Object.values(sampleValue!).every((v) => v !== undefined)).toBe(true);
      }),
  );
});
