import { describe, expect, it } from "@effect/vitest";
import {
  MACHINE_RESOURCE_PROCESS_LIMIT,
  type MachineResourceProcess,
  type MachineProcessRow,
  type ResourceMonitorMachineSnapshotEvent,
  type MachineResourceOwner,
} from "@specweave-studio/contracts";

import {
  advanceMachineResources,
  emptyMachineResourcesState,
  frameProcesses,
  MACHINE_RESOURCES_HOT_HOLD_MS,
  MACHINE_RESOURCES_SUMMARY_MAX_BYTES,
  type MachineResourcesContext,
  type MachineResourcesModel,
  type MachineResourcesState,
  parsePsOutput,
  summaryFrame,
  summaryFrameBytes,
  topProjects,
} from "./MachineResourceModel.ts";
import type { ThreadOwnerInfo } from "./ThreadOwnerIndex.ts";

const SERVER = 100;
const PARENT = 200;
const CHILD = 300;
const T0 = 1_000_000;
const INTERVAL = 5_000;

const row = (
  pid: number,
  ppid: number,
  cpuTimeMs: number,
  options: {
    readonly childCpuTimeMs?: number;
    readonly start?: number;
    readonly memory?: number;
  } = {},
): MachineProcessRow => ({
  pid,
  ppid,
  startTimeMs: options.start ?? T0 - 60_000 + pid,
  name: `proc-${pid}`,
  readable: true,
  cpuTimeMs,
  childCpuTimeMs: options.childCpuTimeMs ?? 0,
  memoryBytes: options.memory ?? 1_000,
});

const sample = (
  atMs: number,
  processes: ReadonlyArray<MachineProcessRow>,
  host: { readonly utilization?: number | null; readonly cpuCount?: number } = {},
): ResourceMonitorMachineSnapshotEvent => ({
  version: 4,
  type: "machineSnapshot",
  requestId: `r-${atMs}`,
  sampledAtUnixMs: atMs,
  collectionDurationMicros: 1,
  memoryMetric: "footprint",
  host: {
    cpuCount: host.cpuCount ?? 8,
    cpuUtilization: host.utilization === undefined ? null : host.utilization,
    totalMemoryBytes: 16_000_000,
    availableMemoryBytes: 10_000_000,
  },
  unreadableProcessCount: 0,
  processes,
});

const thread = (threadId: string, working = false): ThreadOwnerInfo => ({
  threadId,
  title: `Thread ${threadId}`,
  projectId: "project-1",
  worktreePath: null,
  working,
  ...(working ? { activeRunId: "run-1" } : {}),
});

const context = (overrides: Partial<MachineResourcesContext> = {}): MachineResourcesContext => ({
  roots: [
    {
      key: "agent",
      pid: PARENT,
      registeredAtMs: T0,
      owner: { kind: "thread", threadId: "t-1", role: "agent" },
    },
  ],
  threads: new Map([["t-1", thread("t-1")]]),
  persi: { serverPid: SERVER },
  previewRoots: [],
  platform: "darwin",
  intervalMs: INTERVAL,
  ...overrides,
});

/** Runs samples in order; returns each model. */
function replay(
  samples: ReadonlyArray<ResourceMonitorMachineSnapshotEvent>,
  ctx = context(),
): ReadonlyArray<MachineResourcesModel> {
  let state: MachineResourcesState = emptyMachineResourcesState;
  return samples.map((entry) => {
    const next = advanceMachineResources(state, entry, ctx);
    state = next.state;
    return next.model;
  });
}

const ownerCpuMs = (models: ReadonlyArray<MachineResourcesModel>, ownerId: string) =>
  models.reduce((sum, model, index) => {
    if (index === 0) return sum;
    const elapsed = model.readAtMs - models[index - 1]!.readAtMs;
    const owner = model.owners.find((candidate) => candidate.id === ownerId);
    return sum + (owner?.cpuCores ?? 0) * elapsed;
  }, 0);

