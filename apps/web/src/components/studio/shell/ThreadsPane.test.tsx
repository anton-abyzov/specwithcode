// @vitest-environment jsdom
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { StudioFleetRemoteWorker } from "@specweave-studio/contracts/studioFleet";
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock("../../../env", () => ({ isElectron: false }));
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
  usePrimaryEnvironmentId: () => "host",
}));
vi.mock("../../../studio/machineNickname", () => ({
  useMachineNicknames: () => (id: string, label?: string | null) => label ?? id,
}));
vi.mock("../../../studio/machineIdentity", () => ({
  useMachineIdentities: () => () => ({ color: "blue" }),
}));
vi.mock("../../../studio/useThreadIncrementProgress", () => ({
  useProjectThreadIncrementProgress: () => ({
    progress: new Map(),
    unplanned: new Set(),
    answered: false,
  }),
}));
vi.mock("../../sidebar/SidebarPlanProgress", () => ({
  useSidebarThreadPlans: () => ({ plans: new Map(), loaders: null }),
}));
vi.mock("../../handoff/HandoffBadge", () => ({
  HandoffRowAction: () => null,
  HandoffRowBadge: () => null,
}));
vi.mock("./ModelBadge", () => ({
  ModelBadgeMark: (props: { instanceId: string; provider: string }) => (
    <span data-agent-mark={props.provider} data-instance={props.instanceId} />
  ),
  ThreadModelBadge: () => null,
  useProviderEntriesByEnvironment: () => new Map(),
}));

import { aggregateProjectAttention } from "@specweave-studio/client-runtime/state/projectAttention";
import { toastManager } from "../../ui/toast";
import { ThreadsPane } from "./ThreadsPane";

const thread = (id: string, title: string, pinnedAt: string | null = null) =>
  ({
    id,
    environmentId: "host",
    projectId: "aide",
    title,
    settledOverride: null,
    archivedAt: null,
    pinnedAt,
    pullRequests: [],
    createdBy: "agent",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    runtime: null,
    latestRun: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    deletedAt: null,
    createdAt: "2026-11-10T00:00:00Z",
    updatedAt: "2026-11-11T00:00:00Z",
    modelSelection: { instanceId: "claude", model: "model" },
  }) as unknown as EnvironmentThreadShell;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  onToggleResolved.mockClear();
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const onToggleResolved = vi.fn();
const render = (
  personal: boolean,
  threads: readonly EnvironmentThreadShell[],
  starters = false,
  access: Partial<
    Pick<
      Parameters<typeof ThreadsPane>[0],
      | "canChangeThread"
      | "resolveBlockedReason"
      | "machineLabels"
      | "remoteWorkers"
      | "waitingRemoteWorkers"
      | "remoteWorkerCount"
      | "renderNotice"
      | "attention"
      | "canChange"
      | "onThreadMenu"
      | "onUnpin"
      | "canUnpinThread"
      | "onOpen"
      | "allShells"
    >
  > = {},
) =>
  act(() =>
    root.render(
      <ThreadsPane
        personal={personal}
        environmentId={"host" as EnvironmentId}
        projectId="aide"
        threadsLoaded
        threads={threads}
        canChange
        findRef={createRef<HTMLInputElement>()}
        onOpen={vi.fn()}
        onToggleResolved={onToggleResolved}
        {...access}
        findOpen
        onFindOpenChange={vi.fn()}
        query=""
        onQueryChange={vi.fn()}
        starters={starters ? <p>First ideas</p> : undefined}
        bar={{
          tab: "threads",
          onTabChange: vi.fn(),
          counts: {},
          onNewThread: vi.fn(),
          expanded: false,
          onToggleExpanded: vi.fn(),
          onClose: vi.fn(),
          personal,
        }}
        bulk={{
          running: 1,
          interrupted: 0,
          busy: false,
          onStopAll: vi.fn(),
          onContinueAll: vi.fn(),
        }}
      />,
    ),
  );

