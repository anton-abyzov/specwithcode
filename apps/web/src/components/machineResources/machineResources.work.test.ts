import type { MachineResourceOwner, MachineResourceProcess } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { hotThreadSummary, leaderboardSnapshot } from "./machineResources.fixtures";
import {
  diskState,
  finishedCores,
  formatDiskBytes,
  ownerProcessList,
  persiOverhead,
  processTitle,
  projectProcessList,
  projectRows,
  topConsumers,
} from "./machineResources.work";

const GIB = 1024 ** 3;
const disk = (availableGb: number, totalGb: number) =>
  diskState({ disk: { availableBytes: availableGb * GIB, totalBytes: totalGb * GIB } });

describe("disk space", () => {
  it("formats free and total in the app's units", () => {
    expect(formatDiskBytes(372.57 * GIB)).toBe("373 GB");
    expect(formatDiskBytes(1857.95 * GIB)).toBe("1.81 TB");
    expect(formatDiskBytes(42.25 * GIB)).toBe("42.3 GB");
    expect(formatDiskBytes(0.5 * GIB)).toBe("512 MB");
    expect(disk(372.57, 1857.95)).toMatchObject({
      level: "ok",
      caption: "373 GB free of 1.81 TB",
      percentUsed: 80,
      warning: null,
    });
  });

  it.each([
    [200, 1000, "ok"],
    [99, 1000, "low"],
    [24, 200, "low"],
    [49, 1000, "critical"],
    [9, 100, "critical"],
    [30, 256, "ok"],
  ] as const)("%i GB free of %i GB is %s", (free, total, level) => {
    expect(disk(free, total)?.level).toBe(level);
  });

  it("says low space in words and hides when there is no reading", () => {
    expect(disk(8, 500)?.warning).toBe("Almost full");
    expect(disk(8, 500)?.description).toContain("8.0 GB free of 500 GB");
    expect(diskState({})).toBeNull();
    expect(diskState({ disk: { availableBytes: 0, totalBytes: 0 } })).toBeNull();
  });
});

describe("projects and Persi's own cost", () => {
  const project = (title: string, cpuCores: number, workingCount: number) => ({
    projectId: `p-${title}` as never,
    title,
    threadCount: 3,
    workingCount,
    cpuCores,
    memoryBytes: 2 * GIB,
    processCount: 12,
  });

  it("lists busy projects with their work status and drops idle silent ones", () => {
    const rows = projectRows({
      topProjects: [project("Atlas", 4.2, 2), project("", 0.4, 0), project("Quiet", 0, 0)],
    });
    expect(rows.map((row) => [row.label, row.detail, row.cpu])).toEqual([
      ["Atlas", "3 threads · 2 working · 12 processes", "4.2 cores"],
      ["Untitled project", "3 threads · idle · 12 processes", "0.40 cores"],
    ]);
    expect(projectRows({})).toEqual([]);
  });

  it("states what Persi itself uses", () => {
    const usage = { cpuCores: 0, memoryBytes: 0 };
    expect(
      persiOverhead({
        byKind: {
          thread: usage,
          app: usage,
          system: usage,
          persi: { cpuCores: 0.54, memoryBytes: 3.2 * GIB },
        },
      }),
    ).toBe("Persi itself: 0.54 cores · 3.2 GB RAM");
  });
});

