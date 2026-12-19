import type { ReactNode } from "react";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { NativeConnectionsPanel } from "./NativeConnectionsPanel";
import { ConnectionsLibrarySettings } from "../settings/ConnectionsLibrarySettings";
// The hook tests cover the check itself. Keep the list wiring observable here.
// The claude.ai group asks the machine on its own; AccountConnectors.test.tsx covers it.
vi.mock("../../studio/mcpSignIn", () => ({
  mcpSignIn: { accountConnectors: "accountConnectors" },
  useMcpAccountConnectorsSupported: () => true,
}));
vi.mock("./AccountConnectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./AccountConnectors")>()),
  AccountConnectors: ({
    account,
    review,
  }: {
    account: { check: (fresh: boolean) => void };
    review?: boolean;
  }) => {
    state.check = () => account.check(false);
    return review ? null : "[claude.ai group]";
  },
}));
vi.mock("./McpSignIn", () => ({
  useMcpSignIn: () => ({
    bar: "[sign-in flow]",
    rowCheck: (name: string) => `[check ${name}]`,
    cell: (name: string, tool: string) => `[status ${name} ${tool}]`,
  }),
}));
vi.mock("../../studio/machineNickname", () => ({
  useMachineNickname: (_id: string, label?: string | null) => label ?? "",
  useMachineNicknames: () => (id: string, label?: string | null) => label ?? id,
  machineNickname: (id: string, label?: string | null) => label ?? id,
}));
vi.mock("../ui/tooltip", async () => {
  const { cloneElement, isValidElement } = await import("react");
  return {
    Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipTrigger({ render, children }: { render?: ReactNode; children?: ReactNode }) {
      return isValidElement(render) ? cloneElement(render, undefined, children) : children;
    },
    TooltipPopup: () => null,
  };
});

const state = vi.hoisted(() => ({
  check: () => {},
  permitted: true,
  mayWrite: true,
  mayOperate: true,
  connected: true,
  query: {
    data: null as unknown,
    error: null as string | null,
    isPending: false,
    refresh: vi.fn(),
  },
  scope: {} as Record<string, unknown>,
  search: {} as Record<string, string>,
  environments: [] as Array<{ environmentId: string; label: string }>,
  request: vi.fn((input: unknown) => input),
  useQuery: vi.fn(),
  apply: vi.fn(),
}));
vi.mock("../../studio/projectWorkspace", () => ({
  projectWorkspace: { nativeConnections: state.request, nativeConnectionApply: {} },
}));
vi.mock("./BuiltInToolsBlock", () => ({
  BuiltInToolsBlock: () => <section data-testid="built-in-tools" />,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.apply }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (_id: string, scope: string) =>
    state.permitted &&
    (scope === "filesystem:read" ||
      (scope === "filesystem:write" ? state.mayWrite : state.mayOperate)),
}));
vi.mock("../../state/environments", () => ({
  useEnvironment: () => ({
    label: "Mac",
    connection: { phase: state.connected ? "connected" : "available" },
  }),
  useEnvironments: () => ({ environments: [] }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => {
    state.useQuery(atom);
    return state.query;
  },
}));
vi.mock("../settings/SettingsScopeContext", () => ({ useSettingsScope: () => state }));
vi.mock("../settings/settingsLayout", () => ({
  SettingsPageContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SettingsSection: ({
    children,
    headerAction,
  }: {
    children: React.ReactNode;
    headerAction?: React.ReactNode;
  }) => (
    <section>
      {headerAction}
      {children}
    </section>
  ),
}));

let renderer: ReactTestRenderer;
const mac = EnvironmentId.make("mac");
const projectId = ProjectId.make("project-one");
const snapshot = {
  observedAt: "2026-10-14T00:00:00Z",
  runtime: "unverified",
  truncated: false,
  sources: [],
  connections: [],
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.permitted = true;
  state.mayWrite = true;
  state.mayOperate = true;
  state.connected = true;
  state.query = { data: snapshot, error: null, isPending: false, refresh: vi.fn() };
  state.scope = { kind: "all" };
  state.search = {};
  state.environments = [
    { environmentId: mac, label: "Mac" },
    { environmentId: "remote", label: "Remote" },
  ];
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});
const text = () => JSON.stringify(renderer.toJSON());
const renderPanel = () =>
  act(() => {
    renderer = create(<NativeConnectionsPanel environmentId={mac} projectId={projectId} />);
  });
