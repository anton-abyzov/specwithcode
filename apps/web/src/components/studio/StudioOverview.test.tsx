// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";

const state = vi.hoisted(() => ({
  createDraft: vi.fn(async () => ({
    kind: "draft",
    draftId: "owned-new-draft",
    threadId: "owned-new-thread",
  })),
  setModel: vi.fn(),
  newThread: vi.fn(async () => ({ draftId: "aide-draft", threadId: "aide-topic" })),
  validateDraft: vi.fn(() => true),
  /** The worker project's coordinator, which routes its other threads to its page. */
  workerCoordinator: null as string | null,
  retryNow: vi.fn(async (_environmentId: string) => ({ _tag: "Success" })),
  refreshAtom: vi.fn(),
  workerArchived: false,
  /** The worker project is a personal assistant, and whether Settings shows Persi. */
  workerPersonal: false,
  aideEnabled: true,
  /** Every machine has reported or had its tries; and whether this machine's chats are in. */
  allReported: true,
  reports: new Map<string, import("../../state/shell").EnvironmentShellReport>(),
  primaryLive: true,
  /** Nicknames by machine, as Settings > Machines saves them. */
  nicknames: {} as Record<string, string>,
  shells: [] as EnvironmentThreadShell[],
  projects: [
    { id: "project-local", environmentId: "host-local", title: "Local project" },
    { id: "project-worker", environmentId: "host-worker", title: "Worker project" },
  ],
  environments: [
    { environmentId: "host-local", label: "Main Mac", connection: { phase: "connected" } },
    { environmentId: "host-worker", label: "Worker Mac", connection: { phase: "connected" } },
  ],
  providers: [
    {
      instanceId: "native-worker",
      driver: "codex",
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      models: [{ slug: "actual-model", isDefault: true, isLegacy: false }],
    },
  ],
}));
// Attention transport is isolated; root selection and aggregation remain real.
vi.mock("./WhatYouCanDo", () => ({ WhatYouCanDo: () => null }));
vi.mock("./firstFeature/FirstFeatureOffer", () => ({
  FirstFeatureOffer: () => <div data-testid="first-feature-offer" />,
}));
vi.mock("~/connection/catalog", () => ({ environmentCatalog: { retryNow: "retry-now" } }));
vi.mock("~/state/shell", () => ({
  environmentShell: { stateAtom: (environmentId: string) => `shell:${environmentId}` },
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => state.retryNow }));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  const { createContext } = await import("react");
  return { ...actual, RegistryContext: createContext({ refresh: state.refreshAtom }) };
});
vi.mock("../../studio/fleet", () => ({ projectRemoteAttentionAtom: {} }));
vi.mock("../../studio/useProjectAttention", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../studio/useProjectAttention")>();
  return {
    ...actual,
    useAttentionMembers: (
      projects: import("../../studio/useProjectAttention").AttentionProjectMember[],
    ) =>
      actual.expandAttentionProjects(projects).map((project) => ({
        environmentId: project.environmentId,
        projectId: project.id,
        coordinatorThreadId:
          project.workspaceSettings?.coordinatorThreadId ?? `project-coordinator:${project.id}`,
        includeUserRoots: Boolean(project.workspaceSettings?.logicalProject),
        freshness:
          state.environments.find((host) => host.environmentId === project.environmentId)
            ?.connection.phase === "connected"
            ? ("live" as const)
            : ("offline" as const),
        remoteWorkers: [],
        remoteWorkersComplete: true,
      })),
  };
});
vi.mock("../settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => [
    {
      projectKey: "local",
      displayName: "Local project",
      memberProjectRefs: [{ environmentId: "host-local", projectId: "project-local" }],
      memberProjects: [{ environmentId: "host-local", id: "project-local" }],
    },
    {
      projectKey: "worker",
      displayName: "Worker project",
      memberProjectRefs: [{ environmentId: "host-worker", projectId: "project-worker" }],
      memberProjects: [
        {
          environmentId: "host-worker",
          id: "project-worker",
          workspaceSettings: {
            coordinatorThreadId: state.workerCoordinator,
            archived: state.workerArchived,
            ...(state.workerPersonal ? { kind: "personal" } : {}),
          },
        },
      ],
    },
  ],
}));
vi.mock("../ProjectFavicon", () => ({ ProjectFavicon: () => <span /> }));
// The real pieces, without the popup machinery: what the trigger, value and items are given shows up.
vi.mock("../ui/select", async () => {
  const { createContext, useContext } = await import("react");
  const Chosen = createContext<{ value: string; choose: (value: string) => void }>({
    value: "",
    choose: () => {},
  });
  return {
    Select: (props: {
      children: ReactNode;
      value: string;
      onValueChange: (value: string) => void;
    }) => (
      <Chosen.Provider value={{ value: props.value, choose: props.onValueChange }}>
        {props.children}
      </Chosen.Provider>
    ),
    SelectTrigger: (props: {
      children: ReactNode;
      id?: string;
      className?: string;
      autoFocus?: boolean;
    }) => (
      <button
        type="button"
        role="combobox"
        id={props.id}
        className={props.className}
        autoFocus={props.autoFocus}
        data-value={useContext(Chosen).value}
      >
        {props.children}
      </button>
    ),
    SelectValue: (props: { children: (value: string) => ReactNode }) =>
      props.children(useContext(Chosen).value),
    SelectPopup: (props: { children: ReactNode }) => <div role="listbox">{props.children}</div>,
    SelectItem: (props: { children: ReactNode; value: string; label?: string }) => {
      const { choose } = useContext(Chosen);
      return (
        <div
          role="option"
          aria-selected="false"
          data-value={props.value}
          data-label={props.label}
          onClick={() => choose(props.value)}
        >
          {props.children}
        </div>
      );
    },
  };
});
vi.mock("../../hooks/useSettings", () => ({ useAideEnabled: () => state.aideEnabled }));
vi.mock("../../state/entities", () => ({
  useProjects: () =>
    state.workerPersonal
      ? state.projects.map((project) =>
          project.id === "project-worker"
            ? { ...project, workspaceSettings: { kind: "personal" } }
            : project,
        )
      : state.projects,
  useThreadShells: () => state.shells,
  useServerConfigs: () => new Map([["host-worker", { providers: state.providers }]]),
  useAllEnvironmentShellsBootstrapped: () => state.allReported,
  useEnvironmentShellLive: () => state.primaryLive,
  useEnvironmentShellReports: () => state.reports,
}));
// Machines are named by nickname and color, as the sidebar names them.
vi.mock("../../studio/machineIdentity", () => ({
  useMachineIdentities: () => (environmentId: string, fallbackLabel?: string | null) => ({
    environmentId,
    name: state.nicknames[environmentId] ?? fallbackLabel ?? environmentId,
    color: environmentId === "host-local" ? "rose" : "blue",
    icon: "laptop",
    short: "M",
    derivedShort: "M",
  }),
  machineColorProps: (identity: { color: string } | null | undefined) =>
    identity ? { "data-machine-color": identity.color } : {},
}));
const NO_UNREACHABLE_ENVIRONMENTS: ReadonlySet<string> = new Set();
let environmentIdsCache: { readonly key: string; readonly ids: ReadonlyArray<string> } | null =
  null;