describe("top consumers", () => {
  const owner = (id: string, extra: Partial<MachineResourceOwner> = {}): MachineResourceOwner => ({
    id,
    kind: "thread",
    label: `Thread ${id}`,
    cpuCores: 1,
    memoryBytes: GIB,
    processCount: 3,
    flags: [],
    actions: [],
    ...extra,
  });
  const process = (
    pid: number,
    ownerId: string,
    cpuCores: number,
    extra: Partial<MachineResourceProcess> = {},
  ): MachineResourceProcess => ({
    pid: pid as never,
    startTimeMs: 1 as never,
    ppid: 1 as never,
    ownerId,
    name: "node",
    role: "other",
    cpuCores,
    memoryBytes: GIB,
    ...extra,
  });

  it("ranks live processes and finished children together and names their owner", () => {
    const rows = topConsumers({
      owners: [
        owner("a", { projectTitle: "Atlas", finishedCpuCores: 2.5 }),
        owner("b", { finishedCpuCores: 0.04 }),
        owner("apps", { kind: "app", label: "Xcode" }),
      ],
      processes: [
        process(1, "a", 0.8, { detail: "runs tsc" }),
        process(2, "apps", 4.6, { name: "swift-frontend" }),
        process(3, "b", 0.05),
      ],
    });
    expect(rows.map((row) => [row.name, row.ownerLabel, row.cpuCores, row.finished])).toEqual([
      ["swift-frontend", "Xcode", 4.6, false],
      ["Short-lived processes", "Thread a", 2.5, true],
      ["node", "Thread a", 0.8, false],
    ]);
    expect(rows[1]?.projectTitle).toBe("Atlas");
  });

  it("reads the finished share only when the server sends one worth showing", () => {
    expect(finishedCores({ finishedCpuCores: 1.36 })).toBe(1.36);
    expect(finishedCores({ finishedCpuCores: 0.001 })).toBeNull();
    expect(finishedCores({})).toBeNull();
  });

  it("puts the program beside a runtime's name", () => {
    expect(processTitle({ name: "node", detail: "runs vitest" })).toBe("node · vitest");
    expect(processTitle({ name: "claude", detail: "Agent session" })).toBe("claude");
  });
});

describe("processes under a popover row", () => {
  const owners = leaderboardSnapshot.owners;
  const preview = owners.find((owner) => owner.id === "thread:thread-light")!;
  const build = owners.find((owner) => owner.id === "thread:thread-build")!;

  it("waits for the first full reading", () => {
    expect(ownerProcessList(preview, null, false)).toMatchObject({ ready: false, lines: [] });
  });

  it("lists an owner's busiest processes first and counts the rest", () => {
    const list = ownerProcessList(preview, leaderboardSnapshot, false);
    expect(list.lines.map((line) => [line.title, line.cpu, line.memory])).toEqual([
      ["Preview tab: Lighthouse Run • Cast studio", "12.4 cores", "0.5 GB"],
      ["Preview tab renderer", "0.01 cores", "0.5 GB"],
      ["codex app-server", "0.00 cores", "0.9 GB"],
      ["node server.mjs", "0.00 cores", "0.1 GB"],
    ]);
    expect(list.lines[2]!.detail).toBe("agent session");
    expect(list.hidden).toBe(1);
    expect(list.unlisted).toBe(6);
    expect(ownerProcessList(preview, leaderboardSnapshot, true).lines).toHaveLength(5);
  });

  it("shows nothing as listed while the full reading is unavailable", () => {
    const failed = { ...leaderboardSnapshot, status: "unavailable" as const, processes: [] };
    expect(ownerProcessList(preview, failed, false)).toMatchObject({ ready: false, unlisted: 0 });
  });

  it("says so when an idle thread's processes are still busy, and only then", () => {
    expect(ownerProcessList(preview, leaderboardSnapshot, false).note).toBe(
      "The agent is idle. Processes it started are still running.",
    );
    expect(ownerProcessList(build, leaderboardSnapshot, false).note).toBeNull();
    expect(
      ownerProcessList({ ...preview, cpuCores: 0.02 }, leaderboardSnapshot, false).note,
    ).toBeNull();
  });

  it("names the program in the title and ranks short-lived processes by their CPU", () => {
    const list = ownerProcessList(build, leaderboardSnapshot, false);
    expect(list.lines.map((line) => line.title)).toEqual([
      "node · vp",
      "swift-frontend",
      "swift-frontend",
      "Short-lived processes",
    ]);
    expect(list.lines[0]!.detail).toBeNull();
    expect(list.lines[3]).toMatchObject({ cpu: "0.72 cores", memory: null, finished: true });
  });

  it("lists a project's processes across its threads with each thread's title", () => {
    const project = hotThreadSummary.topProjects![0]!;
    const list = projectProcessList(project, leaderboardSnapshot, false);
    expect(list.lines[0]).toMatchObject({
      title: "Preview tab: Lighthouse Run • Cast studio",
      detail: "GPU process, software WebGL · Character demo with WebGL",
    });
    expect(list.note).toBe("No thread here is working. Processes they started are still running.");
  });
});
