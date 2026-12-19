import {
  consentCovers,
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_SHARE_SCREEN,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_VISION_MODELS,
  sameLiveAgentShare,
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
import { PLAN_WATCH_MS } from "./AskPersiConnect";
import { HandsSteps } from "./HandsWelcome";

vi.mock("../../i18n", () => ({
  useTx: () => (s: string, values: Record<string, string>) =>
    s.replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? ""),
}));
/** Jev's settings on this Mac, as the Decision model section saves them. */
const jevSettings = vi.hoisted(() => ({
  value: { provider: "off", apiKey: "", model: "" } as {
    provider: string;
    apiKey: string;
    model: string;
  },
}));
vi.mock("../../hooks/useSettings", () => ({
  usePrimarySettings: (select: (settings: unknown) => unknown) =>
    select({
      voice: { provider: "elevenlabs", elevenLabsApiKey: "saved", elevenLabsVoiceId: "sample" },
      decisionModel: jevSettings.value,
    }),
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironment: () => null,
  usePrimaryEnvironmentId: () => null,
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../studio/VoiceSettings", () => ({ VoiceSettings: () => null }));
vi.mock("./LiveAgentSettings", () => ({ statusReasonText: () => "check setup" }));
vi.mock("../ui/dialog", () => ({ DialogTitle: "h2", DialogDescription: "p" }));
vi.mock("../ui/select", () => ({
  Select: "share-picker",
  SelectGroup: "div",
  SelectItem: "option",
  SelectTrigger: "button",
  SelectPopup: "div",
  SelectGroupLabel: "p",
}));
vi.mock("../ui/input", () => ({ Input: "input" }));
// The popup needs a DOM. Exercise its controlled text entry here.
vi.mock("../ui/autocomplete", () => ({
  Autocomplete: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label="Model name"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
  AutocompleteInput: "input",
  AutocompleteItem: "div",
  AutocompleteList: "div",
  AutocompletePopup: "div",
}));
const Input = "input";
vi.mock("../ui/button", () => ({ Button: "button", InlineButton: "button" }));
vi.mock("../ui/switch", () => ({ Switch: "switch" }));
vi.mock("./DecisionModelSettings", () => ({ JevConnection: () => "jev-connection" }));
// The info buttons are Base UI tooltips, which need a DOM this renderer does not have.
vi.mock("./AskPersiInfoTip", () => ({ InfoTip: () => null }));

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
/** Presses a control by the `data-return` name it is found again by after Back. */
const opener = (name: string) => tree.root.find((el) => el.props["data-return"] === name);
/** The missing-key line's inline checks, found by their spoken name. */
const useCheck = (name: string) =>
  tree.root.findAll((el) => el.type === "button" && el.props["aria-label"] === name);
/** The summary's Voice row opens the voice step: shortcut, speech to text, spoken replies. */
const changeVoice = () => act(async () => opener("change-voice").props.onClick());
const textOf = (el: ReactTestInstance): string =>
  el.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");

let tree: ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  vi.unstubAllGlobals();
  jevSettings.value = { provider: "off", apiKey: "", model: "" };
});
const ok = <T,>(value: T) => ({ ok: true as const, value });
async function mount(
  initial: Partial<LiveAgentConfig> = {},
  granted = true,
  answer: Partial<LiveAgentStatus> = {},
  extra: Pick<HandsBridge, "planStatus" | "planChoose" | "testShortcut" | "shareableApps"> = {},
  resume = false,
  live = false,
  planVoice = false,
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
      const {
        apiKey,
        decisionsApiKey,
        speechApiKey,
        requireVision: _requireVision,
        expectedVersion,
        ...rest
      } = p;
      // As the server does: a stale draft is refused, and another sharing choice clears consent.
      if (expectedVersion !== undefined && expectedVersion !== config.version)
        return { ok: false, error: "bad_request" };
      const reshared = !!p.share && !sameLiveAgentShare(p.share, config.share);
      config = {
        ...config,
        // As the server does: moving to the plan without a model saves its default model.
        ...(p.provider === "codex-plan" && !p.model
          ? { model: "gpt-6.1-terra", prices: null }
          : {}),
        ...rest,
        ...(p.provider === "openai-compatible" && p.model && p.baseUrl
          ? { visionCheck: { baseUrl: p.baseUrl, model: p.model, ok: true, atMs: 10 } }
          : {}),
        ...(apiKey ? { hasKey: true } : {}),
        ...(decisionsApiKey ? { hasDecisionsKey: true } : {}),
        ...(speechApiKey !== undefined ? { hasSpeechKey: !!speechApiKey } : {}),
        ...(p.speechBackend || speechApiKey !== undefined || (reshared && !p.consent)
          ? { consent: null }
          : {}),
        version: config.version + 1,
      };
      return ok(config);
    }),
    status: vi.fn(async () =>
      ok<LiveAgentStatus>({
        ...config,
        session: null,
        spentUsd: 0,
        // As the server's `recipientsOf` while the build offers GPT-Live voice.
        recipients: [
          "OpenAI",
          ...(live && config.speechBackend === "openai-live" ? ["OpenAI GPT-Live"] : []),
          ...(planVoice && config.speechBackend === "chatgpt-voice"
            ? ["OpenAI ChatGPT voice"]
            : []),
        ],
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
    routeCheck: vi.fn<NonNullable<HandsBridge["routeCheck"]>>(async () => ({
      ok: false as const,
      error: "unavailable" as const,
    })),
    ...extra,
  };
  const close = vi.fn();
  const stepBack = { current: null as ((how?: "close") => boolean) | null };
  await act(async () => {
    tree = create(
      <HandsSteps
        bridge={bridge}
        onClose={close}
        stepBack={stepBack}
        resume={resume}
        live={live}
        planVoice={planVoice}
      />,
    );
  });
  /** What Close, Escape and a click outside do: true when an inner page was left instead. */
  const dismiss = Object.assign(
    async () => {
      let stepped = false;
      await act(async () => {
        stepped = stepBack.current!();
      });
      return stepped;
    },
    /** The window's close button. */
    { close: () => stepBack.current!("close") },
  );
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
  /** From the first page of a finished setup to the last page: access is already allowed. */
  const toReview = async () => {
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
    dismiss,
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

it("saves a single-app selection once and keeps it selected if the app closes", async () => {
  const share = {
    kind: "app",
    name: "Safari",
    bundleId: "com.apple.Safari",
    path: "/Applications/Safari.app",
  } as const;
  const consent = {
    recipients: ["OpenAI"],
    version: LIVE_AGENT_CONSENT_VERSION,
    share: LIVE_AGENT_SHARE_SCREEN,
  };
  const shareableApps = vi.fn(async () =>
    ok([{ bundleId: share.bundleId, name: share.name, path: share.path, icon: null }]),
  );
  const { bridge, buttons, toReview } = await mount(
    { ...chosen, consent },
    true,
    {},
    { shareableApps },
  );
  await toReview();
  const picker = () => tree.root.find((el) => String(el.type) === "share-picker");
  expect(text()).toContain("What leaves this Mac: Whole screen");
  await act(async () => picker().props.onOpenChange(true));
  const option = tree.root.findAllByType("option").find((el) => el.props.value?.kind === "app");
  shareableApps.mockResolvedValue(ok([]));
  await act(async () => picker().props.onValueChange(option!.props.value));
  expect(bridge.saveConfig.mock.calls).toEqual([[{ share }]]);
  expect(text()).toContain("What leaves this Mac: Only Safari");
  expect(text()).toContain("including parts hidden behind other windows");
  expect(text()).toContain("Safari isn't open right now.");
  // The agreement was for the whole screen: one app is agreed to again before any start.
  expect(await bridge.getConfig()).toMatchObject({ value: { share, consent: null } });
  expect(buttons("Agree and listen once")).toHaveLength(1);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("never saves an agreement for a sharing choice that changed while the page was open", async () => {
  const safari = {
    kind: "app",
    name: "Safari",
    bundleId: "com.apple.Safari",
    path: "/Applications/Safari.app",
  } as const;
  const shareableApps = vi.fn(async () => ok([]));
  const { bridge, click, toReview } = await mount(chosen, true, {}, { shareableApps });
  await toReview();
  expect(text()).toContain("What leaves this Mac: Whole screen");
  // Another window picks one app just after this page checked the settings for the last time.
  const read = bridge.getConfig.getMockImplementation()!;
  bridge.getConfig.mockImplementationOnce(async () => {
    const before = await read();
    await bridge.saveConfig({ share: safari });
    return before;
  });
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  });
  expect(await bridge.getConfig()).toMatchObject({ value: { share: safari, consent: null } });
  expect(text()).toContain("Setup changed. Review the new choices before starting.");
  expect(text()).toContain("What leaves this Mac: Only Safari");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("retries a busy permission read in place without opening the mic or starting a session", async () => {
  const { bridge, click, close, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "busy" });
  await openVoiceOptions();
  expect(text()).toContain("Wait for the current");
  expect(text()).not.toContain("Try Mac voice");
  await click("Check again");
  expect(bridge.permissions).toHaveBeenCalledTimes(3);
  expect(text()).toContain("Try Mac voice");
  expect(text()).not.toContain("Wait for the current");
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

it("keeps More options open to correct an invalid spending limit", async () => {
  const { bridge, click, dismiss, toReview } = await mount(chosen);
  await toReview();
  await click("More options");
  const limit = tree.root.findByProps({ "aria-label": "Spending limit" });
  await act(async () => limit.props.onChange({ target: { value: "9999" } }));
  await dismiss();
  expect(text()).toContain("Enter a limit from");
  expect(text()).toContain("Spending limit");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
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
  const { bridge, events, click, report } = await mount(chosen, false);
  await click("Continue");
  expect(text()).toContain("Allow access on this Mac");
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
  expect(text()).toContain("Show in Finder");
  // The fixture's answer to the pane is unchanged: nothing reads as allowed yet.
  expect(text()).toContain("2 of 3 allowed");
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, ready: true, permissions: { ...report.permissions, screen: "granted" } }),
  );
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  expect(text()).toContain("Screen Recording");
  expect(text()).toContain("3 of 3 allowed");
  expect(text()).toContain("All set on this Mac");
  // The allowed rows stay; the page waits for Continue.
  expect(text()).toContain("Allowed");
  await click("Continue");
  expect(text()).toContain("Control + Option + H");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("names a screen owner on Access and Review and keeps Start off until a fresh check", async () => {
  const { bridge, events, buttons, click } = await mount(chosen);
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "live_control_on" });
  await click("Continue");
  expect(text()).toContain("Live Control is open");
  expect(text()).not.toContain("Couldn’t check access");
  expect(text()).toContain("Not checked yet");
  await click("Check again");
  await click("Continue");
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "project_call_on" });
  await click("Continue");
  expect(text()).toContain("A project call is in progress");
  expect(text()).not.toContain("Couldn’t check access");
  expect(buttons("Agree and start with typing")[0]!.props.disabled).toBe(true);
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "computer_action_on" });
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  expect(text()).toContain("A computer action is running");
  expect(text()).not.toContain("A project call is in progress");
  expect(tree.root.findAllByProps({ role: "alert" })).toHaveLength(1);
  expect(buttons("Agree and start with typing")[0]!.props.disabled).toBe(true);
  await click("Check again");
  expect(buttons("Agree and listen once")[0]!.props.disabled).toBe(false);
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.permissionAction).not.toHaveBeenCalled();
});

it("counts only what macOS reported, never a permission it did not read", async () => {
  const { bridge, click, report } = await mount(chosen, false);
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "busy" });
  await click("Continue");
  expect(text()).toContain("Couldn’t check access");
  expect(text()).toContain("Not checked yet");
  expect(text()).not.toContain("Allowed");
  expect(text()).not.toContain("of 3 allowed");
  expect(tree.root.findAllByType("button").some((el) => el.children.includes("Continue"))).toBe(
    false,
  );
  // Act and See allowed, Hear not: Hear can wait, and the button says so.
  const noHear = ok({
    ...report,
    ready: true,
    permissions: {
      ...report.permissions,
      screen: "granted" as const,
      microphone: "missing" as const,
    },
  });
  bridge.permissions.mockResolvedValueOnce(noHear);
  await click("Check again");
  expect(text()).toContain("2 of 3 allowed");
  expect(text()).toContain("Hear is optional");
  // The prompt was answered with Don't Allow: Hear stays as it was.
  bridge.permissionAction.mockResolvedValueOnce(noHear);
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "request");
  expect(text()).toContain("2 of 3 allowed");
  await click("Continue without Hear");
  expect(text()).toContain("Hear is not allowed yet");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("never preselects a paid model, saves only a listed one with its price and waits for consent", async () => {
  const { bridge, click, close, pick } = await mount({
    enabled: true,
    hasKey: true,
    shortcut: "Control+Alt+K",
  });
  await click("Continue");
  expect(text()).toContain("Choose a model");
  expect(
    tree.root.findAllByProps({ role: "radio" }).find((el) => el.props["aria-checked"])?.children,
  ).toBeUndefined();
  await pick(first.label);
  expect(text()).toContain(first.label);
  // t98: the measured step time shows beside the price; a tie is never called fastest.
  expect(text()).toContain("About 1.7 s a step in testing.");
  expect(text()).not.toContain("fastest");
  // Terra and Astra measured the same, so no card calls one fast and the other slower. The
  // mark names its job: GPT-6.1 Terra is recommended for planning, not for hearing or speaking.
  expect(text()).not.toMatch(/Fast\. |Slower/);
  expect(text()).toContain("Recommended for planning");
  // One key: a saved OpenAI key is never asked for again here.
  expect(text()).not.toContain("Paste your OpenAI API key");
  expect(bridge.visionModels).not.toHaveBeenCalled();
  bridge.visionModels.mockResolvedValueOnce(ok([other.value]));
  await click("Continue");
  expect(text()).toContain("can’t use");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await pick(other.label);
  await click("Continue");
  // No check is sent: the server picks the default check for a check nobody chose.
  expect(bridge.saveConfig).toHaveBeenCalledWith({
    model: other.value,
    prices: other.prices,
  });
  // Then access, then the voice step with the saved shortcut, then the summary.
  expect(text()).toContain("All set on this Mac");
  await click("Continue");
  expect(text()).toContain("Control + Option + K");
  await click("Continue");
  expect(text()).toContain("Uses the same OpenAI key");
  expect(text()).not.toContain("Manage OpenAI key");
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(bridge.start).toHaveBeenCalledWith({ listen: true });
  expect(close).toHaveBeenCalledOnce();
});