describe("a row's Resolve for a thread that runs on another machine", () => {
  const remote = {
    ...thread("remote", "Machine color top line"),
    environmentId: "ministorm",
  } as EnvironmentThreadShell;
  const local = thread("local", "Local work");
  // What the project passes: this machine's own access, false for another machine's thread.
  const canChangeThread = (row: EnvironmentThreadShell) => row.environmentId === "host";
  const action = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-thread-id="${id}"] .sws-thread-action`)!;

  it("resolves it when its own machine allows it, whatever this machine's access says", async () => {
    await render(false, [remote, local], false, {
      canChangeThread,
      resolveBlockedReason: () => null,
    });
    const resolve = action("remote");
    expect(resolve.disabled).toBe(false);
    expect(resolve.getAttribute("aria-disabled")).toBeNull();
    await act(async () => resolve.click());
    expect(onToggleResolved).toHaveBeenCalledWith(remote);
  });

  it("says why instead of resolving when its machine is out of reach", async () => {
    const add = vi.spyOn(toastManager, "add");
    const reason = "Ministorm isn't connected right now, so this thread can't be resolved.";
    await render(false, [remote, local], false, {
      canChangeThread,
      resolveBlockedReason: (row) => (row.environmentId === "ministorm" ? reason : null),
    });
    const blocked = action("remote");
    // Not natively disabled: a disabled button shows no tip and takes no click.
    expect(blocked.disabled).toBe(false);
    expect(blocked.getAttribute("aria-disabled")).toBe("true");
    await act(async () => blocked.click());
    expect(onToggleResolved).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledWith({
      id: "thread-resolve-blocked:ministorm:remote",
      type: "warning",
      title: "Can't resolve this thread",
      description: reason,
    });
    await act(async () => action("local").click());
    expect(onToggleResolved).toHaveBeenCalledWith(local);
  });

  it("keeps following this machine's access where no per-thread reason is given", async () => {
    await render(false, [remote, local], false, { canChangeThread });
    expect(action("remote").disabled).toBe(true);
    expect(action("local").disabled).toBe(false);
  });
});

describe("ThreadsPane machine filter with remote workers", () => {
  const machineLabels = new Map<string, string>([
    ["env-m1", "m1"],
    ["env-m4", "m4"],
  ]);
  const remoteWorker = (
    id: string,
    overrides: Partial<StudioFleetRemoteWorker> = {},
  ): StudioFleetRemoteWorker => ({
    id,
    machineId: "m4-machine",
    machineLabel: "m4",
    environmentId: "env-m4" as EnvironmentId,
    callerThreadId: "coord-1" as ThreadId,
    remoteThreadId: `remote-thread-${id}` as ThreadId,
    threadRef: `studio://thread/env-m4/remote-thread-${id}`,
    title: `Worker ${id}`,
    state: "following",
    lastStatus: "running",
    reachable: true,
    updatedAt: "2026-11-11T00:01:00Z",
    ...overrides,
  });

  it("shows the machine filter bar when threads are on one machine and remote workers are on another", async () => {
    const m1Thread = {
      ...thread("t1", "M1 thread"),
      environmentId: "env-m1",
    } as EnvironmentThreadShell;
    const workers = [remoteWorker("w1"), remoteWorker("w2")];
    const seenFilters: Array<string | null> = [];
    await render(false, [m1Thread], false, {
      machineLabels,
      remoteWorkers: workers,
      remoteWorkerCount: workers.length,
      renderNotice: ({ machineFilter }) => {
        seenFilters.push(machineFilter);
        return <div data-testid="notice-filter">{machineFilter ?? "all"}</div>;
      },
    });

    const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]');
    expect(machineBar).not.toBeNull();
    const chips = [...machineBar!.querySelectorAll("button")].map((button) =>
      button.textContent?.replace(/\s+/g, " ").trim(),
    );
    expect(chips).toEqual(["All", "m11", "m42"]);

    // Clicking the remote-worker-only machine filters out m1 threads and does not show the empty state.
    const m4Button = machineBar!.querySelector<HTMLButtonElement>(
      '[data-machine-choice="env-m4"]',
    )!;
    await act(async () => m4Button.click());

    expect(seenFilters.at(-1)).toBe("env-m4");
    expect(container.querySelector("[data-thread-filter-empty]")).toBeNull();
    expect(container.textContent).not.toContain("M1 thread");
  });

  it("marks a filtered-out remote worker machine when a worker is waiting on auth", async () => {
    const m1Thread = {
      ...thread("t1", "M1 thread"),
      environmentId: "env-m1",
    } as EnvironmentThreadShell;
    const workers = [remoteWorker("w1", { state: "paused_auth" })];
    await render(false, [m1Thread], false, {
      machineLabels,
      remoteWorkers: workers,
      remoteWorkerCount: workers.length,
    });

    const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]')!;
    const m1Button = machineBar.querySelector<HTMLButtonElement>('[data-machine-choice="env-m1"]')!;
    await act(async () => m1Button.click());

    const m4Button = machineBar.querySelector<HTMLButtonElement>('[data-machine-choice="env-m4"]')!;
    expect(m4Button.querySelector('.sws-dot[data-tone="waiting"]')).not.toBeNull();
  });

  it("does not double-count a represented auth-paused worker and still shows its waiting dot", async () => {
    const m1Thread = {
      ...thread("t1", "M1 thread"),
      environmentId: "env-m1",
    } as EnvironmentThreadShell;
    const m4Thread = {
      ...thread("remote-thread-w1", "Already listed on m4"),
      environmentId: "env-m4",
    } as EnvironmentThreadShell;
    const workers = [remoteWorker("w1", { state: "paused_auth" })];
    await render(false, [m1Thread, m4Thread], false, {
      machineLabels,
      remoteWorkers: workers,
      remoteWorkerCount: workers.length,
    });

    const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]')!;
    const chips = [...machineBar.querySelectorAll("button")].map((button) =>
      button.textContent?.replace(/\s+/g, " ").trim(),
    );
    expect(chips).toEqual(["All", "m11", "m41"]);

    const m1Button = machineBar.querySelector<HTMLButtonElement>('[data-machine-choice="env-m1"]')!;
    await act(async () => m1Button.click());

    const m4Button = machineBar.querySelector<HTMLButtonElement>('[data-machine-choice="env-m4"]')!;
    expect(m4Button.querySelector('.sws-dot[data-tone="waiting"]')).not.toBeNull();
  });

  it("shows the waiting dot for a worker that needs you while its thread's cached row here does not say so", async () => {
    const m1Thread = {
      ...thread("t1", "M1 thread"),
      environmentId: "env-m1",
    } as EnvironmentThreadShell;
    // A stale cached row for the worker's thread on m4: it says nothing about waiting.
    const staleM4Row = {
      ...thread("remote-thread-w1", "Cached row on m4"),
      environmentId: "env-m4",
    } as EnvironmentThreadShell;
    const worker = remoteWorker("w1", { lastStatus: "waiting_on_you" });
    // The surface leaves a represented worker out of the cards, but hands it to the dots.
    await render(false, [m1Thread, staleM4Row], false, {
      machineLabels,
      remoteWorkers: [],
      remoteWorkerCount: 0,
      waitingRemoteWorkers: [worker],
    });

    const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]')!;
    const m1Button = machineBar.querySelector<HTMLButtonElement>('[data-machine-choice="env-m1"]')!;
    await act(async () => m1Button.click());

    const m4Button = machineBar.querySelector<HTMLButtonElement>('[data-machine-choice="env-m4"]')!;
    expect(m4Button.querySelector('.sws-dot[data-tone="waiting"]')).not.toBeNull();
  });

  it("reports hasMenuFilter to renderNotice when a menu filter like Open PR is active", async () => {
    const m1PrThread = {
      ...thread("t1", "M1 PR thread"),
      environmentId: "env-m1",
      source: {
        ...thread("t1", "M1 PR thread").source,
        pullRequests: [
          {
            host: "github",
            repository: "owner/repo",
            number: 42,
            url: "https://github.com/owner/repo/pull/42",
            state: "open",
            updatedAt: "2026-11-11T00:01:00Z",
          },
        ],
      },
    } as unknown as EnvironmentThreadShell;
    const workers = [remoteWorker("w1")];
    const seenNotices: Array<{ machineFilter: string | null; hasMenuFilter: boolean }> = [];
    localStorage.setItem(
      "studio:project-threads-filters:v1",
      JSON.stringify({ "host:aide": { agent: null, openPullRequest: true } }),
    );
    try {
      await render(false, [m1PrThread], false, {
        machineLabels,
        remoteWorkers: workers,
        remoteWorkerCount: workers.length,
        renderNotice: (scope) => {
          seenNotices.push(scope);
          return scope.hasMenuFilter ? null : <div data-testid="worker-card">Worker card</div>;
        },
      });

      expect(seenNotices.at(-1)).toEqual({ machineFilter: null, hasMenuFilter: true });
      expect(container.querySelector('[data-testid="worker-card"]')).toBeNull();

      const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]')!;
      const m4Button = machineBar.querySelector<HTMLButtonElement>(
        '[data-machine-choice="env-m4"]',
      )!;
      expect(m4Button.textContent?.replace(/\s+/g, " ").trim()).toBe("m40");
      await act(async () => m4Button.click());
      expect(container.querySelector("[data-thread-filter-empty]")).not.toBeNull();
    } finally {
      localStorage.removeItem("studio:project-threads-filters:v1");
      localStorage.removeItem("studio:project-threads-machine:v1");
    }
  });

  it("keeps the waiting dot for a hidden auth-paused worker even when its linked Needs you row matches Open PR", async () => {
    const m1Thread = {
      ...thread("t1", "M1 thread"),
      environmentId: "env-m1",
    } as EnvironmentThreadShell;
    const m4PrNeedsYouThread = {
      ...thread("remote-thread-w1", "M4 PR thread needing input"),
      environmentId: "env-m4",
      pendingUserInputCount: 1,
      source: {
        ...thread("remote-thread-w1", "M4 PR thread needing input").source,
        pendingUserInputCount: 1,
        pullRequests: [
          {
            host: "github",
            repository: "owner/repo",
            number: 99,
            url: "https://github.com/owner/repo/pull/99",
            state: "open",
            updatedAt: "2026-11-11T00:01:00Z",
          },
        ],
      },
    } as unknown as EnvironmentThreadShell;
    const workers = [remoteWorker("w1", { state: "paused_auth" })];
    localStorage.setItem(
      "studio:project-threads-filters:v1",
      JSON.stringify({ "host:aide": { agent: null, openPullRequest: true } }),
    );
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:aide": "env-m4" }),
    );
    try {
      await render(false, [m1Thread, m4PrNeedsYouThread], false, {
        machineLabels,
        remoteWorkers: workers,
        remoteWorkerCount: workers.length,
      });

      const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]')!;
      const m4Button = machineBar.querySelector<HTMLButtonElement>(
        '[data-machine-choice="env-m4"]',
      )!;
      expect(m4Button.querySelector('.sws-dot[data-tone="waiting"]')).not.toBeNull();
    } finally {
      localStorage.removeItem("studio:project-threads-filters:v1");
      localStorage.removeItem("studio:project-threads-machine:v1");
    }
  });

  it("keeps the m4 chip and waiting dot when an auth-paused worker's linked thread moved to another machine", async () => {
    const labels = new Map<string, string>([
      ["env-m1", "m1"],
      ["env-m4", "m4"],
      ["env-linux", "linux-mini"],
    ]);
    const m1Thread = {
      ...thread("t1", "M1 thread"),
      environmentId: "env-m1",
    } as EnvironmentThreadShell;
    const movedM4Thread = {
      ...thread("remote-thread-w1", "Moved to linux-mini"),
      environmentId: "env-m4",
      pendingUserInputCount: 1,
      source: {
        ...thread("remote-thread-w1", "Moved to linux-mini").source,
        executionMachineId: "env-linux",
        pendingUserInputCount: 1,
      },
    } as unknown as EnvironmentThreadShell;
    const workers = [remoteWorker("w1", { state: "paused_auth" })];
    try {
      await render(false, [m1Thread, movedM4Thread], false, {
        machineLabels: labels,
        remoteWorkers: workers,
        remoteWorkerCount: workers.length,
      });

      const machineBar = container.querySelector('[role="group"][aria-label="Show threads on"]')!;
      const m4Button = machineBar.querySelector<HTMLButtonElement>(
        '[data-machine-choice="env-m4"]',
      );
      expect(m4Button).not.toBeNull();

      const m1Button = machineBar.querySelector<HTMLButtonElement>(
        '[data-machine-choice="env-m1"]',
      )!;
      await act(async () => m1Button.click());

      expect(m4Button!.querySelector('.sws-dot[data-tone="waiting"]')).not.toBeNull();
    } finally {
      localStorage.removeItem("studio:project-threads-machine:v1");
    }
  });
});

