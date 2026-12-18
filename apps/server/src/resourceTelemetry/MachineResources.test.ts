import { fixture, type ReplayRow } from "./fixtures/readSnapshot.ts";
import { describe, expect, it } from "@effect/vitest";
import type {
  HostPowerSnapshot,
  MachineProcessRow,
  MachineResourceSnapshot,
  MachineResourceSummary,
  MachineResourcesFrame,
  ResourceMonitorHelloEvent,
  ResourceMonitorMachineSnapshotEvent,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as PreviewProcessOwners from "../preview/PreviewProcessOwners.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as DesktopTelemetryReceiver from "./DesktopTelemetryReceiver.ts";
import { MACHINE_RESOURCES_SUMMARY_MAX_BYTES, summaryFrameBytes } from "./MachineResourceModel.ts";
import * as MachineResources from "./MachineResources.ts";
import * as NativeTelemetryClient from "./NativeTelemetryClient.ts";
import * as ProcessOwners from "./ProcessOwners.ts";
import * as ThreadOwnerIndex from "./ThreadOwnerIndex.ts";

/** A minute after the newest process in the fixture started. */
const REPLAY_START_MS = Math.max(...fixture.processes.map((entry) => entry[2])) + 60_000;

interface SidecarScript {
  /** Rows at a time; CPU time grows with `cpuPercent` from the lease's first call. */
  readonly rows: ReadonlyArray<ReplayRow>;
  readonly cpuCount: number;
  readonly totalMemoryBytes: number;
  /** Extra busy cores the host reports beyond the rows (other users' processes). */
  readonly hiddenCores?: number;
  readonly unreadable?: ReadonlyArray<MachineProcessRow>;
}

/** A sidecar that answers `machineSample` from a script and counts the calls. */
function fakeSidecar(
  script: SidecarScript,
  options: { readonly fail?: boolean; readonly defectAt?: number } = {},
) {
  const calls: Array<number> = [];
  let firstAtMs: number | undefined;
  const machineSample = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    calls.push(nowMs);
    if (options.defectAt === calls.length) return yield* Effect.die("bad sample");
    if (options.fail === true) {
      return yield* new NativeTelemetryClient.NativeTelemetryUnavailable({
        reason: "sidecar is not running",
      });
    }
    const first = firstAtMs === undefined;
    firstAtMs ??= nowMs;
    const elapsed = nowMs - firstAtMs;
    const busyPercent = script.rows.reduce((sum, entry) => sum + entry[3], 0);
    const memory = script.rows.reduce((sum, entry) => sum + entry[4], 0);
    return {
      version: 4,
      type: "machineSnapshot",
      requestId: `r-${calls.length}`,
      sampledAtUnixMs: nowMs,
      collectionDurationMicros: 10,
      memoryMetric: "footprint",
      host: {
        cpuCount: script.cpuCount,
        cpuUtilization: first
          ? null
          : Math.min(1, (busyPercent / 100 + (script.hiddenCores ?? 0)) / script.cpuCount),
        totalMemoryBytes: script.totalMemoryBytes,
        availableMemoryBytes: script.totalMemoryBytes - memory - 2_000_000_000,
      },
      unreadableProcessCount: script.unreadable?.length ?? 0,
      processes: [
        ...script.rows.map(
          ([pid, ppid, startTimeMs, cpuPercent, memoryBytes, exeOrName, command]) => {
            const exePath = exeOrName.startsWith("/") ? exeOrName : undefined;
            return {
              pid,
              ppid,
              startTimeMs,
              name: exePath === undefined ? exeOrName : (exePath.split("/").pop() ?? exeOrName),
              readable: true,
              cpuTimeMs: 60_000 + Math.round((cpuPercent / 100) * elapsed),
              childCpuTimeMs: 0,
              memoryBytes,
              // The sidecar sends meta with a process's first row only.
              ...(first
                ? {
                    meta: {
                      ...(exePath === undefined ? {} : { exePath }),
                      ...(command === null ? {} : { command }),
                    },
                  }
                : {}),
            } satisfies MachineProcessRow;
          },
        ),
        ...(script.unreadable ?? []),
      ],
    } satisfies ResourceMonitorMachineSnapshotEvent;
  });
  return { calls, machineSample };
}

const hello = { sidecarPid: fixture.persi.sidecarPid } as ResourceMonitorHelloEvent;

const lockedPower: HostPowerSnapshot = {
  source: "electron-main",
  idle: "unknown",
  idleSeconds: null,
  locked: "true",
  suspended: false,
  onBattery: "false",
  lowPowerMode: "false",
  thermalState: "nominal",
  stale: false,
  updatedAt: DateTime.makeUnsafe(0),
};