const renderTab = () =>
  act(() => {
    renderer = create(<NativeConnectionsPanel environmentId={mac} />);
  });
const labelled = (label: string) =>
  renderer.root.findAll((n) => n.type === "button" && n.props["aria-label"] === label)[0]!;
const named = (label: string) =>
  renderer.root.findAllByType("button").find((b) => b.props.children === label)!;
const byTestId = (id: string) => renderer.root.findAll((n) => n.props["data-testid"] === id);
/** The matrix sits behind "Compare by AI tool"; the plain list is the default view. */
const compare = () => act(() => named("Compare by AI tool").props.onClick());
const entry = (provider: "codex" | "claude", name: string, more: Record<string, unknown> = {}) => ({
  id: `${provider}:${provider}-user:${name}`,
  name,
  provider,
  sourceId: `${provider}-user`,
  scope: "user",
  transport: "http",
  state: "configured",
  shadowed: false,
  ...more,
});

it.each(["offline", "denied"])(
  "does not issue discovery or expose cached data when %s",
  async (mode) => {
    state.connected = mode !== "offline";
    state.permitted = mode !== "denied";
    const readConnections = vi.fn(() => [entry("codex", "cached")]);
    state.query.data = {
      ...snapshot,
      get connections() {
        return readConnections();
      },
    };
    await renderPanel();
    expect(readConnections).not.toHaveBeenCalled();
    expect(state.request).not.toHaveBeenCalled();
    expect(state.useQuery).toHaveBeenLastCalledWith(null);
    expect(text()).not.toContain("No MCP declarations");
    expect(text()).toContain(
      mode === "offline" ? "Connect this machine" : "Filesystem read access",
    );
    // The group has a permission of its own, so it stays where only file reading is refused.
    expect(text().includes("[claude.ai group]")).toBe(mode === "denied");
  },
);
it("opens a configured catalog entry in the list with sign-in and edit controls", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [
      entry("codex", "higgsfield"),
      entry("claude", "higgsfield", { state: "disabled" }),
      entry("codex", "other"),
    ],
  };
  await renderTab();
  await compare();
  await act(() => labelled("Manage: Higgsfield").props.onClick());
  expect(byTestId("server-row")).toHaveLength(1);
  expect(text()).toContain("[check higgsfield]");
  expect(text()).toContain("[status higgsfield codex]");
  expect(text()).not.toContain("[status higgsfield claude]");
  expect(text()).toContain("[sign-in flow]");
  expect(labelled("Remove: higgsfield")).toBeTruthy();
  const search = renderer.root.find((n) => n.type === "input" && n.props.type === "search");
  await act(() => search.props.onChange({ target: { value: "other" } }));
  expect(text()).not.toContain("[check higgsfield]");
  await act(() => labelled("Manage: Higgsfield").props.onClick());
  expect(byTestId("server-row")).toHaveLength(1);
  expect(text()).toContain("[check higgsfield]");
  expect(state.apply).not.toHaveBeenCalled();
});

it("returns from comparison to the same search and filter without losing the sign-in controls", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [
      entry("codex", "higgsfield"),
      entry("codex", "higgsfield-off", { state: "disabled" }),
      entry("codex", "other"),
    ],
  };
  await renderTab();
  await act(() => labelled("Manage: Higgsfield").props.onClick());
  const search = () => renderer.root.find((n) => n.type === "input" && n.props.type === "search");
  await act(() => search().props.onChange({ target: { value: "higgs" } }));
  const added = renderer.root.findAllByType("button").find((b) => b.props.children[0] === "Added")!;
  await act(() => added.props.onClick());
  expect(byTestId("server-row")).toHaveLength(1);
  await compare();
  expect(byTestId("server-row")).toHaveLength(0);
  const back = named("Back to server list");
  expect(back).toBeDefined();
  await act(() => back.props.onClick());
  expect(search().props.value).toBe("higgs");
  expect(byTestId("server-row")).toHaveLength(1);
  expect(text()).toContain("[check higgsfield]");
});