it("keeps a typing choice even when microphone access becomes available on click", async () => {
  const { bridge, click, report, toReview } = await mount(chosen);
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, microphone: "denied" } }),
  );
  await toReview();
  expect(textOf(tree.root.findByProps({ "data-summary": "voice" }))).toBe(
    "Type your request. Text replies only.",
  );
  await click("Agree and start with typing");
  expect(bridge.start).toHaveBeenCalledWith({ listen: false });
});

it("does not arm the mic if speech access changed since review", async () => {
  const { bridge, click, report, events, toReview } = await mount({ ...chosen, speak: true });
  await toReview();
  const voice = () => textOf(tree.root.findByProps({ "data-summary": "voice" }));
  const focus = () =>
    act(async () => {
      events.dispatchEvent(new Event("focus"));
    });
  const denied = ok({
    ...report,
    permissions: { ...report.permissions, speech: "denied" as const },
  });
  bridge.permissions.mockResolvedValueOnce(denied);
  await focus();
  expect(voice()).toBe("Type your request. Replies spoken with your Mac voice.");
  await focus();
  expect(voice()).toBe("Speech to text on this Mac. Replies spoken with your Mac voice.");
  bridge.permissions.mockResolvedValueOnce(denied);
  await click("Agree and listen once");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(text()).toContain("Speech Recognition access changed");
  await click("Agree and start with typing");
  expect(bridge.start).toHaveBeenCalledWith({ listen: false });
});

it("shows lost microphone access before consent and lets the person retry once", async () => {
  const { bridge, click, report, toReview, events } = await mount(chosen);
  await toReview();
  expect(text()).toContain("8 seconds without speech");
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, microphone: "denied" as const } }),
  );
  await click("Agree and listen once");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalledWith(
    expect.objectContaining({ consent: expect.anything() }),
  );
  expect(text()).toContain("Microphone access changed");
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  expect(text()).not.toContain("Microphone access changed");
  await click("Agree and listen once");
  expect(bridge.start).toHaveBeenCalledExactlyOnceWith({ listen: true });
});

it("names lost voice access on the summary only, and drops it after leaving", async () => {
  const { bridge, click, dismiss, report, toReview } = await mount(chosen);
  await toReview();
  bridge.permissions.mockResolvedValue(
    ok({ ...report, permissions: { ...report.permissions, microphone: "denied" as const } }),
  );
  await click("Agree and listen once");
  expect(text()).toContain("Microphone access changed");
  await click("More options");
  expect(text()).toContain("Spending limit");
  expect(text()).not.toContain("Microphone access changed");
  await dismiss();
  expect(text()).toContain("Ready when you are");
  expect(text()).not.toContain("Microphone access changed");
  await click("Agree and start with typing");
  expect(bridge.start).toHaveBeenCalledExactlyOnceWith({ listen: false });
});

it("offers the matching System Settings pane for lost voice access and keeps the hold", async () => {
  const { bridge, click, report, toReview } = await mount(chosen);
  await toReview();
  const denied = ok({
    ...report,
    permissions: { ...report.permissions, speech: "denied" as const },
  });
  bridge.permissions.mockResolvedValue(denied);
  bridge.permissionAction.mockResolvedValue(denied);
  await click("Agree and listen once");
  expect(text()).toContain("Speech Recognition access changed");
  await click("Open System Settings");
  expect(bridge.permissionAction).toHaveBeenCalledExactlyOnceWith("speech", "openPane");
  expect(text()).toContain("Speech Recognition access changed");
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and start with typing");
  expect(bridge.start).toHaveBeenCalledExactlyOnceWith({ listen: false });
});

it("names an administrator block on lost microphone access without a settings button", async () => {
  const { bridge, click, report, toReview } = await mount(chosen);
  await toReview();
  bridge.permissions.mockResolvedValue(
    ok({ ...report, permissions: { ...report.permissions, microphone: "restricted" as const } }),
  );
  await click("Agree and listen once");
  expect(text()).toContain("administrator restricts it");
  expect(
    tree.root.findAllByProps({ role: "alert" }).flatMap((el) => el.findAllByType("button")),
  ).toHaveLength(0);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("counts Speech Recognition as met when the local model needs none, and arms the mic", async () => {
  const { bridge, click, report, toReview } = await mount({ ...chosen, speak: true });
  const local = ok({
    ...report,
    permissions: { ...report.permissions, speech: "notRequired" as const },
  });
  bridge.permissions.mockResolvedValue(local);
  bridge.permissionAction.mockResolvedValue(local);
  await toReview();
  expect(textOf(tree.root.findByProps({ "data-summary": "voice" }))).toBe(
    "Speech to text on this Mac. Replies spoken with your Mac voice.",
  );
  expect(text()).not.toContain("Speech Recognition");
  await click("Agree and listen once");
  expect(bridge.start).toHaveBeenCalledWith({ listen: true });
});

it("arms the mic for OpenAI speech without Speech Recognition, which is only its backup (M3-03)", async () => {
  const { bridge, click, report, toReview } = await mount({
    ...chosen,
    speak: true,
    speechBackend: "openai-realtime",
    hasSpeechKey: true,
  });
  const denied = ok({
    ...report,
    speechBackup: true,
    permissions: { ...report.permissions, speech: "denied" as const },
  });
  bridge.permissions.mockResolvedValue(denied);
  bridge.permissionAction.mockResolvedValue(denied);
  await toReview();
  await click("Agree and listen once");
  expect(text()).not.toContain("Speech Recognition access changed");
  expect(bridge.start).toHaveBeenCalledExactlyOnceWith({ listen: true });
});

it("keeps Speech Recognition required for OpenAI speech with an older helper (M3-03)", async () => {
  const { bridge, click, report, toReview, buttons } = await mount({
    ...chosen,
    speak: true,
    speechBackend: "openai-realtime",
    hasSpeechKey: true,
  });
  const denied = ok({
    ...report,
    permissions: { ...report.permissions, speech: "denied" as const },
  });
  bridge.permissions.mockResolvedValue(denied);
  bridge.permissionAction.mockResolvedValue(denied);
  await toReview();
  expect(buttons("Agree and listen once")).toHaveLength(0);
  await click("Agree and start with typing");
  expect(bridge.start).toHaveBeenCalledExactlyOnceWith({ listen: false });
});

it("keeps Speech Recognition required for OpenAI speech without a saved key (M3-03)", async () => {
  // A ChatGPT plan pays for no transcription: no OpenAI API key is saved for speech.
  const { bridge, click, report, toReview, buttons } = await mount({
    ...chosen,
    provider: "codex-plan",
    model: "gpt-6.1-terra",
    prices: null,
    speak: true,
    speechBackend: "openai-realtime",
  });
  const denied = ok({
    ...report,
    speechBackup: true,
    permissions: { ...report.permissions, speech: "denied" as const },
  });
  bridge.permissions.mockResolvedValue(denied);
  bridge.permissionAction.mockResolvedValue(denied);
  await toReview();
  expect(text()).not.toContain("Speech to text on this Mac.");
  expect(buttons("Agree and listen once")).toHaveLength(0);
  await click("Agree and start with typing");
  expect(bridge.start).toHaveBeenCalledExactlyOnceWith({ listen: false });
});

it("explains the mic check needs Speech Recognition on OpenAI speech, and drops it once allowed (M3-03)", async () => {
  const { bridge, click, report } = await mount({
    speechBackend: "openai-realtime",
    hasSpeechKey: true,
  });
  const missing = ok({
    ...report,
    speechBackup: true,
    permissions: {
      ...report.permissions,
      microphone: "granted" as const,
      speech: "missing" as const,
    },
  });
  bridge.permissions.mockResolvedValue(missing);
  bridge.permissionAction.mockResolvedValue(missing);
  await click("Try the mic");
  expect(text()).toContain("This mic check needs Speech Recognition");
  expect(text()).toContain(
    "The check listens with Apple speech on this Mac. Persi Jarvis works without it on OpenAI speech, and uses it only as a backup.",
  );
  expect(text()).not.toContain("Voice is not allowed yet");
  expect(text()).toContain("Speech Recognition");
  expect(bridge.start).not.toHaveBeenCalled();
  const allowed = ok({ ...report, speechBackup: true });
  bridge.permissions.mockResolvedValue(allowed);
  bridge.permissionAction.mockResolvedValue(allowed);
  await click("Allow");
  expect(text()).not.toContain("This mic check needs Speech Recognition");
  expect(text()).not.toContain("OpenAI hears your requests.");
});

it("keeps Voice is not allowed yet on OpenAI speech when Microphone is also missing (M3-03)", async () => {
  const { bridge, click, report } = await mount({
    speechBackend: "openai-realtime",
    hasSpeechKey: true,
  });
  const missingBoth = ok({
    ...report,
    speechBackup: true,
    permissions: {
      ...report.permissions,
      microphone: "missing" as const,
      speech: "missing" as const,
    },
  });
  bridge.permissions.mockResolvedValue(missingBoth);
  await click("Try the mic");
  expect(text()).toContain("Voice is not allowed yet");
  expect(text()).not.toContain("This mic check needs Speech Recognition");
  expect(text()).toContain("OpenAI hears your requests.");
});

it("asks for the OpenAI key in place only when none is saved, and saves it with the model", async () => {
  const { bridge, click, pick } = await mount({ enabled: true });
  await click("Continue");
  await pick(first.label);
  const field = tree.root.findByProps({ placeholder: "Paste your OpenAI API key" });
  await act(async () => field.props.onChange({ target: { value: " sk-test " } }));
  await click("Continue");
  expect(bridge.saveConfig.mock.calls[0]![0]).toEqual({ apiKey: "sk-test" });
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    model: first.value,
    prices: first.prices,
  });
  for (const [patch] of bridge.saveConfig.mock.calls) expect(patch).not.toHaveProperty("decider");
});

it("comes back to the saved model, says it is saved and keeps it without another save", async () => {
  const { bridge, click, buttons } = await mount(chosen);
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
  await click("Agree and listen once");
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
  await click("Cancel voice check");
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

it("turns on with only the enabled flag, offers no mode choice and asks for the model first", async () => {
  const { bridge, click } = await mount({}, false);
  await click("Turn on Persi Jarvis");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ enabled: true });
  expect(text()).not.toMatch(/Guide|Dry run/);
  expect(text()).toContain("Choose a model");
  expect(bridge.permissions).not.toHaveBeenCalled();
});

it("waits for the native preflight and skips access when the current grants suffice", async () => {
  const { bridge, click, report } = await mount(chosen);
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(delayed.promise);
  await click("Continue");
  expect(text()).not.toContain("Allow access");
  expect(text()).not.toContain("Ready when you are");
  await act(async () => delayed.resolve(ok(report)));
  expect(text()).toContain("Ready when you are");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
});

it("keeps the practice result but hides the words when Show what Persi Jarvis heard is off", async () => {
  const { bridge, click, report } = await mount({ showHeard: false });
  const moment = () =>
    tree.root.findAllByType("div").find((el) => el.props["data-moment"])?.props["data-moment"];
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  act(() => {
    ticket.onReady();
    ticket.onSignal?.("listening");
    ticket.onSignal?.("recognizing");
    ticket.onSignal?.("said:open Safari at sunset");
  });
  expect(moment()).toBe("listening");
  expect(text()).not.toContain("You said");
  expect(text()).not.toContain("Safari at sunset");
  act(() => ticket.onSignal?.("sunset"));
  await act(async () => pending.resolve(ok(report)));
  // The practice still passes: only the words stay hidden.
  expect(moment()).toBe("heard");
  expect(text()).toContain("Persi Jarvis can hear you");
  expect(text()).not.toContain("You said");
  expect(text()).not.toContain("Safari at sunset");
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
  // Words that arrive are shown as they come, apart from the suggested phrase.
  act(() => ticket.onSignal?.("said:open"));
  expect(text()).toContain("You said");
  expect(text()).toContain("“open…");
  await act(async () => pending.resolve(ok(report)));
  // Sound with no final: its own text, and the words that never settled are gone.
  expect(text()).toContain("heard sound, but no words");
  expect(text()).not.toContain("You said");
  expect(moment()).toBe("rest");
  // No sound at all reads differently.
  bridge.permissionAction.mockImplementationOnce(async (_name, _action, p) => {
    p?.onSignal?.("listening");
    p?.onSignal?.("silence");
    return ok(report);
  });
  await click("Try again");
  expect(text()).toContain("No sound came through");
  expect(text()).toContain("Try again");
  // A scene word from the old practice still counts as being heard. A request is only shown.
  bridge.permissionAction.mockImplementationOnce(async (_name, _action, p) => {
    p?.onSignal?.("said:open Safari at sunset");
    p?.onSignal?.("sunset");
    p?.onSignal?.("said:late words");
    return ok(report);
  });
  await click("Try again");
  expect(moment()).toBe("heard");
  expect(text()).toContain("Persi Jarvis can hear you");
  expect(text()).toContain("Try saying");
  expect(text()).toContain("“open Safari at sunset”");
  expect(text()).not.toContain("late words");
  expect(text()).toContain("nothing was run");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  // A late signal from the first, finished practice changes nothing.
  act(() => ticket.onSignal?.("missed"));
  expect(moment()).toBe("heard");
});

