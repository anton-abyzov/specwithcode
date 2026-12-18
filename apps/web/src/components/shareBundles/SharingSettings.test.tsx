// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
const environmentId = EnvironmentId.make("local");
vi.mock("../../state/server", () => ({ serverEnvironment: { updateSettings: calls.update } }));
vi.mock("../../studio/shareBundles", () => ({ shareBundles: calls }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (c: { label?: string }) => (c.label === "share:revoke" ? calls.revoke : c),
}));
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
import { WebLinksSetting, BundleList } from "./SharingSettings";
const calls = vi.hoisted(() => ({
  list: vi.fn(() => "list"),
  update: vi.fn(),
  revoke: vi.fn(),
  grantsRefresh: vi.fn(),
  grants: [] as unknown[],
  delete: vi.fn(),
  refresh: vi.fn(),
  navigate: vi.fn(),
  write: true,
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => calls.navigate }));
vi.mock("../settings/SettingsScopeContext", () => ({}));
vi.mock("../settings/integrations/IntegrationsTabStrip", () => ({}));
vi.mock("./ImportBundleDialog", () => ({ ImportBundleDialog: () => <span>Import zip</span> }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "local", id: "p", title: "Workshop" }],
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => environmentId,
  useEnvironment: () => ({ connection: { phase: "connected" } }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScopeAccess: () => "granted",
  useEnvironmentScope: (_: unknown, s: string) => !s.includes("write") || calls.write,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    refresh: atom === "list" ? calls.refresh : calls.grantsRefresh,
    data: {
      grants: calls.grants,
      events: [{ id: 1, kind: "revoked", at: 1 }],
      bundles: [
        {
          id: "one",
          title: "Notes",
          projectId: "p",
          origin: "own",
          totalBytes: 130,
          createdAt: "2026-01-12",
        },
        {
          id: "two",
          title: "Slides",
          origin: "received",
          totalBytes: 78,
          createdAt: "2026-02-10",
          senderKeyChanged: true,
        },
      ],
    },
  }),
}));
it("groups by origin, navigates to the right machine and confirms deletion", async () => {
  await render(<BundleList environmentId={environmentId} />);
  for (const word of [
    "Mine",
    "Notes",
    "Workshop",
    "Received",
    "Slides",
    "key changed",
    "130",
    "2026",
  ])
    expect(host.textContent).toContain(word);
  await click("Open bundle");
  expect(calls.navigate).toHaveBeenCalledWith({
    to: "/shared",
    search: { machine: "local", bundle: "one" },
  });
  await click("Delete");
  await click("Cancel");
  expect(calls.delete).not.toHaveBeenCalled();
  calls.delete.mockResolvedValue({ _tag: "Success", value: { id: "one" } });
  await click("Delete");
  await act(async () => Array.from(host.querySelectorAll("button")).at(-1)!.click());
  expect(calls.delete).toHaveBeenCalledWith({ environmentId, input: { id: "one" } });
  expect(calls.refresh).toHaveBeenCalledTimes(1);
});
it("keeps read-only access free of mutations", async () => {
  calls.write = false;
  await render(<BundleList environmentId={environmentId} />);
  expect(host.textContent).toContain("Open bundle");
  expect(host.textContent).not.toContain("Delete");
  expect(host.textContent).not.toContain("Import zip");
  calls.write = true;
});

it("clears stale deletion failures and accepts only one same-tick retry", async () => {
  calls.write = true;
  await render(<BundleList environmentId={environmentId} />);
  await click("Delete");
  const confirm = () => Array.from(host.querySelectorAll("button")).at(-1)!.click();
  calls.delete.mockRejectedValueOnce(new Error("refused"));
  await act(async () => confirm());
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  let finish!: () => void;
  calls.delete.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ _tag: "Success", value: {} });
      }),
  );
  await act(async () => {
    confirm();
    confirm();
  });
  expect(calls.delete).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await act(async () => finish());
  expect(calls.refresh).toHaveBeenCalledTimes(1);
});
it("only explicitly enables Web links on the selected machine and reflects the saved value", async () => {
  calls.update.mockResolvedValueOnce({ _tag: "Success", value: { shareWebLinks: false } });
  await render(<WebLinksSetting environmentId={environmentId} enabled={false} disabled={false} />);
  const toggle = host.querySelector<HTMLElement>('[role="switch"]')!;
  expect(calls.update).not.toHaveBeenCalled();
  await act(async () => toggle.click());
  expect(calls.update.mock.calls).toEqual([
    [{ environmentId, input: { patch: { shareWebLinks: true } } }],
  ]);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(host.textContent).toContain("Could not save");
});
it("shows activity and access, cancels or confirms revocation of the selected grant", async () => {
  calls.grants = [
    {
      grantId: "g",
      bundleId: "one",
      channel: "private-link",
      permission: "view",
      expiresAt: Date.now() + 10000,
      expiredAt: null,
      revokedAt: null,
      opens: 3,
      bytesSent: 45,
      lastOpenedAt: 100,
    },
  ];
  await render(<BundleList environmentId={environmentId} />);
  expect(host.textContent).toContain("Opens: 3");
  expect(host.textContent).toContain("Last opened");
  await click("Activity");
  expect(host.textContent).toContain("Access revoked");
  await click("Close");
  await click("Revoke");
  await click("Cancel");
  expect(calls.revoke).not.toHaveBeenCalled();
  calls.revoke.mockResolvedValueOnce({ _tag: "Success", value: {} });
  await click("Revoke");
  expect(calls.revoke).not.toHaveBeenCalled();
  await act(async () => Array.from(host.querySelectorAll("button")).at(-1)!.click());
  expect(calls.revoke.mock.calls).toEqual([[{ environmentId, input: { grantId: "g" } }]]);
  expect(calls.grantsRefresh).toHaveBeenCalledOnce();
  calls.grants = [];
});
