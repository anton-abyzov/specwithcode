// @vitest-environment jsdom
import type { EnvironmentId } from "@specweave-studio/contracts";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const runtime = vi.hoisted(() => ({
  /** `${environmentId}:${threadId}` to increment id. */
  links: new Map<string, string>(),
  answered: true,
  reads: [] as string[][],
}));
const cache = new Map<string, unknown>();
vi.mock("../../../studio/useThreadIncrementProgress", () => ({
  useThreadIncrementState: (input: { environmentId: string; threadIds: string[] }) => {
    const key = `${input.environmentId}|${input.threadIds.join(",")}|${runtime.answered}`;
    let state = cache.get(key);
    if (!state) {
      runtime.reads.push(input.threadIds);
      const progress = new Map<string, { incrementId: string }>();
      for (const id of input.threadIds) {
        const incrementId = runtime.links.get(`${input.environmentId}:${id}`);
        if (incrementId) progress.set(id, { incrementId });
      }
      cache.set(key, (state = { progress, unplanned: new Set(), answered: runtime.answered }));
    }
    return state;
  },
}));
const ENVIRONMENTS = {
  environments: [
    { environmentId: "host", label: "Desk" },
    { environmentId: "other", label: "Rack" },
  ],
};
vi.mock("../../../state/environments", () => ({ useEnvironments: () => ENVIRONMENTS }));
const NONE = new Set<string>();
const NO_NOTES = new Map();
vi.mock("../../../studio/unreachableHosts", () => ({
  useUnreachableHosts: () => NONE,
  useHostReachStates: () => NO_NOTES,
  useHostDownNotes: () => NO_NOTES,
}));
const nickname = (id: string, label?: string | null) => label ?? id;
vi.mock("../../../studio/machineNickname", () => ({ useMachineNicknames: () => nickname }));
const identity = (id: string) => ({ color: id === "host" ? "violet" : "teal" });
vi.mock("../../../studio/machineIdentity", () => ({ useMachineIdentities: () => identity }));

const { BOARD_THREAD_PAGES, BoardThreadLines, useBoardThreads } = await import("./BoardThreads");

const thread = (id: string, environmentId: string, extra: object = {}) =>
  ({
    id,
    environmentId,
    projectId: "atlas",
    title: `Thread ${id}`,
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    settledOverride: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: "2026-11-14T08:00:00Z",
    updatedAt: "2026-11-14T09:00:00Z",
    ...extra,
  }) as unknown as EnvironmentThreadShell;

