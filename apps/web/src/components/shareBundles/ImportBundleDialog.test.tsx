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
import { ImportBundleDialog } from "./ImportBundleDialog";
const calls = vi.hoisted(() => ({ importZip: vi.fn(), off: false }));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironmentId: () => "local" }));
vi.mock("../../localEnvironment", () => ({ isLocalEnvironmentDisabled: () => calls.off }));
const onImported = vi.fn(),
  onView = vi.fn();
const dialog = (machine = environmentId) => (
  <ImportBundleDialog environmentId={machine} onImported={onImported} onView={onView} />
);
it("has no picker in browsers, remote projects or with local disabled", async () => {
  await render(dialog());
  expect(host.querySelector("input")).toBeNull();
  vi.stubGlobal("desktopBridge", { getPathForFile: vi.fn() });
  await render(dialog(EnvironmentId.make("remote")));
  expect(host.querySelector("input")).toBeNull();
  calls.off = true;
  await render(dialog());
  expect(host.querySelector("input")).toBeNull();
  calls.off = false;
});
it("uses the desktop path, reports changed signer and opens only on demand", async () => {
  const getPathForFile = vi.fn(() => "/fixture/demo.zip");
  vi.stubGlobal("desktopBridge", { getPathForFile });
  calls.importZip.mockResolvedValue({
    _tag: "Success",
    value: {
      manifest: { id: "test", title: "Example" },
      local: { origin: "received", signerFingerprint: "0123abcd" },
      senderKeyChanged: true,
    },
  });
  await render(dialog());
  const input = host.querySelector("input")!;
  const file = new File(["test"], "demo.zip");
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(getPathForFile).toHaveBeenCalledWith(file);
  expect(calls.importZip).toHaveBeenCalledWith({
    environmentId,
    input: { path: "/fixture/demo.zip" },
  });
  expect(host.textContent).toContain("0123-ABCD");
  expect(host.textContent).toContain("key changed");
  expect(host.textContent).toContain("does not prove");
  expect(onImported).toHaveBeenCalledOnce();
  expect(onView).not.toHaveBeenCalled();
  await click("Open bundle");
  expect(onView).toHaveBeenCalledWith("test");
});
it("rejects empty and throwing bridges and allows the same file to be picked again", async () => {
  const getPathForFile = vi
    .fn()
    .mockReturnValueOnce("")
    .mockImplementationOnce(() => {
      throw new Error("unavailable");
    })
    .mockReturnValue("/fixture/demo.zip");
  vi.stubGlobal("desktopBridge", { getPathForFile });
  calls.importZip
    .mockRejectedValueOnce(new Error("busy"))
    .mockResolvedValueOnce({
      _tag: "Success",
      value: {
        manifest: { id: "example", title: "Example" },
        local: { origin: "received", signerFingerprint: "abcd" },
      },
    });
  await render(dialog());
  const input = host.querySelector("input")!;
  const file = new File(["zip"], "demo.zip");
  Object.defineProperty(input, "files", { value: [file] });
  const clear = vi.spyOn(input, "value", "set");
  async function choose() {
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await choose();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  await choose();
  expect(calls.importZip).not.toHaveBeenCalled();
  await choose();
  await choose();
  expect(clear).toHaveBeenCalledTimes(4);
  expect(clear).toHaveBeenLastCalledWith("");
  expect(calls.importZip).toHaveBeenCalledTimes(2);
  expect(onImported).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
