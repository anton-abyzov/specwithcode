// @vitest-environment jsdom
import {
  EnvironmentId,
  ProjectId,
  type ProjectBoardCard,
  type ProjectBoardIncrementResult,
  type ProjectBoardResult,
} from "@specweave-studio/contracts";
import { act, cloneElement, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ProjectPaneBarProps } from "./ProjectPaneBar";

// The same mocks as BoardPane.test.tsx: the board and the increment read answer separately.
const runtime = vi.hoisted(() => ({
  inputs: [] as Array<{ query?: string; doneLimit?: number }>,
  detailInputs: [] as Array<{ incrementId: string; includeDone?: boolean }>,
  reply: null as unknown,
  error: null as string | null,
  detail: null as unknown,
  detailError: null as string | null,
  refresh: vi.fn(),
  openLink: vi.fn(async (_url: string) => undefined),
  viewed: [] as string[],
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
    board: ({ input }: { input: { query?: string; doneLimit?: number } }) => {
      runtime.inputs.push(input);
      return { kind: "board", input };
    },
    boardIncrement: ({ input }: { input: { incrementId: string; includeDone?: boolean } }) => {
      runtime.detailInputs.push(input);
      return { kind: "increment", input };
    },
  },
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: { kind: string } | null) =>
    atom === null
      ? { data: undefined, error: null, isPending: false, refresh: runtime.refresh }
      : atom.kind === "increment"
        ? {
            data: runtime.detail ?? undefined,
            error: runtime.detailError,
            isPending: false,
            refresh: runtime.refresh,
          }
        : { data: runtime.reply, error: runtime.error, isPending: false, refresh: runtime.refresh },
}));
vi.mock("../../../browser/useOpenLink", () => ({ useOpenLink: () => runtime.openLink }));
vi.mock("../../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-11-14T12:00" }));
vi.mock("./ProjectPaneBar", () => ({ ProjectPaneBar: () => null }));
vi.mock("./LibraryFileViewer", () => ({
  LibraryFileViewer: ({ path }: { path: string }) => {
    runtime.viewed.push(path);
    return <div data-testid="viewer">{path}</div>;
  },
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
  status: column === "done" ? "completed" : column === "planned" ? "unknown" : "active",
  column,
  tasks: { total: 4, done: 1 },
  blocked: false,
  updatedAt: "2026-11-14T09:00:00.000Z",
  pullRequests: [],
  specPath: `/work/atlas/.specweave/increments/${incrementId}/spec.md`,
  ...extra,
});
const board = (cards: ProjectBoardCard[], detail = true): ProjectBoardResult => ({
  projectId,
  cards,
  counts: {
    planned: cards.filter((entry) => entry.column === "planned").length,
    active: cards.filter((entry) => entry.column === "active").length,
    review: cards.filter((entry) => entry.column === "review").length,
    done: cards.filter((entry) => entry.column === "done").length,
  },
  ...(detail ? { detail: true } : {}),
});

class NoResizeObserver {
  observe() {}
  disconnect() {}
}

/** Planned in the DOM first, but stacked Active, In review, Planned, Done. */
const detailOf = (entry: ProjectBoardCard): ProjectBoardIncrementResult => ({
  projectId,
  incrementId: entry.incrementId,
  increment: {
    card: entry,
    problem: "Sign-in breaks on the second device.",
    readable: true,
    tasks: [],
    doneTasks: 0,
    blockers: [],
    criteria: [],
    verify: null,
    review: null,
    abandoned: false,
    abandonedReason: null,
    closedAt: null,
    reports: [],
  },
});
const fourCards = () => [
  card("0001-plan", "planned"),
  card("0002-build", "active"),
  card("0003-build", "active"),
  card("0004-check", "review", { tasks: { total: 2, done: 2 } }),
];

describe("BoardPane increment view", () => {
  let root: Root;
  let container: HTMLDivElement;
  const calls: Array<{ id: string | null; options?: { readonly replace?: boolean } }> = [];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", NoResizeObserver);
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    runtime.inputs.length = 0;
    runtime.detailInputs.length = 0;
    runtime.viewed.length = 0;
    runtime.reply = null;
    runtime.error = null;
    runtime.detail = null;
    runtime.detailError = null;
    runtime.refresh.mockClear();
    runtime.openLink.mockClear();
    runtime.working = {
      byIncrement: new Map(),
      multiMachine: false,
      answered: true,
      cut: false,
      loaders: null,
    };
    calls.length = 0;
    localStorage.clear();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** The page around the pane: it owns which increment is open, as navigation state would. */
  function Page(props: { layout: "split" | "full"; initial: string | null }) {
    // Each render hands the pane new props, so a re-render reads the mocks again.
    "use no memo";
    const [open, setOpen] = useState<string | null>(props.initial);
    return (
      <BoardPane
        environmentId={EnvironmentId.make("host")}
        projectId={projectId}
        workspaceRoot="/work/atlas"
        bar={{} as ProjectPaneBarProps}
        specweave
        setup={null}
        threads={[]}
        onOpenThread={() => undefined}
        onAsk={() => undefined}
        openIncrement={open}
        onOpenIncrement={(id, options) => {
          calls.push(options === undefined ? { id } : { id, options });
          setOpen(id);
        }}
        layout={props.layout}
      />
    );
  }
  const render = (extra: { layout?: "split" | "full"; initial?: string | null } = {}) =>
    act(async () =>
      root.render(<Page layout={extra.layout ?? "split"} initial={extra.initial ?? null} />),
    );

  const pane = () => container.querySelector<HTMLElement>(".sws-board")!;
  const view = () => container.querySelector<HTMLElement>("section.sws-board-view");
  const opener = (id: string) =>
    container.querySelector<HTMLButtonElement>(`button[data-board-card="${id}"]`)!;
  const groupBar = (group: string) =>
    container.querySelector<HTMLButtonElement>(`[data-group="${group}"] .sws-group-bar`)!;
  const labelled = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const byText = (scope: HTMLElement, text: string) =>
    [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
      (entry) => entry.textContent === text,
    )!;
  const key = async (target: HTMLElement, name: string) => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    await act(async () => target.dispatchEvent(event));
    return event;
  };
  const viewTitle = () => {
    const region = view()!;
    return container.querySelector<HTMLElement>(
      `#${CSS.escape(region.getAttribute("aria-labelledby")!)}`,
    );
  };

  describe("opening", () => {
    it("opens a card's view without replacing history, labelled by its heading", async () => {
      runtime.reply = board(fourCards());
      await render();
      expect(view()).toBeNull();
      expect(pane().hasAttribute("data-view")).toBe(false);
      await act(async () => opener("0002-build").click());
      expect(calls).toEqual([{ id: "0002-build" }]);
      expect(viewTitle()?.textContent).toBe("Title 0002-build");
      expect(viewTitle()?.tagName).toBe("H3");
      expect(view()!.closest(".sws-board")).toBe(pane());
      expect(pane().dataset.view).toBe("split");
      expect(
        container.querySelector('article[data-increment="0002-build"]')!.hasAttribute("data-open"),
      ).toBe(true);
      expect(runtime.detailInputs.at(-1)).toEqual({ projectId, incrementId: "0002-build" });
    });

    it("never opens or changes the card from Enter or Space elsewhere", async () => {
      runtime.reply = board([
        ...fourCards(),
        card("0005-stuck", "active", { blocked: true, blockedTasks: 1 }),
      ]);
      runtime.detail = detailOf(card("0002-build", "active"));
      await render();
      const search = container.querySelector<HTMLInputElement>('[aria-label="Find an increment"]')!;
      search.focus();
      for (const name of ["Enter", " "]) await key(search, name);
      expect(calls).toEqual([]);
      expect(view()).toBeNull();

      await act(async () => opener("0002-build").click());
      calls.length = 0;
      const spec = byText(view()!, "Open spec file");
      spec.focus();
      for (const name of ["Enter", " "]) {
        const event = await key(spec, name);
        expect(event.defaultPrevented).toBe(false);
      }
      await act(async () => spec.click());
      expect(calls).toEqual([]);
      expect(viewTitle()?.textContent).toBe("Title 0002-build");
      expect(runtime.viewed.at(-1)).toBe("/work/atlas/.specweave/increments/0002-build/spec.md");
    });
  });

  describe("closing", () => {
    it("closes on Escape with replace and gives focus back to the card", async () => {
      runtime.reply = board(fourCards());
      await render();
      await act(async () => opener("0003-build").click());
      const close = labelled("Close the increment view");
      close.focus();
      await key(close, "Escape");
      expect(calls.at(-1)).toEqual({ id: null, options: { replace: true } });
      expect(view()).toBeNull();
      expect(pane().hasAttribute("data-view")).toBe(false);
      expect(document.activeElement).toBe(opener("0003-build"));
      expect(opener("0003-build").getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("folded groups", () => {
    it("unfolds the group of an increment opened by a link, and remembers it", async () => {
      localStorage.setItem(
        "studio:project-board-folded:v1",
        JSON.stringify({ "host:atlas": ["review", "done"] }),
      );
      runtime.reply = board(fourCards());
      await render({ initial: "0004-check" });
      expect(viewTitle()?.textContent).toBe("Title 0004-check");
      expect(groupBar("review").getAttribute("aria-expanded")).toBe("true");
      expect(opener("0004-check")).not.toBeNull();
      expect(JSON.parse(localStorage.getItem("studio:project-board-folded:v1")!)).toEqual({
        "host:atlas": ["done"],
      });
    });

    it("opens the group at once and follows a planned card the threads move to Active", async () => {
      localStorage.setItem(
        "studio:project-board-folded:v1",
        JSON.stringify({ "host:atlas": ["planned", "active"] }),
      );
      const atWork = {
        thread: { id: "t1", environmentId: "host", title: "Thread t1" },
        tone: "working",
        status: "Working",
        updatedAt: "2026-11-14T09:00:00.000Z",
        machine: {
          label: "Desk",
          moved: false,
          executionMachineId: "host",
          state: "live",
          description: "Runs on Desk",
        },
        color: "violet",
      };
      runtime.reply = board(fourCards());
      runtime.working = {
        byIncrement: new Map(),
        multiMachine: false,
        answered: false,
        cut: false,
        loaders: null,
      };
      await render({ initial: "0001-plan" });
      // The threads have not answered, and may never: the card is shown where it is now.
      expect(viewTitle()?.textContent).toBe("Title 0001-plan");
      expect(groupBar("planned").getAttribute("aria-expanded")).toBe("true");
      expect(opener("0001-plan")).not.toBeNull();
      // The threads answer: one is at work on the planned card, so it is Active.
      runtime.working = {
        byIncrement: new Map([["0001-plan", [atWork]]]),
        multiMachine: false,
        answered: true,
        cut: false,
        loaders: null,
      };
      await render({ initial: "0001-plan" });
      expect(groupBar("active").getAttribute("aria-expanded")).toBe("true");
      expect(groupBar("planned").getAttribute("aria-expanded")).toBe("false");
      expect(opener("0001-plan").closest("[data-group]")!.getAttribute("data-group")).toBe(
        "active",
      );
      // It moved before it settled: the fold it opened was given back.
      expect(JSON.parse(localStorage.getItem("studio:project-board-folded:v1")!)).toEqual({
        "host:atlas": ["planned"],
      });
    });
  });

  describe("layout", () => {
    it("opens the view a link names, without a click", async () => {
      runtime.reply = board(fourCards());
      await render({ initial: "0004-check" });
      expect(viewTitle()?.textContent).toBe("Title 0004-check");
      expect(opener("0004-check").getAttribute("aria-expanded")).toBe("true");
      expect(calls).toEqual([]);
    });
  });

  it("steps to the previous and next card in board order with replace, stopping at the ends", async () => {
    runtime.reply = board(fourCards());
    await render();
    await act(async () => opener("0002-build").click());
    expect(labelled("Previous card").disabled).toBe(true);
    expect(labelled("Next card").disabled).toBe(false);
    await act(async () => labelled("Next card").click());
    await act(async () => labelled("Next card").click());
    await act(async () => labelled("Next card").click());
    expect(calls.slice(1)).toEqual([
      { id: "0003-build", options: { replace: true } },
      { id: "0004-check", options: { replace: true } },
      { id: "0001-plan", options: { replace: true } },
    ]);
    expect(viewTitle()?.textContent).toBe("Title 0001-plan");
    expect(labelled("Next card").disabled).toBe(true);
    expect(labelled("Previous card").disabled).toBe(false);
    await act(async () => labelled("Previous card").click());
    expect(calls.at(-1)).toEqual({ id: "0004-check", options: { replace: true } });
  });

  describe("missing parts", () => {
    it("says an increment removed from disk is gone and offers the way back", async () => {
      runtime.reply = board([card("0002-build", "active")]);
      runtime.detail = { projectId, incrementId: "0099-gone", increment: null };
      await render({ initial: "0099-gone" });
      expect(runtime.detailInputs.at(-1)).toEqual({ projectId, incrementId: "0099-gone" });
      expect(view()!.textContent).toContain("This increment is no longer on disk.");
      await act(async () => byText(view()!, "Back to the board").click());
      expect(calls).toEqual([{ id: null, options: { replace: true } }]);
      expect(view()).toBeNull();
      expect(opener("0002-build")).not.toBeNull();
    });
  });
});