// One array per set of ids, as the real atom gives, so effects keyed on it do not re-run.
function mockedEnvironmentIds(): ReadonlyArray<string> {
  const ids = state.environments.map((environment) => environment.environmentId);
  const key = ids.join("\n");
  if (environmentIdsCache?.key !== key) environmentIdsCache = { key, ids };
  return environmentIdsCache.ids;
}
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: state.environments,
    isReady: true,
    networkStatus: "online",
  }),
  usePrimaryEnvironmentId: () => "host-local",
  useEnvironmentIds: () => mockedEnvironmentIds(),
  useUnreachableEnvironmentIds: () => NO_UNREACHABLE_ENVIRONMENTS,
}));
// Finder dictation needs the desktop speech bridge; these tests cover the list itself.
vi.mock("../FinderDictation", () => ({
  useFinderDictation: () => ({ available: false, phase: "idle", cancel: () => undefined }),
  FinderDictationButton: () => null,
  FinderDictationStatus: () => null,
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["host-local", "host-worker"]),
  // Increment progress needs file access; these sessions show their todo lists only.
  useEnvironmentScope: () => false,
  useEnvironmentScopeAccess: () => "denied",
}));
vi.mock("../../hooks/useNewChatDestination", () => ({
  useNewChatDestination: () => state.createDraft,
}));
vi.mock("../../hooks/useHandleNewThread", () => ({
  useNewThreadHandler: () => state.newThread,
}));
vi.mock("../../composerDraftStore", () => ({
  useComposerDraftStore: { getState: () => ({ setModelSelection: state.setModel }) },
}));
vi.mock("../../env", () => ({ isElectron: false }));
vi.mock("../../branding", () => ({ APP_DISPLAY_NAME: "SpecWithCode", APP_VERSION: "1.0.304" }));
vi.mock("../WorkspacePageHeader", () => ({
  WorkspacePageHeader: ({ children }: { children: React.ReactNode }) => <header>{children}</header>,
}));
vi.mock("../ui/sidebar", () => ({
  SidebarInset: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search: _search,
    children,
    ...props
  }: {
    to: string;
    params?: { environmentId?: string; threadId?: string; projectKey?: string };
    search?: unknown;
    children: React.ReactNode;
  }) => (
    <a
      href={
        params?.projectKey
          ? `/projects/${params.projectKey}`
          : params
            ? `/${params.environmentId}/${params.threadId}`
            : to
      }
      {...props}
    >
      {children}
    </a>
  ),
}));
vi.mock("./CapacityFleet", () => ({
  CapacityFleet: ({
    onNewDraft,
  }: {
    onNewDraft: (
      env: string,
      model: { instanceId: string; model: string },
      validate?: () => boolean,
    ) => void;
  }) => (
    <>
      <button
        onClick={() =>
          onNewDraft("host-worker", { instanceId: "native-worker", model: "actual-model" })
        }
      >
        Choose verified worker profile
      </button>
      <button
        onClick={() =>
          onNewDraft(
            "host-worker",
            { instanceId: "native-worker", model: "actual-model" },
            state.validateDraft,
          )
        }
      >
        Choose policy draft
      </button>
    </>
  ),
}));

