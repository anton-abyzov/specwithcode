import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_VISION_MODELS,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentPermissionReport,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { act } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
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
const Input = "input";
vi.mock("../ui/button", () => ({ Button: "button" }));
vi.mock("../ui/switch", () => ({ Switch: "switch" }));
vi.mock("./HandsKeyboard", () => ({ HandsKeyboard: () => null }));
vi.mock("./DecisionModelSettings", () => ({ JevConnection: () => "jev-connection" }));

const offered = LIVE_AGENT_VISION_MODELS.filter((p) => !p.retired);
const first = offered.find((p) => p.recommended) ?? offered[0]!;
const other = offered.find((p) => p !== first)!;
/** A finished model choice: only consent is left. */
const chosen = {
  enabled: true,
  hasKey: true,
  model: first.value,
  prices: first.prices,
  decider: "openai-decisions" as const,
};
const text = () => JSON.stringify(tree.toJSON());
const textOf = (el: ReactTestInstance): string =>
  el.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");

let tree: ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  vi.unstubAllGlobals();
});
const ok = <T,>(value: T) => ({ ok: true as const, value });
async function mount(
  initial: Partial<LiveAgentConfig> = {},
  granted = true,
  answer: Partial<LiveAgentStatus> = {},
) {
  const events = new EventTarget();
  const suppress = vi.fn(async (_on: boolean) => {});
  Object.assign(events, { desktopBridge: { setSnapShotShortcutSuppressed: suppress } });
  vi.stubGlobal("window", events);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { hasFocus: () => false, visibilityState: "visible" }),
  );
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
    saveConfig: vi.fn<HandsBridge["saveConfig"]>(async (p: LiveAgentConfigPatch) => {
      const { apiKey, decisionsApiKey, ...rest } = p;
      config = {
        ...config,
        ...rest,
        ...(apiKey ? { hasKey: true } : {}),
        ...(decisionsApiKey ? { hasDecisionsKey: true } : {}),
        version: config.version + 1,
      };
      return ok(config);
    }),
    status: vi.fn(async () =>
      ok<LiveAgentStatus>({
        ...config,
        session: null,
        spentUsd: 0,
        recipients: ["OpenAI"],
        ready: !!config.consent,
        ...(config.consent ? {} : { reason: config.model ? "consent_required" : "no_model" }),
        ...answer,
      }),
    ),
    start: vi.fn(async () => ok({ state: "started" as const })),
    permissions: vi.fn<HandsBridge["permissions"]>(async () => ok(report)),
    permissionAction: vi.fn<NonNullable<HandsBridge["permissionAction"]>>(async () => ok(report)),
    cancelVoiceCheck: vi.fn(async () => ok(null)),
    visionModels: vi.fn<NonNullable<HandsBridge["visionModels"]>>(async () =>
      ok(offered.map((p) => p.value)),
    ),
  };
  const close = vi.fn();
  await act(async () => {
    tree = create(<HandsSteps bridge={bridge} onClose={close} />);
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
  const buttons = (label: string) =>
    tree.root.findAllByType("button").filter((el) => textOf(el).includes(label));
  /** A choice card, found by its title. */
  const pick = (label: string) =>
    act(async () => {
      const card = tree.root
        .findAllByProps({ role: "radio" })
        .find((el) => textOf(el).includes(label));
      expect(card, label).toBeDefined();
      card!.props.onClick();
    });
  /** From the first page of a finished setup to the last page. */
  const toReview = async () => {
    await click("Continue");
    await click("Continue");
    expect(text()).toContain("Ready when you are");
  };
  /** The optional voice sample lives under More options on the last page. */
  const openVoiceOptions = async () => {
    await click("More options");
    await click("Voice options");
  };
  return {
    bridge,
    close,
    events,
    suppress,
    click,
    report,
    buttons,
    pick,
    toReview,
    openVoiceOptions,
  };
}

it("retries a busy permission read in place without opening the mic or starting a session", async () => {
  const { bridge, click, close, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "busy" });
  await openVoiceOptions();
  expect(text()).toContain("is busy");
  expect(text()).not.toContain("Try Mac voice");
  await click("Check again");
  expect(bridge.permissions).toHaveBeenCalledTimes(3);
  expect(text()).toContain("Try Mac voice");
  expect(text()).not.toContain("is busy");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it("rehearses the saved sample without a paid synthesis, desktop session or consent", async () => {
  const { bridge, events, click, report, toReview, openVoiceOptions } = await mount(chosen);
  expect(bridge.permissions).not.toHaveBeenCalled();
  await toReview();
  await openVoiceOptions();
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
  expect(bridge.permissions).toHaveBeenCalledTimes(2);
  await act(async () => {
    deferred.resolve(ok(report));
  });
  expect(bridge.permissionAction).toHaveBeenCalledTimes(1);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
});

it("never plays a voice on the way through setup and keeps spoken replies off until switched on", async () => {
  const { bridge, click, toReview } = await mount(chosen);
  await toReview();
  expect(text()).not.toContain("Voice options");
  await click("More options");
  const speak = tree.root.findByProps({ "aria-label": "Speak replies" });
  expect(speak.props.checked).toBe(false);
  await act(async () => speak.props.onCheckedChange(true));
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ speak: true });
  expect(bridge.permissionAction).not.toHaveBeenCalled();
});

