// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
const environmentId = EnvironmentId.make("local");
vi.mock("../../state/server", () => ({ serverEnvironment: { updateSettings: calls.update } }));
vi.mock("../../studio/shareBundles", () => ({ shareBundles: calls }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (c: { label?: string }) =>
    c.label === "share:revoke" ? calls.revoke : c.label === "share:grant" ? calls.grant : c,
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
  calls.grants = [];
  calls.eventBundle = "one";
  calls.loading = false;
  calls.noConfig = false;
  calls.listFailed = false;
  Object.assign(calls, {
    linked: true,
    tunnel: true,
    enabled: true,
    access: "granted",
    failure: false,
    write: true,
  });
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
import { LinkReceipts } from "./LinkGrantDialog";
import { WebLinksSetting, BundleList } from "./SharingSettings";
const calls = vi.hoisted(() => ({
  eventsFor: vi.fn((_request: unknown) => "events"),
  list: vi.fn(() => "list"),
  update: vi.fn(),
  revoke: vi.fn(),
  grant: vi.fn(),
  linked: true as boolean | null | undefined,
  tunnel: true,
  grantsRefresh: vi.fn(),
  grants: [] as unknown[],
  eventBundle: "one",
  loading: false,
  noConfig: false,
  listFailed: false,
  delete: vi.fn(),
  refresh: vi.fn(),
  navigate: vi.fn(),
  enabled: true,
  access: "granted",
  failure: false,
  write: true,
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => calls.navigate }));
vi.mock("../settings/SettingsScopeContext", () => ({}));
vi.mock("../settings/integrations/IntegrationsTabStrip", () => ({}));
vi.mock("./ImportBundleDialog", () => ({ ImportBundleDialog: () => <span>Import zip</span> }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "local", id: "p", title: "Workshop" }],
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true }),
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => environmentId,
  useEnvironment: () => ({
    relayManaged: false,
    serverConfig: calls.noConfig ? undefined : { settings: { shareWebLinks: calls.enabled } },
    connection: { phase: "connected" },
  }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentSessionState: () => ({ data: { authenticated: true } }),
  useEnvironmentScopeAccess: () => calls.access,
  useEnvironmentScope: (_: unknown, s: string) => !s.includes("write") || calls.write,
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", async (load) => ({
  ...(await load<typeof import("@specweave-studio/client-runtime/state/runtime")>()),
  createEnvironmentGuardedRpcQueryAtomFamily: (_: unknown, options: { label: string }) =>
    options.label === "share:events" ? calls.eventsFor : () => "grants",
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    isFailure: calls.failure || (atom === "list" && calls.listFailed),
    refresh: atom === "list" ? calls.refresh : calls.grantsRefresh,
    data:
      atom === "list" && calls.loading
        ? undefined
        : {
            grants: calls.grants,
            events: [{ id: 1, bundleId: calls.eventBundle, grantId: "g", kind: "revoked", at: 1 }],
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
  expect(host.textContent).not.toContain("active links");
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
      createdAt: Date.UTC(1970, 5, 1),
      expiresAt: Date.UTC(2099, 5, 1),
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
  expect(calls.eventsFor.mock.lastCall).toStrictEqual([{ environmentId, input: {} }]);
  await click("Close");
  for (const [selector, input] of [
    ['[aria-label="Activity · Notes"]', { bundleId: "one" }],
    ['[aria-label^="Activity · Notes · Private link"]', { grantId: "g" }],
  ] as const) {
    calls.eventsFor.mockClear();
    await act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
    expect(calls.eventsFor.mock.lastCall).toStrictEqual([{ environmentId, input }]);
    if ("bundleId" in input)
      expect(host.querySelector("ol")?.textContent).toContain("Private link");
    await click("Close");
  }
  await click("Revoke");
  await click("Cancel");
  expect(calls.revoke).not.toHaveBeenCalled();
  calls.revoke.mockResolvedValueOnce({ _tag: "Success", value: {} });
  await click("Revoke");
  expect(calls.revoke).not.toHaveBeenCalled();
  await act(async () => Array.from(host.querySelectorAll("button")).at(-1)!.click());
  expect(calls.revoke.mock.calls).toEqual([[{ environmentId, input: { grantId: "g" } }]]);
  expect(calls.grantsRefresh).toHaveBeenCalledOnce();
});

