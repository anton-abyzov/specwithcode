import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  type BrowserBridgeCheck,
  type BrowserBridgeStatus,
  EnvironmentId,
} from "@specweave-studio/contracts";
import { ChromeSettings, diagnoseChrome, MachineChromeCard } from "./ChromeSettings";

const state = vi.hoisted(() => ({
  permitted: true,
  operate: true,
  connected: true,
  query: {
    data: null as unknown,
    error: null as string | null,
    isPending: false,
    refresh: vi.fn(),
  },
  search: {} as Record<string, string>,
  selectScope: vi.fn(),
  environments: [] as Array<{ environmentId: string; label: string }>,
  primary: null as string | null,
  request: vi.fn((input: unknown) => input),
  useQuery: vi.fn(),
  command: vi.fn(),
}));
vi.mock("../../studio/machineNickname", () => ({
  useMachineNickname: (_id: string, label?: string | null) => label ?? "",
  useMachineNicknames: () => (id: string, label?: string | null) => label ?? id,
  machineNickname: (id: string, label?: string | null) => label ?? id,
}));
vi.mock("../../studio/projectWorkspace", () => ({
  projectWorkspace: {
    browserBridgeStatus: state.request,
    browserBridgeTest: "test",
    browserBridgeReconnect: "reconnect",
  },
}));
vi.mock("./BrowserExtensionSettings", () => ({
  BrowserExtensionCard: ({
    machine,
    thisComputer,
  }: {
    machine: string;
    thisComputer?: string | null;
  }) => <section aria-label={`Chrome on ${machine}`} data-this-computer={thisComputer ?? "same"} />,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (input: unknown) => state.command(command, input),
}));
vi.mock("../../state/session", async () => {
  const { AuthTerminalOperateScope } = await import("@specweave-studio/contracts");
  return {
    useEnvironmentScope: (_id: unknown, scope: unknown) =>
      scope === AuthTerminalOperateScope ? state.operate : state.permitted,
  };
});
vi.mock("../../state/environments", () => ({
  useEnvironment: () => ({ connection: { phase: state.connected ? "connected" : "disconnected" } }),
  useEnvironments: () => ({ environments: state.environments }),
  usePrimaryEnvironmentId: () => state.primary,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => {
    state.useQuery(atom);
    return state.query;
  },
}));
vi.mock("./SettingsScopeContext", () => ({ useSettingsScope: () => state }));
vi.mock("./settingsLayout", () => ({
  SettingsPageContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SettingsSection: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <section aria-label={title}>{children}</section>
  ),
  useRelativeTimeTick: () => 0,
}));

const m4 = EnvironmentId.make("m4");
const status: BrowserBridgeStatus = {
  platform: "darwin",
  chrome: { installed: true, running: true },
  extension: { nativeHostInstalled: true, liveConnections: 2, pairedBrowserName: "m4 marketing" },
  claudeAccount: "owner@example.com",
  chromeProfiles: null,
  providers: [
    { provider: "claude", route: "built_in" },
    { provider: "codex", route: "own_extension" },
    { provider: "gemini", route: "not_set_up" },
  ],
  lastCheck: null,
};
const check = (state: BrowserBridgeCheck["state"], extra: Partial<BrowserBridgeCheck> = {}) =>
  ({
    state,
    browsers: [],
    checkedAt: "2026-10-16T09:00:00Z",
    durationMs: 900,
    ...extra,
  }) as BrowserBridgeCheck;

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.permitted = true;
  state.operate = true;
  state.connected = true;
  state.query = { data: status, error: null, isPending: false, refresh: vi.fn() };
  state.search = {};
  state.primary = null;
  state.environments = [
    { environmentId: "m4", label: "M4 Max" },
    { environmentId: "m1", label: "M1" },
  ];
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});
const text = () => JSON.stringify(renderer.toJSON());
const button = (label: string) =>
  renderer.root.findAll(
    (node) => node.props.onClick && [node.props.children].flat(2).includes(label),
  )[0]!;

describe("diagnoseChrome", () => {
  it("asks for Reconnect when hosts are alive but the bridge is not connected", () => {
    const result = diagnoseChrome(status, check("not_connected"), "M4 Max");
    expect(result?.action).toBe("reconnect");
    expect(result?.detail).toContain("owner@example.com");
    // The agent's Chrome profile keeps the earlier name.
    expect(result?.detail).toContain("SpecWithCode profile"); // persi-rename-keep
  });
});

describe("ChromeSettings this computer", () => {
  it("tells the card which computer you are on when another is picked", async () => {
    state.primary = "m4";
    state.search = { machine: "m1" };
    await act(() => {
      renderer = create(<ChromeSettings />);
    });
    expect(text()).toContain('"data-this-computer":"M4 Max"');
  });
});

describe("MachineChromeCard", () => {
  const render = () =>
    act(() => {
      renderer = create(<MachineChromeCard environmentId={m4} machine="M4 Max" />);
    });

  it("does not query an offline machine", async () => {
    state.connected = false;
    await render();
    expect(state.useQuery).toHaveBeenLastCalledWith(null);
    expect(text()).toContain("offline");
  });

  it("tests the connection and shows the round trip result", async () => {
    state.command.mockResolvedValue({
      _tag: "Success",
      value: check("connected", { tabCount: 2, browsers: [{ name: "m4 marketing", inUse: true }] }),
    });
    await render();
    await act(() => button("Test connection").props.onClick());
    expect(state.command).toHaveBeenCalledWith("test", { environmentId: m4, input: {} });
    expect(text()).toContain("Connected");
    expect(text()).toContain("2 agent tabs");
    expect(text()).toContain("in use");
    expect(state.query.refresh).toHaveBeenCalled();
  });

  it("explains a lost connection and offers Reconnect", async () => {
    state.query.data = { ...status, lastCheck: check("not_connected") };
    let resolve: (value: unknown) => void = () => {};
    state.command.mockReturnValue(new Promise((r) => (resolve = r)));
    await render();
    expect(text()).toContain("not connected");
    expect(button("Reconnect").props.variant).toBe("default");
    act(() => {
      void button("Reconnect").props.onClick();
    });
    expect(state.command).toHaveBeenCalledWith("reconnect", { environmentId: m4, input: {} });
    expect(text()).toContain("Waiting up to 2 minutes");
    await act(async () => resolve({ _tag: "Success", value: check("connected") }));
    expect(text()).not.toContain("Waiting up to 2 minutes");
  });

  it("disables checks for devices without terminal access", async () => {
    state.operate = false;
    await render();
    expect(button("Test connection").props.disabled).toBe(true);
    expect(button("Reconnect").props.disabled).toBe(true);
    expect(text()).toContain("not test it");
  });
});