it("opens the macOS list and rechecks on focus, without assuming a grant", async () => {
  const { bridge, events, click, report } = await mount({}, false);
  await click("Turn on Ask Persi");
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
  expect(text()).toContain("Show in Finder");
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, ready: true, permissions: { ...report.permissions, screen: "granted" } }),
  );
  vi.useFakeTimers();
  try {
    await act(async () => {
      events.dispatchEvent(new Event("focus"));
    });
    expect(text()).toContain("Screen Recording");
    expect(text()).toContain("Allowed");
    await act(async () => {
      vi.advanceTimersByTime(1_400);
    });
  } finally {
    vi.useRealTimers();
  }
  expect(text()).toContain("Control + Option + H");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("preselects the recommended model, saves only a listed one with its price and waits for consent", async () => {
  const { bridge, click, close, pick } = await mount({
    enabled: true,
    hasKey: true,
    shortcut: "Control+Alt+K",
  });
  await click("Continue");
  expect(text()).toContain("Control + Option + K");
  await click("Continue");
  expect(text()).toContain("Choose a model");
  expect(
    tree.root.findAllByProps({ role: "radio" }).find((el) => el.props["aria-checked"])?.children,
  ).toBeDefined();
  expect(text()).toContain(first.label);
  // One key: a saved OpenAI key is never asked for again here.
  expect(text()).not.toContain("Paste your OpenAI API key");
  expect(bridge.visionModels).not.toHaveBeenCalled();
  bridge.visionModels.mockResolvedValueOnce(ok([other.value]));
  await click("Continue");
  expect(text()).toContain("can’t use");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await pick(other.label);
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledWith({
    model: other.value,
    prices: other.prices,
    decider: "openai-decisions",
  });
  expect(text()).toContain("Uses the same OpenAI key");
  expect(text()).not.toContain("Manage OpenAI key");
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and start");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    consent: { recipients: ["OpenAI"], version: LIVE_AGENT_CONSENT_VERSION },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("asks for the OpenAI key in place only when none is saved, and saves it with the model", async () => {
  const { bridge, click } = await mount({ enabled: true });
  await click("Continue");
  await click("Continue");
  const field = tree.root.findByProps({ placeholder: "Paste your OpenAI API key" });
  await act(async () => field.props.onChange({ target: { value: " sk-test " } }));
  await click("Continue");
  expect(bridge.saveConfig.mock.calls[0]![0]).toEqual({ apiKey: "sk-test" });
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    model: first.value,
    prices: first.prices,
    decider: "openai-decisions",
  });
});

it("comes back to the saved model, says it is saved and keeps it without another save", async () => {
  const { bridge, click, buttons } = await mount(chosen);
  await click("Continue");
  await click("Continue");
  await act(async () => buttons("Change")[0]!.props.onClick());
  expect(text()).toContain("Saved");
  expect(text()).toContain("this model are saved");
  expect(
    tree.root.findAllByProps({ role: "radio" }).find((el) => el.props["aria-checked"] === true)
      ?.props.children,
  ).toBeDefined();
  await click("Continue");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.visionModels).not.toHaveBeenCalled();
  expect(text()).toContain("Ready when you are");
});