describe("child CPU credit (AC-05)", () => {
  it("puts at least 90% of a 0.5 s child that lived inside one 5 s interval on its parent's owner", () => {
    const models = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 1_000)]),
      // The child started and was reaped between the samples; only the parent's child time rose.
      sample(T0 + INTERVAL, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 1_000, { childCpuTimeMs: 500 }),
      ]),
    ]);
    expect(ownerCpuMs(models, "thread:t-1")).toBeGreaterThanOrEqual(450);
    expect(ownerCpuMs(models, "thread:t-1")).toBeLessThanOrEqual(500);
  });

  it("does not assign an exited subtree's CPU to a new process with the same PID", () => {
    const grandchild = CHILD + 1;
    const models = replay([
      sample(T0, [
        row(PARENT, SERVER, 0),
        row(CHILD, PARENT, 1_000),
        row(grandchild, CHILD, 2_000),
      ]),
      // Both descendants exited. The parent reaped their old 3 s plus 0.5 s of new work.
      sample(T0 + INTERVAL, [
        row(PARENT, SERVER, 0, { childCpuTimeMs: 3_500 }),
        row(CHILD, 1, 50, { start: T0 + 10 }),
      ]),
      // The replacement can earn credit for its own reaped child independently.
      sample(T0 + 2 * INTERVAL, [
        row(PARENT, SERVER, 0, { childCpuTimeMs: 3_500 }),
        row(CHILD, 1, 50, { start: T0 + 10, childCpuTimeMs: 400 }),
      ]),
    ]);
    expect(ownerCpuMs(models, "thread:t-1")).toBeCloseTo(500, 6);
    // The replacement's own 50 ms were used inside the interval it was born in (1922).
    expect(ownerCpuMs(models, "app:proc-300")).toBeCloseTo(450, 6);
  });

  it("counts a process born inside an interval at first sight, and not again when it is reaped (1922)", () => {
    const born = { start: T0 + 1_000 };
    const models = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 1_000)]),
      // The child started after the last sample and has used 3 s; it also reaped 1 s of its own.
      sample(T0 + INTERVAL, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 1_000),
        row(CHILD, PARENT, 3_000, { ...born, childCpuTimeMs: 1_000 }),
      ]),
      sample(T0 + 2 * INTERVAL, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 1_000),
        row(CHILD, PARENT, 5_000, { ...born, childCpuTimeMs: 1_000 }),
      ]),
      // It exits: the parent reaps its whole 6.5 s life, of which 0.5 s is new.
      sample(T0 + 3 * INTERVAL, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 1_000, { childCpuTimeMs: 6_500 }),
      ]),
    ]);
    const owner = (index: number) => models[index]!.owners.find((o) => o.id === "thread:t-1")!;
    expect(owner(1).cpuCores * INTERVAL).toBeCloseTo(4_000, 6);
    expect(owner(1).finishedCpuCores! * INTERVAL).toBeCloseTo(1_000, 6);
    expect(owner(2).finishedCpuCores).toBeUndefined();
    expect(owner(3).finishedCpuCores! * INTERVAL).toBeCloseTo(500, 6);
    expect(ownerCpuMs(models, "thread:t-1")).toBeCloseTo(6_500, 6);
  });

  it("never counts more CPU for a newborn than the interval could hold", () => {
    const models = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 0)], { cpuCount: 2 }),
      // A clock step makes an old process look newly born.
      sample(
        T0 + INTERVAL,
        [row(SERVER, 1, 0), row(PARENT, SERVER, 0), row(CHILD, PARENT, 900_000, { start: T0 + 1 })],
        { cpuCount: 2 },
      ),
    ]);
    expect(ownerCpuMs(models, "thread:t-1")).toBeLessThanOrEqual(2 * INTERVAL);
  });

  it("does not hand a newborn's capped CPU to its parent when it is reaped", () => {
    const models = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 0)], { cpuCount: 2 }),
      sample(
        T0 + INTERVAL,
        [row(SERVER, 1, 0), row(PARENT, SERVER, 0), row(CHILD, PARENT, 900_000, { start: T0 + 1 })],
        { cpuCount: 2 },
      ),
      sample(
        T0 + 2 * INTERVAL,
        [row(SERVER, 1, 0), row(PARENT, SERVER, 0, { childCpuTimeMs: 900_000 })],
        { cpuCount: 2 },
      ),
    ]);
    expect(ownerCpuMs(models, "thread:t-1")).toBeLessThanOrEqual(2 * INTERVAL);
  });

  it("expires a grandchild reaped by init without suppressing later children or ancestors", () => {
    const models = replay(
      [
        sample(T0, [
          row(SERVER, 1, 0),
          row(PARENT, SERVER, 0),
          row(CHILD, PARENT, 1000),
          row(CHILD + 1, CHILD, 2000),
        ]),
        // Only the direct child was reaped here. Its orphan was reaped elsewhere.
        sample(T0 + INTERVAL, [
          row(SERVER, 1, 0),
          row(PARENT, SERVER, 0, { childCpuTimeMs: 1000 }),
        ]),
        sample(T0 + 2 * INTERVAL, [
          row(SERVER, 1, 0),
          row(PARENT, SERVER, 0, { childCpuTimeMs: 1000 }),
        ]),
        sample(T0 + 3 * INTERVAL, [
          row(SERVER, 1, 0),
          row(PARENT, SERVER, 0, { childCpuTimeMs: 1500 }),
        ]),
        // The server reaps the parent and another, unseen child worth 250 ms.
        sample(T0 + 4 * INTERVAL, [row(SERVER, 1, 0, { childCpuTimeMs: 1750 })]),
      ],
      context({ platform: "linux" }),
    );
    expect(ownerCpuMs(models, "thread:t-1")).toBeCloseTo(500, 6);
    expect(ownerCpuMs(models, "persi")).toBeCloseTo(250, 6);
  });

  it("adds no more than 10% over the true CPU of a busy child that spans three samples, even reaped late", () => {
    const childStart = T0 + 1_000;
    const child = (cpuTimeMs: number) => row(CHILD, PARENT, cpuTimeMs, { start: childStart });
    // The child runs one full core from T0+1 s to T0+17 s: 16 s of CPU in all. It is first
    // seen with 4 s already used, and its parent reaps it one sample after it exits.
    const trueChildMs = 16_000;
    const models = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 0)]),
      sample(T0 + 5_000, [row(SERVER, 1, 0), row(PARENT, SERVER, 0), child(4_000)]),
      sample(T0 + 10_000, [row(SERVER, 1, 0), row(PARENT, SERVER, 0), child(9_000)]),
      sample(T0 + 15_000, [row(SERVER, 1, 0), row(PARENT, SERVER, 0), child(14_000)]),
      sample(T0 + 20_000, [row(SERVER, 1, 0), row(PARENT, SERVER, 0)]),
      sample(T0 + 25_000, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 0, { childCpuTimeMs: trueChildMs }),
      ]),
    ]);
    const counted = ownerCpuMs(models, "thread:t-1");
    expect(counted).toBeLessThanOrEqual(trueChildMs * 1.1);
    // The part before first sight and after the last sample comes back through the credit.
    expect(counted).toBeGreaterThanOrEqual(trueChildMs * 0.9);
  });
});

