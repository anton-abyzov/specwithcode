// @vitest-environment jsdom
import {
  EnvironmentId,
  ProjectId,
  type ProjectBoardBlocker,
  type ProjectBoardCard,
  type ProjectBoardIncrement,
  type ProjectBoardIncrementResult,
  type ThreadIncrementTask,
} from "@specweave-studio/contracts";
import { act, cloneElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { BoardIncrementViewProps, BoardViewFile } from "./BoardIncrementView";
import type { BoardThread } from "./BoardThreads";

const runtime = vi.hoisted(() => ({
  inputs: [] as Array<{ projectId: string; incrementId: string; includeDone?: boolean }>,
  reply: null as unknown,
  error: null as string | null,
  pending: false,
  refresh: vi.fn(),
}));
vi.mock("../../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  TooltipPopup: () => null,
}));
vi.mock("../board/BoardIncrementSkills", () => ({ BoardIncrementSkills: () => null }));
vi.mock("../../../studio/projectWorkspace", () => ({
  projectWorkspace: {
    boardIncrement: ({
      input,
    }: {
      input: { projectId: string; incrementId: string; includeDone?: boolean };
    }) => {
      runtime.inputs.push(input);
      return input;
    },
  },
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: runtime.reply,
    error: runtime.error,
    isPending: runtime.pending,
    refresh: runtime.refresh,
  }),
}));

const { BoardIncrementView } = await import("./BoardIncrementView");
const { BOARD_VIEW_REFRESH_MS } = await import("../../../studio/boardIncrementModel");

const projectId = ProjectId.make("atlas");
const ID = "0042-login-form";
const SPEC = `/work/atlas/.specweave/increments/${ID}/spec.md`;
const NOW = Date.parse("2026-11-16T12:00:00.000Z");
const BLOCKED_AT = "2026-11-16T10:00:00.000Z";

const makeCard = (extra: Partial<ProjectBoardCard> = {}): ProjectBoardCard => ({
  incrementId: ID,
  title: "Login form",
  status: "active",
  column: "active",
  tasks: { total: 6, done: 2 },
  blocked: false,
  updatedAt: "2026-11-16T11:00:00.000Z",
  pullRequests: [],
  specPath: SPEC,
  ...extra,
});
const task = (
  id: string,
  status: ThreadIncrementTask["status"],
  extra: Partial<ThreadIncrementTask> = {},
): ThreadIncrementTask => ({
  id,
  title: `Task ${id}`,
  status,
  criteria: [],
  note: null,
  ...extra,
});
const blocker = (
  taskId: string,
  extra: Partial<ProjectBoardBlocker> = {},
): ProjectBoardBlocker => ({
  taskId,
  title: `Task ${taskId}`,
  note: "Waiting for the API key",
  by: "agent@desk",
  at: BLOCKED_AT,
  ...extra,
});
const detail = (
  card: ProjectBoardCard,
  extra: Partial<ProjectBoardIncrement> = {},
): ProjectBoardIncrementResult => ({
  projectId,
  incrementId: card.incrementId,
  increment: {
    card,
    problem: "People cannot sign in.\n\nThe form loses focus on every keystroke.",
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
    ...extra,
  },
});

/** One thread linked to the increment, as the board hands it over. */
const thread = (
  id: string,
  tone: string,
  extra: {
    binding?: string | null;
    boundTaskId?: string | null;
    boundAt?: string | null;
    moved?: string;
    status?: string | null;
  } = {},
): BoardThread =>
  ({
    thread: { id, environmentId: "host", title: `Thread ${id}` },
    tone,
    status:
      extra.status !== undefined
        ? extra.status
        : tone === "resolved" || tone === "unknown"
          ? null
          : tone === "waiting"
            ? "Needs you"
            : tone === "idle"
              ? "Idle"
              : "Working",
    updatedAt: "2026-11-16T11:00:00.000Z",
    machine: {
      label: extra.moved ? `${extra.moved} → Laptop` : "Laptop",
      moved: extra.moved !== undefined,
      executionMachineId: "host",
      state: tone === "unknown" ? "unknown" : "live",
      description: extra.moved ? `Moved from ${extra.moved}, runs on Laptop` : "Runs on Laptop",
    },
    color: "violet",
    binding: extra.binding ?? null,
    boundTaskId: extra.boundTaskId ?? null,
    boundAt: extra.boundAt ?? null,
  }) as unknown as BoardThread;

