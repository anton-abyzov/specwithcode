import {
  DEFAULT_SERVER_SETTINGS,
  type ModelLanes,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// An empty Complex track and "Use Daily when Complex has no model" (1934), over the real
// Button and Switch. Only what the page reads and saves is faked.
const state = vi.hoisted(() => ({
  settings: {} as typeof DEFAULT_SERVER_SETTINGS,
  update: vi.fn(),
  providers: [] as ServerProvider[],
  capable: true,
  mixedWords: null as null | { label: string; hint: string },
}));

vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: [
      {
        environmentId: "mac",
        serverConfig: {
          providers: state.providers,
          environment: { capabilities: state.capable ? { emptyComplexTrack: true } : {} },
        },
      },
    ],
  }),
}));
vi.mock("../../state/server", () => ({
  EMPTY_SERVER_PROVIDERS: [],
  serverEnvironment: { refreshProviders: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({ scope: { kind: "environment" }, target: { environmentId: "mac" } }),
}));
vi.mock("./settingsLayout", () => ({
  PolicyTooltip: ({ children, label }: { children: ReactNode; label?: string }) => (
    <span data-tooltip={label}>{children}</span>
  ),
  SETTINGS_PICKER_TRIGGER_CLASSNAME: "",
  useRelativeTimeTick: () => Date.parse("2026-12-18T12:00:00.000Z"),
}));
vi.mock("./useScopedSettings", () => ({
  useScopedSettings: () => state.settings,
  useScopedSettingsMixed: () => false,
  useUpdateScopedSettings: () => state.update,
}));
vi.mock("./useMixedSwitch", () => ({ useMixedSwitch: () => state.mixedWords }));
// The picker hands its pick straight to the card, without the popup machinery.
vi.mock("../chat/ProviderModelPicker", () => ({
  ProviderModelPicker: (props: {
    triggerAriaLabel: string;
    onInstanceModelChange: (instanceId: string, model: string) => void;
  }) => (
    <button
      type="button"
      aria-label={props.triggerAriaLabel}
      onClick={() => props.onInstanceModelChange("claudeAgent", "claude-fable-5-2")}
    />
  ),
}));
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render }: { render: ReactNode }) => <>{render}</>,
  TooltipPopup: () => null,
}));

import { ModelTracksSettings } from "./ModelTracksSettings";
import { ProjectPartMode } from "./projectPartMode";

function provider(
  id: string,
  driver: string,
  models: ReadonlyArray<{ slug: string; name: string }>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName: id,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: models.map((model) => ({ ...model, isCustom: false, capabilities: null })),
  } as unknown as ServerProvider;
}

