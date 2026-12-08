// @vitest-environment jsdom
import { act, createContext, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  type ProjectWorkspaceReadResult,
} from "@specweave-studio/contracts";
import {
  findProjectSettingsAnchor,
  PROJECT_SETTINGS_SEARCH_ROWS,
} from "./projectSettingsSearch.logic";
const state = vi.hoisted(() => ({
  update: vi.fn(),
  specweaveSetUp: vi.fn(),
  remove: vi.fn(),
  worktreesRead: vi.fn(),
  worktreesRemove: vi.fn(),
  threadsDelete: vi.fn(),
  refreshArchived: vi.fn(),
  threadCount: 3,
  write: vi.fn(),
  deleteMemory: vi.fn(),
  fetchMemory: vi.fn(),
  close: vi.fn(),
  saved: vi.fn(),
  deleted: vi.fn(),
  refresh: vi.fn(),
  environmentRefresh: vi.fn(),
  prepare: vi.fn(),
  connectionSave: vi.fn(),
  connectionCheck: vi.fn(),
  connectionRevoke: vi.fn(),
  providers: [] as unknown[],
  hostSettings: undefined as Record<string, unknown> | undefined,
  initialFocus: null as React.RefObject<HTMLElement | null> | null,
  fleet: null as Record<string, unknown> | null,
  worktreesOn: true as boolean | null,
  folderless: false,
  environment: {
    revision: 7,
    workspaceRoot: "/scratch/atlas",
    additionalFolders: ["/scratch/shared"],
    repositories: [
      {
        id: "repo-one",
        url: "https://github.com/example/atlas.git",
        localPath: "/scratch/atlas/code",
        status: "missing",
      },
    ],
    rootIsRepository: true,
    foundMore: 0,
    skippedLinks: [],
    redundantEntries: [],
    found: [
      {
        relativePath: "code",
        path: "/scratch/atlas/code",
        name: "code",
        origin: "example/atlas",
        branch: null,
        defaultBranch: null,
        inSpecweave: false,
        state: "missing",
        noRemote: false,
        threadWorktrees: 0,
        repositoryId: "repo-one",
      },
    ],
  },
  file: {
    name: "MEMORY.md",
    content: "Keep provider choices independent.",
    revision: 3,
    updatedAt: "2026-10-09T00:00:00Z",
    byteLength: 40,
  },
}));
vi.mock("../../studio/machineNickname", () => ({
  useMachineNickname: (_id: string, label?: string | null) => label ?? "",
  useMachineNicknames: () => (id: string, label?: string | null) => label ?? id,
  machineNickname: (id: string, label?: string | null) => label ?? id,
}));
vi.mock("./ProjectIconEditor", () => ({
  useProjectIconEditor: () => ({
    busy: false,
    customized: false,
    blocked: null,
    openFilePicker: () => {},
    reset: () => {},
    iconPicker: (trigger: unknown) => trigger,
    dialogs: null,
  }),
}));
vi.mock("../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("./AssistantServices", () => ({ AssistantServices: () => null }));
vi.mock("../../lib/archivedThreadsState", () => ({
  refreshArchivedThreadsForEnvironment: state.refreshArchived,
}));
vi.mock("../ChatMarkdown", () => ({
  default: ({ text }: { text: string }) => <div data-testid="markdown">{text}</div>,
}));
vi.mock("../../studio/fleet", () => ({
  useStudioFleet: () => ({ snapshot: state.fleet, loading: false, failed: false, refresh() {} }),
}));
vi.mock("../../state/environments", () => ({
  useEnvironment: () => ({
    connection: { phase: "connected" },
    serverConfig: {
      providers: state.providers,
      settings: state.hostSettings,
      ...(state.folderless ? { folderlessProjects: true } : {}),
    },
  }),
}));
vi.mock("../../state/projects", () => ({
  projectEnvironment: {
    update: "update",
    delete: "remove",
    worktreesRead: "worktreesRead",
    worktreesRemove: "worktreesRemove",
    threadsDelete: "threadsDelete",
  },
}));
vi.mock("../../studio/projectWorkspace", () => ({
  projectWorkspace: {
    memoryRead: () => "read",
    memoryWrite: "write",
    memoryDelete: "deleteMemory",
    memoryFetch: "fetchMemory",
    environmentRead: () => "environment",
    environmentPrepare: "prepare",
    connections: () => "connections",
    nativeConnections: () => "nativeConnections",
    connectionSave: "connectionSave",
    connectionCheck: "connectionCheck",
    connectionRevoke: "connectionRevoke",
    specweaveSetUp: "specweaveSetUp",
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: keyof typeof state) => state[command],
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (key: string) => ({
    data:
      key === "nativeConnections"
        ? null
        : key === "environment"
          ? state.environment
          : key === "connections"
            ? { connections: [] }
            : state.file,
    refresh:
      key === "environment" || key === "connections" ? state.environmentRefresh : state.refresh,
    isPending: false,
    error: null,
  }),
}));
// The Board's SpecWeave row (1396) reaches the real command runtime, so only
// the failure reader is replaced.
vi.mock("@specweave-studio/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  squashAtomCommandFailure: (r: { error: Error }) => r.error,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
}));
vi.mock("./ProjectModels", () => ({
  ProjectModels: ({ label, value }: { label: string; value: { model: string } | null }) => (
    <fieldset>
      <legend>
        {label}: {value?.model ?? "Not selected"}
      </legend>
    </fieldset>
  ),
}));
vi.mock("./ProjectUsage", () => ({ ProjectUsage: () => <p>Recorded usage</p> }));
vi.mock("./ProjectKnowledge", () => ({
  ProjectKnowledge: () => (
    <section>
      <h2>Project knowledge</h2>
    </section>
  ),
}));
vi.mock("../settings/SettingsScopeContext", () => ({
  SettingsScopeProvider: ({
    search,
    children,
  }: React.PropsWithChildren<{ search: { project?: string } }>) => (
    <div data-settings-project={search.project}>{children}</div>
  ),
}));
vi.mock("../settings/settingsLayout", () => ({
  SettingsSection: ({ title, children }: React.PropsWithChildren<{ title: string }>) => (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  ),
}));
vi.mock("../settings/ProviderLimitSettings", () => ({
  ProviderLimitSettings: () => <p>When a provider runs out</p>,
}));
vi.mock("../settings/ModelTracksSettings", () => ({
  ModelTracksSettings: ({ sources }: { sources?: boolean }) => (
    <p data-model-tracks={String(sources ?? true)}>Daily Complex Review</p>
  ),
}));
vi.mock("../settings/FoldedSettingsSection", () => ({
  FoldedSettingsSection: ({ title, children }: React.PropsWithChildren<{ title: string }>) => (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  ),
}));
vi.mock("../settings/SettingsGroup", () => ({
  SettingsGroup: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));
vi.mock("../settings/AdversarialReviewSettings", () => ({
  AdversarialReviewSettings: () => null,
}));
vi.mock("../settings/AdvisorSettings", () => ({
  AdvisorSettings: (props: { id: string }) => (
    <section data-advisor={props.id}>
      <h3>Advisor</h3>
    </section>
  ),
}));
vi.mock("../settings/ThreadModelModeSetting", () => ({
  ThreadModelModeSetting: () => <p data-thread-model-mode="">New threads use</p>,
}));
vi.mock("../settings/RecommendedModelProviders", () => ({
  RecommendedModelProviders: () => <h3>Also served by</h3>,
}));
vi.mock("../settings/ProjectOverrides", () => ({
  ProjectOverrides: ({ checkouts }: { checkouts: readonly { id: string }[] }) => (
    <div data-project-overrides={checkouts.map((checkout) => checkout.id).join(",")}>
      <h3>Overrides</h3>
    </div>
  ),
}));
vi.mock("../settings/ProjectDefaultsSettings", () => ({
  UseWorktreesSetting: () => <p data-use-worktrees="">Use worktrees</p>,
  WithProjectWorktreesSwitch: ({
    children,
  }: {
    children: (state: { on: boolean | null; set: (on: boolean) => void }) => React.ReactNode;
  }) => children({ on: state.worktreesOn, set: () => {} }),
}));
vi.mock("./ProjectRoutines", () => ({ ProjectRoutines: () => <p>Project routines</p> }));
vi.mock("./ProjectFolderChange", () => ({
  ProjectFolderChange: ({
    disabled,
    blockedReason,
    detach,
  }: {
    disabled: boolean;
    blockedReason?: string | null;
    detach?: React.ReactNode;
  }) => (
    <section
      className="project-setting-row"
      data-folder-disabled={String(disabled)}
      data-folder-blocked={blockedReason ?? ""}
    >
      <div>
        <h3>Where it runs</h3>
        {detach}
      </div>
    </section>
  ),
}));
vi.mock("./ProjectFolderDetach", () => ({
  ProjectFolderDetach: ({ blockedReason }: { blockedReason?: string | null }) => (
    <p data-folder-detach={blockedReason ?? ""}>Detach folder</p>
  ),
}));
vi.mock("../computerUse/ComputerUsePermissions", () => ({
  ComputerUsePermissionSetup: () => <p>Computer use permissions</p>,
}));
const CloseContext = createContext<() => void>(() => {});
vi.mock("../ui/dialog", () => ({
  Dialog: ({
    children,
    onOpenChange,
  }: React.PropsWithChildren<{ onOpenChange: (open: boolean) => void }>) => (
    <CloseContext value={() => onOpenChange(false)}>{children}</CloseContext>
  ),
  DialogPopup: ({
    children,
    initialFocus,
  }: React.PropsWithChildren<{ initialFocus?: React.RefObject<HTMLElement | null> }>) => {
    const close = useContext(CloseContext);
    state.initialFocus = initialFocus ?? null;
    return (
      <main>
        <button onClick={close}>Close dialog</button>
        {children}
      </main>
    );
  },
  DialogTitle: ({ children }: React.PropsWithChildren) => <h1>{children}</h1>,
  DialogDescription: ({ children }: React.PropsWithChildren) => <p>{children}</p>,
}));
import { ProjectWorkspaceSettings, type ProjectSettingsTab } from "./ProjectWorkspaceSettings";
let root: Root, container: HTMLDivElement;
const project = {
  id: "project",
  environmentId: "host",
  title: "Atlas",
  workspaceRoot: "/scratch/atlas",
  defaultModelSelection: { instanceId: "codex", model: "codex-worker" },
} as EnvironmentProject;
const snapshot = {
  settings: {
    revision: 7,
    kind: "personal",
    environment: {
      additionalFolders: ["/scratch/shared"],
      repositories: [
        {
          id: "repo-one",
          url: "https://github.com/example/atlas.git",
          localPath: "/scratch/atlas/code",
        },
      ],
    },
    goal: "Build Atlas",
    instructions: "Use native tools",
    coordinatorThreadId: null,
    coordinatorModelSelection: {
      instanceId: ProviderInstanceId.make("claude"),
      model: "claude-coordinator",
    },
    paused: false,
    archived: false,
    autoResume: true,
  },
  memory: {
    files: [{ name: "MEMORY.md", revision: 3, updatedAt: "2026-10-09T00:00:00Z", byteLength: 40 }],
    totalBytes: 40,
  },
  specweave: false,
} as ProjectWorkspaceReadResult;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  for (const value of Object.values(state)) if (typeof value === "function") value.mockReset();
  state.update.mockResolvedValue({ _tag: "Success", value: {} });
  state.fleet = null;
  state.worktreesOn = true;
  state.hostSettings = undefined;
  state.threadCount = 3;
  // A dry run lists the threads a delete would remove.
  state.threadsDelete.mockImplementation(async ({ input }: { input: { dryRun?: boolean } }) => ({
    _tag: "Success",
    value: {
      projectId: "project",
      deletedThreadIds: input.dryRun
        ? Array.from({ length: state.threadCount }, (_, index) => `t${index}`)
        : [],
    },
  }));
  Object.assign(project, { title: "Atlas" });
  delete (project as { workspaceSettings?: unknown }).workspaceSettings;
  state.prepare.mockResolvedValue({
    _tag: "Success",
    value: { ...state.environment, revision: 8 },
  });
  state.remove.mockResolvedValue({ _tag: "Success", value: {} });
  state.worktreesRead.mockResolvedValue({
    _tag: "Success",
    value: { projectId: "project", worktrees: [] },
  });
  state.worktreesRemove.mockResolvedValue({
    _tag: "Success",
    value: { projectId: "project", removed: [], kept: [] },
  });
  state.write.mockResolvedValue({ _tag: "Success", value: { ...state.file, revision: 4 } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function render(
  tab: ProjectSettingsTab = "general",
  canOperate = true,
  settingsOverride: Partial<ProjectWorkspaceReadResult["settings"]> = {},
  coordinatorThreadModel: ProjectWorkspaceReadResult["settings"]["coordinatorModelSelection"] = null,
  focusName = false,
) {
  await act(async () =>
    root.render(
      <ProjectWorkspaceSettings
        project={project}
        coordinatorThreadModel={coordinatorThreadModel}
        projectKey="atlas"
        snapshot={{ ...snapshot, settings: { ...snapshot.settings, ...settingsOverride } }}
        initialTab={tab}
        focusName={focusName}
        onClose={state.close}
        onSaved={state.saved}
        onDeleted={state.deleted}
        onOpenThread={() => {}}
        canOperate={canOperate}
      />,
    ),
  );
}
async function click(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === text,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
async function press(label: string) {
  const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}
async function openMemory(name: string) {
  const row = container.querySelector<HTMLButtonElement>(
    `.project-memory-list button[data-memory-file="${name}"]`,
  );
  expect(row).not.toBeNull();
  await act(async () => row!.click());
}
async function input(selector: string, value: string) {
  const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  expect(field).not.toBeNull();
  await act(async () => {
    const prototype =
      field.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function setLabel(label: string, value: string) {
  const el = [...container.querySelectorAll("label")]
    .find((node) => node.textContent?.startsWith(label))!
    .querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
      "value",
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** M1 accepts this project's workers, M3 does not: enough for the Worker machine choice. */
function twoMachineFleet() {
  const workers = {
    status: "allowed",
    access: "auto",
    expiresAt: null,
    renewable: true,
    problem: null,
  };
  return {
    configured: true,
    connectPermission: "access:write",
    observedAt: "2026-10-12T00:00:00Z",
    listener: "loopback",
    machines: [
      {
        id: "m1",
        label: "M1",
        environmentId: "env-m1",
        url: "https://m1.fixture.ts.net",
        status: "reachable",
        pairingConfigured: true,
        workers,
      },
      {
        id: "m3",
        label: "M3",
        environmentId: "env-m3",
        url: "https://m3.fixture.ts.net",
        status: "reachable",
        pairingConfigured: true,
        workers: { ...workers, status: "not_allowed", access: null },
      },
    ],
  };
}
describe("Detach folder (1646)", () => {
  afterEach(() => {
    state.folderless = false;
  });
  it("sits beside the project folder only on servers that keep projects with no folder", async () => {
    state.folderless = true;
    await render("environment", true, { kind: "code" });
    const text = container.textContent ?? "";
    expect(container.querySelector("[data-folder-detach]")).not.toBeNull();
    expect(text.indexOf("Where it runs")).toBeLessThan(text.indexOf("Detach folder"));
    expect(text.indexOf(ENVIRONMENT_LEAD)).toBeLessThan(text.indexOf("Where it runs"));

    // An older server, and the personal assistant, never offer it.
    state.folderless = false;
    await render("general", true, { kind: "code" });
    expect(container.querySelector("[data-folder-detach]")).toBeNull();
    state.folderless = true;
    await render("general", true, { kind: "personal" });
    expect(container.querySelector("[data-folder-detach]")).toBeNull();
  });
});

describe("project with no folder (1646)", () => {
  afterEach(() => {
    (project as { workspaceRoot: string | null }).workspaceRoot = "/scratch/atlas";
  });
  it("offers no worktrees or SpecWeave setup until a folder is attached", async () => {
    await render("general", true, { kind: "code" });
    expect(container.querySelector("[data-use-worktrees]")).not.toBeNull();
    const withFolder = container.textContent ?? "";
    (project as { workspaceRoot: string | null }).workspaceRoot = null;
    await render("general", true, { kind: "code" });
    expect(container.querySelector("[data-use-worktrees]")).toBeNull();
    const text = container.textContent ?? "";
    expect(withFolder).toContain("SpecWeave");
    expect(text).not.toContain("SpecWeave");
  });
});

const ENVIRONMENT_LEAD = "What this project's threads can reach on this machine";

describe("project folder placement", () => {
  it("puts Where it runs first in Environment, not in General (1721)", async () => {
    state.fleet = twoMachineFleet();
    await render("environment", true, { kind: "code" });
    const text = container.textContent ?? "";
    const at = (label: string) => {
      const index = text.indexOf(label);
      expect(index, label).toBeGreaterThanOrEqual(0);
      return index;
    };
    // Under the Environment heading and its lead, before the repositories.
    expect(at(ENVIRONMENT_LEAD)).toBeLessThan(at("Where it runs"));
    expect(container.querySelector('[hidden] [aria-labelledby="project-folder-title"]')).toBeNull();
    // The folder and machine are not listed a second time under Environment.
    expect(text).not.toContain("Folder on this machine");
  });
  it("shows the project's Use worktrees switch under Where it runs, scoped to this project", async () => {
    await render("environment", true, { kind: "code" });
    const text = container.textContent ?? "";
    const row = container.querySelector("[data-use-worktrees]");
    expect(row?.closest("[data-settings-project]")?.getAttribute("data-settings-project")).toBe(
      "atlas",
    );
    expect(text.indexOf("Where it runs")).toBeLessThan(text.indexOf("Use worktrees"));
    expect(text.indexOf(ENVIRONMENT_LEAD)).toBeLessThan(text.indexOf("Where it runs"));
  });
  it("says topics and Persi for the personal assistant, threads and the coordinator for a project", async () => {
    await render("general", true, { kind: "personal" });
    const aide = container.textContent ?? "";
    for (const text of [
      "Persi's model",
      "Persi runs on this model.",
      "Recommended model for topics",
      "Topics Persi starts, including the ones a routine needs",
      "Auto-continue Persi's topics when limits reset",
      "Blocks new work from Persi and its routines.",
      "Running topics are preserved.",
      "Permanently delete Persi and all of its topics.",
      "Delete Persi and topics",
      "Standing context supplied to Persi.",
    ])
      expect(aide, text).toContain(text);
    for (const text of ["Coordinator model", "model for threads", "Delete project and threads"])
      expect(aide, text).not.toContain(text);
    await render("general", true, { kind: "code" });
    const code = container.textContent ?? "";
    expect(code).toContain("Coordinator model");
    expect(code).toContain("Recommended model for threads");
    expect(code).toContain("Delete project and threads");
  });
  it("has no Where it runs for a personal project", async () => {
    await render("general", true, { kind: "personal" });
    expect(container.textContent).toContain("Name and icon");
    expect(container.textContent).not.toContain("Where it runs");
    expect(container.querySelector("[data-use-worktrees]")).toBeNull();
  });
  it.each(["general", "environment"] as const)(
    "lists the %s search rows in the order the tab renders them",
    async (tab) => {
      state.fleet = twoMachineFleet();
      await render(tab, true, { kind: "code" });
      // Environment: the rows 1721 moved there come before the repositories.
      const shown = ["project-folder", "project-use-worktrees", "project-repositories"];
      const rows = PROJECT_SETTINGS_SEARCH_ROWS.filter(
        (row) => row.tab === tab && (tab === "general" || shown.includes(row.id)),
      );
      const anchors = rows.map((row) => {
        const anchor = findProjectSettingsAnchor(container, row);
        expect(anchor, row.id).not.toBeNull();
        return anchor!;
      });
      const rendered = [...rows.keys()].toSorted((a, b) =>
        anchors[a] === anchors[b]
          ? 0
          : anchors[a]!.compareDocumentPosition(anchors[b]!) & Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1,
      );
      expect(rendered.map((index) => rows[index]!.id)).toEqual(rows.map((row) => row.id));
    },
  );
  it("finds Persi's renamed model and auto-continue rows from settings search", async () => {
    await render("general", true, { kind: "personal" });
    for (const id of ["project-coordinator-model", "project-worker-model", "project-auto-resume"]) {
      const row = PROJECT_SETTINGS_SEARCH_ROWS.find((candidate) => candidate.id === id)!;
      expect(findProjectSettingsAnchor(container, row), id).not.toBeNull();
    }
  });
  it("sets SpecWeave up only after the person confirms what it adds", async () => {
    state.specweaveSetUp.mockResolvedValue({ _tag: "Success", value: { alreadySetUp: false } });
    await render("general", true, { kind: "code" });
    expect(container.textContent).toContain("Off. SpecWithCode's own plan and memory are used");
    await click("Set up SpecWeave");
    expect(state.specweaveSetUp).not.toHaveBeenCalled();
    expect(container.textContent).toContain("AGENTS.md");
    await click("Run specweave init");
    expect(state.specweaveSetUp).toHaveBeenCalledWith({
      environmentId: project.environmentId,
      input: { projectId: project.id },
    });
    expect(state.saved).toHaveBeenCalled();
  });
  it("offers Git and SpecWeave in one click when the folder is not a repository", async () => {
    state.specweaveSetUp.mockResolvedValue({
      _tag: "Success",
      value: { alreadySetUp: false, gitInitialized: true },
    });
    const mutable = snapshot as { gitRepository?: boolean };
    mutable.gitRepository = false;
    try {
      await render("general", true, { kind: "code" });
      await click("Set up Git and SpecWeave");
      expect(container.textContent).toContain("first runs git init here");
      expect(container.textContent).toContain("AGENTS.md");
      expect(container.textContent).not.toContain("Run specweave init");
      await click("Set up Git and SpecWeave");
      expect(state.specweaveSetUp).toHaveBeenCalledWith({
        environmentId: project.environmentId,
        input: { projectId: project.id, initGit: true },
      });
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(state.saved).toHaveBeenCalled();
    } finally {
      delete mutable.gitRepository;
    }
  });
  it("turns a not-a-repository refusal into the Git offer when the read said nothing", async () => {
    state.specweaveSetUp
      .mockResolvedValueOnce({
        _tag: "Failure",
        error: new Error(
          "SpecWeave needs a Git repository: this folder is not one. Run git init here first, then try again.",
        ),
      })
      .mockResolvedValueOnce({
        _tag: "Success",
        value: { alreadySetUp: false, gitInitialized: true },
      });
    await render("general", true, { kind: "code" });
    await click("Set up SpecWeave");
    await click("Run specweave init");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("first runs git init here");
    await click("Set up Git and SpecWeave");
    expect(state.specweaveSetUp).toHaveBeenLastCalledWith({
      environmentId: project.environmentId,
      input: { projectId: project.id, initGit: true },
    });
    expect(state.saved).toHaveBeenCalled();
  });
  it("shows why SpecWeave setup failed and keeps the button", async () => {
    state.specweaveSetUp.mockResolvedValue({
      _tag: "Failure",
      error: new Error("specweave init exited with 1: boom"),
    });
    await render("general", true, { kind: "code" });
    await click("Set up SpecWeave");
    await click("Run specweave init");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("exited with 1: boom");
    expect(state.saved).not.toHaveBeenCalled();
  });
  it("names the unsaved edits that block a folder change", async () => {
    await render("general", true, { kind: "code" });
    const folder = () => container.querySelector<HTMLElement>("[data-folder-blocked]")!;
    expect(folder().dataset.folderBlocked).toBe("");
    await input("#project-settings-name", "Atlas revised");
    expect(folder().dataset.folderBlocked).toBe(
      "Save or discard your unsaved changes to change the folder.",
    );
    expect(folder().dataset.folderDisabled).toBe("false");
    await click("Discard");
    expect(folder().dataset.folderBlocked).toBe("");
  });
});
describe("project settings and memory", () => {
  it("searches its own sections and rows, sections first, and opens the picked one", async () => {
    await render("general");
    await input('input[aria-label="Search project settings"]', "instructions");
    const options = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((o) => [o.dataset.searchResultKind, o.textContent])).toEqual([
      ["section", "Memory"],
      ["row", "Project instructions"],
    ]);
    await act(async () => options[1]!.click());
    expect(container.querySelector("nav button[aria-current='page']")?.textContent).toBe("Memory");
    expect(container.querySelector('[role="option"]')).toBeNull();
  });
  it("selects a section on one click and with arrow keys, outside the generic control style", async () => {
    await render("general");
    const nav = container.querySelector<HTMLElement>(
      'nav[aria-label="Project settings sections"]',
    )!;
    const current = () =>
      [...nav.querySelectorAll("button[aria-current='page']")].map((b) => b.textContent);
    expect(current()).toEqual(["General"]);
    // The dialog's generic .project-control rule outranked the selected style.
    expect(nav.querySelector(".project-control")).toBeNull();
    await click("Memory");
    expect(current()).toEqual(["Memory"]);
    const memory = nav.querySelector<HTMLButtonElement>("button[data-tab='memory']")!;
    memory.focus();
    await act(async () => {
      memory.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(current()).toEqual(["Services"]);
    expect(document.activeElement?.textContent).toBe("Services");
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
    });
    expect(current()).toEqual(["Routines"]);
  });
  it("names the model the coordinator thread runs on, as the project view does", async () => {
    const threadModel = { instanceId: ProviderInstanceId.make("claude"), model: "thread-model" };
    await render("general", true, { kind: "code", coordinatorModelSelection: null }, threadModel);
    expect(container.textContent).toContain("Coordinator model: thread-model");
    expect(container.textContent).toContain("No override saved");
  });
  it("keeps the fallback chain in one card under the model pickers", async () => {
    await render("general");
    const scopes = [...container.querySelectorAll("[data-settings-project]")];
    expect(scopes.map((scoped) => scoped.getAttribute("data-settings-project"))).toEqual(["atlas"]);
    const chain = scopes[0]!.textContent ?? "";
    expect(chain).toContain("When a model runs out");
    expect(chain.indexOf("Also served by")).toBeLessThan(chain.indexOf("When a provider runs out"));
    const text = container.textContent ?? "";
    expect(text.indexOf("Recommended model for threads")).toBeLessThan(
      text.indexOf("When a model runs out"),
    );
    const machine = text.indexOf("Machines for workers");
    if (machine !== -1) expect(text.indexOf("When a model runs out")).toBeLessThan(machine);
  });
  it("lists this project's overrides on the General tab", async () => {
    await render("general");
    expect(
      container.querySelector("[data-project-overrides]")?.getAttribute("data-project-overrides"),
    ).toBe("project");
  });
  it("falls back to the worker default, then the host default, with no coordinator thread", async () => {
    await render("general", true, { kind: "code", coordinatorModelSelection: null });
    expect(container.textContent).toContain("Coordinator model: codex-worker");
  });
  it("shows the model a saved override really starts threads on", async () => {
    state.hostSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        project: { defaultModelSelection: { instanceId: "codex", model: "codex-override" } },
      },
    };
    await render();
    expect(container.textContent).toContain(": codex-override");
  });
  it("shows the three tracks as the one model list on a Tracks project", async () => {
    state.hostSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: { project: { threadModelMode: "tracks" } },
    };
    await render();
    expect(container.querySelector("[data-thread-model-mode]")).not.toBeNull();
    expect(container.textContent).not.toContain(": codex-worker");
    expect(container.textContent).toContain("start on the top model of their track");
    // The tracks replace the thread model, its providers and the separate fallback list.
    expect(container.querySelector("[data-model-tracks]")?.getAttribute("data-model-tracks")).toBe(
      "false",
    );
    expect(container.textContent).not.toContain("Recommended model for threads");
    expect(container.textContent).not.toContain("Also served by");
    expect(container.textContent).toContain("When a limit hits");
    expect(container.textContent).toContain("Advanced");
    // The advisor rows follow the tracks, in the same project scope.
    expect(container.querySelector("[data-advisor]")?.getAttribute("data-advisor")).toBe(
      "project-advisor",
    );
  });
  it("saves the displayed revision and preserves edits after a conflict", async () => {
    state.update.mockResolvedValueOnce({ _tag: "Failure", error: new Error("Revision changed") });
    await render();
    await input("#project-settings-name", "Atlas revised");
    await click("Save changes");
    expect(state.update.mock.calls[0]![0]).toMatchObject({
      environmentId: "host",
      input: {
        projectId: "project",
        title: "Atlas revised",
        workspaceSettings: { expectedRevision: 7 },
      },
    });
    // The model was not edited, so the save leaves it and any saved override alone.
    expect(state.update.mock.calls[0]![0].input).not.toHaveProperty("defaultModelSelection");
    expect(container.textContent).toContain("Revision changed");
    expect(container.querySelector<HTMLInputElement>("#project-settings-name")!.value).toBe(
      "Atlas revised",
    );
    expect(state.saved).not.toHaveBeenCalled();
  });
  it("leaves folder access out of a save that did not edit it, and shows a refusal by Save", async () => {
    state.update.mockResolvedValueOnce({
      _tag: "Failure",
      error: new Error("Approved folder /scratch/gone is missing or is not a folder."),
    });
    await render();
    await input("#project-settings-name", "Atlas revised");
    await click("Save changes");
    expect(state.update.mock.calls[0]![0].input.workspaceSettings).not.toHaveProperty(
      "environment",
    );
    expect(container.querySelector(".project-settings-footer")?.textContent).toContain(
      "/scratch/gone is missing",
    );
  });
  it("sends this project's workers to a machine that allows them, and back here", async () => {
    state.fleet = twoMachineFleet();
    await render();
    const add = () =>
      [...container.querySelectorAll("label")]
        .find((node) => node.textContent?.startsWith("Add a machine"))
        ?.querySelector("select");
    // M3 does not allow this machine's workers, so only M1 can be added.
    expect([...add()!.options].map((o) => [o.value, o.disabled])).toEqual([
      ["", true],
      ["m1", false],
    ]);
    await act(async () => {
      add()!.value = "m1";
      add()!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await press("Move M1 up");
    await click("Save changes");
    const m1 = { machineId: "m1", environmentId: "env-m1", projectId: null };
    const local = { machineId: "local", environmentId: "host", projectId: null };
    expect(state.update.mock.calls[0]![0].input.workspaceSettings).toMatchObject({
      workerMachines: [m1, local],
      workerMachine: m1,
    });
    await press("Remove M1");
    await click("Save changes");
    expect(state.update.mock.calls[1]![0].input.workspaceSettings).toMatchObject({
      workerMachines: null,
      workerMachine: null,
    });
  });
  it("shows no worker machine choice without other machines", async () => {
    await render();
    expect(container.textContent).not.toContain("Machines for workers");
    expect(container.textContent).toContain("add it under Settings > Machines");
  });
  it("requires an exact typed title before destructive project deletion", async () => {
    await render("general", true, { kind: "code" });
    const button = () =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Delete project and threads",
      )!;
    expect(button().disabled).toBe(true);
    await input('[aria-label="Confirm project deletion"]', "atlas");
    expect(button().disabled).toBe(true);
    await input('[aria-label="Confirm project deletion"]', "Atlas");
    await click("Delete project and threads");
    expect(state.remove).toHaveBeenCalledWith({
      environmentId: "host",
      input: { projectId: "project", force: true, confirmationTitle: "Atlas" },
    });
    expect(state.deleted).toHaveBeenCalledOnce();
  });
  it("deletes every thread but keeps the project, then removes only confirmed worktrees", async () => {
    state.worktreesRead.mockResolvedValue({
      _tag: "Success",
      value: {
        projectId: "project",
        worktrees: [
          {
            path: "/wt/old",
            branch: "old",
            threadCount: 2,
            sizeBytes: 3_000_000_000,
            localCommits: 0,
            status: "removable",
            detail: null,
          },
        ],
      },
    });
    const realDelete = state.threadsDelete.getMockImplementation()!;
    state.threadsDelete.mockImplementation(async (args: { input: { dryRun?: boolean } }) =>
      args.input.dryRun
        ? realDelete(args)
        : { _tag: "Success", value: { projectId: "project", deletedThreadIds: ["a", "b", "c"] } },
    );
    state.worktreesRemove.mockResolvedValue({
      _tag: "Success",
      value: { projectId: "project", removed: ["/wt/old"], kept: [] },
    });
    await render();
    expect(container.textContent).toContain("project memory, plan, routines and connections stay");
    const button = () =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === "Delete 3 threads")!;
    expect(button().disabled).toBe(true);
    expect(state.worktreesRead).not.toHaveBeenCalled();
    await input('[aria-label="Confirm deleting all threads"]', "Atlas");
    expect(state.worktreesRead).toHaveBeenCalledExactlyOnceWith({
      environmentId: "host",
      input: { projectId: "project", threadsOnly: true },
    });
    expect(container.textContent).toContain("Also delete 1 worktree (3.0 GB)");
    await click("Delete 3 threads");
    expect(state.threadsDelete).toHaveBeenCalledWith({
      environmentId: "host",
      input: {
        projectId: "project",
        commandId: expect.stringMatching(/^delete-threads:/),
        confirmationTitle: "Atlas",
      },
    });
    expect(state.refreshArchived).toHaveBeenCalledWith("host");
    expect(state.remove).not.toHaveBeenCalled();
    expect(state.deleted).not.toHaveBeenCalled();
    expect(state.worktreesRemove).toHaveBeenCalledExactlyOnceWith({
      environmentId: "host",
      input: {
        projectId: "project",
        paths: ["/wt/old"],
        discardLocalChanges: [],
        threadsOnly: true,
      },
    });
  });
  it("shows why deleting the threads was refused and removes no worktrees", async () => {
    const realDelete = state.threadsDelete.getMockImplementation()!;
    state.threadsDelete.mockImplementation(async (args: { input: { dryRun?: boolean } }) =>
      args.input.dryRun
        ? realDelete(args)
        : {
            _tag: "Failure",
            error: new Error("Some threads are still working. Stop them, then delete the threads."),
          },
    );
    await render();
    await input('[aria-label="Confirm deleting all threads"]', "Atlas");
    await click("Delete 3 threads");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Some threads are still working",
    );
    expect(state.worktreesRemove).not.toHaveBeenCalled();
  });
  it("cannot delete threads when the project has none", async () => {
    state.threadCount = 0;
    await render();
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Delete 0 threads",
    )!;
    expect(button.disabled).toBe(true);
  });
  it("offers the project's worktrees and removes only the confirmed ones after deletion", async () => {
    const worktree = (path: string, status: string, sizeBytes: number) => ({
      path,
      branch: path.split("/").pop(),
      threadCount: 1,
      sizeBytes,
      localCommits: 0,
      status,
      detail: status === "removable" ? null : "Kept.",
    });
    state.worktreesRead.mockResolvedValue({
      _tag: "Success",
      value: {
        projectId: "project",
        worktrees: [
          worktree("/wt/clean", "removable", 6_000_000_000),
          worktree("/wt/dirty", "local_changes", 1_000_000_000),
          worktree("/wt/shared", "in_use", 2_000_000_000),
        ],
      },
    });
    state.worktreesRemove.mockResolvedValue({
      _tag: "Success",
      value: { projectId: "project", removed: ["/wt/clean"], kept: [] },
    });
    await render("general", true, { kind: "code" });
    expect(state.worktreesRead).not.toHaveBeenCalled();
    await input('[aria-label="Confirm project deletion"]', "Atlas");
    expect(state.worktreesRead).toHaveBeenCalledWith({
      environmentId: "host",
      input: { projectId: "project" },
    });
    const text = container.textContent ?? "";
    expect(text).toContain("Also delete 1 worktree (6.0 GB)");
    expect(text).toContain(
      "Also delete 1 worktree (1.0 GB) with uncommitted files. Those files are lost.",
    );
    expect(text).toContain("1 worktree will be kept");
    const clean = container.querySelector('[aria-label="Also delete clean worktrees"]')!;
    const dirty = container.querySelector(
      '[aria-label="Also delete worktrees with uncommitted files"]',
    )!;
    expect(clean.getAttribute("aria-checked")).toBe("true");
    expect(dirty.getAttribute("aria-checked")).toBe("false");
    await click("Delete project and threads");
    expect(state.remove).toHaveBeenCalledOnce();
    expect(state.worktreesRemove).toHaveBeenCalledExactlyOnceWith({
      environmentId: "host",
      input: { projectId: "project", paths: ["/wt/clean"], discardLocalChanges: [] },
    });
  });
  it("keeps an edited memory file across tab switches and guards closing", async () => {
    await render("memory");
    await openMemory("MEMORY.md");
    await click("Edit");
    await input('textarea[aria-label="Content of MEMORY.md"]', "Unsaved decision");
    await click("General");
    await click("Memory");
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Content of MEMORY.md"]')!
        .value,
    ).toBe("Unsaved decision");
    await click("Close dialog");
    expect(state.close).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Project settings or memory have unsaved changes");
  });
  it("retains memory content on concurrent revision rejection and sends CAS", async () => {
    state.write.mockResolvedValueOnce({
      _tag: "Failure",
      error: new Error("Memory revision conflict"),
    });
    await render("memory");
    await openMemory("MEMORY.md");
    await click("Edit");
    await input('textarea[aria-label="Content of MEMORY.md"]', "New decision");
    await click("Save memory");
    expect(state.write).toHaveBeenCalledWith({
      environmentId: "host",
      input: {
        projectId: "project",
        name: "MEMORY.md",
        content: "New decision",
        expectedRevision: 3,
      },
    });
    expect(container.textContent).toContain("Memory revision conflict");
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Content of MEMORY.md"]')!
        .value,
    ).toBe("New decision");
    await click("Reload file and discard edit");
    expect(state.refresh).toHaveBeenCalledOnce();
  });
  it("opens a memory file as a readable page with copy and download", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const createObjectURL = vi.fn(() => "blob:memory");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    await render("memory");
    await openMemory("MEMORY.md");
    expect(container.querySelector(`textarea[aria-label="Content of MEMORY.md"]`)).toBeNull();
    expect(container.querySelector('[data-testid="markdown"]')?.textContent).toBe(
      "Keep provider choices independent.",
    );
    expect(container.querySelector(".project-memory-viewer h3")?.textContent).toBe("Memory index");
    await click("Copy");
    expect(writeText).toHaveBeenCalledWith("Keep provider choices independent.");
    expect(container.textContent).toContain("Copied");
    await click("Download");
    expect(createObjectURL).toHaveBeenCalledOnce();
    await click("Edit");
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Content of MEMORY.md"]')!
        .value,
    ).toBe("Keep provider choices independent.");
    await click("Discard edit");
    expect(container.querySelector(`textarea[aria-label="Content of MEMORY.md"]`)).toBeNull();
    expect(container.querySelector('[data-testid="markdown"]')).not.toBeNull();
  });
  it("shows the saved text right after a save, before the file is read again", async () => {
    state.write.mockResolvedValueOnce({
      _tag: "Success",
      value: { name: "MEMORY.md", content: "Saved decision", revision: 4 },
    });
    await render("memory");
    await openMemory("MEMORY.md");
    await click("Edit");
    await input('textarea[aria-label="Content of MEMORY.md"]', "Saved decision");
    await click("Save memory");
    expect(container.querySelector('[data-testid="markdown"]')?.textContent).toBe("Saved decision");
    expect(container.textContent).toContain("version 4");
  });
  it("downloads every memory file as one zip", async () => {
    state.fetchMemory.mockImplementation(async ({ input }: { input: { name: string } }) => ({
      _tag: "Success",
      value: { name: input.name, content: `# ${input.name}`, revision: 1 },
    }));
    const createObjectURL = vi.fn(() => "blob:zip");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    await render("memory");
    await click("Download all (.zip)");
    // The zip library loads on first use, which can take seconds under a full parallel run.
    await vi.waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce(), { timeout: 15_000 });
    expect(state.fetchMemory).toHaveBeenCalledWith({
      environmentId: "host",
      input: { projectId: "project", name: "MEMORY.md" },
    });
    const JSZip = (await import("jszip")).default;
    const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(await zip.file("index/MEMORY.md")?.async("string")).toBe("# MEMORY.md");
  });
  it("keeps folders and repositories together in a revisioned draft", async () => {
    await render("environment");
    expect(container.textContent).toContain("Managed project storage");
    expect(container.textContent).toContain("/scratch/shared");
    expect(container.textContent).toContain("code · example/atlas");
    expect(container.textContent).toContain("Folder missing");
    expect(container.textContent).not.toMatch(/workspace|Checkout status unknown/iu);
    await input('input[placeholder="Absolute path on this machine"]', "/scratch/research");
    await click("Add folder");
    await input(
      'input[placeholder="https://github.com/organization/repository.git"]',
      "git@github.com:example/research.git",
    );
    // The folder defaults to the repository's name inside the project folder.
    await click("Clone");
    expect(state.prepare).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Save changes to clone it.");
    await click("Save changes");
    expect(state.update).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          workspaceSettings: expect.objectContaining({
            expectedRevision: 7,
            environment: {
              additionalFolders: ["/scratch/shared", "/scratch/research"],
              repositories: [
                expect.objectContaining({ id: "repo-one" }),
                expect.objectContaining({
                  url: "git@github.com:example/research.git",
                  localPath: "/scratch/atlas/research",
                }),
              ],
            },
          }),
        }),
      }),
    );
  });
  // linux-mini's specweave project: the old project column is unset while the scoped
  // setting that General shows and launches read decides Use worktrees.
  const worktreesOff =
    "Use worktrees is off for this project, so threads work in the project folder.";
  it("keeps Environment quiet about worktrees when the scoped setting is on and the old column is unset", async () => {
    expect(project.defaultThreadEnvMode).toBeUndefined();
    await render("environment", true, { kind: "code" });
    expect(container.textContent).toContain("code · example/atlas");
    expect(container.textContent).not.toContain(worktreesOff);
  });
  it("says Use worktrees is off in Environment when the scoped setting is off", async () => {
    state.worktreesOn = false;
    await render("environment", true, { kind: "code" });
    expect(container.textContent).toContain(worktreesOff);
  });
  it("preserves environment edits on conflict and keeps unsaved preparation disabled", async () => {
    state.update.mockResolvedValueOnce({
      _tag: "Failure",
      error: new Error("Environment revision conflict"),
    });
    await render("environment");
    await input('input[placeholder="Absolute path on this machine"]', "/scratch/existing");
    await click("Add folder");
    await click("Clone again");
    expect(state.prepare).not.toHaveBeenCalled();
    await click("Save changes");
    expect(container.textContent).toContain("Environment revision conflict");
    await click("General");
    await click("Environment");
    expect(
      container.querySelector('[aria-label="Remove folder /scratch/existing"]'),
    ).not.toBeNull();
  });
  it("re-points a moved folder and the checkout inside it with Update path", async () => {
    const observed = state.environment;
    state.environment = {
      revision: 7,
      workspaceRoot: "/scratch/atlas",
      additionalFolders: [],
      repositories: [],
      problems: [
        {
          kind: "folder",
          path: "/scratch/shared",
          reason: "moved",
          message: "Approved folder /scratch/shared now leads to /scratch/renamed.",
          resolvedPath: "/scratch/renamed",
          updatePath: "/scratch/renamed",
        },
        {
          kind: "repository",
          path: "/scratch/shared/code",
          reason: "outside",
          message: "Repository checkout /scratch/shared/code is outside the project folder.",
          repositoryId: "repo-one",
        },
      ],
    } as unknown as typeof observed;
    try {
      await render("environment", true, {
        environment: {
          additionalFolders: ["/scratch/shared"],
          repositories: [
            {
              id: "repo-one",
              url: "https://github.com/example/atlas.git",
              localPath: "/scratch/shared/code",
            },
          ],
        },
      });
      expect(container.textContent).toContain("/scratch/shared now leads to /scratch/renamed");
      expect(container.textContent).toContain("/scratch/shared/code is outside");
      await press("Update folder /scratch/shared to /scratch/renamed");
      await click("Save changes");
      expect(state.update.mock.calls[0]![0].input.workspaceSettings.environment).toEqual({
        additionalFolders: ["/scratch/renamed"],
        repositories: [
          {
            id: "repo-one",
            url: "https://github.com/example/atlas.git",
            localPath: "/scratch/renamed/code",
          },
        ],
      });
    } finally {
      state.environment = observed;
    }
  });
  it("guards an unadded environment draft on close", async () => {
    await render("environment");
    await input('input[placeholder="Absolute path on this machine"]', "/scratch/unsaved");
    await click("General");
    await click("Close dialog");
    expect(state.close).not.toHaveBeenCalled();
  });
  it("clones only on explicit request with scoped revision and retry id", async () => {
    state.prepare.mockResolvedValueOnce({ _tag: "Failure", error: new Error("Host unavailable") });
    await render("environment");
    await click("Clone again");
    expect(state.prepare.mock.calls[0]![0]).toMatchObject({
      environmentId: "host",
      input: { projectId: "project", repositoryId: "repo-one", expectedRevision: 7, mode: "clone" },
    });
    expect(container.textContent).toContain("Host unavailable");
    await click("Clone again");
    expect(state.prepare.mock.calls[1]![0].input.commandId).toBe(
      state.prepare.mock.calls[0]![0].input.commandId,
    );
    expect(state.saved).toHaveBeenCalledOnce();
  });
  it("prepares explicitly and blocks duplicate clicks while a request is pending", async () => {
    let finish!: (result: unknown) => void;
    state.prepare.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render("environment");
    await click("Clone again");
    await click("Clone again");
    expect(state.prepare).toHaveBeenCalledOnce();
    expect(state.prepare.mock.calls[0]![0].input.mode).toBe("clone");
    await act(async () =>
      finish({ _tag: "Success", value: { ...state.environment, revision: 8 } }),
    );
  });
  it("does not mutate or prepare through a read-only connection", async () => {
    await render("environment", false);
    await click("Clone again");
    expect(state.prepare).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLInputElement>(
        'input[placeholder="Absolute path on this machine"]',
      )!.disabled,
    ).toBe(true);
  });
  it("saves host command configuration without launching it, then explicitly discovers and grants tools", async () => {
    const configured = {
      id: "connection",
      revision: 1,
      name: "Mail tools",
      command: "mail-mcp",
      args: ["--stdio"],
      envKeys: ["MAIL_PROFILE"],
      status: "configured",
      checkedAt: null,
      tools: [],
      allowedTools: [],
    };
    state.connectionSave.mockResolvedValue({ _tag: "Success", value: configured });
    state.connectionCheck.mockResolvedValue({
      _tag: "Success",
      value: {
        ...configured,
        revision: 2,
        status: "ready",
        checkedAt: "2026-10-09T00:00:00Z",
        tools: [{ name: "search_mail", description: "Search the host account", inputSchema: {} }],
      },
    });
    await render("environment");
    const byLabel = (label: string) =>
      [...container.querySelectorAll("label")]
        .find((node) => node.textContent?.startsWith(label))!
        .querySelector("input,textarea")!;
    const set = async (label: string, value: string) => {
      const el = byLabel(label) as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          "value",
        )!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await set("Connection name", "Mail tools");
    await set("Executable command", "mail-mcp");
    await set("Arguments", "--stdio");
    await set("Host environment variable names", "MAIL_PROFILE");
    expect(state.connectionCheck).not.toHaveBeenCalled();
    await click("Save connection");
    expect(state.connectionSave.mock.calls[0]![0]).toMatchObject({
      environmentId: "host",
      input: {
        projectId: "project",
        expectedRevision: null,
        config: {
          name: "Mail tools",
          command: "mail-mcp",
          args: ["--stdio"],
          envKeys: ["MAIL_PROFILE"],
        },
        allowedTools: [],
      },
    });
    expect(state.connectionCheck).not.toHaveBeenCalled();
    await click("Check and discover tools");
    expect(state.connectionCheck).toHaveBeenCalledWith({
      environmentId: "host",
      input: { projectId: "project", id: "connection", expectedRevision: 1 },
    });
    const tool = [...container.querySelectorAll<HTMLLabelElement>("label")]
      .find((el) => el.textContent?.includes("search_mail"))!
      .querySelector<HTMLInputElement>("input")!;
    await act(async () => tool.click());
    await click("Save connection");
    expect(state.connectionSave.mock.calls[1]![0].input).toMatchObject({
      expectedRevision: 2,
      allowedTools: ["search_mail"],
    });
  });
  it("rejects environment variable values and preserves a connection draft on close", async () => {
    await render("environment");
    const field = [...container.querySelectorAll("label")]
      .find((el) => el.textContent?.startsWith("Host environment variable names"))!
      .querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        field,
        "TOKEN=value",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("Enter environment variable names only");
    await click("Save connection");
    await click("Close dialog");
    expect(state.connectionSave).not.toHaveBeenCalled();
    expect(state.close).not.toHaveBeenCalled();
  });
  it("does not add a credential-bearing repository URL", async () => {
    await render("environment");
    await input(
      'input[placeholder="https://github.com/organization/repository.git"]',
      "https://secret@example.com/team/repo.git",
    );
    await click("Clone");
    expect(container.textContent).toContain("Use a credential-free HTTPS or SSH repository URL");
    expect(container.textContent).not.toContain("https://secret@example.com");
    expect(state.update).not.toHaveBeenCalled();
  });
  it("requires destination inspection before assigning a new preparation id after an unknown outcome", async () => {
    state.prepare.mockResolvedValueOnce({
      _tag: "Failure",
      error: Object.assign(new Error("Outcome unknown"), { code: "outcome_unknown" }),
    });
    await render("environment");
    await click("Clone again");
    const first = state.prepare.mock.calls[0]![0].input.commandId;
    expect(container.textContent).toContain("The previous clone may have changed files");
    await click("I inspected the destination; allow a new request");
    expect(state.prepare).toHaveBeenCalledOnce();
    await click("Clone again");
    expect(state.prepare.mock.calls[1]![0].input.commandId).not.toBe(first);
  });
  it("restores a revoked connection with no tool grants and requires a fresh explicit check", async () => {
    const configured = {
      id: "tools",
      revision: 1,
      name: "Documents",
      command: "document-mcp",
      args: [],
      envKeys: [],
      status: "configured",
      checkedAt: null,
      tools: [],
      allowedTools: [],
    };
    state.connectionSave.mockResolvedValue({ _tag: "Success", value: configured });
    state.connectionRevoke.mockResolvedValue({
      _tag: "Success",
      value: { ...configured, revision: 2, status: "revoked" },
    });
    await render("environment");
    await setLabel("Connection name", "Documents");
    await setLabel("Executable command", "document-mcp");
    await click("Save connection");
    await click("Revoke connection");
    await click("Check and discover tools");
    expect(state.connectionCheck).not.toHaveBeenCalled();
    await click("Restore configuration");
    expect(state.connectionSave.mock.calls[1]![0].input).toMatchObject({
      id: "tools",
      expectedRevision: 2,
      allowedTools: [],
    });
    expect(state.connectionCheck).not.toHaveBeenCalled();
  });
  it("preserves a connection draft across tabs and blocks deletion while it is unsaved", async () => {
    await render("environment", true, { kind: "code" });
    await setLabel("Connection name", "Draft documents");
    await click("General");
    await input('input[aria-label="Confirm project deletion"]', "Atlas");
    await click("Delete project and threads");
    expect(state.remove).not.toHaveBeenCalled();
    await click("Environment");
    expect(
      [...container.querySelectorAll("label")]
        .find((el) => el.textContent?.startsWith("Connection name"))!
        .querySelector("input")!.value,
    ).toBe("Draft documents");
  });
  it.each(["paused", "archived"] as const)(
    "blocks repository and connection execution for %s projects while preserving save and revoke",
    async (flag) => {
      const configured = {
        id: "tools",
        revision: 1,
        name: "Documents",
        command: "document-mcp",
        args: [],
        envKeys: [],
        status: "configured",
        checkedAt: null,
        tools: [],
        allowedTools: [],
      };
      state.connectionSave.mockResolvedValue({ _tag: "Success", value: configured });
      state.connectionRevoke.mockResolvedValue({
        _tag: "Success",
        value: { ...configured, revision: 2, status: "revoked" },
      });
      await render("environment", true, { [flag]: true });
      await click("Clone again");
      expect(state.prepare).not.toHaveBeenCalled();
      expect(container.textContent).toContain("Resume or restore this project before cloning");
      await setLabel("Connection name", "Documents");
      await setLabel("Executable command", "document-mcp");
      await click("Save connection");
      expect(state.connectionSave).toHaveBeenCalledOnce();
      await click("Check and discover tools");
      expect(state.connectionCheck).not.toHaveBeenCalled();
      await click("Revoke connection");
      expect(state.connectionRevoke).toHaveBeenCalledOnce();
    },
  );
  it.each(["environment", "connection"] as const)(
    "prevents checkout settings navigation with an unsaved %s draft",
    async (kind) => {
      await render("environment");
      const manage = () =>
        [...container.querySelectorAll("a,button")].find(
          (el) => el.textContent === "Manage thread worktrees",
        )!;
      expect(manage().tagName).toBe("A");
      if (kind === "environment")
        await input('input[placeholder="Absolute path on this machine"]', "/scratch/not-yet-added");
      else await setLabel("Connection name", "Unsaved tools");
      expect(manage().tagName).toBe("BUTTON");
      expect((manage() as HTMLButtonElement).disabled).toBe(true);
      expect(container.textContent).toContain(
        "Save or discard your drafts and finish pending operations",
      );
      await click("General");
      await click("Environment");
      expect(manage().tagName).toBe("BUTTON");
      expect(state.close).not.toHaveBeenCalled();
    },
  );
  it("prevents checkout settings navigation while repository preparation is in flight", async () => {
    let finish!: (result: unknown) => void;
    state.prepare.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render("environment");
    await click("Clone again");
    const manage = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (el) => el.textContent === "Manage thread worktrees",
    )!;
    expect(manage.disabled).toBe(true);
    expect(
      [...container.querySelectorAll("a")].some((el) =>
        el.textContent?.includes("Manage thread worktrees"),
      ),
    ).toBe(false);
    await act(async () =>
      finish({ _tag: "Success", value: { ...state.environment, revision: 8 } }),
    );
    expect(
      [...container.querySelectorAll("a")].some((el) =>
        el.textContent?.includes("Manage thread worktrees"),
      ),
    ).toBe(true);
  });
});

