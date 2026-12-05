// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { buildSidebarProjectSnapshots } from "../../../sidebarProjectGrouping";
import { takeProjectSettingsRequest } from "../../../studio/projectSettingsRequests";

const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  start: vi.fn(async () => true),
  noChatMachine: vi.fn(),
  scratchOffered: true,
  settle: vi.fn(),
  requestMove: vi.fn(async () => undefined),
  pathname: "/",
  params: {} as Record<string, string>,
  search: {} as Record<string, string>,
  shells: [] as EnvironmentThreadShell[],
  keybindings: [] as unknown[],
  primaryEnvironmentId: "host" as string | null,
  aideEnabled: true,
  percyShared: false,
  hostsAnswered: true,
  environments: [] as Array<{ environmentId: string; label: string }>,
  savedMachines: {} as Record<string, string>,
  scratchRoots: new Map<string, { scratchWorkspaceRoot: string }>(),
  updateProject: vi.fn(async (_input: unknown) => ({ _tag: "Success", value: undefined })),
  groups: [] as Array<{
    projectKey: string;
    displayName: string;
    workspaceRoot?: string | null;
    memberProjects: Array<{
      environmentId: string;
      id: string;
      title?: string;
      workspaceRoot?: string | null;
      createdAt?: string;
      workspaceSettings?:
        | {
            kind: "code" | "personal";
            coordinatorThreadId?: string | null;
            archived?: boolean;
            revision?: number;
          }
        | undefined;
    }>;
  }>,
}));
// Attention transport is isolated; root selection and aggregation remain real.
vi.mock("../../../studio/fleet", () => ({ projectRemoteAttentionAtom: {} }));
vi.mock("../../settings/useReplacedMachineRecords", () => ({
  useRetiredMachineRecords: () => new Map(),
}));
vi.mock("../../../studio/useProjectAttention", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../studio/useProjectAttention")>();
  const { useUnreachableHosts } = await import("../../../studio/unreachableHosts");
  return {
    ...actual,
    useAttentionMembers: (
      projects: import("../../../studio/useProjectAttention").AttentionProjectMember[],
    ) => {
      const unreachable = useUnreachableHosts();
      return actual.expandAttentionProjects(projects).map((project) => ({
        environmentId: project.environmentId,
        projectId: project.id,
        coordinatorThreadId:
          project.workspaceSettings?.coordinatorThreadId ?? `project-coordinator:${project.id}`,
        includeUserRoots: Boolean(project.workspaceSettings?.logicalProject),
        freshness: unreachable.has(project.environmentId)
          ? ("offline" as const)
          : ("live" as const),
        remoteWorkers: [],
        remoteWorkersComplete: true,
      }));
    },
  };
});
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => state.keybindings }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    search,
    ...rest
  }: React.PropsWithChildren<{
    to: string;
    params?: { projectKey: string };
    search?: Record<string, string>;
  }>) => (
    <a
      href={params ? `/projects/${params.projectKey}` : to}
      data-route-search={search ? JSON.stringify(search) : undefined}
      {...rest}
    >
      {children}
    </a>
  ),
  useLocation: ({ select }: { select: (location: { pathname: string }) => unknown }) =>
    select({ pathname: state.pathname }),
  useParams: ({ select }: { select: (params: Record<string, string>) => unknown }) =>
    select(state.params),
  useSearch: ({ select }: { select: (search: Record<string, string>) => unknown }) =>
    select(state.search),
  useRouter: () => ({ navigate: state.navigate, routesById: {} }),
  useNavigate: () => state.navigate,
}));
vi.mock("../../sidebar/SidebarPlanProgress", () => ({
  useSidebarThreadPlans: () => ({ plans: new Map(), loaders: null }),
}));
vi.mock("../../../env", () => ({ isElectron: false }));
// The banner reads every machine's limits; its own test covers it.
vi.mock("../../usage/alerts/QuotaAlertBanner", () => ({ QuotaAlerts: () => null }));
vi.mock("../../../state/server", () => ({
  primaryServerKeybindingsAtom: {},
  primaryServerConfigAtom: {},
}));
vi.mock("../../../state/entities", () => ({
  useThreadShells: () => state.shells,
  useAllEnvironmentProjectSnapshotsReady: () => state.hostsAnswered,
  useProjects: () => [],
  useEnvironmentShellLive: () => false,
  readThreadShell: (ref: { environmentId: string; threadId: string }) =>
    state.shells.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    ) ?? null,
  useServerConfigs: () => state.scratchRoots,
}));
vi.mock("../../../state/projects", () => ({ projectEnvironment: { update: {} } }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => state.updateProject,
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
vi.mock("../../../state/environments", () => ({
  usePrimaryEnvironmentId: () => state.primaryEnvironmentId,
  useEnvironments: () => ({ environments: state.environments }),
  useEnvironmentIds: () => mockedEnvironmentIds(),
  useUnreachableEnvironmentIds: () => NO_UNREACHABLE_ENVIRONMENTS,
}));
vi.mock("../../../hooks/useSettings", () => ({
  useClientSettings: <T,>(
    select: (settings: { projectCoordinatorMachines: Record<string, string> }) => T,
  ) => select({ projectCoordinatorMachines: state.savedMachines }),
  useClientSettingsHydrationStatus: () => "ready",
  useUpdateClientSettings: () => vi.fn(),
  // No host in these tests: the project order lives in this browser.
  usePrimarySettingsAvailable: () => false,
  useAideEnabled: () => state.aideEnabled,
  usePrimarySettings: <T,>(
    select: (settings: { personalAssistantShared: { enabled: boolean; machines: string[] } }) => T,
  ) => select({ personalAssistantShared: { enabled: state.percyShared, machines: [] } }),
  useUpdatePrimarySettings: () => vi.fn(),
}));
vi.mock("../../../hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    scratchEnvironmentId: (environmentId: string | null) =>
      state.scratchOffered ? environmentId : null,
    startScratchThread: state.start,
    reportNoChatMachine: state.noChatMachine,
  }),
}));
vi.mock("../../../hooks/useThreadActions", () => ({
  useThreadActions: () => ({
    settleThread: state.settle,
    unsettleThread: state.settle,
    archiveThread: state.settle,
  }),
}));
vi.mock("../../ThreadMoveDialog", () => ({ requestThreadMove: state.requestMove }));
vi.mock("../../../lib/chatThreadActions", () => ({ startNewThreadFromContext: state.start }));
vi.mock("../../../threadRoutes", () => ({
  buildThreadRouteParams: (ref: { environmentId: string; threadId: string }) => ref,
  resolveThreadRouteTarget: (params: Record<string, string>) =>
    params.draftId
      ? { kind: "draft", draftId: params.draftId }
      : params.threadId
        ? {
            kind: "server",
            threadRef: { environmentId: params.environmentId, threadId: params.threadId },
          }
        : null,
}));
vi.mock("../../settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => state.groups,
}));
vi.mock("../../sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));
vi.mock("../../ui/sidebar", () => ({
  SidebarContent: ({ children, ...rest }: React.PropsWithChildren) => (
    <div {...rest}>{children}</div>
  ),
  useSidebar: () => ({ isMobile: false, setOpenMobile: vi.fn() }),
}));
vi.mock("../../ProjectFavicon", () => ({
  ProjectFavicon: ({ project }: { project: EnvironmentProject }) => (
    <i
      data-project-title={project.title}
      data-project-environment={project.environmentId}
      data-project-root={project.workspaceRoot}
    />
  ),
}));
vi.mock("./ModelBadge", () => ({
  ModelBadgeMark: ({ provider }: { provider: string }) => <i data-mark={provider} />,
  useProviderEntriesByEnvironment: () => new Map(),
}));
import { DEFAULT_CHAT_LIST_OPTIONS } from "../../../studio/shellModel";
import { UnreachableHostsContext } from "../../../studio/unreachableHosts";
import StudioSidebar from "./StudioSidebar";

let root: Root, container: HTMLDivElement;
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
function shell(
  id: string,
  overrides: Partial<Omit<EnvironmentThreadShell, "id">> = {},
): EnvironmentThreadShell {
  return {
    id,
    environmentId: "host",
    projectId: "p1",
    title: `Chat ${id}`,
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    settledOverride: null,
    lineage: { relationshipToParent: null },
    pullRequests: [],
    archivedAt: null,
    deletedAt: null,
    createdAt: iso(0),
    updatedAt: iso(0),
    modelSelection: { instanceId: "codex", model: "gpt-6-astra" },
    ...overrides,
  } as EnvironmentThreadShell;
}
const headings = () =>
  [...container.querySelectorAll(".sws-side-subheading button")].map((b) => b.textContent);
const chats = () =>
  [...container.querySelectorAll(".sws-chat-row .sws-side-row-label")].map((b) => b.textContent);
async function render() {
  await act(async () => root.render(<StudioSidebar />));
}
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  state.navigate.mockReset();
  state.start.mockClear();
  state.noChatMachine.mockClear();
  state.scratchOffered = true;
  state.pathname = "/";
  state.params = {};
  state.search = {};
  state.keybindings = [];
  state.primaryEnvironmentId = "host";
  state.aideEnabled = true;
  state.percyShared = false;
  state.environments = [];
  state.savedMachines = {};
  state.scratchRoots = new Map();
  state.updateProject.mockClear();
  state.groups = [
    {
      projectKey: "host:/a",
      displayName: "Atlas",
      memberProjects: [{ environmentId: "host", id: "p1" }],
    },
    {
      projectKey: "host:/b",
      displayName: "Borealis",
      memberProjects: [{ environmentId: "host", id: "p2" }],
    },
  ];
  state.shells = [
    shell("today"),
    shell("ask", {
      hasPendingUserInput: true,
      projectId: "p2" as EnvironmentThreadShell["projectId"],
    }),
    shell("old", { createdAt: iso(45) }),
    shell("done", { settledOverride: "settled" }),
    shell("project-coordinator:p1"),
  ];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("projects and chats sidebar", () => {
  it("links Design after Overview and marks it on the gallery and the editor", async () => {
    await render();
    const labels = [...container.querySelectorAll(".sws-side-actions > .sws-side-row")].map(
      (row) => row.querySelector(".sws-side-row-label")?.textContent,
    );
    expect(labels.indexOf("Design")).toBeGreaterThan(labels.indexOf("Overview"));
    const design = () => container.querySelector('a[href="/design"]');
    expect(design()?.getAttribute("aria-current")).toBeNull();
    state.pathname = "/design/pg.d_1";
    await render();
    expect(design()?.getAttribute("aria-current")).toBe("page");
  });

  it("lists projects, marks the open one and counts what waits on the person", async () => {
    state.params = { projectKey: "host:/b" };
    state.shells = state.shells.map((thread) =>
      thread.id === "ask" ? { ...thread, createdBy: "agent" } : thread,
    );
    await render();
    const rows = [...container.querySelectorAll('a[href^="/projects/"]')];
    expect(rows.map((row) => row.querySelector(".sws-side-row-label")?.textContent)).toEqual([
      "Atlas",
      "Borealis",
    ]);
    expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual([null, "page"]);
    expect(rows[1]!.querySelector(".sws-count .sr-only")?.textContent).toBe("1 needs you");
    expect(rows[0]!.querySelector(".sws-count")).toBeNull();
  });
  it("groups active chats by date and keeps coordinators and resolved chats out", async () => {
    await render();
    expect(headings()).toEqual(["Today, 2 chats", "Older, 1 chat"]);
    expect(chats().sort()).toEqual(["Chat ask", "Chat old", "Chat today"]);
    expect(container.querySelectorAll("[data-mark='Codex']")).toHaveLength(3);
  });
  it("uses the current fallback mark and explains its saved pick", async () => {
    state.shells = [
      shell("fallback", {
        modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
        modelIdentity: {
          current: { instanceId: "codex", model: "gpt-6.1-sol" },
          preferred: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
          kind: "fallback",
        },
      } as unknown as Partial<EnvironmentThreadShell>),
    ];
    await render();
    const row = container.querySelector(".sws-chat-row")!;
    expect(row.querySelector('[data-mark="Codex"]')).not.toBeNull();
    expect(row.textContent).toContain("fallback for Claude Code · Opus 5.5 (usage limit)");
    expect(row.textContent).toContain("GPT-6.1 Sol");
  });
  it("says a launch fallback had no room at launch, not a usage limit", async () => {
    state.shells = [
      shell("fallback", {
        modelSelection: { instanceId: "codex", model: "gpt-6.1-sol" },
        modelIdentity: {
          current: { instanceId: "codex", model: "gpt-6.1-sol" },
          preferred: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
          kind: "fallback",
          launched: true,
        },
      } as unknown as Partial<EnvironmentThreadShell>),
    ];
    await render();
    const row = container.querySelector(".sws-chat-row")!;
    expect(row.textContent).toContain("fallback for Claude Code · Opus 5.5 (no room at launch)");
    expect(row.textContent).not.toContain("usage limit");
  });
  it("says a pre-switched chat's pick neared its usage limit, not that it hit it", async () => {
    state.shells = [
      shell("fallback", {
        modelSelection: { instanceId: "codex", model: "gpt-6.1-sol" },
        modelIdentity: {
          current: { instanceId: "codex", model: "gpt-6.1-sol" },
          preferred: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
          kind: "fallback",
          preswitched: true,
        },
      } as unknown as Partial<EnvironmentThreadShell>),
    ];
    await render();
    const row = container.querySelector(".sws-chat-row")!;
    expect(row.textContent).toContain("fallback for Claude Code · Opus 5.5 (near its usage limit)");
  });
  it("names another machine's chat and marks it when that machine can't be reached", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m1", label: "M1" },
      { environmentId: "m3", label: "M3" },
    ];
    state.shells = [
      shell("here", { title: "Here" }),
      shell("away", {
        title: "Away",
        environmentId: "m1" as EnvironmentThreadShell["environmentId"],
      }),
      shell("gone", {
        title: "Gone",
        environmentId: "m3" as EnvironmentThreadShell["environmentId"],
      }),
    ];
    await act(async () =>
      root.render(
        <UnreachableHostsContext.Provider value={new Set(["m3"])}>
          <StudioSidebar />
        </UnreachableHostsContext.Provider>,
      ),
    );
    const row = (title: string) =>
      [...container.querySelectorAll<HTMLElement>(".sws-chat-row")].find((item) =>
        item.textContent?.includes(title),
      )!;
    const machine = (title: string) => row(title).querySelector(".sws-row-machine");
    // This machine's chat is named too, so no row looks like it lost its machine.
    expect(machine("Here")?.textContent).toBe("M4");
    expect(row("Here").textContent).toContain("On M4");
    expect(machine("Away")?.textContent).toBe("M1");
    expect(machine("Away")?.querySelector("[data-offline]")).toBeNull();
    expect(row("Away").textContent).toContain("On M1");
    expect(machine("Gone")?.textContent).toBe("M3");
    expect(machine("Gone")?.querySelector("[data-offline]")).not.toBeNull();
    expect(row("Gone").textContent).toContain("M3 can't be reached");
    // The dot comes before the column, so a dot appearing never moves it.
    expect(row("Here").querySelector(".sws-side-row")?.lastElementChild).toBe(machine("Here"));
  });

  it("keeps a machine filter whose chats the Agent threads choice only hides", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m1", label: "M1" },
    ];
    state.groups = [
      {
        projectKey: "m1:/a",
        displayName: "Project",
        memberProjects: [
          {
            environmentId: "m1",
            id: "p1",
            workspaceSettings: {
              kind: "code",
              coordinatorThreadId: "project-coordinator:p1",
              logicalProject: {},
            } as never,
          },
        ],
      },
    ];
    state.shells = [
      shell("here", { title: "Here", projectId: "p2" as EnvironmentThreadShell["projectId"] }),
      shell("thread:mcp:scope:req:0", {
        title: "Worker",
        createdBy: "agent",
        environmentId: "m1" as EnvironmentThreadShell["environmentId"],
      }),
    ];
    localStorage.setItem("studio:chats-machine:v1", JSON.stringify("m1"));
    await act(async () => root.render(<StudioSidebar />));
    const titles = [...container.querySelectorAll(".sws-chat-row .sws-side-row-label")].map(
      (item) => item.textContent,
    );
    expect(titles).toEqual(["Here"]);
    expect(localStorage.getItem("studio:chats-machine:v1")).toBe(JSON.stringify("m1"));
  });

  it("marks the machine the column names when a moved chat's runner stops answering", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m3", label: "M3" },
      { environmentId: "minis", label: "Minis" },
    ];
    const moved = (machineId: string) =>
      ({
        ownerMachineId: machineId === "minis" ? "m3" : "host",
        executionMachineId: machineId,
        executionState: "running",
      }) as unknown as EnvironmentThreadShell["source"];
    state.shells = [
      shell("toGone", { title: "To gone", source: moved("m3") }),
      shell("fromGone", {
        title: "From gone",
        environmentId: "m3" as EnvironmentThreadShell["environmentId"],
        source: moved("minis"),
      }),
    ];
    const unreachable = new Set(["m3"]);
    await act(async () =>
      root.render(
        <UnreachableHostsContext.Provider value={unreachable}>
          <StudioSidebar />
        </UnreachableHostsContext.Provider>,
      ),
    );
    const row = (title: string) =>
      [...container.querySelectorAll<HTMLElement>(".sws-chat-row")].find((item) =>
        item.textContent?.includes(title),
      )!;
    expect(row("To gone").querySelector(".sws-row-machine [data-offline]")).not.toBeNull();
    expect(row("From gone").querySelector(".sws-row-machine [data-offline]")).toBeNull();
    expect(row("From gone").textContent).toContain("M3 can't be reached · runs on Minis");
  });

  it("leaves the machine column out while every chat runs on this machine", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m1", label: "M1" },
    ];
    state.shells = [shell("here", { title: "Here" }), shell("there", { title: "There" })];
    await act(async () => root.render(<StudioSidebar />));
    expect(container.querySelector(".sws-row-machine")).toBeNull();
    expect(container.querySelector("[data-chat-machine-pill]")).toBeNull();
  });

  it("names the machine of a list that lives entirely on another machine", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m1", label: "M1" },
    ];
    state.shells = [
      shell("away", {
        title: "Away",
        environmentId: "m1" as EnvironmentThreadShell["environmentId"],
      }),
    ];
    await act(async () => root.render(<StudioSidebar />));
    expect(container.querySelector(".sws-row-machine")?.textContent).toBe("M1");
  });

  it("narrows to a saved machine, keeps the filter while hosts load, and drops it after", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m1", label: "M1" },
    ];
    const away = shell("away", {
      title: "Away",
      environmentId: "m1" as EnvironmentThreadShell["environmentId"],
    });
    state.shells = [shell("here", { title: "Here" }), away];
    localStorage.setItem("studio:chats-machine:v1", JSON.stringify("m1"));
    const titles = () =>
      [...container.querySelectorAll(".sws-chat-row .sws-side-row-label")].map(
        (item) => item.textContent,
      );
    await act(async () => root.render(<StudioSidebar />));
    expect(titles()).toEqual(["Away"]);
    expect(container.querySelector("[data-chat-machine-pill]")?.textContent).toContain("On M1");
    // The column stays while filtered, so a row does not reflow when the pill goes.
    expect(container.querySelector(".sws-row-machine")?.textContent).toBe("M1");
    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-chat-machine-pill] button")?.click();
    });
    expect(titles()).toHaveLength(2);
    expect(localStorage.getItem("studio:chats-machine:v1")).toBeNull();

    // That machine has not answered yet: its filter waits rather than going away.
    localStorage.setItem("studio:chats-machine:v1", JSON.stringify("m1"));
    state.hostsAnswered = false;
    state.shells = [shell("here", { title: "Here" })];
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<StudioSidebar />));
    expect(titles()).toEqual(["Here"]);
    expect(localStorage.getItem("studio:chats-machine:v1")).toBe(JSON.stringify("m1"));
    // Every host answered and that machine has no chats left: the filter goes for good.
    state.hostsAnswered = true;
    await act(async () => root.render(<StudioSidebar />));
    expect(localStorage.getItem("studio:chats-machine:v1")).toBeNull();
  });
  it("never marks this machine's chats offline, even while its server reconnects", async () => {
    state.environments = [
      { environmentId: "host", label: "M4" },
      { environmentId: "m3", label: "M3" },
    ];
    state.shells = [
      shell("here", { title: "Here" }),
      shell("gone", {
        title: "Gone",
        environmentId: "m3" as EnvironmentThreadShell["environmentId"],
      }),
    ];
    await act(async () =>
      root.render(
        <UnreachableHostsContext.Provider value={new Set(["host", "m3"])}>
          <StudioSidebar />
        </UnreachableHostsContext.Provider>,
      ),
    );
    const row = (title: string) =>
      [...container.querySelectorAll<HTMLElement>(".sws-chat-row")].find((item) =>
        item.textContent?.includes(title),
      )!;
    expect(row("Here").querySelector("[data-offline]")).toBeNull();
    expect(row("Here").textContent).not.toContain("can't be reached");
    expect(row("Gone").querySelector(".sws-row-machine [data-offline]")).not.toBeNull();
  });
  it("collapses a date heading without losing the others", async () => {
    await render();
    const today = container.querySelector<HTMLButtonElement>(".sws-side-subheading button")!;
    await act(async () => today.click());
    expect(today.getAttribute("aria-expanded")).toBe("false");
    expect(chats()).toEqual(["Chat old"]);
  });
  it("puts chats in their own section after Projects, with dates as subheadings", async () => {
    await render();
    const sections = [...container.querySelectorAll(".sws-side-section")];
    expect(sections.map((section) => section.querySelector("h2")?.textContent)).toEqual([
      "Projects",
      "Chats",
    ]);
    const chatSection = sections[1]!;
    expect(chatSection.classList.contains("sws-side-chats")).toBe(true);
    expect(chatSection.getAttribute("aria-labelledby")).toBe("sws-side-chats");
    // The filter belongs to the Chats heading, not to the first date group.
    expect(
      chatSection
        .querySelector(":scope > .sws-side-heading")
        ?.querySelector('[aria-label="Filter and sort chats"]'),
    ).not.toBeNull();
    expect(
      [...chatSection.querySelectorAll(".sws-side-group h3")].map(
        (heading) => heading.firstElementChild?.firstChild?.textContent,
      ),
    ).toEqual(["Today", "Older"]);
    // No chat row sits inside the Projects section.
    expect(sections[0]!.querySelector(".sws-chat-row")).toBeNull();
  });
  it("leaves threads a project started to the project, and keeps the person's own chats", async () => {
    state.groups[0]!.memberProjects[0]!.workspaceSettings = {
      kind: "code",
      coordinatorThreadId: "project-coordinator:p1",
    };
    state.shells = [
      shell("project-coordinator:p1", { createdBy: "agent" }),
      shell("thread:delegated-task:abc", {
        title: "Worker",
        createdBy: "agent",
        hasPendingUserInput: true,
      }),
      shell("fork", {
        title: "Fork",
        createdBy: "user",
        forkedFrom: { type: "run", threadId: "thread:delegated-task:abc", runId: "run-1" },
      } as never),
      // Started with New chat in a project that has a coordinator: still a chat.
      shell("mine", { createdBy: "user", createdAt: iso(1) }),
      shell("plain", { projectId: "p2" as EnvironmentThreadShell["projectId"] }),
    ];
    await render();
    expect(chats()).toEqual(["Chat plain", "Chat mine"]);
    // The project row still counts what its threads need from the person.
    const atlas = container.querySelector('a[href="/projects/host:/a"]')!;
    expect(atlas.querySelector(".sws-count .sr-only")?.textContent).toBe("1 needs you");
    // The person's own chat remains independent even in the same directory.
    const mine = [...container.querySelectorAll<HTMLButtonElement>(".sws-chat-row > button")].find(
      (button) => button.textContent?.includes("Chat mine"),
    )!;
    await act(async () => mine.click());
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "host", threadId: "mine" },
    });
    // Only project threads left: the empty line says where they are.
    state.shells = state.shells.filter((thread) => thread.id !== "plain" && thread.id !== "mine");
    await render();
    expect(chats()).toEqual([]);
    const empty = container.querySelector(".sws-side-chats .sws-side-empty");
    expect(empty?.textContent).toBe(
      "No chats yet. Threads agents started are on their project page.",
    );
    expect(container.querySelector(".sws-side-chats h2")?.textContent).toBe("Chats");
    // Nothing at all: no chats yet.
    state.shells = [];
    await render();
    expect(container.querySelector(".sws-side-chats .sws-side-empty")?.textContent).toBe(
      "No chats yet.",
    );
  });
  it("keeps threads of a checkout the project page does not show in the chat list", async () => {
    state.groups[0]!.memberProjects = [
      {
        environmentId: "host",
        id: "p1",
        workspaceSettings: { kind: "code", coordinatorThreadId: "project-coordinator:p1" },
      },
      {
        environmentId: "laptop",
        id: "p1",
        workspaceSettings: { kind: "code", coordinatorThreadId: "project-coordinator:p1" },
      },
    ];
    state.shells = [
      shell("host-worker", { title: "Host worker", createdBy: "agent" }),
      shell("laptop-worker", {
        title: "Laptop worker",
        environmentId: "laptop",
        createdBy: "agent",
      } as never),
    ];
    await render();
    // The page shows this computer's checkout, so only its worker is left to the page.
    expect(chats()).toEqual(["Laptop worker"]);
    // With the laptop picked as the coordinator machine, the other way round.
    state.savedMachines = { "host:/a": "laptop:p1" };
    await render();
    expect(chats()).toEqual(["Host worker"]);
  });
  it("moves through the visible chats with the keyboard, skipping project threads", async () => {
    state.groups[0]!.memberProjects[0]!.workspaceSettings = {
      kind: "code",
      coordinatorThreadId: "project-coordinator:p1",
    };
    state.groups[1]!.memberProjects[0]!.workspaceSettings = { kind: "code" };
    state.shells = [
      shell("worker", { title: "Worker", createdBy: "agent", createdAt: iso(0) }),
      shell("first", { projectId: "p2" as EnvironmentThreadShell["projectId"], createdAt: iso(0) }),
      shell("second", {
        projectId: "p2" as EnvironmentThreadShell["projectId"],
        createdAt: iso(3),
      }),
    ];
    state.keybindings = [
      {
        command: "thread.next",
        shortcut: {
          key: "]",
          metaKey: false,
          ctrlKey: true,
          shiftKey: false,
          altKey: false,
          modKey: false,
        },
      },
    ];
    state.params = { environmentId: "host", threadId: "first" };
    await render();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "]", ctrlKey: true }));
    });
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "host", threadId: "second" },
    });
  });
  it("jumps to the nth visible chat, not counting project threads", async () => {
    state.groups[0]!.memberProjects[0]!.workspaceSettings = {
      kind: "code",
      coordinatorThreadId: "project-coordinator:p1",
    };
    state.shells = [
      // The newest thread is the project's: it must not take the first slot.
      shell("worker", { title: "Worker", createdBy: "agent", createdAt: iso(0) }),
      shell("first", {
        projectId: "p2" as EnvironmentThreadShell["projectId"],
        createdAt: iso(0.5),
      }),
      shell("second", {
        projectId: "p2" as EnvironmentThreadShell["projectId"],
        createdAt: iso(1),
      }),
    ];
    state.keybindings = [
      {
        command: "thread.jump.1",
        shortcut: {
          key: "1",
          metaKey: false,
          ctrlKey: true,
          shiftKey: false,
          altKey: false,
          modKey: false,
        },
      },
    ];
    await render();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true }));
    });
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "host", threadId: "first" },
    });
  });
  it("holds the chat order and the open chat in place while live updates arrive", async () => {
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    state.shells = [
      shell("lane-a", { title: "0949 Folder copy", createdAt: at(30) }),
      shell("lane-b", { title: "0948 Link projects", createdAt: at(20) }),
      shell("lane-c", { title: "0951 Machine grants", createdAt: at(10) }),
    ];
    state.keybindings = [
      {
        command: "thread.next",
        shortcut: {
          key: "]",
          metaKey: false,
          ctrlKey: true,
          shiftKey: false,
          altKey: false,
          modKey: false,
        },
      },
    ];
    state.params = { environmentId: "host", threadId: "lane-b" };
    await render();
    const order = ["0951 Machine grants", "0948 Link projects", "0949 Folder copy"];
    expect(chats()).toEqual(order);
    const current = () =>
      container.querySelector('.sws-chat-row [aria-current="page"] .sws-side-row-label');
    const openRow = current();
    expect(openRow?.textContent).toBe("0948 Link projects");
    // Tool calls, streamed items and status changes, interleaved across the three lanes.
    const update = async (id: string, change: Partial<EnvironmentThreadShell>, minute: number) => {
      state.shells = state.shells.map((t) =>
        t.id === id ? { ...t, ...change, updatedAt: at(-minute) } : t,
      );
      await render();
      expect(chats()).toEqual(order);
      expect(current()?.textContent).toBe("0948 Link projects");
    };
    await update("lane-a", { runtime: { status: "running" } as never }, 1);
    await update("lane-b", { pendingBackgroundTasks: [{}] as never }, 2);
    await update("lane-a", { hasPendingApprovals: true }, 3);
    // The person moves to the next chat between updates: it is the next row on screen.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "]", ctrlKey: true }));
    });
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "host", threadId: "lane-a" },
    });
    await update("lane-c", { runtime: { status: "running" } as never }, 4);
    await update("lane-a", { hasPendingApprovals: false, runtime: null }, 5);
    // The open row is the same element, updated in place rather than re-created.
    expect(current()).toBe(openRow);
    expect(container.querySelectorAll(".sws-chat-row")[2]!.getAttribute("data-tone")).not.toBe(
      "waiting",
    );
    // The person sends a message in the oldest lane: that one moves up.
    state.shells = state.shells.map((t) =>
      t.id === "lane-a" ? { ...t, latestUserMessageAt: at(-6) } : t,
    );
    await render();
    expect(chats()).toEqual(["0949 Folder copy", "0951 Machine grants", "0948 Link projects"]);
  });
  it("opens a chat on its own route", async () => {
    await render();
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".sws-chat-row > button")!.click(),
    );
    expect(state.navigate).toHaveBeenCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "host", threadId: expect.any(String) },
    });
  });
  it("opens a project workspace's chats in that project's right panel", async () => {
    state.groups[0]!.memberProjects[0]!.workspaceSettings = {
      kind: "code",
      coordinatorThreadId: "project-coordinator:p1",
    };
    state.shells = [
      shell("thread:mcp:scope:req:0", { title: "Worker", createdBy: "agent" }),
      // A fork of a worker, and a thread started from inside the panel: the project lists both.
      shell("fork", {
        title: "Fork",
        forkedFrom: { type: "run", threadId: "thread:mcp:scope:req:0", runId: "run-1" },
      } as never),
      shell("plain", { projectId: "p2" as EnvironmentThreadShell["projectId"] }),
    ];
    // The project's own threads only join the chat list when the filter asks for them.
    localStorage.setItem(
      "studio:sidebar-chats:v1",
      JSON.stringify({ ...DEFAULT_CHAT_LIST_OPTIONS, projectThreads: "show" }),
    );
    await render();
    const row = (title: string) =>
      [...container.querySelectorAll<HTMLButtonElement>(".sws-chat-row > button")].find((button) =>
        button.textContent?.includes(title),
      )!;
    await act(async () => row("Worker").click());
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/projects/$projectKey",
      params: { projectKey: "host:/a" },
      search: { thread: "thread:mcp:scope:req:0", checkout: "host:p1" },
    });
    await act(async () => row("Fork").click());
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/projects/$projectKey",
      params: { projectKey: "host:/a" },
      search: { thread: "fork", checkout: "host:p1" },
    });
    await act(async () => row("Chat plain").click());
    expect(state.navigate).toHaveBeenLastCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: "host", threadId: "plain" },
    });
    // The project page's open thread is the current chat row.
    state.params = { projectKey: "host:/a" };
    state.search = { thread: "thread:mcp:scope:req:0" };
    await render();
    expect(row("Worker").getAttribute("aria-current")).toBe("page");
    expect(row("Chat plain").getAttribute("aria-current")).toBeNull();
  });
  it("remembers a saved filter and says so when nothing matches it", async () => {
    localStorage.setItem(
      "studio:sidebar-chats:v1",
      JSON.stringify({ status: "resolved", activity: "any", groupBy: "none", sortBy: "title" }),
    );
    await render();
    expect(chats()).toEqual(["Chat done"]);
    expect(
      container.querySelector('[aria-label="Filter and sort chats, filter active"]'),
    ).not.toBeNull();
    state.shells = [shell("today")];
    await render();
    expect(container.textContent).toContain("No chats match this filter.");
  });
  it("keeps one personal assistant entry outside projects before and after setup", async () => {
    const opened: unknown[] = [];
    const listen = (event: Event) => opened.push((event as CustomEvent).detail);
    window.addEventListener("studio:open-command-palette", listen);
    await render();
    const offer = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Personal assistant"),
    )!;
    await act(async () => offer.click());
    expect(opened).toEqual([{ open: "new-assistant" }]);
    state.groups = [
      ...state.groups,
      {
        projectKey: "host:/aide",
        displayName: "Percy",
        memberProjects: [
          { environmentId: "host", id: "p3", workspaceSettings: { kind: "personal" } },
        ],
      },
    ];
    await render();
    expect(
      [...container.querySelectorAll("button")].some((b) =>
        b.textContent?.startsWith("Personal assistant"),
      ),
    ).toBe(false);
    expect(
      container.querySelector('.sws-side-actions [aria-label="Personal assistant"]')?.textContent,
    ).toContain("Percy");
    expect(
      container.querySelector('[aria-labelledby="sws-side-projects"]')?.textContent,
    ).not.toContain("Percy");
    expect(
      container.querySelector('[aria-labelledby="sws-side-projects"]')?.textContent,
    ).not.toContain("Personal assistant");
    window.removeEventListener("studio:open-command-palette", listen);
  });
  it("pins the personal assistant above Projects, outside the project paging", async () => {
    state.groups = [
      ...Array.from({ length: 10 }, (_, index) => ({
        projectKey: `host:/p${index}`,
        displayName: `Project ${index}`,
        memberProjects: [{ environmentId: "host", id: `p${index}` }],
      })),
      {
        projectKey: "host:/aide",
        displayName: "Percy",
        memberProjects: [
          { environmentId: "host", id: "aide", workspaceSettings: { kind: "personal" } },
        ],
      },
    ];
    await render();
    const pinned = container.querySelector('.sws-side-actions [aria-label="Personal assistant"]');
    expect(pinned?.textContent).toContain("Percy");
    const projects = container.querySelector('[aria-labelledby="sws-side-projects"]')!;
    expect(projects.textContent).not.toContain("Percy");
    expect(projects.querySelectorAll(".sws-project-row")).toHaveLength(7);
    expect(projects.textContent).toContain("Show 3 more");
  });
  it("shows linked seats as one Percy with no machine name, and a count that sums the seats'", async () => {
    state.percyShared = true;
    state.environments = [
      { environmentId: "host", label: "Studio" },
      { environmentId: "laptop", label: "Laptop" },
      { environmentId: "tower", label: "Tower" },
    ];
    const link = {
      id: "logical:percy:fixture",
      title: "Percy",
      coordinatorId: "coord",
      members: [
        { environmentId: "host", projectId: "aide" },
        { environmentId: "laptop", projectId: "aide-laptop" },
      ],
    };
    const seat = (environmentId: string, id: string, linked: boolean) => ({
      environmentId,
      id,
      title: "Percy",
      workspaceSettings: { kind: "personal", ...(linked ? { logicalProject: link } : {}) },
    });
    state.groups = [
      ...state.groups,
      {
        projectKey: "logical-project:logical:percy:fixture",
        displayName: "Percy",
        memberProjects: [seat("host", "aide", true), seat("laptop", "aide-laptop", true)],
      },
      {
        projectKey: "tower:/aide",
        displayName: "Percy",
        memberProjects: [seat("tower", "aide-tower", false)],
      },
    ] as never;
    state.shells = [
      shell("ask-here", {
        projectId: "aide" as EnvironmentThreadShell["projectId"],
        hasPendingUserInput: true,
      }),
      shell("ask-there", {
        environmentId: "laptop" as EnvironmentThreadShell["environmentId"],
        projectId: "aide-laptop" as EnvironmentThreadShell["projectId"],
        hasPendingUserInput: true,
      }),
    ];
    await render();
    const rows = [
      ...container.querySelectorAll('.sws-side-actions [aria-label="Personal assistant"] li'),
    ].map((row) => ({
      label: row.querySelector(".sws-side-row-label")?.textContent,
      hint: row.querySelector(".sws-side-row-hint")?.textContent ?? null,
      // The badge holds the number, then the same number spelled out for screen readers.
      count: row.querySelector(".sws-count-waiting")?.textContent ?? null,
    }));
    expect(rows).toEqual([
      { label: "Percy", hint: null, count: "22 need you" },
      { label: "Percy on Tower", hint: "not joined", count: null },
    ]);
    // The linked row names no machine anywhere, read aloud or not.
    const linked = container.querySelector(
      '[data-project-key="logical-project:logical:percy:fixture"]',
    )!;
    expect(linked.textContent).not.toMatch(/Studio|Laptop|Tower/);
    // No wizard is offered, and nothing separate is set up beside the linked Percy.
    expect(container.textContent).not.toContain("Link assistants");
    expect(container.querySelector("[data-assistant-offer]")).toBeNull();
  });
  it("offers the switch in Settings while it is off here and Percy exists on another machine", async () => {
    state.environments = [
      { environmentId: "host", label: "Studio" },
      { environmentId: "laptop", label: "Laptop" },
    ];
    state.groups = [
      ...state.groups,
      {
        projectKey: "laptop:/aide",
        displayName: "Percy",
        memberProjects: [
          {
            environmentId: "laptop",
            id: "aide",
            createdAt: "2026-01-01T00:00:00.000Z",
            workspaceSettings: { kind: "personal" },
          },
        ],
      },
    ];
    await render();
    const offer = container.querySelector<HTMLAnchorElement>('[data-assistant-offer="share"]')!;
    expect(offer.textContent).toBe("Use my Percy on Studio");
    expect(offer.getAttribute("href")).toBe("/settings/general");
    expect(offer.getAttribute("hash")).toBe("percy-shared");
    expect(container.querySelector('[data-assistant-offer="create"]')).toBeNull();
    // On: the offer goes; this machine's seat is the server's to make.
    state.percyShared = true;
    state.groups = [
      ...state.groups,
      {
        projectKey: "host:/aide",
        displayName: "Percy",
        memberProjects: [
          {
            environmentId: "host",
            id: "aide-here",
            createdAt: "2026-02-01T00:00:00.000Z",
            workspaceSettings: { kind: "personal" },
          },
        ],
      },
    ];
    await render();
    expect(container.querySelector("[data-assistant-offer]")).toBeNull();
  });
  it("hides the personal assistant, its chats and the setup row while Percy is off", async () => {
    state.aideEnabled = false;
    state.groups = [
      ...state.groups,
      {
        projectKey: "host:/aide",
        displayName: "Percy",
        memberProjects: [
          { environmentId: "host", id: "aide", workspaceSettings: { kind: "personal" } },
        ],
      },
    ];
    state.shells = [
      shell("atlas"),
      shell("private", { projectId: "aide" as EnvironmentThreadShell["projectId"] }),
    ];
    await render();
    expect(container.querySelector('[aria-label="Personal assistant"]')).toBeNull();
    expect(
      [...container.querySelectorAll("button")].some((b) =>
        b.textContent?.startsWith("Personal assistant"),
      ),
    ).toBe(false);
    expect(container.textContent).not.toContain("Percy");
    expect(chats()).toEqual(["Chat atlas"]);
    // Turning it back on shows the same assistant and its chat: nothing was deleted.
    state.aideEnabled = true;
    await render();
    expect(
      container.querySelector('.sws-side-actions [aria-label="Personal assistant"]')?.textContent,
    ).toContain("Percy");
    expect(chats()).toContain("Chat private");
  });
  it("starts an independent chat even when several projects are available", async () => {
    const opened: unknown[] = [];
    const listen = (event: Event) => opened.push((event as CustomEvent).detail);
    window.addEventListener("studio:open-command-palette", listen);
    await render();
    const newChat = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("New chat"),
    )!;
    await act(async () => newChat.click());
    expect(opened).toEqual([]);
    expect(state.start).toHaveBeenCalledWith("host");
    state.groups = state.groups.slice(0, 1);
    await render();
    await act(async () => newChat.click());
    expect(state.start).toHaveBeenCalledTimes(2);
    window.removeEventListener("studio:open-command-palette", listen);
  });
  it("puts a New chat plus in the Chats heading that starts a chat like the row", async () => {
    await render();
    const heading = container.querySelector(
      '[aria-labelledby="sws-side-chats"] .sws-side-heading',
    )!;
    const plus = heading.querySelector<HTMLButtonElement>('button[aria-label="New chat"]')!;
    expect(plus).not.toBeNull();
    await act(async () => plus.click());
    expect(state.start).toHaveBeenCalledWith("host");
  });
  it("says why when no machine can start a chat, from the row and the Chats plus", async () => {
    state.scratchOffered = false;
    await render();
    const row = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("New chat"),
    )!;
    const plus = container.querySelector<HTMLButtonElement>(
      '[aria-labelledby="sws-side-chats"] button[aria-label="New chat"]',
    )!;
    await act(async () => row.click());
    await act(async () => plus.click());
    expect(state.start).not.toHaveBeenCalled();
    expect(state.noChatMachine).toHaveBeenCalledTimes(2);
  });
  it("keeps independent chat attention out of the project's badge", async () => {
    state.shells = [
      shell("mine", { createdBy: "user", hasPendingUserInput: true }),
      shell("unknown", { hasPendingUserInput: true }),
      shell("project-coordinator:p1", { hasPendingUserInput: true }),
      shell("project-coordinator:p1-old", { createdBy: "agent", hasPendingUserInput: true }),
      shell("worker", { createdBy: "agent", hasPendingUserInput: true }),
    ];
    await render();
    expect(
      container.querySelector('a[href="/projects/host:/a"] .sws-count .sr-only')?.textContent,
    ).toBe("2 need you");
    expect(chats()).toContain("Chat mine");
  });
  it.each([false, true])(
    "starts New chat on the project's selected checkout (explicit URL: %s)",
    async (explicit) => {
      state.params = { projectKey: "host:/a" };
      state.groups[0]!.memberProjects.push({ environmentId: "laptop", id: "remote-p1" });
      if (explicit) state.search = { checkout: "laptop:remote-p1" };
      else state.savedMachines = { "host:/a": "laptop:remote-p1" };
      await render();
      const button = [...container.querySelectorAll("button")].find((b) =>
        b.textContent?.startsWith("New chat"),
      )!;
      await act(async () => button.click());
      expect(state.start).toHaveBeenCalledWith("laptop");
    },
  );
  it("does not substitute another machine for a missing explicit project checkout", async () => {
    state.params = { projectKey: "host:/a" };
    state.search = { checkout: "missing:remote-p1" };
    await render();
    const button = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("New chat"),
    )!;
    await act(async () => button.click());
    expect(state.start).not.toHaveBeenCalled();
  });
  it("starts New chat on the open draft's machine", async () => {
    state.params = { draftId: "remote-draft" };
    vi.spyOn(useComposerDraftStore.getState(), "getDraftSession").mockReturnValue({
      environmentId: "laptop",
    } as never);
    await render();
    const button = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("New chat"),
    )!;
    await act(async () => button.click());
    expect(state.start).toHaveBeenCalledWith("laptop");
  });
});

