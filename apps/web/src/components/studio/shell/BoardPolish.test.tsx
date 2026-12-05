// @vitest-environment jsdom
import {
  EnvironmentId,
  ProjectId,
  type ProjectBoardCard,
  type ProjectBoardResult,
} from "@specweave-studio/contracts";
import { act, cloneElement, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ProjectPaneBarProps } from "./ProjectPaneBar";

const runtime = vi.hoisted(() => ({
  reply: null as ProjectBoardResult | null,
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
  Tooltip: ({ children }: { children: ReactNode }) => <span data-tooltip-root>{children}</span>,
  TooltipTrigger: ({ render, children, ...props }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, props, children),
  TooltipPopup: ({ children }: { children: ReactNode }) => <span role="tooltip">{children}</span>,
}));
vi.mock("../../../state/projectBoard", () => ({
  projectBoardAtom: () => ({ kind: "board" }),
  projectBoardIncrementAtom: () => ({ kind: "increment" }),
  moveProjectBoardCardAtom: { kind: "move" },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success" as const, value: undefined }),
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: { kind: string } | null) =>
    atom === null
      ? { data: undefined, error: null, isPending: false, refresh: vi.fn() }
      : atom.kind === "increment"
        ? { data: undefined, error: null, isPending: false, refresh: vi.fn() }
        : { data: runtime.reply, error: null, isPending: false, refresh: vi.fn() },
}));
vi.mock("../../../browser/useOpenLink", () => ({
  useOpenLink: () => vi.fn(async () => undefined),
}));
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
vi.mock("./LibraryFileViewer", () => ({
  LibraryFileViewer: ({ path }: { path: string }) => <div data-testid="viewer">{path}</div>,
}));

const { BoardPane } = await import("./BoardPane");

const projectId = ProjectId.make("atlas");
const card = (
  incrementId: string,
  column: ProjectBoardCard["column"],
  extra: Partial<ProjectBoardCard> = {},
): ProjectBoardCard => ({
  incrementId,
  title: `Title ${incrementId}`,
  status: column === "done" ? "completed" : column === "planned" ? "planned" : "active",
  column,
  tasks: { total: 4, done: column === "done" ? 4 : 1 },
  blocked: false,
  updatedAt: "2026-11-14T09:00:00.000Z",
  pullRequests: [],
  specPath: `/work/atlas/.specweave/increments/${incrementId}/spec.md`,
  ...extra,
});

const board = (cards: ProjectBoardCard[]): ProjectBoardResult => ({
  projectId,
  cards,
  counts: {
    planned: cards.filter((entry) => entry.column === "planned").length,
    active: cards.filter((entry) => entry.column === "active").length,
    review: cards.filter((entry) => entry.column === "review").length,
    done: cards.filter((entry) => entry.column === "done").length,
  },
});

function makeThread(
  id: string,
  tone: "working" | "waiting" | "failed" | "stopped" | "idle" | "resolved",
  machineId: string,
  machineLabel: string,
  extra: Record<string, unknown> = {},
) {
  return {
    thread: {
      id,
      title: `Thread ${id}`,
      pendingRuntimeRequest: null,
      ...(extra.thread as Record<string, unknown> | undefined),
    },
    tone,
    status: tone === "working" ? "Working" : null,
    updatedAt: "2026-11-14T09:00:00.000Z",
    machine: {
      executionMachineId: machineId,
      label: machineLabel,
      fullLabel: machineLabel,
      description: `Runs on ${machineLabel}`,
      state: "online",
      moved: false,
    },
    color: "blue",
    binding: null,
    boundTaskId: null,
    boundAt: null,
    ...extra,
  };
}

class NoResizeObserver {
  observe() {}
  disconnect() {}
}