it("queries the exact destination and project and exposes refresh", async () => {
  await renderPanel();
  expect(state.request).toHaveBeenCalledWith({ environmentId: mac, input: { projectId } });
  const refresh = renderer.root
    .findAllByType("button")
    .find((b) => JSON.stringify(b.props.children).includes("Refresh"))!;
  await act(() => refresh.props.onClick());
  expect(state.query.refresh).toHaveBeenCalledOnce();
});
it("edits directly without preview on a machine that predates managing servers", async () => {
  state.apply.mockResolvedValueOnce({ _tag: "Success", value: snapshot });
  state.query.data = {
    ...snapshot,
    sources: [{ id: "codex-user", provider: "codex", scope: "user", status: "read" }],
    connections: [
      {
        id: "codex:codex-user:a",
        name: "docs",
        provider: "codex",
        sourceId: "codex-user",
        scope: "user",
        transport: "stdio",
        state: "disabled",
        shadowed: false,
      },
    ],
  };
  await renderPanel();
  expect(text()).not.toContain("Enter details by hand");
  // It gets no add box either: the page says to update that machine first.
  expect(byTestId("add-server")).toEqual([]);
  expect(text()).toContain("Update Persi on Mac to add servers from here.");
  // An older machine cannot preview, so the list offers no edits of its own.
  expect(labelled("Turn on: docs")).toBeUndefined();
  await compare();
  // Without the manage set, the details carry the quick enable.
  await act(() =>
    renderer.root
      .findAll((n) => n.type === "button" && n.props["aria-label"] === "docs Codex details")[0]!
      .props.onClick(),
  );
  const enable = renderer.root.findAll(
    (n) => n.type === "button" && n.props["aria-label"] === "Enable: docs",
  )[0]!;
  await act(() => enable.props.onClick());
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: mac,
    input: { action: "enable", connectionId: "codex:codex-user:a" },
  });
});
it.each([true, false])(
  "only offers a Copilot enable preview with terminal access (%s)",
  async (operate) => {
    state.mayOperate = operate;
    state.query.data = {
      ...snapshot,
      plugins: [],
      otherTools: [
        {
          tool: "copilot",
          status: "read",
          connections: [
            {
              id: "copilot:abc",
              name: "example",
              transport: "http",
              state: "disabled",
              copilotDisabled: true,
            },
          ],
        },
      ],
    };
    await renderPanel();
    if (!operate) {
      expect(named("Enable")).toBeUndefined();
      return;
    }
    const change = {
      preview: true,
      review: "receipt",
      files: [
        {
          tool: "Copilot CLI",
          path: "~/.copilot/settings.json",
          lines: ["copilot mcp enable example"],
        },
      ],
    };
    state.apply
      .mockResolvedValueOnce({ _tag: "Success", value: { ...snapshot, change } })
      .mockResolvedValueOnce({
        _tag: "Success",
        value: { ...snapshot, change: { ...change, preview: false } },
      });
    await act(() => named("Enable").props.onClick());
    expect(state.apply).toHaveBeenLastCalledWith({
      environmentId: mac,
      input: { action: "enable", connectionId: "copilot:abc", preview: true },
    });
    await act(() => named("Save").props.onClick());
    expect(state.apply).toHaveBeenLastCalledWith({
      environmentId: mac,
      input: { action: "enable", connectionId: "copilot:abc", review: "receipt" },
    });
    expect(state.query.refresh).toHaveBeenCalled();
  },
);
it("previews a change, saves it after review, and offers Undo", async () => {
  const change = {
    preview: true,
    files: [{ tool: "Cursor", path: "~/.cursor/mcp.json", lines: ["Remove docs"] }],
    review: "review-cursor",
  };
  state.apply
    .mockResolvedValueOnce({ _tag: "Success", value: { ...snapshot, change } })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { ...snapshot, change: { ...change, preview: false, id: "1760000000000-abcdef12" } },
    })
    .mockResolvedValueOnce({ _tag: "Success", value: snapshot });
  state.query.data = {
    ...snapshot,
    plugins: [],
    otherTools: [
      {
        tool: "cursor",
        status: "read",
        connections: [{ id: "cursor:abc", name: "docs", transport: "stdio", state: "configured" }],
      },
    ],
  };
  await renderPanel();
  await compare();
  const byLabel = (label: string) =>
    renderer.root.findAll((n) => n.type === "button" && n.props["aria-label"] === label)[0]!;
  await act(() => byLabel("docs Cursor details").props.onClick());
  await act(() => byLabel("Remove: docs").props.onClick());
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: mac,
    input: { action: "remove", connectionId: "cursor:abc", preview: true },
  });
  expect(text()).toContain("Review the change");
  expect(text()).toContain("~/.cursor/mcp.json");
  const button = (label: string) =>
    renderer.root
      .findAllByType("button")
      .find((b) => JSON.stringify(b.props.children) === JSON.stringify(label))!;
  await act(() => button("Save").props.onClick());
  // The save carries the review, so a file changed since the preview is refused.
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: mac,
    input: { action: "remove", connectionId: "cursor:abc", review: "review-cursor" },
  });
  expect(text()).toContain("Saved to 1 file.");
  await act(() => button("Undo").props.onClick());
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: mac,
    input: { action: "undo", changeId: "1760000000000-abcdef12" },
  });
  expect(text()).not.toContain("Saved to");
});
it("hides prior success on failure and distinguishes loading", async () => {
  state.query.error = "Unavailable";
  await renderPanel();
  expect(text()).toContain("Could not inspect");
  expect(text()).not.toContain("No MCP declarations");
  // The account's group asks the machine on its own, so a failed file read does not hide it.
  expect(text()).toContain("[claude.ai group]");
  state.query = { ...state.query, error: null, data: null, isPending: true };
  await act(() => renderer.update(<NativeConnectionsPanel environmentId={mac} />));
  expect(text()).toContain("Reading native");
  expect(text()).toContain("[claude.ai group]");
  expect(renderer.root.findByType("button").props.disabled).toBe(true);
});
it("follows the page's machine and never falls back to another one", async () => {
  state.scope = { kind: "environment", environmentId: mac };
  await act(() => {
    renderer = create(<ConnectionsLibrarySettings />);
  });
  expect(state.request).toHaveBeenLastCalledWith({ environmentId: mac, input: {} });
  state.scope = { kind: "environment", environmentId: "remote" };
  await act(() => renderer.update(<ConnectionsLibrarySettings />));
  expect(state.request).toHaveBeenLastCalledWith({ environmentId: "remote", input: {} });
  // A machine that left the list is not replaced by the one that is still there.
  state.scope = { kind: "unavailable", message: "This environment is no longer available." };
  state.request.mockClear();
  await act(() => renderer.update(<ConnectionsLibrarySettings />));
  expect(text()).toContain("no longer available");
  expect(state.request).not.toHaveBeenCalled();
});
it("asks for a machine when none is connected", async () => {
  state.scope = { kind: "all" };
  await act(() => {
    renderer = create(<ConnectionsLibrarySettings />);
  });
  expect(text()).toContain("Connect a machine to see its MCP servers.");
  expect(state.request).not.toHaveBeenCalled();
});