describe("useBoardThreads", () => {
  let root: Root;
  let container: HTMLDivElement;
  let seen: ReturnType<typeof useBoardThreads>;
  function Probe({
    threads,
    allShells,
    coordinatorIds,
  }: {
    threads: EnvironmentThreadShell[];
    allShells?: EnvironmentThreadShell[];
    coordinatorIds?: ReadonlySet<string>;
  }) {
    seen = useBoardThreads({
      environmentId: "host" as EnvironmentId,
      threads,
      allShells,
      coordinatorIds,
    });
    return <>{seen.loaders}</>;
  }
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    runtime.links = new Map();
    runtime.answered = true;
    runtime.reads = [];
    cache.clear();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  it("joins threads on this machine and on others to their increment, by folder name", async () => {
    runtime.links = new Map([
      ["host:a", "0002-build"],
      ["host:moved", "0002-build"],
      ["host:gone", "0002-build"],
      ["other:b", "0002-build"],
    ]);
    const threads = [
      thread("a", "host", { runtime: { status: "running" } }),
      thread("moved", "host", {
        hasPendingUserInput: true,
        source: {
          ownerMachineId: "host",
          executionMachineId: "other",
          executionMachineLabel: "Rack",
        },
      }),
      thread("b", "other"),
      thread("free", "host"),
      thread("gone", "host", { archivedAt: "2026-11-14T09:30:00Z" }),
    ];
    await act(async () => root.render(<Probe threads={threads} />));
    // One read per machine; the archived thread is not asked about.
    expect(runtime.reads.map((ids) => ids.toSorted())).toEqual([["a", "free", "moved"], ["b"]]);
    expect([...seen.byIncrement.keys()]).toEqual(["0002-build"]);
    const lines = seen.byIncrement.get("0002-build")!;
    // The one that needs the person leads; the archived and the unlinked are left out.
    expect(lines.map((line) => line.thread.id)).toEqual(["moved", "a", "b"]);
    expect(lines[0]).toMatchObject({ tone: "waiting", color: "teal" });
    expect(lines[0]!.machine).toMatchObject({ moved: true, label: "Desk → Rack" });
    expect(lines[1]).toMatchObject({ color: "violet" });
    expect(lines[1]!.machine.moved).toBe(false);
    expect(lines[2]).toMatchObject({ color: "teal" });
    expect(seen.multiMachine).toBe(true);
    expect(seen.answered).toBe(true);
  });

  it("stays on one machine's quiet look and passes on that the read has not answered", async () => {
    runtime.answered = false;
    await act(async () => root.render(<Probe threads={[thread("a", "host")]} />));
    expect(seen.byIncrement.size).toBe(0);
    expect(seen.multiMachine).toBe(false);
    expect(seen.answered).toBe(false);
  });

  it("reads a long project in pages that hold still when one thread changes", async () => {
    const make = (extra: EnvironmentThreadShell[] = []) => [
      ...Array.from({ length: 150 }, (_, index) =>
        thread(`old${index}`, "host", { settledOverride: "settled" }),
      ),
      thread("busy", "host", { runtime: { status: "running" } }),
      ...extra,
    ];
    runtime.links = new Map([
      ["host:busy", "0002-build"],
      ["host:old149", "0001-plan"],
    ]);
    await act(async () => root.render(<Probe threads={make()} />));
    // 151 threads: four pages, none past the read's limit, every thread in one.
    expect(runtime.reads).toHaveLength(4);
    expect(runtime.reads.every((ids) => ids.length <= 100)).toBe(true);
    expect(runtime.reads.flat()).toHaveLength(151);
    expect([...seen.byIncrement.keys()].toSorted()).toEqual(["0001-plan", "0002-build"]);
    expect(seen.answered).toBe(true);

    // The same threads in a new array: nothing is read again.
    await act(async () => root.render(<Probe threads={make()} />));
    expect(runtime.reads).toHaveLength(4);
    // A new thread changes one page only.
    await act(async () => root.render(<Probe threads={make([thread("new", "host")])} />));
    expect(runtime.reads).toHaveLength(5);
    expect(runtime.reads[4]).toContain("new");
    expect(seen.answered).toBe(true);
  });

  it("stops calling cards free when a machine has more threads than it reads", async () => {
    const threads = Array.from({ length: BOARD_THREAD_PAGES * 100 + 200 }, (_, index) =>
      thread(`t${index}`, "host"),
    );
    await act(async () => root.render(<Probe threads={threads} />));
    expect(runtime.reads).toHaveLength(BOARD_THREAD_PAGES);
    expect(runtime.reads.every((ids) => ids.length <= 100)).toBe(true);
    expect(seen.answered).toBe(false);
    expect(seen.cut).toBe(true);
  });

  it("still knows every card when only resolved threads go unread", async () => {
    // A long-lived project: far more threads than are read, nearly all of them resolved.
    const threads = Array.from({ length: BOARD_THREAD_PAGES * 100 + 700 }, (_, index) =>
      thread(`t${index}`, "host", index < 40 ? {} : { settledOverride: "settled" }),
    );
    await act(async () => root.render(<Probe threads={threads} />));
    expect(runtime.reads).toHaveLength(BOARD_THREAD_PAGES);
    expect(runtime.reads.every((ids) => ids.length <= 100)).toBe(true);
    // Every thread that is not resolved was read; resolved ones decide nothing.
    const read = new Set(runtime.reads.flat());
    expect(Array.from({ length: 40 }, (_, index) => read.has(`t${index}`))).not.toContain(false);
    expect(seen.cut).toBe(false);
    expect(seen.answered).toBe(true);
  });

  it("keeps a custom coordinator worker in Needs you while suppressing a nested subagent question", async () => {
    runtime.links = new Map([
      ["host:coord-worker", "0003-notify"],
      ["host:nested-sub", "0003-notify"],
    ]);
    const customCoordinator = thread("custom-coord", "host", {
      runtime: { status: "running" },
    });
    const coordinatorWorker = thread("coord-worker", "host", {
      runtime: { status: "running" },
      hasPendingUserInput: true,
      lineage: {
        rootThreadId: "custom-coord",
        parentThreadId: "custom-coord",
        relationshipToParent: "subagent",
      },
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: {
          id: "ask-user:worker:1",
          kind: "user_input",
          createdAt: "2026-11-14T09:00:00Z",
        },
      },
    });
    const nestedSubagent = thread("nested-sub", "host", {
      hasPendingUserInput: true,
      lineage: {
        rootThreadId: "custom-coord",
        parentThreadId: "coord-worker",
        relationshipToParent: "subagent",
      },
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: {
          id: "ask-user:nested:1",
          kind: "user_input",
          createdAt: "2026-11-14T09:00:00Z",
        },
      },
    });
    await act(async () =>
      root.render(
        <Probe
          threads={[customCoordinator, coordinatorWorker, nestedSubagent]}
          coordinatorIds={new Set(["custom-coord"])}
        />,
      ),
    );
    const lines = seen.byIncrement.get("0003-notify")!;
    const workerLine = lines.find((line) => line.thread.id === "coord-worker");
    const nestedLine = lines.find((line) => line.thread.id === "nested-sub");
    expect(workerLine?.needsYou).toBe(true);
    expect(workerLine?.wait?.reason).toBe("input");
    expect(nestedLine?.needsYou).toBe(false);
    expect(nestedLine?.wait).toBeNull();
  });

  it("classifies a thread waiting on a peer thread or watched PR as background waiting on Board", async () => {
    runtime.links = new Map([
      ["host:parent", "0004-deps"],
      ["host:pr-watch", "0004-deps"],
    ]);
    const freshNow = new Date().toISOString();
    const peer = thread("peer-1", "host", {
      title: "Build pipeline",
      updatedAt: freshNow,
      runtime: { status: "running", activityStartedAt: freshNow, updatedAt: freshNow },
    });
    const waitingOnPeer = thread("parent", "host", {
      runtime: { status: "waiting", updatedAt: new Date().toISOString() },
      activeWork: {
        kind: "wait",
        label: "Waiting on peer",
        startedAt: new Date().toISOString(),
        waitThreadId: "peer-1",
      },
    });
    const waitingOnPr = thread("pr-watch", "host", {
      pullRequests: [
        {
          number: 42,
          watch: { startedAt: new Date().toISOString(), nextCheckAt: new Date().toISOString() },
          snapshot: { state: "open" },
        },
      ],
    });
    await act(async () =>
      root.render(
        <Probe
          threads={[waitingOnPeer, waitingOnPr]}
          allShells={[waitingOnPeer, waitingOnPr, peer]}
        />,
      ),
    );
    const lines = seen.byIncrement.get("0004-deps")!;
    const peerLine = lines.find((line) => line.thread.id === "parent");
    const prLine = lines.find((line) => line.thread.id === "pr-watch");
    expect(peerLine).toMatchObject({ tone: "background", status: "Waiting on Build pipeline" });
    expect(prLine).toMatchObject({ tone: "background", status: "Waiting on PR #42" });
  });

  it("renders Planned and Finished labels distinctly on Board cards without falling back to Idle", async () => {
    runtime.links = new Map([
      ["host:planned-1", "1957-board-alignment"],
      ["host:finished-1", "1957-board-alignment"],
    ]);
    const threads = [
      thread("planned-1", "host", {
        title: "Planned work",
        latestRun: null,
        runtime: null,
      }),
      thread("finished-1", "host", {
        title: "Finished unverified work",
        latestRun: {
          runId: "run-finished-1",
          status: "completed",
          startedAt: "2026-11-14T08:00:00Z",
          completedAt: "2026-11-14T08:30:00Z",
        },
        runtime: { status: "completed", activeRunId: null },
      }),
    ];
    await act(async () => root.render(<Probe threads={threads} />));
    const entries = seen.byIncrement.get("1957-board-alignment") ?? [];
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.canonicalState).sort()).toEqual(["finished", "planned"]);

    await act(async () =>
      root.render(<BoardThreadLines threads={entries} showMachine={false} onOpen={() => {}} />),
    );
    const statusLabels = [...container.querySelectorAll(".sws-board-thread-status")].map(
      (node) => node.textContent,
    );
    expect(statusLabels.sort()).toEqual(["Finished", "Planned"]);
    expect(container.textContent).not.toContain("Idle");
    const ariaLabels = [...container.querySelectorAll("button")].map(
      (node) => node.getAttribute("aria-label") ?? "",
    );
    expect(ariaLabels.join(" ")).not.toContain("Idle");
  });
});
