// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";

const state = vi.hoisted(() => ({
  run: vi.fn(),
  toggle: vi.fn(),
  refresh: vi.fn(),
  upsert: vi.fn(),
  tasks: [] as Array<Record<string, unknown> & { id: string; enabled: boolean }>,
  projects: [] as unknown[],
  runnerState: "ready" as "ready" | "offline",
  navigate: vi.fn(),
  routineProviders: undefined as unknown[] | undefined,
  listeners: new Set<() => void>(),
}));
/** A new list from the host, as the live query delivers it: after and apart from a response. */
function publish(tasks: typeof state.tasks) {
  state.tasks = tasks;
  for (const listener of state.listeners) listener();
}
vi.mock("../../state/entities", () => ({ useProjects: () => state.projects }));
vi.mock("./useLinkMachines", () => ({
  useLinkMachines: () => ({
    label: (id: string) => (id === "ministorm" ? "Ministorm" : "M4"),
    state: (id: string) => (id === "ministorm" ? state.runnerState : "ready"),
  }),
}));
vi.mock("../../teamRules/useTeamRules", async () => {
  const { teamRulesFromSummary } = await import("../../teamRules/teamRulesView");
  return { useTeamRules: () => teamRulesFromSummary(undefined) };
});
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: () => ({}),
    setScheduledTaskEnabled: "toggle",
    runScheduledTaskNow: "run",
    upsertScheduledTask: "upsert",
  },
}));
vi.mock("./useRoutineModel", async () => {
  const { routineTemplateModel } = await import("@specweave-studio/shared/routineTemplates");
  return {
    useRoutineModel: (_environmentId: unknown, template: never, coordinator: never) =>
      routineTemplateModel(
        template,
        coordinator,
        state.routineProviders as never,
        {
          claudeAgent: { regular: "fixture-everyday" },
        } as never,
      ),
  };
});
vi.mock("../../state/query", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  };
  return {
    useEnvironmentQuery: () => ({
      data: { tasks: useSyncExternalStore(subscribe, () => state.tasks) },
      refresh: state.refresh,
    }),
  };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: "run" | "toggle" | "upsert") => state[name],
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  squashAtomCommandFailure: (r: { error: Error }) => r.error,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
  useNavigate: () => state.navigate,
}));
import { ProjectRoutines } from "./ProjectRoutines";
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  state.projects = [];
  state.routineProviders = undefined;
  state.runnerState = "ready";
  state.navigate.mockReset();
  state.run.mockReset().mockResolvedValue({ _tag: "Success" });
  state.toggle.mockReset().mockResolvedValue({ _tag: "Success" });
  state.refresh.mockReset();
  state.upsert.mockReset().mockResolvedValue({ _tag: "Success" });
  const daily = { type: "fixed_time", timeOfDay: "09:00" };
  state.tasks = [
    { id: "daily", projectId: "project", title: "Daily review", enabled: true, schedule: daily },
    {
      id: "foreign",
      projectId: "another",
      title: "Foreign routine",
      enabled: true,
      schedule: daily,
    },
  ];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const openThread = vi.fn();
