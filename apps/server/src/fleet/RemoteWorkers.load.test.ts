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

  it.live("does not let a slower older probe overwrite a newer persisted hardware profile", () => {
    return Effect.gen(function* () {
      const baseDir = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "rw-probe-order-")),
      );
      dirs.push(baseDir);

      let releaseFirst!: () => void;
      let firstStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        firstStarted = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let probeCalls = 0;

      const olderHardware = {
        cpuCores: 8,
        memoryGiB: 16,
        arch: "arm64",
        observedAt: "2026-12-03T10:00:00.000Z",
      };
      const newerHardware = {
        cpuCores: 16,
        memoryGiB: 64,
        arch: "arm64",
        observedAt: "2026-12-03T10:05:00.000Z",
      };

      const env = setup(
        {
          orchestrator_capabilities: () => {
            probeCalls += 1;
            if (probeCalls === 1) {
              firstStarted();
              return gate.then(() => ({
                result: {
                  ...capabilities,
                  hardware: olderHardware,
                  load: remoteFreeLoad,
                },
              })) as never;
            }
            return {
              result: {
                ...capabilities,
                hardware: newerHardware,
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

        const olderProbe = yield* Effect.forkChild(
          workers.listMachines({ projectId: undefined, probe: true, fresh: true }),
        );
        yield* Effect.promise(() => started);

        // Newer probe completes first and persists newerHardware.
        const newer = yield* workers.listMachines({
          projectId: undefined,
          probe: true,
          fresh: true,
        });
        expect(newer.machines[0]?.hardware).toEqual(newerHardware);

        // Older probe completes afterwards and must be rejected for BOTH live and persisted profiles.
        releaseFirst();
        yield* Fiber.await(olderProbe);

        const cached = yield* workers.cachedMachineFacts!;
        expect(cached.get(M1.environmentId)?.hardware).toEqual(newerHardware);
      }).pipe(Effect.provide(env.layer));

      const onDisk = yield* Effect.promise(() =>
        readFleetMachineProfiles(NodePath.join(baseDir, "userdata")),
      );
      expect(onDisk.get(M1.environmentId)).toEqual(newerHardware);
    });
  });

  it.live(
    "reconciles overlapping launch/probe and stale post-ack peer samples using peer loadObservedAt",
    () => {
      return Effect.gen(function* () {
        let releaseLaunch!: () => void;
        let launchStarted!: () => void;
        const started = new Promise<void>((resolve) => {
          launchStarted = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          releaseLaunch = resolve;
        });

        let probeCount = 0;
        const preLaunchTs = "2026-12-03T10:00:00.000Z";
        const launchTs = "2026-12-03T10:00:01.000Z";
        const postLaunchTs = "2026-12-03T10:00:02.000Z";

        const env = setup({
          orchestrator_capabilities: () => {
            probeCount += 1;
            // Probes 1 (during launch) and 2 (after launch ack, stale peer cache) both return
            // pre-launch activeRuns=8 with observedAt <= launchTs.
            if (probeCount <= 2) {
              return {
                result: {
                  ...capabilities,
                  hardware: remoteHardware,
                  load: { ...remoteFreeLoad, activeRuns: 8, observedAt: preLaunchTs },
                },
              };
            }
            // Probe 3 returns fresh post-launch activeRuns=9 with observedAt > launchTs.
            return {
              result: {
                ...capabilities,
                hardware: remoteHardware,
                load: { ...remoteFreeLoad, activeRuns: 9, observedAt: postLaunchTs },
              },
            };
          },
          studio_thread_launch: () => {
            launchStarted();
            return gate.then(() => ({
              result: { ...launchAnswer, loadObservedAt: launchTs },
            })) as never;
          },
        });

        yield* Effect.gen(function* () {
          yield* allow();
          const workers = yield* RemoteWorkers.RemoteWorkers;

          // Start launch first, let a probe run and finish BEFORE launch acks.
          const launchFiber = yield* Effect.forkChild(workers.launch(launchInput()));
          yield* Effect.promise(() => started);

          const duringLaunch = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: true,
            fresh: true,
          });
          expect(duringLaunch.machines[0]?.load?.activeRuns).toBe(8);

          // Now finish the launch (returning peer loadObservedAt = launchTs).
          releaseLaunch();
          yield* Fiber.join(launchFiber);

          // Cached load must add +1 over the pre-launch probe (8 -> 9/9 busy).
          const afterAck = yield* workers.cachedMachineFacts!;
          expect(afterAck.get(M1.environmentId)?.load?.activeRuns).toBe(9);
          expect(afterAck.get(M1.environmentId)?.load?.busy).toBe(true);

          // Even a post-ack probe that gets a stale peer sample (observedAt <= launchTs) must
          // keep the +1 adjustment so activeRuns does not regress to 8.
          const stalePostAck = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: true,
            fresh: true,
          });
          expect(stalePostAck.machines[0]?.load?.activeRuns).toBe(9);
          expect(stalePostAck.machines[0]?.load?.busy).toBe(true);

          // Once a peer sample has observedAt > launchTs with activeRuns=9, burst retires (no double count).
          const freshPostAck = yield* workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: true,
            fresh: true,
          });
          expect(freshPostAck.machines[0]?.load?.activeRuns).toBe(9);
          expect(freshPostAck.machines[0]?.load?.busy).toBe(true);
        }).pipe(Effect.provide(env.layer));
      });
    },
  );

  it.live("accepts fresh load immediately after a large peer clock rollback", () => {
    return Effect.gen(function* () {
      let probeCalls = 0;
      const env = setup({
        orchestrator_capabilities: () => {
          probeCalls += 1;
          if (probeCalls === 1) {
            return {
              result: {
                ...capabilities,
                hardware: remoteHardware,
                load: {
                  ...remoteFreeLoad,
                  activeRuns: 1,
                  observedAt: "2026-12-03T10:10:00.000Z",
                },
              },
            };
          }
          // Peer clock stepped back 10 minutes while the peer became saturated.
          return {
            result: {
              ...capabilities,
              hardware: remoteHardware,
              load: {
                ...remoteFreeLoad,
                activeRuns: 9,
                observedAt: "2026-12-03T10:00:00.000Z",
              },
            },
          };
        },
        studio_thread_launch: () => ({
          result: { ...launchAnswer, loadObservedAt: "2026-12-03T10:10:01.000Z" },
        }),
      });

      yield* Effect.gen(function* () {
        yield* allow();
        const workers = yield* RemoteWorkers.RemoteWorkers;

        const first = yield* workers.listMachines({
          projectId: ProjectId.make("local-project"),
          probe: true,
          fresh: true,
        });
        expect(first.machines[0]?.load?.activeRuns).toBe(1);
        expect(first.machines[0]?.load?.busy).toBe(false);

        yield* workers.launch(launchInput());

        // Subsequent probe after a 10-minute peer clock rollback must replace the older sample
        // immediately (not ignore it) and retire the pre-rollback launch without double counting.
        const afterRollback = yield* workers.listMachines({
          projectId: ProjectId.make("local-project"),
          probe: true,
          fresh: true,
        });
        expect(afterRollback.machines[0]?.load?.activeRuns).toBe(9);
        expect(afterRollback.machines[0]?.load?.busy).toBe(true);
      }).pipe(Effect.provide(env.layer));
    });
  });

  it.live(
    "does not let a delayed middle probe overwrite newer hardware when a newer probe had a regressed load sample",
    () => {
      return Effect.gen(function* () {
        const baseDir = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "rw-probe-seq-")),
        );
        dirs.push(baseDir);

        let releaseMiddle!: () => void;
        let middleStarted!: () => void;
        const started = new Promise<void>((resolve) => {
          middleStarted = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          releaseMiddle = resolve;
        });
        let probeCalls = 0;

        const hwA = {
          cpuCores: 8,
          memoryGiB: 16,
          arch: "arm64",
          observedAt: "2026-12-03T10:00:00.000Z",
        };
        const hwB = {
          cpuCores: 12,
          memoryGiB: 32,
          arch: "arm64",
          observedAt: "2026-12-03T10:01:00.000Z",
        };
        const hwC = {
          cpuCores: 16,
          memoryGiB: 64,
          arch: "arm64",
          observedAt: "2026-12-03T10:02:00.000Z",
        };

        const env = setup(
          {
            orchestrator_capabilities: () => {
              probeCalls += 1;
              if (probeCalls === 1) {
                return {
                  result: {
                    ...capabilities,
                    hardware: hwA,
                    load: {
                      ...remoteFreeLoad,
                      activeRuns: 2,
                      observedAt: "2026-12-03T10:00:10.000Z",
                    },
                  },
                };
              }
              if (probeCalls === 2) {
                middleStarted();
                return gate.then(() => ({
                  result: {
                    ...capabilities,
                    hardware: hwB,
                    load: {
                      ...remoteFreeLoad,
                      activeRuns: 3,
                      observedAt: "2026-12-03T10:00:15.000Z",
                    },
                  },
                })) as never;
              }
              // Probe 3 starts after probe 2 and arrives first with newer hwC but slightly older load timestamp.
              return {
                result: {
                  ...capabilities,
                  hardware: hwC,
                  load: {
                    ...remoteFreeLoad,
                    activeRuns: 1,
                    observedAt: "2026-12-03T10:00:05.000Z",
                  },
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

          const middleProbe = yield* Effect.forkChild(
            workers.listMachines({ projectId: undefined, probe: true, fresh: true }),
          );
          yield* Effect.promise(() => started);

          // Probe 3 completes before middle probe 2: hwC must win while load stays at probe 1's 10:00:10Z.
          const afterThird = yield* workers.listMachines({
            projectId: undefined,
            probe: true,
            fresh: true,
          });
          expect(afterThird.machines[0]?.hardware).toEqual(hwC);
          expect(afterThird.machines[0]?.load?.activeRuns).toBe(2);

          // Now delayed probe 2 arrives: must be rejected because probe 3 (higher seq) was already accepted.
          releaseMiddle();
          yield* Fiber.await(middleProbe);

          const cached = yield* workers.cachedMachineFacts!;
          expect(cached.get(M1.environmentId)?.hardware).toEqual(hwC);
          expect(cached.get(M1.environmentId)?.load?.activeRuns).toBe(2);
        }).pipe(Effect.provide(env.layer));

        const onDisk = yield* Effect.promise(() =>
          readFleetMachineProfiles(NodePath.join(baseDir, "userdata")),
        );
        expect(onDisk.get(M1.environmentId)).toEqual(hwC);
      });
    },
  );

  it.live(
    "does not restore a peer profile to disk when an in-flight probe completes after external removal",
    () => {
      return Effect.gen(function* () {
        const baseDir = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "rw-external-remove-")),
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
        let configured = true;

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
          { baseDir, isConfigured: () => configured },
        );

        yield* Effect.gen(function* () {
          yield* allow();
          const workers = yield* RemoteWorkers.RemoteWorkers;

          const probeFiber = yield* Effect.forkChild(
            workers.listMachines({ projectId: undefined, probe: true, fresh: true }),
          );
          yield* Effect.promise(() => started);

          // Simulate CLI direct removal deleting the peer from studio-fleet.json without notifying the server.
          configured = false;
          releaseProbe();
          yield* Fiber.await(probeFiber);

          const cached = yield* workers.cachedMachineFacts!;
          expect(cached.get(M1.environmentId)).toBeUndefined();
        }).pipe(Effect.provide(env.layer));

        const onDisk = yield* Effect.promise(() =>
          readFleetMachineProfiles(NodePath.join(baseDir, "userdata")),
        );
        expect(onDisk.size).toBe(0);
      });
    },
  );
});