describe("child CPU from before sampling began", () => {
  it("credits only what a child used after the first sample, not its whole life, when it exits", () => {
    const longRunning = row(CHILD, PARENT, 100_000, { start: T0 - 30_000 });
    const models = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 0), longRunning]),
      // It used 0.5 s more, then exited; the parent reaped its 100.5 s.
      sample(T0 + INTERVAL, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 0, { childCpuTimeMs: 100_500 }),
      ]),
    ]);
    expect(ownerCpuMs(models, "thread:t-1")).toBeCloseTo(500, 6);
  });
});

describe("owner action identity and process privacy", () => {
  it("ties a confirmation to the registered process start, independent of CPU changes", () => {
    const ctx = context({ threads: new Map([["t-1", thread("t-1", true)]]) });
    const [before, next, replacement] = replay(
      [0, 1, 2].map((i) =>
        sample(T0 + i * INTERVAL, [
          row(PARENT, SERVER, i * 100, { start: i < 2 ? T0 - 4000 : T0 - 1 }),
        ]),
      ),
      ctx,
    ).map((m) => m.owners.find((o) => o.id === "thread:t-1")!.actionRevision);
    expect(before).toBeTruthy();
    expect(next).toBe(before);
    expect(replacement).not.toBe(before);
  });

  it("keeps raw arguments and paths off the diagnostic stream", () => {
    const [model] = replay([
      sample(T0, [
        {
          ...row(834, 1, 0),
          meta: { command: "client --option private-value", cwd: "/private-value" },
        },
      ]),
    ]);
    expect(JSON.stringify(model!.processes)).not.toContain("private-value");
  });
});