interface HarnessOptions {
  readonly script?: SidecarScript;
  readonly sidecarFails?: boolean;
  readonly defectAt?: number;
  readonly enabled?: boolean;
  readonly locked?: boolean;
  readonly failPowerRead?: () => boolean;
  readonly previewRoots?: ReadonlyArray<PreviewProcessOwners.PreviewRoot>;
  readonly threads?: ReadonlyMap<string, ThreadOwnerIndex.ThreadOwnerInfo>;
  readonly psOutput?: string;
}

const smallScript: SidecarScript = {
  rows: [
    [500, 1, 1_000, 50, 1_000_000, "/usr/bin/busy", null],
    [501, 1, 1_000, 0, 1_000_000, "/usr/bin/idle", null],
  ],
  cpuCount: 8,
  totalMemoryBytes: 16_000_000_000,
};

function harness(options: HarnessOptions = {}) {
  const sidecar = fakeSidecar(options.script ?? smallScript, {
    fail: options.sidecarFails ?? false,
    defectAt: options.defectAt ?? 0,
  });
  const psCalls: Array<ReadonlyArray<string>> = [];
  const layer = MachineResources.layer.pipe(
    Layer.provideMerge(ProcessOwners.layer),
    Layer.provide(
      Layer.mergeAll(
        NativeTelemetryClient.layerTest({
          machineSample: sidecar.machineSample,
          health: Effect.succeed({
            status: "healthy",
            hello: Option.some(hello),
            lastSampleAt: Option.none(),
            lastError: Option.none(),
            restartCount: 0,
            sampleIntervalMs: 5_000,
          }),
        }),
        DesktopTelemetryReceiver.layerTest(
          options.locked === true
            ? {
                latest: Effect.succeedSome({
                  version: 1,
                  type: "desktopTelemetry",
                  sequence: 1,
                  sampledAtUnixMs: 0,
                  electronPid: fixture.persi.electronMainPid,
                  power: lockedPower,
                  speedLimitPercent: Option.none(),
                  electronProcesses: [],
                }),
              }
            : {
                latest: Effect.suspend(() =>
                  options.failPowerRead?.() ? Effect.die("power unavailable") : Effect.succeedNone,
                ),
              },
        ),
        ServerSettings.layerTest({ machineResourcesEnabled: options.enabled ?? true }),
        Layer.succeed(
          ThreadOwnerIndex.ThreadOwnerIndex,
          ThreadOwnerIndex.ThreadOwnerIndex.of({
            refresh: Effect.void,
            get: Effect.succeed(options.threads ?? new Map()),
          }),
        ),
        Layer.succeed(
          PreviewProcessOwners.PreviewProcessOwners,
          PreviewProcessOwners.PreviewProcessOwners.of({
            previewRoots: Effect.succeed(options.previewRoots ?? []),
            pause: () => Effect.succeed({ tabIds: [] }),
            resume: () => Effect.succeed({ tabIds: [] }),
          }),
        ),
        Layer.succeed(
          ProcessRunner.ProcessRunner,
          ProcessRunner.ProcessRunner.of({
            run: (input) =>
              Effect.sync(() => {
                psCalls.push([input.command, ...input.args, `LC_ALL=${input.env?.LC_ALL}`]);
                return {
                  stdout: options.psOutput ?? "",
                  stderr: "",
                  code: 0 as never,
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                };
              }),
          }),
        ),
      ),
    ),
  );
  return { sidecar, psCalls, layer };
}

const settle = Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, {
  discard: true,
});

const hold = (detail: "summary" | "full") =>
  Effect.gen(function* () {
    const service = yield* MachineResources.MachineResources;
    const frames: Array<MachineResourcesFrame> = [];
    const fiber = yield* service.subscribe({ detail }).pipe(
      Stream.runForEach((frame) => Effect.sync(() => frames.push(frame))),
      Effect.forkChild,
    );
    yield* settle;
    return { frames, fiber };
  });

const advance = (ms: number) => TestClock.adjust(`${ms} millis`).pipe(Effect.andThen(settle));

const snapshotOf = (frame: MachineResourcesFrame | undefined): MachineResourceSnapshot => {
  if (frame === undefined || !("snapshot" in frame)) throw new Error("expected a snapshot frame");
  return frame.snapshot;
};
const summaryOf = (frame: MachineResourcesFrame | undefined): MachineResourceSummary => {
  if (frame === undefined || !("summary" in frame)) throw new Error("expected a summary frame");
  return frame.summary;
};