describe("BoardIncrementView", () => {
  let root: Root;
  let container: HTMLDivElement;
  const opened: string[] = [];
  const asked: string[] = [];
  const links: string[] = [];
  const files: Array<{ files: ReadonlyArray<BoardViewFile>; path: string }> = [];
  const wheres: Array<(path: string) => string> = [];
  let closed = 0;
  let stepped: string[] = [];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    runtime.inputs.length = 0;
    runtime.reply = null;
    runtime.error = null;
    runtime.pending = false;
    runtime.refresh.mockClear();
    opened.length = 0;
    asked.length = 0;
    links.length = 0;
    files.length = 0;
    wheres.length = 0;
    closed = 0;
    stepped = [];
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const render = (
    extra: Partial<Omit<BoardIncrementViewProps, "onAsk">> & { canAsk?: boolean } = {},
  ) => {
    const { canAsk, ...props } = extra;
    return act(async () =>
      root.render(
        <BoardIncrementView
          id="board-view"
          environmentId={EnvironmentId.make("host")}
          projectId={projectId}
          incrementId={ID}
          card={makeCard()}
          supported
          movedByThreads={false}
          threads={[]}
          showMachine={false}
          pullRequestStates={new Map()}
          now={NOW}
          onClose={() => (closed += 1)}
          onStep={{ previous: () => stepped.push("previous"), next: null }}
          onOpenThread={(entry) => opened.push(entry.id)}
          onOpenLink={(url) => links.push(url)}
          onOpenFiles={(list, path, where) => {
            files.push({ files: list, path });
            wheres.push(where);
          }}
          onAsk={canAsk === false ? undefined : (prompt) => asked.push(prompt)}
          {...props}
        />,
      ),
    );
  };
  const byText = (text: string) =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (entry) => entry.textContent?.trim() === text,
    ) ?? null;
  const byLabel = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const click = (target: HTMLElement | null) =>
    act(async () => {
      expect(target).not.toBeNull();
      target!.click();
    });
  const primary = () => container.querySelector<HTMLButtonElement>("button[data-primary]");
  const section = (name: string) =>
    container.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
  const blockerBox = (taskId: string) =>
    container.querySelector<HTMLElement>(`.sws-board-view-blocker[data-task="${taskId}"]`)!;

  describe("paused and blocked", () => {
    it("shows the pause reason and offers Resume", async () => {
      const card = makeCard({ paused: true, pausedReason: "Waiting for design", blocked: true });
      runtime.reply = detail(card);
      await render({ card });
      const paused = container.querySelector<HTMLElement>('[data-kind="paused"]')!;
      expect(paused.textContent).toContain("Paused");
      expect(paused.textContent).toContain("Waiting for design");
      expect(primary()?.textContent).toBe("Resume");
      await click(primary());
      expect(asked).toEqual([
        `Resume increment ${ID}: it is paused ("Waiting for design"). Check whether that still holds, then pick up its next open task.`,
      ]);
    });
  });

  describe("blockers", () => {
    const blockedTask = (extra: Partial<ThreadIncrementTask> = {}) =>
      task("T-02", "blocked", {
        title: "Wire the form",
        note: "Waiting for the API key",
        owner: "agent@desk",
        changedAt: BLOCKED_AT,
        leased: true,
        ...extra,
      });
    const blockedCard = makeCard({ blocked: true, blockedTasks: 1 });
    const facts = `Increment ${ID}, task T-02 "Wire the form" is blocked. Reason: Waiting for the API key. Blocked by agent@desk at ${BLOCKED_AT}.`;

    it("names the task, its title, the full reason, who and when, and asks the coordinator to unblock it", async () => {
      runtime.reply = detail(blockedCard, {
        tasks: [blockedTask()],
        blockers: [blocker("T-02", { title: "Wire the form" })],
      });
      await render({ card: blockedCard });
      const box = blockerBox("T-02");
      expect(box.querySelector(".sws-board-view-blocker-title")?.textContent).toBe(
        "T-02 is blocked",
      );
      expect(box.querySelector(".sws-board-view-blocker-reason")?.textContent).toBe(
        "Waiting for the API key",
      );
      expect(box.querySelector(".sws-board-view-blocker-meta")?.textContent).toBe(
        "Wire the form · blocked by agent@desk · 2h ago",
      );
      await click(byText("Unblock with the coordinator"));
      expect(asked).toEqual([
        `${facts} Unblock it: resolve what it waits for, or tell me what only I can do.`,
      ]);
      // No thread provably holds it: ask, never guess.
      expect(byText("Open that thread")).toBeNull();
      await click(byText("Ask the coordinator why T-02 is blocked"));
      expect(asked[1]).toBe(`${facts} Find out why it is still blocked and what it needs.`);
    });

    it("opens the one live thread whose claim still holds the task", async () => {
      runtime.reply = detail(blockedCard, {
        tasks: [blockedTask()],
        blockers: [blocker("T-02", { title: "Wire the form" })],
      });
      // The same instant written another way still matches.
      const holder = thread("t1", "working", {
        binding: "claim",
        boundTaskId: "T-02",
        boundAt: "2026-11-16T10:00:00Z",
      });
      await render({ card: blockedCard, threads: [holder, thread("t2", "working")] });
      const box = blockerBox("T-02");
      expect(box.querySelector(".sws-board-view-blocker-meta")?.textContent).toContain(
        "in Thread t1",
      );
      expect(byText("Ask the coordinator why T-02 is blocked")).toBeNull();
      await click(byText("Open that thread"));
      expect(opened).toEqual(["t1"]);
    });

    it.each([
      [
        "two threads both fit",
        [
          thread("t1", "working", { binding: "claim", boundTaskId: "T-02", boundAt: BLOCKED_AT }),
          thread("t2", "waiting", { binding: "claim", boundTaskId: "T-02", boundAt: BLOCKED_AT }),
        ],
        {},
      ],
      [
        "the lease ran out",
        [thread("t1", "working", { binding: "claim", boundTaskId: "T-02", boundAt: BLOCKED_AT })],
        { leased: false },
      ],
      [
        "the thread is bound by its branch, not a claim",
        [thread("t1", "working", { binding: "branch", boundTaskId: "T-02", boundAt: BLOCKED_AT })],
        {},
      ],
      [
        "a later write owns the task",
        [
          thread("t1", "working", {
            binding: "claim",
            boundTaskId: "T-02",
            boundAt: "2026-11-16T09:00:00.000Z",
          }),
        ],
        {},
      ],
      [
        "the only fitting thread is on an unreachable machine",
        [thread("t1", "unknown", { binding: "claim", boundTaskId: "T-02", boundAt: BLOCKED_AT })],
        {},
      ],
    ] as const)("asks the coordinator when %s", async (name, threads, taskExtra) => {
      runtime.reply = detail(blockedCard, {
        tasks: [blockedTask(taskExtra)],
        blockers: [blocker("T-02", { title: "Wire the form" })],
      });
      await render({ card: blockedCard, threads: [...threads] });
      expect(byText("Open that thread")).toBeNull();
      await click(byText("Ask the coordinator why T-02 is blocked"));
      // A thread that cannot be reached may hold the task: the question names it.
      const note = name.includes("unreachable")
        ? ' Check first: the thread "Thread t1" on Laptop cannot be reached now and may still hold this work. Do not start another worker beside it.'
        : "";
      expect(asked).toEqual([
        `${facts} Find out why it is still blocked and what it needs.${note}`,
      ]);
    });

    it("says when no reason was given, and shows no coordinator buttons to someone who cannot send", async () => {
      runtime.reply = detail(blockedCard, {
        tasks: [blockedTask({ note: null })],
        blockers: [blocker("T-02", { note: null, by: null, at: null })],
      });
      await render({ card: blockedCard, canAsk: false });
      const box = blockerBox("T-02");
      expect(box.querySelector(".sws-board-view-blocker-reason")?.textContent).toBe(
        "No reason was given.",
      );
      expect(box.querySelectorAll("button")).toHaveLength(0);
    });
  });

  describe("tasks", () => {
    it("lists open tasks blocked first, and shows done ones only when asked", async () => {
      const card = makeCard({ blocked: true, blockedTasks: 1 });
      const open = detail(card, {
        tasks: [
          task("T-03", "planned"),
          task("T-04", "claimed", { owner: "agent@desk", changedAt: BLOCKED_AT, leased: true }),
          task("T-05", "blocked", { note: "No test server" }),
        ],
        doneTasks: 2,
        blockers: [blocker("T-05")],
      });
      runtime.reply = open;
      await render({
        card,
        threads: [
          thread("t1", "working", { binding: "claim", boundTaskId: "T-04", boundAt: BLOCKED_AT }),
        ],
      });
      const ids = () =>
        [...section("Tasks")!.querySelectorAll(".sws-board-view-task > .sws-board-card-id")].map(
          (entry) => entry.textContent,
        );
      const statuses = () =>
        [...section("Tasks")!.querySelectorAll(".sws-board-view-task-status")].map(
          (entry) => entry.textContent,
        );
      expect(ids()).toEqual(["T-05", "T-04", "T-03"]);
      expect(statuses()).toEqual(["Blocked", "In progress", "Open"]);
      expect(section("Tasks")!.textContent).toContain("No test server");
      expect(section("Tasks")!.querySelector(".sws-board-view-heading-note")?.textContent).toBe(
        "3 open",
      );
      expect(runtime.inputs.at(-1)).toEqual({ projectId, incrementId: ID });

      // The thread holding T-04 is a chip that opens it.
      await click(byLabel("Open thread Thread t1, which holds T-04"));
      expect(opened).toEqual(["t1"]);

      const show = byText("Show 2 done")!;
      expect(show.getAttribute("aria-expanded")).toBe("false");
      runtime.reply = detail(card, {
        tasks: [...open.increment!.tasks, task("T-01", "done"), task("T-02", "skipped")],
        doneTasks: 2,
        blockers: [blocker("T-05")],
      });
      await click(show);
      expect(runtime.inputs.at(-1)).toEqual({ projectId, incrementId: ID, includeDone: true });
      expect(ids()).toEqual(["T-05", "T-04", "T-03", "T-01", "T-02"]);
      expect(statuses().slice(-2)).toEqual(["Done", "Skipped"]);
      const hide = byText("Hide done")!;
      expect(hide.getAttribute("aria-expanded")).toBe("true");
      runtime.reply = open;
      await click(hide);
      expect(runtime.inputs.at(-1)).toEqual({ projectId, incrementId: ID });
      expect(ids()).toEqual(["T-05", "T-04", "T-03"]);
    });

    it("hands the coordinator a stale claim to release", async () => {
      const card = makeCard();
      runtime.reply = detail(card, {
        tasks: [task("T-03", "stale", { owner: "agent@desk", leased: false })],
      });
      await render({ card });
      expect(section("Tasks")!.textContent).toContain("Stale claim");
      await click(byText("Release with the coordinator"));
      expect(asked).toEqual([
        `Increment ${ID}, task T-03: its claim by agent@desk is older than two hours. Release it or pick it up.`,
      ]);
    });
  });

  it("opens each pull request through the link opener, with its state when known", async () => {
    const card = makeCard({
      pullRequests: ["https://github.com/acme/app/pull/12", "https://github.com/acme/app/pull/9"],
    });
    runtime.reply = detail(card);
    await render({
      card,
      pullRequestStates: new Map([["https://github.com/acme/app/pull/12", "Merged"]]),
    });
    const merged = byLabel("Open pull request #12, Merged")!;
    expect(merged.textContent).toBe("#12 Merged");
    expect(byLabel("Open pull request #9")?.textContent).toBe("#9");
    await click(merged);
    await click(byLabel("Open pull request #9"));
    expect(links).toEqual([
      "https://github.com/acme/app/pull/12",
      "https://github.com/acme/app/pull/9",
    ]);
  });

  it("links the review thread and lists both rounds on Done", async () => {
    const record = {
      model: "Gemini 4 Neon",
      family: "google",
      author: "openai",
      at: "2026-11-15T12:00:00.000Z",
    };
    const card = makeCard({
      column: "done",
      status: "completed",
      tasks: { total: 6, done: 6 },
      reviews: [
        { ...record, repo: ".", verdict: "ship", at: "2026-11-15T13:00:00.000Z" },
        { ...record, verdict: "fix first" },
      ],
    });
    runtime.reply = detail(card, { doneTasks: 6, closedAt: "2026-11-15T14:00:00.000Z" });
    await render({ card, reviewThreads: [thread("review", "resolved").thread] });
    const text = section("Reviews")!.textContent;
    expect(text).toContain("Round 1 · Gemini 4 Neon (google) · fix first");
    expect(text).toContain("Round 2 · Gemini 4 Neon (google) · ship");
    await click(byText("Open review thread · Thread review"));
    expect(opened).toEqual(["review"]);
  });

  it("shows the verify and review line on a done increment, with no primary action", async () => {
    const card = makeCard({ column: "done", status: "completed", tasks: { total: 6, done: 6 } });
    runtime.reply = detail(card, {
      doneTasks: 6,
      verify: { ok: true, ranAt: "2026-11-15T12:00:00.000Z" },
      review: {
        policy: null,
        latest: {
          model: "Model A",
          family: "acme",
          head: "abc1234",
          verdict: "ship",
          at: "2026-11-15T13:00:00.000Z",
          reportPath: "/work/atlas/reports/review.md",
        },
        authorFamily: null,
        policySatisfied: null,
      },
      closedAt: "2026-11-15T14:00:00.000Z",
    });
    await render({ card, threads: [thread("t1", "idle")] });
    const line = container.querySelector(".sws-board-view-why")!.textContent!;
    expect(line).toMatch(/^Verified on .*2026\. Reviewed by Model A: ship\.$/u);
    expect(container.querySelector(".sws-board-view-column")?.textContent).toBe("Done");
    expect(primary()).toBeNull();
    expect(byText("Ask the coordinator")).toBeNull();
  });

  describe("an older server", () => {
    it("shows the card's facts, says tasks need a newer server and reads nothing", async () => {
      const card = makeCard({
        blocked: true,
        pullRequests: ["https://github.com/acme/app/pull/12"],
      });
      await render({ card, supported: false, threads: [thread("t1", "working")] });
      expect(runtime.inputs).toEqual([]);
      expect(container.querySelector("h3")?.textContent).toBe("Login form");
      expect(container.querySelector(".sws-board-view-progress")?.textContent).toBe("2/6 tasks");
      expect(byLabel("Open pull request #12")).not.toBeNull();
      expect(container.textContent).toContain("Tasks and criteria need a newer server");
      // It only knows the card is blocked: a bare Blocked block, no invented task.
      const boxes = [...container.querySelectorAll<HTMLElement>(".sws-board-view-blocker")];
      expect(boxes).toHaveLength(1);
      expect(boxes[0]!.querySelector(".sws-board-view-blocker-title")?.textContent).toBe("Blocked");
      // Without the detail, threads do not claim a task either way.
      expect(container.textContent).not.toContain("linked, task unknown");
      await act(async () => vi.advanceTimersByTime(BOARD_VIEW_REFRESH_MS * 3));
      expect(runtime.refresh).not.toHaveBeenCalled();
    });
  });

  describe("primary action", () => {
    it("opens the lead live thread, and keeps a question for the coordinator beside it", async () => {
      const card = makeCard();
      runtime.reply = detail(card);
      // The board hands threads most urgent first; the resolved and offline ones are skipped.
      await render({
        card,
        threads: [
          thread("t0", "unknown"),
          thread("t1", "waiting"),
          thread("t2", "working"),
          thread("r1", "resolved"),
        ],
      });
      expect(primary()?.textContent).toBe("Open thread");
      await click(primary());
      expect(opened).toEqual(["t1"]);
      await click(byText("Ask the coordinator"));
      expect(asked).toEqual([`About increment ${ID}: `]);
    });

    it.each([
      ["Continue", makeCard(), `Continue increment ${ID}: pick up its next open task.`],
      [
        "Start",
        makeCard({ column: "planned", status: "planned", tasks: { total: 3, done: 0 } }),
        `Start increment ${ID} and complete every remaining task.`,
      ],
      [
        "Review and close",
        makeCard({ column: "review", tasks: { total: 6, done: 6 } }),
        `Verify, review and close increment ${ID}.`,
      ],
    ] as const)("asks the coordinator to %s without a live thread", async (label, card, prompt) => {
      runtime.reply = detail(card);
      await render({ card, threads: [thread("r1", "resolved")] });
      expect(primary()?.textContent).toBe(label);
      expect(byText("Open thread")).toBeNull();
      await click(primary());
      expect(asked).toEqual([prompt]);
    });

    it("names a thread that cannot be reached in the request, so no second worker starts", async () => {
      const card = makeCard();
      runtime.reply = detail(card);
      await render({ card, threads: [thread("t1", "unknown"), thread("r1", "resolved")] });
      expect(primary()?.textContent).toBe("Continue");
      await click(primary());
      expect(asked).toEqual([
        `Continue increment ${ID}: pick up its next open task. Check first: the thread "Thread t1" on Laptop cannot be reached now and may still hold this work. Do not start another worker beside it.`,
      ]);
    });

    it("offers none to someone who cannot send", async () => {
      const card = makeCard();
      runtime.reply = detail(card);
      await render({ card, canAsk: false });
      expect(primary()).toBeNull();
      expect(byText("Ask the coordinator")).toBeNull();
    });
  });

  describe("refresh", () => {
    it("reads again when the board brings a newer change for the card", async () => {
      runtime.reply = detail(makeCard());
      await render({ card: makeCard() });
      await render({ card: makeCard() });
      expect(runtime.refresh).not.toHaveBeenCalled();
      await render({ card: makeCard({ updatedAt: "2026-11-16T11:45:00.000Z" }) });
      expect(runtime.refresh).toHaveBeenCalledTimes(1);
    });

    it("reads again every 10 seconds only while a thread shows work", async () => {
      runtime.reply = detail(makeCard());
      await render({ threads: [thread("t1", "idle"), thread("t2", "unknown")] });
      await act(async () => vi.advanceTimersByTime(BOARD_VIEW_REFRESH_MS * 3));
      expect(runtime.refresh).not.toHaveBeenCalled();
      await render({ threads: [thread("t1", "working")] });
      await act(async () => vi.advanceTimersByTime(BOARD_VIEW_REFRESH_MS * 3));
      expect(runtime.refresh).toHaveBeenCalledTimes(3);
      await render({ threads: [thread("t1", "resolved")] });
      await act(async () => vi.advanceTimersByTime(BOARD_VIEW_REFRESH_MS * 3));
      expect(runtime.refresh).toHaveBeenCalledTimes(3);
    });
  });
});
