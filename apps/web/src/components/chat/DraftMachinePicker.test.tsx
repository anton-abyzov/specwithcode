// @vitest-environment jsdom
vi.mock("~/hooks/useProjectCoordinatorHandoff", () => ({
  useProjectCoordinatorHandoff: () => runtime.coordinator,
}));
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { scopeProjectRef } from "@specweave-studio/client-runtime/environment";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";

const runtime = vi.hoisted(() => ({
  legacy: true,
  coordinator: vi.fn(),
  environments: [] as any[],
  projects: [] as any[],
  permitted: new Set<string>(),
  scratch: vi.fn(),
  retry: vi.fn(),
  nicknames: new Map<string, string>(),
  colors: new Map<string, string>(),
  dialogs: {} as Record<string, any>,
  noScratch: new Set<string>(),
}));
vi.mock("~/studio/machineNickname", () => ({
  useMachineNicknames: () => (id: string, label?: string | null) =>
    runtime.nicknames.get(id) ?? label ?? "Machine",
}));
vi.mock("../../studio/machineIdentity", () => ({
  machineColorProps: (identity: { color: string } | null) =>
    identity ? { "data-machine-color": identity.color } : {},
  useMachineIdentity: (id: string | null) =>
    id === null
      ? null
      : {
          environmentId: id,
          name: runtime.nicknames.get(id) ?? "Machine",
          color: runtime.colors.get(id) ?? "slate",
          icon: "laptop",
        },
}));
vi.mock("./AddToMachineDialog", () => ({
  AddToMachineDialog: (props: any) => {
    runtime.dialogs.add = props;
    return <div data-add-dialog={props.destinationEnvironmentId} />;
  },
}));
vi.mock("./DraftFolderCopy", () => ({
  DraftFolderCopy: (props: any) => {
    runtime.dialogs.copy = props;
    return <div data-copy-review={props.machine} />;
  },
}));
vi.mock("../studio/ProjectLinkDialog", () => ({
  ProjectLinkDialog: (props: any) => {
    runtime.dialogs.link = props;
    return <div data-link-dialog={props.initialCandidate.projectId} />;
  },
}));
vi.mock("../settings/RenameMachineDialog", () => ({
  RenameMachineDialog: (props: any) => {
    runtime.dialogs.rename = props;
    return props.open ? <div data-rename-dialog={props.environmentId} /> : null;
  },
}));
vi.mock("~/connection/catalog", () => ({ environmentCatalog: { retryNow: "retryNow" } }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => runtime.retry }));
vi.mock("~/state/environments", () => ({
  useEnvironments: () => ({ environments: runtime.environments }),
}));
vi.mock("~/state/entities", () => ({ useProjects: () => runtime.projects }));
vi.mock("~/state/session", () => ({
  useEnvironmentsWithScope: () => runtime.permitted,
  readEnvironmentScope: (id: string) => runtime.permitted.has(id),
}));
vi.mock("~/hooks/useSettings", () => ({
  useLegacySidebarEnabled: () => runtime.legacy,
  useAideEnabled: () => true,
  useClientSettings: () => ({ mode: "directory", overrides: {} }),
}));
vi.mock("~/logicalProject", () => ({
  selectProjectGroupingSettings: () => ({}),
  deriveLogicalProjectKeyFromSettings: (project: { workspaceRoot: string }) =>
    project.workspaceRoot,
}));
vi.mock("~/hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    openScratchProject: runtime.scratch,
    scratchWorkspaceRootFor: (id: string) =>
      !runtime.noScratch.has(id) &&
      runtime.environments.find(
        (item) => item.environmentId === id && item.connection.phase === "connected",
      )
        ? `/scratch/${id}`
        : null,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...props }: any) => <a href={to} {...props} />,
}));
import { DraftMachinePicker } from "./DraftMachinePicker";

const m4 = EnvironmentId.make("m4"),
  m1 = EnvironmentId.make("m1"),
  m3 = EnvironmentId.make("m3");
const projectId = ProjectId.make("m4-data"),
  draftId = DraftId.make("picker-draft");