describe("owners and the system residual (AC-06)", () => {
  it("gives the system owner what the host reports beyond readable rows, never below zero", () => {
    const [, model] = replay([
      sample(T0, [row(SERVER, 1, 0), row(PARENT, SERVER, 0, { memory: 2_000_000 })], {
        utilization: null,
      }),
      sample(
        T0 + INTERVAL,
        [row(SERVER, 1, 0), row(PARENT, SERVER, 5_000, { memory: 2_000_000 })],
        { utilization: 0.5 },
      ),
    ]);
    const system = model!.owners.find((owner) => owner.id === "system")!;
    // Host busy 4 cores (0.5 of 8), readable rows 1 core.
    expect(system.cpuCores).toBeCloseTo(3, 6);
    // Used 6 MB, readable rows 2.001 MB.
    expect(system.memoryBytes).toBe(6_000_000 - 2_001_000);
    expect(model!.totals.cpuCoresBusy).toBeCloseTo(4, 6);
    expect(model!.totals.byKind.thread.cpuCores).toBeCloseTo(1, 6);
  });

  it("names a hot owner only after it stays above a quarter of the cores for 15 s", () => {
    const busy = (index: number) => [row(SERVER, 1, 0), row(PARENT, SERVER, index * 3 * INTERVAL)];
    const samples = Array.from({ length: 5 }, (_, index) =>
      sample(T0 + index * INTERVAL, busy(index), { utilization: 3 / 8 }),
    );
    const models = replay(samples);
    // 3 of 8 cores from the second sample (T0+5 s) on; 15 s later is the fifth.
    expect(models.map((model) => model.hotOwnerId)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "thread:t-1",
    ]);
    expect(models[4]!.readAtMs - models[1]!.readAtMs).toBe(MACHINE_RESOURCES_HOT_HOLD_MS);
  });

  it("offers thread actions only for what the thread has, and none for app or Persi owners", () => {
    const ctx = context({
      threads: new Map([["t-1", thread("t-1", true)]]),
      roots: [
        ...context().roots,
        {
          key: "term",
          pid: CHILD,
          registeredAtMs: T0,
          owner: { kind: "thread", threadId: "t-1", role: "terminal", terminalId: "term-1" },
        },
      ],
      previewRoots: [
        {
          rootPid: 400,
          owner: { _tag: "thread", threadId: "t-1" },
          threadIds: ["t-1"],
          shares: [{ threadId: "t-1", share: 1 }],
          tabs: [
            {
              threadId: "t-1",
              tabId: "tab-1",
              title: "",
              url: "",
              paused: true,
              lastUsedAt: 0,
              hasViewer: false,
            },
          ],
        },
      ],
    });
    const [model] = replay(
      [
        sample(T0, [
          row(SERVER, 1, 0),
          row(PARENT, SERVER, 0),
          row(CHILD, SERVER, 0),
          row(500, 1, 0),
        ]),
      ],
      ctx,
    );
    const owner = model!.owners.find((candidate) => candidate.id === "thread:t-1")!;
    expect(owner.actions).toEqual([
      "open-thread",
      "stop-thread",
      "close-preview",
      "resume-preview",
      "close-terminal",
    ]);
    expect(owner.flags).toEqual(["paused-preview"]);
    expect(model!.ownerTerminals.get("thread:t-1")).toEqual(["term-1"]);
    for (const other of model!.owners.filter((candidate) => candidate.kind !== "thread")) {
      expect(other.actions).toEqual([]);
    }
  });
});