describe("saved project names across grouped checkouts", () => {
  function groupFor(repository: string, title: string) {
    const project = (id: string, name: string, environmentId = "host"): EnvironmentProject => ({
      environmentId: EnvironmentId.make(environmentId),
      id: ProjectId.make(id),
      title: name,
      workspaceRoot: `/${environmentId}/${id}`,
      repositoryIdentity: {
        canonicalKey: `github.com/anton-abyzov/${repository}`,
        displayName: `anton-abyzov/${repository}`,
        name: repository,
        rootPath: `/${environmentId}/${id}`,
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: `https://github.com/anton-abyzov/${repository}.git`,
        },
      },
      defaultModelSelection: null,
      scripts: [],
      createdAt: iso(2),
      updatedAt: iso(0),
    });
    // Proof projects can precede the regular checkout, as on the actual host.
    const group = buildSidebarProjectSnapshots({
      projects: [
        project("proof", `${repository} M4 handoff proof`),
        project("canonical", title),
        project("product-proof", `${repository} product handoff 0907`),
        project("remote", `${title} on M3`, "laptop"),
      ],
      settings: {
        sidebarProjectGroupingMode: "repository",
        sidebarProjectGroupingOverrides: {},
      },
      primaryEnvironmentId: EnvironmentId.make("host"),
      resolveEnvironmentLabel: (id) => id,
    })[0]!;
    return { ...group, memberProjects: [...group.memberProjects] };
  }

  it.each([
    ["sw-easychamp", "EasyChamp"],
    ["specweave-umb", "SpecWeave umbrella"],
    ["jobweave-umb", "JobWeave"],
  ])(
    "shows %s's saved checkout name despite conflicting proof titles",
    async (repository, title) => {
      const group = groupFor(repository, title);
      expect(group.displayName).toBe(`anton-abyzov/${repository}`);
      const before = JSON.stringify(group);
      state.groups = [group];
      state.savedMachines = { [group.projectKey]: "host:canonical" };
      state.params = { projectKey: group.projectKey };
      await render();
      const row = container.querySelector('a[href^="/projects/"]')!;
      expect(row.querySelector(".sws-side-row-label")?.textContent).toBe(title);
      expect(row.getAttribute("href")).toBe(`/projects/${group.projectKey}`);
      expect(row.getAttribute("aria-current")).toBe("page");
      expect(container.querySelector(`[aria-label="Actions for ${title}"]`)).not.toBeNull();
      expect(JSON.stringify(group)).toBe(before);
    },
  );

  it.each([false, true])(
    "keeps the name, icon and tooltip on the selected remote checkout (explicit: %s)",
    async (explicit) => {
      const group = groupFor("sw-easychamp", "EasyChamp");
      state.groups = [group];
      state.params = { projectKey: group.projectKey };
      state.savedMachines = {
        [group.projectKey]: explicit ? "host:canonical" : "laptop:remote",
      };
      if (explicit) state.search = { checkout: "laptop:remote", thread: "old-panel-thread" };
      await render();
      const row = container.querySelector<HTMLAnchorElement>('a[href^="/projects/"]')!;
      expect(row.querySelector(".sws-side-row-label")?.textContent).toBe("EasyChamp on M3");
      expect(JSON.parse(row.getAttribute("data-route-search")!)).toEqual({
        checkout: "laptop:remote",
      });
      const icon = row.querySelector("[data-project-title]")!;
      expect(icon.getAttribute("data-project-title")).toBe("EasyChamp on M3");
      expect(icon.getAttribute("data-project-environment")).toBe("laptop");
      expect(icon.getAttribute("data-project-root")).toBe("/laptop/remote");
      expect(container.querySelector('[aria-label="Actions for EasyChamp on M3"]')).not.toBeNull();
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
        row.focus();
      });
      await vi.waitFor(() => {
        expect(document.querySelector('[data-slot="tooltip-popup"][data-open]')?.textContent).toBe(
          "EasyChamp on M3 · /laptop/remote",
        );
      });
    },
  );

  it.each(["missing:remote", "laptop:missing-project"])(
    "does not label a missing explicit checkout %s as another selected machine",
    async (checkout) => {
      const group = groupFor("sw-easychamp", "EasyChamp");
      state.groups = [group];
      state.params = { projectKey: group.projectKey };
      state.savedMachines = { [group.projectKey]: "laptop:remote" };
      state.search = { checkout };
      await render();
      expect(container.querySelector(".sws-project-row .sws-side-row-label")?.textContent).toBe(
        group.displayName,
      );
      const newChat = [...container.querySelectorAll("button")].find((button) =>
        button.textContent?.startsWith("New chat"),
      )!;
      await act(async () => newChat.click());
      expect(state.start).not.toHaveBeenCalled();
    },
  );

  it.each(["", " \n ", "bad\ncheckout", "malformed"])(
    "uses the saved checkout when URL parsing rejects %j, as the workspace does",
    async (checkout) => {
      const group = groupFor("sw-easychamp", "EasyChamp");
      state.groups = [group];
      state.params = { projectKey: group.projectKey };
      state.savedMachines = { [group.projectKey]: "laptop:remote" };
      state.search = { checkout };
      await render();
      expect(container.querySelector(".sws-project-row .sws-side-row-label")?.textContent).toBe(
        "EasyChamp on M3",
      );
    },
  );
});

