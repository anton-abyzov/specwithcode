// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
const environmentId = EnvironmentId.make("local");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
let root = createRoot(host);
async function render(node: ReactNode) {
  await act(async () => root.render(<LinkReceipts>{node}</LinkReceipts>));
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
const run = vi.hoisted(() => vi.fn());
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => run }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
import { LinkReceipts, LinkActions } from "./LinkGrantDialog";
const state = vi.hoisted(() => ({ enabled: true, linked: true }));
vi.mock("../../state/environments", () => ({
  useEnvironment: () => ({
    connection: { phase: "connected" },
    serverConfig: { settings: { shareWebLinks: state.enabled } },
  }),
}));
vi.mock("../../cloud/primaryCloudLinkState", () => ({
  usePrimaryCloudLinkState: () => ({
    target: { environmentId },
    data: { linked: state.linked, managedTunnelActive: true },
  }),
}));
const prepare = vi.fn(async () => ({
  bundleId: ShareBundleId.make("a".repeat(32)),
  rootHash: "hash",
}));
import { ShareBundleId } from "@specweave-studio/contracts";
const props = { environmentId, title: "Workshop", prepare, onCreated: vi.fn() };
it("blocks both channels when off or disconnected", async () => {
  for (const [enabled, linked] of [
    [false, true],
    [true, false],
  ] as const) {
    Object.assign(state, { enabled, linked });
    await render(<LinkActions {...props} />);
    await click("Private link");
    await click("Public link");
    expect(host.textContent).not.toContain("Create link");
  }
  Object.assign(state, { enabled: true, linked: true });
});
it("requires the exact public title and sends the reviewed hash, access and lifetime", async () => {
  await render(<LinkActions {...props} />);
  await click("Public link");
  expect(host.textContent).toContain("without a passcode");
  const field = host.querySelector("input")!;
  for (const value of ["", "workshop", "Workshop"]) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (value === "Workshop") break;
    await click("Create link");
    expect(prepare).not.toHaveBeenCalled();
  }
  const select = host.querySelector("select")!;
  await act(async () => {
    select.value = "copy";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  run.mockResolvedValueOnce({ _tag: "Success", value: { url: "hidden-token" } });
  await click("Create link");
  expect(run).toHaveBeenCalledWith({
    environmentId,
    input: {
      bundleId: "a".repeat(32),
      rootHash: "hash",
      channel: "public-link",
      permission: "copy",
      expiresInSeconds: 604800,
      confirmedTitle: "Workshop",
    },
  });
  expect(host.textContent).not.toContain("hidden-token");
});
it("defaults to view and keeps private copy actions through a disconnect and retries", async () => {
  const copy = vi.fn().mockRejectedValueOnce(new Error("hidden-token"));
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  run.mockResolvedValueOnce({
    _tag: "Success",
    value: { url: "hidden-token", passcode: "hidden-words" },
  });
  await render(<LinkActions {...props} />);
  await click("Private link");
  await click("Create link");
  expect(run.mock.calls[0]?.[0].input.permission).toBe("view");
  await render(<p>Reconnecting</p>);
  await click("Copy link");
  expect(host.textContent).toContain("Could not copy");
  await click("Copy link");
  await click("Copy passcode");
  expect(copy.mock.calls).toEqual([["hidden-token"], ["hidden-token"], ["hidden-words"]]);
  expect(host.innerHTML).not.toContain("hidden-");
});