it("keeps a neutral cancelling state until a cancelled welcome voice check settles", async () => {
  const { bridge, click, report } = await mount();
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  act(() => {
    ticket.onSignal?.("listening");
    ticket.onSignal?.("said:Hello");
  });
  expect(text()).toContain("“Hello…");
  await click("Cancel voice check");
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
  // While the helper is still tearing down, never claim the microphone is already off.
  expect(text()).toContain("Cancelling voice check…");
  expect(text()).not.toContain("You said");
  expect(text()).not.toContain("stays off");
  expect(text()).not.toContain("off again");
  await act(async () => {
    pending.resolve(ok(report));
  });
  expect(text()).toContain("The mic stays off until you press it.");
  expect(text()).not.toContain("Cancelling voice check…");
});

// M3-01: on M3, Try the mic went straight back to the welcome title with a Speech Recognition
// row and a dimmed button. Every ending of a try names what happened and the button works again.
it("ends a welcome voice check refused for missing speech access on a visible outcome", async () => {
  const { bridge, click, report } = await mount();
  const noSpeech = ok({
    ...report,
    permissions: { ...report.permissions, speech: "missing" as const },
  });
  bridge.permissions.mockResolvedValue(noSpeech);
  await click("Try the mic");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(text()).toContain("Voice is not allowed yet");
  expect(text()).not.toContain("Welcome to Persi Jarvis");
  expect(text()).toContain("Speech Recognition");
  expect(tree.root.findAllByProps({ "aria-label": "Try again" })[0]!.props.disabled).toBe(false);
  // Coming back from System Settings rereads macOS; a click meanwhile is kept, not dropped.
  const reread = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(reread.promise);
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  const granted = ok(report);
  bridge.permissions.mockResolvedValue(granted);
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  // The button stays usable during the read: the helper asserts it is not disabled.
  await click("Try again");
  expect(text()).toContain("Getting ready");
  await act(async () => reread.resolve(granted));
  expect(text()).not.toContain("Voice is not allowed yet");
  expect(bridge.permissionAction).toHaveBeenCalledOnce();
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  await act(async () => {
    ticket.onSignal?.("silence");
    pending.resolve(granted);
  });
  expect(text()).toContain("No sound came through");
  await click("Try again");
});

it("keeps the welcome voice check visible when the helper fails without access", async () => {
  const { bridge, click, report } = await mount();
  const noSpeech = ok({
    ...report,
    permissions: { ...report.permissions, speech: "missing" as const },
  });
  const pending = deferredPromise<{ ok: false; error: "unavailable" }>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  act(() => ticket.onSignal?.("listening"));
  expect(text()).toContain("Listening…");
  const reread = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(reread.promise);
  await act(async () => pending.resolve({ ok: false, error: "unavailable" }));
  // While macOS is read again the check is still in progress, never the resting welcome, and
  // never "Listening…" with the microphone already off.
  expect(text()).not.toContain("Welcome to Persi Jarvis");
  expect(text()).not.toContain("Listening…");
  expect(text()).toContain("Getting ready");
  await act(async () => reread.resolve(noSpeech));
  expect(text()).toContain("Voice is not allowed yet");
  await click("Try again");
});

/** A welcome try refused for Speech Recognition, then a reread of macOS still in flight. */
async function refusedThenRereading() {
  const m = await mount();
  const noSpeech = ok({
    ...m.report,
    permissions: { ...m.report.permissions, speech: "missing" as const },
  });
  m.bridge.permissions.mockResolvedValue(noSpeech);
  await m.click("Try the mic");
  expect(text()).toContain("Voice is not allowed yet");
  const reread = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  m.bridge.permissions.mockReturnValueOnce(reread.promise);
  const granted = ok(m.report);
  m.bridge.permissions.mockResolvedValue(granted);
  return { ...m, reread, granted };
}
const tryAgain = () =>
  tree.root.findAllByType("button").find((el) => el.props["aria-label"] === "Try again")!;

it("cancels a Try the mic click waiting behind a reread without opening the mic", async () => {
  const { bridge, click, reread, granted } = await refusedThenRereading();
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await click("Try again");
  expect(text()).toContain("Getting ready");
  await click("Cancel voice check");
  // Granted now: a click that survived the cancel would open the mic here.
  await act(async () => reread.resolve(granted));
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(text()).not.toContain("Getting ready");
  expect(text()).not.toContain("Cancelling");
  await click("Try the mic");
  expect(bridge.permissionAction).toHaveBeenCalledOnce();
});

it("takes a click that lands in the same moment the window regains focus", async () => {
  const { bridge, reread, granted } = await refusedThenRereading();
  const button = tryAgain();
  // The focus read takes the lock before React shows it; the click must still count.
  act(() => {
    window.dispatchEvent(new Event("focus"));
    button.props.onClick();
  });
  expect(text()).toContain("Getting ready");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  await act(async () => reread.resolve(granted));
  expect(bridge.permissionAction).toHaveBeenCalledOnce();
});

it("cancels the waiting check, not a new one, when another read follows the first", async () => {
  const { bridge, click, reread, granted } = await refusedThenRereading();
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await click("Try again");
  const pending = deferredPromise<typeof granted>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await act(async () => reread.resolve(granted));
  expect(bridge.permissionAction).toHaveBeenCalledOnce();
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  // A second focus while the check runs waits; Cancel stops this check and opens nothing new.
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await click("Cancel voice check");
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
  await act(async () => pending.resolve(granted));
  expect(bridge.permissionAction).toHaveBeenCalledOnce();
  expect(text()).not.toContain("Getting ready");
});

it("never opens the mic for a waiting click once the window is left", async () => {
  const { bridge, click, reread, granted } = await refusedThenRereading();
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await click("Try again");
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
  });
  await act(async () => reread.resolve(granted));
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(text()).not.toContain("Getting ready");
  await click("Try the mic");
});

it("drops Voice is not allowed yet when a reread finds the grant", async () => {
  const { reread, granted } = await refusedThenRereading();
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await act(async () => reread.resolve(granted));
  expect(text()).not.toContain("Voice is not allowed yet");
  expect(tryAgain()).toBeUndefined();
});

it("ends on a visible outcome when the helper reports access missing after the try", async () => {
  const { bridge, click, report } = await mount();
  bridge.permissionAction.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, microphone: "denied" as const } }),
  );
  await click("Try the mic");
  expect(text()).toContain("Voice is not allowed yet");
  expect(text()).toContain("Microphone");
  await click("Try again");
});

it("never ends a welcome voice check on the resting screen without a word", async () => {
  const { bridge, click } = await mount();
  bridge.permissionAction.mockResolvedValueOnce(undefined as never);
  await click("Try the mic");
  expect(text()).not.toContain("Getting ready");
  expect(text()).toContain("Speech is unavailable");
  await click("Try again");
});

it("can continue setup during a sample without reviving a cancelled response", async () => {
  const { bridge, click, report, buttons } = await mount();
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(pending.promise);
  await click("Try the mic");
  const ticket = bridge.permissionAction.mock.calls[0]![2]!;
  const again = buttons("Turn on Persi Jarvis")[0]!.props.onClick;
  await click("Turn on Persi Jarvis");
  act(() => again());
  expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await act(async () => {
    ticket.onSignal?.("night");
    pending.resolve(ok(report));
  });
  expect(text()).toContain("Choose a model");
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
});

it("explains a decision model refusal after consent without starting a session", async () => {
  const { bridge, click, toReview } = await mount(chosen);
  await toReview();
  const status = await bridge.status();
  bridge.status.mockResolvedValueOnce(
    ok<LiveAgentStatus>({ ...status.value, ready: false, reason: "no_decision_key" }),
  );
  await click("Agree and listen once");
  expect(text()).toContain("check setup");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("keeps setup safe across a rebind, a lost shortcut and the final review", async () => {
  let press!: (shortcut: string, taken: boolean) => void;
  const release = vi.fn();
  const testShortcut = vi.fn((receive: typeof press) => {
    press = receive;
    return release;
  });
  const { bridge, events, click, pick } = await mount(
    { enabled: true, hasKey: true },
    true,
    {},
    { testShortcut },
  );
  await click("Continue");
  await pick(first.label);
  await click("Continue");
  await click("Continue");
  const key = (type: string, code: string) => {
    act(() => {
      events.dispatchEvent(Object.assign(new Event(type), { code }));
    });
  };
  const held = () => tree.root.findAllByType("kbd").filter((key) => key.props["data-held"]).length;
  key("keydown", "ControlLeft");
  key("keydown", "AltRight");
  expect(held()).toBe(2);
  act(() => {
    for (let n = 0; n < 6; n++) press("Control+Alt+H", false);
  });
  expect(held()).toBe(3);
  key("keyup", "AltRight");
  expect(held()).toBe(1);
  act(() => {
    events.dispatchEvent(new Event("blur"));
  });
  expect(held()).toBe(0);
  expect(text()).toContain("Shortcut works");
  // A background test has no local keyup. Its receipt cannot light a future H.
  act(() => press("Control+Alt+H", false));
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  key("keydown", "ControlLeft");
  key("keydown", "AltRight");
  expect(held()).toBe(2);
  key("keyup", "ControlLeft");
  key("keyup", "AltRight");
  act(() => press("Control+Alt+H", true));
  expect(text()).not.toContain("Shortcut works");
  await click("Change");
  key("keydown", "ControlLeft");
  key("keydown", "AltLeft");
  await act(async () => {
    events.dispatchEvent(Object.assign(new Event("keydown"), { code: "KeyK" }));
  });
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ enabled: true, shortcut: "Control+Alt+K" });
  act(() => press("Control+Alt+H", false));
  expect(text()).not.toContain("Shortcut works");
  act(() => press("Control+Alt+K", false));
  expect(text()).toContain("Shortcut works");
  for (const code of ["KeyH", "KeyK"]) {
    await click("Change");
    key("keydown", "ControlLeft");
    key("keydown", "AltLeft");
    await act(async () => {
      events.dispatchEvent(Object.assign(new Event("keydown"), { code }));
    });
    expect(text()).not.toContain("Shortcut works");
  }
  await click("Continue");
  act(() => press("Control+Alt+K", false));
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(testShortcut).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
  await click("Agree and listen once");
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(bridge.start).toHaveBeenCalledWith({ listen: true });
});

it("leaves a rejected replacement on the voice step and keeps the working binding", async () => {
  const { bridge, events, click, pick } = await mount({ enabled: true, hasKey: true });
  await click("Continue");
  await pick(first.label);
  await click("Continue");
  await click("Continue");
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "shortcut_taken" });
  await click("Change");
  await act(async () => {
    for (const code of ["ControlLeft", "MetaRight", "KeyK"]) {
      events.dispatchEvent(Object.assign(new Event("keydown"), { code }));
    }
  });
  expect(text()).toContain("is taken");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  expect(text()).not.toContain("is taken");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    enabled: true,
    shortcut: "Command+Control+K",
  });
  expect(bridge.start).not.toHaveBeenCalled();
});

it("offers a working replacement when another app owns the shortcut", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "shortcut_taken" });
  await click("Turn on Persi Jarvis");
  expect(bridge.permissions).not.toHaveBeenCalled();
  await click("Control + Option + K");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ enabled: true, shortcut: "Control+Alt+K" });
  expect(text()).toContain("Choose a model");
});

it("shows the latest failure without losing shortcut alternatives", async () => {
  const { bridge, click } = await mount();
  bridge.saveConfig
    .mockResolvedValueOnce({ ok: false, error: "shortcut_taken" })
    .mockResolvedValueOnce({ ok: false, error: "busy" });
  await click("Turn on Persi Jarvis");
  await click("Control + Option + K");
  expect(text()).toContain("Wait for the current");
  expect(text()).not.toContain("is taken");
  await click("Control + Option + K");
  expect(text()).toContain("Choose a model");
});

it("stops offering refused shortcuts and records one in place, never in Settings", async () => {
  const { bridge, click, buttons } = await mount();
  bridge.saveConfig.mockResolvedValue({ ok: false, error: "shortcut_taken" });
  await click("Turn on Persi Jarvis");
  await click("Control + Option + K");
  await click("Control + Option + J");
  const labels = tree.root.findAllByType("button").map((button) => button.children.join(""));
  expect(labels).toContain("Change");
  expect(labels.some((label) => label.startsWith("Control + Option"))).toBe(false);
  expect(text()).not.toContain("Settings");
  expect(bridge.permissions).not.toHaveBeenCalled();
  await act(async () => buttons("Change")[0]!.props.onClick());
  expect(text()).toContain("Press your shortcut");
});

it("lets the app's shortcuts go while recording, and Escape cancels only the recording", async () => {
  const { bridge, events, suppress, click, buttons } = await mount();
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "shortcut_taken" });
  await click("Turn on Persi Jarvis");
  expect(suppress).not.toHaveBeenCalled();
  await act(async () => buttons("Change")[0]!.props.onClick());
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
  expect(text()).toContain("Change");
  expect(suppress).toHaveBeenLastCalledWith(false);
  await act(async () => buttons("Change")[0]!.props.onClick());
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
  expect(text()).toContain("Choose a model");
  const disabled = (label: string) =>
    tree.root.findAllByProps({ role: "radio" }).find((el) => textOf(el).includes(label))!.props
      .disabled === true;
  await pick(first.label);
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
  await pick("Custom server");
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

it("closes an inner page back to the page that opened it, and the setup only from a main page", async () => {
  const { bridge, click, dismiss, toReview, openVoiceOptions } = await mount(chosen);
  expect(await dismiss()).toBe(false);
  await toReview();
  expect(await dismiss()).toBe(false);
  await openVoiceOptions();
  expect(text()).toContain("Hear a sample reply");
  expect(await dismiss()).toBe(true);
  expect(text()).toContain("Spending limit");
  // Escape does not blur the field: the typed limit is still saved.
  const limit = tree.root.findByProps({ "aria-label": "Spending limit" });
  await act(async () => limit.props.onChange({ target: { value: "7" } }));
  expect(await dismiss()).toBe(true);
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ capUsd: 7 });
  expect(text()).toContain("Ready when you are");
  expect(text()).toContain("$7");
  const change = (row: number) =>
    act(async () =>
      tree.root
        .findAllByType("button")
        .filter((el) => el.children.includes("Change"))
        [row]!.props.onClick(),
    );
  await change(1);
  expect(text()).toContain("Choose an action risk check");
  expect(await dismiss()).toBe(true);
  await change(0);
  expect(text()).toContain("Choose a model");
  expect(await dismiss()).toBe(true);
  expect(text()).toContain("Ready when you are");
  // Back from a Change goes to the summary too, not to an earlier setup step.
  await change(0);
  await click("Back");
  expect(text()).toContain("Ready when you are");
  // Access was already allowed, so this summary came straight from the first page: Back goes
  // there, never to a step the person did not see.
  await click("Back");
  expect(text()).toContain("Welcome to Persi Jarvis");
  expect(await dismiss()).toBe(false);
});