describe("BoardPane polish and provenance", () => {
  let container: HTMLDivElement;
  let root: Root;
  let openedThreads: string[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", NoResizeObserver);
    localStorage.clear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    openedThreads = [];
    runtime.reply = null;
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
    vi.unstubAllGlobals();
  });

  function Page() {
    "use no memo";
    const [open, setOpen] = useState<string | null>(null);
    return (
      <BoardPane
        environmentId={EnvironmentId.make("host")}
        projectId={projectId}
        workspaceRoot="/work/atlas"
        bar={{} as ProjectPaneBarProps}
        specweave={true}
        setup={<button type="button">Set up SpecWeave</button>}
        threads={[]}
        openIncrement={open}
        onOpenIncrement={(id) => setOpen(id)}
        onOpenThread={(thread) => openedThreads.push(thread.id)}
      />
    );
  }

  async function renderPane() {
    await act(async () => {
      root.render(<Page />);
    });
  }

  const article = (id: string) =>
    container.querySelector<HTMLElement>(`article[data-increment="${id}"]`)!;

  const shownIds = () =>
    [...container.querySelectorAll<HTMLElement>("article[data-increment]")].map(
      (node) => node.dataset.increment,
    );

  it("filters by machine when clicking an open card's chip, toggles off, and keeps Done chips provenance-only", async () => {
    runtime.reply = board([
      card("0001-a", "active"),
      card("0002-b", "active"),
      card("0003-c", "done"),
    ]);
    runtime.working = {
      byIncrement: new Map([
        ["0001-a", [makeThread("t1", "working", "desk", "Desk")]],
        ["0002-b", [makeThread("t2", "working", "laptop", "Laptop")]],
        ["0003-c", [makeThread("t3", "resolved", "desk", "Desk")]],
      ]),
      multiMachine: true,
      answered: true,
      cut: false,
      loaders: null,
    };
    await renderPane();

    const deskChip = article("0001-a").querySelector<HTMLButtonElement>("button.sws-board-machine");
    expect(deskChip).not.toBeNull();
    expect(deskChip!.getAttribute("aria-pressed")).toBe("false");
    await act(async () => deskChip!.click());
    expect(shownIds()).toEqual(["0001-a"]);
    expect(
      article("0001-a")
        .querySelector<HTMLButtonElement>("button.sws-board-machine")!
        .getAttribute("aria-pressed"),
    ).toBe("true");

    await act(async () =>
      article("0001-a").querySelector<HTMLButtonElement>("button.sws-board-machine")!.click(),
    );
    expect(shownIds()).toEqual(["0001-a", "0002-b", "0003-c"]);

    // Done card machine chip stays provenance-only (span, not button).
    expect(article("0003-c").querySelector("button.sws-board-machine")).toBeNull();
    expect(article("0003-c").querySelector("span.sws-board-machine")).not.toBeNull();
  });

  it("keeps machine chips provenance-only when a machine is not offered in the active filter", async () => {
    runtime.reply = board([card("0001-a", "active"), card("0002-b", "active")]);
    runtime.working = {
      byIncrement: new Map([
        [
          "0001-a",
          [
            makeThread("t1", "working", "desk", "Desk"),
            makeThread("t-spare", "resolved", "spare", "Spare"),
          ],
        ],
        ["0002-b", [makeThread("t2", "working", "laptop", "Laptop")]],
      ]),
      multiMachine: true,
      answered: true,
      cut: false,
      loaders: null,
    };
    await renderPane();

    expect(
      article("0001-a").querySelector('button.sws-board-machine[data-machine-id="desk"]'),
    ).not.toBeNull();
    expect(
      article("0001-a").querySelector('button.sws-board-machine[data-machine-id="spare"]'),
    ).toBeNull();
    expect(
      article("0001-a").querySelector('span.sws-board-machine[data-machine-id="spare"]'),
    ).not.toBeNull();
  });

  it("opens the increment view from source and reason triggers and exposes full tooltips", async () => {
    const longReason =
      "Waiting on CI credentials and production secret rotation before deployment can proceed";
    runtime.reply = board([
      card("0002-build", "active", {
        source: { kind: "worktree", name: "perf-m5-latency" },
        blocked: true,
        blockedTasks: 1,
        blockers: [
          {
            taskId: "T-01",
            title: "Configure CI credentials",
            note: longReason,
            by: "codex",
            at: "2026-06-01T00:00:00Z",
          },
        ],
      }),
    ]);
    await renderPane();

    const sourceButton = article("0002-build").querySelector<HTMLButtonElement>(
      "button.sws-board-card-source",
    )!;
    expect(sourceButton).not.toBeNull();
    expect(
      sourceButton.closest("[data-tooltip-root]")?.querySelector('[role="tooltip"]')?.textContent,
    ).toContain("/work/atlas/.specweave/increments/0002-build/spec.md");

    await act(async () => sourceButton.click());
    expect(article("0002-build").hasAttribute("data-open")).toBe(true);

    const reasonButton = article("0002-build").querySelector<HTMLButtonElement>(
      ".sws-board-reason button.sws-board-reason-trigger",
    )!;
    expect(reasonButton).not.toBeNull();
    expect(
      reasonButton.closest("[data-tooltip-root]")?.querySelector('[role="tooltip"]')?.textContent,
    ).toContain(longReason);
    await act(async () => reasonButton.click());
    expect(article("0002-build").hasAttribute("data-open")).toBe(true);
  });

  it("renders sibling thread head and status buttons with full untruncated tooltip and machine provenance", async () => {
    const fullBlocker =
      "Should we ship the migration in two phases or combine the schema update with the backfill job?";
    runtime.reply = board([card("0001-plan", "active")]);
    runtime.working = {
      byIncrement: new Map([
        [
          "0001-plan",
          [
            makeThread("t1", "waiting", "desk", "Desk", {
              status: "Reply needed · Should we ship the migration in two phases...",
              thread: {
                id: "t1",
                title: "Thread t1",
                archivedAt: null,
                reportedBlocker: fullBlocker,
                runtime: null,
              },
            }),
          ],
        ],
      ]),
      multiMachine: false,
      answered: true,
      cut: false,
      loaders: null,
    };
    await renderPane();

    const headBtn =
      article("0001-plan").querySelector<HTMLButtonElement>("button.sws-board-thread")!;
    const statusBtn = article("0001-plan").querySelector<HTMLButtonElement>(
      "button.sws-board-thread-status",
    )!;
    expect(headBtn.querySelector(".sws-board-thread-title")?.textContent).toBe("Thread t1");
    expect(statusBtn.textContent).toContain("Reply needed ·");
    expect(headBtn.querySelector("button")).toBeNull();
    expect(statusBtn.querySelector("button")).toBeNull();

    const tooltip =
      headBtn.closest("[data-tooltip-root]")?.querySelector('[role="tooltip"]')?.textContent ?? "";
    expect(tooltip).toContain(fullBlocker);
    expect(tooltip).toContain("Runs on Desk");

    await act(async () => headBtn.click());
    await act(async () => statusBtn.click());
    expect(openedThreads).toEqual(["t1", "t1"]);
  });

  it("keeps the active question prompt in tooltips when an earlier report blocker also exists", async () => {
    const activeQuestion = "Use the blue or green environment for the canary rollout?";
    const earlierBlocker = "Should deployment wait for the rehearsal?";
    runtime.reply = board([card("0001-plan", "active")]);
    runtime.working = {
      byIncrement: new Map([
        [
          "0001-plan",
          [
            makeThread("t2", "waiting", "desk", "Desk", {
              status: "Answer needed · Use the blue or green environment...",
              thread: {
                id: "t2",
                title: "Thread t2",
                archivedAt: null,
                reportedBlocker: earlierBlocker,
                runtime: null,
                source: {
                  pendingRuntimeRequest: { prompt: activeQuestion },
                },
              },
            }),
          ],
        ],
      ]),
      multiMachine: false,
      answered: true,
      cut: false,
      loaders: null,
    };
    await renderPane();

    const headBtn =
      article("0001-plan").querySelector<HTMLButtonElement>("button.sws-board-thread")!;
    const statusBtn = article("0001-plan").querySelector<HTMLButtonElement>(
      "button.sws-board-thread-status",
    )!;
    const headTooltip =
      headBtn.closest("[data-tooltip-root]")?.querySelector('[role="tooltip"]')?.textContent ?? "";
    const statusTooltip =
      statusBtn.closest("[data-tooltip-root]")?.querySelector('[role="tooltip"]')?.textContent ??
      "";
    expect(headTooltip).toContain(`Answer needed · ${activeQuestion}`);
    expect(headTooltip).not.toContain(earlierBlocker);
    expect(statusTooltip).toContain(`Answer needed · ${activeQuestion}`);
    expect(statusTooltip).not.toContain(earlierBlocker);
  });
});
