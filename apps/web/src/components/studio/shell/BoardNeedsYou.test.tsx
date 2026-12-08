// @vitest-environment jsdom
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ProjectBoardCard,
  type ProjectBoardResult,
} from "@specweave-studio/contracts";
import { act, cloneElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { BoardFilterRoute } from "./useBoardFilter";
import type { ProjectPaneBarProps } from "./ProjectPaneBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const runtime = vi.hoisted(() => ({
  reply: null as ProjectBoardResult | null,
  routines: [] as Array<Record<string, unknown>>,
  routinesByEnv: new Map<string, Array<Record<string, unknown>>>(),
  projects: [] as Array<Record<string, unknown>>,
  environments: [] as Array<Record<string, unknown>>,
  refresh: vi.fn(),
  working: {
    byIncrement: new Map<string, unknown[]>(),
    multiMachine: false,
    answered: true,
    cut: false,
    loaders: null,
  },
}));

vi.mock("./BoardThreads", async (original) => ({
  ...(await original<typeof import("./BoardThreads")>()),
  useBoardThreads: () => runtime.working,
}));
vi.mock("../../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  TooltipPopup: () => null,
}));
vi.mock("../../../studio/projectWorkspace", () => ({
  projectWorkspace: {
    board: () => ({ kind: "board" }),
    boardIncrement: () => ({ kind: "increment" }),
    boardMove: { label: "Move increment" },
  },
}));
vi.mock("../../../state/entities", () => ({
  useProjects: () => runtime.projects,
}));
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({ environments: runtime.environments }),
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: ({ environmentId }: { environmentId: string }) => ({
      kind: "routines",
      environmentId,
    }),
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success" as const, value: undefined }),
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: { kind: string; environmentId?: string } | null) =>
    atom === null
      ? { data: undefined, error: null, isPending: false, refresh: runtime.refresh }
      : atom.kind === "routines"
        ? {
            data: {
              tasks:
                atom.environmentId && runtime.routinesByEnv.has(atom.environmentId)
                  ? runtime.routinesByEnv.get(atom.environmentId)!
                  : runtime.routines,
            },
            error: null,
            isPending: false,
            refresh: runtime.refresh,
          }
        : { data: runtime.reply, error: null, isPending: false, refresh: runtime.refresh },
}));
vi.mock("../../../browser/useOpenLink", () => ({ useOpenLink: () => vi.fn() }));
vi.mock("../../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-11-14T12:00" }));
vi.mock("./ProjectPaneBar", () => ({ ProjectPaneBar: () => null }));
vi.mock("../../ui/menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => <>{children}</>,
  MenuTrigger: ({ render, children, ...props }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, props, children),
  MenuPopup: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
  MenuItem: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => (
    <button type="button" role="menuitem" onClick={onClick}>
      {children}
    </button>
  ),
}));
vi.mock("./LibraryFileViewer", () => ({ LibraryFileViewer: () => null }));

const { BoardPane } = await import("./BoardPane");

const environmentId = EnvironmentId.make("env-1");
const projectId = ProjectId.make("atlas");

const card = (
  incrementId: string,
  column: ProjectBoardCard["column"],
  overrides: Partial<ProjectBoardCard> = {},
): ProjectBoardCard => ({
  incrementId,
  title: incrementId,
  column,
  status: column === "done" ? "completed" : column === "planned" ? "planned" : "active",
  blocked: false,
  tasks: { total: 4, done: column === "review" ? 4 : 1 },
  pullRequests: [],
  specPath: `/repo/.specweave/increments/${incrementId}/spec.md`,
  updatedAt: "2026-11-14T11:00:00.000Z",
  ...overrides,
});

const board = (cards: ProjectBoardCard[]): ProjectBoardResult => ({
  projectId,
  cards,
  counts: {
    planned: cards.filter((c) => c.column === "planned").length,
    active: cards.filter((c) => c.column === "active").length,
    review: cards.filter((c) => c.column === "review").length,
    done: cards.filter((c) => c.column === "done").length,
  },
});