it("walks Back through the screens actually seen, inner pages first, keeping every choice", async () => {
  const { bridge, events, click, report, dismiss } = await mount(chosen, false);
  await click("Continue");
  expect(text()).toContain("Allow access on this Mac");
  bridge.permissions.mockResolvedValue(
    ok({ ...report, ready: true, permissions: { ...report.permissions, screen: "granted" } }),
  );
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  await click("Continue");
  expect(text()).toContain("Talk to Persi Jarvis");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  // Voice was the last step. Opening it again from Change must not consume that history.
  await changeVoice();
  expect(await dismiss()).toBe(true);
  expect(text()).toContain("Ready when you are");
  // Summary, More options, Voice options: each inner page has Back and Done.
  await click("More options");
  const footer = () =>
    tree.root
      .findAll((el) => el.props["data-slot"] === "hands-footer")[0]!
      .findAllByType("button")
      .map((el) => `${textOf(el)}|${el.props["aria-label"] ?? ""}`);
  expect(footer()).toEqual(["Back|Back to the summary", "Done|"]);
  const limit = tree.root.findByProps({ "aria-label": "Spending limit" });
  await act(async () => limit.props.onChange({ target: { value: "8" } }));
  await click("Voice options");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ capUsd: 8 });
  expect(text()).toContain("Hear a sample reply");
  expect(footer()).toEqual(["Back|Back to More options", "Done|"]);
  await click("Back");
  expect(text()).toContain("More options");
  // The limit typed before Voice options is still there.
  expect(tree.root.findByProps({ "aria-label": "Spending limit" }).props.value).toBe("8");
  await click("Done");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ capUsd: 8 });
  expect(text()).toContain("Ready when you are");
  // Then the main steps in reverse: voice, access, the first page.
  await click("Back");
  expect(text()).toContain("Talk to Persi Jarvis");
  await click("Back");
  expect(text()).toContain("All set on this Mac");
  await click("Back");
  expect(text()).toContain("Welcome to Persi Jarvis");
  expect(bridge.start).not.toHaveBeenCalled();
});

it("leaves Voice options during a focus check and ignores the late failure", async () => {
  const { bridge, events, dismiss, click, close, toReview, openVoiceOptions } = await mount(chosen);
  await toReview();
  await openVoiceOptions();
  const pending = deferredPromise<{ ok: false; error: "busy" }>();
  bridge.permissions.mockReturnValueOnce(pending.promise);
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
    events.dispatchEvent(new Event("focus"));
  });
  const calls = bridge.permissions.mock.calls.length;
  expect(await dismiss()).toBe(true);
  expect(text()).toContain("Spending limit");
  expect(close).not.toHaveBeenCalled();
  await act(async () => pending.resolve({ ok: false, error: "busy" }));
  expect(bridge.permissions).toHaveBeenCalledTimes(calls);
  expect(tree.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  await click("Back");
  expect(text()).toContain("Ready when you are");
  expect(bridge.permissions).toHaveBeenCalledTimes(calls + 1);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("returns from Change Voice during a focus check and waits for a fresh summary reading", async () => {
  const { bridge, events, click, toReview, buttons } = await mount(chosen);
  await toReview();
  await changeVoice();
  const pending = deferredPromise<{ ok: false; error: "busy" }>();
  bridge.permissions.mockReturnValueOnce(pending.promise);
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  const calls = bridge.permissions.mock.calls.length;
  await click("Back");
  expect(text()).toContain("Checking access");
  expect(buttons("Agree and ")[0]!.props.disabled).toBe(true);
  expect(bridge.permissions).toHaveBeenCalledTimes(calls);
  await act(async () => pending.resolve({ ok: false, error: "busy" }));
  expect(bridge.permissions).toHaveBeenCalledTimes(calls + 1);
  expect(text()).toContain("Ready when you are");
  expect(buttons("Agree and ")[0]!.props.disabled).toBe(false);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("waits for the typed limit before closing and never writes it twice", async () => {
  const { bridge, dismiss, toReview, click, close, events } = await mount(chosen);
  await toReview();
  await click("More options");
  const limit = tree.root.findByProps({ "aria-label": "Spending limit" });
  await act(async () => limit.props.onChange({ target: { value: "6" } }));
  const saved = deferredPromise<Awaited<ReturnType<HandsBridge["saveConfig"]>>>();
  bridge.saveConfig.mockReturnValueOnce(saved.promise);
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  await click("Done");
  await act(async () => {
    expect(dismiss.close()).toBe(true);
  });
  expect(close).not.toHaveBeenCalled();
  expect(text()).toContain("Spending limit");
  await act(async () => saved.resolve(ok({ ...LIVE_AGENT_DEFAULT_CONFIG, ...chosen, capUsd: 6 })));
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ capUsd: 6 });
  expect(close).toHaveBeenCalledOnce();
  expect(bridge.start).not.toHaveBeenCalled();
});

it("keeps the limit available for retry when Close cannot save it", async () => {
  const { bridge, dismiss, toReview, click, close } = await mount(chosen);
  await toReview();
  await click("More options");
  const limit = () => tree.root.findByProps({ "aria-label": "Spending limit" });
  await act(async () => limit().props.onChange({ target: { value: "6" } }));
  bridge.saveConfig.mockResolvedValueOnce({ ok: false, error: "unavailable" });
  await act(async () => {
    expect(dismiss.close()).toBe(true);
  });
  expect(close).not.toHaveBeenCalled();
  expect(limit().props.value).toBe("6");
  await act(async () => {
    dismiss.close();
  });
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ capUsd: 6 });
  expect(close).toHaveBeenCalledOnce();
});

it("opens the voice step from the summary and comes back to it on Continue", async () => {
  const { bridge, click, dismiss, toReview } = await mount(chosen);
  await toReview();
  await changeVoice();
  expect(text()).toContain("Talk to Persi Jarvis");
  await click("Back");
  expect(text()).toContain("Ready when you are");
  // Escape or a click outside goes back the same way, never ending the setup from a Change.
  await changeVoice();
  expect(await dismiss()).toBe(true);
  expect(text()).toContain("Ready when you are");
  await changeVoice();
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  // Back from the summary still goes where the summary came from, not to the voice step again.
  await click("Back");
  expect(text()).toContain("Welcome to Persi Jarvis");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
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
  await act(async () =>
    tree.root
      .findAllByType("button")
      .filter((el) => el.children.includes("Change"))[0]!
      .props.onClick(),
  );
  expect(text()).toContain("Choose a model");
  await click("Replace key");
  const field = tree.root.findByProps({ placeholder: "Paste your OpenAI API key" });
  await act(async () => field.props.onChange({ target: { value: "sk-other" } }));
  bridge.visionModels.mockResolvedValueOnce({ ok: false, error: "key_rejected" as never });
  await click("Continue");
  expect(text()).toContain("OpenAI did not accept this API key");
});

const editField = (field: ReactTestInstance, value: string) =>
  act(async () => field.props.onChange({ target: { value } }));
const disabledButton = (label: string) =>
  tree.root.findAllByType("button").find((el) => el.children.includes(label))!.props.disabled;

it("drops the previous route and billing text when a saved model changes to Ollama", async () => {
  const { click, toReview, buttons, pick, bridge } = await mount({ ...chosen, decider: "planner" });
  await toReview();
  expect(text()).toContain("OpenAI gets screen images");
  await act(async () => buttons("Change")[0]!.props.onClick());
  await pick("Ollama");
  await editField(tree.root.findByProps({ "aria-label": "Model name" }), "local-vision");
  bridge.routeCheck
    .mockResolvedValueOnce(ok({ check: "connection" as const, code: "ok" as const, models: [] }))
    .mockResolvedValueOnce(ok({ check: "vision" as const, code: "ok" as const, ms: 32 }));
  await click("Check connection");
  await click("Check pictures");
  const status = await bridge.status();
  if (!status.ok) throw Error();
  bridge.status.mockResolvedValueOnce(ok({ ...status.value, recipients: ["Local server"] }));
  await click("Continue");
  expect(text()).toContain("Ollama on this Mac");
  expect(text()).toContain("Persi sends nothing off this Mac");
  expect(text()).not.toMatch(/OpenAI|ChatGPT|per session/);
  expect(bridge.permissions).toHaveBeenCalledTimes(2);
});

it("checks a custom server before saving and never forwards a typed key to a changed address", async () => {
  const { bridge, click } = await mount({ provider: "openai-compatible" });
  await click("Turn on Persi Jarvis");
  expect(text()).toContain("Recommended");
  expect(disabledButton("Continue")).toBe(true);
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
  const [address, key, model, input, output] = tree.root.findAllByType(Input);
  await editField(address!, "http://192.168.1.4/v1");
  await editField(model!, "vision-1");
  await editField(key!, "sk-server");
  expect(disabledButton("Check connection")).toBe(true);
  expect(bridge.routeCheck).not.toHaveBeenCalled();
  await editField(address!, "https://api.example.com/v1");
  expect(key!.props.value).toBe("");
  await editField(key!, "sk-new");
  await editField(input!, "0.5");
  await editField(output!, "2");
  bridge.routeCheck.mockResolvedValueOnce(
    ok({ check: "connection" as const, code: "ok" as const, models: [] }),
  );
  await click("Check connection");
  expect(bridge.routeCheck).toHaveBeenCalledExactlyOnceWith({
    check: "connection",
    baseUrl: "https://api.example.com/v1",
    model: "vision-1",
    apiKey: "sk-new",
  });
  expect(disabledButton("Continue")).toBe(true);
  bridge.routeCheck.mockResolvedValueOnce(
    ok({ check: "vision" as const, code: "wrong_answer" as const, ms: 42 }),
  );
  await click("Check pictures");
  expect(disabledButton("Continue")).toBe(true);
  expect(bridge.saveConfig).toHaveBeenCalledOnce();
  bridge.routeCheck.mockResolvedValueOnce(
    ok({ check: "vision" as const, code: "ok" as const, ms: 42 }),
  );
  await click("Check pictures");
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    provider: "openai-compatible",
    requireVision: true,
    baseUrl: "https://api.example.com/v1",
    model: "vision-1",
    prices: { inputPerM: 0.5, outputPerM: 2 },
    apiKey: "sk-new",
  });
  await click("Continue");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  expect(text()).toContain("Billed by api.example.com");
});

it("binds a Claude choice to the checked key and version without sending a screen or saving on lookup", async () => {
  const { bridge, click, pick, buttons } = await mount({
    enabled: true,
    version: 12,
    hasKey: true,
  });
  await click("Continue");
  await pick("Claude");
  // A saved OpenAI key and a Claude Code credential are both ineligible.
  expect(disabledButton("List Claude models")).toBe(true);
  const key = tree.root.findByType(Input);
  await editField(key, "synthetic-session");
  expect(disabledButton("List Claude models")).toBe(true);
  const apiKey = "sk-ant-api03-synthetic-example";
  await editField(key, apiKey);
  const prices = { inputPerM: 0.1, outputPerM: 0.5 };
  const models = [
    { id: "claude-haiku-5-5", vision: true, prices },
    { id: "claude-opus-5-5", vision: false, prices: { inputPerM: 4, outputPerM: 20 } },
    { id: "claude-sonnet-5-5", vision: true, prices: null },
    { id: "claude-fable-5-2", vision: true, prices },
  ];
  const listed = ok({ check: "connection" as const, code: "listed" as const, models });
  bridge.routeCheck.mockResolvedValueOnce(listed).mockResolvedValueOnce(listed);
  await click("List Claude models");
  expect(bridge.routeCheck).toHaveBeenCalledExactlyOnceWith({
    provider: "anthropic",
    check: "connection",
    baseUrl: "",
    model: "",
    expectedVersion: 12,
    apiKey,
  });
  expect(disabledButton("Continue")).toBe(true);
  expect(buttons("Claude Opus")).toHaveLength(0);
  expect(buttons("Claude Sonnet")).toHaveLength(0);
  expect(buttons("Claude Fable")).toHaveLength(0);
  expect(text()).toContain("$2.50");
  await act(async () => buttons("Claude Haiku 5.5")[0]!.props.onClick());
  expect(disabledButton("Continue")).toBe(false);
  const replacement = apiKey + "-other";
  await editField(key, replacement);
  expect(disabledButton("Continue")).toBe(true);
  expect(buttons("Claude Haiku")).toHaveLength(0);
  await click("List Claude models");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await act(async () => buttons("Claude Haiku 5.5")[0]!.props.onClick());
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    provider: "anthropic",
    baseUrl: "",
    apiKey: replacement,
    model: "claude-haiku-5-5",
    prices,
    expectedVersion: 12,
  });
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.visionModels).not.toHaveBeenCalled();
});

