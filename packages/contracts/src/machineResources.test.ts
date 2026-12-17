import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ExecutionEnvironmentDescriptor } from "./environment.ts";
import { MachineResourcesFrame } from "./machineResources.ts";
import { ResourceMonitorEvent } from "./resourceTelemetry.ts";
import { ServerSettings } from "./settings.ts";

const decodeEvent = Schema.decodeUnknownSync(ResourceMonitorEvent);

const machineSnapshot = {
  version: 4,
  type: "machineSnapshot",
  requestId: "machine-1",
  sampledAtUnixMs: 1_765_980_000_000,
  collectionDurationMicros: 1_900,
  memoryMetric: "footprint",
  host: {
    cpuCount: 18,
    cpuUtilization: null,
    totalMemoryBytes: 68_719_476_736,
    availableMemoryBytes: 20_000_000_000,
  },
  unreadableProcessCount: 1,
  processes: [
    {
      pid: 15_933,
      ppid: 1_200,
      startTimeMs: 1_765_979_000_000,
      name: "chrome-headless-shell",
      readable: true,
      cpuTimeMs: 120_000,
      childCpuTimeMs: 0,
      memoryBytes: 900_000_000,
      uid: 501,
      meta: { exePath: "/tmp/chrome-headless-shell", threadId: "thread-tidebreak" },
    },
    {
      pid: 88,
      ppid: 1,
      startTimeMs: 1_765_900_000_000,
      name: "WindowServer",
      readable: false,
      cpuTimeMs: 0,
      childCpuTimeMs: 0,
      memoryBytes: 0,
    },
  ],
} as const;

describe("resource monitor protocol v4", () => {
  // AC-01: whole-machine rows, including unreadable ones, decode under v4.
  it("decodes a machineSnapshot with readable and unreadable rows", () => {
    const event = decodeEvent(machineSnapshot);
    expect(event.type).toBe("machineSnapshot");
    if (event.type !== "machineSnapshot") return;
    expect(event.processes.map((row) => [row.pid, row.readable])).toEqual([
      [15_933, true],
      [88, false],
    ]);
    expect(event.processes[0]?.meta?.threadId).toBe("thread-tidebreak");
  });

  // AC-01: a v3 sidecar's frames are refused by the schema, not half-read.
  it("refuses frames from a v3 sidecar", () => {
    expect(() => decodeEvent({ ...machineSnapshot, version: 3 })).toThrow();
  });
});

describe("machine resources version skew", () => {
  // AC-08: a client detects a server without the leaderboard by the missing flag.
  it("leaves the capability flag unset for older servers", () => {
    const decode = Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor);
    const descriptor = {
      environmentId: "environment-1",
      label: "Local",
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "0.0.32",
      capabilities: { repositoryIdentity: true },
    };
    expect(decode(descriptor).capabilities.machineResources).toBeUndefined();
    expect(
      decode({ ...descriptor, capabilities: { repositoryIdentity: true, machineResources: true } })
        .capabilities.machineResources,
    ).toBe(true);
  });

  // D-08: the setting defaults to on for settings written before it existed.
  it("turns machine resources on for stored settings without the key", () => {
    expect(Schema.decodeUnknownSync(ServerSettings)({}).machineResourcesEnabled).toBe(true);
  });

  // AC-08: the stream's wire frames carry either a summary or a full snapshot.
  it("tells a summary frame from a full snapshot frame", () => {
    const usage = { cpuCores: 0, memoryBytes: 0 };
    const summary = {
      readAt: "2026-12-17T13:47:00.000Z",
      intervalMs: 5_000,
      memoryMetric: "footprint",
      status: "ok",
      totals: {
        cpuCount: 18,
        cpuCoresBusy: 12.4,
        memoryTotalBytes: 68_719_476_736,
        memoryUsedBytes: 40_000_000_000,
        byKind: { thread: usage, persi: usage, app: usage, system: usage },
      },
      topOwners: [],
    };
    const decode = Schema.decodeUnknownSync(Schema.toCodecJson(MachineResourcesFrame));
    expect("summary" in decode({ summary })).toBe(true);
    expect("snapshot" in decode({ snapshot: { ...summary, owners: [], processes: [] } })).toBe(
      true,
    );
  });
});
