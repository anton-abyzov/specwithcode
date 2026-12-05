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

import type { EnvironmentThreadShell } from "../../../studio/shellModel";
import type { ProjectPaneBarProps } from "./ProjectPaneBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const runtime = vi.hoisted(() => ({
  reply: null as ProjectBoardResult | null,
  routines: [] as Array<Record<string, unknown>>,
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
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: () => ({ kind: "routines" }),
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success" as const, value: undefined }),
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: { kind: string } | null) =>
    atom === null
      ? { data: undefined, error: null, isPending: false, refresh: runtime.refresh }
      : atom.kind === "routines"
        ? {
            data: { tasks: runtime.routines },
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
  tasks: { total: 4, done: column === "review" ? 4 : 1 },
  pullRequests: [],
  reasons: [],
  updatedAt: "2026-11-14T11:00:00.000Z",
  ...overrides,
});

const board = (cards: ProjectBoardCard[]): ProjectBoardResult => ({
  cards,
  counts: {
    planned: cards.filter((c) => c.column === "planned").length,
    active: cards.filter((c) => c.column === "active").length,
    review: cards.filter((c) => c.column === "review").length,
    done: cards.filter((c) => c.column === "done").length,
  },
  source: { kind: "checkout", name: "main" },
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
    pendingApprovals: pendingApproval ? [{ requestId: "req-1" }] : [],
    pendingUserInputs: [],
    archivedAt: null,
    settledOverride: null,
    deletedAt: null,
  }) as unknown as EnvironmentThreadShell;

const bar: ProjectPaneBarProps = {
  pane: "board",
  onSelect: () => undefined,
  counts: {},
  boardTab: true,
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
  ) => {
    await act(async () => {
      root.render(
        <BoardPane
          environmentId={environmentId}
          projectId={projectId}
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

    expect(groupCards("review")).toEqual(["0101-waiting", "0102-ready"]);
    expect(groupCards("active")).toEqual([]);
    const waitingEl = container.querySelector('[data-increment="0101-waiting"]')!;
    const readyEl = container.querySelector('[data-increment="0102-ready"]')!;
    expect(waitingEl.textContent).not.toContain("Ready to close");
    expect(waitingEl.textContent).not.toContain("Review and close");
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

  it("hides the Kind filter strip when only engineering increments and no routine exceptions exist", async () => {
    runtime.reply = board([card("0301-eng", "active", { kind: "engineering" })]);
    runtime.routines = [];
    await render();
    expect(container.querySelector(".sws-board-kind")).toBeNull();
  });
});
