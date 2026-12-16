import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentPermissionReport,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, it, expect, vi } from "vite-plus/test";
import { HandsSteps } from "./HandsWelcome";

vi.mock("../../i18n", () => ({
  useTx: () => (s: string, values: Record<string, string>) =>
    s.replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? ""),
}));
vi.mock("../../hooks/useSettings", () => ({
  usePrimarySettings: () => ({
    provider: "elevenlabs",
    elevenLabsApiKey: "saved",
    elevenLabsVoiceId: "sample",
  }),
}));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironment: () => null }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../studio/VoiceSettings", () => ({ VoiceSettings: () => null }));
vi.mock("./LiveAgentSettings", () => ({ statusReasonText: () => "check setup" }));
vi.mock("../ui/dialog", () => ({ DialogTitle: "h2", DialogDescription: "p" }));
vi.mock("../ui/input", () => ({ Input: "input" }));
vi.mock("../ui/button", () => ({ Button: "button" }));

let tree: ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  vi.unstubAllGlobals();
});
const ok = <T,>(value: T) => ({ ok: true as const, value });
async function mount(initial: Partial<LiveAgentConfig> = {}, granted = true) {
  const events = new EventTarget();
  vi.stubGlobal("window", events);
  vi.stubGlobal("document", { hasFocus: () => false });
  let config: LiveAgentConfig = { ...LIVE_AGENT_DEFAULT_CONFIG, ...initial };
  const report: LiveAgentPermissionReport = {
    hasRehearsal: true,
    permissions: {
      screen: granted ? "granted" : "missing",
      accessibility: "granted",
      inputMonitoring: "notRequired",
      microphone: "granted",
      speech: "granted",
    },
    required: ["accessibility", "screen"],
    ready: granted,
    modes: [],
  };
  const bridge = {
    getConfig: vi.fn(async () => ok(config)),
    saveConfig: vi.fn(async (p: LiveAgentConfigPatch) =>
      ok((config = { ...config, ...p, version: config.version + 1 })),
    ),
    status: vi.fn(async () =>
      ok<LiveAgentStatus>({
        ...config,
        session: null,
        spentUsd: 0,
        recipients: ["OpenAI"],
        ready: !!config.consent,
        ...(config.consent ? {} : { reason: config.model ? "consent_required" : "no_model" }),
      }),
    ),
    start: vi.fn(async () => ok({ state: "started" as const })),
    permissions: vi.fn(async () => ok(report)),
    permissionAction: vi.fn(async () => ok(report)),
    visionModels: vi.fn(async () => ok(["gpt-5.4"])),
  };
  const close = vi.fn();
  await act(async () => {
    tree = create(<HandsSteps bridge={bridge} onClose={close} advanced={vi.fn()} />);
  });
  const click = (label: string) =>
    act(async () => {
      const button = tree.root.findAllByType("button").find((el) => el.children.includes(label));
      expect(button, label).toBeDefined();
      expect(button!.props.disabled).not.toBe(true);
      button!.props.onClick();
    });
  return { bridge, close, events, click, report };
}

it("rehearses the saved sample without a paid synthesis, desktop session or consent", async () => {
  const { bridge, events, click, report } = await mount();
  expect(bridge.permissions).not.toHaveBeenCalled();
  await click("Just try voice");
  const deferred = Promise.withResolvers<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(deferred.promise);
  await click("Try ElevenLabs demo");
  expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "rehearsalCheck");
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  expect(bridge.permissions).toHaveBeenCalledTimes(1);
  await act(async () => {
    deferred.resolve(ok(report));
  });
  expect(bridge.permissionAction).toHaveBeenCalledTimes(1);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
});
it("opens the macOS list and rechecks on focus, without assuming a grant", async () => {
  const { bridge, events, click, report } = await mount({}, false);
  await click("Enable Hands");
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
  expect(JSON.stringify(tree.toJSON())).toContain("Show in Finder");
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, ready: true, permissions: { ...report.permissions, screen: "granted" } }),
  );
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  await click("Continue");
  expect(JSON.stringify(tree.toJSON())).toContain("Control + Option + H");
  expect(bridge.start).not.toHaveBeenCalled();
});
it("uses only listed models, binds the rate pair and waits for explicit consent", async () => {
  const { bridge, click, close } = await mount({
    enabled: true,
    hasKey: true,
    shortcut: "Control+Alt+K",
  });
  await click("Continue");
  await click("Continue");
  expect(JSON.stringify(tree.toJSON())).toContain("Control + Option + K");
  await click("Continue");
  await click("Skip voice");
  expect(bridge.visionModels).not.toHaveBeenCalled();
  await click("Check available models");
  expect(JSON.stringify(tree.toJSON())).not.toContain("Astra");
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledWith({
    model: "gpt-5.4",
    prices: { inputPerM: 2.5, outputPerM: 15 },
  });
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and start");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    consent: { recipients: ["OpenAI"], version: 1 },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
it("will not approve a different model saved during review", async () => {
  const { bridge, click } = await mount({ enabled: true, hasKey: true, model: "gpt-5.4" });
  await click("Continue");
  await click("Continue");
  await click("Continue");
  await click("Skip voice");
  bridge.getConfig.mockResolvedValueOnce(ok({ ...LIVE_AGENT_DEFAULT_CONFIG, version: 12 }));
  await click("Agree and start");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});