// November 30, 2026: the badge said 11 while Needs you, narrowed to this machine, listed 1.
describe("waiting threads a machine filter hides", () => {
  const labels = new Map<string, string>([
    ["host", "M5"],
    ["env-m4", "m4"],
  ]);
  const limitStop = {
    ...thread("limited", "Stopped on a limit"),
    runtime: {
      status: "failed",
      lastErrorClass: "usage_limit",
      lastErrorAt: "2026-11-30T19:00:00.000Z",
    },
  } as unknown as EnvironmentThreadShell;
  const asking = (id: string) =>
    ({
      ...thread(id, `Question ${id}`),
      environmentId: "env-m4",
      hasPendingUserInput: true,
    }) as unknown as EnvironmentThreadShell;
  const threads = [limitStop, asking("q1"), asking("q2")];
  const attention = aggregateProjectAttention({
    members: ["host", "env-m4"].map((environmentId) => ({
      environmentId,
      projectId: "aide",
      coordinatorThreadId: "coordinator",
      freshness: "live" as const,
      includeUserRoots: true,
    })),
    roots: threads,
    threads,
  });

  it("names where the rest wait, counts them on the chip and lists them on one press", async () => {
    expect(attention.count).toBe(3);
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:aide": "host" }),
    );
    await render(false, threads, false, { machineLabels: labels, attention });

    const needsYou = () =>
      [...container.querySelectorAll<HTMLElement>("[data-attention]")].map(
        (row) => row.dataset.threadId,
      );
    expect(needsYou()).toEqual(["limited"]);
    const limitedRow = container.querySelector<HTMLElement>('[data-thread-id="limited"]')!;
    expect(limitedRow.dataset.tone).toBe("limited");
    expect(limitedRow.textContent).toContain("Usage limit reached");

    const elsewhere = container.querySelector<HTMLButtonElement>("[data-waiting-elsewhere]")!;
    expect(elsewhere.textContent?.replace(/\s+/g, " ").trim()).toBe("2 more on m4 · Show all");
    const m4 = container.querySelector<HTMLButtonElement>('[data-machine-choice="env-m4"]')!;
    expect(m4.querySelector(".sws-filter-waiting")?.textContent).toBe("2");
    expect(m4.getAttribute("aria-label")).toContain("2 need you");

    await act(async () => elsewhere.click());
    expect(needsYou().sort()).toEqual(["limited", "q1", "q2"]);
    expect(container.querySelector("[data-waiting-elsewhere]")).toBeNull();
  });

  it("accounts for items another machine's app alerts for, so the list never outnumbers the header", async () => {
    // q2 alerts on m4's own app: it is listed here, not counted.
    const raised = aggregateProjectAttention({
      members: ["host", "env-m4"].map((environmentId) => ({
        environmentId,
        projectId: "aide",
        coordinatorThreadId: "coordinator",
        freshness: "live" as const,
        includeUserRoots: true,
      })),
      roots: threads,
      threads,
      raises: (row) => !("id" in row) || row.id !== "q2",
    });
    expect([raised.count, raised.elsewhere]).toEqual([2, 1]);
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:aide": "host" }),
    );
    await render(false, threads, false, { machineLabels: labels, attention: raised });

    const summary = container.querySelector(".sws-threads-head [role=status]")!.textContent;
    expect(summary).toContain("2 need you, 1 on M5, 1 more alerting on another machine");
    const elsewhere = container.querySelector<HTMLButtonElement>("[data-waiting-elsewhere]")!;
    expect(elsewhere.textContent?.replace(/\s+/g, " ").trim()).toBe("2 more on m4 · Show all");
    const m4 = container.querySelector<HTMLButtonElement>('[data-machine-choice="env-m4"]')!;
    expect(m4.querySelector(".sws-filter-waiting")?.textContent).toBe("2");

    await act(async () => elsewhere.click());
    // 1 shown + 2 more = the 2 counted + the 1 alerting elsewhere.
    expect(container.querySelectorAll("[data-attention]")).toHaveLength(3);
  });
});

