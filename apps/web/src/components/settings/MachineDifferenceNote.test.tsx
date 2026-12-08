import { act } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  scopeKind: "all" as string,
  run: vi.fn(),
  plan: vi.fn((...args: unknown[]) => ({ args })),
  selectScope: vi.fn(),
  targets: [] as unknown[],
  environments: [] as unknown[],
}));

const opus = { instanceId: "claudeAgent", model: "claude-opus-5-5" };
const sol = { instanceId: "codex", model: "gpt-6.2-sol" };
const machine = (id: string, label: string) => ({
  environmentId: id,
  label,
  connection: { phase: "connected" },
  serverConfig: {
    providers: [
      {
        instanceId: "claudeAgent",
        displayName: "Claude",
        models: [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5" }],
      },
      {
        instanceId: "codex",
        displayName: "Codex",
        models: [{ slug: "gpt-6.2-sol", name: "GPT-6.2-Sol" }],
      },
    ],
  },
});

vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    scope: { kind: state.scopeKind, environmentIds: [] },
    search: {},
    targets: state.targets,
    environments: state.environments,
    environment: state.environments[0] ?? null,
    selectScope: state.selectScope,
  }),
}));
vi.mock("./useNamedEnvironments", () => ({
  useNamedEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("./useScopedSettings", () => ({ useRunScopedPlan: () => state.run }));
vi.mock("./scopedSettings", () => ({ planScopedSettingsPatch: state.plan }));

import { MachineDifferenceNote } from "./MachineDifferenceNote";

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

describe("MachineDifferenceNote (1709)", () => {
  let renderer: ReactTestRenderer | null = null;
  const render = () => {
    act(() => {
      renderer = create(
        <MachineDifferenceNote settingKey="defaultModelSelection" title="Default model" />,
      );
    });
    return renderer!;
  };
  beforeEach(() => {
    state.scopeKind = "all";
    state.run = vi.fn();
    state.plan.mockClear();
    state.selectScope = vi.fn();
    const m4 = machine("m4", "M4");
    const m5 = machine("m5", "M5");
    const m1 = { ...machine("m1", "M1"), connection: { phase: "disconnected" } };
    state.environments = [m5, m4, m1];
    state.targets = [
      { environmentId: "m5", label: "M5", settings: { defaultModelSelection: sol } },
      { environmentId: "m4", label: "M4", settings: { defaultModelSelection: opus } },
    ];
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
  });

  it("names which machine runs which model and the machine it cannot reach", () => {
    const root = render().root;
    const values = root.findAll(
      (node) => node.props["data-machine-difference-value"] !== undefined,
    );
    expect(values.map(text)).toEqual([
      expect.stringContaining("M5: GPT-6.2-Sol on Codex"),
      expect.stringContaining("M4: Claude Opus 5.5 on Claude"),
    ]);
    expect(
      text(root.find((node) => node.props["data-machine-difference"] !== undefined)),
    ).toContain("Not connected, so not updated: M1.");
  });

  it("writes the picked value to every machine", () => {
    const root = render().root;
    const buttons = root.findAll(
      (node) => node.type === "button" && text(node) === "Use this on all machines",
    );
    act(() => buttons[1]!.props.onClick());
    expect(state.plan).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "all" }),
      state.environments,
      {
        defaultModelSelection: opus,
      },
    );
    expect(state.run).toHaveBeenCalledTimes(1);
  });

  it("offers a model for every machine only where each machine lists it", () => {
    state.environments = [
      machine("m5", "M5"),
      {
        ...machine("m4", "M4"),
        serverConfig: {
          providers: [
            {
              instanceId: "claudeAgent",
              displayName: "Claude",
              models: [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5" }],
            },
          ],
        },
      },
    ];
    const root = render().root;
    const values = root.findAll(
      (node) => node.props["data-machine-difference-value"] !== undefined,
    );
    // M4 has no Codex, so Sol cannot go to every machine; Opus can.
    expect(text(values[0]!)).toContain("Not available on M4");
    expect(values[1]!.findAll((node) => node.type === "button")).toHaveLength(1);
  });

  it("switches the page to this machine for a change that stays there", () => {
    const root = render().root;
    const button = root.find(
      (node) =>
        node.type === "button" && node.props["data-machine-difference-this-machine"] !== undefined,
    );
    act(() => button.props.onClick());
    expect(state.selectScope).toHaveBeenCalledWith({ machine: "m5" });
  });

  it("says nothing when the machines agree or the page shows one machine", () => {
    state.targets = state.targets.map((target) => ({
      ...(target as object),
      settings: { defaultModelSelection: opus },
    }));
    expect(render().toJSON()).toBeNull();
    act(() => renderer?.unmount());
    state.targets = [
      { environmentId: "m5", label: "M5", settings: { defaultModelSelection: sol } },
      { environmentId: "m4", label: "M4", settings: { defaultModelSelection: opus } },
    ];
    state.scopeKind = "environment";
    expect(render().toJSON()).toBeNull();
  });
});
