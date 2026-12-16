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
import { deferredPromise } from "../../../test/deferredPromise";
import type { HandsBridge } from "./liveAgentBridge";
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
    saveConfig: vi.fn<HandsBridge["saveConfig"]>(async (p: LiveAgentConfigPatch) =>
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
    permissions: vi.fn<HandsBridge["permissions"]>(async () => ok(report)),
    permissionAction: vi.fn<NonNullable<HandsBridge["permissionAction"]>>(async () => ok(report)),
    cancelVoiceCheck: vi.fn(async () => ok(null)),
    visionModels: vi.fn<NonNullable<HandsBridge["visionModels"]>>(async () => ok(["gpt-5.4"])),
  };
  const close = vi.fn();
  await act(async () => {
    tree = create(<HandsSteps bridge={bridge} onClose={close} advanced={vi.fn()} />);
  });
  const click = (label: string) =>
    act(async () => {
      const button = tree.root
        .findAllByType("button")
        .find((el) => el.children.includes(label) || el.props["aria-label"] === label);
      expect(button, label).toBeDefined();
      expect(button!.props.disabled).not.toBe(true);
      button!.props.onClick();
    });
  return { bridge, close, events, click, report };
}

it("retries a busy permission read in place without opening the mic or starting Hands", async () => {
  const { bridge, click, close } = await mount();
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "busy" });
  await click("Voice options");
  expect(JSON.stringify(tree.toJSON())).toContain("is busy");
  expect(JSON.stringify(tree.toJSON())).not.toContain("Try Mac voice");
  await click("Check again");
  expect(bridge.permissions).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(tree.toJSON())).toContain("Try Mac voice");
  expect(JSON.stringify(tree.toJSON())).not.toContain("is busy");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it("rehearses the saved sample without a paid synthesis, desktop session or consent", async () => {
  const { bridge, events, click, report } = await mount();
  expect(bridge.permissions).not.toHaveBeenCalled();
  await click("Voice options");
  const deferred = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(deferred.promise);
  await click("Try ElevenLabs demo");
  expect(bridge.permissionAction).toHaveBeenCalledWith(
    "microphone",
    "rehearsalCheck",
    expect.objectContaining({ id: expect.any(String) }),
  );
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
  vi.useFakeTimers();
  try {
    await act(async () => {
      events.dispatchEvent(new Event("focus"));
    });
    expect(JSON.stringify(tree.toJSON())).toContain("Screen Recording");
    expect(JSON.stringify(tree.toJSON())).toContain("Allowed");
    await act(async () => {
      vi.advanceTimersByTime(1_400);
    });
  } finally {
    vi.useRealTimers();
  }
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
  expect(JSON.stringify(tree.toJSON())).toContain("Control + Option + K");
  await click("Continue");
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

  bridge.getConfig.mockResolvedValueOnce(ok({ ...LIVE_AGENT_DEFAULT_CONFIG, version: 12 }));
  await click("Agree and start");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("cancels only its own mic check on dismissal and ignores late callbacks", async () => {
  const { bridge, click, report } = await mount();
  await click("Voice options");
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(delayed.promise);
  await click("Try ElevenLabs");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  expect(JSON.stringify(tree.toJSON())).toContain("Getting ready");
  expect(JSON.stringify(tree.toJSON())).not.toContain("Click the mic in the floating bar");
  act(() => ticket.onReady());
  expect(JSON.stringify(tree.toJSON())).not.toContain("Listening…");
  act(() => ticket.onSignal?.("listening"));
  expect(JSON.stringify(tree.toJSON())).toContain("Listening…");
  act(() => tree.unmount());
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledWith(ticket.id);
  await act(async () => {
    ticket.onReady();
    delayed.resolve(ok(report));
  });
  expect(bridge.permissions).toHaveBeenCalledTimes(1);
});

it("stops in place, ignores late events and can retry with a different voice", async () => {
  const { bridge, click, close } = await mount();
  await click("Voice options");
  const pending = deferredPromise<{ ok: false; error: "unavailable" }>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try ElevenLabs demo");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  act(() => ticket.onReady());
  await click("Cancel");
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
  expect(close).not.toHaveBeenCalled();
  await act(async () => {
    ticket.onReady();
    pending.resolve({ ok: false, error: "unavailable" });
  });
  expect(JSON.stringify(tree.toJSON())).not.toContain("could not reach");
  await click("Try Mac voice");
  expect(bridge.permissionAction.mock.calls[1]![2]!.id).not.toEqual(ticket.id);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("shows revoked speech access before blaming the ElevenLabs account", async () => {
  const { bridge, click, report } = await mount();
  await click("Voice options");
  bridge.permissionAction.mockResolvedValueOnce({ ok: false, error: "unavailable" });
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, speech: "missing" } }),
  );
  await click("Try ElevenLabs");
  expect(JSON.stringify(tree.toJSON())).toContain("Speech Recognition");
  expect(JSON.stringify(tree.toJSON())).not.toContain("Check your voice, key and usage");
});