it("shares a checked endpoint with the list and add review, never another machine", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [
      entry("codex", "renamed", { endpointId: "same" }),
      entry("claude", "renamed", { transport: "stdio" }),
      entry("claude", "program", { transport: "stdio" }),
      entry("codex", "other", { endpointId: "different", state: "disabled" }),
    ],
  };
  await renderTab();
  expect(byTestId("connector-overlap")).toHaveLength(0);
  expect(byTestId("sign-in-step")).toHaveLength(1);
  await act(() => byTestId("sign-in-step")[0]!.props.onToggle({ currentTarget: { open: true } }));
  expect(byTestId("sign-in-command")).toHaveLength(1);
  expect(text()).toContain("codex mcp login renamed");
  expect(state.apply).not.toHaveBeenCalled();
  state.apply.mockResolvedValueOnce({
    _tag: "Success",
    value: {
      status: "read",
      checkedAt: 1,
      connectors: [
        {
          name: "Unrelated name",
          address: "https://example.com",
          endpointId: "same",
          state: "connected",
        },
      ],
    },
  });
  await act(async () => state.check());
  expect(byTestId("connector-overlap")).toHaveLength(1);
  expect(text()).toContain("Claude Code on Mac also has this from your claude.ai account.");
  await act(() => labelled("Add: Higgsfield").props.onClick());
  state.apply.mockResolvedValueOnce({
    _tag: "Success",
    value: { change: { preview: true, review: "seen", endpointId: "same", files: [] } },
  });
  await act(() => named("Review").props.onClick());
  expect(byTestId("connector-overlap")).toHaveLength(2);
  expect(named("Add anyway")).toBeDefined();
  expect(named("Save on Mac")).toBeUndefined();
  await act(() =>
    renderer.update(<NativeConnectionsPanel environmentId={EnvironmentId.make("elsewhere")} />),
  );
  expect(byTestId("connector-overlap")).toHaveLength(0);
  expect(byTestId("add-review")).toHaveLength(0);
});