it("uses the checked model's rates and drops proof when the OpenRouter model or key changes", async () => {
  const { bridge, click, pick } = await mount({ enabled: true });
  await click("Continue");
  await pick("OpenRouter");
  const [key, model] = tree.root.findAllByType(Input);
  await editField(key!, "or-example");
  const prices = { inputPerM: 0.35, outputPerM: 1.25 };
  const models = [
    { id: "example/one", prices, vision: true },
    { id: "example/two", prices, vision: true },
    { id: "example/unknown", prices: null, vision: true },
  ];
  const listed = ok({ check: "connection" as const, code: "listed" as const, models });
  const passed = ok({ check: "vision" as const, code: "ok" as const, ms: 42 });
  bridge.routeCheck.mockResolvedValueOnce(listed).mockResolvedValueOnce(passed);
  expect(bridge.routeCheck).not.toHaveBeenCalled();
  await click("Check connection");
  await editField(model!, "example/unknown");
  expect(disabledButton("Check pictures")).toBe(true);
  await editField(model!, "example/one");
  await click("Check pictures");
  expect(disabledButton("Continue")).toBe(false);
  await editField(model!, "example/two");
  expect(disabledButton("Continue")).toBe(true);
  await editField(key!, "or-another");
  expect(disabledButton("Check pictures")).toBe(true);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  bridge.routeCheck.mockResolvedValueOnce(listed).mockResolvedValueOnce(passed);
  await click("Check connection");
  await click("Check pictures");
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    provider: "openai-compatible",
    requireVision: true,
    baseUrl: "https://openrouter.ai/api/v1",
    model: "example/two",
    apiKey: "or-another",
    prices,
  });
});

it("saves zero rates for local Ollama and refuses to treat a cloud model as local", async () => {
  const { bridge, click, pick } = await mount({ enabled: true });
  await click("Continue");
  await pick("OpenRouter");
  await editField(tree.root.findAllByType(Input)[0]!, "or-example");
  await pick("Ollama");
  const model = tree.root.findByProps({ "aria-label": "Model name" });
  await editField(model, "example:cloud");
  expect(disabledButton("Check connection")).toBe(true);
  await editField(model, "example:4b");
  bridge.routeCheck
    .mockResolvedValueOnce(ok({ check: "connection" as const, code: "ok" as const, models: [] }))
    .mockResolvedValueOnce(ok({ check: "vision" as const, code: "ok" as const, ms: 32 }));
  await click("Check connection");
  await click("Check pictures");
  for (const [request] of bridge.routeCheck.mock.calls)
    expect(request).not.toHaveProperty("apiKey");
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    provider: "openai-compatible",
    requireVision: true,
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "example:4b",
    prices: { inputPerM: 0, outputPerM: 0 },
  });
});

it("keeps a previously verified OpenRouter model without saving again or making another request", async () => {
  const baseUrl = "https://openrouter.ai/api/v1";
  const model = "example/read";
  const { bridge, click, toReview, buttons } = await mount({
    ...chosen,
    provider: "openai-compatible",
    baseUrl,
    model,
    hasKey: true,
    prices: { inputPerM: 1, outputPerM: 2 },
    visionCheck: { baseUrl, model, ok: true, atMs: 100 },
  });
  await toReview();
  await act(async () => buttons("Change")[0]!.props.onClick());
  expect(text()).toContain("It read the number in the last test picture.");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  expect(bridge.routeCheck).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("keeps a failed saved picture check blocked after a connection alone succeeds", async () => {
  const baseUrl = "http://127.0.0.1:11434/v1";
  const model = "example:4b";
  const { bridge, click } = await mount(
    {
      enabled: true,
      provider: "openai-compatible",
      baseUrl,
      model,
      prices: { inputPerM: 0, outputPerM: 0 },
      visionCheck: { baseUrl, model, ok: false, atMs: 1 },
    },
    true,
    { ready: false, reason: "vision_failed" },
  );
  await click("Continue");
  bridge.routeCheck.mockResolvedValueOnce(
    ok({ check: "connection" as const, code: "ok" as const, models: [] }),
  );
  await click("Check connection");
  expect(disabledButton("Continue")).toBe(true);
  expect(disabledButton("Check pictures")).toBe(false);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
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
  // Allowed earlier in this window, so the row offers to allow it again.
  await click("Allow again");
  expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "request");
  expect(text()).not.toContain("Open list");
  await act(async () => prompt.resolve({ ok: false, error: "unavailable" }));
  expect(text()).not.toContain("Open list");
});

it("does not refresh permissions when a pane opens after leaving the wizard", async () => {
  const { bridge, click, report } = await mount(chosen, false);
  vi.stubGlobal("document", { hasFocus: () => true });
  await click("Continue");
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissionAction.mockReturnValueOnce(delayed.promise);
  await click("Allow");
  act(() => tree.unmount());
  await act(async () => delayed.resolve(ok(report)));
  expect(bridge.permissions).toHaveBeenCalledTimes(1);
});

it("does not reload configuration after closing during model discovery", async () => {
  const { bridge, click, pick } = await mount({ enabled: true, hasKey: true });
  await click("Continue");
  await pick(first.label);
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
  expect(text()).toContain("OpenAI gets screen images");
  expect(text()).toContain("Speech to text on this Mac");
  expect(text()).not.toMatch(/planner|Vision model|Recipients|Manage OpenAI key/);
  await act(async () => buttons("Change")[1]!.props.onClick());
  // The editor says what each check measured.
  expect(text()).toContain("OpenAI Decisions about 0.2 s");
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
    tree.root.findAllByType("button").find((el) => el.children.includes("Agree and listen once"))
      ?.props.disabled,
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
  expect(textOf(tree.root.findByProps({ "data-missing-check-key": true }))).toBe(
    "Add an OpenAI key below, or use Same model.",
  );
  expect(text()).toContain(
    "api.example.com gets screen images, app details, your request and prior steps. OpenAI gets your request and each step as text.",
  );
  const field = tree.root.findByProps({ "aria-label": "OpenAI API key for action risk checks" });
  await act(async () => field.props.onChange({ target: { value: "sk-check" } }));
  const form = tree.root.findAllByType("form")[0]!;
  await act(async () => form.props.onSubmit({ preventDefault() {} }));
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ decisionsApiKey: "sk-check" });
});

it("blocks OpenAI Decisions without a key, never switches the check by itself and offers checks that keep the gate", async () => {
  jevSettings.value = { provider: "openrouter", apiKey: "saved", model: "" };
  const { bridge, click, buttons } = await mount(
    { ...chosen, provider: "codex-plan", model: "gpt-6.1-terra", hasKey: false, prices: null },
    true,
    { ready: false, reason: "no_decision_key", recipients: ["OpenAI"] },
  );
  await click("Continue");
  // One line keeps the summary its height: the key field below it, or another check in one click.
  // On the plan it says why the key is needed and offers the check that needs no key first.
  // Built-in rules only is never the way around a missing key.
  expect(textOf(tree.root.findByProps({ "data-missing-check-key": true }))).toBe(
    "Needs an API key, not your plan. Use Same model or Jev.",
  );
  expect(useCheck("Use Jev")).toHaveLength(1);
  expect(useCheck("Use Same model")).toHaveLength(1);
  expect(useCheck("Use Built-in rules only")).toHaveLength(0);
  expect(
    tree.root.findAllByProps({ "aria-label": "OpenAI API key for action risk checks" }),
  ).not.toEqual([]);
  // Nothing was saved or started while the key is missing.
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Use Same model");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "planner" });
  expect(bridge.start).not.toHaveBeenCalled();
  // The summary then says what the new check costs, and nothing else goes to OpenAI.
  expect(text()).toContain(
    "Rates its own steps for risk. Each checked step uses one more turn of your plan.",
  );
  expect(tree.root.findAll((el) => el.props["data-missing-check-key"] === true)).toEqual([]);
  expect(text()).not.toContain("OpenAI bills the check separately");
});

it("offers Jev for a missing key only once Jev has a provider and key", async () => {
  const { bridge, click } = await mount(
    { ...chosen, provider: "codex-plan", model: "gpt-6.1-terra", hasKey: false, prices: null },
    true,
    { ready: false, reason: "no_decision_key", recipients: ["OpenAI"] },
  );
  await click("Continue");
  expect(useCheck("Use Jev")).toHaveLength(0);
  expect(useCheck("Use Same model")).toHaveLength(1);
  // Agreeing still starts nothing while the key is missing, and says why.
  const agree = tree.root
    .findAllByType("button")
    .find((el) => textOf(el).startsWith("Agree and "))!;
  await act(async () => agree.props.onClick());
  expect(bridge.start).not.toHaveBeenCalled();
});

it("offers an explicit restart instead of asking for an applied grant again", async () => {
  const { bridge, click, report } = await mount(chosen, false);
  const restart = vi.fn(async () => {});
  Object.assign(window, { desktopBridge: { relaunchForComputerUse: restart } });
  bridge.permissions.mockResolvedValueOnce(
    ok({ ...report, permissions: { ...report.permissions, screen: "relaunch" } }),
  );
  await click("Continue");
  expect(restart).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("button").some((el) => el.children.includes("Allow"))).toBe(false);
  await click("Quit and reopen");
  expect(restart).toHaveBeenCalledOnce();
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  await click("Open System Settings");
  expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
});

it("names revoked access after voice options and opens only the affected pane", async () => {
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
  // Back to the page that opened it, then to the summary.
  expect(text()).toContain("Spending limit");
  await click("Done");
  expect(text()).toContain("Screen Recording");
  expect(
    tree.root.findAllByType("button").find((el) => el.children.includes("Agree and listen once"))
      ?.props.disabled,
  ).toBe(true);
  await click("Open System Settings");
  expect(bridge.permissionAction).toHaveBeenCalledExactlyOnceWith("screen", "openPane");
});