it("will not approve a different model saved during review", async () => {
  const { bridge, click, toReview } = await mount(chosen);
  await toReview();
  bridge.getConfig.mockResolvedValueOnce(ok({ ...LIVE_AGENT_DEFAULT_CONFIG, version: 12 }));
  await click("Agree and start");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("cancels only its own mic check on dismissal and ignores late callbacks", async () => {
  const { bridge, click, report, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  await openVoiceOptions();
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(delayed.promise);
  await click("Try ElevenLabs");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  expect(text()).toContain("Getting ready");
  act(() => ticket.onReady());
  expect(text()).not.toContain("Listening…");
  act(() => ticket.onSignal?.("listening"));
  expect(text()).toContain("Listening…");
  act(() => tree.unmount());
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledWith(ticket.id);
  await act(async () => {
    ticket.onReady();
    delayed.resolve(ok(report));
  });
  expect(bridge.permissions).toHaveBeenCalledTimes(2);
});

it("stops in place, ignores late events and can retry with a different voice", async () => {
  const { bridge, click, close, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  await openVoiceOptions();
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
  expect(text()).not.toContain("could not reach");
  await click("Try Mac voice");
  expect(bridge.permissionAction.mock.calls[1]![2]!.id).not.toEqual(ticket.id);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("shows revoked speech access before blaming the ElevenLabs account", async () => {
  const { bridge, click, report, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  await openVoiceOptions();
  bridge.permissionAction.mockResolvedValueOnce({ ok: false, error: "unavailable" });
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, speech: "missing" } }),
  );
  await click("Try ElevenLabs");
  expect(text()).toContain("Speech Recognition");
  expect(text()).not.toContain("Check your voice, key and usage");
});

it("turns on with only the enabled flag, offers no mode choice and skips granted access", async () => {
  const { bridge, click } = await mount({}, false);
  await click("Turn on Ask Persi");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ enabled: true });
  expect(text()).not.toMatch(/Guide|Dry run/);
  expect(text()).not.toContain("Device Control and Data Access");
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
});

it("waits for the native preflight and skips access when the current grants suffice", async () => {
  const { bridge, click, report } = await mount();
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(delayed.promise);
  await click("Turn on Ask Persi");
  expect(text()).not.toContain("Allow access");
  await act(async () => delayed.resolve(ok(report)));
  expect(text()).toContain("Your shortcut");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
});

it("only marks the practice as heard on a spoken final, never on readiness, noise, or a successful IPC reply", async () => {
  const { bridge, click, report } = await mount();
  const moment = () =>
    tree.root.findAllByType("div").find((el) => el.props["data-moment"])?.props["data-moment"];
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  expect(moment()).toBe("rest");
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  expect(ticket.inline).toBe("silent");
  act(() => {
    ticket.onReady();
    ticket.onSignal?.("listening");
    ticket.onSignal?.(100);
    ticket.onSignal?.("recognizing");
  });
  expect(moment()).toBe("listening");
  await act(async () => pending.resolve(ok(report)));
  expect(text()).toContain("didn’t catch");
  expect(moment()).toBe("rest");
  // A scene word from the old practice still counts as being heard.
  bridge.permissionAction.mockImplementationOnce(async (_name, _action, p) => {
    p?.onSignal?.("sunset");
    return ok(report);
  });
  await click("Try the mic");
  expect(moment()).toBe("heard");
  expect(text()).toContain("I can hear you");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  // A late signal from the first, finished practice changes nothing.
  act(() => ticket.onSignal?.("missed"));
  expect(moment()).toBe("heard");
});

it("can continue setup during a sample without reviving a cancelled response", async () => {
  const { bridge, click, report, buttons } = await mount();
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  const again = buttons("Turn on Ask Persi")[0]!.props.onClick;
  await click("Turn on Ask Persi");
  act(() => again());
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await act(async () => {
    ticket.onSignal?.("night");
    pending.resolve(ok(report));
  });
  expect(text()).toContain("Your shortcut");
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
});

it("explains a decision model refusal after consent without starting a session", async () => {
  const { bridge, click, toReview } = await mount(chosen);
  await toReview();
  const status = await bridge.status();
  bridge.status.mockResolvedValueOnce(
    ok<LiveAgentStatus>({ ...status.value, ready: false, reason: "no_decision_key" }),
  );
  await click("Agree and start");
  expect(text()).toContain("check setup");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("offers a working replacement when another app owns the shortcut", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "shortcut_taken" });
  await click("Turn on Ask Persi");
  expect(bridge.permissions).not.toHaveBeenCalled();
  await click("Control + Option + K");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ enabled: true, shortcut: "Control+Alt+K" });
  expect(text()).toContain("Your shortcut is Control + Option + K");
});

