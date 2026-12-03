// @effect-diagnostics-next-line nodeBuiltinImport:off - temp dir fixture for persisted profile restart tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - temp dir path construction for test fixtures.
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import {
  type OrchestratorMcpMachineHardware,
  type OrchestratorMcpMachineLoadSample,
  ProjectId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { FLEET_MACHINE_PROFILES_FILE, readFleetMachineProfiles } from "./fleetMachineProfiles.ts";
import {
  buildCachedMachineFacts,
  countRecentLaunchesSince,
  evaluateCachedProbeLoad,
  recordRecentLaunchAt,
} from "./machineProbeFacts.ts";
import { LOAD_FRESHNESS_MS } from "./machineLoadPolicy.ts";
import * as RemoteWorkers from "./RemoteWorkers.ts";
import {
  allow,
  capabilities,
  launchAnswer,
  launchInput,
  M1,
  setup,
} from "./remoteWorkers.testkit.ts";

const remoteHardware: OrchestratorMcpMachineHardware = {
  cpuCores: 12,
  memoryGiB: 64,
  arch: "arm64",
  cpuModel: "Apple M4 Pro",
  machineKind: "mac-mini",
  observedAt: "2026-12-03T10:00:00.000Z",
};

const remoteFreeLoad: OrchestratorMcpMachineLoadSample = {
  observedAt: "2026-12-03T10:00:00.000Z",
  cpuUtilization: 0.2,
  load5mPerCore: 0.35,
  memoryAvailableGiB: 40,
  memoryUsedRatio: 0.375,
  diskFreeGiB: 180,
  activeRuns: 1,
};

const remoteBusyLoad: OrchestratorMcpMachineLoadSample = {
  observedAt: "2026-12-03T10:00:00.000Z",
  cpuUtilization: 0.92,
  load5mPerCore: 1.6,
  memoryAvailableGiB: 2.5,
  memoryUsedRatio: 0.96,
  diskFreeGiB: 180,
  activeRuns: 3,
};

describe("RemoteWorkers hardware and load piggybacking", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
  });

  it.live(
    "piggybacks peer hardware + live load on capability probe, evaluates locally, and persists hardware across restarts",
    () => {
      return Effect.gen(function* () {
        const baseDir = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "rw-load-")),
        );
        dirs.push(baseDir);

        const first = setup(
          {
            orchestrator_capabilities: () => ({
              result: {
                ...capabilities,
                hardware: remoteHardware,
                load: remoteBusyLoad,
              },
            }),
          },
          {},
          { baseDir },
        );

        yield* Effect.gen(function* () {
          yield* allow();
          const workers = yield* RemoteWorkers.RemoteWorkers;
          const listed = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: true,
          });

          expect(listed.local.hardware).toBeDefined();
          expect(listed.local.load).toBeDefined();

          const peer = listed.machines[0];
          expect(peer?.hardware).toEqual(remoteHardware);
          expect(peer?.load?.busy).toBe(true);
          expect(peer?.load?.busyReasons).toEqual([
            "low memory (2.5 GB free)",
            "high CPU load (1.60/core)",
          ]);
          expect(peer?.load?.activeRuns).toBe(3);

          // Cached facts expose the same hardware and evaluated load without probing again.
          const cached = yield* workers.cachedMachineFacts!;
          expect(cached.get(M1.environmentId)?.hardware).toEqual(remoteHardware);
          expect(cached.get(M1.environmentId)?.load?.busy).toBe(true);
        }).pipe(Effect.provide(first.layer));

        // Verify hardware profile was persisted to stateDir/fleet-machine-profiles.json.
        const stateDir = NodePath.join(baseDir, "userdata");
        const onDisk = yield* Effect.promise(() => readFleetMachineProfiles(stateDir));
        expect(onDisk.get(M1.environmentId)).toEqual(remoteHardware);

        // Restart server on same baseDir while peer is unreachable: cached hardware still appears, load omitted.
        const second = setup(
          {
            orchestrator_capabilities: () => ({ failure: "offline" }),
          },
          {},
          { baseDir },
        );

        yield* Effect.gen(function* () {
          const workers = yield* RemoteWorkers.RemoteWorkers;
          const unprobed = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: false,
          });
          expect(unprobed.machines[0]?.hardware).toEqual(remoteHardware);
          expect(unprobed.machines[0]?.load).toBeUndefined();

          // Removing the peer clears persisted hardware from memory and disk.
          yield* workers.forgetMachineProfile!(M1.environmentId);
          const afterForget = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: false,
          });
          expect(afterForget.machines[0]?.hardware).toBeUndefined();
        }).pipe(Effect.provide(second.layer));

        const afterDisk = yield* Effect.promise(() => readFleetMachineProfiles(stateDir));
        expect(afterDisk.size).toBe(0);
      });
    },
  );

  it.live("skips redundant disk writes when peer hardware specs are unchanged", () => {
    return Effect.gen(function* () {
      const baseDir = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "rw-hw-mtime-")),
      );
      dirs.push(baseDir);

      let probeCount = 0;
      const env = setup(
        {
          orchestrator_capabilities: () => {
            probeCount += 1;
            return {
              result: {
                ...capabilities,
                hardware: {
                  ...remoteHardware,
                  observedAt:
                    probeCount === 1 ? "2026-12-03T10:00:00.000Z" : "2026-12-03T10:05:00.000Z",
                },
                load: remoteFreeLoad,
              },
            };
          },
        },
        {},
        { baseDir },
      );

      yield* Effect.gen(function* () {
        yield* allow();
        const workers = yield* RemoteWorkers.RemoteWorkers;
        yield* workers.listMachines({ projectId: undefined, probe: true, fresh: true });
        const profilePath = NodePath.join(baseDir, "userdata", FLEET_MACHINE_PROFILES_FILE);
        const statBefore = yield* Effect.promise(() => NodeFSP.stat(profilePath));

        // Force a fresh re-probe with identical hardware specs (only observedAt changed).
        yield* workers.listMachines({ projectId: undefined, probe: true, fresh: true });
        const statAfter = yield* Effect.promise(() => NodeFSP.stat(profilePath));

        expect(probeCount).toBeGreaterThanOrEqual(2);
        expect(statAfter.ino).toBe(statBefore.ino);
        expect(statAfter.mtimeMs).toBe(statBefore.mtimeMs);
      }).pipe(Effect.provide(env.layer));
    });
  });

  it.live("handles older peers that omit hardware and load without errors", () => {
    const env = setup({
      orchestrator_capabilities: () => ({ result: capabilities }),
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const listed = yield* workers.listMachines({
        projectId: ProjectId.make("local-project"),
        probe: true,
      });
      expect(listed.machines[0]?.status).toBe("ready");
      expect(listed.machines[0]?.hardware).toBeUndefined();
      expect(listed.machines[0]?.load).toBeUndefined();
    }).pipe(Effect.provide(env.layer));
  });

  it.live(
    "accounts for recent remote launches on top of cached activeRuns until a fresh probe observes them",
    () => {
      // 12-core peer => active run cap is floor(12 * 0.75) = 9. Start at 8 active runs (free).
      let activeRuns = 8;
      const env = setup({
        orchestrator_capabilities: () => ({
          result: {
            ...capabilities,
            hardware: remoteHardware,
            load: { ...remoteFreeLoad, activeRuns },
          },
        }),
        studio_thread_launch: () => ({ result: launchAnswer }),
      });

      return Effect.gen(function* () {
        yield* allow();
        const workers = yield* RemoteWorkers.RemoteWorkers;

        const beforeLaunch = yield* workers.listMachines({
          projectId: ProjectId.make("local-project"),
          probe: true,
        });
        expect(beforeLaunch.machines[0]?.load?.busy).toBe(false);
        expect(beforeLaunch.machines[0]?.load?.activeRuns).toBe(8);

        // Launch one worker onto m1 => recentLaunches pushes effective activeRuns to 9/9 (busy).
        yield* workers.launch(launchInput());
        const cachedAfterLaunch = yield* workers.cachedMachineFacts!;
        expect(cachedAfterLaunch.get(M1.environmentId)?.load?.activeRuns).toBe(9);
        expect(cachedAfterLaunch.get(M1.environmentId)?.load?.busy).toBe(true);
        expect(cachedAfterLaunch.get(M1.environmentId)?.load?.busyReasons).toEqual([
          "9/9 active runs",
        ]);

        // Once a fresh probe runs after the launch and reports activeRuns = 9, it does NOT double-count to 10.
        activeRuns = 9;
        const afterFreshProbe = yield* workers.listMachines({
          projectId: ProjectId.make("local-project"),
          probe: true,
          fresh: true,
        });
        expect(afterFreshProbe.machines[0]?.load?.activeRuns).toBe(9);
        expect(afterFreshProbe.machines[0]?.load?.busy).toBe(true);
      }).pipe(Effect.provide(env.layer));
    },
  );

  it("drops stale cached load after the 120s local-clock TTL while keeping persisted hardware and prunes burst launches once probed", () => {
    const probedAt = 1_000_000;
    const withinTtl = probedAt + LOAD_FRESHNESS_MS;
    const expired = probedAt + LOAD_FRESHNESS_MS + 1;

    const freshLoad = evaluateCachedProbeLoad({
      loadSample: remoteFreeLoad,
      hardware: remoteHardware,
      probedAt,
      now: withinTtl,
    });
    expect(freshLoad?.busy).toBe(false);

    const staleLoad = evaluateCachedProbeLoad({
      loadSample: remoteFreeLoad,
      hardware: remoteHardware,
      probedAt,
      now: expired,
    });
    expect(staleLoad).toBeUndefined();

    // Recent launch after probe counts; after a later probe at launchTs, count drops to 0.
    const launches = recordRecentLaunchAt(new Map(), "env-m1", probedAt + 5_000);
    expect(countRecentLaunchesSince(launches, "env-m1", probedAt + 10_000, probedAt)).toBe(1);
    expect(countRecentLaunchesSince(launches, "env-m1", probedAt + 10_000, probedAt + 5_000)).toBe(
      0,
    );
    expect(
      countRecentLaunchesSince(
        launches,
        "env-m1",
        probedAt + 5_000 + LOAD_FRESHNESS_MS + 1,
        probedAt,
      ),
    ).toBe(0);

    // buildCachedMachineFacts keys snapshots and launches by environmentId so a replacement peer
    // reusing machine.id never inherits stale hardware/load or burst launches.
    const facts = buildCachedMachineFacts({
      machines: [
        { id: "m1", environmentId: "env-m1" },
        { id: "m1", environmentId: "env-m1-replaced" },
      ],
      probes: new Map([
        [
          "env-m1",
          {
            at: probedAt,
            environmentId: "env-m1",
            hardware: remoteHardware,
            loadSample: remoteFreeLoad,
          },
        ],
      ]),
      persistedProfiles: new Map([["env-m1", remoteHardware]]),
      recentLaunches: launches,
      now: expired,
    });
    expect(facts.get("env-m1")?.hardware).toEqual(remoteHardware);
    expect(facts.get("env-m1")?.load).toBeUndefined();
    expect(facts.get("env-m1-replaced")).toBeUndefined();
  });

  it.live(
    "does not resurrect forgotten machine profile or probe cache from an in-flight probe",
    () => {
      return Effect.gen(function* () {
        const baseDir = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "rw-forget-race-")),
        );
        dirs.push(baseDir);

        let releaseProbe!: () => void;
        let probeStarted!: () => void;
        const started = new Promise<void>((resolve) => {
          probeStarted = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          releaseProbe = resolve;
        });

        const env = setup(
          {
            orchestrator_capabilities: () => {
              probeStarted();
              return gate.then(() => ({
                result: {
                  ...capabilities,
                  hardware: remoteHardware,
                  load: remoteFreeLoad,
                },
              })) as never;
            },
          },
          {},
          { baseDir },
        );

        yield* Effect.gen(function* () {
          yield* allow();
          const workers = yield* RemoteWorkers.RemoteWorkers;

          const probeFiber = yield* Effect.forkChild(
            workers.listMachines({ projectId: undefined, probe: true, fresh: true }),
          );
          yield* Effect.promise(() => started);

          // Forget while the capability probe is still in flight.
          yield* workers.forgetMachineProfile!(M1.environmentId);
          releaseProbe();
          yield* Effect.promise(() => Promise.resolve());
          yield* Fiber.await(probeFiber);

          const cached = yield* workers.cachedMachineFacts!;
          expect(cached.get(M1.environmentId)).toBeUndefined();

          const listed = yield* workers.listMachines({ projectId: undefined, probe: false });
          expect(listed.machines[0]?.hardware).toBeUndefined();
          expect(listed.machines[0]?.load).toBeUndefined();
        }).pipe(Effect.provide(env.layer));

        const onDisk = yield* Effect.promise(() =>
          readFleetMachineProfiles(NodePath.join(baseDir, "userdata")),
        );
        expect(onDisk.size).toBe(0);
      });
    },
  );

  it.live(
    "keeps burst launch count when a probe started before launch completes finishes afterwards",
    () => {
      return Effect.gen(function* () {
        let releaseProbe!: () => void;
        let probeStarted!: () => void;
        const started = new Promise<void>((resolve) => {
          probeStarted = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          releaseProbe = resolve;
        });
        let probeCalls = 0;
        let activeRuns = 8;

        const env = setup({
          orchestrator_capabilities: () => {
            probeCalls += 1;
            const snapshotRuns = activeRuns;
            if (probeCalls === 1) {
              probeStarted();
              return gate.then(() => ({
                result: {
                  ...capabilities,
                  hardware: remoteHardware,
                  load: { ...remoteFreeLoad, activeRuns: snapshotRuns },
                },
              })) as never;
            }
            return {
              result: {
                ...capabilities,
                hardware: remoteHardware,
                load: { ...remoteFreeLoad, activeRuns: snapshotRuns },
              },
            };
          },
          studio_thread_launch: () => {
            activeRuns = 9;
            return { result: launchAnswer };
          },
        });

        yield* Effect.gen(function* () {
          yield* allow();
          const workers = yield* RemoteWorkers.RemoteWorkers;

          // Start a probe whose snapshot was captured before the launch completes (activeRuns: 8).
          const probeFiber = yield* Effect.forkChild(
            workers.listMachines({
              projectId: ProjectId.make("local-project"),
              probe: true,
              fresh: true,
            }),
          );
          yield* Effect.promise(() => started);

          // Launch completes while that older probe is still in flight.
          yield* workers.launch(launchInput());

          // Older probe finishes after the launch. Its seq is older than the launch seq, so the
          // launch is still added on top of activeRuns=8 => 9/9 busy.
          releaseProbe();
          yield* Fiber.await(probeFiber);

          const cachedAfterOverlap = yield* workers.cachedMachineFacts!;
          expect(cachedAfterOverlap.get(M1.environmentId)?.load?.activeRuns).toBe(9);
          expect(cachedAfterOverlap.get(M1.environmentId)?.load?.busy).toBe(true);

          // A subsequent fresh probe starts after the launch (higher seq) and reports activeRuns=9;
          // the burst launch is retired so it does not double-count to 10.
          const afterFresh = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: true,
            fresh: true,
          });
          expect(afterFresh.machines[0]?.load?.activeRuns).toBe(9);
          expect(afterFresh.machines[0]?.load?.busy).toBe(true);
        }).pipe(Effect.provide(env.layer));
      });
    },
  );
});