let root: Root | undefined;
let container: HTMLDivElement;
const sendInFlightRef = { current: false };
const onPendingChange = vi.fn();
function props() {
  return { draftId, disabled: false, sendInFlightRef, onPendingChange };
}
async function render() {
  container = document.createElement("div");
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<DraftMachinePicker {...props()} />);
  });
}
function button(label: string) {
  const element = [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(
    (node) => node.textContent?.includes(label),
  );
  if (!element) throw new Error(`Missing control ${label}: ${document.body.textContent}`);
  return element;
}
async function click(label: string) {
  await act(async () => {
    button(label).click();
  });
}
async function open() {
  await click("Run onM4");
}
/** Machines without the draft's project are one step away, under the other-project view. */
async function openOther() {
  await open();
  await click("Another project or no project");
}
beforeEach(() => {
  runtime.legacy = true;
  runtime.coordinator.mockReset().mockResolvedValue(true);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  useComposerDraftStore
    .getState()
    .setLogicalProjectDraftThreadId("/m4/data", scopeProjectRef(m4, projectId), draftId, {});
  useComposerDraftStore.getState().setPrompt(draftId, "Do not lose this draft");
  runtime.environments = [m4, m1, m3].map((id) => ({
    environmentId: id,
    label: id.toUpperCase(),
    connection: { phase: "connected" },
  }));
  runtime.projects = [{ id: projectId, environmentId: m4, title: "m4", workspaceRoot: "/m4/data" }];
  runtime.permitted = new Set([m4, m1, m3]);
  runtime.scratch.mockReset();
  runtime.retry.mockReset().mockResolvedValue({ _tag: "Success" });
  runtime.nicknames = new Map();
  runtime.colors = new Map();
  runtime.dialogs = {};
  runtime.noScratch = new Set();
  onPendingChange.mockClear();
  sendInFlightRef.current = false;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  container?.remove();
});

it("keeps a chat a chat on another machine, without asking for a project", async () => {
  const chatProject = ProjectId.make("scratch-m4");
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  useComposerDraftStore
    .getState()
    .setLogicalProjectDraftThreadId("/scratch/m4", scopeProjectRef(m4, chatProject), draftId, {});
  runtime.projects = [
    { id: chatProject, environmentId: m4, title: "No project", workspaceRoot: "/scratch/m4" },
    { id: projectId, environmentId: m1, title: "data", workspaceRoot: "/m1/data" },
  ];
  runtime.scratch.mockResolvedValue({
    id: ProjectId.make("scratch-m1"),
    environmentId: m1,
    title: "No project",
    workspaceRoot: "/scratch/m1",
  });
  await render();
  await open();
  await click("M1Connected");
  expect(runtime.scratch).toHaveBeenCalledExactlyOnceWith(m1, "Could not switch machine");
  expect(document.body.textContent).not.toContain("Project on");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    environmentId: m1,
    projectId: ProjectId.make("scratch-m1"),
    envMode: "local",
    worktreePath: null,
  });
  expect(runtime.coordinator).not.toHaveBeenCalled();
});

it("never offers projects to a chat when the other machine cannot hold chats", async () => {
  const chatProject = ProjectId.make("scratch-m4");
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  useComposerDraftStore
    .getState()
    .setLogicalProjectDraftThreadId("/scratch/m4", scopeProjectRef(m4, chatProject), draftId, {});
  runtime.projects = [
    { id: chatProject, environmentId: m4, title: "No project", workspaceRoot: "/scratch/m4" },
    { id: projectId, environmentId: m1, title: "data", workspaceRoot: "/m1/data" },
  ];
  runtime.noScratch = new Set([m1]);
  await render();
  await open();
  await click("M1Connected");
  expect(runtime.scratch).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("Project on");
  expect(document.body.textContent).toContain("M1 cannot hold a chat without a project right now.");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
  expect(runtime.coordinator).not.toHaveBeenCalled();
});

it("requires an explicit No project choice when the destination lacks a matching project", async () => {
  useComposerDraftStore.getState().setDraftThreadContext(draftId, {
    envMode: "worktree",
    branch: "m4-only",
    worktreePath: "/m4/worktree",
    startFromOrigin: true,
  });
  runtime.scratch.mockResolvedValue({
    id: ProjectId.make("scratch-m1"),
    environmentId: m1,
    title: "Scratch",
    workspaceRoot: "/scratch/m1",
  });
  await render();
  await openOther();
  await click("M1Connected");
  expect(runtime.scratch).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
  await click("No project");
  expect(runtime.scratch).toHaveBeenCalledExactlyOnceWith(m1, "Could not switch machine");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    environmentId: m1,
    environmentSelection: "manual",
    loadBalancedEnvironmentId: null,
    envMode: "local",
    branch: null,
    worktreePath: null,
    startFromOrigin: false,
  });
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt).toBe(
    "Do not lose this draft",
  );
});