it("keeps the header focused on identity and folder management in Environment", async () => {
  await render("environment", true, { kind: "code" });
  const heading = container.querySelector(".project-settings-heading")!;
  expect(heading.querySelector("p")?.textContent).toBe(project.title);
  expect(heading.querySelector("details")).toBeNull();
  expect(heading.textContent).not.toContain(project.workspaceRoot);
  const environmentTab = [...container.querySelectorAll("[hidden]")].find((el) =>
    el.textContent?.includes("Where it runs"),
  );
  expect(environmentTab).toBeUndefined();
  expect(container.textContent).toContain("Where it runs");
});

it("keeps folder removal reversible and saves only the remaining environment draft", async () => {
  await render("environment", true, { kind: "code" });
  const removeEntries = async () => {
    for (const label of ["Remove folder /scratch/shared", "Remove code from project"]) {
      await act(async () =>
        container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click(),
      );
    }
  };
  await removeEntries();
  expect(container.textContent).toContain("No other folder is allowed.");
  expect(state.update).not.toHaveBeenCalled();
  await click("Discard");
  expect(container.querySelector('[aria-label="Remove folder /scratch/shared"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Remove code from project"]')).not.toBeNull();
  await removeEntries();
  await click("Save changes");
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({
        workspaceSettings: expect.objectContaining({
          expectedRevision: 7,
          environment: { additionalFolders: [], repositories: [] },
        }),
      }),
    }),
  );
});