it.each(["guide", "dry-run"] as const)(
  "preserves %s without showing mode tabs or requesting granted access",
  async (mode) => {
    const { bridge, click } = await mount({ mode }, false);
    await click("Enable Hands");
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ enabled: true });
    expect(tree.root.findAllByProps({ "aria-label": "Mode" })).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).not.toContain("Device Control and Data Access");
    await click("Allow");
    expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
  },
);

it("waits for the native preflight and skips access when the current grants suffice", async () => {
  const { bridge, click, report } = await mount();
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(delayed.promise);
  await click("Enable Hands");
  expect(JSON.stringify(tree.toJSON())).not.toContain("Allow access");
  await act(async () => delayed.resolve(ok(report)));
  expect(JSON.stringify(tree.toJSON())).toContain("Your shortcut");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
});

it("only transforms the scene on a spoken final, never on readiness, noise, or a successful IPC reply", async () => {
  const { bridge, click, report } = await mount();
  const state = () =>
    tree.root.findAllByType("div").find((el) => el.props["data-light"])?.props["data-light"];
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  expect(ticket.inline).toBe("silent");
  act(() => {
    ticket.onReady();
    ticket.onSignal?.("listening");
    ticket.onSignal?.(100);
    ticket.onSignal?.("recognizing");
  });
  expect(state()).toBe("day");
  await act(async () => pending.resolve(ok(report)));
  expect(JSON.stringify(tree.toJSON())).toContain("didn’t catch");
  bridge.permissionAction.mockImplementationOnce(async (_name, _action, p) => {
    p?.onSignal?.("sunset");
    return ok(report);
  });
  await click("Try the mic");
  expect(state()).toBe("sunset");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  act(() => ticket.onSignal?.("day"));
  expect(state()).toBe("sunset");
});

it("can continue setup during a sample without reviving a cancelled response", async () => {
  const { bridge, click, report } = await mount();
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  const secondAction = tree.root
    .findAllByType("button")
    .find((el) => el.children.includes("Voice options"))!.props.onClick;
  await click("Enable Hands");
  act(() => secondAction());
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await act(async () => {
    ticket.onSignal?.("night");
    pending.resolve(ok(report));
  });
  expect(JSON.stringify(tree.toJSON())).toContain("Your shortcut");
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
});

it("explains a decision model refusal after consent without starting a session", async () => {
  const { bridge, click } = await mount({ enabled: true, hasKey: true, model: "gpt-5.4" });
  await click("Continue");
  await click("Continue");

  const status = await bridge.status();
  bridge.status.mockResolvedValueOnce(
    ok<LiveAgentStatus>({ ...status.value, ready: false, reason: "no_decision_key" }),
  );
  await click("Agree and start");
  expect(JSON.stringify(tree.toJSON())).toContain("check setup");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("offers a working replacement when another app owns the shortcut", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "shortcut_taken" });
  await click("Enable Hands");
  expect(bridge.permissions).not.toHaveBeenCalled();
  await click("Control + Option + K");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ enabled: true, shortcut: "Control+Alt+K" });
  expect(JSON.stringify(tree.toJSON())).toContain("Your shortcut is Control + Option + K");
});