it("rechecks on review entry after a failed voice read, then queues focus while checking", async () => {
  const { bridge, report, events, buttons, click, toReview } = await mount(chosen);
  await toReview();
  await changeVoice();
  const focus = () =>
    act(async () => {
      events.dispatchEvent(new Event("focus"));
    });
  bridge.permissions.mockResolvedValueOnce({ ok: false, error: "busy" });
  await focus();
  const delayed = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(delayed.promise);
  await click("Continue");
  const start = () =>
    (buttons("Agree and listen once")[0] ?? buttons("Agree and start with typing")[0])!.props
      .disabled;
  expect(start()).toBe(true);
  expect(text()).toContain("Checking access");
  expect(text()).not.toContain("Allow access");
  await focus();
  bridge.permissions.mockRejectedValueOnce(new Error("probe unavailable"));
  await act(async () => delayed.resolve(ok(report)));
  expect(bridge.permissions).toHaveBeenCalledTimes(4);
  expect(text()).toContain("Couldn’t check access");
  expect(tree.root.findAllByProps({ role: "alert" })).toHaveLength(1);
  expect(start()).toBe(true);
  expect(text()).not.toContain("Open System Settings");
  await click("Check again");
  expect(start()).toBe(false);
  expect(tree.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("refuses consent and start if access is revoked after the last check, then rechecks on focus", async () => {
  const { bridge, click, report, toReview, events } = await mount(chosen);
  await toReview();
  bridge.permissions.mockResolvedValueOnce(
    ok({
      ...report,
      ready: false,
      permissions: { ...report.permissions, screen: "denied" },
    }),
  );
  await click("Agree and listen once");
  expect(text()).toContain("Screen Recording");
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  expect(text()).not.toContain("Screen Recording");
  await click("Agree and listen once");
  expect(bridge.start).toHaveBeenCalledOnce();
});

it("names the ChatGPT plan only when the server lets it run", async () => {
  const off = await mount(
    {
      ...chosen,
      provider: "codex-plan",
      model: "gpt-plan",
      prices: null,
      hasKey: false,
      decider: "planner",
    },
    true,
    { ready: false, reason: "codex_unavailable" },
  );
  await off.click("Continue");
  expect(text()).toContain("Choose a model");
  expect(text()).not.toContain("ChatGPT plan");
  act(() => tree.unmount());
  const on = await mount({
    ...chosen,
    provider: "codex-plan",
    model: "gpt-plan",
    decider: "planner",
    prices: null,
    hasKey: false,
  });
  await on.toReview();
  expect(text()).toContain("Your ChatGPT plan");
  expect(text()).toContain("Shared ChatGPT plan allowance");
  expect(text()).not.toContain("per session");
});

it("offers the ChatGPT plan with its live status and saves it only after the check passes", async () => {
  const status = (state: "signed_out" | "ready") => ({
    state,
    sentence: "",
    next: "",
    action: state === "ready" ? "none" : "sign_in",
    model: "gpt-6.1-terra",
    effort: state === "ready" ? "low" : null,
    version: "0.177.3",
    resetsAtMs: null,
    checkedAtMs: 1,
    tier: "standard",
    models: [],
  });
  const planStatus = vi.fn(async (recheck: boolean) =>
    ok(status(recheck ? "ready" : "signed_out")),
  );
  const { bridge, click, pick } = await mount({ enabled: true }, true, {}, { planStatus });
  await click("Continue");
  expect(text()).toContain("Your ChatGPT plan");
  // With nothing connected the plan comes first, so it is checked once. A check sends no screen.
  expect(planStatus).toHaveBeenCalledExactlyOnceWith(false);
  await pick("Your ChatGPT plan");
  expect(planStatus).toHaveBeenCalledTimes(1);
  expect(text()).toContain("not signed in");
  expect(text()).toContain("covers planning only");
  // No key is asked for, and a plan that is not ready cannot be saved.
  expect(text()).not.toContain("Paste your OpenAI API key");
  const next = () =>
    tree.root.findAllByType("button").find((el) => el.children.includes("Continue"))!;
  expect(next().props.disabled).toBe(true);
  await click("Check again");
  expect(planStatus).toHaveBeenLastCalledWith(true);
  expect(next().props.disabled).toBe(false);
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ provider: "codex-plan" });
  expect(bridge.saveConfig.mock.calls.some(([patch]) => "apiKey" in patch)).toBe(false);
  expect(text()).toContain("All set on this Mac");
});

it("checks the plan again by itself while the person signs in, and stops once it answers", async () => {
  vi.useFakeTimers();
  try {
    let signedIn = false;
    const planStatus = vi.fn(async (_recheck: boolean) =>
      ok({
        state: signedIn ? "ready" : "signed_out",
        sentence: "",
        next: "",
        action: signedIn ? "none" : "sign_in",
        model: "gpt-6.1-terra",
        effort: signedIn ? "low" : null,
        version: "0.177.3",
        resetsAtMs: null,
        checkedAtMs: 1,
        tier: "standard",
        models: [],
      }),
    );
    const { click } = await mount({ enabled: true }, true, {}, { planStatus });
    await click("Continue");
    expect(planStatus).toHaveBeenCalledTimes(1);
    const next = () =>
      tree.root.findAllByType("button").find((el) => el.children.includes("Continue"))!;
    expect(next().props.disabled).toBe(true);
    // Still signed out: the page keeps checking while the next step is the person's.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PLAN_WATCH_MS);
    });
    expect(planStatus).toHaveBeenLastCalledWith(true);
    expect(next().props.disabled).toBe(true);
    // Signed in, in Terminal: the next check sees it and the way on opens.
    signedIn = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PLAN_WATCH_MS);
    });
    expect(next().props.disabled).toBe(false);
    const calls = planStatus.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PLAN_WATCH_MS * 3);
    });
    expect(planStatus).toHaveBeenCalledTimes(calls);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the sign-in step when a check it runs by itself cannot finish", async () => {
  vi.useFakeTimers();
  try {
    let state = "signed_out";
    const planStatus = vi.fn(async (_recheck: boolean) =>
      ok({
        state,
        sentence: "",
        next: "",
        action: state === "ready" ? "none" : state === "signed_out" ? "sign_in" : "recheck",
        model: "gpt-6.1-terra",
        effort: state === "ready" ? "low" : null,
        version: state === "check_failed" ? null : "0.177.3",
        resetsAtMs: null,
        checkedAtMs: 1,
        tier: "standard",
        models: [],
      }),
    );
    const { click } = await mount({ enabled: true }, true, {}, { planStatus });
    await click("Continue");
    const next = () =>
      tree.root.findAllByType("button").find((el) => el.children.includes("Continue"))!;
    expect(next().props.disabled).toBe(true);
    // Codex slow to answer: the quiet check changes nothing, and the page keeps checking.
    state = "check_failed";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PLAN_WATCH_MS);
    });
    expect(planStatus).toHaveBeenCalledTimes(2);
    state = "ready";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PLAN_WATCH_MS);
    });
    expect(planStatus).toHaveBeenCalledTimes(3);
    expect(next().props.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("picks the plan's model and speed on the model page, Terra first, and saves them with Continue", async () => {
  const models = [
    {
      id: "gpt-6.3-astra",
      label: "Astra",
      result: "tested",
      note: "Right on every test screen, but slower.",
      faster: true,
      ultrafast: false,
    },
    {
      id: "gpt-6.1-terra",
      label: "Terra",
      result: "recommended",
      note: "Right on every test screen, and the fastest.",
      faster: true,
      ultrafast: false,
    },
  ];
  const status = (model: string, tier: "standard" | "faster" | "ultrafast") => ({
    state: "ready",
    sentence: "",
    next: "",
    action: "none",
    model,
    effort: "low",
    version: "0.177.3",
    resetsAtMs: null,
    checkedAtMs: 1,
    tier,
    models,
  });
  const planStatus = vi.fn(async (_recheck: boolean) => ok(status("gpt-6.1-terra", "standard")));
  const planChoose = vi.fn<NonNullable<HandsBridge["planChoose"]>>(async (choice) =>
    ok(status(choice.model ?? "gpt-6.1-terra", choice.tier ?? "standard")),
  );
  const { bridge, click, pick } = await mount(
    { enabled: true },
    true,
    {},
    { planStatus, planChoose },
  );
  await click("Continue");
  await pick("Your ChatGPT plan");
  // The model page shows what is chosen; the choice opens as an inner view.
  const open = tree.root.findAll((el) => el.props["data-plan-choice-open"] === true)[0]!;
  expect(textOf(open)).toBe("Model and speed: Terra, Standard");
  await act(async () => open.props.onClick());
  expect(text()).toContain("Model and speed");
  const panel = () => tree.root.findAll((el) => el.props["data-plan-choice"] === true)[0]!;
  const radios = () =>
    panel()
      .findAll((el) => el.type === "button" && el.props.role === "radio")
      .map(textOf);
  const choose = (label: string) =>
    act(async () =>
      panel()
        .findAll((el) => el.type === "button" && el.props.role === "radio")
        .find((el) => textOf(el).includes(label))!
        .props.onClick(),
    );
  expect(radios()[0]).toContain("Terra");
  expect(radios()[0]).toContain("Recommended for planning, fastest");
  expect(radios()[0]).toContain("About 1.9 s a step in testing.");
  expect(radios()[1]).toContain("Astra");
  expect(textOf(panel())).toContain("asks you to agree again");
  // Back cancels a pick: Continue would otherwise save it and ask for consent again.
  await choose("Astra");
  await click("Back");
  const reopen = () => tree.root.findAll((el) => el.props["data-plan-choice-open"] === true)[0]!;
  expect(textOf(reopen())).toBe("Model and speed: Terra, Standard");
  await act(async () => reopen().props.onClick());
  // Nothing is saved while choosing.
  await choose("Astra");
  await choose("Faster");
  expect(planChoose).not.toHaveBeenCalled();
  expect(text()).toContain("each step uses more of your plan");
  // Ultrafast on a model that lists only Faster: the panel and the summary say it runs at Faster.
  // Ultrafast says how it uses the plan; no measurement backs "Fastest answers".
  expect(text()).not.toContain("Fastest answers");
  await choose("Uses your plan fastest");
  expect(text()).toContain("Astra has no Ultrafast tier on your plan, so its steps run at Faster.");
  await click("Done");
  expect(textOf(tree.root.findAll((el) => el.props["data-plan-choice-open"] === true)[0]!)).toBe(
    "Model and speed: Astra, Ultrafast (runs at Faster)",
  );
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledWith({ provider: "codex-plan" });
  expect(planChoose).toHaveBeenCalledExactlyOnceWith({
    model: "gpt-6.3-astra",
    tier: "ultrafast",
  });
  expect(text()).toContain("All set on this Mac");
  await click("Continue");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  // From the summary's Change: Back on the model page goes to the summary, but inside Model and
  // speed it only closes that view, so it does not say it goes to the summary.
  const back = () =>
    tree.root
      .findAll((el) => el.props["data-slot"] === "hands-footer")[0]!
      .findAllByType("button")
      .find((el) => textOf(el) === "Back")!;
  await act(async () => opener("change-model").props.onClick());
  expect(back().props["aria-label"]).toBe("Back to the summary");
  await act(async () => reopen().props.onClick());
  expect(back().props["aria-label"]).toBeUndefined();
  await click("Back");
  expect(back().props["aria-label"]).toBe("Back to the summary");
});

/** A plan check answering a ready plan with Terra (Faster, no Ultrafast) and Astra (Standard only). */
const planAnswer = (tier: "standard" | "faster" | "ultrafast", tierSaved?: boolean) => ({
  state: "ready",
  sentence: "",
  next: "",
  action: "none",
  model: "gpt-6.1-terra",
  effort: "low",
  version: "0.177.3",
  resetsAtMs: null,
  checkedAtMs: 1,
  tier,
  ...(tierSaved === undefined ? {} : { tierSaved }),
  models: [
    {
      id: "gpt-6.1-terra",
      label: "Terra",
      result: "recommended",
      note: "Right on every test screen, and the fastest.",
      faster: true,
      ultrafast: false,
    },
    {
      id: "gpt-6.3-astra",
      label: "Astra",
      result: "tested",
      note: "Right on every test screen, but slower.",
      faster: false,
      ultrafast: false,
    },
  ],
});
const planLine = () =>
  textOf(tree.root.findAll((el) => el.props["data-plan-choice-open"] === true)[0]!);

it("starts a first plan setup on the recommended Faster speed and saves it on Continue", async () => {
  const planStatus = vi.fn(async (_recheck: boolean) => ok(planAnswer("standard", false)));
  const planChoose = vi.fn<NonNullable<HandsBridge["planChoose"]>>(async (choice) =>
    ok({ ...planAnswer(choice.tier ?? "standard", true) }),
  );
  const { click, pick } = await mount({ enabled: true }, true, {}, { planStatus, planChoose });
  await click("Continue");
  await pick("Your ChatGPT plan");
  expect(planLine()).toBe("Model and speed: Terra, Faster");
  // Said before Continue, with what it uses, without opening Model and speed.
  expect(textOf(tree.root.findAll((el) => el.props["data-plan-recommended"] === true)[0]!)).toBe(
    "Faster is recommended for a new setup and is saved with Continue. Terra runs at Faster, which uses your plan about 2.5 times as fast as Standard.",
  );
  await act(async () =>
    tree.root.findAll((el) => el.props["data-plan-choice-open"] === true)[0]!.props.onClick(),
  );
  const panel = () => tree.root.findAll((el) => el.props["data-plan-choice"] === true)[0]!;
  const card = (label: string) =>
    panel()
      .findAll((el) => el.type === "button" && el.props.role === "radio")
      .find((el) => textOf(el).startsWith(label))!;
  expect(card("Faster").props["aria-checked"]).toBe(true);
  const recommended = () =>
    textOf(panel().findAll((el) => el.props["data-plan-recommended-tier"] === true)[0]!);
  expect(recommended()).toBe("Recommended speed for Terra: Faster");
  // Back here only closes Model and speed, so it does not claim to go to the summary.
  const back = tree.root
    .findAll((el) => el.props["data-slot"] === "hands-footer")[0]!
    .findAllByType("button")
    .find((el) => textOf(el) === "Back")!;
  expect(back.props["aria-label"]).toBeUndefined();
  // What the chosen speed costs, in one line.
  expect(textOf(panel())).toContain(
    "Terra runs at Faster, which uses your plan about 2.5 times as fast as Standard.",
  );
  // Ultrafast on Terra: the line under the speeds says what runs.
  await act(async () => card("Ultrafast").props.onClick());
  expect(textOf(panel())).toContain(
    "Terra has no Ultrafast tier on your plan, so its steps run at Faster. That is about 2.5 times the Standard rate.",
  );
  // A model without Faster: Standard is recommended, and the line says Faster runs at Standard.
  await act(async () => card("Astra").props.onClick());
  await act(async () => card("Faster").props.onClick());
  expect(recommended()).toBe("Recommended speed for Astra: Standard");
  expect(textOf(panel())).toContain(
    "Astra has no faster tier on your plan, so its steps run at Standard. On any speed",
  );
  await act(async () => card("Terra").props.onClick());
  await act(async () => card("Faster").props.onClick());
  await click("Done");
  await click("Continue");
  expect(planChoose).toHaveBeenCalledExactlyOnceWith({ tier: "faster" });
});

it("retains the recommended speed if the provider saves but the first speed write fails", async () => {
  const planStatus = async () => ok(planAnswer("standard", false));
  const planChoose = vi.fn<NonNullable<HandsBridge["planChoose"]>>(async () =>
    ok(planAnswer("faster", true)),
  );
  planChoose.mockRejectedValueOnce(new Error("offline"));
  const { click, pick, bridge } = await mount(
    { enabled: true },
    true,
    {},
    { planStatus, planChoose },
  );
  await click("Continue");
  await pick("Your ChatGPT plan");
  await click("Continue");
  expect(planLine()).toBe("Model and speed: Terra, Faster");
  planChoose.mockResolvedValueOnce(ok({}));
  await click("Continue");
  expect(planLine()).toBe("Model and speed: Terra, Faster");
  await click("Continue");
  expect(planChoose).toHaveBeenCalledTimes(3);
  expect(planChoose.mock.calls.every(([choice]) => choice.tier === "faster")).toBe(true);
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ provider: "codex-plan" });
  expect(bridge.start).not.toHaveBeenCalled();
});

it("saves Standard chosen on purpose in a first plan setup, including on retry", async () => {
  const planStatus = vi.fn(async (_recheck: boolean) => ok(planAnswer("standard", false)));
  const planChoose = vi.fn<NonNullable<HandsBridge["planChoose"]>>(async (choice) =>
    ok({ ...planAnswer(choice.tier ?? "standard", true) }),
  );
  const { click, pick } = await mount({ enabled: true }, true, {}, { planStatus, planChoose });
  await click("Continue");
  await pick("Your ChatGPT plan");
  await act(async () =>
    tree.root.findAll((el) => el.props["data-plan-choice-open"] === true)[0]!.props.onClick(),
  );
  const standard = tree.root
    .findAll((el) => el.props["data-plan-choice"] === true)[0]!
    .findAll((el) => el.type === "button" && el.props.role === "radio")
    .find((el) => textOf(el).startsWith("Standard"))!;
  await act(async () => standard.props.onClick());
  await click("Done");
  expect(planLine()).toBe("Model and speed: Terra, Standard");
  planChoose.mockResolvedValueOnce({ ok: false, error: "unavailable" });
  await click("Continue");
  await click("Continue");
  expect(planChoose.mock.calls).toEqual([[{ tier: "standard" }], [{ tier: "standard" }]]);
});

it("saves no speed for a first plan setup whose check listed no models", async () => {
  const planStatus = vi.fn(async (_recheck: boolean) =>
    ok({ ...planAnswer("standard", false), models: [] }),
  );
  const planChoose = vi.fn<NonNullable<HandsBridge["planChoose"]>>(async () =>
    ok(planAnswer("standard", true)),
  );
  const { click, pick } = await mount({ enabled: true }, true, {}, { planStatus, planChoose });
  await click("Continue");
  await pick("Your ChatGPT plan");
  await click("Continue");
  // No speed was on screen to choose, so none is marked as chosen.
  expect(planChoose).not.toHaveBeenCalled();
});