it("shows the latest failure without losing shortcut alternatives", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig
    .mockResolvedValueOnce({ ok: false, error: "shortcut_taken" })
    .mockResolvedValueOnce({ ok: false, error: "busy" });
  await click("Turn on Ask Persi");
  await click("Control + Option + K");
  expect(text()).toContain("is busy");
  expect(text()).not.toContain("is taken");
  await click("Control + Option + K");
  expect(bridge.permissions).toHaveBeenCalledOnce();
});

it("stops offering refused shortcuts and records one in place, never in Settings", async () => {
  const { bridge, click, buttons } = await mount();
  bridge.saveConfig.mockResolvedValue({ ok: false, error: "shortcut_taken" });
  await click("Turn on Ask Persi");
  await click("Control + Option + K");
  await click("Control + Option + J");
  const labels = tree.root.findAllByType("button").map((button) => button.children.join(""));
  expect(labels).toContain("Choose my own");
  expect(labels.some((label) => label.startsWith("Control + Option"))).toBe(false);
  expect(text()).not.toContain("Settings");
  expect(bridge.permissions).not.toHaveBeenCalled();
  await act(async () => buttons("Choose my own")[0]!.props.onClick());
  expect(text()).toContain("Press your shortcut");
});

it("lets the app's shortcuts go while recording, and Escape cancels only the recording", async () => {
  const { bridge, events, suppress, click, buttons } = await mount();
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "shortcut_taken" });
  await click("Turn on Ask Persi");
  expect(suppress).not.toHaveBeenCalled();
  await act(async () => buttons("Choose my own")[0]!.props.onClick());
  // Another of the app's chords is recorded, never started.
  expect(suppress).toHaveBeenLastCalledWith(true);
  const press = (code: string) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { code });
    const stop = vi.spyOn(event, "stopPropagation");
    act(() => {
      events.dispatchEvent(event);
    });
    return { prevented: event.defaultPrevented, stopped: stop.mock.calls.length > 0 };
  };
  const escape = press("Escape");
  // The setup window never sees this Escape, so it stays open.
  expect(escape).toEqual({ prevented: true, stopped: true });
  expect(text()).not.toContain("Press your shortcut");
  expect(text()).toContain("Choose my own");
  expect(suppress).toHaveBeenLastCalledWith(false);
  await act(async () => buttons("Choose my own")[0]!.props.onClick());
  expect(suppress).toHaveBeenLastCalledWith(true);
  const saves = bridge.saveConfig.mock.calls.length;
  press("ControlLeft");
  await act(async () => {
    press("KeyY");
  });
  // The shortcuts come back before the new one is saved, so the save can take it.
  expect(suppress).toHaveBeenLastCalledWith(false);
  expect(suppress.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    bridge.saveConfig.mock.invocationCallOrder.at(-1)!,
  );
  expect(bridge.saveConfig.mock.calls.length).toBe(saves + 1);
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ enabled: true, shortcut: "Control+Y" });
});