vi.mock("../../cloud/primaryCloudLinkState", () => ({
  usePrimaryCloudLinkState: () => ({
    target: { environmentId },
    isPending: calls.linked === undefined,
    data: calls.linked == null ? null : { linked: calls.linked, managedTunnelActive: calls.tunnel },
  }),
}));
it("shows link actions on own bundles only when Web links and Connect are on", async () => {
  await render(<BundleList environmentId={environmentId} />);
  const rows = host.querySelectorAll("li");
  for (const title of ["Private link", "Public link"]) {
    expect(rows[0]?.textContent).toContain(title);
    expect(rows[1]?.textContent).not.toContain(title);
  }
  calls.enabled = false;
  await render(<BundleList environmentId={environmentId} />);
  expect(host.textContent).not.toContain("Private link");
  calls.enabled = true;
});
it("supports turning off links without file access and identifies the description", async () => {
  calls.access = "denied";
  await render(<BundleList environmentId={environmentId} />);
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  expect(
    host.querySelector('[id="' + toggle.getAttribute("aria-describedby") + '"]')?.textContent,
  ).toContain("Turning this off");
  calls.update.mockResolvedValueOnce({ _tag: "Success", value: { shareWebLinks: false } });
  await act(async () => toggle.click());
  expect(calls.update).toHaveBeenCalledWith({
    environmentId,
    input: { patch: { shareWebLinks: false } },
  });
  expect(host.textContent).toContain("File access is required.");
  calls.access = "granted";
});
it("folds past links, dates each state and refreshes after a failed revoke", async () => {
  const grant = {
    grantId: "g",
    bundleId: "one",
    channel: "private-link",
    permission: "view",
    createdAt: Date.UTC(1970, 5, 1),
    expiresAt: Date.UTC(2099, 5, 1),
    expiredAt: null,
    revokedAt: null,
    opens: 0,
    bytesSent: 0,
    lastOpenedAt: null,
  };
  calls.enabled = false;
  calls.grants = [
    grant,
    { ...grant, grantId: "b", revokedAt: 86400000 },
    { ...grant, grantId: "c", expiresAt: 86400000, expiredAt: 86400001 },
  ];
  await render(<BundleList environmentId={environmentId} />);
  expect(host.textContent).toContain("Paused. Web links are off.");
  expect(host.textContent).not.toMatch(/Revoked|Expired/);
  await click("Show past links");
  const toggle = host.querySelector('[aria-label="Hide past links · Notes"]')!;
  const group = host.querySelector('[id="' + toggle.getAttribute("aria-controls") + '"]')!;
  const rows = Array.from(group.children, (r) => r.textContent);
  expect(rows[0]).toMatch(/Expires .*2099/);
  expect(rows[1]).toMatch(/Revoked .*1970/);
  expect(rows[2]).toContain("Link expired");
  expect(rows[2]).toMatch(/Expired .*1970/);
  expect(group.querySelector('[aria-label^="Revoke"]')?.getAttribute("aria-label")).toContain(
    "1970",
  );
  expect(host.querySelector('[aria-label^="Revoke · Notes · Private link"]')).toBeTruthy();
  await click("Activity");
  expect(host.querySelector("ol")?.textContent).toContain("Notes · Private link");
  await click("Close");
  await click("Delete");
  expect(host.textContent).toContain("active links");
  await click("Cancel");
  calls.revoke.mockRejectedValueOnce(new Error());
  await click("Revoke");
  await act(async () => Array.from(host.querySelectorAll("button")).at(-1)!.click());
  expect(calls.grantsRefresh).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Could not revoke");
  calls.grants = [{ ...grant, revokedAt: 1000 }];
  await render(<BundleList environmentId={environmentId} />);
  expect(host.textContent).not.toContain("Could not revoke");
  calls.enabled = true;
});
it("explains a failed list read before retry", async () => {
  calls.failure = true;
  await render(<BundleList environmentId={environmentId} />);
  expect(host.textContent).toContain("Could not load this list.");
  calls.failure = false;
});

