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
}));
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
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: { tasks: state.tasks },
    refresh: state.refresh,
  }),
}));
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