it("never changes a saved speed or a plan already in use when the setup opens", async () => {
  // A speed saved before (Standard on purpose): shown as saved, nothing is sent on Continue.
  const saved = vi.fn(async (_recheck: boolean) => ok(planAnswer("standard", true)));
  const choose = vi.fn<NonNullable<HandsBridge["planChoose"]>>(async () =>
    ok(planAnswer("standard", true)),
  );
  const first = await mount({ enabled: true }, true, {}, { planStatus: saved, planChoose: choose });
  await first.click("Continue");
  await first.pick("Your ChatGPT plan");
  expect(planLine()).toBe("Model and speed: Terra, Standard");
  await first.click("Continue");
  expect(choose).not.toHaveBeenCalled();
  act(() => tree.unmount());
  // An older server without the mark counts as saved too.
  const older = vi.fn(async (_recheck: boolean) => ok(planAnswer("ultrafast")));
  const second = await mount(
    { enabled: true },
    true,
    {},
    { planStatus: older, planChoose: choose },
  );
  await second.click("Continue");
  await second.pick("Your ChatGPT plan");
  expect(planLine()).toBe("Model and speed: Terra, Ultrafast (runs at Faster)");
  act(() => tree.unmount());
  // The plan already saved, with no speed file: it keeps Standard, the speed it has used.
  const inUse = vi.fn(async (_recheck: boolean) => ok(planAnswer("standard", false)));
  const third = await mount(
    { enabled: true, provider: "codex-plan", model: "gpt-6.1-terra", prices: null },
    true,
    { ready: false, reason: "no_model" },
    { planStatus: inUse, planChoose: choose },
  );
  await third.click("Continue");
  expect(planLine()).toBe("Model and speed: Terra, Standard");
  expect(choose).not.toHaveBeenCalled();
});

it("saves spoken replies from the voice step on Continue, its one way on", async () => {
  const { bridge, click, buttons } = await mount(chosen);
  await click("Continue");
  await changeVoice();
  expect(text()).toContain("On this Mac");
  expect(
    tree.root.findByProps({ "data-speech-model": "apple-on-device" }).props["data-state"],
  ).toBe("in-use");
  expect(
    tree.root.findByProps({ "data-speech-model": "openai-realtime" }).props["data-state"],
  ).toBe("ready");
  expect(text()).not.toMatch(/Parakeet|Download/);
  // No Skip that could drop the switch without a sign.
  expect(buttons("Skip")).toHaveLength(0);
  const speak = () => tree.root.findByProps({ "aria-label": "Also speak replies" });
  expect(speak().props.checked).toBe(false);
  await act(async () => speak().props.onCheckedChange(true));
  await act(async () => buttons("Continue").at(-1)!.props.onClick());
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ speak: true });
  expect(text()).toContain("Ready when you are");
  expect(bridge.permissionAction).not.toHaveBeenCalled();
});

/** A saved ChatGPT plan setup with consent: a returning person goes straight to the summary. */
const onPlan = {
  enabled: true,
  provider: "codex-plan" as const,
  model: "gpt-6.1-terra",
  hasKey: false,
  prices: null,
  decider: "planner" as const,
  consent: {
    recipients: ["OpenAI"],
    version: LIVE_AGENT_CONSENT_VERSION,
    share: LIVE_AGENT_SHARE_SCREEN,
  },
};
const planReading = (state: string, resetsAtMs: number | null = null) => ({
  state,
  sentence: "",
  next: "",
  action: state === "ready" ? "none" : "wait",
  model: "gpt-6.1-terra",
  effort: "low",
  version: "0.177.3",
  resetsAtMs,
  checkedAtMs: 1,
  tier: "standard",
  models: [],
});

it("lets a plan user add a speech-only key and return to the Mac without starting or changing the planner", async () => {
  const planStatus = vi.fn(async (_recheck: boolean) => ok(planReading("ready")));
  const { bridge, click } = await mount(onPlan, true, {}, { planStatus });
  await click("Continue");
  await changeVoice();
  expect(text()).toContain("A ChatGPT subscription does not cover it.");
  expect(text()).toContain("$0.017");
  await click("Use");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ speechBackend: "openai-realtime" });
  expect(text()).toContain("Until then, speech recognition runs on this Mac.");
  // Why the plan cannot pay, what the choice is, and where a key is made.
  const links = () => tree.root.findAllByType("a").map((el) => el.props.href);
  expect(text()).toContain("It cannot pay for this transcription choice");
  expect(text()).toContain("It is not a GPT-Live voice conversation");
  expect(links()).toEqual(
    expect.arrayContaining([
      "https://platform.openai.com/api-keys",
      "https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations",
    ]),
  );
  const input = tree.root.findByType("input");
  expect(input.props.type).toBe("password");
  await act(async () => input.props.onChange({ target: { value: "synthetic-speech-only" } }));
  await act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ speechApiKey: "synthetic-speech-only" });
  expect(text()).not.toContain("synthetic-speech-only");
  expect(text()).toContain("Speech uses this key.");
  expect(links()).not.toContain("https://platform.openai.com/api-keys");
  await click("Use");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ speechBackend: "apple" });
  expect(await bridge.getConfig()).toMatchObject({
    value: {
      provider: "codex-plan",
      hasKey: false,
      hasSpeechKey: true,
      consent: null,
      speak: false,
    },
  });
  expect(bridge.start).not.toHaveBeenCalled();
});

it("checks a saved plan on the summary, so a reached limit never reads as ready", async () => {
  const planStatus = vi.fn(async (_recheck: boolean) => ok(planReading("limit_reached")));
  const { click } = await mount(onPlan, true, {}, { planStatus });
  await click("Continue");
  await act(async () => {});
  expect(planStatus).toHaveBeenCalledWith(false);
  expect(text()).toContain("Ready when your plan resets");
  expect(text()).not.toContain("Ready when you are");
  expect(text()).toContain("Limit reached");
});

it("suggests Jev on the summary when it is set up and there is no OpenAI key, and never picks it", async () => {
  jevSettings.value = { provider: "openrouter", apiKey: "saved", model: "" };
  const planStatus = vi.fn(async (_recheck: boolean) => ok(planReading("ready")));
  const { bridge, click } = await mount(onPlan, true, {}, { planStatus });
  await click("Continue");
  expect(text()).toContain("stopped 32 of 33 risky test steps");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await click("Use Jev");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({ decider: "jev" });
});

it("counts every permission macOS turned down, never just one", async () => {
  const { bridge, click, report } = await mount(chosen, false);
  bridge.permissions.mockResolvedValue(
    ok({
      ...report,
      ready: false,
      permissions: { ...report.permissions, screen: "denied", accessibility: "denied" },
    }),
  );
  await click("Continue");
  expect(text()).toContain("1 of 3 allowed, 2 blocked");
  expect(text()).not.toContain("one blocked");
});

// Opened by the sidebar button, the talk shortcut or the File menu after a refused start.
const resumeAt = (initial: Partial<LiveAgentConfig>, granted = true, answer = {}) =>
  mount(initial, granted, answer, {}, true);

it("keeps Welcome for a first run, even when opened by a refused start", async () => {
  const { bridge } = await resumeAt({});
  expect(text()).toContain("Turn on Persi Jarvis");
  expect(text()).not.toContain("One step before");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.permissions).not.toHaveBeenCalled();
});

it("opens a finished setup whose consent was cleared on the last page with one line on why", async () => {
  const { bridge, click, close } = await resumeAt(chosen);
  // No Welcome, no Try the mic: the summary, where agreeing is.
  expect(text()).toContain("Ready when you are");
  expect(text()).not.toContain("Turn on Persi Jarvis");
  expect(text()).not.toContain("Try the mic");
  const why = tree.root.findAllByProps({ "data-resume-reason": "consent_required" });
  expect(why).toHaveLength(1);
  expect(textOf(why[0]!)).toBe("One step before Persi Jarvis opens. check setup");
  // A resumed setup starts here. Entering and leaving a nested choice must not put
  // the skipped Welcome or microphone practice on the way back to consent.
  await click("More options");
  await click("Voice options");
  await click("Back");
  expect(text()).toContain("More options");
  await click("Back");
  expect(text()).toContain("Ready when you are");
  expect(
    tree.root.findByProps({ "data-slot": "hands-footer" }).findAllByType("button").map(textOf),
  ).toEqual(["Agree and listen once"]);
  // Nothing was agreed or started for the person: only the button does that.
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("keeps a screen-only agreement separate from microphone audio even with the same recipient", async () => {
  const { bridge, click } = await resumeAt({
    ...chosen,
    speechBackend: "openai-realtime",
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  });
  expect(text()).toContain("microphone audio");
  expect(text()).toContain("$0.017");
  expect(text()).not.toContain("Speech to text on this Mac.");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
      audio: ["OpenAI"],
    },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
});

it("offers GPT-Live voice on the voice step only while its switch is on, never by default", async () => {
  const offered = async (live: boolean) => {
    const mounted = await mount(chosen, true, {}, {}, false, live);
    await mounted.click("Continue");
    await changeVoice();
    return mounted;
  };
  await offered(false);
  expect(tree.root.findAllByProps({ "data-speech-model": "openai-live" })).toHaveLength(0);
  expect(text()).not.toContain("GPT-Live voice");
  act(() => tree.unmount());
  const { bridge } = await offered(true);
  expect(
    tree.root.findByProps({ "data-speech-model": "apple-on-device" }).props["data-state"],
  ).toBe("in-use");
  const row = tree.root.find(
    (el) => el.type === "li" && el.props["data-speech-model"] === "openai-live",
  );
  expect(textOf(row)).toContain("GPT-Live voice");
  expect(textOf(row)).toContain(
    "$0.05 a minute while the session is open, billed to your OpenAI API key, not your ChatGPT plan.",
  );
  expect(textOf(row)).not.toMatch(/fast|speed|experimental|beta/i);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  const use = row.findAll((el) => el.type === "button" && textOf(el) === "Use")[0]!;
  await act(async () => use.props.onClick());
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ speechBackend: "openai-live" });
});

it("asks for a GPT-Live agreement that names its audio, its price and the replies it hears", async () => {
  const { bridge, click } = await mount(
    {
      ...chosen,
      speechBackend: "openai-live",
      // An agreement to transcription names only "OpenAI" for the audio: it does not cover this.
      consent: {
        recipients: ["OpenAI"],
        audio: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    },
    true,
    {},
    {},
    true,
    true,
  );
  expect(text()).toContain(
    "Microphone audio streams to OpenAI GPT-Live for the whole open session",
  );
  expect(text()).toContain("go to OpenAI as text to be spoken");
  expect(text()).toContain("$0.05 a minute while the session is open");
  expect(text()).not.toContain("$0.017");
  expect(text()).not.toContain("does not cover transcription");
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI", "OpenAI GPT-Live"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
      audio: ["OpenAI GPT-Live"],
    },
  });
});

