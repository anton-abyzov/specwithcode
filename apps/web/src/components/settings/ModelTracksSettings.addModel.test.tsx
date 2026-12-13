import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Pick = (instanceId: ProviderInstanceId, model: string) => void;
const state = vi.hoisted(() => ({
  settings: {} as typeof DEFAULT_SERVER_SETTINGS,
  update: vi.fn(),
  providers: [] as unknown[],
  pickers: new Map<string, (instanceId: never, model: string) => void>(),
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: [
      {
        environmentId: "mac",
        serverConfig: { providers: state.providers, settings: state.settings },
      },
    ],
  }),
}));
vi.mock("../../state/server", () => ({
  EMPTY_SERVER_PROVIDERS: [],
  serverEnvironment: { refreshProviders: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => () => Promise.resolve() }));
vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({ scope: { kind: "environment" }, target: { environmentId: "mac" } }),
}));
vi.mock("./useScopedSettings", () => ({
  useScopedSettings: () => state.settings,
  useScopedSettingsMixed: () => false,
  useUpdateScopedSettings: () => state.update,
}));
vi.mock("./settingsLayout", () => ({
  PolicyTooltip: () => null,
  SETTINGS_PICKER_TRIGGER_CLASSNAME: "",
  useRelativeTimeTick: () => Date.now(),
}));
// The real picker hands the page one source per model; the test presses it directly.
vi.mock("../chat/ProviderModelPicker", () => ({
  ProviderModelPicker: (props: { triggerAriaLabel: string; onInstanceModelChange: never }) => {
    state.pickers.set(props.triggerAriaLabel, props.onInstanceModelChange);
    return null;
  },
}));
vi.mock("../ui/switch", () => ({ Switch: () => null }));
vi.mock("../ui/badge", () => ({
  Badge: ({ children }: { children?: ReactNode }) => <span data-badge>{children}</span>,
}));
vi.mock("../ui/button", () => ({
  Button: ({ children, ...props }: { children?: ReactNode; "aria-label"?: string }) => (
    <button aria-label={props["aria-label"]}>{children}</button>
  ),
}));

import { ModelTracksSettings } from "./ModelTracksSettings";

const neon = "gemini-4-neon";
const copilotIcon = "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg";
function provider(
  id: string,
  driver: string,
  name: string,
  models: ReadonlyArray<string>,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName: name,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date().toISOString(),
    version: null,
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...over,
  } as ServerProvider;
}
const claude = provider("claudeAgent", "claudeAgent", "Claude Code", ["claude-fable-5-2"]);
const enterprise = provider("copilot-enterprise", "acpRegistry", "Copilot Enterprise", [neon], {
  iconUrl: copilotIcon,
});
const geminiCli = provider("acpRegistry_gemini", "acpRegistry", "Gemini CLI", [neon], {
  auth: { status: "authenticated", type: "gemini-api-key" },
});
const sel = (instanceId: string, model: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});

let renderer: ReactTestRenderer | undefined;
const textOf = (node: ReactTestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");
const pick = (track: string, instanceId: string, model: string) =>
  act(() =>
    (state.pickers.get(`Add model to ${track}`) as unknown as Pick)(
      ProviderInstanceId.make(instanceId),
      model,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const base = resolveProjectSettings(
    DEFAULT_SERVER_SETTINGS,
    ProjectId.make("p"),
    null,
    null,
  ).settings;
  state.settings = {
    ...base,
    modelLanes: {
      routine: [sel("claudeAgent", "claude-fable-5-2")],
      complex: [sel("claudeAgent", "claude-fable-5-2")],
    },
  } as typeof DEFAULT_SERVER_SETTINGS;
  state.update.mockReset();
  state.pickers.clear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

describe("ModelTracksSettings Add model (1629)", () => {
  it("adds a model picked on a per-use source on the subscription that lists it", () => {
    state.providers = [claude, geminiCli, enterprise];
    act(() => {
      renderer = create(<ModelTracksSettings tracks={["complex"]} />);
    });
    pick("Complex", "acpRegistry_gemini", neon);
    expect(state.update).toHaveBeenCalledTimes(1);
    const saved = state.update.mock.calls[0]![0].modelLanes.complex;
    expect(
      saved.map((entry: { instanceId: string; model: string }) => [entry.instanceId, entry.model]),
    ).toEqual([
      ["claudeAgent", "claude-fable-5-2"],
      ["copilot-enterprise", neon],
    ]);
    expect(textOf(renderer!.root)).not.toContain("billed per use");
  });

  it("refuses a model only per-use sources serve, and says so", () => {
    state.providers = [claude, geminiCli];
    act(() => {
      renderer = create(<ModelTracksSettings tracks={["complex"]} />);
    });
    pick("Complex", "acpRegistry_gemini", neon);
    expect(state.update).not.toHaveBeenCalled();
    expect(textOf(renderer!.root)).toContain(
      "Only sources billed per use serve that model here, so a track never starts work on it.",
    );
  });
});