it("shows each tool's connection kind when the same name is both local and remote", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [entry("codex", "mixed", { transport: "stdio" }), entry("claude", "mixed")],
  };
  await renderTab();
  const tools = byTestId("server-row")[0]!.findByType("ul").findAllByType("li");
  expect(
    tools[0]!.findAll((node) => node.children.includes("Program on this machine")),
  ).toHaveLength(1);
  expect(tools[1]!.findAll((node) => node.children.includes("Web address"))).toHaveLength(1);
});

it("lists a server once with its kind, its tools and where other entries come from", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [
      entry("codex", "linear"),
      entry("claude", "linear", { state: "disabled", parked: true }),
      entry("codex", "figma", { plugin: "Figma", transport: "stdio" }),
      entry("claude", "notes", { state: "disabled", parked: true }),
    ],
  };
  await renderTab();
  const rows = byTestId("server-row");
  expect(rows).toHaveLength(3);
  const shown = (index: number) =>
    rows[index]!.findAll((n) => typeof n.type === "string")
      .flatMap((n) => n.children.filter((child) => typeof child === "string"))
      .join(" ");
  // The owner's own servers come first; the plugin's sits in its own group.
  expect(shown(2)).toContain("figma");
  expect(
    byTestId("server-group").map((group) => [
      group.props["data-group"],
      group.findAll((n) => n.props["data-testid"] === "server-row").length,
    ]),
  ).toEqual([
    ["own", 2],
    ["plugin", 1],
  ]);
  // A plugin's entry is not edited from the list.
  expect(labelled("Remove: figma")).toBeUndefined();
  // Off in one of two tools names the tool; off everywhere marks the row.
  expect(text()).toContain("Claude Code, off");
  expect(rows[1]!.findAll((n) => n.children.includes("Off"))).not.toEqual([]);
  // A server that is on carries no status chip.
  expect(rows[0]!.findAll((n) => n.children.includes("Added"))).toEqual([]);
  expect(labelled("Turn on: notes")).toBeDefined();
  expect(labelled("Turn off: notes")).toBeUndefined();
});
it("marks what the project's own folder declares on the Project page", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [
      entry("claude", "docs", { sourceId: "claude-project", scope: "project" }),
      entry("codex", "linear"),
    ],
  };
  await renderPanel();
  expect(byTestId("built-in-tools")).toEqual([]);
  const rows = byTestId("server-row");
  // The owner's own server first, then the project's group.
  expect(rows[1]!.findAll((n) => n.children.includes("This project"))).not.toEqual([]);
  expect(rows[0]!.findAll((n) => n.children.includes("This project"))).toEqual([]);
  expect(text()).toContain("Claude Code: from this project's folder");
  expect(labelled("Remove: docs")).toBeUndefined();
});
it("turns a server off in two tools with one review and an Undo per tool", async () => {
  const file = (tool: string, path: string) => ({ tool, path, lines: ["Turn off linear"] });
  const preview = (tool: string, path: string) => ({
    _tag: "Success",
    value: {
      ...snapshot,
      change: { preview: true, files: [file(tool, path)], review: `review-${tool}` },
    },
  });
  const saved = (tool: string, path: string, id: string) => ({
    _tag: "Success",
    value: { ...snapshot, change: { preview: false, id, files: [file(tool, path)] } },
  });
  state.apply
    .mockResolvedValueOnce(preview("Codex", "~/.codex/config.toml"))
    .mockResolvedValueOnce(preview("Claude Code", "~/.claude.json"))
    .mockResolvedValueOnce(saved("Codex", "~/.codex/config.toml", "change-codex"))
    .mockResolvedValueOnce(saved("Claude Code", "~/.claude.json", "change-claude"))
    .mockResolvedValueOnce({ _tag: "Success", value: snapshot });
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [entry("codex", "linear"), entry("claude", "linear")],
  };
  await renderTab();
  await act(() => labelled("Turn off: linear").props.onClick());
  expect(state.apply.mock.calls.map((call) => call[0].input)).toEqual([
    { action: "disable", connectionId: "codex:codex-user:linear", preview: true },
    { action: "disable", connectionId: "claude:claude-user:linear", preview: true },
  ]);
  // One review names each tool's own file.
  expect(byTestId("change-preview")).toHaveLength(1);
  expect(text()).toContain("~/.codex/config.toml");
  expect(text()).toContain("~/.claude.json");
  await act(() => named("Save").props.onClick());
  // Each tool's save carries its own preview's review.
  expect(state.apply.mock.calls.slice(2).map((call) => call[0].input)).toEqual([
    { action: "disable", connectionId: "codex:codex-user:linear", review: "review-Codex" },
    {
      action: "disable",
      connectionId: "claude:claude-user:linear",
      review: "review-Claude Code",
    },
  ]);
  expect(byTestId("change-preview")).toEqual([]);
  expect(labelled("Undo: Codex")).toBeDefined();
  expect(labelled("Undo: Claude Code")).toBeDefined();
  await act(() => labelled("Undo: Claude Code").props.onClick());
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: mac,
    input: { action: "undo", changeId: "change-claude" },
  });
  // The row keeps what the last apply did: Codex still offers its own Undo.
  expect(labelled("Undo: Claude Code")).toBeUndefined();
  expect(text()).toContain("Undone");
  expect(labelled("Undo: Codex")).toBeDefined();
});
it("keeps the failure reason and the successful tool's Undo after a partial save", async () => {
  const file = { tool: "Persi", path: "parked.json", lines: ["Turn off linear"] };
  const preview = {
    _tag: "Success",
    value: { ...snapshot, change: { preview: true, files: [file] } },
  };
  state.apply
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { ...snapshot, change: { preview: false, id: "change-claude", files: [file] } },
    });
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [entry("codex", "linear"), entry("claude", "linear")],
  };
  await renderTab();
  await act(() => labelled("Turn off: linear").props.onClick());
  expect(byTestId("change-preview")[0]!.findAllByType("li")).toHaveLength(1);
  await act(() => named("Save").props.onClick());
  expect(text()).toContain("Not changed");
  expect(text()).toContain("did not confirm the change");
  expect(labelled("Undo: Codex")).toBeUndefined();
  expect(labelled("Undo: Claude Code")).toBeDefined();
});
it("writes nothing when one tool's preview is refused", async () => {
  state.apply
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { ...snapshot, change: { preview: true, files: [] } },
    })
    .mockRejectedValueOnce(new Error("offline"));
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [entry("codex", "linear"), entry("claude", "linear")],
  };
  await renderTab();
  await act(() => labelled("Remove: linear").props.onClick());
  expect(state.apply).toHaveBeenCalledTimes(2);
  expect(byTestId("change-preview")).toEqual([]);
  expect(text()).toContain("did not confirm the change");
});
it("collapses plugin servers on a long list and opens them for a search or a filter", async () => {
  const plugins = Array.from({ length: 9 }, (_, index) =>
    entry("codex", `plugin-${index}`, {
      plugin: `Plugin ${index}`,
      ...(index === 3 ? { state: "disabled" } : {}),
    }),
  );
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [entry("codex", "linear"), ...plugins],
  };
  await renderTab();
  const header = (group: string) =>
    byTestId("server-group")
      .find((node) => node.props["data-group"] === group)!
      .find((n) => n.type === "button");
  // Only the owner's own server shows; the plugin group previews its first names.
  expect(byTestId("server-row")).toHaveLength(1);
  expect(header("plugin").props["aria-expanded"]).toBe(false);
  expect(text()).toContain("plugin-0, plugin-1, plugin-2, plugin-3");
  await act(() => header("plugin").props.onClick());
  expect(header("plugin").props["aria-expanded"]).toBe(true);
  expect(byTestId("server-row")).toHaveLength(10);
  await act(() => header("plugin").props.onClick());
  expect(byTestId("server-row")).toHaveLength(1);
  // The Off filter shows the one off server, inside its collapsed group.
  const filter = (label: string) =>
    renderer.root.find(
      (n) =>
        n.type === "button" && n.props["aria-pressed"] !== undefined && n.children.includes(label),
    );
  expect(filter("All").props["aria-pressed"]).toBe(true);
  await act(() => filter("Off").props.onClick());
  expect(filter("Off").props["aria-pressed"]).toBe(true);
  expect(byTestId("server-row")).toHaveLength(1);
  expect(text()).toContain("plugin-3");
  // While a filter is on, group headers are titles, not toggles.
  expect(
    byTestId("server-group").flatMap((g) =>
      g.findAll((n) => n.props["aria-expanded"] !== undefined),
    ),
  ).toEqual([]);
  await act(() => filter("Added").props.onClick());
  expect(byTestId("server-row")).toHaveLength(9);
  await act(() => filter("All").props.onClick());
  // The group stays as the person left it once the filter is off.
  expect(header("plugin").props["aria-expanded"]).toBe(false);
  // A space is not a search.
  await act(() =>
    renderer.root.find((n) => n.type === "input").props.onChange({ target: { value: " " } }),
  );
  expect(header("plugin").props["aria-expanded"]).toBe(false);
  // A search reaches into the collapsed group too.
  const search = renderer.root.find((n) => n.type === "input");
  await act(() => search.props.onChange({ target: { value: "plugin-7" } }));
  expect(byTestId("server-row")).toHaveLength(1);
  expect(text()).toContain("plugin-7");
});
it("keeps a group the person opened open when the list gets shorter", async () => {
  const plugins = (count: number) =>
    Array.from({ length: count }, (_, index) => entry("codex", `plugin-${index}`, { plugin: "P" }));
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [entry("codex", "linear"), ...plugins(8)],
  };
  await renderTab();
  const header = () =>
    byTestId("server-group")
      .find((node) => node.props["data-group"] === "plugin")!
      .find((n) => n.type === "button");
  expect(header().props["aria-expanded"]).toBe(false);
  await act(() => header().props.onClick());
  expect(header().props["aria-expanded"]).toBe(true);
  // Down to 8 servers, where nothing starts collapsed: the group stays open.
  state.query = {
    ...state.query,
    data: { ...snapshot, plugins: [], connections: [entry("codex", "linear"), ...plugins(7)] },
  };
  await act(() => renderer.update(<NativeConnectionsPanel environmentId={mac} />));
  expect(header().props["aria-expanded"]).toBe(true);
  expect(byTestId("server-row")).toHaveLength(8);
});
it("says a filter, not the search, left nothing to show", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: [
      entry("codex", "linear", { state: "disabled" }),
      ...Array.from({ length: 9 }, (_, index) => entry("codex", `s-${index}`)),
    ],
  };
  await renderTab();
  const filter = (label: string) =>
    renderer.root.find(
      (n) =>
        n.type === "button" && n.props["aria-pressed"] !== undefined && n.children.includes(label),
    );
  await act(() => filter("Off").props.onClick());
  expect(byTestId("server-row")).toHaveLength(1);
  state.query = {
    ...state.query,
    data: {
      ...snapshot,
      plugins: [],
      connections: [
        entry("codex", "linear"),
        ...Array.from({ length: 9 }, (_, index) => entry("codex", `s-${index}`)),
      ],
    },
  };
  await act(() => renderer.update(<NativeConnectionsPanel environmentId={mac} />));
  expect(text()).toContain("No server matches this filter.");
  // The filter stays, so the person can go back to All.
  await act(() => filter("All").props.onClick());
  expect(byTestId("server-row")).toHaveLength(10);
});
it("shows no group headers or Off filter when every server has one source and is on", async () => {
  state.query.data = {
    ...snapshot,
    plugins: [],
    connections: Array.from({ length: 12 }, (_, index) =>
      entry("codex", `plugin-${index}`, { plugin: "Plugin" }),
    ),
  };
  await renderTab();
  expect(byTestId("server-row")).toHaveLength(12);
  expect(byTestId("server-group")[0]!.findAll((n) => n.type === "button")).toEqual([]);
  expect(
    renderer.root.findAll(
      (n) =>
        n.type === "button" && n.props["aria-pressed"] !== undefined && n.children.includes("Off"),
    ),
  ).toEqual([]);
});
it.each(["mayWrite", "mayOperate"] as const)("needs %s for server list edits", async (scope) => {
  state.query.data = { ...snapshot, plugins: [], connections: [entry("codex", "linear")] };
  state[scope] = false;
  await renderTab();
  expect(byTestId("server-row")).toHaveLength(1);
  expect(labelled("Remove: linear")).toBeUndefined();
  expect(named("Enter details by hand")).toBeUndefined();
  expect(byTestId("add-server")).toEqual([]);
  expect(byTestId("add-server-update")).toEqual([]);
});