describe("MachineResources leases (AC-08)", () => {
  it.effect("serves the current process tree immediately when the top bar opens Overview", () => {
    const { sidecar, layer } = harness();
    return Effect.gen(function* () {
      const pill = yield* hold("summary");
      yield* advance(1000);
      const full = yield* hold("full");
      const snapshot = snapshotOf(full.frames[0]);
      expect(snapshot.processes.map((p) => p.pid)).toEqual([500, 501]);
      expect(snapshot.totals).toEqual(summaryOf(pill.frames[0]).totals);
      expect(sidecar.calls).toHaveLength(2);
      yield* Fiber.interrupt(full.fiber);
      yield* Fiber.interrupt(pill.fiber);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "keeps a terminal registered while the sidecar was collecting the process table",
    () => {
      const rows = [...smallScript.rows];
      const { layer } = harness({ script: { ...smallScript, rows } });
      return Effect.gen(function* () {
        yield* TestClock.setTime(2_000);
        const registry = yield* ProcessOwners.ProcessOwnerRegistry;
        // Registration and delivery can share the same millisecond even though the process
        // table was read first. The new shell only appears in the following sample.
        yield* registry.registerRoot({
          pid: 502,
          owner: ProcessOwners.terminalProcessOwner("new-thread", "new-terminal"),
        });
        const full = yield* hold("full");
        rows.push([502, 1, 2_000, 0, 1_000_000, "/bin/zsh", null]);
        yield* advance(1_000);
        expect(
          snapshotOf(full.frames.at(-1)).processes.find((row) => row.pid === 502),
        ).toMatchObject({
          ownerId: "thread:new-thread",
          terminalId: "new-terminal",
        });
        yield* Fiber.interrupt(full.fiber);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("retains minute peaks across leases and drops readings after an hour", () => {
    const { layer } = harness();
    return Effect.gen(function* () {
      const first = yield* hold("summary");
      yield* advance(1000);
      expect(summaryOf(first.frames.at(-1))).not.toHaveProperty("history");
      yield* Fiber.interrupt(first.fiber);
      yield* advance(60000);
      const second = yield* hold("full");
      yield* advance(1000);
      expect(snapshotOf(second.frames.at(-1)).history).toHaveLength(2);
      yield* Fiber.interrupt(second.fiber);
      yield* advance(3600000);
      const last = yield* hold("full");
      yield* advance(1000);
      expect(snapshotOf(last.frames.at(-1)).history).toHaveLength(1);
      yield* Fiber.interrupt(last.fiber);
    }).pipe(Effect.provide(layer));
  });

  it.effect("samples only while someone subscribes, and stops after the last one leaves", () => {
    const { sidecar, layer } = harness();
    return Effect.gen(function* () {
      yield* advance(30_000);
      expect(sidecar.calls).toHaveLength(0);

      const first = yield* hold("summary");
      // The first sample sets the baseline; the first frame follows a second later.
      expect(sidecar.calls).toHaveLength(1);
      expect(first.frames).toHaveLength(0);
      yield* advance(1_000);
      expect(sidecar.calls).toHaveLength(2);
      expect(first.frames).toHaveLength(1);

      const second = yield* hold("summary");
      // A new subscriber gets the latest frame at once and adds no sampling.
      expect(second.frames).toHaveLength(1);
      expect(sidecar.calls).toHaveLength(2);

      yield* Fiber.interrupt(first.fiber);
      yield* advance(5_000);
      expect(sidecar.calls).toHaveLength(3);

      yield* Fiber.interrupt(second.fiber);
      yield* settle;
      yield* advance(60_000);
      expect(sidecar.calls).toHaveLength(3);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "samples every 5 s for the summary, every 2 s with a leaderboard, 15 s when locked",
    () =>
      Effect.gen(function* () {
        const intervals = (calls: ReadonlyArray<number>) =>
          calls.slice(2).map((at, index) => at - calls[index + 1]!);

        const summary = harness();
        yield* Effect.gen(function* () {
          const held = yield* hold("summary");
          yield* advance(1_000);
          for (let index = 0; index < 3; index += 1) yield* advance(5_000);
          expect(intervals(summary.sidecar.calls)).toEqual([5_000, 5_000, 5_000]);
          expect(summaryOf(held.frames.at(-1)).intervalMs).toBe(5_000);
          yield* Fiber.interrupt(held.fiber);
        }).pipe(Effect.provide(summary.layer));

        const full = harness();
        yield* Effect.gen(function* () {
          const held = yield* hold("full");
          yield* advance(1_000);
          for (let index = 0; index < 3; index += 1) yield* advance(2_000);
          expect(intervals(full.sidecar.calls)).toEqual([2_000, 2_000, 2_000]);
          expect(snapshotOf(held.frames.at(-1)).intervalMs).toBe(2_000);
          yield* Fiber.interrupt(held.fiber);
        }).pipe(Effect.provide(full.layer));

        const locked = harness({ locked: true });
        yield* Effect.gen(function* () {
          const held = yield* hold("full");
          yield* advance(1_000);
          for (let index = 0; index < 2; index += 1) yield* advance(15_000);
          expect(intervals(locked.sidecar.calls)).toEqual([15_000, 15_000]);
          yield* Fiber.interrupt(held.fiber);
        }).pipe(Effect.provide(locked.layer));
      }),
  );

  it.effect("sends one unavailable frame with a plain reason when the setting is off", () => {
    const { sidecar, layer } = harness({ enabled: false });
    return Effect.gen(function* () {
      const held = yield* hold("summary");
      const summary = summaryOf(held.frames[0]);
      expect(summary.status).toBe("unavailable");
      expect(summary.reason).toBe(MachineResources.UNAVAILABLE_SETTING_REASON);
      expect(summary.topOwners).toEqual([]);
      expect(sidecar.calls).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("backs off on a failed cadence read without abandoning the lease", () => {
    let fail = true;
    const { layer, sidecar } = harness({ failPowerRead: () => fail });
    return Effect.gen(function* () {
      const held = yield* hold("summary");
      yield* advance(4000);
      expect(sidecar.calls).toHaveLength(1);
      fail = false;
      yield* advance(2000);
      expect(summaryOf(held.frames.at(-1)).status).toBe("ok");
      yield* Fiber.interrupt(held.fiber);
      yield* advance(10000);
      expect(sidecar.calls).toHaveLength(3);
    }).pipe(Effect.provide(layer));
  });

  it.effect("retries after a defective sample on the same lease and stops on release", () => {
    const { sidecar, layer } = harness({ defectAt: 3 });
    return Effect.gen(function* () {
      const held = yield* hold("summary");
      yield* advance(1000);
      expect(summaryOf(held.frames.at(-1)).status).toBe("ok");
      yield* advance(5000);
      expect(summaryOf(held.frames.at(-1)).status).toBe("unavailable");
      yield* advance(10000);
      expect(summaryOf(held.frames.at(-1)).status).toBe("ok");
      yield* Fiber.interrupt(held.fiber);
      yield* advance(10000);
      expect(sidecar.calls).toHaveLength(5);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reports an unavailable sidecar instead of an empty leaderboard", () => {
    const { layer } = harness({ sidecarFails: true });
    return Effect.gen(function* () {
      const held = yield* hold("full");
      const snapshot = snapshotOf(held.frames[0]);
      expect(snapshot.status).toBe("unavailable");
      expect(snapshot.reason).toBe("The resource monitor is not running on this machine.");
      expect(snapshot.owners).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});

describe("December 17 replay through the service (AC-03, AC-06, AC-08)", () => {
  const previewRoots: ReadonlyArray<PreviewProcessOwners.PreviewRoot> = [
    {
      rootPid: 15933,
      owner: { _tag: "thread", threadId: "thread-preview" },
      threadIds: ["thread-preview"],
      shares: [{ threadId: "thread-preview", share: 1 }],
      tabs: [
        {
          threadId: "thread-preview",
          tabId: "tab-1",
          title: "",
          url: "",
          paused: false,
          lastUsedAt: 0,
          hasViewer: false,
        },
      ],
    },
  ];
  const threads = new Map<string, ThreadOwnerIndex.ThreadOwnerInfo>([
    [
      "thread-preview",
      {
        threadId: "thread-preview",
        title: "Tidebreak",
        projectId: "project-other",
        projectTitle: "Other project",
        worktreePath: null,
        working: false,
      },
    ],
    [
      "thread-claude",
      {
        threadId: "thread-claude",
        title: "Claude thread",
        projectId: "project-1",
        worktreePath: null,
        working: true,
        activeRunId: "run-1",
      },
    ],
  ]);
  const unreadable: ReadonlyArray<MachineProcessRow> = [
    {
      pid: 90_001,
      ppid: 1,
      startTimeMs: 1_000,
      name: "WindowServer",
      readable: false,
      cpuTimeMs: 0,
      childCpuTimeMs: 0,
      memoryBytes: 0,
    },
  ];
  const run = harness({
    script: {
      rows: fixture.processes,
      cpuCount: fixture.cpuCount,
      totalMemoryBytes: fixture.totalMemoryBytes,
      hiddenCores: 0.5,
      unreadable,
    },
    previewRoots,
    threads,
    psOutput: "90001 42.0 102400 /System/Library/WindowServer\n",
  });
  const cores = (pids: ReadonlyArray<number>) =>
    fixture.processes
      .filter((entry) => pids.includes(entry[0]))
      .reduce((sum, entry) => sum + entry[3] / 100, 0);

  it.effect(
    "puts the preview browser on the thread whose tab it held, and Chrome in one owner",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(REPLAY_START_MS);
        // The Claude session root, registered the way the provider supervisor does it.
        const registry = yield* ProcessOwners.ProcessOwnerRegistry;
        yield* registry.registerRoot({
          key: "provider:14991",
          pid: 14991,
          owner: { kind: "thread", threadId: "thread-claude", role: "agent" },
        });
        const full = yield* hold("full");
        const summary = yield* hold("summary");
        yield* advance(1_000);
        for (let index = 0; index < 8; index += 1) yield* advance(2_000);

        const snapshot = snapshotOf(full.frames.at(-1));
        const ownerOfPid = (pid: number) =>
          snapshot.processes.find((entry) => entry.pid === pid)?.ownerId;
        for (const pid of [15933, 15934, 15936])
          expect(ownerOfPid(pid)).toBe("thread:thread-preview");
        expect(ownerOfPid(22605)).toBe("thread:thread-claude");
        expect(ownerOfPid(7509)).toBe("persi");
        expect(ownerOfPid(7474)).toBe("persi");

        const owner = (id: string) => snapshot.owners.find((candidate) => candidate.id === id);
        const previewThread = owner("thread:thread-preview")!;
        expect(previewThread.label).toBe("Tidebreak");
        expect(previewThread.projectTitle).toBe("Other project");
        expect(previewThread.cpuCores).toBeCloseTo(cores([15933, 15934, 15935, 15936]), 2);
        expect(previewThread.flags).toContain("hidden-preview");
        expect(previewThread.actions).toEqual(["open-thread", "close-preview", "pause-preview"]);
        expect(owner("thread:thread-claude")!.actions).toContain("stop-thread");
        expect(owner("app:Google Chrome")!.processCount).toBe(39);
        expect(snapshot.owners[0]!.id).toBe("thread:thread-preview");

        // Other users' processes: the residual of the host total, named by ps.
        const system = owner("system")!;
        expect(system.cpuCores).toBeCloseTo(0.5, 1);
        expect(system.processCount).toBe(1);
        const named = snapshot.processes.find((entry) => entry.pid === 90_001)!;
        expect(named.ownerId).toBe("system");
        expect(named.cpuCores).toBeCloseTo(0.42, 6);
        expect(run.psCalls[0]).toEqual(["ps", "-axo", "pid=,pcpu=,rss=,comm=", "LC_ALL=C"]);
        // At most once per 10 s over 17 s of a held leaderboard.
        expect(run.psCalls.length).toBeLessThanOrEqual(2);

        expect(snapshot.totals.cpuCount).toBe(18);
        const ownersCores = snapshot.owners.reduce((sum, entry) => sum + entry.cpuCores, 0);
        expect(ownersCores).toBeCloseTo(snapshot.totals.cpuCoresBusy, 1);

        // The pill: hot after 15 s above a quarter of the cores, and the frame stays small.
        const pill = summaryOf(summary.frames.at(-1));
        expect(pill.hotOwnerId).toBe("thread:thread-preview");
        expect(pill.topOwners.length).toBeLessThanOrEqual(6);
        expect(summaryFrameBytes({ summary: pill })).toBeLessThanOrEqual(
          MACHINE_RESOURCES_SUMMARY_MAX_BYTES,
        );

        yield* Fiber.interrupt(full.fiber);
        yield* Fiber.interrupt(summary.fiber);
      }).pipe(
        Effect.provide(run.layer),
        Effect.provideService(HostProcessPlatform, "darwin"),
        Effect.provideService(MachineResources.PersiProcessPins, {
          serverPid: fixture.persi.serverPid,
          electronMainPid: fixture.persi.electronMainPid,
        }),
      ),
  );

  it.effect("does not run ps for summary subscribers", () => {
    const quiet = harness({ psOutput: "1 1.0 1 x\n" });
    return Effect.gen(function* () {
      const held = yield* hold("summary");
      yield* advance(1_000);
      yield* advance(30_000);
      expect(quiet.psCalls).toHaveLength(0);
      yield* Fiber.interrupt(held.fiber);
    }).pipe(Effect.provide(quiet.layer), Effect.provideService(HostProcessPlatform, "darwin"));
  });
});