describe("a parent under Needs you only for its subagent's ask", () => {
  it("opens that subagent, where the ask can be answered", async () => {
    const parent = { ...thread("parent", "Mac assistant") } as unknown as EnvironmentThreadShell;
    const child = {
      ...thread("child", "Run tests in the editor"),
      runtime: { status: "running" },
      hasPendingApprovals: true,
      lineage: {
        parentThreadId: "parent",
        relationshipToParent: "subagent",
        rootThreadId: "parent",
      },
    } as unknown as EnvironmentThreadShell;
    const attention = aggregateProjectAttention({
      members: [
        {
          environmentId: "host",
          projectId: "aide",
          coordinatorThreadId: "coordinator",
          freshness: "live",
          includeUserRoots: true,
        },
      ],
      roots: [parent],
      threads: [parent, child],
    });
    expect(attention.count).toBe(1);
    const onOpen = vi.fn();
    await render(false, [parent], false, { attention, onOpen });
    const row = container.querySelector<HTMLElement>('[data-thread-id="parent"]')!;
    expect(row.textContent).toContain("Approval requested · Run tests in the editor");
    await act(async () => row.querySelector<HTMLButtonElement>(".sws-thread-open")!.click());
    expect(onOpen).toHaveBeenCalledWith("child", "host");
  });
});

