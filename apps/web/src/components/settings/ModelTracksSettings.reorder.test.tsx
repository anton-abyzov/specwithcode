import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  settings: {} as typeof DEFAULT_SERVER_SETTINGS,
  update: vi.fn(),
  providers: [] as ServerProvider[],
}));

vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: [{ environmentId: "mac", serverConfig: { providers: state.providers } }],
  }),
}));
vi.mock("../../state/server", () => ({
  EMPTY_SERVER_PROVIDERS: [],
  serverEnvironment: { refreshProviders: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    scope: { kind: "environment" },
    target: { environmentId: "mac" },
  }),
}));
vi.mock("./settingsLayout", () => ({
  PolicyTooltip: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SETTINGS_PICKER_TRIGGER_CLASSNAME: "",
  useRelativeTimeTick: () => Date.parse("2026-11-18T12:00:00.000Z"),
}));
vi.mock("./useScopedSettings", () => ({
  useScopedSettings: () => state.settings,
  useScopedSettingsMixed: () => false,
  useUpdateScopedSettings: () => state.update,
}));
vi.mock("../chat/ProviderModelPicker", () => ({
  ProviderModelPicker: ({ triggerLabel }: { triggerLabel: string }) => <div>{triggerLabel}</div>,
}));
// The picker's levels and its change handler, without the popup machinery.
vi.mock("../ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: ReactNode;
    value: string | null;
    onValueChange: (value: string) => void;
  }) => (
    <div data-effort-value={value} data-on-change={onValueChange}>
      {children}
    </div>
  ),
  SelectTrigger: ({ children, ...props }: { children: ReactNode; "aria-label": string }) => (
    <button aria-label={props["aria-label"]}>{children}</button>
  ),
  SelectValue: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SelectPopup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <div data-level={value}>{children}</div>
  ),
}));

// The trigger's own element, without the popup machinery.
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render }: { render: ReactNode }) => <>{render}</>,
  TooltipPopup: () => null,
}));

import { ModelTracksSettings } from "./ModelTracksSettings";

function claudeAccount(id: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: id,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [
      { slug: "claude-opus-5-5", name: "Claude Opus 5.5", capabilities: null, isCustom: false },
      { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", capabilities: null, isCustom: false },
    ],
  } as unknown as ServerProvider;
}

const personal = claudeAccount("claudeAgent");
const work = claudeAccount("claudeWork");
const daily: ModelSelection[] = [
  { instanceId: personal.instanceId, model: "claude-opus-5-5" },
  { instanceId: personal.instanceId, model: "claude-sonnet-5-5" },
];
const altKey = (key: "ArrowUp" | "ArrowDown") => ({
  key,
  altKey: true,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  defaultPrevented: false,
  target: null,
  currentTarget: { contains: () => true },
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
});

describe("reordering a row's sources (1709)", () => {
  let renderer: ReactTestRenderer | null = null;
  const render = () => {
    act(() => {
      renderer = create(<ModelTracksSettings sources={false} />);
    });
    return renderer!.root;
  };
  beforeEach(() => {
    state.providers = [personal, work];
    state.settings = {
      ...DEFAULT_SERVER_SETTINGS,
      modelLanes: { routine: daily, complex: [] },
      defaultModelProviders: [personal.instanceId, work.instanceId],
    };
    state.update = vi.fn();
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
  });

  const openChain = (root: ReactTestInstance) => {
    const toggle = root.findAll(
      (node) => node.type === "button" && node.props["data-route-chain-toggle"] !== undefined,
    )[0]!;
    act(() => toggle.props.onClick());
  };
  const sourceRow = (root: ReactTestInstance, id: string) =>
    root.find((node) => node.type === "li" && node.props["data-sortable-row"] === id);

  it("shows a model's other sources and moves one to first with one save", () => {
    const root = render();
    openChain(root);
    const event = altKey("ArrowUp");
    act(() => sourceRow(root, work.instanceId).props.onKeyDown(event));
    // The row around it never moves too.
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(state.update).toHaveBeenCalledTimes(1);
    const saved = state.update.mock.lastCall?.[0].modelLanes.routine;
    expect(saved[0]).toMatchObject({ instanceId: work.instanceId, model: "claude-opus-5-5" });
    expect(saved[1]).toMatchObject({ instanceId: personal.instanceId, model: "claude-sonnet-5-5" });
  });

  it("leaves an Option-arrow inside a field to the field", () => {
    const root = render();
    openChain(root);
    const event = { ...altKey("ArrowUp"), target: { closest: () => ({}) } };
    act(() => sourceRow(root, work.instanceId).props.onKeyDown(event));
    expect(state.update).not.toHaveBeenCalled();
  });
});