describe("cleaning up the projects list", () => {
  const projectNames = () =>
    [...container.querySelectorAll('a[href^="/projects/"] .sws-side-row-label')].map(
      (label) => label.textContent,
    );
  const scratch = (environmentId: string, root: string) => ({
    projectKey: `${environmentId}:${root}`,
    displayName: "No project",
    workspaceRoot: root,
    memberProjects: [{ environmentId, id: `scratch-${environmentId}`, workspaceRoot: root }],
  });
  const archivedSample = {
    projectKey: "remote:/srv/samples",
    displayName: "Routing samples",
    workspaceRoot: "/srv/samples",
    memberProjects: [
      {
        environmentId: "remote",
        id: "samples",
        workspaceRoot: "/srv/samples",
        workspaceSettings: { kind: "code" as const, archived: true, revision: 2 },
      },
    ],
  };

  it("leaves every machine's No project folder out of Projects but keeps its chats", async () => {
    state.scratchRoots = new Map([
      ["host", { scratchWorkspaceRoot: "/home/user/scratch" }],
      ["remote", { scratchWorkspaceRoot: "/srv/scratch" }],
    ]);
    state.groups.push(scratch("host", "/home/user/scratch"), scratch("remote", "/srv/scratch"));
    state.shells = [
      shell("loose", { projectId: "scratch-host" as EnvironmentThreadShell["projectId"] }),
    ];
    await render();
    expect(projectNames()).toEqual(["Atlas", "Borealis"]);
    expect(chats()).toEqual(["Chat loose"]);
  });

  it("never resolves a chat: it stays listed, archives, and moves into a project", async () => {
    state.scratchRoots = new Map([
      [
        "host",
        {
          scratchWorkspaceRoot: "/home/user/scratch",
          environment: { capabilities: { threadProjectMove: true } },
        } as never,
      ],
    ]);
    state.groups.push(scratch("host", "/home/user/scratch"));
    state.shells = [
      // Marked resolved by an older server's idle sweep.
      shell("loose", {
        projectId: "scratch-host" as EnvironmentThreadShell["projectId"],
        settledOverride: "settled",
      }),
      shell("worker", { settledOverride: "settled" }),
    ];
    await render();
    expect(chats()).toEqual(["Chat loose"]);
    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label="Actions for Chat loose"]',
    )!;
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      trigger.click();
    });
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map(
      (entry) => entry.textContent,
    );
    expect(labels).toContain("Move to project…");
    expect(labels).toContain("Archive");
    expect(labels).not.toContain("Resolve");
    expect(labels).not.toContain("Reopen");
    const move = [...document.querySelectorAll('[role="menuitem"]')].find(
      (entry) => entry.textContent === "Move to project…",
    ) as HTMLElement;
    await act(async () => move.click());
    expect(state.requestMove).toHaveBeenCalledWith({ environmentId: "host", threadId: "loose" });
  });

  it("keeps archived chats behind the filter menu, not in the list", async () => {
    await render();
    expect(container.textContent).not.toContain("Archived chats");
    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label="Filter and sort chats"]',
    )!;
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      trigger.click();
    });
    const archived = [...document.querySelectorAll('[role="menuitem"]')].find(
      (entry) => entry.textContent === "Archived chats",
    );
    expect(archived?.getAttribute("href")).toBe("/settings/archived");
  });

  it("keeps archived projects out of the sidebar; Settings > Archive lists them", async () => {
    state.groups.push(archivedSample);
    await render();
    expect(projectNames()).toEqual(["Atlas", "Borealis"]);
    const labels = [...container.querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Archived ("))).toBe(false);
    expect(container.querySelector('[aria-label="Archived projects"]')).toBeNull();
    expect(container.textContent).not.toContain("Routing samples");
  });

  it("points to Settings > Archive when every project is set aside", async () => {
    state.groups = [archivedSample, automatedSample] as typeof state.groups;
    await render();
    const link = container.querySelector("[data-set-aside-link]")!;
    expect(link.getAttribute("href")).toBe("/settings/archived");
    expect(container.textContent).not.toContain("No projects yet");
  });

  it("lists an open archived project alone under the projects, marked current", async () => {
    state.groups.push(archivedSample);
    state.params = { projectKey: "remote:/srv/samples" };
    await render();
    const main = [...container.querySelectorAll('[aria-label="Projects"] .sws-side-row-label')];
    expect(main.map((label) => label.textContent)).toEqual(["Atlas", "Borealis"]);
    const open = container.querySelector('[aria-label="Open or waiting projects"]')!;
    const row = open.querySelector("a")!;
    expect(row.textContent).toContain("Routing samples");
    expect(row.getAttribute("aria-current")).toBe("page");
    expect(open.querySelector(".sws-project-row")?.hasAttribute("data-archived")).toBe(true);
  });

  it("never counts an archived project's waiting threads, even while it is open", async () => {
    // Regression: an archived project with threads waiting on the person was
    // listed among the active projects with waiting counts for work put away.
    state.groups.push(archivedSample);
    state.params = { projectKey: "remote:/srv/samples" };
    state.shells = [
      shell("archived-ask", {
        environmentId: "remote" as EnvironmentThreadShell["environmentId"],
        projectId: "samples" as EnvironmentThreadShell["projectId"],
        hasPendingUserInput: true,
        createdBy: "agent",
      } as Partial<EnvironmentThreadShell>),
    ];
    await render();
    const main = [...container.querySelectorAll('[aria-label="Projects"] .sws-side-row-label')];
    expect(main.map((label) => label.textContent)).toEqual(["Atlas", "Borealis"]);
    const open = container.querySelector('[aria-label="Open or waiting projects"]')!;
    expect(open.textContent).toContain("Routing samples");
    expect(open.querySelector(".sws-count")).toBeNull();
  });

  it("gives every project row the same fixed end slot, with or without a count", async () => {
    state.groups.push(archivedSample);
    state.shells = [
      shell("atlas-ask", {
        projectId: "p1" as EnvironmentThreadShell["projectId"],
        hasPendingUserInput: true,
        createdBy: "agent",
      } as Partial<EnvironmentThreadShell>),
    ];
    state.params = { projectKey: "remote:/srv/samples" };
    await render();
    const rows = [...container.querySelectorAll(".sws-project-row")];
    expect(rows.length).toBe(3);
    for (const row of rows) {
      const link = row.querySelector(".sws-side-row")!;
      // The slot is the row's last part, so a count never moves the name or hint.
      expect(link.lastElementChild?.classList.contains("sws-side-row-end")).toBe(true);
    }
    const counts = rows.map(
      (row) => row.querySelector(".sws-side-row-end .sr-only")?.textContent ?? "",
    );
    expect(counts).toEqual(["1 needs you", "", ""]);
  });

  it("tells apart two projects listed under the same name", async () => {
    state.groups.push({
      projectKey: "m1:/Users/me/specweave-umb",
      displayName: "Atlas",
      workspaceRoot: "/Users/me/specweave-umb",
      environmentPresence: "remote-only",
      remoteEnvironmentLabels: ["M1"],
      memberProjects: [{ environmentId: "m1", id: "atlas-m1" }],
    } as (typeof state.groups)[number]);
    state.groups[0] = { ...state.groups[0]!, workspaceRoot: "/srv/atlas-main" };
    await render();
    const atlas = [...container.querySelectorAll(".sws-project-row")].filter(
      (row) => row.querySelector(".sws-side-row-label")?.textContent === "Atlas",
    );
    const hints = atlas.map((row) => row.querySelector(".sws-side-row-hint")?.textContent ?? null);
    // The copy only on m1 names its machine once, in the chip; its hint is its folder.
    expect(hints.sort()).toEqual(["atlas-main", "specweave-umb"]);
    expect(
      atlas.map((row) => row.querySelector("[data-project-elsewhere]")?.textContent ?? null),
    ).toContain("m1");
    // Borealis has no namesake and no hint.
    expect(container.querySelectorAll(".sws-project-row .sws-side-row-hint").length).toBe(2);
  });

  const automatedSample = {
    projectKey: "host:/Users/me/.specwithcode/m4/scratch/run-shell/workspace",
    displayName: "Run shell acceptance 357",
    workspaceRoot: "/Users/me/.specwithcode/m4/scratch/run-shell/workspace",
    memberProjects: [
      {
        environmentId: "host",
        id: "run-shell",
        workspaceRoot: "/Users/me/.specwithcode/m4/scratch/run-shell/workspace",
        workspaceSettings: { kind: "code" as const, archived: false, revision: 1 },
      },
    ],
  };

  it("keeps automated projects out of the sidebar and moves an open one back from its menu", async () => {
    state.groups.push(automatedSample);
    await render();
    expect(projectNames()).toEqual(["Atlas", "Borealis"]);
    const labels = [...container.querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Automated ("))).toBe(false);
    expect(container.textContent).not.toContain("Run shell acceptance 357");
    await act(async () => root.unmount());
    root = createRoot(container);
    state.params = { projectKey: automatedSample.projectKey };
    await render();
    const list = container.querySelector('[aria-label="Open or waiting projects"]')!;
    expect(list.querySelector("a")?.getAttribute("aria-current")).toBe("page");
    const trigger = list.querySelector<HTMLButtonElement>(
      '[aria-label="Actions for Run shell acceptance 357"]',
    )!;
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      trigger.click();
    });
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (entry) => entry.textContent === "Move to my projects",
    ) as HTMLElement;
    await act(async () => item.click());
    expect(state.updateProject).toHaveBeenLastCalledWith({
      environmentId: "host",
      input: { projectId: "run-shell", workspaceSettings: { expectedRevision: 1, origin: "user" } },
    });
  });

  it("keeps a project only guessed as made by checks in the sidebar while it waits on the person", async () => {
    state.groups.push({
      projectKey: "host:/Users/me/Projects/client-demo",
      displayName: "client-demo",
      workspaceRoot: "/Users/me/Projects/client-demo",
      memberProjects: [
        {
          environmentId: "host",
          id: "client",
          workspaceRoot: "/Users/me/Projects/client-demo",
          workspaceSettings: { kind: "code" as const, archived: false, revision: 1 },
        },
      ],
    } as (typeof state.groups)[number]);
    state.shells = [
      shell("client-ask", {
        environmentId: "host" as EnvironmentThreadShell["environmentId"],
        projectId: "client" as EnvironmentThreadShell["projectId"],
        hasPendingUserInput: true,
        createdBy: "agent",
      } as Partial<EnvironmentThreadShell>),
    ];
    await render();
    const main = [...container.querySelectorAll('[aria-label="Projects"] .sws-side-row-label')];
    expect(main.map((label) => label.textContent)).toEqual(["Atlas", "Borealis"]);
    const list = container.querySelector('[aria-label="Open or waiting projects"]')!;
    expect(list.textContent).toContain("client-demo");
    expect(list.querySelector(".sws-count-waiting")).not.toBeNull();
  });

  it("lists an archived personal assistant only in its own entry, with no count", async () => {
    state.groups.push({
      projectKey: "host:/aide",
      displayName: "Percy",
      memberProjects: [
        {
          environmentId: "host",
          id: "aide",
          workspaceSettings: { kind: "personal", archived: true, revision: 2 },
        },
      ],
    } as never);
    state.shells = [
      shell("aide-ask", {
        projectId: "aide" as EnvironmentThreadShell["projectId"],
        hasPendingUserInput: true,
      }),
    ];
    await render();
    const labels = [...container.querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Archived ("))).toBe(false);
    const entry = container.querySelector('.sws-side-actions [aria-label="Personal assistant"]')!;
    expect(entry.textContent).toContain("Percy");
    expect(entry.querySelector(".sws-project-row")?.hasAttribute("data-archived")).toBe(true);
    expect(entry.querySelector(".sws-count-waiting")).toBeNull();
    expect(
      container.querySelector('[aria-labelledby="sws-side-projects"]')?.textContent,
    ).not.toContain("Percy");
  });

  it("archives and restores a project through its row menu", async () => {
    state.groups.push(archivedSample);
    state.params = { projectKey: "remote:/srv/samples" };
    await render();
    const openMenu = async (name: string) => {
      const trigger = container.querySelector<HTMLButtonElement>(
        `[aria-label="Actions for ${name}"]`,
      )!;
      await act(async () => {
        trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        trigger.click();
      });
    };
    const clickItem = async (label: string) => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(
        (entry) => entry.textContent === label,
      ) as HTMLElement;
      await act(async () => item.click());
    };
    await openMenu("Atlas");
    await clickItem("Archive project");
    expect(state.updateProject).toHaveBeenCalledWith({
      environmentId: "host",
      input: { projectId: "p1", workspaceSettings: { expectedRevision: 0, archived: true } },
    });
    await openMenu("Routing samples");
    await clickItem("Restore project");
    expect(state.updateProject).toHaveBeenLastCalledWith({
      environmentId: "remote",
      input: {
        projectId: "samples",
        workspaceSettings: { expectedRevision: 2, archived: false },
      },
    });
  });

  it("opens a project's designs from its row menu, only where the primary host has it", async () => {
    state.groups.push({
      projectKey: "remote:/c",
      displayName: "Cirrus",
      memberProjects: [{ environmentId: "remote", id: "p3" }],
    });
    await render();
    const openMenu = async (name: string) => {
      const trigger = container.querySelector<HTMLButtonElement>(
        `[aria-label="Actions for ${name}"]`,
      )!;
      await act(async () => {
        trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        trigger.click();
      });
    };
    const designsItem = () =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (entry) => entry.textContent === "Designs",
      );
    await openMenu("Cirrus");
    expect(document.querySelector('[role="menuitem"]')).not.toBeNull();
    expect(designsItem()).toBeUndefined();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await openMenu("Borealis");
    await act(async () => designsItem()!.click());
    expect(state.navigate).toHaveBeenCalledWith({ to: "/design", search: { project: "p2" } });
  });

  it("renames a double-clicked project in place, keeping the single click", async () => {
    await render();
    const row = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/projects/"]')].find(
      (link) => link.textContent?.includes("Borealis"),
    )!;
    expect(row.getAttribute("href")).toBe("/projects/host:/b");
    await act(async () => row.click());
    await act(async () => {
      row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(takeProjectSettingsRequest("host:/b")).toBe(false);
    const field = container.querySelector<HTMLInputElement>('input[aria-label="Project name"]')!;
    expect(field.value).toBe("Borealis");
    // Another listed project's name is refused whatever its case.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        field,
        "ATLAS",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector(".sws-project-rename-error")?.textContent).toBe(
      "Another project is already named “Atlas”.",
    );
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector('input[aria-label="Project name"]')).toBeNull();
    expect(projectNames()).toEqual(["Atlas", "Borealis"]);
  });

  it("pins a project to the top, keeps it after a restart and unpins it", async () => {
    await render();
    const openMenu = async (name: string) => {
      const trigger = container.querySelector<HTMLButtonElement>(
        `[aria-label="Actions for ${name}"]`,
      )!;
      await act(async () => {
        trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        trigger.click();
      });
    };
    const clickItem = async (label: string) => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(
        (entry) => entry.textContent === label,
      ) as HTMLElement;
      await act(async () => item.click());
    };
    await openMenu("Borealis");
    await clickItem("Pin project");
    expect(projectNames()).toEqual(["Borealis", "Atlas"]);
    expect(container.querySelector('[data-pinned] [aria-label="Pinned"]')).not.toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(projectNames()).toEqual(["Borealis", "Atlas"]);

    // Unpinned, it leads the rest.
    await openMenu("Borealis");
    await clickItem("Unpin project");
    expect(projectNames()).toEqual(["Borealis", "Atlas"]);
    expect(container.querySelector("[data-pinned]")).toBeNull();
  });

  it("moves a project from its row menu and with the keyboard, pinning past the top", async () => {
    state.groups.push({
      projectKey: "host:/c",
      displayName: "Cygnus",
      memberProjects: [{ environmentId: "host", id: "p3" }],
    });
    await render();
    const openMenu = async (name: string) => {
      const trigger = container.querySelector<HTMLButtonElement>(
        `[aria-label="Actions for ${name}"]`,
      )!;
      await act(async () => {
        trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        trigger.click();
      });
    };
    const menuItem = (label: string) =>
      [...document.querySelectorAll('[role="menuitem"]')].find((entry) =>
        entry.textContent?.startsWith(label),
      ) as HTMLElement;
    await openMenu("Cygnus");
    expect(menuItem("Move down").getAttribute("aria-disabled")).toBe("true");
    await act(async () => menuItem("Move up").click());
    expect(projectNames()).toEqual(["Atlas", "Cygnus", "Borealis"]);

    const mac = /mac/i.test(navigator.platform);
    const press = async (name: string, key: "ArrowUp" | "ArrowDown") => {
      const link = [
        ...container.querySelectorAll<HTMLElement>(".sws-project-row .sws-side-row"),
      ].find((row) => row.textContent?.includes(name))!;
      await act(async () =>
        link.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            altKey: true,
            metaKey: mac,
            ctrlKey: !mac,
          }),
        ),
      );
    };
    await press("Cygnus", "ArrowUp");
    expect(projectNames()).toEqual(["Cygnus", "Atlas", "Borealis"]);
    // Past the top of the unpinned projects it is pinned.
    await press("Cygnus", "ArrowUp");
    expect(projectNames()).toEqual(["Cygnus", "Atlas", "Borealis"]);
    expect(container.querySelector("[data-pinned] .sws-side-row-label")?.textContent).toBe(
      "Cygnus",
    );
    expect(JSON.parse(localStorage.getItem("studio:sidebar-project-order:v1")!)).toEqual({
      pinned: ["host:/c"],
      unpinned: ["host:/a", "host:/b"],
      pinnedMembers: { "host:/c": ["host:p3"] },
    });
    await press("Cygnus", "ArrowDown");
    expect(container.querySelector("[data-pinned]")).toBeNull();
  });

  it("keeps a pinned project visible when the list is folded", async () => {
    state.groups = Array.from({ length: 10 }, (_, index) => ({
      projectKey: `host:/p${index}`,
      displayName: `Project ${index}`,
      memberProjects: [{ environmentId: "host", id: `p${index}` }],
    }));
    state.shells = [];
    localStorage.setItem("studio:sidebar-pinned-projects:v1", JSON.stringify(["host:/p9"]));
    await render();
    expect(projectNames()).toEqual([
      "Project 9",
      "Project 0",
      "Project 1",
      "Project 2",
      "Project 3",
      "Project 4",
      "Project 5",
    ]);
  });
});