it("drops a key's model list on Replace key or another provider, and asks again for a rejected key", async () => {
  const { bridge, click, pick } = await mount({ enabled: true, hasKey: true });
  await click("Continue");
  await click("Continue");
  expect(text()).toContain("Choose a model");
  const disabled = (label: string) =>
    tree.root.findAllByProps({ role: "radio" }).find((el) => textOf(el).includes(label))!.props
      .disabled === true;
  bridge.visionModels.mockResolvedValueOnce(ok([]));
  await click("Continue");
  expect(disabled(first.label)).toBe(true);
  // A new key gets its own list: none of the old one's limits stay.
  await click("Replace key");
  expect(disabled(first.label)).toBe(false);
  expect(text()).toContain("Paste your OpenAI API key");
  const field = tree.root.findByProps({ placeholder: "Paste your OpenAI API key" });
  await act(async () => field.props.onChange({ target: { value: "sk-other" } }));
  bridge.visionModels.mockResolvedValueOnce(ok([]));
  await click("Continue");
  expect(disabled(first.label)).toBe(true);
  await pick("Your own server");
  expect(disabled(first.label)).toBe(false);
  await pick(first.label);
  bridge.visionModels.mockResolvedValueOnce({ ok: false, error: "key_rejected" as never });
  await click("Continue");
  expect(text()).toContain("OpenAI did not accept this API key");
  // Never says the key works, and takes another one right here.
  expect(text()).not.toContain("Your OpenAI key is saved");
  expect(text()).not.toContain("Something went wrong");
  expect(disabled(first.label)).toBe(false);
  expect(tree.root.findAllByProps({ placeholder: "Paste your OpenAI API key" })).toHaveLength(1);
});

it("checks a replaced key even when the chosen model is already saved", async () => {
  const { bridge, click } = await mount({
    enabled: true,
    hasKey: true,
    decider: "openai-decisions",
    model: first.value,
    prices: first.prices,
  });
  await click("Continue");
  await click("Continue");
  await click("Back");
  expect(text()).toContain("Choose a model");
  await click("Replace key");
  const field = tree.root.findByProps({ placeholder: "Paste your OpenAI API key" });
  await act(async () => field.props.onChange({ target: { value: "sk-other" } }));
  bridge.visionModels.mockResolvedValueOnce({ ok: false, error: "key_rejected" as never });
  await click("Continue");
  expect(text()).toContain("OpenAI did not accept this API key");
});

it("sets up a compatible server in place with the same validation as the settings page", async () => {
  const { bridge, click } = await mount({ provider: "openai-compatible" });
  await click("Turn on Ask Persi");
  await click("Continue");
  expect(text()).toContain("Your own server");
  await click("Continue");
  expect(text()).toContain("Enter the server address");
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
  const [address, model, key, input, output] = tree.root.findAllByType(Input);
  await act(async () => {
    address!.props.onChange({ target: { value: "http://192.168.1.4/v1" } });
    model!.props.onChange({ target: { value: "vision-1" } });
    key!.props.onChange({ target: { value: "sk-server" } });
    input!.props.onChange({ target: { value: "0.5" } });
    output!.props.onChange({ target: { value: "2" } });
  });
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
  await act(async () =>
    address!.props.onChange({ target: { value: "https://api.example.com/v1" } }),
  );
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    provider: "openai-compatible",
    baseUrl: "https://api.example.com/v1",
    model: "vision-1",
    prices: { inputPerM: 0.5, outputPerM: 2 },
    apiKey: "sk-server",
  });
  expect(text()).toContain("Ready when you are");
  expect(text()).toContain("Billed by api.example.com");
});

it("does not suggest a System Settings list for a pending microphone prompt or IPC failure", async () => {
  const { bridge, click, report, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, microphone: "missing" } }),
  );
  await openVoiceOptions();
  const prompt = deferredPromise<{ ok: false; error: "unavailable" }>();
  bridge.permissionAction.mockReturnValueOnce(prompt.promise);
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "request");
  expect(text()).not.toContain("Open list");
  await act(async () => prompt.resolve({ ok: false, error: "unavailable" }));
  expect(text()).not.toContain("Open list");
});

it("does not refresh permissions when a pane opens after leaving the wizard", async () => {
  const { bridge, click, report } = await mount({}, false);
  vi.stubGlobal("document", { hasFocus: () => true });
  await click("Turn on Ask Persi");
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
  await click("Continue");
  act(() => tree.unmount());
  await act(async () => delayed.resolve({ ok: false, error: "busy" }));
  expect(bridge.getConfig).toHaveBeenCalledTimes(1);
});