describe("shared preview browser (AC-04, AC-15)", () => {
  const BROWSER = 400;
  const GPU = 401;
  const tab = (threadId: string, tabId: string, fields: { paused?: boolean } = {}) => ({
    threadId,
    tabId,
    title: "",
    url: "",
    paused: fields.paused ?? false,
    lastUsedAt: 0,
    hasViewer: false,
  });
  // t-1 has its agent process; t-2 has only a tab in the shared browser.
  const ctx = context({
    threads: new Map([
      ["t-1", thread("t-1")],
      ["t-2", thread("t-2")],
    ]),
    roots: [
      ...context().roots,
      {
        key: "preview",
        pid: BROWSER,
        registeredAtMs: T0,
        owner: {
          kind: "shared-preview",
          ownerId: "preview-shared:400",
          threadIds: ["t-1", "t-2"],
          role: "preview-browser",
        },
      },
    ],
    previewRoots: [
      {
        rootPid: BROWSER,
        owner: { _tag: "shared", threadIds: ["t-1", "t-2"] },
        threadIds: ["t-1", "t-2"],
        shares: [],
        tabs: [tab("t-1", "tab-a"), tab("t-2", "tab-b", { paused: true })],
      },
    ],
  });
  // The GPU child of the browser burns 2 cores over the interval; nobody views either tab.
  const models = replay(
    [
      sample(T0, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 0),
        row(BROWSER, SERVER, 0),
        row(GPU, BROWSER, 0),
      ]),
      sample(T0 + INTERVAL, [
        row(SERVER, 1, 0),
        row(PARENT, SERVER, 0),
        row(BROWSER, SERVER, 0),
        row(GPU, BROWSER, 2 * INTERVAL),
      ]),
    ],
    ctx,
  );
  const model = models.at(-1)!;
  const byId = (id: string) => model.owners.find((candidate) => candidate.id === id);

  it("puts Close and Pause on each thread's own owner and none on the shared browser", () => {
    expect(byId("thread:t-1")!.actions).toEqual(["open-thread", "close-preview", "pause-preview"]);
    expect(byId("thread:t-2")!.actions).toEqual(["open-thread", "close-preview", "resume-preview"]);
    const shared = byId("preview-shared:400")!;
    expect(shared.actions).toEqual([]);
    expect(shared.detail).toBe("Shared by 2 threads: Thread t-1, Thread t-2");
    expect(shared.cpuCores).toBeCloseTo(2);
    // No tab in view above one core flags the browser; the paused tab flags its thread.
    expect(shared.flags).toEqual(["hidden-preview"]);
    expect(byId("thread:t-2")!.flags).toEqual(["paused-preview"]);
    expect(byId("thread:t-1")!.flags).toEqual([]);
    expect(model.ownerTabs.get("thread:t-1")!.map((entry) => entry.tabId)).toEqual(["tab-a"]);
    expect(model.ownerTabs.get("thread:t-2")!.map((entry) => entry.tabId)).toEqual(["tab-b"]);
  });

  it("gives a thread with only a tab a zero-CPU owner named from the thread index", () => {
    expect(byId("thread:t-2")).toMatchObject({
      kind: "thread",
      threadId: "t-2",
      label: "Thread t-2",
      projectId: "project-1",
      detail: "Preview tab in a shared browser",
      cpuCores: 0,
      memoryBytes: 0,
      processCount: 0,
      threadWorking: false,
    });
  });

  it("keeps the shared browser unflagged when one of its tabs has a viewer", () => {
    const viewed = context({
      ...ctx,
      previewRoots: [
        {
          ...ctx.previewRoots[0]!,
          tabs: [{ ...tab("t-1", "tab-a"), hasViewer: true }, tab("t-2", "tab-b")],
        },
      ],
    });
    const [, last] = replay(
      [
        sample(T0, [row(SERVER, 1, 0), row(BROWSER, SERVER, 0), row(GPU, BROWSER, 0)]),
        sample(T0 + INTERVAL, [
          row(SERVER, 1, 0),
          row(BROWSER, SERVER, 0),
          row(GPU, BROWSER, 2 * INTERVAL),
        ]),
      ],
      viewed,
    );
    expect(last!.owners.find((owner) => owner.id === "preview-shared:400")!.flags).toEqual([]);
  });
});

it("does not inspect preview arguments until a full view needs the process list", () => {
  let reads = 0;
  const preview = {
    ...row(PARENT, SERVER, 50),
    meta: {
      get command() {
        reads += 1;
        return "browser --type=gpu-process";
      },
    },
  };
  const ctx = context({
    roots: [
      {
        key: "preview",
        pid: PARENT,
        owner: { kind: "thread", threadId: "t-1", role: "preview-browser" },
      },
    ],
  });
  const result = advanceMachineResources(emptyMachineResourcesState, sample(T0, [preview]), ctx);
  summaryFrame({ status: "ok", model: result.model });
  expect(reads).toBe(0);
  const rows = result.model.processes;
  expect(rows[0]?.detail).toBe("Preview GPU");
  expect(result.model.processes).toBe(rows);
  expect(reads).toBe(1);
});

describe("project rollups in the summary (1922)", () => {
  const owner = (id: string, extra: Partial<MachineResourceOwner> = {}): MachineResourceOwner => ({
    id,
    kind: "thread",
    label: id,
    projectId: "p-1" as never,
    projectTitle: "Atlas",
    threadWorking: false,
    cpuCores: 1,
    memoryBytes: 100,
    processCount: 2,
    flags: [],
    actions: [],
    ...extra,
  });

  it("adds each project's threads, counts the working ones and leaves shared browsers out", () => {
    const projects = topProjects([
      owner("a", { cpuCores: 2, threadWorking: true }),
      owner("b"),
      owner("c", { projectId: "p-2" as never, projectTitle: "Borealis", cpuCores: 5 }),
      owner("shared", { shared: true, cpuCores: 9 }),
      (({ projectId: _p, ...rest }) => rest)(owner("no-project", { cpuCores: 9 })),
      { ...owner("app"), kind: "app" },
    ]);
    expect(projects).toEqual([
      {
        projectId: "p-2",
        title: "Borealis",
        threadCount: 1,
        workingCount: 0,
        cpuCores: 5,
        memoryBytes: 100,
        processCount: 2,
      },
      {
        projectId: "p-1",
        title: "Atlas",
        threadCount: 2,
        workingCount: 1,
        cpuCores: 3,
        memoryBytes: 200,
        processCount: 4,
      },
    ]);
  });
});