async function render(canOperate = true, admissionBlocked = false, personal = false) {
  await act(async () =>
    root.render(
      <ProjectRoutines
        environmentId={EnvironmentId.make("host")}
        projectId={ProjectId.make("project")}
        projectKey="atlas"
        canOperate={canOperate}
        admissionBlocked={admissionBlocked}
        personal={personal}
        modelSelection={{ instanceId: "claudeAgent", model: "fixture" } as never}
        onOpenThread={openThread}
      />,
    ),
  );
}
function button(text: string) {
  return [...container.querySelectorAll("button")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  )!;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
describe("Project routine admission and durable browser receipts", () => {
  it("retries an uncertain run after remount with the same ID and allocates anew after acknowledgement", async () => {
    state.run.mockResolvedValueOnce({ _tag: "Failure", error: new Error("Response lost") });
    await render();
    expect(container.textContent).not.toContain("Foreign routine");
    await click("Run now");
    const first = state.run.mock.calls[0]![0].input.commandId;
    expect(first).toBeTruthy();
    expect(container.textContent).toContain("Response lost");
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    await click("Run now");
    expect(state.run.mock.calls[1]![0].input.commandId).toBe(first);
    await click("Run now");
    expect(state.run.mock.calls[2]![0].input.commandId).not.toBe(first);
    expect(state.refresh).toHaveBeenCalledTimes(2);
  });
  it("retains identity after a thrown transport error and guards concurrent clicks", async () => {
    let reject!: (reason: Error) => void;
    state.run.mockImplementationOnce(
      () =>
        new Promise((_, no) => {
          reject = no;
        }),
    );
    await render();
    await act(async () => {
      button("Run now").click();
      button("Run now").click();
    });
    expect(state.run).toHaveBeenCalledTimes(1);
    await act(async () => reject(new Error("Disconnected")));
    expect(container.textContent).toContain("Disconnected");
    await click("Run now");
    expect(state.run.mock.calls[1]![0].input.commandId).toBe(
      state.run.mock.calls[0]![0].input.commandId,
    );
  });
  it("blocks new runs and enabling while paused or archived but allows disabling", async () => {
    await render(true, true);
    expect(button("Run now").disabled).toBe(true);
    expect(button("Pause").disabled).toBe(false);
    await click("Pause");
    expect(state.toggle).toHaveBeenCalledWith({
      environmentId: "host",
      input: { id: "daily", enabled: false },
    });
    state.tasks[0]!.enabled = false;
    await render(true, true);
    expect(button("Enable").disabled).toBe(true);
    await click("Run now");
    expect(state.run).not.toHaveBeenCalled();
  });
  it("blocks all mutations for read-only or disconnected clients", async () => {
    await render(false);
    expect(button("Run now").disabled).toBe(true);
    expect(button("Pause").disabled).toBe(true);
    await click("Pause");
    await click("Run now");
    expect(state.toggle).not.toHaveBeenCalled();
    expect(state.run).not.toHaveBeenCalled();
  });
  it("starts a new intent only after explicit review of a typed unknown-outcome error", async () => {
    state.run.mockResolvedValueOnce({
      _tag: "Failure",
      error: Object.assign(new Error("Check its thread first"), { reason: "run_outcome_unknown" }),
    });
    await render();
    await click("Run now");
    const id = state.run.mock.calls[0]![0].input.commandId;
    expect(container.textContent).toContain("previous run may still be working");
    await click("I checked the previous run; start a new run");
    expect(state.run.mock.calls[1]![0].input.commandId).not.toBe(id);
    expect(container.textContent).not.toContain("previous run may still be working");
  });
  it("never offers a new intent for an ordinary transport failure", async () => {
    state.run.mockRejectedValueOnce(new Error("Timeout"));
    await render();
    await click("Run now");
    expect(container.textContent).not.toContain("I checked the previous run");
  });
  it("keeps a retry safe when session storage is unavailable", async () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    try {
      state.run.mockResolvedValueOnce({ _tag: "Failure", error: new Error("Uncertain") });
      await render();
      await click("Run now");
      await click("Run now");
      expect(state.run.mock.calls[1]![0].input.commandId).toBe(
        state.run.mock.calls[0]![0].input.commandId,
      );
    } finally {
      spy.mockRestore();
    }
  });
});
// A fictional household: nothing here names a real person, account or folder.
describe("Personal routines", () => {
  it("shows a routine's cadence, inputs, result and thread, without Pause when run by hand", async () => {
    state.tasks = [
      {
        id: "tax",
        projectId: "project",
        title: "Monthly tax prep",
        enabled: true,
        schedule: { type: "manual" },
        ownThread: true,
        threadId: "routine-thread-1",
        brief: {
          inputs: [{ label: "Receipts", location: "/fixtures/example-household/receipts" }],
          output: "tax/{period}-prep.md",
          prepareOnly: true,
        },
      },
    ];
    await render(true, false, true);
    expect(container.querySelector("[data-routine-cadence]")?.textContent).toBe("When you ask");
    expect(container.textContent).toContain("/fixtures/example-household/receipts");
    expect(container.textContent).toContain("tax/{period}-prep.md");
    expect(button("Pause")).toBeUndefined();
    await click("Open thread");
    expect(openThread).toHaveBeenCalledWith("routine-thread-1", "host");
  });
  it("saves a template as a hand-run, prepare-only routine with its own thread", async () => {
    state.tasks = [];
    await render(true, false, true);
    expect(container.textContent).toContain("Start from a template");
    await act(async () =>
      [...container.querySelectorAll<HTMLButtonElement>("button.sws-routine-template")]
        .find((b) => b.textContent?.includes("Monthly tax prep"))!
        .click(),
    );
    // Nothing is saved until Save.
    expect(state.upsert).not.toHaveBeenCalled();
    const receipts = container.querySelector<HTMLInputElement>(
      'input[placeholder="Folder with receipts"]',
    )!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(receipts, "/fixtures/example-household/receipts");
      receipts.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save routine");
    const input = state.upsert.mock.calls[0]![0].input;
    expect(input.schedule).toEqual({ type: "manual" });
    expect(input.ownThread).toBe(true);
    expect(input.threadId).toBeNull();
    expect(input.brief).toEqual({
      inputs: [{ label: "Receipts", location: "/fixtures/example-household/receipts" }],
      output: "tax/{period}-prep.md",
      prepareOnly: true,
    });
    expect(state.refresh).toHaveBeenCalled();
  });
  it("waits for the models before saving the reset watch, then names the model it uses (1340 AC-09)", async () => {
    state.tasks = [];
    await render(true, false, true);
    const openWatch = () =>
      act(async () =>
        [...container.querySelectorAll<HTMLButtonElement>("button.sws-routine-template")]
          .find((b) => b.textContent?.includes("Reset announcement watch"))!
          .click(),
      );
    await openWatch();
    const submit = () =>
      container.querySelector<HTMLButtonElement>('.sws-routine-form button[type="submit"]')!;
    expect(submit().textContent).toBe("Loading models…");
    expect(submit().disabled).toBe(true);
    // The everyday model is billed per token: the routine keeps the coordinator's and says so.
    state.routineProviders = [
      {
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        auth: { status: "authenticated" },
        models: [
          { slug: "fixture", billing: "subscription" },
          { slug: "fixture-everyday", billing: "paid-router" },
        ],
      },
    ];
    // A fresh mount: the React Compiler skips a same-prop re-render.
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(true, false, true);
    await openWatch();
    expect(container.textContent).toContain(
      "The everyday model fixture-everyday is billed per token, so it uses fixture, the coordinator's model.",
    );
    // Scheduled on the plan-billed coordinator: the form names the plan's limits.
    await act(async () =>
      container
        .querySelectorAll<HTMLInputElement>('.sws-routine-form input[type="radio"]')[1]!
        .click(),
    );
    expect(container.textContent).toContain("Each scheduled run uses your plan's limits.");
    await click("Save routine");
    expect(state.upsert.mock.calls[0]![0].input.schedule).toEqual({
      type: "interval",
      everyMs: 2 * 60 * 60_000,
    });
    expect(state.upsert.mock.calls[0]![0].input.modelSelection).toEqual({
      instanceId: "claudeAgent",
      model: "fixture",
    });
  });
  it("names each routine's thread and opens the one it has", async () => {
    state.tasks = [
      {
        id: "own",
        projectId: "project",
        title: "SEO watch",
        enabled: true,
        schedule: { type: "manual" },
        ownThread: true,
        threadId: null,
      },
      {
        id: "worker",
        projectId: "project",
        title: "CI wake",
        enabled: true,
        schedule: { type: "manual" },
        threadId: "worker-thread",
      },
    ];
    await render(true, false, true);
    expect(container.textContent).toContain("Own thread");
    await click("Open thread");
    expect(openThread).toHaveBeenCalledWith("worker-thread", "host");
  });
  it("offers only the memory routine outside a personal project", async () => {
    await render();
    expect(container.textContent).toContain("Start from a template");
    expect(container.textContent).toContain("Memory Dream");
    expect(container.textContent).not.toContain("Monthly tax prep");
  });
});

