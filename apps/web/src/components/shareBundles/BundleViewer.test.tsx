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
const viewer = <BundleViewer environmentId={environmentId} id={id} />;
it("issues a fresh scripts-off request on every received viewing", async () => {
  calls.open.mockImplementation(({ input }) => ({
    _tag: "Success",
    value: { relativeUrl: input.runScripts ? "/on/" : "/off/", scripts: input.runScripts },
  }));
  await render(viewer);
  expect(host.querySelector("iframe")?.src).toBe("https://example.test/off/");
  await click("Run scripts");
  expect(host.querySelector("iframe")?.src).toBe("https://example.test/on/");
  await render(null);
  await render(viewer);
  expect(calls.open.mock.calls.map(([v]) => v.input.runScripts)).toEqual([false, true, false]);
});
it("uses the owner's scripted wrapper without a consent button", async () => {
  calls.origin = "own";
  calls.open.mockResolvedValue({ _tag: "Success", value: { relativeUrl: "/own/", scripts: true } });
  await render(viewer);
  expect(host.querySelector("iframe")?.src).toBe("https://example.test/own/");
  expect(host.textContent).not.toContain("Run scripts");
  calls.origin = "received";
});
