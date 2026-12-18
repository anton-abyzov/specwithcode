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
import { ShareBundleId } from "@specweave-studio/contracts";
import { BundleViewer } from "./BundleViewer";
const calls = vi.hoisted(() => ({
  get: vi.fn(),
  open: vi.fn(),
  origin: "received",
  write: true,
  access: "granted",
  phase: "connected",
  session: { httpBaseUrl: "https://example.test" },
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("./ImportBundleDialog", () => ({ SenderNotice: () => null }));
vi.mock("./AddToProjectDialog", () => ({ AddToProjectDialog: () => null }));
vi.mock("../../state/environments", () => ({
  useEnvironment: () => ({ connection: { phase: calls.phase } }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScopeAccess: () => calls.access,
  readEnvironmentScopeAccess: () => calls.access,
  readPreparedConnection: () => calls.session,
  useEnvironmentScope: (_: unknown, s: string) => !s.includes("write") || calls.write,
  usePreparedConnection: () => ({ _tag: "Some", value: calls.session }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: {
      manifest: { title: "Example", rootHash: "b".repeat(64) },
      local: { origin: calls.origin },
    },
  }),
}));
const id = ShareBundleId.make("a".repeat(32));
const viewer = <BundleViewer environmentId={environmentId} id={id} />;
const base = "https://example.test";
const expires = Date.now() + 600000;
function response(scripts = false, offset = 0, origin = calls.origin) {
  const expiresAt = expires + offset;
  const relativeUrl =
    "/api/share-bundles/view/" +
    id +
    "." +
    "b".repeat(64) +
    "." +
    origin +
    "." +
    Number(scripts) +
    "." +
    expiresAt +
    "." +
    "c".repeat(64) +
    "/";
  return { _tag: "Success", value: { scripts, relativeUrl, expiresAt } };
}
const src = (scripts = false, offset = 0) => base + response(scripts, offset).value.relativeUrl;
beforeEach(() => {
  calls.write = true;
  calls.origin = "received";
  calls.session = { httpBaseUrl: base };
  calls.phase = "connected";
  calls.access = "granted";
  calls.open
    .mockReset()
    .mockImplementation(({ input }) => response(calls.origin === "own" || input.runScripts));
});
it("starts each received viewing with scripts disabled", async () => {
  await render(viewer);
  expect(host.querySelector("iframe")?.src).toBe(src());
  await click("Run scripts");
  expect(host.querySelector("iframe")?.src).toBe(src(true));
  await render(null);
  await render(viewer);
  expect(calls.open.mock.calls.map(([v]) => v.input.runScripts)).toEqual([false, true, false]);
});
it("runs the owner's scripts without prompting", async () => {
  calls.origin = "own";
  await render(viewer);
  expect(host.querySelector("iframe")?.src).toBe(src(true));
  expect(host.textContent).not.toContain("Run scripts");
});
it.each([
  ["denied", "connected", "File access is required."],
  ["unknown", "connected", "Loading…"],
  ["signed-out", "connected", "Sign in to this machine"],
  ["unknown", "error", "This machine is offline."],
  ["unknown", "connecting", "Loading…"],
])("handles %s on %s without a stale frame", async (access, phase, message) => {
  await render(viewer);
  await click("Run scripts");
  calls.access = access;
  calls.phase = phase;
  await render(<BundleViewer environmentId={environmentId} id={id} />);
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.textContent).toContain(message);
  expect(calls.open).toHaveBeenCalledTimes(2);
});
it("drops consent on session replacement even at the same origin", async () => {
  await render(viewer);
  await click("Run scripts");
  calls.session = { httpBaseUrl: base };
  await render(<BundleViewer environmentId={environmentId} id={id} />);
  expect(host.querySelector("iframe")?.src).toBe(src());
});
it("mints a new desktop URL on retry, keeps the viewer and respects cancellation", async () => {
  const downloadShareZip = vi
    .fn()
    .mockResolvedValueOnce("failed")
    .mockResolvedValueOnce("cancelled");
  vi.stubGlobal("desktopBridge", { downloadShareZip });
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  calls.write = false;
  await render(viewer);
  expect(host.textContent).not.toContain("Add to project");
  await click("Run scripts");
  const frame = host.querySelector("iframe");
  calls.open.mockResolvedValueOnce(response(false, 1)).mockResolvedValueOnce(response(false, 2));
  await click("Download zip");
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  await click("Download zip");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(downloadShareZip.mock.calls).toEqual([[src(false, 1) + "zip"], [src(false, 2) + "zip"]]);
  expect(host.querySelector("iframe")).toBe(frame);
  expect(frame?.src).toBe(src(true));
  expect(anchor).not.toHaveBeenCalled();
  anchor.mockRestore();
});
it("never dispatches to a connection replaced while opening", async () => {
  const downloadShareZip = vi.fn();
  vi.stubGlobal("desktopBridge", { downloadShareZip });
  await render(viewer);
  calls.open.mockImplementationOnce(() => {
    calls.session = { httpBaseUrl: "https://other.test" };
    return response(false, 1);
  });
  await click("Download zip");
  expect(downloadShareZip).not.toHaveBeenCalled();
});
it.each([
  "wrong id",
  "wrong hash",
  "wrong origin",
  "wrong scripts",
  "malformed",
  "expired",
  "external",
])("rejects %s for a new desktop download", async (problem) => {
  const downloadShareZip = vi.fn();
  vi.stubGlobal("desktopBridge", { downloadShareZip });
  await render(viewer);
  const result = response(
    problem === "wrong scripts",
    problem === "expired" ? -900000 : 1,
    problem === "wrong origin" ? "own" : "received",
  );
  const v = result.value;
  if (problem === "wrong id") v.relativeUrl = v.relativeUrl.replace(id, "d".repeat(32));
  if (problem === "wrong hash")
    v.relativeUrl = v.relativeUrl.replace("b".repeat(64), "d".repeat(64));
  if (problem === "malformed") v.relativeUrl += "extra/";
  if (problem === "external") v.relativeUrl = "https://other.test" + v.relativeUrl;
  calls.open.mockResolvedValueOnce(result);
  await click("Download zip");
  expect(downloadShareZip).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
});
it("downloads synchronously in browsers without another RPC", async () => {
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await render(viewer);
  act(() => {
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent === "Download zip")!
      .click();
    expect(anchor).toHaveBeenCalledOnce();
  });
  expect(calls.open).toHaveBeenCalledOnce();
  anchor.mockRestore();
});
it("rejects script-enabled responses before consent", async () => {
  calls.open.mockResolvedValueOnce(response(true));
  await render(viewer);
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
});