it("allows choosing a saved destination project without creating Scratch", async () => {
  const destination = {
    id: ProjectId.make("m1-project"),
    environmentId: m1,
    title: "Worker project",
    workspaceRoot: "/m1/other",
  };
  runtime.projects.push(destination);
  await render();
  await openOther();
  await click("M1Connected");
  await click("Worker project");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    environmentId: m1,
    projectId: destination.id,
  });
  expect(runtime.scratch).not.toHaveBeenCalled();
});

it("keeps the matching logical project when explicitly choosing another machine", async () => {
  const destination = {
    id: ProjectId.make("matching-m1"),
    environmentId: m1,
    title: "Matching project",
    workspaceRoot: "/m4/data",
  };
  runtime.projects.push(destination);
  await render();
  await open();
  await click("M1Connected");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    environmentId: m1,
    projectId: destination.id,
    environmentSelection: "manual",
  });
  expect(runtime.scratch).not.toHaveBeenCalled();
});

it("disables destination choices if the permission is revoked while the menu is open", async () => {
  await render();
  await openOther();
  await click("M1Connected");
  runtime.permitted = new Set([m4]);
  await act(async () => {
    root!.render(<DraftMachinePicker {...props()} />);
  });
  expect(button("No project").hasAttribute("data-disabled")).toBe(true);
  expect(document.querySelector('[role="status"]')?.textContent).toMatch(/Permission/);
  expect(runtime.scratch).not.toHaveBeenCalled();
});

it("refuses an already-started send even before the disabled prop updates", async () => {
  await render();
  await openOther();
  await click("M1Connected");
  sendInFlightRef.current = true;
  await click("No project");
  expect(runtime.scratch).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
});

it("does not select Auto during a send before the disabled prop updates", async () => {
  await render();
  const onAutoEnvironment = vi.fn();
  await act(async () =>
    root!.render(<DraftMachinePicker {...props()} onAutoEnvironment={onAutoEnvironment} />),
  );
  await open();
  sendInFlightRef.current = true;
  await click("Auto balance matching projects");
  expect(onAutoEnvironment).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentSelection).not.toBe(
    "auto",
  );
});

it("rechecks current machine-bound content before Auto despite a stale open menu", async () => {
  await render();
  const onAutoEnvironment = vi.fn();
  await act(async () =>
    root!.render(<DraftMachinePicker {...props()} onAutoEnvironment={onAutoEnvironment} />),
  );
  await open();
  await act(async () => {
    useComposerDraftStore.getState().addFiles(draftId, [
      {
        type: "file",
        id: "late",
        file: null,
        name: "late.txt",
        mimeType: "text/plain",
        sizeBytes: 4,
        uploadedAttachmentId: "source-upload",
        uploadEnvironmentId: m4,
      },
    ]);
    button("Auto balance matching projects").click();
  });
  expect(onAutoEnvironment).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.files).toHaveLength(1);
});

it("links machines that need the user to Settings instead of disabling them", async () => {
  runtime.environments[1].connection.phase = "available";
  runtime.permitted.delete(m3);
  await render();
  await openOther();
  const m1Fix = button("M1Not connected");
  expect(m1Fix.getAttribute("href")).toBe("/settings/connections");
  expect(m1Fix.getAttribute("aria-label")).toBe("Fix M1: Not connected");
  const m3Fix = button("M3Permission to operate threads required");
  expect(m3Fix.getAttribute("href")).toBe("/settings/connections");
  expect(m3Fix.textContent).toContain("Fix");
});

it("explains attachment blocking and leaves the draft untouched", async () => {
  useComposerDraftStore.getState().addFiles(draftId, [
    {
      type: "file",
      id: "file",
      file: null,
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
      uploadedAttachmentId: "source-upload",
      uploadEnvironmentId: m4,
    },
  ]);
  const before = useComposerDraftStore.getState().getComposerDraft(draftId);
  await render();
  await openOther();
  await click("M1Connected");
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/Remove attachments/);
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)).toBe(before);
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
  expect(runtime.scratch).not.toHaveBeenCalled();
});