describe("a linked copy whose routines run on another machine", () => {
  const linked = (environmentId: string, projectId: string, active: boolean) => ({
    environmentId,
    id: projectId,
    workspaceSettings: {
      logicalProject: { id: "ig", title: "IG", coordinatorId: "c", members: [] },
      coordinatorBinding: { epoch: 3, state: active ? "active" : "transferred" },
    },
  });
  beforeEach(() => {
    state.projects = [linked("host", "project", false), linked("ministorm", "remote", true)];
    state.tasks = [
      {
        id: "ig",
        projectId: "remote",
        title: "IG post",
        enabled: true,
        ownThread: true,
        schedule: { type: "fixed_time", timeOfDay: "09:00" },
      },
    ];
  });
  it("keeps this machine's worker-thread and webhook routines listed and operable", async () => {
    state.tasks.push(
      {
        id: "ci",
        projectId: "project",
        title: "CI wake",
        enabled: true,
        threadId: "worker-thread",
        schedule: { type: "manual" },
      },
      {
        id: "hook",
        projectId: "project",
        title: "Deploy hook",
        enabled: true,
        ownThread: true,
        schedule: { type: "webhook" },
      },
      {
        id: "resting",
        projectId: "project",
        title: "Resting copy",
        enabled: true,
        ownThread: true,
        schedule: { type: "manual" },
      },
      {
        id: "remote-worker",
        projectId: "remote",
        title: "Remote worker routine",
        enabled: true,
        schedule: { type: "manual" },
      },
    );
    await render();
    expect(container.textContent).toContain("Runs on Ministorm");
    expect(container.textContent).toContain("IG post");
    expect(container.textContent).not.toContain("Resting copy");
    expect(container.textContent).not.toContain("Remote worker routine");
    const here = container.querySelector('[data-routine-group="here"]')!;
    expect(here.textContent).toContain("Runs on M4");
    expect(here.textContent).toContain("CI wake");
    expect(here.textContent).toContain("Deploy hook");
    expect(here.textContent).not.toContain("IG post");
    await act(async () =>
      [...here.querySelectorAll("button")].find((b) => b.textContent === "Run now")!.click(),
    );
    expect(state.run.mock.calls[0]![0]).toMatchObject({
      environmentId: "host",
      input: { id: "ci" },
    });
  });
  it("opens a routine's thread on the machine that holds it", async () => {
    state.tasks = [
      { ...state.tasks[0]!, threadId: "runner-thread" },
      {
        id: "ci",
        projectId: "project",
        title: "CI wake",
        enabled: true,
        threadId: "worker-thread",
        schedule: { type: "manual" },
      },
    ];
    await render();
    openThread.mockClear();
    for (const open of container.querySelectorAll<HTMLButtonElement>("[data-routine-thread]"))
      await act(async () => open.click());
    expect(openThread.mock.calls).toEqual([
      ["runner-thread", "ministorm"],
      ["worker-thread", "host"],
    ]);
  });
  it("keeps them operable while the runner is offline and its copies read-only", async () => {
    state.runnerState = "offline";
    state.tasks = [
      { ...state.tasks[0]!, projectId: "project" },
      {
        id: "ci",
        projectId: "project",
        title: "CI wake",
        enabled: true,
        threadId: "worker-thread",
        schedule: { type: "manual" },
      },
    ];
    await render();
    expect(button("Run now").disabled).toBe(true);
    const here = container.querySelector('[data-routine-group="here"]')!;
    const runHere = [...here.querySelectorAll("button")].find((b) => b.textContent === "Run now")!;
    expect(runHere.disabled).toBe(false);
    await act(async () => runHere.click());
    expect(state.run.mock.calls[0]![0].environmentId).toBe("host");
  });
  it("shows a coordinating copy its own routines beside another coordinating copy", async () => {
    state.projects = [linked("host", "project", true), linked("ministorm", "remote", true)];
    state.tasks = [{ ...state.tasks[0]!, projectId: "project" }];
    await render();
    expect(container.textContent).not.toContain("Runs on Ministorm");
    expect(container.textContent).toContain("IG post");
    await click("Run now");
    expect(state.run.mock.calls[0]![0].environmentId).toBe("host");
  });
  it("shows and changes the runner's routines", async () => {
    await render();
    expect(container.textContent).toContain("Runs on Ministorm");
    await click("Run now");
    expect(state.run.mock.calls[0]![0].environmentId).toBe("ministorm");
    expect(container.querySelector('[data-routine-runner="offline"]')).toBeNull();
  });
  it("says the runner is offline, keeps this copy read-only and offers Run here", async () => {
    state.runnerState = "offline";
    state.tasks = [{ ...state.tasks[0]!, projectId: "project" }];
    await render();
    expect(container.textContent).toContain("Runner offline: Ministorm");
    expect(button("Run now").disabled).toBe(true);
    await click("Run here");
    expect(state.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: "/settings/projects", hash: "project-machines" }),
    );
  });
});