import { StudioOverview } from "./StudioOverview";
const reportedBy = (...ids: string[]) =>
  new Map(ids.map((id) => [id, { arrived: true, live: true, refreshing: false, error: null }]));
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  state.createDraft.mockClear();
  state.setModel.mockClear();
  state.validateDraft.mockReset();
  state.validateDraft.mockReturnValue(true);
  state.shells = [];
  state.workerCoordinator = null;
  state.workerArchived = false;
  state.workerPersonal = false;
  state.aideEnabled = true;
  state.allReported = true;
  state.reports = reportedBy("host-local", "host-worker");
  state.primaryLive = true;
  state.nicknames = {};
  state.createDraft.mockResolvedValue({
    kind: "draft",
    draftId: "owned-new-draft",
    threadId: "owned-new-thread",
  });
  state.environments[1]!.connection.phase = "connected";
  state.providers[0]!.installed = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});
async function render() {
  await act(async () => root.render(<StudioOverview />));
}
async function click(text: string) {
  // A shortcut hint inside a button is not part of its name.
  const name = (b: HTMLButtonElement) => {
    const copy = b.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("kbd").forEach((kbd) => kbd.remove());
    return copy.textContent?.trim();
  };
  const button = [...container.querySelectorAll("button")].find((b) => name(b) === text.trim());
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
function option(value: string) {
  return container.querySelector<HTMLElement>(`[role="option"][data-value="${value}"]`);
}
async function select(value: string) {
  expect(option(value)).not.toBeNull();
  await act(async () => option(value)!.click());
}
function shell(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    id,
    environmentId: "host-worker",
    projectId: "project-worker",
    title: `Cached ${id}`,
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceId: "native-worker",
    updatedAt: "2026-10-07T18:00:00Z",
    createdAt: "2026-10-07T18:00:00Z",
    settledOverride: null,
    settledAt: null,
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  } as EnvironmentThreadShell;
}