describe("summary frame size (AC-13)", () => {
  it("stays under 4 KB with long titles and long thread ids, and keeps the hot owner", () => {
    const longId = (index: number) => `${"x".repeat(400)}-${index}`;
    const threads = new Map(
      Array.from({ length: 8 }, (_, index) => [
        longId(index),
        { ...thread(longId(index)), title: "T".repeat(500), projectTitle: "P".repeat(500) },
      ]),
    );
    const roots = Array.from({ length: 8 }, (_, index) => ({
      key: `agent-${index}`,
      pid: 1_000 + index,
      registeredAtMs: T0,
      owner: { kind: "thread" as const, threadId: longId(index), role: "agent" as const },
    }));
    const processes = (step: number) => [
      row(SERVER, 1, 0),
      // Owner 7 is the busiest, so it is hot after 15 s.
      ...roots.map((root, index) =>
        row(root.pid, SERVER, step * INTERVAL * (index === 7 ? 4 : 0.1)),
      ),
    ];
    const models = replay(
      Array.from({ length: 5 }, (_, step) =>
        sample(T0 + step * INTERVAL, processes(step), { utilization: 0.9 }),
      ),
      context({ roots, threads }),
    );
    const last = models.at(-1)!;
    expect(last.hotOwnerId).toBe(`thread:${longId(7)}`);
    const frame = summaryFrame({ status: "ok", model: last });
    expect(summaryFrameBytes(frame)).toBeLessThanOrEqual(MACHINE_RESOURCES_SUMMARY_MAX_BYTES);
    expect(frame.summary.hotOwnerId).toBe(`thread:${longId(7)}`);
    expect(frame.summary.topOwners.map((owner) => owner.id)).toContain(`thread:${longId(7)}`);
    for (const owner of frame.summary.topOwners) expect(owner.label.length).toBeLessThanOrEqual(80);
  });
});

describe("processes in the full frame (AC-12)", () => {
  it("keeps an idle terminal shell and a preview tab when busier processes fill the 200", () => {
    const proc = (pid: number, cpuCores: number, extra: Partial<MachineResourceProcess> = {}) =>
      ({
        pid,
        startTimeMs: 1,
        ppid: 1,
        ownerId: "app:x",
        name: `p${pid}`,
        role: "other",
        cpuCores,
        memoryBytes: 0,
        ...extra,
      }) satisfies MachineResourceProcess;
    const busy = Array.from({ length: 300 }, (_, index) => proc(1_000 + index, 1 - index / 1_000));
    const shell = proc(9, 0, { ownerId: "thread:t", role: "terminal", terminalId: "term-1" });
    const tab = proc(10, 0, {
      ownerId: "thread:t",
      role: "preview-tab",
      previewTabId: "tab-1" as never,
    });
    const kept = frameProcesses([...busy, shell, tab]);
    expect(kept).toHaveLength(MACHINE_RESOURCE_PROCESS_LIMIT);
    expect(kept.map((p) => p.pid)).toContain(9);
    expect(kept.map((p) => p.pid)).toContain(10);
    // The rest are the busiest, in the model's order.
    expect(kept[0]!.pid).toBe(1_000);
    expect(kept.at(-3)!.pid).toBe(1_000 + MACHINE_RESOURCE_PROCESS_LIMIT - 3);
  });
});

describe("ps naming (AC-06)", () => {
  it("parses ps lines, keeping commands with spaces", () => {
    const rows = parsePsOutput("  12  3.5  2048 /usr/sbin/a b\n  13 0.0 0 kernel_task\nbad\n");
    expect(rows.get(12)).toEqual({
      pid: 12,
      cpuPercent: 3.5,
      residentBytes: 2048 * 1024,
      command: "/usr/sbin/a b",
    });
    expect(rows.get(13)?.command).toBe("kernel_task");
    expect(rows.size).toBe(2);
  });
});