// The clock is pinned and only Date is faked; offsets of minutes, +3 days and +30 days
// keep each row in its group in any time zone the tests run in.
describe("the personal assistant's Agenda (1682)", () => {
  const NOW = Date.parse("2026-12-06T18:00:00Z");
  const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
  const DAY = 24 * 60;
  const daily = { type: "fixed_time", timeOfDay: "09:00" };
  const routine = (id: string, title: string, rest: Record<string, unknown> = {}) => ({
    id,
    projectId: "project",
    title,
    enabled: true,
    schedule: daily,
    lastRunStatus: "never",
    nextRunAt: null,
    lastRunAt: null,
    ...rest,
  });
  const agendaTasks = () => [
    routine("later", "Quarterly review", { nextRunAt: at(30 * DAY) }),
    routine("manual", "Research brief", { schedule: { type: "manual" } }),
    routine("week", "Weekly brief", { nextRunAt: at(3 * DAY), threadId: "week-thread" }),
    routine("today", "Morning briefing", {
      nextRunAt: at(10),
      lastRunAt: at(0),
      lastRunStatus: "succeeded",
    }),
    routine("failed", "Email triage", {
      nextRunAt: at(3 * DAY),
      lastRunAt: at(-3 * DAY),
      lastRunStatus: "failed",
      lastRunError: "The mailbox did not answer.",
    }),
  ];
  const groups = (scope: ParentNode = container) =>
    [...scope.querySelectorAll<HTMLElement>("[data-agenda-group]")].map((group) => [
      group.dataset.agendaGroup,
      group.querySelector(".sws-routines-summary")?.textContent,
      [...group.querySelectorAll("li.sws-routine h3")].map((title) => title.textContent),
    ]);
  const row = (id: string) => container.querySelector<HTMLElement>(`li[data-routine-id="${id}"]`)!;
  const rowButton = (id: string, text: string) =>
    [...row(id).querySelectorAll("button")].find(
      (b) => b.textContent === text || b.getAttribute("aria-label") === text,
    )!;
  // jsdom keeps focus on a disabled button and ignores its blur(); send focus to the page.
  const dropFocus = () => {
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute("tabindex");
  };
  const groupOf = (id: string) =>
    row(id).closest<HTMLElement>("[data-agenda-group]")?.dataset.agendaGroup;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    state.tasks = agendaTasks();
    openThread.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("groups rows as To check, Today, This week and Later, with no block for an empty group (AC-04)", async () => {
    await render(true, false, true);
    expect(container.querySelector("h2")?.textContent).toBe("Agenda");
    expect(groups()).toEqual([
      ["check", "To check", ["Email triage"]],
      ["today", "Today", ["Morning briefing"]],
      ["week", "This week", ["Weekly brief"]],
      ["later", "Later and repeats", ["Quarterly review", "Research brief"]],
    ]);
    // Each list is named by its group.
    for (const group of container.querySelectorAll("[data-agenda-group]")) {
      const list = group.querySelector("ul.sws-routines-list")!;
      expect(document.getElementById(list.getAttribute("aria-labelledby")!)?.textContent).toBe(
        group.querySelector(".sws-routines-summary")?.textContent,
      );
    }
    state.tasks = agendaTasks().filter((task) => task.id === "week" || task.id === "manual");
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(true, false, true);
    expect(groups().map(([id]) => id)).toEqual(["week", "later"]);
  });
  it("keeps one flat list named Routines outside the personal assistant (AC-04)", async () => {
    await render();
    expect(container.querySelector("h2")?.textContent).toBe("Routines");
    expect(container.querySelector("[data-agenda-group]")).toBeNull();
    expect(container.querySelectorAll("ul.sws-routines-list")).toHaveLength(1);
    expect(
      [...container.querySelectorAll("li.sws-routine h3")].map((title) => title.textContent),
    ).toEqual([
      "Quarterly review",
      "Research brief",
      "Weekly brief",
      "Morning briefing",
      "Email triage",
    ]);
    expect(container.textContent).not.toContain("Agenda");
    expect(container.textContent).not.toContain("To check");
  });
  it("groups a linked copy's own list the same way and acts on this machine (AC-04)", async () => {
    const linked = (environmentId: string, projectId: string, active: boolean) => ({
      environmentId,
      id: projectId,
      workspaceSettings: {
        logicalProject: { id: "percy", title: "Persi", coordinatorId: "c", members: [] },
        coordinatorBinding: { epoch: 3, state: active ? "active" : "transferred" },
      },
    });
    state.projects = [linked("host", "project", false), linked("ministorm", "remote", true)];
    state.tasks = [
      routine("briefing", "Morning briefing", {
        projectId: "remote",
        ownThread: true,
        nextRunAt: at(10),
      }),
      routine("hook", "Deploy hook", { ownThread: true, schedule: { type: "webhook" } }),
      routine("ci", "CI wake", {
        threadId: "worker-thread",
        nextRunAt: at(3 * DAY),
        lastRunStatus: "failed",
      }),
    ];
    await render(true, false, true);
    const here = container.querySelector<HTMLElement>('[data-routine-group="here"]')!;
    expect(groups(here)).toEqual([
      ["check", "To check", ["CI wake"]],
      ["later", "Later and repeats", ["Deploy hook"]],
    ]);
    const main = [...container.querySelectorAll<HTMLElement>("[data-agenda-group]")].filter(
      (group) => !here.contains(group),
    );
    expect(main.map((group) => group.dataset.agendaGroup)).toEqual(["today"]);
    await act(async () => rowButton("ci", "Run now").click());
    await act(async () => rowButton("briefing", "Run now").click());
    await act(async () => rowButton("ci", "Pause").click());
    expect(state.run.mock.calls.map(([call]) => [call.environmentId, call.input.id])).toEqual([
      ["host", "ci"],
      ["ministorm", "briefing"],
    ]);
    expect(state.toggle.mock.calls[0]![0]).toMatchObject({
      environmentId: "host",
      input: { id: "ci", enabled: false },
    });
    await act(async () => rowButton("ci", "Open thread").click());
    expect(openThread).toHaveBeenCalledWith("worker-thread", "host");
  });
  it("runs, pauses, enables and opens the thread of the row it sits on (AC-05)", async () => {
    state.tasks = [...agendaTasks(), routine("paused", "Paused digest", { enabled: false })];
    await render(true, false, true);
    await act(async () => rowButton("week", "Run now").click());
    await act(async () => rowButton("today", "Pause").click());
    await act(async () => rowButton("paused", "Enable").click());
    await act(async () => rowButton("week", "Open thread").click());
    expect(state.run.mock.calls.map(([call]) => [call.environmentId, call.input.id])).toEqual([
      ["host", "week"],
    ]);
    expect(
      state.toggle.mock.calls.map(([call]) => [
        call.environmentId,
        call.input.id,
        call.input.enabled,
      ]),
    ).toEqual([
      ["host", "today", false],
      ["host", "paused", true],
    ]);
    expect(openThread.mock.calls).toEqual([["week-thread", "host"]]);
    // Only the routine with a thread offers it; one run by hand has nothing to pause.
    expect(container.querySelectorAll("[data-routine-thread]")).toHaveLength(1);
    expect(rowButton("today", "Open thread")).toBeUndefined();
    expect(rowButton("manual", "Pause")).toBeUndefined();
    expect(container.textContent).toContain("Start from a template");
  });
  it("moves a run with an unknown outcome to To check and keeps focus on its button (AC-06)", async () => {
    state.run.mockResolvedValueOnce({
      _tag: "Failure",
      error: Object.assign(new Error("Check its thread first"), { reason: "run_outcome_unknown" }),
    });
    await render(true, false, true);
    expect(groupOf("week")).toBe("week");
    const run = rowButton("week", "Run now");
    run.focus();
    await act(async () => run.click());
    expect(groupOf("week")).toBe("check");
    // The unknown-outcome row leads the group, with its notice.
    expect(groups()[0]).toEqual(["check", "To check", ["Weekly brief", "Email triage"]]);
    expect(row("week").textContent).toContain("previous run may still be working");
    expect(rowButton("week", "I checked the previous run; start a new run")).toBeDefined();
    expect(run.isConnected).toBe(false);
    expect(document.activeElement).toBe(rowButton("week", "Run now"));
    // Confirming starts a new run; the row goes back to This week and keeps focus.
    const confirm = rowButton("week", "I checked the previous run; start a new run");
    confirm.focus();
    await act(async () => confirm.click());
    expect(state.run).toHaveBeenCalledTimes(2);
    expect(groupOf("week")).toBe("week");
    expect(document.activeElement).toBe(rowButton("week", "Run now"));
  });
  it("keeps focus on the row's button when Pause moves it to another group (AC-06)", async () => {
    state.toggle.mockImplementation(
      async ({ input }: { input: { id: string; enabled: boolean } }) => {
        state.tasks = state.tasks.map((task) =>
          task.id === input.id ? { ...task, enabled: input.enabled } : task,
        );
        return { _tag: "Success" };
      },
    );
    await render(true, false, true);
    const pause = rowButton("week", "Pause");
    pause.focus();
    await act(async () => pause.click());
    expect(groupOf("week")).toBe("later");
    expect(pause.isConnected).toBe(false);
    expect(document.activeElement).toBe(rowButton("week", "Enable"));
    // Enabling moves it back, and focus follows again.
    await act(async () => rowButton("week", "Enable").click());
    expect(groupOf("week")).toBe("week");
    expect(document.activeElement).toBe(rowButton("week", "Pause"));
  });
  it("keeps focus through a response that arrives before the list update (AC-06)", async () => {
    let respond!: (value: { _tag: string }) => void;
    state.toggle.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    await render(true, false, true);
    const pause = rowButton("week", "Pause");
    pause.focus();
    await act(async () => pause.click());
    // A browser drops focus from a button that turns disabled while the action runs.
    expect(pause.disabled).toBe(true);
    await act(async () => dropFocus());
    expect(document.activeElement).toBe(document.body);
    // Step 1, the response: the row has not moved yet and its button takes focus back.
    await act(async () => respond({ _tag: "Success" }));
    expect(groupOf("week")).toBe("week");
    expect(pause.isConnected).toBe(true);
    expect(document.activeElement).toBe(pause);
    // Step 2, the refreshed list: the row moves, the old button is gone, focus follows.
    await act(async () =>
      publish(state.tasks.map((task) => (task.id === "week" ? { ...task, enabled: false } : task))),
    );
    expect(groupOf("week")).toBe("later");
    expect(pause.isConnected).toBe(false);
    expect(document.activeElement).toBe(rowButton("week", "Enable"));
    // The move used the note up: a later update leaves focus where the person put it.
    dropFocus();
    await act(async () => publish(state.tasks.map((task) => ({ ...task }))));
    expect(document.activeElement).toBe(document.body);
  });
  it("never gives focus to a button that did not have it (AC-06)", async () => {
    state.toggle.mockImplementation(
      async ({ input }: { input: { id: string; enabled: boolean } }) => {
        publish(
          state.tasks.map((task) =>
            task.id === input.id ? { ...task, enabled: input.enabled } : task,
          ),
        );
        return { _tag: "Success" };
      },
    );
    await render(true, false, true);
    // A click that leaves focus on the page, as a pointer click does in some browsers.
    expect(document.activeElement).toBe(document.body);
    await act(async () => rowButton("today", "Run now").click());
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.body);
    await act(async () => rowButton("week", "Pause").click());
    expect(groupOf("week")).toBe("later");
    expect(document.activeElement).toBe(document.body);
  });
  it("drops the focus note as soon as the person does something else (AC-06)", async () => {
    await render(true, false, true);
    const pause = rowButton("week", "Pause");
    pause.focus();
    await act(async () => pause.click());
    expect(groupOf("week")).toBe("week");
    // They press a key or the pointer, and focus ends up on the page.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    dropFocus();
    await act(async () =>
      publish(state.tasks.map((task) => (task.id === "week" ? { ...task, enabled: false } : task))),
    );
    expect(groupOf("week")).toBe("later");
    expect(document.activeElement).toBe(document.body);
  });
  it("regroups at local midnight and when the tab is shown again (AC-01)", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    state.tasks = [routine("slot", "Evening digest", { nextRunAt: at(10) })];
    await render(true, false, true);
    expect(groupOf("slot")).toBe("today");
    // No list arrives overnight. 25 hours on, the slot that never started needs a look.
    await act(async () => {
      vi.advanceTimersByTime(25 * 60 * 60_000);
    });
    expect(groupOf("slot")).toBe("check");
    // The timer is set again for the following midnight, and cleared with the pane.
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    // A tab that slept through midnight (its timer never fired) regroups when shown.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    root = createRoot(container);
    await render(true, false, true);
    expect(groupOf("slot")).toBe("today");
    vi.setSystemTime(NOW + 25 * 60 * 60_000);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(groupOf("slot")).toBe("check");
  });
  it("keeps no midnight timer outside the personal assistant (AC-04)", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    await render();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not pull focus back once the person has moved on (AC-06)", async () => {
    let finish!: (value: { _tag: string; error: Error }) => void;
    state.run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render(true, false, true);
    const run = rowButton("week", "Run now");
    run.focus();
    await act(async () => run.click());
    const elsewhere = container.querySelector<HTMLButtonElement>("button.sws-routine-template")!;
    elsewhere.focus();
    await act(async () =>
      finish({
        _tag: "Failure",
        error: Object.assign(new Error("Check its thread first"), {
          reason: "run_outcome_unknown",
        }),
      }),
    );
    expect(groupOf("week")).toBe("check");
    expect(document.activeElement).toBe(elsewhere);
  });
  it("shows Next and Last ran together on the agenda, Next only elsewhere (AC-07)", async () => {
    await render(true, false, true);
    const times = (id: string) =>
      [...row(id).querySelectorAll(".sws-routine-meta span")]
        .map((span) => span.textContent ?? "")
        .filter((text) => /^(Next|Last ran) /.test(text))
        .map((text) =>
          text
            .split(" ")
            .slice(0, text.startsWith("Last") ? 2 : 1)
            .join(" "),
        );
    expect(times("today")).toEqual(["Next", "Last ran"]);
    expect(times("failed")).toEqual(["Next", "Last ran"]);
    expect(times("week")).toEqual(["Next"]);
    expect(row("today").querySelectorAll("time")).toHaveLength(2);
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(times("today")).toEqual(["Next"]);
    expect(times("failed")).toEqual(["Next"]);
  });
});