describe("deliberate native session entry", () => {
  it("keeps overview on mount, rerender and reload without creating a draft", async () => {
    await render();
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("Nothing needs you");
    expect(state.createDraft).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(state.createDraft).not.toHaveBeenCalled();
  });
  it("does not claim partial observations for an empty workspace", async () => {
    const projects = state.projects;
    state.projects = [];
    state.shells = [];
    try {
      await render();
      expect(container.querySelector(".studio-stale-notice")).toBeNull();
      expect(container.querySelector("h1")?.textContent).toBe("Nothing needs you");
    } finally {
      state.projects = projects;
    }
  });
  it("keeps partial observations when an empty workspace has an offline host", async () => {
    const { projects, environments } = state;
    state.projects = [];
    state.shells = [];
    state.environments = [
      environments[0]!,
      { ...environments[1]!, connection: { phase: "disconnected" } },
    ];
    try {
      await render();
      // The notice names the machine that is behind and links to its connection.
      const notice = container.querySelector(".studio-stale-notice");
      expect(notice?.textContent).toContain("Worker Mac is offline");
      // Check connection retries the offline machine now instead of only opening settings.
      const check = [...(notice?.querySelectorAll("button") ?? [])].find(
        (button) => button.textContent === "Check connection",
      );
      await act(async () => check?.click());
      expect(state.retryNow).toHaveBeenCalledWith("host-worker");
      expect(state.refreshAtom).not.toHaveBeenCalled();
    } finally {
      state.projects = projects;
      state.environments = environments;
    }
  });
  it("opens chooser from an explicit click and creates only the chosen scoped draft", async () => {
    await render();
    await click("New chat");
    expect(state.createDraft).not.toHaveBeenCalled();
    const field = container.querySelector<HTMLElement>("#studio-project")!;
    expect(field.getAttribute("role")).toBe("combobox");
    expect(container.querySelector('label[for="studio-project"]')?.textContent).toBe(
      "Project and machine",
    );
    expect(document.activeElement).toBe(field);
    expect(field.textContent).toBe("Choose a registered project…");
    expect(field.dataset.value).toBe("");
    const worker = option("host-worker:project-worker")!;
    expect(worker.querySelector(".studio-project-choice-title")?.textContent).toBe(
      "Worker project",
    );
    expect(worker.querySelector(".studio-project-choice-host")?.textContent).toBe("Worker Mac");
    // Typing matches the name and host, not the icon's letters run together with them.
    expect(worker.dataset.label).toBe("Worker project / Worker Mac");
    await select("host-worker:project-worker");
    expect(field.dataset.value).toBe("host-worker:project-worker");
    expect(field.querySelector(".studio-project-choice-title")?.textContent).toBe("Worker project");
    expect(field.querySelector(".studio-project-choice-host")?.textContent).toBe("Worker Mac");
    await click("Open native draft");
    expect(state.createDraft).toHaveBeenCalledTimes(1);
    expect(state.createDraft).toHaveBeenCalledWith(
      {
        environmentId: "host-worker",
        projectId: "project-worker",
      },
      {
        environmentSelection: "manual",
        model: undefined,
      },
    );
    expect(state.setModel).not.toHaveBeenCalled();
  });
  it("clears the choice when the chosen project is no longer offered", async () => {
    await render();
    await click("New chat");
    await select("host-worker:project-worker");
    const open = () =>
      [...container.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Open native draft"),
      )!;
    expect(open().disabled).toBe(false);
    const environments = state.environments;
    try {
      // A new list, as the store hands over when a host drops.
      state.environments = environments.map((environment) =>
        environment.environmentId === "host-worker"
          ? { ...environment, connection: { phase: "disconnected" } }
          : environment,
      );
      await render();
      const field = container.querySelector<HTMLElement>("#studio-project")!;
      expect(option("host-worker:project-worker")).toBeNull();
      expect(field.textContent).toBe("Choose a registered project…");
      expect(field.dataset.value).toBe("");
      expect(open().disabled).toBe(true);
      await act(async () => open().click());
      expect(state.createDraft).not.toHaveBeenCalled();
    } finally {
      state.environments = environments;
    }
  });
  it("applies a configured native model only to the returned owned new draft", async () => {
    await render();
    await click("Choose verified worker profile");
    await select("host-worker:project-worker");
    await click("Open native draft");
    expect(state.createDraft).toHaveBeenCalledWith(
      {
        environmentId: "host-worker",
        projectId: "project-worker",
      },
      {
        environmentSelection: "manual",
        model: { instanceId: "native-worker", model: "actual-model" },
      },
    );
    expect(state.setModel).toHaveBeenCalledWith(
      "owned-new-draft",
      { instanceId: "native-worker", model: "actual-model" },
      { explicit: true },
    );
  });
  it("pins a valid policy-selected host before applying its native model", async () => {
    await render();
    await click("Choose policy draft");
    await select("host-worker:project-worker");
    await click("Open native draft");
    expect(state.validateDraft).toHaveBeenCalled();
    expect(state.createDraft).toHaveBeenCalledWith(
      {
        environmentId: "host-worker",
        projectId: "project-worker",
      },
      {
        environmentSelection: "manual",
        model: { instanceId: "native-worker", model: "actual-model" },
      },
    );
    expect(state.createDraft.mock.invocationCallOrder[0]).toBeLessThan(
      state.setModel.mock.invocationCallOrder[0]!,
    );
  });
  it("hands a workers-only copy to the coordinator handoff, which names the copy", async () => {
    const projects = state.projects;
    const domain = { id: "one", title: "Atlas", coordinatorId: "c", members: [] };
    // "Copy files only" left the worker's copy transferred to the main Mac's coordinator.
    state.projects = [
      {
        ...projects[0]!,
        workspaceSettings: {
          logicalProject: domain,
          coordinatorBinding: { epoch: 1, state: "active" },
        },
      },
      {
        ...projects[1]!,
        workspaceSettings: {
          logicalProject: domain,
          coordinatorBinding: {
            epoch: 1,
            state: "transferred",
            successor: {
              environmentId: "host-local",
              projectId: "project-local",
              coordinatorThreadId: "project-coordinator:project-local",
            },
          },
        },
      },
    ] as unknown as typeof projects;
    try {
      await render();
      await click("Choose verified worker profile");
      await select("host-worker:project-worker");
      await click("Open native draft");
      // The handoff opens the coordinator and names this copy; the model stays for a
      // standalone draft on the worker's own machine.
      expect(state.createDraft).toHaveBeenCalledWith(
        { environmentId: "host-worker", projectId: "project-worker" },
        {
          environmentSelection: "manual",
          model: { instanceId: "native-worker", model: "actual-model" },
        },
      );
    } finally {
      state.projects = projects;
    }
  });
  it("rejects an instance that became unavailable before the click", async () => {
    await render();
    await click("Choose verified worker profile");
    state.providers[0]!.installed = false;
    await render();
    await select("host-worker:project-worker");
    await click("Open native draft");
    expect(state.createDraft).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
  });
  it("rechecks the selected capacity policy before opening its chosen project draft", async () => {
    await render();
    await click("Choose policy draft");
    await select("host-worker:project-worker");
    state.validateDraft.mockReturnValue(false);
    await click("Open native draft");
    expect(state.validateDraft).toHaveBeenCalled();
    expect(state.createDraft).not.toHaveBeenCalled();
    expect(state.setModel).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("no longer available");
  });
  it("keeps a disconnected worker out of new-session choices", async () => {
    state.environments[1]!.connection.phase = "offline";
    await render();
    await click("Choose verified worker profile");
    expect(container.textContent).toContain("No connected project is available");
    expect(state.createDraft).not.toHaveBeenCalled();
  });
  it("retains disconnected cached sessions without reporting current work or attention", async () => {
    state.shells = [
      // Active just now, so the run reads as working rather than stalled.
      shell("working", {
        runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
        updatedAt: new Date().toISOString(),
      }),
      shell("approval", { hasPendingApprovals: true }),
    ];
    const setWorkerConnection = (phase: string) => {
      state.environments = state.environments.map((environment) =>
        environment.environmentId === "host-worker"
          ? { ...environment, connection: { phase } }
          : environment,
      );
    };
    const heading = () => container.querySelector("h1")?.textContent;
    const summary = () => container.querySelector(".studio-intro")?.textContent;

    setWorkerConnection("offline");
    await render();
    expect(summary()).toContain("None working");
    expect(heading()).toBe("Nothing needs you");
    expect(container.textContent).toContain("Disconnected · Last observed: Working");
    expect(container.textContent).toContain("Disconnected · Last observed: Approval requested");
    expect(container.querySelectorAll(".studio-session-item")).toHaveLength(2);
    expect(container.querySelector('a[href="/host-worker/approval"]')).not.toBeNull();
    expect(
      container.querySelectorAll(".studio-session-item .studio-state-dot:is(.moss, .amber, .red)"),
    ).toHaveLength(0);
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(0);

    setWorkerConnection("connected");
    await render();
    // The running chat that also asks for approval is listed under Needs you, not Working.
    expect(summary()).toContain("1 working");
    expect(heading()).toBe("1 chat needs you");
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(1);
    expect(container.textContent).not.toContain("Disconnected · Last observed:");
    expect(state.createDraft).not.toHaveBeenCalled();
  });
  it("leaves out the threads and sessions of archived projects, as the sidebar does", async () => {
    state.shells = [
      shell("archived-ask", { hasPendingApprovals: true }),
      shell("local-ask", {
        environmentId: "host-local" as EnvironmentThreadShell["environmentId"],
        projectId: "project-local" as EnvironmentThreadShell["projectId"],
        hasPendingApprovals: true,
      }),
    ];
    state.workerArchived = true;
    await render();
    expect(container.querySelectorAll(".studio-session-item")).toHaveLength(1);
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(1);
    expect(container.textContent).toContain("Cached local-ask");
    expect(container.textContent).not.toContain("Cached archived-ask");
    expect(container.textContent).not.toContain("Worker project");

    state.workerArchived = false;
    await render();
    expect(container.querySelectorAll(".studio-session-item")).toHaveLength(2);
  });
  it("leaves out a hidden personal assistant, its chats and its draft choice", async () => {
    state.shells = [
      shell("aide-ask", { hasPendingApprovals: true }),
      shell("local-ask", {
        environmentId: "host-local" as EnvironmentThreadShell["environmentId"],
        projectId: "project-local" as EnvironmentThreadShell["projectId"],
        hasPendingApprovals: true,
      }),
    ];
    state.workerPersonal = true;
    state.aideEnabled = false;
    await render();
    expect(container.querySelectorAll(".studio-session-item")).toHaveLength(1);
    expect(container.textContent).toContain("Cached local-ask");
    expect(container.textContent).not.toContain("Cached aide-ask");
    expect(container.textContent).not.toContain("Worker project");
    await click("New chat");
    expect(option("host-local:project-local")).not.toBeNull();
    expect(option("host-worker:project-worker")).toBeNull();

    // Turned back on, the same assistant and its chat return: nothing was deleted.
    state.aideEnabled = true;
    await render();
    expect(container.querySelectorAll(".studio-session-item")).toHaveLength(2);
    expect(container.textContent).toContain("Worker project");
  });
  it("gives the personal assistant its own entry, outside Projects and every project count", async () => {
    state.shells = [shell("aide-ask", { hasPendingApprovals: true })];
    state.workerPersonal = true;
    await render();
    const projectsPanel = container.querySelector('[aria-labelledby="studio-projects-title"]')!;
    expect(projectsPanel.textContent).not.toContain("Worker project");
    expect(projectsPanel.querySelectorAll(".studio-project")).toHaveLength(1);
    expect(projectsPanel.querySelector(".studio-count")?.textContent).toBe("1");
    expect(container.querySelector(".studio-intro")?.textContent).toContain("in 1 project on");
    const workerMac = [...container.querySelectorAll(".studio-machine")].find((row) =>
      row.textContent?.includes("Worker Mac"),
    );
    expect(workerMac?.textContent).toContain("0 projects");

    const entry = container.querySelector('[aria-labelledby="studio-assistant-title"]')!;
    expect(container.querySelector("#studio-assistant-title")?.textContent).toBe(
      "Personal assistant",
    );
    // Projects lead the rail; the assistant has its own section after them, before Machines.
    expect(
      projectsPanel.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      entry.compareDocumentPosition(
        container.querySelector('[aria-labelledby="studio-machines-title"]')!,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const rows = entry.querySelectorAll(
      '[role="group"][aria-label="Personal assistant"] .studio-project',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector("a")?.getAttribute("href")).toBe("/projects/worker");
    // More than one machine: the row names the machine it lives on.
    expect(rows[0]!.textContent).toContain("Worker Mac");
    expect(rows[0]!.querySelector(".studio-pill.amber")?.textContent).toBe("1");
    expect(rows[0]!.querySelector('[aria-label^="New chat in"]')).toBeNull();
    expect(
      rows[0]!.querySelector('[aria-label="Show only topics that need you in Worker project"]'),
    ).not.toBeNull();
    // Its "+" starts a new topic aimed at Persi, not the chooser of projects.
    state.newThread.mockClear();
    const newTopic = rows[0]!.querySelector<HTMLButtonElement>(
      '[aria-label="New topic in Worker project"]',
    )!;
    expect(newTopic.disabled).toBe(false);
    await act(async () => newTopic.click());
    expect(state.newThread).toHaveBeenCalledWith(
      { environmentId: "host-worker", projectId: "project-worker" },
      { environmentSelection: "manual" },
    );
    expect(container.querySelector("#studio-project")).toBeNull();
    // Its topics that need the person are still real work waiting on them.
    expect(container.querySelector("#studio-heading")?.textContent).toBe("1 chat needs you");
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(1);
    // A new chat's project picker does not offer it.
    await click("New chat");
    expect(option("host-local:project-local")).not.toBeNull();
    expect(option("host-worker:project-worker")).toBeNull();
  });
  it("lists an archived assistant, as the sidebar does, with no new topic", async () => {
    state.workerPersonal = true;
    state.workerArchived = true;
    await render();
    const rows = container.querySelectorAll(
      '[aria-labelledby="studio-assistant-title"] .studio-project',
    );
    expect(rows).toHaveLength(1);
    expect(
      rows[0]!.querySelector<HTMLButtonElement>('[aria-label="New topic in Worker project"]')
        ?.disabled,
    ).toBe(true);
  });
  it("shows no assistant entry while Persi is off or none exists", async () => {
    await render();
    expect(container.querySelector("#studio-assistant-title")).toBeNull();
    state.workerPersonal = true;
    state.aideEnabled = false;
    await render();
    expect(container.querySelector("#studio-assistant-title")).toBeNull();
    expect(container.querySelector(".studio-intro")?.textContent).toContain("in 1 project on");
  });
  it("lists recent chats without repeating the ones that need you, and shows more on request", async () => {
    state.shells = [
      ...Array.from({ length: 25 }, (_, index) =>
        shell(`ready-${index}`, {
          updatedAt: `2026-10-07T17:${String(10 + index).padStart(2, "0")}:00Z`,
        }),
      ),
      shell("blocked", { hasPendingApprovals: true }),
      shell("finished", { settledOverride: "settled" } as Partial<EnvironmentThreadShell>),
    ];
    await render();
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(1);
    const recent = () =>
      [...container.querySelectorAll('[role="tabpanel"] .studio-session-item')].map((row) =>
        row.getAttribute("href"),
      );
    expect(recent()).toHaveLength(20);
    expect(recent()).not.toContain("/host-worker/blocked");
    await click("Show 5 more20 of 25");
    expect(recent()).toHaveLength(25);
    const done = container.querySelector<HTMLButtonElement>("#studio-recent-tab-done")!;
    expect(done.textContent).toBe("Done1");
    await act(async () => done.click());
    expect(recent()).toEqual(["/host-worker/finished"]);
  });
  it("filters recent chats by name", async () => {
    state.shells = [shell("alpha", { title: "Fix login" }), shell("beta", { title: "Ship docs" })];
    await render();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "login");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelectorAll(".studio-session-item")).toHaveLength(1);
    expect(container.querySelector(".studio-session-item")?.textContent).toContain("Fix login");
  });
  it.each(["Persi", "Percy"])(
    "finds an assistant chat by its displayed or saved name %s",
    async (name) => {
      const projects = state.projects;
      state.projects = projects.map((project) =>
        project.id === "project-worker" ? { ...project, title: "Percy" } : project,
      );
      state.workerPersonal = true;
      state.shells = [
        shell("reminders", { title: "Morning reminders" }),
        shell("other", {
          title: "Release notes",
          environmentId: "host-local",
          projectId: "project-local",
        } as Partial<EnvironmentThreadShell>),
      ];
      try {
        await render();
        const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
            input,
            name,
          );
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const rows = container.querySelectorAll(".studio-session-item");
        expect(rows).toHaveLength(1);
        expect(rows[0]?.textContent).toContain("Morning reminders");
      } finally {
        state.projects = projects;
      }
    },
  );

  it("filters recent chats by a date alone, typed or dictated, keeping exact titles first (T-12)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 7, 12)); // Monday, so yesterday was last week.
    const daysAgo = (days: number) => {
      const at = new Date();
      at.setDate(at.getDate() - days);
      at.setHours(12, 0, 0, 0);
      return at.toISOString();
    };
    state.shells = [
      shell("yday", { title: "Release checklist", createdAt: daysAgo(1), updatedAt: daysAgo(1) }),
      shell("old", { title: "Pricing page", createdAt: daysAgo(30), updatedAt: daysAgo(30) }),
      shell("named", { title: "Yesterday notes", createdAt: daysAgo(40), updatedAt: daysAgo(40) }),
    ];
    await render();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const type = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return [...container.querySelectorAll(".studio-session-item")].map((row) =>
        row.textContent?.includes("Release checklist")
          ? "yday"
          : row.textContent?.includes("Yesterday notes")
            ? "named"
            : "other",
      );
    };
    // An exact title match stays the typed result.
    expect(await type("yesterday")).toEqual(["named"]);
    // Dictation writes "Last week." with a capital and a full stop: the chats active then.
    expect(await type("Last week.")).toEqual(["yday"]);
    expect(await type("the thread where we")).toEqual([]);
  });

  it("groups Needs you by what each chat needs, the most blocking first", async () => {
    state.shells = [
      shell("plan", { hasActionableProposedPlan: true, updatedAt: "2026-10-07T17:59:00Z" }),
      shell("approval", { hasPendingApprovals: true, updatedAt: "2026-10-06T17:00:00Z" }),
    ];
    await render();
    const groups = [...container.querySelectorAll(".studio-attention .studio-group-label")].map(
      (label) => label.textContent,
    );
    expect(groups).toEqual(["Approval requested · 1", "Plan ready to review · 1"]);
  });
  it("narrows every list to a machine, and back", async () => {
    state.shells = [
      shell("worker-ask", { hasPendingApprovals: true }),
      shell("local-ask", {
        environmentId: "host-local" as EnvironmentThreadShell["environmentId"],
        projectId: "project-local" as EnvironmentThreadShell["projectId"],
        hasPendingApprovals: true,
      }),
    ];
    await render();
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(2);
    const machine = [
      ...container.querySelectorAll<HTMLButtonElement>(".studio-machine button"),
    ].find((button) => button.textContent?.startsWith("Worker Mac"))!;
    expect(machine.getAttribute("aria-pressed")).toBe("false");
    await act(async () => machine.click());
    expect(machine.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(1);
    expect(container.querySelector(".studio-attention-item")?.getAttribute("href")).toBe(
      "/host-worker/worker-ask",
    );
    expect(container.querySelector(".studio-scope")?.textContent).toContain(
      "Showing chats on Worker Mac",
    );
    // The rail keeps only that machine's projects.
    expect(
      [...container.querySelectorAll(".studio-project .studio-row-title")].map(
        (n) => n.textContent,
      ),
    ).toEqual(["Worker project"]);
    await click("Show all");
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(2);
  });
  it("filters Needs you to a project from its count", async () => {
    state.shells = [
      shell("worker-ask", { hasPendingApprovals: true }),
      shell("local-ask", {
        environmentId: "host-local" as EnvironmentThreadShell["environmentId"],
        projectId: "project-local" as EnvironmentThreadShell["projectId"],
        hasPendingApprovals: true,
      }),
    ];
    await render();
    const count = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Show only chats that need you in Local project"]',
    )!;
    await act(async () => count.click());
    expect(count.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".studio-attention-item")).toHaveLength(1);
    expect(container.querySelector(".studio-scope")?.textContent).toContain(
      "Showing chats in Local project",
    );
  });
  it("opens a project's thread in the project's right panel, as the sidebar does", async () => {
    state.shells = [
      shell("worker-thread", { createdBy: "agent", hasPendingApprovals: true }),
      shell("coordinator"),
      shell("loose", { environmentId: "host-local", projectId: "elsewhere" } as never),
    ];
    state.workerCoordinator = "coordinator";
    await render();
    const href = (title: string) =>
      [...container.querySelectorAll("a")]
        .filter((a) => a.textContent?.includes(title))
        .map((a) => a.getAttribute("href"));
    expect(href("Cached worker-thread")).toEqual(["/projects/worker"]);
    expect(href("Cached coordinator")).toEqual(["/projects/worker"]);
    expect(href("Cached loose")).toEqual(["/host-local/loose"]);
  });
});