it("preserves an edited instruction and recovery choice when closing is canceled", async () => {
  await render();
  await act(async () =>
    container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(),
  );
  await click("Memory");
  await input('textarea[aria-label="Project instructions"]', "Keep the exact project folder.");
  await click("Close dialog");
  await click("Keep editing");
  expect(state.close).not.toHaveBeenCalled();
  expect(
    container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Project instructions"]')!
      .value,
  ).toBe("Keep the exact project folder.");
  await click("Save changes");
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({
        workspaceSettings: expect.objectContaining({
          instructions: "Keep the exact project folder.",
          autoResume: false,
        }),
      }),
    }),
  );
});

it.each([
  ["Pause", "paused"],
  ["Archive", "archived"],
] as const)("keeps %s scoped to this project and saved revision", async (label, key) => {
  await render();
  await click(label);
  expect(state.update).toHaveBeenCalledWith({
    environmentId: "host",
    input: { projectId: "project", workspaceSettings: { expectedRevision: 7, [key]: true } },
  });
  expect(state.saved).toHaveBeenCalledOnce();
  expect(state.remove).not.toHaveBeenCalled();
});

describe("canonical project name in workspace settings", () => {
  function bindName(state: "active" | "transferred") {
    Object.assign(project, {
      workspaceSettings: {
        logicalProject: { id: "easychamp", title: "EasyChamp", coordinatorId: "one", members: [] },
        coordinatorBinding: { epoch: 1, state },
      },
    });
  }
  it("displays and discards to the canonical name while deletion still requires the physical project name", async () => {
    bindName("active");
    await render("general", true, { kind: "code" });
    expect(container.querySelector<HTMLInputElement>("#project-settings-name")?.value).toBe(
      "EasyChamp",
    );
    expect(container.querySelector(".project-settings-heading p")?.textContent).toBe("EasyChamp");
    expect(container.textContent).toContain("Type Atlas to confirm");
    await input("#project-settings-name", "Changed draft");
    await click("Discard");
    expect(container.querySelector<HTMLInputElement>("#project-settings-name")?.value).toBe(
      "EasyChamp",
    );
    await input('[aria-label="Confirm project deletion"]', "EasyChamp");
    const deletion = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Delete project and threads",
    )!;
    expect(deletion.disabled).toBe(true);
    await input('[aria-label="Confirm project deletion"]', "Atlas");
    await click("Delete project and threads");
    expect(state.remove).toHaveBeenCalledWith({
      environmentId: "host",
      input: { projectId: "project", force: true, confirmationTitle: "Atlas" },
    });
  });
  it("shows Persi in both danger-zone prompts and confirms topic deletion with the stored title", async () => {
    Object.assign(project, { title: "Percy", workspaceSettings: { kind: "personal" } });
    await render();
    expect(container.textContent?.match(/Type Persi to confirm/g)).toHaveLength(2);
    const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Delete 3 topics",
    )!;
    await input('[aria-label="Confirm deleting all topics"]', "Percy");
    expect(button.disabled).toBe(true);
    await input('[aria-label="Confirm deleting all topics"]', "Persi");
    expect(button.disabled).toBe(false);
    await click("Delete 3 topics");
    expect(state.threadsDelete).toHaveBeenCalledWith({
      environmentId: "host",
      input: {
        projectId: "project",
        commandId: expect.stringMatching(/^delete-threads:/),
        confirmationTitle: "Percy",
      },
    });
  });

  it("rejects a predecessor name edit and keeps its draft without reporting success", async () => {
    bindName("transferred");
    await render("general", true, { kind: "code" });
    await input("#project-settings-name", "New EasyChamp");
    await click("Save changes");
    expect(container.textContent).toContain("Open the active coordinator to rename this project");
    expect(state.update).not.toHaveBeenCalled();
    expect(state.saved).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLInputElement>("#project-settings-name")?.value).toBe(
      "New EasyChamp",
    );
  });
  it("does not rename a physical predecessor implicitly when saving its other settings", async () => {
    bindName("transferred");
    await render();
    await setLabel("Goal", "Preserved source goal");
    await click("Save changes");
    expect(state.update).toHaveBeenCalledOnce();
    expect(state.update.mock.calls[0]?.[0].input).not.toHaveProperty("title");
    expect(state.update.mock.calls[0]?.[0].input.workspaceSettings.goal).toBe(
      "Preserved source goal",
    );
  });
});