// December 1, 2026: "Remote desktop to m1" sat under Needs you because a failed first
// attempt it had delegated still held one queued message, while the worker moved on.
describe("a held queue alone", () => {
  it("is not counted, listed under Needs you or offered as a subagent request", async () => {
    const worker = { ...thread("worker", "Remote work") } as unknown as EnvironmentThreadShell;
    const staleAttempt = {
      ...thread("attempt-1", "First attempt"),
      heldQueuedCount: 1,
      runtime: { status: "failed" },
      lineage: {
        parentThreadId: "worker",
        relationshipToParent: "subagent",
        rootThreadId: "worker",
      },
    } as unknown as EnvironmentThreadShell;
    const heldRoot = {
      ...thread("held-root", "Stopped with messages queued"),
      heldQueuedCount: 2,
    } as unknown as EnvironmentThreadShell;
    const rows = [worker, staleAttempt, heldRoot];
    const attention = aggregateProjectAttention({
      members: [
        {
          environmentId: "host",
          projectId: "aide",
          coordinatorThreadId: "coordinator",
          freshness: "live",
          includeUserRoots: true,
        },
      ],
      roots: [worker, heldRoot],
      threads: rows,
    });
    expect(attention.count).toBe(0);
    await render(false, [worker, heldRoot], false, { attention });

    expect(container.querySelectorAll("[data-attention]")).toHaveLength(0);
    expect(container.querySelector("[data-attention-requests]")).toBeNull();
    const held = container.querySelector<HTMLElement>('[data-thread-id="held-root"]')!;
    expect(held.dataset.tone).toBe("held");
    expect(held.textContent).toContain("Queue held");
    expect(container.querySelector(".sws-threads-head [role=status]")!.textContent).toContain(
      "Nothing needs you",
    );
  });
});