const threadShell = (id: string, title: string, pendingApproval = false): EnvironmentThreadShell =>
  ({
    id: ThreadId.make(id),
    environmentId,
    projectId,
    title,
    createdAt: "2026-11-14T10:00:00.000Z",
    updatedAt: "2026-11-14T11:30:00.000Z",
    latestTurn: null,
    runtime: { status: "idle" },
    session: { status: "ready", updatedAt: "2026-11-14T11:30:00.000Z" },
    hasPendingApprovals: pendingApproval,
    hasPendingUserInput: false,
    pendingApprovals: pendingApproval ? [{ requestId: "req-1" }] : [],
    pendingUserInputs: [],
    archivedAt: null,
    settledOverride: null,
    deletedAt: null,
  }) as unknown as EnvironmentThreadShell;

const bar: ProjectPaneBarProps = {
  tab: "board",
  onTabChange: () => undefined,
  counts: {},
  onNewThread: () => undefined,
  expanded: false,
  onToggleExpanded: () => undefined,
  onClose: () => undefined,
};

describe("BoardPane Needs you, Kind filter, and routine exceptions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    runtime.reply = null;
    runtime.routines = [];
    runtime.routinesByEnv = new Map();
    runtime.projects = [];
    runtime.environments = [];
    runtime.working = {
      byIncrement: new Map(),
      multiMachine: false,
      answered: true,
      cut: false,
      loaders: null,
    };
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const render = async (
    threads: EnvironmentThreadShell[] = [],
    onOpenThread: (t: EnvironmentThreadShell) => void = () => undefined,
    filterRoute?: BoardFilterRoute,
  ) => {
    await act(async () => {
      root.render(
        <BoardPane
          environmentId={environmentId}
          projectId={projectId}
          filterRoute={filterRoute}
          workspaceRoot="/repo"
          bar={bar}
          specweave
          setup={null}
          threads={threads}
          onOpenThread={onOpenThread}
          onAsk={() => undefined}
          columns
        />,
      );
    });
  };

  const groupCards = (group: string) =>
    [...container.querySelectorAll(`[data-group="${group}"] [data-board-card]`)].map((el) =>
      el.getAttribute("data-board-card"),
    );

  const routineIds = () =>
    [...container.querySelectorAll("[data-board-routine]")].map((el) =>
      el.getAttribute("data-board-routine"),
    );

  it("renders a labeled icon for each work kind on a mixed board", async () => {
    const kinds = ["feature", "fix", "release", "marketing", "social-post", "owner-task"] as const;
    runtime.reply = board(
      kinds.map((workKind, i) => card("11" + i + "0-item", "active", { workKind })),
    );
    await render();
    for (const kind of kinds) {
      const chip = container.querySelector('[data-work-kind="' + kind + '"]');
      expect(chip?.textContent?.toLowerCase()).toBe(kind.replace("-", " "));
      expect(chip?.querySelector("svg")).not.toBeNull();
    }
  });

  it("clears a restored kind when the router already has an empty search", async () => {
    localStorage.setItem(
      "studio.board.filters." + JSON.stringify([environmentId, projectId]),
      JSON.stringify({ kind: "social-post" }),
    );
    runtime.reply = board([
      card("0100-fix", "active", { workKind: "fix" }),
      card("0101-post", "active", { workKind: "social-post" }),
    ]);
    const route = { filters: {}, replaceFilters: vi.fn() };
    await render([], undefined, route);
    expect(groupCards("active")).toEqual(["0101-post"]);
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Kind"]')!;
    await act(async () => {
      select.value = "all";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(route.replaceFilters).toHaveBeenCalledWith({});
    expect(select.value).toBe("all");
    expect(groupCards("active")).toContain("0100-fix");
  });

  it("uses a shared kind without a saved status and distinguishes approvals from review", async () => {
    localStorage.setItem(
      "studio.board.filters." + JSON.stringify([environmentId, projectId]),
      JSON.stringify({ status: "done" }),
    );
    const initialUrl = window.location.href;
    try {
      window.history.replaceState(null, "", "?kind=social-post");
      runtime.reply = board([
        card("1111-post", "review", {
          workKind: "social-post",
          columnReason: "status",
          status: "in-review",
        }),
        card("1112-fix", "review", { workKind: "fix" }),
      ]);
      runtime.routines = [
        {
          id: "post-approval",
          projectId,
          title: "Daily Instagram post",
          enabled: true,
          lastRunStatus: "succeeded",
          threadId: "draft",
          brief: { prepareOnly: true },
        },
      ];
      await render([threadShell("draft", "Instagram draft", true)]);
      expect(groupCards("review")).toEqual(["1111-post"]);
      const reviewTags = container.querySelector(
        '[data-increment="1111-post"] .sws-board-card-tags',
      )?.textContent;
      expect(reviewTags).toContain("In review");
      expect(reviewTags).not.toContain("Ready to close");
      expect(container.querySelector('[data-work-kind="social-post"]')).not.toBeNull();
      expect(routineIds()).toEqual(["post-approval"]);
      const status = container.querySelector<HTMLSelectElement>('select[aria-label="Status"]')!;
      await act(async () => {
        status.value = "needs-you";
        status.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(groupCards("review")).toEqual([]);
      expect(routineIds()).toEqual(["post-approval"]);
      expect(location.search).toContain("status=needs-you");
      await act(async () => {
        status.value = "in-review";
        status.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(groupCards("review")).toEqual(["1111-post"]);
      expect(routineIds()).toEqual([]);
    } finally {
      window.history.replaceState(null, "", initialUrl);
    }
  });

  it("surfaces waiting increments in Needs you without Ready to close or Complete, and returns them when answered", async () => {
    const waitingCard = card("0101-waiting", "active", { tasks: { total: 4, done: 1 } });
    const readyCard = card("0102-ready", "review", { tasks: { total: 3, done: 3 } });
    runtime.reply = board([waitingCard, readyCard]);
    runtime.working.byIncrement = new Map([
      [
        "0101-waiting",
        [
          {
            thread: threadShell("t-wait", "Waiting worker", true),
            tone: "waiting",
            status: "Needs approval",
            machine: { executionMachineId: "m5", label: "M5", moved: false },
            color: "#3b82f6",
          },
        ],
      ],
    ]);

    await render();

    // Needs you holds only what waits on the person; finished tasks are Ready to close.
    expect(groupCards("needsYou")).toEqual(["0101-waiting"]);
    expect(groupCards("review")).toEqual(["0102-ready"]);
    expect(groupCards("active")).toEqual([]);
    const waitingEl = container.querySelector('[data-increment="0101-waiting"]')!;
    const readyEl = container.querySelector('[data-increment="0102-ready"]')!;
    expect(waitingEl.textContent).not.toContain("Ready to close");
    expect(waitingEl.textContent).not.toContain("Review and close");
    expect(waitingEl.hasAttribute("data-needs-you")).toBe(true);
    expect(waitingEl.querySelector(".sws-board-needs-you")?.textContent).toContain(
      "Needs approval",
    );
    expect(readyEl.hasAttribute("data-needs-you")).toBe(false);
    expect(readyEl.querySelector(".sws-board-needs-you")).toBeNull();
    expect(readyEl.textContent).toContain("Ready to close");
    expect(readyEl.textContent).toContain("Review and close");

    // Once answered, the increment returns to Active immediately.
    runtime.working.byIncrement = new Map([
      [
        "0101-waiting",
        [
          {
            thread: threadShell("t-wait", "Waiting worker", false),
            tone: "working",
            status: "Working",
            machine: { executionMachineId: "m5", label: "M5", moved: false },
            color: "#3b82f6",
          },
        ],
      ],
    ]);
    await render();
    expect(container.querySelector('[data-group="needsYou"]')).toBeNull();
    expect(groupCards("review")).toEqual(["0102-ready"]);
    expect(groupCards("active")).toEqual(["0101-waiting"]);
  });

  it("renders exception-only routine cards in Needs you outside increment totals, non-draggable, and opens their thread", async () => {
    const opened: string[] = [];
    const routineThread = threadShell("t-routine", "Daily newsletter", false);
    runtime.reply = board([
      card("0201-eng", "active", { kind: "engineering" }),
      card("0202-mkt", "active", { kind: "marketing" }),
    ]);
    runtime.routines = [
      {
        id: "r-draft",
        projectId: "atlas",
        title: "Daily newsletter",
        enabled: true,
        threadId: "t-routine",
        lastRunStatus: "succeeded",
        brief: { prepareOnly: true },
        updatedAt: "2026-11-14T11:30:00.000Z",
      },
      {
        id: "r-ok",
        projectId: "atlas",
        title: "Healthy sync",
        enabled: true,
        lastRunStatus: "succeeded",
        updatedAt: "2026-11-14T11:00:00.000Z",
      },
    ];

    await render([routineThread], (t) => opened.push(t.id));

    // Summary counts only increments (2 not done), never routines.
    expect(container.querySelector("[data-not-done]")?.getAttribute("data-not-done")).toBe("2");
    expect(routineIds()).toEqual(["r-draft"]);
    const routineCard = container.querySelector('[data-board-routine="r-draft"]')!;
    expect(routineCard.getAttribute("draggable")).toBeNull();
    expect(routineCard.textContent).toContain("Routine");
    expect(routineCard.textContent).toContain("Draft ready");

    await act(async () => {
      (routineCard.querySelector("button") as HTMLButtonElement).click();
    });
    expect(opened).toEqual(["t-routine"]);

    // Kind filter strip shows All, Engineering, Marketing, Routines.
    const kindPill = (kind: string) =>
      container.querySelector(`[data-kind="${kind}"]`) as HTMLButtonElement;
    expect(kindPill("all").getAttribute("aria-pressed")).toBe("true");
    expect(kindPill("marketing").textContent).toContain("Marketing");
    expect(kindPill("routines").textContent).toContain("Routines");

    await act(async () => kindPill("marketing").click());
    expect(groupCards("active")).toEqual(["0202-mkt"]);
    expect(routineIds()).toEqual(["r-draft"]);

    await act(async () => kindPill("routines").click());
    expect(groupCards("active")).toEqual([]);
    expect(routineIds()).toEqual(["r-draft"]);

    // If the last routine exception clears while Routines is active, the strip stays visible with All clickable.
    runtime.routines = [];
    await render([routineThread]);
    expect(routineIds()).toEqual([]);
    expect(kindPill("all")).not.toBeNull();
    await act(async () => kindPill("all").click());
    expect(groupCards("active")).toEqual(["0201-eng", "0202-mkt"]);
  });

  it("always shows all four Kind filter choices with counts even on an engineering-only board", async () => {
    runtime.reply = board([card("0301-eng", "active", { kind: "engineering" })]);
    runtime.routines = [];
    await render();
    const kindPill = (kind: string) =>
      container.querySelector(`[data-kind="${kind}"]`) as HTMLButtonElement;
    expect(kindPill("all")?.textContent).toContain("All");
    expect(kindPill("all")?.textContent).toContain("1");
    expect(kindPill("engineering")?.textContent).toContain("Engineering");
    expect(kindPill("engineering")?.textContent).toContain("1");
    expect(kindPill("marketing")?.textContent).toContain("Marketing");
    expect(kindPill("marketing")?.textContent).toContain("0");
    expect(kindPill("routines")?.textContent).toContain("Routines");
    expect(kindPill("routines")?.textContent).toContain("0");
  });

  it("includes routine exceptions in the Needs you health pill while keeping increment count separate", async () => {
    runtime.reply = board([card("0401-eng", "active", { kind: "engineering" })]);
    runtime.routines = [
      {
        id: "r-fail",
        projectId,
        title: "Nightly sync",
        enabled: true,
        threadId: null,
        lastRunStatus: "failed",
        lastRunError: "HTTP 502",
        lastRunAt: "2026-11-14T11:50:00.000Z",
        updatedAt: "2026-11-14T11:50:00.000Z",
      },
    ];
    await render();
    expect(container.querySelector("[data-not-done]")?.getAttribute("data-not-done")).toBe("1");
    const needsYouPill = container.querySelector(
      '[data-health="needsYou"]',
    ) as HTMLButtonElement | null;
    expect(needsYouPill).not.toBeNull();
    expect(needsYouPill?.textContent).toContain("Needs you");
    expect(needsYouPill?.textContent).toContain("1");
  });

  it("surfaces a failed routine even when its thread is bound to an increment absent from the board", async () => {
    const failedThread = threadShell("t-orphan", "Orphan routine thread", false);
    runtime.reply = board([card("0501-other", "active", { kind: "engineering" })]);
    runtime.working.byIncrement.set("0502-missing", [
      {
        thread: failedThread,
        tone: "idle",
        status: null,
        updatedAt: "2026-11-14T11:30:00.000Z",
        machine: { label: "M5", remote: false, state: "online", executionMachineId: environmentId },
        color: "blue",
        binding: "claim",
        boundTaskId: "T-01",
        boundAt: "2026-11-14T11:30:00.000Z",
      },
    ]);
    runtime.routines = [
      {
        id: "r-orphan-fail",
        projectId,
        title: "Orphan failed routine",
        enabled: true,
        threadId: "t-orphan",
        lastRunStatus: "failed",
        lastRunError: "Rate limited",
        lastRunAt: "2026-11-14T11:50:00.000Z",
        updatedAt: "2026-11-14T11:50:00.000Z",
      },
    ];
    await render([failedThread]);
    expect(routineIds()).toEqual(["r-orphan-fail"]);
  });

  it("reads coordinator-following routine exceptions from the online linked runner", async () => {
    const RUNNER_ENV = EnvironmentId.make("env-runner");
    const RUNNER_PROJECT = ProjectId.make("proj-runner");
    const runnerThread = {
      ...threadShell("t-runner-routine", "Runner routine thread", false),
      environmentId: RUNNER_ENV,
      projectId: RUNNER_PROJECT,
    } as unknown as EnvironmentThreadShell;

    runtime.environments = [
      { environmentId, connection: { phase: "connected" } },
      { environmentId: RUNNER_ENV, connection: { phase: "connected" } },
    ];
    runtime.projects = [
      {
        id: projectId,
        environmentId,
        workspaceSettings: {
          logicalProject: { id: "lp-1" },
          coordinatorBinding: {
            state: "transferred",
            successor: { environmentId: RUNNER_ENV, projectId: RUNNER_PROJECT },
          },
        },
      },
      {
        id: RUNNER_PROJECT,
        environmentId: RUNNER_ENV,
        workspaceSettings: {
          logicalProject: { id: "lp-1" },
          coordinatorBinding: { state: "active", routineOwner: true },
        },
      },
    ];
    runtime.reply = board([card("0601-eng", "active", { kind: "engineering" })]);
    runtime.routinesByEnv.set(RUNNER_ENV, [
      {
        id: "r-linked-fail",
        projectId: RUNNER_PROJECT,
        title: "Linked runner digest",
        enabled: true,
        ownThread: true,
        threadId: "t-runner-routine",
        schedule: { type: "fixed_time", timeOfDay: "09:00" },
        lastRunStatus: "failed",
        lastRunError: "Runner token expired",
        lastRunAt: "2026-11-14T11:55:00.000Z",
        updatedAt: "2026-11-14T11:55:00.000Z",
      },
    ]);
    runtime.routinesByEnv.set(environmentId, []);

    const opened: Array<{ id: string; env: string }> = [];
    await render([runnerThread], (t) => opened.push({ id: t.id, env: t.environmentId }));
    expect(routineIds()).toEqual(["r-linked-fail"]);
    const routineBtn = container.querySelector(
      '[data-board-routine="r-linked-fail"] button',
    ) as HTMLButtonElement;
    await act(async () => routineBtn.click());
    expect(opened).toEqual([{ id: "t-runner-routine", env: RUNNER_ENV }]);
  });

  it("promotes an active increment when its failed thread still reports a live blocker (needsYou)", async () => {
    const blockerThread = threadShell("t-blocker", "Blocker thread", false);
    runtime.reply = board([card("0701-blocker", "active", { kind: "engineering" })]);
    runtime.working.byIncrement.set("0701-blocker", [
      {
        thread: blockerThread,
        tone: "failed",
        needsYou: true,
        status: "Blocked",
        updatedAt: "2026-11-14T11:30:00.000Z",
        machine: { label: "M5", remote: false, state: "online", executionMachineId: environmentId },
        color: "blue",
        binding: "claim",
        boundTaskId: "T-01",
        boundAt: "2026-11-14T11:30:00.000Z",
      },
    ]);
    await render([blockerThread]);
    expect(groupCards("needsYou")).toEqual(["0701-blocker"]);
    expect(groupCards("active")).toEqual([]);
  });

  it("does not offer closure on a parked backlog card even when all its tasks are done", async () => {
    runtime.reply = board([
      card("0801-parked", "planned", {
        status: "backlog",
        tasks: { done: 2, total: 2 },
      }),
    ]);
    await render();
    const parkedToggle = container.querySelector(
      '[data-group="parked"] button[aria-expanded]',
    ) as HTMLButtonElement | null;
    if (parkedToggle && parkedToggle.getAttribute("aria-expanded") === "false") {
      await act(async () => parkedToggle.click());
    }
    const parkedCard = container.querySelector('[data-board-card="0801-parked"]')!;
    const menuItems = [...parkedCard.querySelectorAll('[role="menuitem"]')].map((el) =>
      el.textContent?.trim(),
    );
    expect(menuItems).not.toContain("Close (run gate)");
    expect(menuItems).not.toContain("Complete");
  });

  it("shows a waiting routine under Routines even when it shares a thread with a review increment", async () => {
    const sharedThread = threadShell("t-shared", "Shared approval thread", true);
    runtime.reply = board([card("0901-eng-review", "review", { kind: "engineering" })]);
    runtime.working.byIncrement.set("0901-eng-review", [
      {
        thread: sharedThread,
        tone: "waiting",
        needsYou: true,
        status: "Waiting for approval",
        updatedAt: "2026-11-14T11:30:00.000Z",
        machine: { label: "M5", remote: false, state: "online", executionMachineId: environmentId },
        color: "blue",
        binding: "claim",
        boundTaskId: "T-01",
        boundAt: "2026-11-14T11:30:00.000Z",
      },
    ]);
    runtime.routines = [
      {
        id: "r-shared-wait",
        projectId,
        title: "Shared waiting routine",
        enabled: true,
        threadId: "t-shared",
        lastRunStatus: "succeeded",
        lastRunAt: "2026-11-14T11:25:00.000Z",
        updatedAt: "2026-11-14T11:30:00.000Z",
      },
    ];
    await render([sharedThread]);
    expect(groupCards("needsYou")).toEqual(["0901-eng-review"]);
    expect(groupCards("review")).toEqual([]);
    expect(routineIds()).toEqual([]);
    // Folded, the heading still counts the shared thread once.
    const needsYouBar = container.querySelector(
      '[data-group="needsYou"] button[aria-expanded]',
    ) as HTMLButtonElement;
    await act(async () => needsYouBar.click());
    expect(needsYouBar.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[data-group="needsYou"] h3')?.textContent).toBe(
      "Needs you1 increment",
    );
    await act(async () => needsYouBar.click());

    const routinesPill = container.querySelector('[data-kind="routines"]') as HTMLButtonElement;
    expect(routinesPill.textContent).toContain("1");
    await act(async () => routinesPill.click());
    expect(groupCards("needsYou")).toEqual([]);
    expect(routineIds()).toEqual(["r-shared-wait"]);
  });

  it("shows the Needs you health pill on a routine-only board", async () => {
    runtime.reply = board([]);
    runtime.routines = [
      {
        id: "r-only-fail",
        projectId,
        title: "Standalone failed routine",
        enabled: true,
        threadId: null,
        lastRunStatus: "failed",
        lastRunError: "Auth expired",
        lastRunAt: "2026-11-14T11:50:00.000Z",
        updatedAt: "2026-11-14T11:50:00.000Z",
      },
    ];
    await render();
    expect(routineIds()).toEqual(["r-only-fail"]);
    const needsYouPill = container.querySelector(
      '[data-health="needsYou"]',
    ) as HTMLButtonElement | null;
    expect(needsYouPill).not.toBeNull();
    expect(needsYouPill?.textContent).toContain("Needs you");
    expect(needsYouPill?.textContent).toContain("1");
  });

  it("counts engineering routine exceptions in the Engineering kind pill", async () => {
    runtime.reply = board([card("0902-eng", "active", { kind: "engineering" })]);
    runtime.routines = [
      {
        id: "r-eng-fail",
        projectId,
        title: "CI monitor",
        enabled: true,
        threadId: null,
        lastRunStatus: "failed",
        lastRunError: "Timeout",
        lastRunAt: "2026-11-14T11:50:00.000Z",
        updatedAt: "2026-11-14T11:50:00.000Z",
      },
    ];
    await render();
    const engPill = container.querySelector('[data-kind="engineering"]') as HTMLButtonElement;
    expect(engPill.textContent).toContain("2");
    await act(async () => engPill.click());
    expect(groupCards("active")).toEqual(["0902-eng"]);
    expect(routineIds()).toEqual(["r-eng-fail"]);
  });

  it("renders all four Kind pills with zero counts on a loaded empty board", async () => {
    runtime.reply = board([]);
    runtime.routines = [];
    await render();
    for (const kind of ["all", "engineering", "marketing", "routines"]) {
      const pill = container.querySelector(`[data-kind="${kind}"]`) as HTMLButtonElement | null;
      expect(pill).not.toBeNull();
      expect(pill?.textContent).toContain("0");
    }
  });
});