it("cancels a delayed Scratch retarget when the picker unmounts", async () => {
  let finish!: (project: any) => void;
  runtime.scratch.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await render();
  await openOther();
  await click("M1Connected");
  await click("No project");
  await act(async () => {
    root!.unmount();
  });
  root = undefined;
  await act(async () => {
    finish({ id: ProjectId.make("scratch-m1"), environmentId: m1, workspaceRoot: "/scratch/m1" });
  });
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
  expect(onPendingChange).toHaveBeenLastCalledWith(false);
});

it("hides automated destination projects and the machine's No project folder", async () => {
  runtime.projects.push(
    {
      id: ProjectId.make("check-m1"),
      environmentId: m1,
      title: "Acceptance check",
      workspaceRoot: "/m1/check",
      workspaceSettings: { origin: "automated" },
    },
    {
      id: ProjectId.make("run-m1"),
      environmentId: m1,
      title: "Verification run",
      workspaceRoot: "/m1/verification/run-1",
    },
    {
      id: ProjectId.make("scratch-m1"),
      environmentId: m1,
      title: "Scratch folder",
      workspaceRoot: "/scratch/m1",
    },
    {
      id: ProjectId.make("active-m1"),
      environmentId: m1,
      title: "Active project",
      workspaceRoot: "/m1/active",
    },
  );
  await render();
  await openOther();
  await click("M1Connected");
  expect(document.body.textContent).toContain("Active project");
  expect(document.body.textContent).not.toContain("Acceptance check");
  expect(document.body.textContent).not.toContain("Verification run");
  expect(document.body.textContent).not.toContain("Scratch folder");
});

it("skips an archived logical match and selects its active sibling", async () => {
  runtime.projects.push(
    {
      id: ProjectId.make("archived-match"),
      environmentId: m1,
      title: "Archived match",
      workspaceRoot: "/m4/data",
      workspaceSettings: { archived: true },
    },
    {
      id: ProjectId.make("active-match"),
      environmentId: m1,
      title: "Active match",
      workspaceRoot: "/m4/data",
    },
  );
  await render();
  await open();
  await click("M1Connected");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.projectId).toBe("active-match");
});

it("refuses a project archived after selection starts and preserves the prompt", async () => {
  const project = {
    id: ProjectId.make("archive-during-select"),
    environmentId: m1,
    title: "Destination",
    workspaceRoot: "/m1/destination",
    workspaceSettings: { archived: false },
  };
  runtime.projects.push(project);
  await render();
  await openOther();
  await click("M1Connected");
  await act(async () => {
    button("Destination").click();
    project.workspaceSettings.archived = true;
  });
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt).toBe(
    "Do not lose this draft",
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/archived/i);
});

it.each(["resolved", "catalog"])(
  "rejects archived Scratch from the %s after resolution",
  async (source) => {
    let finish!: (project: any) => void;
    runtime.scratch.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    await openOther();
    await click("M1Connected");
    await click("No project");
    const scratch = {
      id: ProjectId.make("scratch-m1"),
      environmentId: m1,
      workspaceRoot: "/scratch/m1",
      workspaceSettings: { archived: source === "resolved" },
    };
    if (source === "catalog")
      runtime.projects.push({ ...scratch, workspaceSettings: { archived: true } });
    await act(async () => finish(scratch));
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
    expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt).toBe(
      "Do not lose this draft",
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/archived/i);
  },
);

it("opens the coordinator for a modern named project and preserves the independent draft", async () => {
  runtime.legacy = false;
  runtime.projects.push({
    id: ProjectId.make("named-m1"),
    environmentId: m1,
    title: "Named project",
    workspaceRoot: "/named",
  });
  const before = useComposerDraftStore.getState().getDraftSession(draftId);
  await render();
  await openOther();
  await click("M1Connected");
  await click("Named project");
  expect(runtime.coordinator).toHaveBeenCalledWith(scopeProjectRef(m1, ProjectId.make("named-m1")));
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toBe(before);
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt).toBe(
    "Do not lose this draft",
  );
});