describe("a row's own menu and pin", () => {
  const row = (id: string) => container.querySelector<HTMLElement>(`[data-thread-id="${id}"]`)!;
  const rightClick = (target: Element, button = 2) => {
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button,
      clientX: 40,
      clientY: 60,
    });
    act(() => void target.dispatchEvent(event));
    return event;
  };
  const press = (target: Element, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    act(() => void target.dispatchEvent(event));
    return event;
  };
  const taxes = thread("taxes", "Taxes", "2026-11-03T00:00:00Z");

  it("opens the thread menu at the pointer instead of the system menu", () => {
    const onThreadMenu = vi.fn(() => true);
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu });
    const event = rightClick(row("a").querySelector(".sws-thread-open strong")!);
    expect(onThreadMenu).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), {
      x: 40,
      y: 60,
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("keeps the default menu when no thread menu opened", () => {
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu: () => false });
    expect(rightClick(row("a")).defaultPrevented).toBe(false);
    expect(
      press(row("a").querySelector(".sws-thread-open")!, { key: "ContextMenu" }),
    ).toHaveProperty("defaultPrevented", false);
  });

  it.each([
    ["the Menu key", { key: "ContextMenu" }],
    ["Shift+F10", { key: "F10", shiftKey: true }],
  ])("opens the thread menu from %s on a focused row", (_name, init) => {
    const onThreadMenu = vi.fn(() => true);
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu });
    const event = press(row("a").querySelector(".sws-thread-open")!, init);
    expect(onThreadMenu).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves other keys and plain F10 alone", () => {
    const onThreadMenu = vi.fn(() => true);
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu });
    const open = row("a").querySelector(".sws-thread-open")!;
    expect(press(open, { key: "F10" }).defaultPrevented).toBe(false);
    expect(press(open, { key: "Enter" }).defaultPrevented).toBe(false);
    expect(onThreadMenu).not.toHaveBeenCalled();
  });

  it("opens one menu when the key sends its own contextmenu event too", () => {
    const onThreadMenu = vi.fn(() => true);
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu });
    const open = row("a").querySelector(".sws-thread-open")!;
    press(open, { key: "ContextMenu" });
    // The key's own event carries no mouse button.
    const echo = rightClick(open, 0);
    expect(onThreadMenu).toHaveBeenCalledTimes(1);
    expect(echo.defaultPrevented).toBe(true);
    // A right-click straight after is the person's, and opens.
    rightClick(open);
    expect(onThreadMenu).toHaveBeenCalledTimes(2);
  });

  it("ignores a held key and other modifiers", () => {
    const onThreadMenu = vi.fn(() => true);
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu });
    const open = row("a").querySelector(".sws-thread-open")!;
    press(open, { key: "ContextMenu", repeat: true });
    press(open, { key: "F10", shiftKey: true, metaKey: true });
    press(open, { key: "F10", shiftKey: true, ctrlKey: true });
    expect(onThreadMenu).not.toHaveBeenCalled();
  });

  it("follows the topic's own machine for its pin", () => {
    const away = { ...taxes, id: "away", environmentId: "m1" } as typeof taxes;
    render(true, [taxes, away], false, {
      onUnpin: vi.fn(),
      canChange: false,
      canUnpinThread: (thread) => thread.environmentId === "m1",
    });
    const pinOf = (id: string) =>
      row(id).querySelector<HTMLButtonElement>(".sws-thread-pin-action")!;
    expect(pinOf("taxes").disabled).toBe(true);
    expect(pinOf("away").disabled).toBe(false);
  });

  it("leaves a dialog its row opened to its own menu", () => {
    const onThreadMenu = vi.fn(() => true);
    render(false, [thread("a", "Fix sign-in")], false, { onThreadMenu });
    // A portal's events reach the row through React though its nodes live elsewhere.
    const article = row("a");
    const outside = document.createElement("button");
    document.body.append(outside);
    const handlers = Object.entries(article).find(([key]) =>
      key.startsWith("__reactProps$"),
    )![1] as {
      onContextMenu: (event: unknown) => void;
      onKeyDown: (event: unknown) => void;
    };
    const preventDefault = vi.fn();
    handlers.onContextMenu({ currentTarget: article, target: outside, preventDefault });
    handlers.onKeyDown({
      currentTarget: article,
      target: outside,
      key: "ContextMenu",
      preventDefault,
    });
    expect(onThreadMenu).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    outside.remove();
  });

  it("unpins a pinned topic from its row in one click", () => {
    const onUnpin = vi.fn();
    render(true, [taxes, thread("trip", "Trip")], false, { onUnpin });
    expect(container.querySelector('[data-group="Pinned"]')?.contains(row("taxes"))).toBe(true);
    const unpin = row("taxes").querySelector<HTMLButtonElement>(".sws-thread-pin-action")!;
    expect(unpin.getAttribute("aria-label")).toBe("Unpin topic");
    act(() => unpin.click());
    expect(onUnpin).toHaveBeenCalledWith(expect.objectContaining({ id: "taxes" }));
    expect(onToggleResolved).not.toHaveBeenCalled();
    expect(row("trip").querySelector(".sws-thread-pin-action")).toBeNull();
  });

  it("shows no pin in a project's threads, and disables it where topics cannot change", () => {
    render(false, [taxes], false, { onUnpin: vi.fn() });
    expect(row("taxes").querySelector(".sws-thread-pin-action")).toBeNull();
    render(true, [taxes], false, { onUnpin: vi.fn(), canChange: false });
    expect(row("taxes").querySelector<HTMLButtonElement>(".sws-thread-pin-action")?.disabled).toBe(
      true,
    );
  });

  it("groups waiting threads separately with clickable multi-hop dependency chips", () => {
    const onOpen = vi.fn();
    const rootA = {
      ...thread("root-a", "Release Orchestrator"),
      runtime: { status: "waiting", activeRunId: "r-a" },
      source: { activeWork: { waitThreadId: "worker-b" } },
    } as unknown as EnvironmentThreadShell;
    const workerB = {
      ...thread("worker-b", "Build Pipeline"),
      runtime: { status: "completed", activeRunId: null },
    } as unknown as EnvironmentThreadShell;
    const subC = {
      ...thread("sub-c", "Lint Subagent"),
      lineage: {
        parentThreadId: "worker-b",
        relationshipToParent: "subagent",
        rootThreadId: "worker-b",
      },
      runtime: { status: "running", activeRunId: "r-c" },
      updatedAt: new Date().toISOString(),
    } as unknown as EnvironmentThreadShell;

    render(false, [rootA], false, { onOpen, allShells: [rootA, workerB, subC] });

    const waitingSection = container.querySelector('[data-group="Waiting"]');
    expect(waitingSection).not.toBeNull();
    expect(waitingSection?.contains(row("root-a"))).toBe(true);
    expect(container.querySelector('[data-group="Working"]')).toBeNull();

    const depsBar = container.querySelector('[data-thread-deps="root-a"]');
    expect(depsBar).not.toBeNull();
    expect(depsBar?.getAttribute("role")).toBe("group");
    expect(depsBar?.textContent).toContain("Build Pipeline");
    expect(depsBar?.textContent).toContain("Lint Subagent");

    const subChip = [...(depsBar?.querySelectorAll("button.sws-dep-chip") ?? [])].find((btn) =>
      btn.textContent?.includes("Lint Subagent"),
    ) as HTMLButtonElement | undefined;
    expect(subChip).toBeDefined();
    act(() => subChip!.click());
    expect(onOpen).toHaveBeenCalledWith("sub-c", "host");
  });

  it("separates OOM failures into Failed and shows Finished triage pills for Ready vs Unverified", () => {
    const oom = {
      ...thread("oom", "Heavy build"),
      runtime: {
        status: "failed",
        activeRunId: null,
        lastError: "FATAL ERROR: JavaScript heap out of memory (exit code 137)",
      },
    } as unknown as EnvironmentThreadShell;
    const merged = {
      ...thread("merged", "Ship fix"),
      latestRun: { status: "completed" },
      pullRequests: [
        { number: 42, state: "merged", snapshot: { state: "merged", isDraft: false } },
      ],
    } as unknown as EnvironmentThreadShell;
    const finishedQuiet = {
      ...thread("quiet", "Notes"),
      latestRun: { status: "completed" },
    } as unknown as EnvironmentThreadShell;

    render(false, [oom, merged, finishedQuiet]);

    const failedSection = container.querySelector('[data-group="Failed"]')!;
    expect(failedSection.textContent).toContain("Out of memory");

    const finishedSection = container.querySelector('[data-group="Finished"]')!;
    expect(finishedSection.textContent).toContain("Ready to resolve · PR #42 merged");

    const triage = finishedSection.querySelector("[data-idle-triage]");
    expect(triage).not.toBeNull();
    const readyPill = triage!.querySelector<HTMLButtonElement>(
      '[data-idle-triage-choice="ready"]',
    )!;
    act(() => readyPill.click());
    expect(finishedSection.querySelector('[data-thread-id="merged"]')).not.toBeNull();
    expect(finishedSection.querySelector('[data-thread-id="quiet"]')).toBeNull();
  });

  it("places recorded lifecycle obligations in Waiting or Needs you and shows scoped deployment N/A ready cue", () => {
    const cleanGates = {
      push: "passed",
      merge: "passed",
      deployment: "passed",
      deliverable: "passed",
      verification: "passed",
    } as const;
    const waitingObligation = {
      ...thread("ob-wait", "Coordinator rollout"),
      latestRun: { runId: "run-1", status: "completed", requestedAt: "2026-10-08T00:00:00Z" },
      lifecycleSummary: {
        threadLifecycleRevision: "rev-1",
        runId: "run-1",
        acceptanceRevision: "rev-1",
        requestedAt: "2026-10-08T00:00:00Z",
        recordedAt: "2026-10-08T01:00:00Z",
        validUntil: "2099-01-01T00:00:00Z",
        kind: "code",
        scope: "Rollout",
        reportedBy: "coordinator",
        obligationCount: 1,
        obligations: [
          {
            kind: "waiting",
            reason: "Wait for merge queue verification",
            owner: "release-bot",
            nextEvent: "CI passes",
            needsUserOutput: false,
          },
        ],
        goalObligationCount: 0,
        goalObligations: [],
        gates: cleanGates,
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    } as unknown as EnvironmentThreadShell;
    const userObligation = {
      ...thread("ob-user", "Billing confirmation"),
      latestRun: { runId: "run-2", status: "completed", requestedAt: "2026-10-08T00:00:00Z" },
      lifecycleSummary: {
        threadLifecycleRevision: "rev-2",
        runId: "run-2",
        acceptanceRevision: "rev-2",
        requestedAt: "2026-10-08T00:00:00Z",
        recordedAt: "2026-10-08T01:00:00Z",
        validUntil: "2099-01-01T00:00:00Z",
        kind: "no_code",
        scope: "DNS cutover",
        reportedBy: "worker",
        obligationCount: 1,
        obligations: [
          {
            kind: "waiting",
            reason: "Confirm DNS cutover window",
            owner: "owner",
            nextEvent: "User reply",
            needsUserOutput: true,
          },
        ],
        goalObligationCount: 0,
        goalObligations: [],
        gates: cleanGates,
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    } as unknown as EnvironmentThreadShell;
    const scopedWorker = {
      ...thread("scoped-1", "Docs-only worker"),
      latestRun: { runId: "run-3", status: "completed", requestedAt: "2026-10-08T00:00:00Z" },
      lifecycleSummary: {
        threadLifecycleRevision: "rev-3",
        runId: "run-3",
        acceptanceRevision: "rev-3",
        requestedAt: "2026-10-08T00:00:00Z",
        recordedAt: "2026-10-08T01:00:00Z",
        validUntil: "2099-01-01T00:00:00Z",
        kind: "no_code",
        scope: "Scoped docs",
        reportedBy: "worker",
        obligationCount: 0,
        obligations: [],
        goalObligationCount: 0,
        goalObligations: [],
        gates: { ...cleanGates, deployment: "not_applicable" },
        pendingGates: [],
        scopedDeploymentExempt: true,
      },
    } as unknown as EnvironmentThreadShell;

    render(false, [waitingObligation, userObligation, scopedWorker]);

    const waitingSection = container.querySelector('[data-group="Waiting"]')!;
    expect(waitingSection.querySelector('[data-thread-id="ob-wait"]')).not.toBeNull();
    expect(waitingSection.textContent).toContain("release-bot");

    const needsYouSection = container.querySelector('[data-group="Needs you"]')!;
    expect(needsYouSection.querySelector('[data-thread-id="ob-user"]')).not.toBeNull();
    expect(needsYouSection.textContent).toContain("Confirm DNS cutover window");

    const finishedSection = container.querySelector('[data-group="Finished"]')!;
    expect(finishedSection.querySelector('[data-thread-id="scoped-1"]')).not.toBeNull();
    expect(finishedSection.textContent).toContain("Ready to resolve · deployment N/A");
    expect(finishedSection.textContent).not.toContain("Ready to resolve · Ready to resolve");
  });

  it("toggles opt-in Dependency Timeline view from the pane toolbar", () => {
    const busy = {
      ...thread("busy", "Active worker"),
      runtime: { status: "running", activeRunId: "r-1" },
    } as unknown as EnvironmentThreadShell;
    render(false, [busy]);

    expect(container.querySelector("[data-dependency-timeline]")).toBeNull();
    const toggle = container.querySelector<HTMLButtonElement>("[data-threads-view-toggle]")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    act(() => toggle.click());

    expect(container.querySelector("[data-dependency-timeline]")).not.toBeNull();
    expect(container.querySelector('[data-group="Working"]')).toBeNull();

    // Clicking the Working jump button from Timeline switches back to List view.
    const workingJump = container.querySelector<HTMLButtonElement>('[data-figure="working"]')!;
    expect(workingJump).not.toBeNull();
    act(() => workingJump.click());
    expect(container.querySelector("[data-dependency-timeline]")).toBeNull();
    expect(container.querySelector('[data-group="Working"]')).not.toBeNull();
  });

  it("resets finished triage back to all when the selected triage bucket becomes empty", () => {
    const merged = {
      ...thread("merged", "Ship fix"),
      latestRun: { status: "completed" },
      pullRequests: [
        { number: 42, state: "merged", snapshot: { state: "merged", isDraft: false } },
      ],
    } as unknown as EnvironmentThreadShell;
    const finishedQuiet = {
      ...thread("quiet", "Notes"),
      latestRun: { status: "completed" },
    } as unknown as EnvironmentThreadShell;

    render(false, [merged, finishedQuiet]);
    const readyPill = container.querySelector<HTMLButtonElement>(
      '[data-idle-triage-choice="ready"]',
    )!;
    act(() => readyPill.click());
    expect(container.querySelector('[data-thread-id="quiet"]')).toBeNull();

    // Merged thread leaves Finished -> filter resets to "all"
    render(false, [finishedQuiet]);
    expect(container.querySelector('[data-thread-id="quiet"]')).not.toBeNull();

    // Another merged thread appears later -> filter must stay "all", not silently re-filter!
    render(false, [merged, finishedQuiet]);
    expect(container.querySelector('[data-thread-id="merged"]')).not.toBeNull();
    expect(container.querySelector('[data-thread-id="quiet"]')).not.toBeNull();
  });

  it("switches from Timeline back to List view when clicking the +N more needs-you pill", () => {
    const asking = [1, 2, 3, 4, 5].map(
      (idx) =>
        ({
          ...thread(`ask-${idx}`, `Need input ${idx}`),
          hasPendingUserInput: true,
        }) as unknown as EnvironmentThreadShell,
    );
    const attention = {
      count: asking.length,
      elsewhere: 0,
      roots: asking.map((t) => ({
        key: `${t.environmentId}:${t.id}`,
        thread: t,
        coordinator: false,
        actions: [
          {
            threadId: t.id,
            environmentId: t.environmentId,
            reason: "input" as const,
            createdAt: "2026-12-18T12:00:00Z",
          },
        ],
        waits: [],
        descendantWorking: false,
      })),
      remote: [],
    };
    render(false, asking, false, { attention: attention as never });
    const toggle = container.querySelector<HTMLButtonElement>("[data-threads-view-toggle]")!;
    act(() => toggle.click());
    expect(container.querySelector("[data-dependency-timeline]")).not.toBeNull();

    const morePill = container.querySelector<HTMLButtonElement>("[data-worker-ask-more]")!;
    expect(morePill).not.toBeNull();
    act(() => morePill.click());
    expect(container.querySelector("[data-dependency-timeline]")).toBeNull();
    expect(container.querySelector("#sws-threads-needs-you")).not.toBeNull();
  });

  it("renders held-queue and paused-goal explanations on both live-wait and direct-subagent dependency chips", () => {
    const nowIso = new Date().toISOString();
    const futureIso = "2099-01-01T00:00:00Z";
    const cleanGates = {
      push: "verified",
      merge: "verified",
      deployment: "pending",
      deliverable: "verified",
      verification: "verified",
    };
    const makeObligationSummary = (owner: string) => ({
      threadLifecycleRevision: "rev-chip",
      runId: "run-chip",
      acceptanceRevision: "rev-chip",
      requestedAt: nowIso,
      recordedAt: nowIso,
      validUntil: futureIso,
      kind: "code",
      scope: "Verification",
      reportedBy: "worker",
      obligationCount: 1,
      obligations: [
        {
          kind: "dependency",
          reason: "Awaiting peer",
          owner,
          nextEvent: "Peer resumes",
          needsUserOutput: false,
        },
      ],
      goalObligationCount: 0,
      goalObligations: [],
      gates: cleanGates,
      pendingGates: [],
      scopedDeploymentExempt: false,
    });

    // Live-wait route with held peer + running descendant
    const heldPeerWait = {
      ...thread("peer-held-wait", "Held Wait Peer"),
      heldQueuedCount: 2,
      runtime: { status: "waiting", activeRunId: "r-hw", updatedAt: nowIso },
      latestRun: { runId: "r-hw", status: "running", requestedAt: nowIso, startedAt: nowIso },
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;
    const heldWaitChild = {
      ...thread("peer-held-wait-child", "Held Wait Child"),
      lineage: {
        parentThreadId: "peer-held-wait",
        relationshipToParent: "subagent",
        rootThreadId: "peer-held-wait",
      },
      runtime: { status: "running", activeRunId: "r-hwc", updatedAt: nowIso },
      latestRun: { runId: "r-hwc", status: "running", requestedAt: nowIso, startedAt: nowIso },
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;
    const srcWait = {
      ...thread("src-chip-wait", "Source Live Wait"),
      latestRun: { runId: "run-chip", status: "completed", requestedAt: nowIso },
      lifecycleSummary: makeObligationSummary("peer-held-wait"),
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;
    const workerWait = {
      ...thread("worker-chip-wait", "Waiting Worker"),
      lineage: {
        parentThreadId: "src-chip-wait",
        relationshipToParent: "subagent",
        rootThreadId: "src-chip-wait",
      },
      runtime: { status: "running", activeRunId: "r-ww", updatedAt: nowIso },
      latestRun: { runId: "r-ww", status: "running", requestedAt: nowIso, startedAt: nowIso },
      activeWork: {
        kind: "thread",
        label: "Waiting on Held Wait Peer",
        startedAt: nowIso,
        waitThreadId: "peer-held-wait",
      },
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;

    // Direct-subagent route with paused-goal subagent + running descendant
    const srcDirect = {
      ...thread("src-chip-direct", "Source Direct Subagent"),
      latestRun: { runId: "run-chip", status: "completed", requestedAt: nowIso },
      lifecycleSummary: makeObligationSummary("sub-paused-direct"),
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;
    const pausedDirectSub = {
      ...thread("sub-paused-direct", "Paused Direct Subagent"),
      lineage: {
        parentThreadId: "src-chip-direct",
        relationshipToParent: "subagent",
        rootThreadId: "src-chip-direct",
      },
      snoozedUntil: null,
      goal: { objective: "Wait for release window", status: "paused" },
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;
    const pausedDirectChild = {
      ...thread("sub-paused-direct-child", "Paused Direct Child"),
      lineage: {
        parentThreadId: "sub-paused-direct",
        relationshipToParent: "subagent",
        rootThreadId: "src-chip-direct",
      },
      runtime: { status: "running", activeRunId: "r-pdc", updatedAt: nowIso },
      latestRun: { runId: "r-pdc", status: "running", requestedAt: nowIso, startedAt: nowIso },
      updatedAt: nowIso,
    } as unknown as EnvironmentThreadShell;

    const allShells = [
      srcWait,
      workerWait,
      heldPeerWait,
      heldWaitChild,
      srcDirect,
      pausedDirectSub,
      pausedDirectChild,
    ];
    render(false, [srcWait, srcDirect], false, { allShells });

    const waitChip = container.querySelector(
      '[data-thread-deps="src-chip-wait"] [data-dep-kind="thread_wait"][data-dep-status="stopped"]',
    );
    expect(waitChip).not.toBeNull();
    expect(waitChip?.textContent).toContain("Held Wait Peer");
    expect(waitChip?.textContent).toContain("2 queued messages held");

    const directChip = container.querySelector(
      '[data-thread-deps="src-chip-direct"] [data-dep-kind="subagent"][data-dep-status="paused"]',
    );
    expect(directChip).not.toBeNull();
    expect(directChip?.textContent).toContain("Paused Direct Subagent");
    expect(directChip?.textContent).toContain("Thread goal is paused until resumed.");
  });
});
