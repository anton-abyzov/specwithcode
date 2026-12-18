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
import { ShareBundleId } from "@specweave-studio/contracts";
import { BundleViewer } from "./BundleViewer";
const calls = vi.hoisted(() => ({ get: vi.fn(), open: vi.fn(), origin: "received", write: true }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("./ImportBundleDialog", () => ({ SenderNotice: () => null }));
vi.mock("./AddToProjectDialog", () => ({ AddToProjectDialog: () => null }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (_: unknown, s: string) => !s.includes("write") || calls.write,
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: "https://example.test" } }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: { manifest: { title: "Example" }, local: { origin: calls.origin } },
  }),
}));
const id = ShareBundleId.make("a".repeat(32));
const prefix = "/api/share-bundles/view/" + id + ".";
const viewer = <BundleViewer environmentId={environmentId} id={id} />;
it("issues a fresh scripts-off request on every received viewing", async () => {
  calls.open.mockImplementation(({ input }) => ({
    _tag: "Success",
    value: { relativeUrl: prefix + (input.runScripts ? "on/" : "off/"), scripts: input.runScripts },
  }));
  await render(viewer);
  expect(host.querySelector("iframe")?.src).toBe("https://example.test" + prefix + "off/");
  await click("Run scripts");
  expect(host.querySelector("iframe")?.src).toBe("https://example.test" + prefix + "on/");
  await render(null);
  await render(viewer);
  expect(calls.open.mock.calls.map(([v]) => v.input.runScripts)).toEqual([false, true, false]);
});
it("uses the owner's scripted wrapper without a consent button", async () => {
  calls.origin = "own";
  calls.open.mockResolvedValue({
    _tag: "Success",
    value: { relativeUrl: prefix + "own/", scripts: true },
  });
  await render(viewer);
  expect(host.querySelector("iframe")?.src).toBe("https://example.test" + prefix + "own/");
  expect(host.textContent).not.toContain("Run scripts");
  calls.origin = "received";
});

it("keeps desktop downloads in the bridge and offers no copy with read access only", async () => {
  const downloadShareZip = vi.fn().mockResolvedValue("cancelled");
  vi.stubGlobal("desktopBridge", { downloadShareZip });
  const clickAnchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  calls.write = false;
  calls.open.mockResolvedValue({
    _tag: "Success",
    value: { relativeUrl: prefix + "off/", scripts: false },
  });
  await render(viewer);
  expect(host.textContent).not.toContain("Add to project");
  await click("Download zip");
  expect(downloadShareZip).toHaveBeenCalledWith("https://example.test" + prefix + "off/zip");
  expect(clickAnchor).not.toHaveBeenCalled();
  clickAnchor.mockRestore();
  calls.write = true;
});
it("refuses a received viewing opened with scripts before consent", async () => {
  calls.open.mockResolvedValue({
    _tag: "Success",
    value: { relativeUrl: prefix + "on/", scripts: true },
  });
  await render(viewer);
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
});