it("names the safety check in plain words, changes it in place and blocks a missing Jev key", async () => {
  const { click, bridge, buttons, pick, toReview } = await mount(chosen);
  await toReview();
  expect(text()).toContain("OpenAI Decisions (GPT-6 Luna)");
  expect(text()).toContain("Uses the same OpenAI key");
  expect(text()).toMatch(
    /picture of your screen, the names of its app and buttons, and your request to OpenAI\..*only the text is sent/,
  );
  expect(text()).not.toMatch(/planner|Vision model|Recipients|Manage OpenAI key/);
  await act(async () => buttons("Change")[1]!.props.onClick());
  const status = await bridge.status();
  if (!status.ok) throw Error();
  bridge.status.mockResolvedValueOnce(
    ok({ ...status.value, decider: "jev", ready: false, reason: "no_decision_key" }),
  );
  await pick("Jev");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "jev" });
  expect(text()).toContain("Jev is set up in the Persi app");
  await click("Done");
  expect(
    tree.root.findAllByType("button").find((el) => el.children.includes("Agree and start"))?.props
      .disabled,
  ).toBe(true);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("asks for a separate OpenAI key for checks only beside another server, and says why", async () => {
  const { bridge, click } = await mount(
    {
      ...chosen,
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "vision-1",
      prices: { inputPerM: 1, outputPerM: 2 },
    },
    true,
    { ready: false, reason: "no_decision_key", recipients: ["api.example.com", "OpenAI"] },
  );
  await click("Continue");
  await click("Continue");
  expect(text()).toContain("doesn’t run on OpenAI");
  expect(text()).toContain(
    "your request to api.example.com. OpenAI gets each step and your request",
  );
  const field = tree.root.findByProps({ "aria-label": "OpenAI API key for safety checks" });
  await act(async () => field.props.onChange({ target: { value: "sk-check" } }));
  const form = tree.root.findAllByType("form")[0]!;
  await act(async () => form.props.onSubmit({ preventDefault() {} }));
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ decisionsApiKey: "sk-check" });
});

it("offers an explicit restart instead of asking for an applied grant again", async () => {
  const { bridge, click, report } = await mount({}, false);
  const restart = vi.fn(async () => {});
  Object.assign(window, { desktopBridge: { relaunchForComputerUse: restart } });
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, screen: "relaunch" } }),
  );
  await click("Turn on Ask Persi");
  expect(restart).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("button").some((el) => el.children.includes("Allow"))).toBe(false);
  await click("Quit and reopen");
  expect(restart).toHaveBeenCalledOnce();
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  await click("Open System Settings");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
});

it("says why Start is off when access is lost after setup, and leads back to it", async () => {
  const { bridge, click, report, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  const lost = {
    ...report,
    ready: false,
    permissions: { ...report.permissions, screen: "denied" as const },
  };
  bridge.permissions.mockResolvedValue(ok(lost));
  await openVoiceOptions();
  await click("Back");
  expect(text()).toContain("needs access on this Mac before it can start");
  expect(
    tree.root.findAllByType("button").find((el) => el.children.includes("Agree and start"))?.props
      .disabled,
  ).toBe(true);
  await click("Allow access");
  expect(text()).toContain("Allow access on this Mac");
});

it("names the ChatGPT plan only when the server lets it run", async () => {
  const off = await mount(
    { ...chosen, provider: "codex-plan", model: "gpt-plan", prices: null, hasKey: false },
    true,
    { ready: false, reason: "codex_unavailable" },
  );
  await off.click("Continue");
  await off.click("Continue");
  expect(text()).toContain("Choose a model");
  expect(text()).not.toContain("ChatGPT plan");
  act(() => tree.unmount());
  const on = await mount({
    ...chosen,
    provider: "codex-plan",
    model: "gpt-plan",
    prices: null,
    hasKey: false,
  });
  await on.toReview();
  expect(text()).toContain("Your ChatGPT plan");
  expect(text()).toContain("Codex limits");
  expect(text()).not.toContain("Stops at");
});
