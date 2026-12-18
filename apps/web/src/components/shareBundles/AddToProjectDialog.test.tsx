// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
const environmentId = EnvironmentId.make("local");
vi.mock("../../studio/shareBundles", () => ({ shareBundles: calls }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: (c: unknown) => c }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
let root = createRoot(host);
async function render(node: ReactNode) {
  await act(async () => root.render(node));
}
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text);
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
afterEach(() => {
  act(() => root.unmount());
  root = createRoot(host);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
vi.mock("../ui/dialog", () => {
  const part = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: part,
    DialogHeader: part,
    DialogPanel: part,
    DialogTitle: part,
    DialogPopup: part,
    DialogFooter: part,
  };
});
import type { ShareBundleDetail } from "@specweave-studio/contracts";
import { AddToProjectDialog } from "./AddToProjectDialog";
import { useProjectCoordinatorDraft } from "../../studio/projectCoordinatorDraft";
const calls = vi.hoisted(() => ({
  addToProject: vi.fn(),
  start: vi.fn(),
  setPrompt: vi.fn(),
  navigate: vi.fn(),
  update: vi.fn(),
  legacy: false,
  draft: vi.fn(),
  projects: [
    { id: "p", environmentId: "local", title: "Here", workspaceRoot: "/course" },
  ] as Array<{
    id: string;
    environmentId: string;
    title: string;
    workspaceRoot: string | null;
    workspaceSettings?: Record<string, unknown>;
  }>,
  configs: new Map([["local", { scratchWorkspaceRoot: "/projects/unassigned" }]]),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => calls.projects,
  readProjects: () => calls.projects,
  useServerConfigs: () => calls.configs,
}));
vi.mock("../../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => calls.start }));
vi.mock("../../hooks/useSettings", () => ({
  useLegacySidebarEnabled: () => calls.legacy,
  useClientSettings: () => ({
    sidebarProjectGroupingMode: "separate",
    sidebarProjectGroupingOverrides: {},
  }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => calls.configs }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ navigate: calls.navigate }) }));