it("shows a saved ChatGPT voice as in use on the voice step, and never offers it there", async () => {
  const step = async (patch: Partial<LiveAgentConfig>) => {
    const mounted = await mount({ ...chosen, ...patch }, true, {}, {}, false, false, true);
    await mounted.click("Continue");
    await changeVoice();
    return mounted;
  };
  await step({});
  expect(tree.root.findAllByProps({ "data-speech-model": "chatgpt-voice" })).toHaveLength(0);
  act(() => tree.unmount());
  const { bridge } = await step({ speechBackend: "chatgpt-voice" });
  const row = tree.root.find(
    (el) => el.type === "li" && el.props["data-speech-model"] === "chatgpt-voice",
  );
  expect(row.props["data-state"]).toBe("in-use");
  expect(textOf(row)).toContain("ChatGPT voice, on your ChatGPT plan");
  expect(row.findAll((el) => el.type === "button" && textOf(el) === "Use")).toHaveLength(0);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("asks for a ChatGPT voice agreement that names its own recipient, and never offers it in setup", async () => {
  const { bridge, click } = await mount(
    {
      ...chosen,
      speechBackend: "chatgpt-voice",
      // An agreement to GPT-Live voice names another recipient: it does not cover this.
      consent: {
        recipients: ["OpenAI", "OpenAI GPT-Live"],
        audio: ["OpenAI GPT-Live"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    },
    true,
    {},
    {},
    true,
    false,
    true,
  );
  expect(text()).toContain(
    "Microphone audio streams to OpenAI ChatGPT voice for the whole open session",
  );
  expect(text()).toContain("Persi uses whichever ChatGPT account Codex is signed in to.");
  expect(text()).toContain("Uses your ChatGPT plan's voice allowance, not an API key.");
  expect(text()).not.toMatch(/\$0\.0|does not cover transcription|GPT-Live/);
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI", "OpenAI ChatGPT voice"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
      audio: ["OpenAI ChatGPT voice"],
    },
  });
});

it("says GPT-Live voice time counts toward the spending limit, not that it is billed apart", async () => {
  const { click } = await mount(
    {
      ...chosen,
      speechBackend: "openai-live",
      consent: {
        recipients: ["OpenAI", "OpenAI GPT-Live"],
        audio: ["OpenAI GPT-Live"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    },
    true,
    {},
    {},
    true,
    true,
  );
  await click("More options");
  expect(text()).toContain("GPT-Live voice time counts toward it.");
  expect(text()).not.toContain("OpenAI transcription is billed separately.");
});

it("asks only to agree again when the consent text changed since the person agreed", async () => {
  // As after a release that raises the consent version: the saved agreement is for older text.
  const stale = {
    ...chosen,
    consent: { recipients: ["OpenAI"], version: LIVE_AGENT_CONSENT_VERSION - 1 },
  };
  expect(consentCovers({ ...LIVE_AGENT_DEFAULT_CONFIG, ...stale }, ["OpenAI"])).toBe(false);
  // The server's reading of it: set up, but not ready until the person agrees to the new text.
  const answer = { ready: false, reason: "consent_required" as const };
  const { bridge, click, close } = await resumeAt(stale, true, answer);
  // Once agreed to the current text, the server reads it ready again.
  bridge.saveConfig.mockImplementationOnce(async (patch) => {
    if (patch.consent?.version === LIVE_AGENT_CONSENT_VERSION)
      Object.assign(answer, { ready: true, reason: undefined });
    return ok({ ...LIVE_AGENT_DEFAULT_CONFIG, ...stale, consent: patch.consent ?? null });
  });
  expect(text()).toContain("Ready when you are");
  expect(text()).not.toContain("Turn on Persi Jarvis");
  expect(text()).not.toContain("Choose a model");
  expect(text()).not.toContain("Try the mic");
  expect(tree.root.findAllByProps({ "data-resume-reason": "consent_required" })).toHaveLength(1);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("keeps Welcome for a finished setup that was turned off", async () => {
  const { bridge } = await resumeAt({ ...chosen, enabled: false }, true, {
    ready: false,
    reason: "disabled",
  });
  expect(text()).toContain("Turn on Persi Jarvis");
  expect(tree.root.findAllByProps({ "data-resume-reason": "disabled" })).toHaveLength(0);
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
});

it("opens on the model page when the model is what is missing", async () => {
  const { bridge } = await resumeAt({ enabled: true });
  expect(text()).toContain("Choose a model");
  expect(tree.root.findAllByProps({ "data-resume-reason": "no_model" })).toHaveLength(1);
  expect(bridge.permissions).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("keeps the saved OpenAI model selected when only its key is missing", async () => {
  // As after removing the OpenAI key in Settings. The plan is on offer, but the person chose OpenAI.
  const planStatus = vi.fn(async () =>
    ok({
      state: "signed_out" as const,
      sentence: "",
      next: "",
      action: "sign_in" as const,
      model: "gpt-6.1-terra",
      effort: null,
      version: "0.177.3",
      resetsAtMs: null,
      checkedAtMs: 1,
      tier: "standard" as const,
      models: [],
    }),
  );
  const { bridge } = await mount(
    { ...chosen, hasKey: false },
    true,
    { ready: false, reason: "no_key" },
    { planStatus },
    true,
  );
  expect(text()).toContain("Choose a model");
  expect(tree.root.findAllByProps({ "data-resume-reason": "no_key" })).toHaveLength(1);
  const checked = tree.root
    .findAllByProps({ role: "radio" })
    .filter((el) => el.props["aria-checked"] === true);
  expect(checked.map(textOf).join("")).toContain(first.label);
  expect(text()).toContain("Paste your OpenAI API key");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("opens on the safety check on the last page when its key is missing", async () => {
  // As after switching the check to OpenAI Decisions on the ChatGPT plan in Settings.
  const { bridge } = await resumeAt({ ...chosen, provider: "codex-plan", hasKey: false }, true, {
    ready: false,
    reason: "no_decision_key",
  });
  expect(tree.root.findAllByProps({ "data-resume-reason": "no_decision_key" })).toHaveLength(1);
  expect(text()).not.toContain("Turn on Persi Jarvis");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
});

it("says why once, not again in the summary's own alert", async () => {
  await resumeAt(chosen, true, { ready: false, reason: "no_decision_price" });
  expect(tree.root.findAllByProps({ "data-resume-reason": "no_decision_price" })).toHaveLength(1);
  expect(text().match(/check setup/g)).toHaveLength(1);
});

it("shows macOS access first when a permission was turned off, then the last page", async () => {
  const { bridge } = await resumeAt(chosen, false);
  expect(text()).toContain("Allow access on this Mac");
  expect(text()).not.toContain("Turn on Persi Jarvis");
  expect(tree.root.findAllByProps({ "data-resume-reason": "consent_required" })).toHaveLength(0);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("falls back to Welcome when the first read fails", async () => {
  const events = new EventTarget();
  vi.stubGlobal("window", events);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { hasFocus: () => false, visibilityState: "visible" }),
  );
  const bridge = {
    getConfig: vi.fn(async () => ({ ok: false as const, error: "unavailable" as const })),
    saveConfig: vi.fn(),
    status: vi.fn(),
    permissions: vi.fn(),
    start: vi.fn(),
  } as unknown as HandsBridge;
  await act(async () => {
    tree = create(<HandsSteps bridge={bridge} onClose={vi.fn()} resume />);
  });
  expect(text()).toContain("Retry");
  expect(text()).not.toContain("Checking what is still needed");
});

it("goes from the resumed model page straight to the last page, without access or the voice step", async () => {
  const { bridge, click, pick, close } = await resumeAt({ enabled: true, hasKey: true });
  expect(text()).toContain("Choose a model");
  await pick(first.label);
  await click("Continue");
  expect(bridge.saveConfig).toHaveBeenCalledWith({ model: first.value, prices: first.prices });
  // Access is all allowed, so neither it nor the voice step is shown again.
  expect(text()).toContain("Ready when you are");
  expect(text()).not.toContain("All set on this Mac");
  expect(text()).not.toContain("Talk to Persi Jarvis");
  expect(bridge.start).not.toHaveBeenCalled();
  await act(async () => opener("change-model").props.onClick());
  await click("Back");
  expect(text()).toContain("Ready when you are");
  await click("Agree and listen once");
  expect(bridge.saveConfig).toHaveBeenLastCalledWith({
    expectedVersion: expect.any(Number),
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  });
  expect(bridge.start).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("returns from Allow Hear to the voice choice without adding a second summary", async () => {
  const { bridge, click, report, events, buttons } = await resumeAt(chosen);
  bridge.permissions.mockResolvedValue(
    ok({ ...report, permissions: { ...report.permissions, microphone: "denied" } }),
  );
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  await changeVoice();
  await click("Allow Hear");
  await click("Continue without Hear");
  expect(text()).toContain("Talk to Persi Jarvis");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  expect(buttons("Back")).toHaveLength(0);
  expect(bridge.start).not.toHaveBeenCalled();
});

it("goes from resumed access to the last page once allowed, without the voice step", async () => {
  const { bridge, events, click, report } = await resumeAt(chosen, false);
  expect(text()).toContain("Allow access on this Mac");
  bridge.permissions.mockResolvedValue(
    ok({ ...report, ready: true, permissions: { ...report.permissions, screen: "granted" } }),
  );
  await act(async () => {
    events.dispatchEvent(new Event("focus"));
  });
  expect(text()).toContain("All set on this Mac");
  await click("Continue");
  expect(text()).toContain("Ready when you are");
  expect(text()).not.toContain("Talk to Persi Jarvis");
  expect(tree.root.findAllByProps({ "data-resume-reason": "consent_required" })).toHaveLength(1);
  // Agreeing stays the person's own click.
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
});

it("shows the no-key checks first beside the ChatGPT plan and keeps a saved OpenAI Decisions choice", async () => {
  const planStatus = vi.fn(async (_recheck: boolean) =>
    ok({
      state: "ready" as const,
      sentence: "",
      next: "",
      action: "none" as const,
      model: "gpt-6.1-terra",
      effort: "low",
      version: "0.177.3",
      resetsAtMs: null,
      checkedAtMs: 1,
      tier: "standard" as const,
      models: [
        {
          id: "gpt-6.1-terra",
          label: "GPT-6.1 Terra",
          result: "recommended" as const,
          note: "",
          faster: true,
          ultrafast: false,
        },
      ],
    }),
  );
  const plan = {
    ...chosen,
    provider: "codex-plan" as const,
    model: "gpt-6.1-terra",
    prices: null,
    hasKey: false,
    decider: "openai-decisions" as const,
    deciderChosen: true,
  };
  const { bridge, buttons, click } = await mount(
    plan,
    true,
    { ready: false, reason: "no_decision_key" },
    { planStatus },
  );
  await click("Continue");
  // The saved check stays; opening setup saves nothing.
  expect(text()).toContain("OpenAI Decisions (GPT-6 Luna)");
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  // It says the check needs its own key, offers the no-key check and names the two bills apart.
  expect(text()).toContain("Needs an API key, not your plan.");
  // Plan tiers with API credits apply them only to an API account, so the line never says the plan cannot cover it.
  expect(text()).not.toContain("does not cover");
  expect(text()).toContain("Model: shared ChatGPT plan allowance");
  expect(text()).toContain("Action risk check: billed to your OpenAI API account.");
  // The picker lists the checks that need no key first, with the plan's own model name.
  await act(async () => buttons("Change")[1]!.props.onClick());
  const cards = tree.root.findAllByProps({ role: "radio" }).map(textOf);
  const titles = ["Same model", "Built-in rules only", "Jev", "OpenAI Decisions (GPT-6 Luna)"];
  expect(cards.map((card, i) => card.startsWith(titles[i]!))).toEqual([true, true, true, true]);
  expect(cards[0]).toContain(
    "GPT-6.1 Terra also rates its own steps. Nothing goes to another company. Each checked step uses one more turn of your plan.",
  );
  expect(cards[0]).toContain("No key needed.");
  expect(cards[1]).toContain("No key needed.");
  expect(cards[3]).toContain(
    "Needs its own OpenAI API key and bills that API account, not your ChatGPT plan.",
  );
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  await click("Done");
  // Only a click moves it to Same model, and nothing else is saved with it.
  await click("Use Same model");
  expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "planner" });
  expect(text()).not.toContain("Paste your OpenAI API key");
});

it("keeps OpenAI Decisions first and asks no key of it beside an OpenAI key planner", async () => {
  const { buttons, toReview } = await mount(chosen);
  await toReview();
  expect(text()).not.toContain("Use Same model");
  await act(async () => buttons("Change")[1]!.props.onClick());
  const cards = tree.root.findAllByProps({ role: "radio" }).map(textOf);
  expect(cards[0]).toContain("OpenAI Decisions (GPT-6 Luna)");
  expect(cards[0]).not.toContain("Needs its own");
  // The OpenAI key pays for Same model here, so it is not called keyless.
  expect(cards.find((card) => card.startsWith("Same model"))).not.toContain("No key needed.");
});

it("keeps the Microphone row as Allowed after macOS grants it on the welcome page", async () => {
  const { bridge, click, report } = await mount();
  const voice = (microphone: "missing" | "granted" | "denied", speech: "missing" | "granted") =>
    ok({ ...report, permissions: { ...report.permissions, microphone, speech } });
  const status = (name: string) =>
    tree.root.findAll((el) => el.props["data-voice-row"] === name && typeof el.type === "string")[0]
      ?.props["data-status"];
  bridge.permissions.mockResolvedValue(voice("missing", "missing"));
  await click("Try the mic");
  expect(status("microphone")).toBe("ask");
  expect(status("speech")).toBe("ask");
  // The macOS prompt was answered with Allow: the row turns to Allowed and stays listed.
  bridge.permissionAction.mockResolvedValueOnce(voice("granted", "missing"));
  bridge.permissions.mockResolvedValue(voice("granted", "missing"));
  await click("Allow");
  expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "request");
  expect(status("microphone")).toBe("allowed");
  expect(status("speech")).toBe("ask");
  // Both allowed: neither row leaves.
  bridge.permissionAction.mockResolvedValueOnce(voice("granted", "granted"));
  bridge.permissions.mockResolvedValue(voice("granted", "granted"));
  await click("Allow");
  expect(status("microphone")).toBe("allowed");
  expect(status("speech")).toBe("allowed");
  // Turned off in System Settings while the window was away: named, with the way back.
  bridge.permissions.mockResolvedValue(voice("denied", "granted"));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(status("microphone")).toBe("off");
  expect(text()).toContain("This was allowed and is off now");
  expect(text()).toContain("Open System Settings");
});

it("marks Speech Recognition optional on the OpenAI speech route and required on Apple speech", async () => {
  const speechRow = () =>
    tree.root.findAll(
      (el) => el.props["data-voice-row"] === "speech" && typeof el.type === "string",
    )[0]!;
  const missing = (report: LiveAgentPermissionReport) =>
    ok({ ...report, permissions: { ...report.permissions, speech: "missing" as const } });
  const openai = await mount({ speechBackend: "openai-realtime", hasSpeechKey: true });
  const backup = { ...openai.report, speechBackup: true };
  openai.bridge.permissions.mockResolvedValue(missing(backup));
  await openai.click("Try the mic");
  expect(speechRow().props["data-optional"]).toBe(true);
  expect(textOf(speechRow())).toContain("Optional");
  // Still offered: the row keeps its Allow.
  expect(textOf(speechRow())).toContain("Allow");
  // Allowed, then turned off: voice still runs on OpenAI, so nothing says talking is lost.
  openai.bridge.permissions.mockResolvedValue(ok(backup));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  openai.bridge.permissions.mockResolvedValue(
    ok({
      ...backup,
      permissions: { ...openai.report.permissions, speech: "denied" as const },
    }),
  );
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(speechRow().props["data-status"]).toBe("off");
  expect(textOf(speechRow())).toContain("Optional");
  expect(textOf(speechRow())).not.toContain("off now");
  expect(String(speechRow().props.className)).not.toContain("warning");
  act(() => tree.unmount());
  const apple = await mount();
  apple.bridge.permissions.mockResolvedValue(missing(apple.report));
  await apple.click("Try the mic");
  expect(speechRow().props["data-optional"]).toBeUndefined();
  expect(textOf(speechRow())).not.toContain("Optional");
});

it("reads macOS again when Back returns to kept voice rows, so a revoked grant never reads Allowed", async () => {
  const { bridge, click, report } = await mount();
  const voice = (microphone: "missing" | "granted" | "denied") =>
    ok({ ...report, permissions: { ...report.permissions, microphone } });
  const row = () =>
    tree.root.findAll(
      (el) => el.props["data-voice-row"] === "microphone" && typeof el.type === "string",
    )[0];
  bridge.permissions.mockResolvedValue(voice("missing"));
  await click("Try the mic");
  bridge.permissionAction.mockResolvedValueOnce(voice("granted"));
  bridge.permissions.mockResolvedValue(voice("granted"));
  await click("Allow");
  expect(row()?.props["data-status"]).toBe("allowed");
  await click("Turn on Persi Jarvis");
  expect(text()).toContain("Choose a model");
  // Turned off in System Settings while the model page was open: no focus check runs there.
  const pending = deferredPromise<ReturnType<typeof ok<LiveAgentPermissionReport>>>();
  bridge.permissions.mockReturnValueOnce(pending.promise);
  await click("Back");
  expect(row()?.props["data-status"]).toBe("unknown");
  await act(async () => pending.resolve(voice("denied")));
  expect(row()?.props["data-status"]).toBe("off");
  expect(textOf(row()!)).not.toContain("Allowed");
  expect(textOf(row()!)).toContain("This was allowed and is off now");
  // A read that fails keeps the rows, as not checked, with the reason and a way to retry.
  bridge.permissions.mockResolvedValue({ ok: false, error: "busy" });
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(row()?.props["data-status"]).toBe("unknown");
  expect(text()).toContain("Check again");
});