it("says why a machine is unreachable and retries it instead of selecting it", async () => {
  runtime.environments[1] = {
    environmentId: m1,
    label: "M1",
    connection: { phase: "reconnecting", error: "M1 could not establish a WebSocket connection." },
  };
  runtime.environments[2] = {
    environmentId: m3,
    label: "M3",
    connection: { phase: "connecting", error: null },
  };
  await render();
  await openOther();
  const m1Row = button("M1Not answering");
  expect(m1Row.textContent).toContain("M1 could not establish a WebSocket connection.");
  expect(m1Row.textContent).toContain("Retry");
  expect(m1Row.hasAttribute("data-disabled")).toBe(false);
  expect(button("M3Connecting…").hasAttribute("data-disabled")).toBe(true);
  await click("M1Not answering");
  expect(runtime.retry).toHaveBeenCalledExactlyOnceWith(m1);
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
  expect(runtime.scratch).not.toHaveBeenCalled();
});

it("lists only machines with the project and offers the rest under Add to another machine…", async () => {
  // A Git remote to clone from; without one, Add copies the folder (next test).
  runtime.projects[0].repositoryIdentity = {
    canonicalKey: "github.com/acme/data",
    locator: { kind: "remote" },
  };
  runtime.projects.push({
    id: ProjectId.make("same-m1"),
    environmentId: m1,
    title: "m4",
    workspaceRoot: "/m4/data",
  });
  await render();
  await open();
  expect(document.body.textContent).toContain("Machines with m4");
  expect(button("M1Connected")).toBeTruthy();
  expect(document.body.textContent).not.toContain("M3Connected");
  await click("Add to another machine…");
  expect(document.body.textContent).toContain("Add m4 to");
  expect(document.body.textContent).not.toContain("M1");
  await click("M3Clone it there");
  expect(document.querySelector("[data-add-dialog]")?.getAttribute("data-add-dialog")).toBe(m3);
  expect(runtime.dialogs.add.source.id).toBe(projectId);
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);

  const added = {
    id: ProjectId.make("added-m3"),
    environmentId: m3,
    title: "m4",
    workspaceRoot: "/m3/data",
  };
  runtime.projects.push(added);
  await act(async () => runtime.dialogs.add.onAdded({ environmentId: m3, projectId: added.id }));
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    environmentId: m3,
    projectId: added.id,
  });
  expect(document.querySelector("[data-add-dialog]")).toBeNull();
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt).toBe(
    "Do not lose this draft",
  );
});

it("opens the folder copy review for a project with no Git remote, never a clone", async () => {
  await render();
  await open();
  await click("Add to another machine…");
  expect(button("M3").textContent).toContain("Copy its folder there");
  expect(button("M3").textContent).not.toContain("Clone it there");
  await click("M3Copy its folder there");
  expect(document.querySelector("[data-copy-review]")?.getAttribute("data-copy-review")).toBe(m3);
  expect(runtime.dialogs.copy.project.id).toBe(projectId);
  expect(document.querySelector("[data-add-dialog]")).toBeNull();
  // Closing the review leaves the draft where it was.
  await act(async () => runtime.dialogs.copy.onClose());
  expect(document.querySelector("[data-copy-review]")).toBeNull();
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(m4);
});

it("offers Link, never Clone, when the machine has an unlinked checkout of the same remote", async () => {
  // A copy matches by repository and place in it: both checkouts sit at their repository root.
  const identity = { canonicalKey: "github.com/acme/data", locator: { kind: "remote" } };
  runtime.projects[0].repositoryIdentity = { ...identity, rootPath: "/m4/data" };
  runtime.projects.push(
    {
      id: ProjectId.make("same-name-m3"),
      environmentId: m3,
      title: "m4",
      workspaceRoot: "/m3/elsewhere",
    },
    {
      id: ProjectId.make("copy-m1"),
      environmentId: m1,
      title: "data checkout",
      workspaceRoot: "/m1/code/data",
      repositoryIdentity: { ...identity, rootPath: "/m1/code/data" },
    },
  );
  await render();
  await open();
  await click("Add to another machine…");
  // The M3 project shares only a title; a name is never proof of the same repository.
  expect(button("M3").textContent).toContain("Clone it there");
  await click("M1Has a copy at /m1/code/dataLink");
  expect(document.querySelector("[data-link-dialog]")?.getAttribute("data-link-dialog")).toBe(
    "copy-m1",
  );
  expect(runtime.dialogs.link.project.id).toBe(projectId);
  expect(runtime.dialogs.link.initialCandidate).toEqual({
    environmentId: m1,
    projectId: "copy-m1",
  });
  expect(document.querySelector("[data-add-dialog]")).toBeNull();
});