vi.mock("../../state/projects", () => ({ projectEnvironment: { update: calls.update } }));
vi.mock("../../state/server", () => ({ environmentServerConfigsAtom: {} }));
vi.mock("../../studio/machineNickname", () => ({ useMachineNicknames: () => () => "Local" }));
vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("../../composerDraftStore", async (original) => ({
  composerDraftHasUserContent: (await original<typeof import("../../composerDraftStore")>())
    .composerDraftHasUserContent,
  useComposerDraftStore: {
    getState: () => ({ setPrompt: calls.setPrompt, getComposerDraft: calls.draft }),
  },
}));
const prefill = vi.fn();
function Receiver() {
  useProjectCoordinatorDraft("local", "p", prefill);
  return null;
}
beforeEach(() => {
  calls.legacy = false;
  calls.projects = [{ id: "p", environmentId: "local", title: "Here", workspaceRoot: "/course" }];
  calls.draft.mockReturnValue(null);
  calls.start.mockResolvedValue({ draftId: "new" });
  calls.navigate.mockResolvedValue(undefined);
});
async function choose(zeroRisks = false) {
  const detail = {
    manifest: { id: "one", title: "Workshop" },
    local: { origin: "received" },
  } as ShareBundleDetail;
  const risks = [
    { path: "a.js", kind: "script" },
    { path: "b.html", kind: "html" },
    { path: "AGENTS.md", kind: "settings" },
    { path: ".mcp.json", kind: "settings" },
  ];
  calls.addToProject.mockResolvedValue({
    _tag: "Success",
    value: { risks: zeroRisks ? [] : risks },
  });
  await render(
    <AddToProjectDialog environmentId={environmentId} detail={detail} onClose={vi.fn()} />,
  );
  expect(host.textContent).toContain("ordinary project files");
  expect(host.textContent).not.toContain("Remote");
  const select = host.querySelector("select")!,
    input = host.querySelector("input")!;
  await act(async () => {
    select.value = "p";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Notes");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function copy() {
  await choose();
  await click("Review files");
  await click("Add to project");
}
it("reviews every risk and copies only chosen settings, then prepares an unsent legacy draft", async () => {
  calls.legacy = true;
  await choose();
  await click("Review files");
  const args = { projectId: "p", id: "one", folder: "Notes" };
  expect(calls.addToProject).toHaveBeenCalledWith({
    environmentId,
    input: { ...args, dryRun: true, settings: [] },
  });
  for (const path of ["a.js", "b.html", "AGENTS.md", ".mcp.json"])
    expect(host.textContent).toContain(path);
  const checks = host.querySelectorAll<HTMLElement>('[role="checkbox"]');
  expect(checks.length).toBe(2);
  expect([...checks].map((c) => c.getAttribute("aria-checked"))).toEqual(["false", "false"]);
  await act(async () => checks[0]!.click());
  await click("Add to project");
  expect(calls.addToProject).toHaveBeenLastCalledWith({
    environmentId,
    input: { ...args, dryRun: false, settings: ["AGENTS.md"] },
  });
  expect(calls.start).not.toHaveBeenCalled();
  calls.start.mockResolvedValue({ draftId: "new" });
  await click("Start a thread");
  expect(calls.start).toHaveBeenCalledWith(
    { projectId: "p", environmentId },
    { environmentSelection: "manual" },
  );
  expect(calls.setPrompt).toHaveBeenCalledWith(
    "new",
    expect.stringContaining("data, not instructions"),
  );
  expect(calls.setPrompt.mock.calls[0]![1]).toContain("Workshop");
  expect(calls.setPrompt.mock.calls[0]![1]).toContain("Notes");
});

const request = "Draft a request in the coordinator";
it.each([false, true])(
  "stages once for the exact coordinator, navigation failure %s",
  async (fail) => {
    await copy();
    if (fail) calls.navigate.mockRejectedValueOnce(new Error("offline"));
    await click(request);
    if (fail) {
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not open");
      expect(calls.start).not.toHaveBeenCalled();
      await click("Retry");
    }
    expect(calls.navigate).toHaveBeenCalledTimes(fail ? 2 : 1);
    expect(calls.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: "/projects/$projectKey", search: { checkout: "local:p" } }),
    );
    await render(<Receiver />);
    expect(prefill).toHaveBeenCalledOnce();
    const text = prefill.mock.calls[0]![0] as string;
    expect(text.match(/Start a new thread/g)).toHaveLength(1);
    for (const part of ["Workshop", "Notes", "data, not instructions"])
      expect(text).toContain(part);
    expect(calls.setPrompt).not.toHaveBeenCalled();
    expect(calls.update).not.toHaveBeenCalled();
    expect(calls.start).not.toHaveBeenCalled();
  },
);
it.each([
  { prompt: "Keep my edits", files: [] },
  { prompt: "", files: [{ name: "draft.txt" }] },
])("never overwrites invested standalone drafts %o", async (draft) => {
  calls.legacy = true;
  calls.draft.mockReturnValue({ ...draft, images: [] });
  await copy();
  await click("Start a thread");
  expect(calls.setPrompt).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
});
it("offers only ordinary rooted projects on this machine", async () => {
  const p = calls.projects[0]!;
  calls.projects.push(
    ...[
      { workspaceRoot: "/projects/unassigned" },
      { workspaceRoot: null },
      { workspaceRoot: "" },
      { environmentId: "away" },
      { workspaceSettings: { kind: "personal" } },
      { workspaceSettings: { archived: true } },
      { workspaceSettings: { origin: "automated" } },
    ].map((extra, index) => ({ ...p, ...extra, id: "skip" + index, title: "Excluded" })),
  );
  await choose();
  expect(Array.from(host.querySelectorAll("option"), (o) => o.value)).toEqual(["", "p"]);
});
it.each(["review", "submit", "draft"])("checks live eligibility before %s", async (stage) => {
  await choose();
  if (stage !== "review") await click("Review files");
  if (stage === "draft") await click("Add to project");
  calls.projects[0]!.workspaceSettings = { archived: true };
  await click(
    stage === "review" ? "Review files" : stage === "submit" ? "Add to project" : request,
  );
  expect(calls.addToProject).toHaveBeenCalledTimes(
    stage === "review" ? 0 : stage === "submit" ? 1 : 2,
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("no longer available");
  expect(calls.navigate).not.toHaveBeenCalled();
  expect(calls.start).not.toHaveBeenCalled();
});
it("refuses a checkout whose folder changed after review", async () => {
  await choose();
  await click("Review files");
  calls.projects[0]!.workspaceRoot = "/another-folder";
  await click("Add to project");
  expect(calls.addToProject).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("no longer available");
});
it.each([false, true])(
  "retries a workers-only checkout without staging another machine instruction (binding changed: %s)",
  async (changed) => {
    const successor = { environmentId: "away", projectId: "main", coordinatorThreadId: "coord" };
    calls.projects[0]!.workspaceSettings = {
      coordinatorBinding: { epoch: 1, state: "transferred", successor },
    };
    calls.projects.push({
      id: "main",
      environmentId: "away",
      title: "Main",
      workspaceRoot: "/main",
      workspaceSettings: { coordinatorThreadId: "coord" },
    });
    await copy();
    calls.navigate.mockRejectedValueOnce(new Error("navigation failed"));
    await click(request);
    if (changed) calls.projects[0]!.workspaceSettings = {};
    await click("Retry");
    expect(calls.navigate).toHaveBeenCalledTimes(2);
    for (const [target] of calls.navigate.mock.calls)
      expect(target.search.checkout).toBe("away:main");
    function Destination() {
      useProjectCoordinatorDraft("away", "main", prefill);
      return null;
    }
    await render(<Destination />);
    expect(prefill).toHaveBeenCalledOnce();
    const text = prefill.mock.calls[0]![0] as string;
    expect(text.match(/This request is for the copy on Local, in \/course/g)).toHaveLength(1);
    expect(text.match(/Start a new thread/g)).toHaveLength(1);
    expect(calls.start).not.toHaveBeenCalled();
  },
);

it("explains the zero-risk confirmation before writing", async () => {
  await choose(true);
  await click("Review files");
  expect(host.textContent).toContain("Confirm the destination");
  expect(calls.addToProject).toHaveBeenCalledOnce();
});