it("shows the latest failure without losing shortcut alternatives", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig
    .mockResolvedValueOnce({ ok: false, error: "shortcut_taken" })
    .mockResolvedValueOnce({ ok: false, error: "busy" });
  await click("Enable Hands");
  await click("Control + Option + K");
  expect(JSON.stringify(tree.toJSON())).toContain("is busy");
  expect(JSON.stringify(tree.toJSON())).not.toContain("is taken");
  await click("Control + Option + K");
  expect(bridge.permissions).toHaveBeenCalledOnce();
});

it("stops offering previously refused shortcuts when all alternatives are taken", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig.mockResolvedValue({ ok: false, error: "shortcut_taken" });
  await click("Enable Hands");
  await click("Control + Option + K");
  await click("Control + Option + J");
  const labels = tree.root.findAllByType("button").map((button) => button.children.join(""));
  expect(labels).toContain("More shortcuts");
  expect(labels.some((label) => label.startsWith("Control + Option"))).toBe(false);
  expect(bridge.permissions).not.toHaveBeenCalled();
});

it("explains missing compatible model settings without an unusable Continue", async () => {
  const { click } = await mount({ provider: "openai-compatible" });
  await click("Enable Hands");
  await click("Continue");

  expect(JSON.stringify(tree.toJSON())).toContain("check setup");
  expect(tree.root.findAllByType("button").some((b) => b.children.includes("Continue"))).toBe(
    false,
  );
  await click("Configure compatible server");
});

it("does not suggest a System Settings list for a pending microphone prompt or IPC failure", async () => {
  const { bridge, click, report } = await mount();
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, microphone: "missing" } }),
  );
  await click("Voice options");
  const prompt = deferredPromise<{ ok: false; error: "unavailable" }>();
  bridge.permissionAction.mockReturnValueOnce(prompt.promise);
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "request");
  expect(JSON.stringify(tree.toJSON())).not.toContain("Open list");
  await act(async () => prompt.resolve({ ok: false, error: "unavailable" }));
  expect(JSON.stringify(tree.toJSON())).not.toContain("Open list");
});

it("does not refresh permissions when a pane opens after leaving the wizard", async () => {
  const { bridge, click, report } = await mount({}, false);
  vi.stubGlobal("document", { hasFocus: () => true });
  await click("Enable Hands");
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(delayed.promise);
  await click("Allow");
  act(() => tree.unmount());
  await act(async () => delayed.resolve(ok(report)));
  expect(bridge.permissions).toHaveBeenCalledTimes(1);
});

it("does not reload configuration after closing during model discovery", async () => {
  const { bridge, click } = await mount({ enabled: true, hasKey: true });
  await click("Continue");
  await click("Continue");

  const delayed = deferredPromise<{ ok: false; error: "busy" }>();
  bridge.visionModels.mockReturnValueOnce(delayed.promise);
  await click("Check available models");
  act(() => tree.unmount());
  await act(async () => delayed.resolve({ ok: false, error: "busy" }));
  expect(bridge.getConfig).toHaveBeenCalledTimes(1);
});

it("names the risk checker before consent and blocks a missing Jev connection", async () => {
  const { click, bridge } = await mount({
    enabled: true,
    hasKey: true,
    model: "gpt-5.4",
    decider: "openai-decisions",
  });
  await click("Continue");
  await click("Continue");
  expect(JSON.stringify(tree.toJSON())).toContain("gpt-6-luna uses your vision");
  const status = await bridge.status();
  if (!status.ok) throw Error();
  bridge.status.mockResolvedValueOnce(
    ok({ ...status.value, decider: "jev", ready: false, reason: "no_decision_key" }),
  );
  await act(async () =>
    tree.root.findByType("select").props.onChange({ target: { value: "jev" } }),
  );
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "jev" });
  expect(
    tree.root.findAllByType("button").find((el) => el.children.includes("Agree and start"))?.props
      .disabled,
  ).toBe(true);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("offers an explicit restart instead of asking for an applied grant again", async () => {
  const { bridge, click, report } = await mount({}, false);
  const restart = vi.fn(async () => {});
  Object.assign(window, { desktopBridge: { relaunchForComputerUse: restart } });
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, screen: "relaunch" } }),
  );
  await click("Enable Hands");
  expect(restart).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("button").some((el) => el.children.includes("Allow"))).toBe(false);
  await click("Quit and reopen");
  expect(restart).toHaveBeenCalledOnce();
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  await click("Open System Settings");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
});