it("only labels a missing bundle deleted after a successful list read", async () => {
  calls.eventBundle = "gone";
  await render(<BundleList environmentId={environmentId} />);
  await click("Activity");
  expect(host.querySelector("ol")?.textContent).toContain("Deleted bundle");
  for (const loading of [true, false]) {
    calls.loading = loading;
    calls.listFailed = !loading;
    await render(<BundleList environmentId={environmentId} />);
    expect(host.querySelector("ol")?.textContent).toContain("Access revoked");
    expect(host.textContent).not.toContain("Deleted bundle");
  }
});
it("keeps an open grant form quiet while Connect reloads", async () => {
  const list = () => (
    <LinkReceipts>
      <BundleList environmentId={environmentId} />
    </LinkReceipts>
  );
  await render(list());
  await click("Private link");
  calls.linked = undefined;
  await render(list());
  expect(host.textContent).not.toContain("Turn on Web links");
  await click("Create link");
  expect(calls.grant).not.toHaveBeenCalled();
  calls.linked = null;
  calls.grant.mockRejectedValueOnce({ code: "not-available" });
  await render(list());
  expect(host.textContent).not.toContain("Turn on Web links");
  await click("Create link");
  expect(calls.grant).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Turn on Web links");
});
it("refreshes both lists when the selected bundle no longer exists", async () => {
  calls.grant.mockRejectedValueOnce({ code: "not_found" });
  await render(
    <LinkReceipts>
      <BundleList environmentId={environmentId} />
    </LinkReceipts>,
  );
  await click("Private link");
  await click("Create link");
  expect(host.textContent).toContain("This bundle no longer exists.");
  expect(calls.refresh).toHaveBeenCalledOnce();
  expect(calls.grantsRefresh).toHaveBeenCalledOnce();
});
it.each([
  { noConfig: false, linked: undefined, tunnel: true, status: "Loading…" },
  { noConfig: false, linked: null, tunnel: true, status: "Access active" },
  { noConfig: false, linked: false, tunnel: false, secondary: true, status: "Access active" },
  { noConfig: false, linked: undefined, tunnel: true, secondary: true, status: "Access active" },
  { noConfig: true, linked: true, tunnel: true, status: "Loading…" },
  {
    noConfig: false,
    linked: false,
    tunnel: true,
    status: "Paused. This machine is not connected.",
  },
  {
    noConfig: false,
    linked: true,
    tunnel: false,
    status: "Paused. This machine is not connected.",
  },
  { noConfig: false, linked: true, tunnel: true, status: "Access active" },
])(
  "shows $status with config missing=$noConfig, linked=$linked, tunnel=$tunnel",
  async (scenario) => {
    const { noConfig, linked, tunnel, status } = scenario;
    const selected = "secondary" in scenario ? EnvironmentId.make("lan") : environmentId;
    Object.assign(calls, { noConfig, linked, tunnel });
    calls.grants = [
      {
        grantId: "g",
        bundleId: "one",
        permission: "copy",
        channel: "private-link",
        createdAt: Date.UTC(1970, 5, 1),
        expiresAt: Date.UTC(2099, 5, 1),
        revokedAt: null,
        expiredAt: null,
        lastOpenedAt: null,
        opens: 1,
        bytesSent: 0,
      },
    ];
    await render(<BundleList environmentId={selected} />);
    const hint = "Turn on Web links and connect this machine to Connect.";
    expect(host.textContent?.includes(hint)).toBe(status.startsWith("Paused"));
    if (!noConfig) {
      const button = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent === "Private link",
      );
      expect(button?.disabled).toBe(status !== "Access active");
    }
    expect(host.textContent).toContain("Copies allowed");
    expect(host.textContent).toContain("Copies allowed · " + status);
    if (noConfig) expect(host.textContent).not.toMatch(/Paused|Access active/);
  },
);