describe("rename from a double click on the sidebar row", () => {
  async function pressEnter() {
    const name = container.querySelector<HTMLInputElement>("#project-settings-name")!;
    await act(async () => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  }
  it("starts on the selected name, saves it on Enter and closes", async () => {
    await render("general", true, {}, null, true);
    const name = container.querySelector<HTMLInputElement>("#project-settings-name")!;
    expect(state.initialFocus?.current).toBe(name);
    await act(async () => name.focus());
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, "Atlas".length]);
    await input("#project-settings-name", "Atlas renamed");
    await pressEnter();
    expect(state.update.mock.calls[0]![0].input).toMatchObject({ title: "Atlas renamed" });
    expect(state.saved).toHaveBeenCalledOnce();
    expect(state.close).toHaveBeenCalledOnce();
  });
  it("stays open with the draft when the rename fails, and Enter does nothing unchanged", async () => {
    await render("general", true, {}, null, true);
    await pressEnter();
    expect(state.update).not.toHaveBeenCalled();
    state.update.mockResolvedValueOnce({ _tag: "Failure", error: new Error("Rejected") });
    await input("#project-settings-name", "Atlas renamed");
    await pressEnter();
    expect(container.textContent).toContain("Rejected");
    expect(state.close).not.toHaveBeenCalled();
  });
  it("keeps the settings button's behavior: no name focus and no Enter save", async () => {
    await render("general");
    expect(state.initialFocus).toBeNull();
    await input("#project-settings-name", "Atlas renamed");
    await pressEnter();
    expect(state.update).not.toHaveBeenCalled();
  });
  describe("repository entries", () => {
    const saveButton = () =>
      [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Save changes",
      )!;

    it("has no checkout fields or URL editing: a repository is listed or cloned", async () => {
      await render("environment");
      for (const gone of [
        "Checkout path",
        "Edit URL",
        "Match existing checkout",
        "Prepare checkout",
      ])
        expect(container.textContent).not.toContain(gone);
      expect(container.querySelector('input[aria-label^="Checkout path"]')).toBeNull();
      expect(container.textContent).toContain("Other folders agents can use");
      expect(container.textContent).not.toContain("Import SpecWeave");
    });

    it("names the folder of a new clone and refuses one that cannot hold it", async () => {
      await render("environment");
      await input(
        'input[placeholder="https://github.com/organization/repository.git"]',
        "https://github.com/example/tool.git",
      );
      const folder = () =>
        container.querySelector<HTMLInputElement>(
          'input[placeholder="repositories/organization/repository"]',
        )!;
      expect(folder().value).toBe("tool");
      await input('input[placeholder="repositories/organization/repository"]', "~/tool");
      expect(container.textContent).toContain("~ is not expanded");
      await input(
        'input[placeholder="repositories/organization/repository"]',
        "/scratch/shared/tool",
      );
      await click("It is already checked out there");
      await click("Save changes");
      expect(
        state.update.mock.calls.at(-1)![0].input.workspaceSettings.environment.repositories.at(-1),
      ).toMatchObject({
        url: "https://github.com/example/tool.git",
        localPath: "/scratch/shared/tool",
      });
    });

    it("marks an allowed folder that is inside the project folder", async () => {
      await render("environment", true, {
        environment: { additionalFolders: ["/scratch/atlas/code"], repositories: [] },
      });
      expect(container.querySelector("[data-inside-project]")?.textContent).toBe(
        "Already inside the project folder, so this entry does nothing.",
      );
    });

    it("shows a rejected save beside the repository list", async () => {
      const message =
        "Repository checkout /scratch/elsewhere is outside the project folder and its approved folders.";
      state.update.mockResolvedValueOnce({
        _tag: "Failure",
        error: Object.assign(new Error(message), {
          entry: { kind: "repository", path: "/scratch/elsewhere", repositoryId: "repo-one" },
        }),
      });
      await render("environment");
      await press("Remove folder /scratch/shared");
      await click("Save changes");
      const entry = container.querySelector('[data-entry-key="repository:repo-one"]')!;
      expect(entry.textContent).toContain(message);
      expect(container.querySelector(".project-settings-footer")?.textContent).not.toContain(
        message,
      );
      expect(saveButton()).toBeDefined();
    });

    it("tells an older server's user to update, and lists what is saved", async () => {
      const observed = state.environment;
      const { found: _found, ...older } = observed;
      state.environment = older as typeof observed;
      try {
        await render("environment");
        expect(container.querySelector("[data-older-server]")?.textContent).toContain(
          "to find the repositories in this folder.",
        );
        expect(container.textContent).toContain("https://github.com/example/atlas.git");
        expect(container.querySelector("[data-repository-list]")).toBeNull();
      } finally {
        state.environment = observed;
      }
    });
  });
});