// Fable runs here; GPT-6.3 Astra, the built-in Complex's second row, does not.
const claude = provider("claudeAgent", "claudeAgent", [
  { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { slug: "claude-fable-5-2", name: "Claude Fable 5.2" },
]);
const fable = { instanceId: claude.instanceId, model: "claude-fable-5-2" };

const lanes = (value: Partial<ModelLanes>) =>
  ({ routine: [], complex: [], ...value }) as unknown as ModelLanes;
const card = (root: ReactTestInstance, id: string) =>
  root.find((node) => node.type === "section" && node.props.id === `model-track-${id}`);
const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join(" ");
const button = (root: ReactTestInstance, name: string) =>
  root.find((node) => node.type === "button" && text(node).trim() === name);
const byLabel = (root: ReactTestInstance, label: string) =>
  root.find((node) => node.type === "button" && node.props["aria-label"] === label);
/** The switch as the card renders it: its checked, mixed and change props. */
const dailySwitch = (root: ReactTestInstance) =>
  root.findAll(
    (node) =>
      typeof node.type !== "string" &&
      node.props["aria-label"] === "Use Daily when Complex has no model" &&
      node.props.onCheckedChange !== undefined,
  )[0]!;
const lastLanes = () => state.update.mock.lastCall?.[0].modelLanes as Record<string, unknown>;

describe("ModelTracksSettings with an empty Complex track", () => {
  let renderer: ReactTestRenderer | null = null;
  const render = (part?: string) => {
    act(() => {
      const page = <ModelTracksSettings sources={false} />;
      renderer = create(
        part === undefined ? page : <ProjectPartMode label={part}>{page}</ProjectPartMode>,
      );
    });
    return renderer!.root;
  };

  beforeEach(() => {
    state.providers = [claude];
    state.settings = { ...DEFAULT_SERVER_SETTINGS, modelLanes: lanes({}) };
    state.update = vi.fn();
    state.capable = true;
    state.mixedWords = null;
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
  });

  it("saves Complex as empty by choice when its last runnable row is removed, and says so first", () => {
    const root = render();
    const complex = card(root, "complex");
    expect(text(complex)).toContain("Removing Claude Fable 5.2 leaves this track with no models.");
    expect(text(complex)).toContain("Other changes save it as yours without GPT-6.3 Astra");
    expect(text(complex)).not.toContain("Changing this list saves it as yours");
    act(() => byLabel(complex, "Remove Claude Fable 5.2").props.onClick());
    expect(lastLanes()).toEqual({ complex: [], complexEmpty: true });
  });

  it("saves the empty state as the project's own inside the project's Complex part", () => {
    const root = render("Complex track");
    const complex = card(root, "complex");
    // A part has no built-in reset of its own, but the empty state still says so.
    expect(text(complex)).toContain("Removing Claude Fable 5.2 leaves this track with no models.");
    act(() => byLabel(complex, "Remove Claude Fable 5.2").props.onClick());
    expect(lastLanes()).toEqual({ complex: [], complexEmpty: true });
  });

  it("shows the empty-state row with the switch on, and offers the built-in order back", () => {
    state.settings = { ...state.settings, modelLanes: lanes({ complexEmpty: true }) };
    const root = render();
    const complex = card(root, "complex");
    const row = complex.find((node) => node.props["data-track-empty"] === true);
    expect(text(row)).toBe("No models. Hard work starts on the Daily track.");
    // No built-in rows, and no note about saving a list.
    expect(complex.findAll((node) => node.type === "li")).toHaveLength(0);
    expect(text(complex)).not.toContain("Claude Fable 5.2");
    expect(text(complex)).not.toContain("saves it as yours");
    act(() => button(complex, "Use the built-in order").props.onClick());
    expect(lastLanes()).toEqual({ complex: [], complexEmpty: false });
  });

  it("says hard work does not start when the switch is off", () => {
    state.settings = {
      ...state.settings,
      modelLanes: lanes({ complexEmpty: true, complexFallsBackToDaily: false }),
    };
    const row = card(render(), "complex").find((node) => node.props["data-track-empty"] === true);
    expect(text(row)).toBe(
      "No models. Hard work does not start until you add a model, turn on Use Daily, or name a model.",
    );
  });

  it("leaves the empty state when a model is added", () => {
    state.settings = { ...state.settings, modelLanes: lanes({ complexEmpty: true }) };
    const complex = card(render(), "complex");
    act(() => byLabel(complex, "Add model to Complex").props.onClick());
    expect(lastLanes()).toEqual({ complex: [fable], complexEmpty: false });
  });

  it("offers the built-in order from the empty state inside a project part", () => {
    state.settings = { ...state.settings, modelLanes: lanes({ complexEmpty: true }) };
    const complex = card(render("Complex track"), "complex");
    act(() => button(complex, "Use the built-in order").props.onClick());
    expect(lastLanes()).toEqual({ complex: [], complexEmpty: false });
  });

  it("writes the Daily switch, on by default and shown with models too", () => {
    const root = render();
    const toggle = dailySwitch(card(root, "complex"));
    expect(toggle.props.checked).toBe(true);
    expect(toggle.props.mixed).toBe(false);
    expect(
      card(root, "complex").find(
        (node) => node.props["data-tooltip"] === "About Use Daily when Complex has no model",
      ),
    ).toBeTruthy();
    act(() => toggle.props.onCheckedChange(false));
    expect(lastLanes()).toEqual({ complexFallsBackToDaily: false });

    state.settings = { ...state.settings, modelLanes: lanes({ complexFallsBackToDaily: false }) };
    act(() => renderer?.unmount());
    const off = dailySwitch(card(render(), "complex"));
    expect(off.props.checked).toBe(false);
    act(() => off.props.onCheckedChange(true));
    expect(lastLanes()).toEqual({ complexFallsBackToDaily: true });
  });

  it("shows the switch as mixed when the machines differ", () => {
    state.mixedWords = { label: "On for M5", hint: "Off on m4" };
    const toggle = dailySwitch(card(render(), "complex"));
    expect(toggle.props.mixed).toBe(true);
    expect(toggle.props.mixedWords).toEqual(state.mixedWords);
  });

  it("keeps today's behaviour on a server without the empty Complex track", () => {
    state.capable = false;
    const root = render();
    const complex = card(root, "complex");
    expect(
      complex.findAll((node) => node.props["data-complex-daily-switch"] === true),
    ).toHaveLength(0);
    expect(text(complex)).not.toContain("leaves this track with no models");
    expect(text(complex)).toContain("Changing this list saves it as yours without GPT-6.3 Astra");
    act(() => byLabel(complex, "Remove Claude Fable 5.2").props.onClick());
    // An empty list: the built-in order, as before.
    expect(lastLanes()).toEqual({ complex: [] });
  });

  it("does not empty Daily: removing its last row keeps the built-in order", () => {
    state.settings = {
      ...state.settings,
      modelLanes: lanes({ routine: [{ instanceId: claude.instanceId, model: "claude-opus-5-5" }] }),
    };
    const daily = card(render(), "daily");
    act(() => byLabel(daily, "Remove Claude Opus 5.5").props.onClick());
    expect(lastLanes()).toEqual({ routine: [] });
  });
});
