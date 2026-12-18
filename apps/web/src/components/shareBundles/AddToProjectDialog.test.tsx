// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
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
const calls = vi.hoisted(() => ({ addToProject: vi.fn(), start: vi.fn(), setPrompt: vi.fn() }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [
    { id: "p", environmentId: "local", title: "Here" },
    { id: "q", environmentId: "other", title: "Remote" },
  ],
}));
vi.mock("../../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => calls.start }));
vi.mock("../../composerDraftStore", () => ({
  useComposerDraftStore: {
    getState: () => ({ setPrompt: calls.setPrompt, getComposerDraft: () => null }),
  },
}));
it("reviews every risk and copies only chosen settings, then prepares an unsent draft", async () => {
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
  calls.addToProject.mockResolvedValue({ _tag: "Success", value: { risks } });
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
  await click("Review files");
  const args = { projectId: "p", id: "one", folder: "Notes" };
  expect(calls.addToProject).toHaveBeenCalledWith({
    environmentId,
    input: { ...args, dryRun: true, settings: [] },
  });
  for (const risk of risks) expect(host.textContent).toContain(risk.path);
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