it("opens a modern project coordinator with the chosen native model and no false draft failure", async () => {
  state.createDraft.mockResolvedValueOnce({ kind: "coordinator", threadId: "retained" } as any);
  await render();
  await click("Choose verified worker profile");
  await select("host-worker:project-worker");
  await click("Open native draft");
  expect(state.createDraft).toHaveBeenCalledWith(
    { environmentId: "host-worker", projectId: "project-worker" },
    {
      environmentSelection: "manual",
      model: { instanceId: "native-worker", model: "actual-model" },
    },
  );
  expect(state.setModel).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

describe("machines, status chips and rail order", () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const running = { status: "running" } as EnvironmentThreadShell["runtime"];

  it("says a running step in words and keeps the command for the tooltip", async () => {
    state.shells = [
      shell("plain", { runtime: running, updatedAt: minutesAgo(0) }),
      shell("command", {
        runtime: running,
        updatedAt: minutesAgo(0),
        activeWork: {
          label: "cd /Users/anton/app && pnpm test",
          kind: "command",
          startedAt: minutesAgo(3),
        },
      }),
      // A machine on an older version sends no kind.
      shell("legacy", {
        runtime: running,
        updatedAt: minutesAgo(0),
        activeWork: { label: "W=/Users/anton/work; cd $W", startedAt: minutesAgo(7) },
      }),
    ];
    await render();
    const working = container.querySelector('[aria-labelledby="studio-working-title"]')!;
    const pill = (title: string) =>
      [...working.querySelectorAll(".studio-session-item")]
        .find((row) => row.textContent?.includes(title))!
        .querySelector(".studio-pill");
    // A row that is simply working is listed under Working; it carries no chip.
    expect(pill("Cached plain")).toBeNull();
    // The page's clock moves by the minute, so the age is three minutes give or take one.
    expect(pill("Cached command")?.textContent).toMatch(/^Running a command · [23]m$/);
    expect(pill("Cached command")?.getAttribute("data-hint")).toBe(
      "cd /Users/anton/app && pnpm test",
    );
    expect(pill("Cached legacy")?.textContent).toMatch(/^Using a tool · [67]m$/);
    expect(working.textContent).not.toContain("/Users/anton");
  });

  it("explains a machine that never answered instead of counting nothing", async () => {
    const { environments, projects } = state;
    state.projects = [projects[0]!];
    state.reports = reportedBy("host-local");
    state.environments = [
      environments[0]!,
      { ...environments[1]!, connection: { phase: "reconnecting", error: "Timed out" } } as never,
    ];
    try {
      await render();
      const row = [...container.querySelectorAll(".studio-machine")].find((machine) =>
        machine.textContent?.includes("Worker Mac"),
      )!;
      expect(row.textContent).toContain("Not answering");
      expect(row.textContent).toContain("Chats and projects not counted");
      expect(row.textContent).not.toContain("0 projects");
      expect(row.querySelector(".studio-machine-state")?.getAttribute("data-hint")).toBe(
        "Timed out",
      );
      expect(container.querySelector(".studio-stale-notice")?.textContent).toContain(
        "Worker Mac is not answering",
      );
    } finally {
      state.environments = environments;
      state.projects = projects;
    }
  });

  it("counts a connected machine only once its chats and projects arrived", async () => {
    const { environments, projects } = state;
    state.projects = [projects[0]!];
    // Its only project is the assistant, so it holds none of its own.
    state.workerPersonal = true;
    const row = () =>
      [...container.querySelectorAll(".studio-machine")].find((machine) =>
        machine.textContent?.includes("Worker Mac"),
      )!;
    try {
      // Connected, and its config read: its chats and projects are still on the way.
      state.reports = new Map<string, import("../../state/shell").EnvironmentShellReport>([
        ...reportedBy("host-local"),
        [
          "host-worker",
          { arrived: false, live: false, refreshing: false, error: "The chats could not be read." },
        ],
      ]);
      state.environments = [
        environments[0]!,
        {
          ...environments[1]!,
          serverConfig: { environment: { serverVersion: "1.0.304" } },
        } as never,
      ];
      await render();
      expect(row().textContent).toContain("Not answering");
      expect(row().querySelector(".studio-machine-state")?.getAttribute("data-hint")).toBe(
        "The chats could not be read.",
      );
      expect(container.querySelector(".studio-stale-notice")?.textContent).toContain(
        "Worker Mac is not answering",
      );
      expect(
        container.querySelector(".studio-stale-notice [data-hint]")?.getAttribute("data-hint"),
      ).toBe("The chats could not be read.");
      expect(row().textContent).toContain("Chats and projects not counted");
      expect(row().textContent).not.toContain("0 projects");
      // A machine that reported no project of its own is empty, and stays so while it reconnects.
      state.reports = reportedBy("host-local", "host-worker");
      await render();
      expect(row().textContent).toContain("Nothing running · 0 projects");
      state.environments = [
        environments[0]!,
        { ...environments[1]!, connection: { phase: "reconnecting" } } as never,
      ];
      await render();
      // What runs there is unknown while it is away, not nothing.
      expect(row().textContent).toContain("0 projects");
      expect(row().textContent).not.toContain("Nothing running");
    } finally {
      state.environments = environments;
      state.projects = projects;
    }
  });

  it("lists this machine's chats while another machine has not answered yet", async () => {
    state.allReported = false;
    state.primaryLive = true;
    const { environments } = state;
    state.environments = [
      environments[0]!,
      { ...environments[1]!, connection: { phase: "reconnecting" } } as never,
    ];
    try {
      await render();
      expect(container.textContent).not.toContain("Reading your chats…");
      expect(container.querySelector("h1")?.textContent).toBe("Nothing needs you");
      expect(container.querySelector(".studio-intro")?.textContent).toContain(
        "still reading Worker Mac",
      );
      state.nicknames = { "host-worker": "m4" };
      await render();
      const named = container.querySelector(".studio-intro [data-hint]");
      expect(named?.textContent).toBe("m4");
      expect(named?.getAttribute("data-hint")).toBe("Worker Mac");
    } finally {
      state.environments = environments;
    }
  });

  it("keeps the notice back while a machine only reads its chats again", async () => {
    const { projects } = state;
    state.projects = [];
    const again = (refreshing: boolean) =>
      new Map([
        ...reportedBy("host-local"),
        ["host-worker", { arrived: true, live: false, refreshing, error: null }] as const,
      ]);
    try {
      state.reports = again(true);
      await render();
      expect(container.querySelector(".studio-stale-notice")).toBeNull();
      expect(container.textContent).toContain("Catching up");
      state.reports = again(false);
      await render();
      expect(container.querySelector(".studio-stale-notice")?.textContent).toContain(
        "Worker Mac is catching up",
      );
    } finally {
      state.projects = projects;
    }
  });

  it("waits for nothing from a machine turned off here", async () => {
    const { environments, projects } = state;
    state.environments = [
      environments[0]!,
      {
        ...environments[1]!,
        entry: { enabled: false },
        connection: { phase: "available" },
      } as never,
    ];
    state.reports = reportedBy("host-local");
    try {
      await render();
      expect(container.querySelector(".studio-stale-notice")).toBeNull();
      state.projects = [];
      await render();
      expect(container.querySelector(".studio-stale-notice")).toBeNull();
      state.allReported = false;
      await render();
      expect(container.querySelector(".studio-intro")?.textContent).not.toContain("still reading");
    } finally {
      state.environments = environments;
      state.projects = projects;
    }
  });

  it("waits for this machine's own chats before it says nothing needs you", async () => {
    state.allReported = false;
    state.primaryLive = false;
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("Reading your chats…");
  });
});
