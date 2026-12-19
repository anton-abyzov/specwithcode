import type {
  LiveAgentBridge,
  LiveAgentConfig,
  LiveAgentConfigPatch,
  LiveAgentPermissionReport,
  LiveAgentShare,
  LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_SHARE_SCREEN,
  LIVE_AGENT_DEFAULT_CONFIG,
  sameLiveAgentShare,
} from "@specweave-studio/shared/liveAgent/protocol";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { deferredPromise } from "../../../test/deferredPromise";

vi.mock("../../i18n", () => {
  const tx = (text: string, values?: Record<string, string>): string =>
    text.replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? "");
  return { useTx: () => tx };
});
vi.mock("./settingsLayout", () => ({
  SettingsSection: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: (props: {
    title: ReactNode;
    description?: ReactNode;
    control?: ReactNode;
    children?: ReactNode;
  }) => (
    <section>
      <h3>{props.title}</h3>
      <div>{props.description}</div>
      {props.control}
      {props.children}
    </section>
  ),
}));
vi.mock("../ui/button", () => ({
  Button: (props: React.ComponentProps<"button">) => <button type="button" {...props} />,
}));
vi.mock("../ui/input", () => ({
  Input: ({
    size: _size,
    font: _font,
    ...props
  }: React.ComponentProps<"input"> & { font?: string }) => <input {...props} />,
}));
vi.mock("../ui/switch", () => ({
  Switch: (props: {
    disabled?: boolean;
    checked: boolean;
    "aria-label"?: string;
    onCheckedChange: (on: boolean) => void;
  }) => (
    <button
      type="button"
      disabled={props.disabled}
      role="switch"
      aria-label={props["aria-label"]}
      aria-checked={props.checked}
      onClick={() => props.onCheckedChange(!props.checked)}
    />
  ),
}));
vi.mock("../ui/radio-group", () => ({
  RadioGroup: (props: {
    "aria-label": string;
    value: string;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) => (
    <div
      role="radiogroup"
      aria-label={props["aria-label"]}
      data-value={props.value}
      data-change={props.onValueChange}
    >
      {props.children}
    </div>
  ),
  Radio: ({ value, disabled }: { value: string; disabled?: boolean }) => (
    <span data-radio={value} data-disabled={disabled === true} />
  ),
}));
vi.mock("../ui/select", () => ({
  Select: (props: {
    value: string;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) => (
    <div role="listbox" data-value={props.value} data-change={props.onValueChange}>
      {props.children}
    </div>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SelectValue: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SelectPopup: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <span data-option={value}>{children}</span>
  ),
}));
// The info buttons are Base UI tooltips, which need a DOM this renderer does not have.
vi.mock("./AskPersiInfoTip", () => ({ InfoTip: () => null }));
// The picker's own list is tested with setup; here only what it saves.
vi.mock("./SharePicker", () => ({
  SharePicker: (props: { share: LiveAgentShare; choose: (share: LiveAgentShare) => void }) => (
    <div
      data-share-picker={props.share.kind === "app" ? props.share.name : "screen"}
      data-choose={props.choose}
    />
  ),
}));
/** Jev's settings on this Mac, as the Decision model section saves them. */
const jevSettings = vi.hoisted(() => ({
  value: { provider: "off", apiKey: "", model: "" } as {
    provider: string;
    apiKey: string;
    model: string;
  },
}));
vi.mock("../../hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePrimarySettings: (select: (settings: unknown) => unknown) =>
    select({ decisionModel: jevSettings.value }),
}));

import { LiveAgentSettings } from "./LiveAgentSettings";
import { liveAgentErrorText, type HandsBridge } from "./liveAgentBridge";

const SECRET = "sk-test-SYNTHETIC-0000";

const configured: LiveAgentConfig = {
  ...LIVE_AGENT_DEFAULT_CONFIG,
  version: 3,
  enabled: true,
  model: "gpt-test",
  hasKey: true,
  prices: { inputPerM: 1, outputPerM: 2 },
};

const readyStatus = (recipients: readonly string[]): LiveAgentStatus => ({
  enabled: true,
  ready: true,
  provider: "openai",
  model: "gpt-test",
  mode: "guide",
  decider: "planner",
  recipients,
  spentUsd: 0,
  capUsd: 2,
  session: null,
});

/** A desktop bridge that keeps config in memory and names recipients by provider. */
function fakeBridge(initial: LiveAgentConfig, liveVoice = true) {
  let config = initial;
  // As the server's `recipientsOf`: the planner, then OpenAI when it receives the audio, and
  // "OpenAI GPT-Live" beside any planner while that build offers GPT-Live voice.
  const recipients = () => [
    ...(config.provider === "openai-compatible"
      ? ["Local server"]
      : config.provider === "anthropic"
        ? ["Anthropic", ...(config.speechBackend === "openai-realtime" ? ["OpenAI"] : [])]
        : ["OpenAI"]),
    ...(liveVoice && config.speechBackend === "openai-live" ? ["OpenAI GPT-Live"] : []),
    ...(liveVoice && config.speechBackend === "chatgpt-voice" ? ["OpenAI ChatGPT voice"] : []),
  ];
  const bridge = {
    getConfig: vi.fn(async () => ({ ok: true as const, value: config })),
    saveConfig: vi.fn(async (patch: LiveAgentConfigPatch) => {
      const { apiKey, decisionsApiKey, expectedVersion: _expected, ...rest } = patch;
      // As the server does: any saved change ends the note about a retired mode, and another
      // sharing choice ends the agreement.
      const { modeChanged: _modeChanged, ...kept } = config;
      const reshared = !!patch.share && !sameLiveAgentShare(patch.share, config.share);
      config = {
        ...kept,
        ...rest,
        ...(reshared && !patch.consent ? { consent: null } : {}),
        version: config.version + 1,
        hasKey: apiKey === undefined ? config.hasKey : apiKey !== "",
        hasDecisionsKey:
          decisionsApiKey === undefined ? config.hasDecisionsKey === true : decisionsApiKey !== "",
      };
      return { ok: true as const, value: config };
    }),
    status: vi.fn(async () => ({ ok: true as const, value: readyStatus(recipients()) })),
    permissions: vi.fn(async (): Promise<{ ok: true; value: LiveAgentPermissionReport }> => ({
      ok: true as const,
      value: {
        permissions: {
          microphone: "granted",
          speech: "granted",
          screen: "granted",
          accessibility: "missing",
          inputMonitoring: "notRequired",
        } as const,
        required: ["screen"] as const,
        ready: true,
        modes: ["guide"] as const,
      },
    })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: "started" as const } })),
  } satisfies LiveAgentBridge;
  return { ...bridge, cancelVoiceCheck: vi.fn(async (_id: string) => undefined) };
}

let renderer: ReactTestRenderer;

async function render(onThisMac = true, cloud?: boolean, live?: boolean, plan?: boolean) {
  await act(async () => {
    renderer = create(
      <LiveAgentSettings
        onThisMac={onThisMac}
        {...(cloud === undefined ? {} : { cloud })}
        {...(live === undefined ? {} : { live })}
        {...(plan === undefined ? {} : { plan })}
      />,
    );
  });
}

function setBridge(bridge: HandsBridge | undefined) {
  const desktopBridge = bridge === undefined ? {} : { liveAgent: bridge };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { desktopBridge }));
}

const text = () => JSON.stringify(renderer.toJSON());
const hosts = (match: (node: ReactTestInstance) => boolean) =>
  renderer.root.findAll((node) => typeof node.type === "string" && match(node));
const button = (label: string) => {
  const found = hosts((node) => node.type === "button" && node.children.join("") === label);
  expect(found).toHaveLength(1);
  return found[0]!;
};
const click = (label: string) => act(async () => button(label).props.onClick());
const textIn = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : textIn(child))).join(" ");
/** One row of the glance at the top: the model or the safety check. */
const glanceText = (id: string) =>
  textIn(renderer.root.find((node) => node.props["data-glance"] === id && node.type === "div"));

describe("LiveAgentSettings", () => {
  beforeEach(() => setBridge(undefined));
  afterEach(() => {
    vi.unstubAllGlobals();
    jevSettings.value = { provider: "off", apiKey: "", model: "" };
  });

  it("offers a local voice check before setup without changing settings or starting a session", async () => {
    const bridge = fakeBridge({ ...LIVE_AGENT_DEFAULT_CONFIG, enabled: false });
    const permissionAction = vi.fn(async () => bridge.permissions());
    const local = { ...bridge, permissionAction };
    setBridge(local);
    await render();
    expect(bridge.permissions).not.toHaveBeenCalled();
    expect(permissionAction).not.toHaveBeenCalled();
    await click("Try voice");
    expect(permissionAction).toHaveBeenCalledWith(
      "microphone",
      "voiceCheck",
      expect.objectContaining({ id: expect.any(String) }),
    );
    expect(bridge.start).not.toHaveBeenCalled();
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(text()).toContain("Can you hear me?");
  });

  it("cancels only the Settings microphone check on navigation while it is starting", async () => {
    const bridge = fakeBridge(configured);
    const pending = deferredPromise<Awaited<ReturnType<typeof bridge.permissions>>>();
    const permissionAction = vi.fn<NonNullable<HandsBridge["permissionAction"]>>(
      () => pending.promise,
    );
    setBridge({ ...bridge, permissionAction });
    await render();
    await click("Try voice");
    const ticket = permissionAction.mock.calls[0]![2]!;
    expect(text()).not.toContain("Voice check open");
    act(() => renderer.unmount());
    expect(bridge.cancelVoiceCheck).toHaveBeenCalledExactlyOnceWith(ticket.id);
    const report = await bridge.permissions();
    bridge.permissions.mockClear();
    await act(async () => {
      ticket.onReady();
      pending.resolve(report);
    });
    expect(bridge.permissions).not.toHaveBeenCalled();
  });

  it("saves setup during practice without using its helper for screen access", async () => {
    const bridge = fakeBridge({ ...LIVE_AGENT_DEFAULT_CONFIG, enabled: false });
    const report = await bridge.permissions();
    let close!: () => void;
    const check = new Promise<typeof report>((resolve) => {
      close = () => resolve(report);
    });
    setBridge({
      ...bridge,
      permissionAction: (_name, _action, practice) => {
        practice?.onReady();
        return check;
      },
    });
    await render();
    await click("Try voice");
    bridge.permissions.mockClear();
    const toggle = hosts((n) => n.props.role === "switch")[0]!;
    expect(toggle.props.disabled).toBe(false);
    await act(async () => toggle.props.onClick());
    expect(bridge.saveConfig).toHaveBeenCalledWith({ enabled: true });
    expect(bridge.permissions).not.toHaveBeenCalled();
    expect(button("Start").props.disabled).toBe(true);
    await act(async () => close());
    expect(bridge.permissions).toHaveBeenCalledOnce();
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("checks the account only on request and never silently changes the saved model", async () => {
    const bridge = fakeBridge({
      ...configured,
      model: "gpt-5.4",
      prices: { inputPerM: 2.5, outputPerM: 15 },
    });
    const visionModels = vi.fn(async () => ({ ok: true as const, value: ["gpt-5.4-mini"] }));
    setBridge({ ...bridge, visionModels });
    await render();
    expect(visionModels).not.toHaveBeenCalled();
    expect(text()).toContain("GPT-6.3 Astra");
    // t98: each preset shows its measured step time; Terra and Astra measured the same, so
    // neither is called fastest.
    expect(text()).toContain("About 1.7 s a step in testing.");
    expect(text()).not.toContain("Fastest");
    await click("Check availability");
    expect(visionModels).toHaveBeenCalledWith(configured.version);
    expect(text()).toContain("GPT-5.4 mini");
    expect(text()).not.toContain("GPT-6.3 Astra");
    expect(text()).toContain("Your saved model, GPT-5.4");
    await click("Show all presets");
    expect(text()).toContain("GPT-6.3 Astra");
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it.each(["busy", "not_configured"] as const)(
    "refreshes a stale model list after %s and waits for another click before sending",
    async (error) => {
      const bridge = fakeBridge(configured);
      const visionModels = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error })
        .mockResolvedValueOnce({ ok: true, value: ["gpt-5.4-mini"] });
      setBridge({ ...bridge, visionModels });
      await render();
      await bridge.saveConfig({ model: "gpt-5.4", prices: { inputPerM: 2.5, outputPerM: 15 } });
      await click("Check availability");
      expect(visionModels).toHaveBeenCalledExactlyOnceWith(configured.version);
      expect(text()).toContain("Settings changed. Check availability again.");
      await click("Check availability");
      expect(visionModels).toHaveBeenLastCalledWith(configured.version + 1);
      expect(text()).toContain("Your saved model, GPT-5.4");
      expect(bridge.saveConfig).toHaveBeenCalledOnce();
      expect(bridge.start).not.toHaveBeenCalled();
    },
  );

  it("says once that a saved Guide or Dry run mode is gone, until a change is saved", async () => {
    const bridge = fakeBridge({ ...configured, modeChanged: true });
    setBridge(bridge);
    await render();
    expect(text()).toContain("The Guide or Dry run mode you saved earlier is gone.");
    await act(async () => bridge.saveConfig({ speak: true }));
    await render();
    expect(text()).not.toContain("The Guide or Dry run mode you saved earlier is gone.");
  });

  it("says plainly when OpenAI rejects the saved key, never as if it worked", async () => {
    const bridge = fakeBridge(configured);
    const visionModels = vi.fn(async () => ({
      ok: false as const,
      error: "key_rejected" as never,
    }));
    setBridge({ ...bridge, visionModels });
    await render();
    await click("Check availability");
    expect(text()).toContain("OpenAI did not accept this API key");
    expect(text()).not.toContain("Couldn’t check availability");
    expect(text()).not.toContain("Showing presets listed for this key");
    expect(bridge.saveConfig).not.toHaveBeenCalled();
  });

  it("distinguishes a team hold from a key with no matching models", async () => {
    const bridge = fakeBridge({ ...configured, decider: "openai-decisions" });
    const visionModels = vi.fn(async () => ({ ok: false as const, error: "rules_hold" as const }));
    setBridge({ ...bridge, visionModels });
    await render();
    await click("Check availability");
    expect(text()).toContain("Your team's rules hold");
    expect(text()).not.toContain("No matching presets");
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    // The safety check row says what each check measured.
    expect(text()).toContain("Jev on OpenRouter takes about 0.1 s per checked step");
    const checks = hosts(
      (node) =>
        node.props.role === "radiogroup" && node.props["aria-label"] === "Action risk check",
    )[0]!;
    await act(async () => checks.props["data-change"]("planner"));
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "planner" });
    expect(text()).not.toContain("Your team's rules hold");
    expect(visionModels).toHaveBeenCalledOnce();
  });

  it("reads its status again when Jev changes elsewhere on the page, and after a refused start", async () => {
    const bridge = fakeBridge({ ...configured, decider: "jev" });
    setBridge(bridge);
    await render();
    const reads = bridge.status.mock.calls.length;
    // A key added in the Decision model section moves the recipients and the consent.
    jevSettings.value = { provider: "openrouter", apiKey: "saved", model: "" };
    await act(async () => renderer.update(<LiveAgentSettings onThisMac />));
    expect(bridge.status.mock.calls.length).toBeGreaterThan(reads);
    const before = bridge.status.mock.calls.length;
    bridge.start.mockResolvedValueOnce({ ok: false, error: "consent_required" } as never);
    await click("Start");
    expect(bridge.status.mock.calls.length).toBeGreaterThan(before);
  });

  it("suggests Jev with its measured sentence only where there is no OpenAI key, never choosing it", async () => {
    jevSettings.value = { provider: "openrouter", apiKey: "saved", model: "" };
    const plan = fakeBridge({ ...configured, provider: "codex-plan", hasKey: false });
    setBridge(plan);
    await render();
    expect(text()).toContain("stopped 32 of 33 risky test steps");
    expect(plan.saveConfig).not.toHaveBeenCalled();
    await click("Use Jev");
    expect(plan.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "jev" });
    expect(text()).not.toContain("Suggested here");
    act(() => renderer.unmount());
    // With an OpenAI key, OpenAI Decisions stays the default and nothing is suggested.
    setBridge(fakeBridge({ ...configured, decider: "openai-decisions" }));
    await render();
    expect(text()).not.toContain("Suggested here");
  });

  it("lists the safety checks that need no key first on the ChatGPT plan, keeping the saved check", async () => {
    // The radios in page order, which is also keyboard order, and the value the group holds.
    const checks = () => {
      const group = renderer.root.find(
        (node) => typeof node.type !== "string" && node.props["aria-label"] === "Action risk check",
      );
      const radios = group
        .findAll((node) => typeof node.type === "string" && node.props["data-radio"] !== undefined)
        .map((node) => node.props["data-radio"] as string);
      return { radios, saved: group.props.value as string };
    };
    const plan = fakeBridge({
      ...configured,
      provider: "codex-plan",
      hasKey: false,
      decider: "openai-decisions",
    });
    setBridge(plan);
    await render();
    expect(checks()).toEqual({
      radios: ["planner", "off", "jev", "openai-decisions"],
      saved: "openai-decisions",
    });
    expect(text()).toContain(
      "gpt-test also rates its own steps. Nothing goes to another company. Each checked step uses one more turn of your plan. No key needed.",
    );
    expect(text()).toContain(
      "Needs its own OpenAI API key and bills that API account, not your ChatGPT plan.",
    );
    expect(text()).not.toContain("No extra key needed.");
    expect(plan.saveConfig).not.toHaveBeenCalled();
    act(() => renderer.unmount());
    // With an OpenAI key, OpenAI Decisions stays first, and that key pays for every check, so
    // none is called keyless.
    setBridge(fakeBridge({ ...configured, decider: "openai-decisions" }));
    await render();
    expect(checks().radios).toEqual(["openai-decisions", "jev", "planner", "off"]);
    expect(text()).not.toContain("No extra key needed.");
  });

  it("uses Finder for Input Monitoring without promising a drag card", async () => {
    const bridge = fakeBridge({ ...configured, mode: "act" });
    const report = (await bridge.permissions()).value;
    bridge.permissions.mockResolvedValue({
      ok: true,
      value: {
        ...report,
        required: ["screen", "accessibility", "inputMonitoring"],
        permissions: {
          ...report.permissions,
          accessibility: "granted",
          inputMonitoring: "missing",
        },
        ready: false,
      },
    });
    const permissionAction = vi.fn(() => bridge.permissions());
    const local = { ...bridge, permissionAction };
    setBridge(local);
    await render();
    expect(text()).toContain("drag the selected app from Finder");
    expect(text()).not.toContain("card beside System Settings");
    await click("Open permission list");
    expect(permissionAction).toHaveBeenCalledWith("inputMonitoring", "openPane");
    await click("Find Persi");
    expect(permissionAction).toHaveBeenCalledWith("inputMonitoring", "reveal");
  });

  it("keeps the active route until a Claude model is saved and never reuses another provider’s key", async () => {
    const bridge = fakeBridge({ ...configured, model: "gpt-6.1-terra" });
    const routeCheck = vi.fn<NonNullable<HandsBridge["routeCheck"]>>();
    setBridge({ ...bridge, routeCheck });
    await render();
    const providers = renderer.root.findByProps({
      "aria-label": "Where the model runs",
      role: "radiogroup",
    });
    await act(async () => providers.props["data-change"]("anthropic"));
    expect(glanceText("model")).toContain("Terra with your OpenAI key");
    expect(button("List Claude models").props.disabled).toBe(true);
    const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
    const apiKey = "sk-ant-api03-synthetic-example";
    await act(async () => field.props.onChange({ target: { value: apiKey } }));
    const prices = { inputPerM: 2, outputPerM: 10 };
    const model = "claude-sonnet-5-5";
    routeCheck
      .mockResolvedValueOnce({
        ok: true,
        value: { check: "connection", code: "key_rejected", models: [] },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          check: "connection",
          code: "listed",
          models: [{ id: model, vision: true, prices }],
        },
      });
    await click("List Claude models");
    expect(button("Save Claude model").props.disabled).toBe(true);
    await click("List Claude models");
    const choice = hosts(
      (node) => node.type === "button" && textIn(node).includes("Claude Sonnet"),
    )[0]!;
    await act(async () => choice.props.onClick());
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(glanceText("model")).toContain("Terra with your OpenAI key");
    await click("Save Claude model");
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
      provider: "anthropic",
      baseUrl: "",
      model,
      prices,
      apiKey,
      expectedVersion: 3,
    });
    expect(text()).not.toContain(apiKey);
    act(() => renderer.unmount());
    await render();
    expect(glanceText("model")).toContain("Claude Sonnet 5.5 with your Anthropic key");
    expect(routeCheck).toHaveBeenCalledTimes(2);
    await click("List Claude models");
    expect(routeCheck).toHaveBeenLastCalledWith({
      provider: "anthropic",
      baseUrl: "",
      model: "",
      check: "connection",
      expectedVersion: 4,
    });
    await click("Remove Anthropic key");
    expect(glanceText("model")).toContain("no Anthropic key saved");
    expect(button("List Claude models").props.disabled).toBe(true);
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("submits the chosen vision model and both rates together without consent or a key", async () => {
    const bridge = fakeBridge({ ...configured, model: "", prices: null });
    setBridge(bridge);
    await render();
    const option = hosts(
      (n) =>
        n.type === "button" &&
        n.findAllByType("span").some((x) => x.children.join("") === "GPT-5.4 mini"),
    )[0]!;
    await act(async () => option.props.onClick());
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({
      model: "gpt-5.4-mini",
      prices: { inputPerM: 0.75, outputPerM: 4.5 },
    });
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("pauses the Act permission checklist while voice practice owns the helper", async () => {
    const bridge = fakeBridge({ ...configured, mode: "act" });
    const report = await bridge.permissions();
    let finishPractice!: () => void;
    const check = new Promise<typeof report>((resolve) => {
      finishPractice = () => resolve(report);
    });
    const local: HandsBridge = {
      ...bridge,
      permissionAction: (_name, _action, practice) => {
        practice?.onReady();
        return check;
      },
    };
    setBridge(local);
    await render();
    expect(button("Check again").props.disabled).not.toBe(true);
    await click("Try voice");
    expect(text()).toContain("Voice check open");
    expect(button("Check again").props.disabled).toBe(true);
    bridge.permissions.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(bridge.permissions).not.toHaveBeenCalled();
    await act(async () => finishPractice());
    expect(bridge.permissions).toHaveBeenCalledTimes(1);
    expect(button("Check again").props.disabled).not.toBe(true);
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("requires a deliberate retry after granting voice access and keeps the screen off", async () => {
    const bridge = fakeBridge({ ...LIVE_AGENT_DEFAULT_CONFIG, enabled: false });
    const report = await bridge.permissions();
    const needed = {
      ...report,
      value: {
        ...report.value,
        ready: false,
        permissions: { ...report.value.permissions, screen: "missing", microphone: "missing" },
      },
    } as const;
    bridge.permissions.mockResolvedValueOnce(needed);
    const permissionAction = vi.fn(async () => report);
    const local = { ...bridge, permissionAction };
    setBridge(local);
    await render();
    await click("Stop");
    expect(text()).toContain("Show me Stop");
    await click("Try voice");
    expect(permissionAction).not.toHaveBeenCalled();
    await click("Allow Microphone");
    expect(permissionAction).toHaveBeenCalledExactlyOnceWith("microphone", "request");
    bridge.permissions.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(bridge.permissions).not.toHaveBeenCalled();
    expect(bridge.start).not.toHaveBeenCalled();
    await click("Try voice");
    expect(permissionAction).toHaveBeenLastCalledWith(
      "microphone",
      "voiceCheck",
      expect.objectContaining({ id: expect.any(String) }),
    );
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("ends the voice access request after a grant even if access is later revoked", async () => {
    const bridge = fakeBridge({ ...LIVE_AGENT_DEFAULT_CONFIG, enabled: false });
    const report = await bridge.permissions();
    const missing = {
      ...report,
      value: { ...report.value, permissions: { ...report.value.permissions, speech: "missing" } },
    } as const;
    bridge.permissions.mockResolvedValueOnce(missing);
    const permissionAction = vi.fn(async () => report);
    const local = { ...bridge, permissionAction };
    setBridge(local);
    await render();
    await click("Try voice");
    expect(text()).toContain("Allow both to practice");
    // The person granted access in System Settings and returned to the app.
    const focus = () => act(async () => void window.dispatchEvent(new Event("focus")));
    await focus();
    expect(text()).not.toContain("Allow both to practice");

    // A later session setup sees a revocation. It must not restart that old request.
    bridge.permissions.mockResolvedValueOnce(missing);
    const toggle = () =>
      act(async () => hosts((node) => node.props.role === "switch")[0]!.props.onClick());
    await toggle();
    await toggle();
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ enabled: false });
    expect(text()).not.toContain("Allow both to practice");
    bridge.permissions.mockClear();
    await focus();
    expect(bridge.permissions).not.toHaveBeenCalled();
    expect(permissionAction).not.toHaveBeenCalled();
  });

  it("shows only where it is set up without the desktop bridge or off this Mac", async () => {
    await render();
    expect(text()).toContain("Persi Jarvis is set up in the Persi app on your Mac.");
    expect(hosts((node) => node.type === "button")).toHaveLength(0);

    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render(false);
    expect(hosts((node) => node.type === "button")).toHaveLength(0);
    expect(bridge.getConfig).not.toHaveBeenCalled();
  });

  it("never renders the key: shows Saved, and a replaced key leaves the screen at once", async () => {
    const bridge = fakeBridge({
      ...configured,
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    setBridge(bridge);
    await render();
    expect(text()).toContain("Saved");
    await click("Replace");
    const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
    await act(async () => field.props.onChange({ target: { value: SECRET } }));
    const form = hosts((node) => node.type === "form")[0]!;
    await act(async () => form.props.onSubmit({ preventDefault() {} }));
    expect(bridge.saveConfig).toHaveBeenCalledWith({ apiKey: SECRET });
    expect(text()).not.toContain(SECRET);
    expect(text()).toContain("Saved");
  });

  it("requires consent naming every recipient before Start", async () => {
    const bridge = fakeBridge({ ...configured, consent: null });
    setBridge(bridge);
    await render();
    expect(text()).toContain("OpenAI");
    expect(button("Start").props.disabled).toBe(true);

    await click("Agree and allow");
    expect(bridge.saveConfig).toHaveBeenCalledWith({
      expectedVersion: expect.any(Number),
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    expect(button("Start").props.disabled).toBe(false);
    await click("Start");
    expect(bridge.start).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Persi Jarvis started.");
  });

  it("shows and changes what is shared, and asks to agree again for the new choice", async () => {
    const safari = {
      kind: "app",
      name: "Safari",
      bundleId: "com.apple.Safari",
      path: "/Applications/Safari.app",
    } as const;
    const bridge = {
      ...fakeBridge({
        ...configured,
        consent: {
          recipients: ["OpenAI"],
          version: LIVE_AGENT_CONSENT_VERSION,
          share: LIVE_AGENT_SHARE_SCREEN,
        },
      }),
      shareableApps: vi.fn(async () => ({ ok: true as const, value: [] })),
    };
    setBridge(bridge);
    await render();
    const picker = () => renderer.root.find((el) => el.props["data-share-picker"] !== undefined);
    expect(picker().props["data-share-picker"]).toBe("screen");
    expect(button("Start").props.disabled).toBe(false);
    await act(async () => picker().props["data-choose"](safari));
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ share: safari, expectedVersion: 3 });
    expect(picker().props["data-share-picker"]).toBe("Safari");
    expect(button("Start").props.disabled).toBe(true);
    await click("Agree and allow");
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({
      expectedVersion: 4,
      consent: { recipients: ["OpenAI"], version: LIVE_AGENT_CONSENT_VERSION, share: safari },
    });
    expect(button("Start").props.disabled).toBe(false);
  });

  it("shows no sharing choice on a desktop that cannot list apps", async () => {
    setBridge(fakeBridge(configured));
    await render();
    expect(renderer.root.findAll((el) => el.props["data-share-picker"] !== undefined)).toEqual([]);
  });

  it("asks again after a change of recipient", async () => {
    const bridge = fakeBridge({
      ...configured,
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    setBridge(bridge);
    await render();
    expect(button("Start").props.disabled).toBe(false);

    const planner = hosts(
      (node) =>
        node.props.role === "radiogroup" && node.props["aria-label"] === "Where the model runs",
    )[0]!;
    await act(async () => planner.props["data-change"]("openai-compatible"));
    expect(bridge.saveConfig).toHaveBeenCalledWith({ provider: "openai-compatible" });
    expect(text()).toContain("Local server");
    expect(text()).toContain(
      "Who receives your screen changed. Agree again before the next start.",
    );
    expect(button("Start").props.disabled).toBe(true);
    expect(bridge.start).not.toHaveBeenCalled();
  });

  // The same list the setup summary shows, so both screens name everything a step sends.
  const SENT =
    "The model gets a screen picture, the front app, control names and positions, your request, the pointer, earlier steps and your last few requests in this session.";
  const CHECKS = "Checks get the request, action, target and app as text only.";
  const SCREEN_ONLY = `${SENT} ${CHECKS} Audio, Persi's own windows and password fields are never sent.`;
  const WITH_AUDIO = `${SENT} ${CHECKS} The microphone audio of each spoken request goes to OpenAI for speech to text. Persi's own windows and password fields are never sent.`;

  it("names everything sent and why it asks again when only the wording changed", async () => {
    const bridge = fakeBridge({
      ...configured,
      speechBackend: "apple",
      consent: { recipients: ["OpenAI"], version: LIVE_AGENT_CONSENT_VERSION - 1 },
    });
    setBridge(bridge);
    await render(true, true);
    expect(text()).toContain(SCREEN_ONLY);
    expect(text()).toContain(
      "The text about what is sent was updated. Agree again before the next start.",
    );
    expect(text()).not.toContain("Who receives your screen changed.");
    expect(button("Start").props.disabled).toBe(true);
    await click("Agree and allow");
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({
      expectedVersion: expect.any(Number),
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    expect(button("Start").props.disabled).toBe(false);
  });

  it("names the checks only when a check runs", async () => {
    setBridge(fakeBridge({ ...configured, consent: null, speechBackend: "apple", decider: "off" }));
    await render(true, true);
    expect(text()).toContain(
      `${SENT} Audio, Persi's own windows and password fields are never sent.`,
    );
    expect(text()).not.toContain(CHECKS);
  });

  it("says audio is never sent while speech runs on this Mac", async () => {
    setBridge(fakeBridge({ ...configured, consent: null, speechBackend: "apple" }));
    await render(true, true);
    expect(text()).toContain(SCREEN_ONLY);
    expect(text()).not.toContain(WITH_AUDIO);
  });

  it("says the microphone audio goes to OpenAI with OpenAI speech", async () => {
    setBridge(fakeBridge({ ...configured, consent: null, speechBackend: "openai-realtime" }));
    await render(true, true);
    expect(text()).toContain(WITH_AUDIO);
    expect(text()).not.toContain("Audio, Persi's own windows");
  });

  it("keeps today's consent text for a saved OpenAI choice while this build has no cloud speech", async () => {
    setBridge(fakeBridge({ ...configured, consent: null, speechBackend: "openai-realtime" }));
    await render(true, false);
    expect(text()).toContain(SCREEN_ONLY);
    expect(text()).not.toContain("microphone audio");
  });

  it("says why it asks again after the speech choice cleared consent", async () => {
    const bridge = fakeBridge({
      ...configured,
      speechBackend: "apple",
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    // The server clears consent when the speech choice changes.
    const saveConfig = bridge.saveConfig.getMockImplementation()!;
    bridge.saveConfig.mockImplementation(async (patch) =>
      saveConfig(patch.speechBackend === undefined ? patch : { ...patch, consent: null }),
    );
    setBridge(bridge);
    await render(true, true);
    expect(button("Start").props.disabled).toBe(false);
    const speech = hosts(
      (node) => node.props.role === "radiogroup" && node.props["aria-label"] === "Speech to text",
    )[0]!;
    await act(async () => speech.props["data-change"]("openai-realtime"));
    expect(bridge.saveConfig).toHaveBeenCalledWith({ speechBackend: "openai-realtime" });
    expect(text()).toContain("Your speech settings changed. Review them and agree again.");
    expect(text()).toContain(WITH_AUDIO);
    expect(button("Start").props.disabled).toBe(true);
    await click("Agree and allow");
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({
      expectedVersion: expect.any(Number),
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
        audio: ["OpenAI"],
      },
    });
    expect(text()).not.toContain("You changed where speech becomes text.");
    expect(button("Start").props.disabled).toBe(false);
  });

  it("explains why rotating the OpenAI model key requires a new audio agreement", async () => {
    const bridge = fakeBridge({
      ...configured,
      speechBackend: "openai-realtime",
      consent: {
        recipients: ["OpenAI"],
        audio: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    const persist = bridge.saveConfig.getMockImplementation()!;
    bridge.saveConfig.mockImplementation((patch) =>
      persist(patch.apiKey === undefined ? patch : { ...patch, consent: null }),
    );
    setBridge(bridge);
    await render(true, true);
    await click("Replace");
    const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
    await act(async () => field.props.onChange({ target: { value: SECRET } }));
    const form = hosts((node) => node.type === "form")[0]!;
    await act(async () => form.props.onSubmit({ preventDefault() {} }));
    expect(bridge.saveConfig).toHaveBeenCalledWith({ apiKey: SECRET });
    expect(text()).toContain("Your speech settings changed. Review them and agree again.");
    expect(button("Start").props.disabled).toBe(true);
  });

  it("names OpenAI for the microphone audio only when the consent text said so", async () => {
    const agree = async (speechBackend: string, cloud: boolean) => {
      const bridge = fakeBridge({ ...configured, consent: null, speechBackend });
      setBridge(bridge);
      await render(true, cloud);
      await click("Agree and allow");
      return bridge.saveConfig.mock.calls.at(-1)?.[0];
    };
    const screenOnly = {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    };
    expect(await agree("openai-realtime", true)).toEqual({
      expectedVersion: expect.any(Number),
      consent: { ...screenOnly, audio: ["OpenAI"] },
    });
    // The text said audio is never sent: the consent names no audio.
    expect(await agree("apple", true)).toEqual({
      expectedVersion: expect.any(Number),
      consent: screenOnly,
    });
    expect(await agree("openai-realtime", false)).toEqual({
      expectedVersion: expect.any(Number),
      consent: screenOnly,
    });
  });

  it("names Anthropic for the screen and OpenAI for the audio with Claude and OpenAI speech", async () => {
    const bridge = fakeBridge({
      ...configured,
      provider: "anthropic",
      baseUrl: "",
      model: "claude-sonnet-5-5",
      consent: null,
      speechBackend: "openai-realtime",
    });
    setBridge(bridge);
    await render(true, true);
    const list = hosts(
      (node) => node.type === "ul" && node.props["aria-label"] === "Recipients",
    )[0]!;
    expect(list.children.map((item) => (typeof item === "string" ? item : textIn(item)))).toEqual([
      "Anthropic",
      "OpenAI",
    ]);
    expect(text()).toContain(WITH_AUDIO);
    await click("Agree and allow");
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({
      expectedVersion: expect.any(Number),
      consent: {
        recipients: ["Anthropic", "OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
        audio: ["OpenAI"],
      },
    });
  });

  it("asks again with OpenAI speech when the saved consent never named the audio", async () => {
    setBridge(
      fakeBridge({
        ...configured,
        speechBackend: "openai-realtime",
        consent: {
          recipients: ["OpenAI"],
          version: LIVE_AGENT_CONSENT_VERSION,
          share: LIVE_AGENT_SHARE_SCREEN,
        },
      }),
    );
    await render(true, true);
    expect(text()).toContain(WITH_AUDIO);
    expect(text()).toContain(
      "Who receives your screen changed. Agree again before the next start.",
    );
    expect(button("Start").props.disabled).toBe(true);
  });

  describe("GPT-Live voice", () => {
    const LIVE_AUDIO = `${SENT} ${CHECKS} Microphone audio streams to OpenAI GPT-Live for the whole open session, not only during requests. Persi's replies, which describe the screen, go to OpenAI as text to be spoken. Persi's own windows and password fields are never sent. $0.05 a minute while the session is open, billed to your OpenAI API key, not your ChatGPT plan. It counts toward the spend cap per session.`;
    const liveConsent = {
      recipients: ["OpenAI", "OpenAI GPT-Live"],
      audio: ["OpenAI GPT-Live"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    };
    const speechGroup = (label: string) =>
      hosts((node) => node.props.role === "radiogroup" && node.props["aria-label"] === label)[0];

    it("is not offered while its switch is off, and a saved choice keeps screen-only consent", async () => {
      const bridge = fakeBridge(
        { ...configured, consent: null, speechBackend: "openai-live" },
        false,
      );
      setBridge(bridge);
      await render(true, true, false);
      expect(speechGroup("Speech to text")!.props["data-value"]).toBe("apple");
      expect(speechGroup("GPT-Live model")).toBeUndefined();
      expect(text()).not.toContain("GPT-Live voice");
      expect(text()).toContain(SCREEN_ONLY);
      await click("Agree and allow");
      expect(bridge.saveConfig).toHaveBeenLastCalledWith({
        expectedVersion: expect.any(Number),
        consent: {
          recipients: ["OpenAI"],
          version: LIVE_AGENT_CONSENT_VERSION,
          share: LIVE_AGENT_SHARE_SCREEN,
        },
      });
    });

    it("names OpenAI GPT-Live for the screen-derived replies and the audio of the whole session", async () => {
      const bridge = fakeBridge({ ...configured, consent: null, speechBackend: "openai-live" });
      setBridge(bridge);
      await render(true, true, true);
      expect(text()).toContain("Who receives your screen, audio and replies");
      expect(text()).toContain(LIVE_AUDIO);
      expect(text()).not.toContain("Audio, Persi's own windows");
      expect(button("Start").props.disabled).toBe(true);
      await click("Agree and allow");
      expect(bridge.saveConfig).toHaveBeenLastCalledWith({
        expectedVersion: expect.any(Number),
        consent: liveConsent,
      });
      expect(button("Start").props.disabled).toBe(false);
    });

    it("asks again after switching to it, but not after changing only its model", async () => {
      const bridge = fakeBridge({
        ...configured,
        consent: {
          recipients: ["OpenAI"],
          version: LIVE_AGENT_CONSENT_VERSION,
          share: LIVE_AGENT_SHARE_SCREEN,
        },
      });
      // The server clears consent when the speech choice changes, never for the model alone.
      const persist = bridge.saveConfig.getMockImplementation()!;
      bridge.saveConfig.mockImplementation(async (patch) =>
        persist(patch.speechBackend === undefined ? patch : { ...patch, consent: null }),
      );
      setBridge(bridge);
      await render(true, true, true);
      expect(button("Start").props.disabled).toBe(false);
      await act(async () => speechGroup("Speech to text")!.props["data-change"]("openai-live"));
      expect(bridge.saveConfig).toHaveBeenCalledWith({ speechBackend: "openai-live" });
      expect(text()).toContain("Your speech settings changed. Review them and agree again.");
      expect(button("Start").props.disabled).toBe(true);
      await click("Agree and allow");
      expect(bridge.saveConfig).toHaveBeenLastCalledWith({
        expectedVersion: expect.any(Number),
        consent: liveConsent,
      });
      expect(button("Start").props.disabled).toBe(false);
      expect(speechGroup("GPT-Live model")!.props["data-value"]).toBe("gpt-live-1.2");
      await act(async () => speechGroup("GPT-Live model")!.props["data-change"]("gpt-live-1.1"));
      expect(bridge.saveConfig).toHaveBeenLastCalledWith({ liveModel: "gpt-live-1.1" });
      expect(speechGroup("GPT-Live model")!.props["data-value"]).toBe("gpt-live-1.1");
      expect(text()).not.toContain("Your speech settings changed.");
      expect(text()).toContain("You agreed to send to these companies.");
      expect(button("Start").props.disabled).toBe(false);
    });

    it("asks again after the paying key changes while it is chosen", async () => {
      const bridge = fakeBridge({
        ...configured,
        speechBackend: "openai-live",
        consent: liveConsent,
      });
      const persist = bridge.saveConfig.getMockImplementation()!;
      bridge.saveConfig.mockImplementation((patch) =>
        persist(patch.apiKey === undefined ? patch : { ...patch, consent: null }),
      );
      setBridge(bridge);
      await render(true, true, true);
      expect(button("Start").props.disabled).toBe(false);
      await click("Replace");
      const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
      await act(async () => field.props.onChange({ target: { value: SECRET } }));
      const form = hosts((node) => node.type === "form")[0]!;
      await act(async () => form.props.onSubmit({ preventDefault() {} }));
      expect(bridge.saveConfig).toHaveBeenCalledWith({ apiKey: SECRET });
      expect(text()).toContain("Your speech settings changed. Review them and agree again.");
      expect(button("Start").props.disabled).toBe(true);
      expect(text()).not.toContain(SECRET);
    });
  });

  describe("ChatGPT voice", () => {
    const PLAN_AUDIO = `${SENT} ${CHECKS} Microphone audio streams to OpenAI ChatGPT voice for the whole open session, not only during requests. Persi uses whichever ChatGPT account Codex is signed in to. Persi's own windows and password fields are never sent. Uses your ChatGPT plan's voice allowance, not an API key. Persi cannot see how much is left.`;
    const planConsent = {
      recipients: ["OpenAI", "OpenAI ChatGPT voice"],
      audio: ["OpenAI ChatGPT voice"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    };
    const passed = { state: "passed", version: "0.177.3", checkedAtMs: 1 };
    const withCheck = (config: LiveAgentConfig, offered = true) => ({
      ...fakeBridge(config, offered),
      planVoiceCheck: vi.fn(async (_run: boolean) => ({ ok: true as const, value: passed })),
    });

    it("names its own recipient for the audio and replies, and a GPT-Live agreement does not cover it", async () => {
      const bridge = withCheck({
        ...configured,
        speechBackend: "chatgpt-voice",
        consent: {
          recipients: ["OpenAI", "OpenAI GPT-Live"],
          audio: ["OpenAI GPT-Live"],
          version: LIVE_AGENT_CONSENT_VERSION,
          share: LIVE_AGENT_SHARE_SCREEN,
        },
      });
      setBridge(bridge);
      await render(true, false, false, true);
      expect(text()).toContain("Who receives your screen and audio");
      expect(text()).toContain(PLAN_AUDIO);
      expect(text()).not.toContain("Audio, Persi's own windows");
      expect(text()).not.toContain("OpenAI API key for speech");
      expect(text()).toContain(
        "Off by default. Reads short replies aloud with your Mac voice. Listening pauses while it speaks.",
      );
      expect(button("Start").props.disabled).toBe(true);
      await click("Agree and allow");
      expect(bridge.saveConfig).toHaveBeenLastCalledWith({
        expectedVersion: expect.any(Number),
        consent: planConsent,
      });
      expect(button("Start").props.disabled).toBe(false);
      // Opening Settings only reads the last check; none ran.
      expect(bridge.planVoiceCheck).toHaveBeenCalled();
      expect(bridge.planVoiceCheck.mock.calls.every(([run]) => run === false)).toBe(true);
    });

    it("asks to agree again when status reports consent_required despite stale cached consent", async () => {
      const bridge = withCheck({
        ...configured,
        speechBackend: "chatgpt-voice",
        consent: planConsent,
      });
      const baseStatus = bridge.status;
      bridge.status = vi.fn(async () => {
        const res = await baseStatus();
        return res.ok
          ? {
              ok: true as const,
              value: {
                ...res.value,
                ready: false,
                reason: "consent_required" as const,
                recipients: ["OpenAI", PLAN_AUDIO],
              },
            }
          : res;
      });
      setBridge(bridge);
      await render(true, false, false, true);
      expect(text()).toContain("Agree and allow");
      expect(button("Start").props.disabled).toBe(true);
    });

    it("offers no check, and asks no bridge, while Settings shows another machine", async () => {
      const bridge = withCheck({ ...configured, speechBackend: "chatgpt-voice" });
      setBridge(bridge);
      // The switch on, but a remote target: the check can only run on this Mac's own app.
      await render(false, false, false, true);
      expect(text()).not.toContain("Check ChatGPT voice");
      expect(bridge.planVoiceCheck).not.toHaveBeenCalled();
      expect(bridge.getConfig).not.toHaveBeenCalled();
    });

    it("is not shown while its switch is off, and a saved choice keeps screen-only consent", async () => {
      const bridge = withCheck(
        { ...configured, consent: null, speechBackend: "chatgpt-voice" },
        false,
      );
      setBridge(bridge);
      await render(true, true, false, false);
      expect(text()).not.toContain("ChatGPT voice");
      expect(text()).toContain(SCREEN_ONLY);
      expect(bridge.planVoiceCheck).not.toHaveBeenCalled();
    });
  });

  it("opens the plan picker when a saved plan has no model", async () => {
    const bridge = fakeBridge({ ...configured, provider: "codex-plan", model: "", hasKey: false });
    bridge.status.mockResolvedValue({
      ok: true,
      value: { ...readyStatus(["OpenAI"]), ready: false, reason: "no_model" },
    });
    setBridge({ ...bridge, planStatus: async () => ({ ok: false, error: "unavailable" }) });
    const getElementById = vi.fn(() => null);
    vi.stubGlobal("document", { getElementById });
    await render();
    const next = hosts(
      (node) => node.type === "button" && node.children.includes("Choose a model"),
    );
    await act(async () => next[0]!.props.onClick());
    expect(getElementById).toHaveBeenCalledWith("live-agent-plan");
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("leads a plan without Codex to the setup walk-through instead of a dead end", async () => {
    const bridge = fakeBridge({ ...configured, provider: "codex-plan", hasKey: false });
    bridge.status.mockImplementation(async () => ({
      ok: true as const,
      value: { ...readyStatus(["OpenAI"]), ready: false, reason: "codex_unavailable" as const },
    }));
    setBridge(bridge);
    const opened = vi.fn();
    window.addEventListener("persi-hands-welcome", opened);
    await render();
    const next = hosts(
      (node) => node.type === "button" && node.children.includes("Connect a model"),
    );
    expect(next).toHaveLength(1);
    await act(async () => next[0]!.props.onClick());
    expect(opened).toHaveBeenCalledOnce();
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("finding 34: says a rules hold, not missing setup, when Start is refused", async () => {
    const bridge = fakeBridge({
      ...configured,
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    });
    setBridge(bridge);
    await render();
    // The team rules hold after the page was read; the desktop passes the reason through.
    bridge.start.mockImplementationOnce(async () => ({ ok: false, error: "rules_hold" }) as never);
    await click("Start");
    expect(text()).toContain("Your team's rules hold Persi Jarvis on this Mac.");
    expect(text()).not.toContain("Finish the setup above first.");
  });

  it("finding 23: asks for a separate OpenAI key for OpenAI Decisions beside another model server", async () => {
    const bridge = fakeBridge({
      ...configured,
      provider: "openai-compatible",
      baseUrl: "https://router.example/v1",
      decider: "openai-decisions",
      hasDecisionsKey: false,
    });
    bridge.status.mockImplementation(async () => ({
      ok: true as const,
      value: {
        ...readyStatus(["router.example", "OpenAI"]),
        ready: false,
        reason: "no_decision_key" as const,
      },
    }));
    setBridge(bridge);
    await render();
    expect(text()).toContain("OpenAI key for checks");
    expect(button("Start").props.disabled).toBe(true);
    expect(text()).toContain(
      "Add an OpenAI API key for OpenAI Decisions, or pick another action risk check.",
    );
    const adds = hosts((node) => node.type === "button" && node.children.join("") === "Add key");
    // The planner's key is saved; only the check's key is missing.
    expect(adds).toHaveLength(1);
    await act(async () => adds[0]!.props.onClick());
    const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
    await act(async () => field.props.onChange({ target: { value: SECRET } }));
    const form = hosts((node) => node.type === "form")[0]!;
    await act(async () => form.props.onSubmit({ preventDefault() {} }));
    expect(bridge.saveConfig).toHaveBeenCalledWith({ decisionsApiKey: SECRET });
    expect(text()).not.toContain(SECRET);
  });

  it("shows the model and the safety check at a glance and changes each one alone", async () => {
    const bridge = fakeBridge({
      ...configured,
      model: "gpt-6.1-terra",
      prices: { inputPerM: 1, outputPerM: 5 },
      decider: "openai-decisions",
    });
    setBridge(bridge);
    await render();
    expect(glanceText("model")).toContain(
      "Plans and acts · Looks at your screen and picks each step",
    );
    expect(glanceText("model")).toContain("GPT-6.1 Terra with your OpenAI key");
    expect(glanceText("check")).toContain("Action risk check · Rates each step for risk");
    expect(glanceText("check")).toContain("OpenAI Decisions (GPT-6 Luna)");
    // Who does what: the mark sits inside the planning job, and hearing and speaking are named
    // beside it, so a voice model is never read as missing from the recommended choice.
    expect(glanceText("model")).toContain("Recommended for planning");
    expect(glanceText("hears")).toContain("Hears you · Turns your speech into text");
    expect(glanceText("hears")).toContain("Apple speech on this Mac");
    expect(glanceText("speaks")).toContain("Speaks · Reads replies aloud");
    expect(glanceText("speaks")).toContain("Off");
    expect(text()).toContain(
      "Voice models listen and talk, but they cannot see your screen or act",
    );
    // Only the model and the check have a Change here: the order of Tab stops is unchanged.
    expect(
      renderer.root
        .find((node) => node.props["data-live-agent-glance"] === true)
        .findAll((node) => node.type === "button" || node.type === "input")
        .map((node) => node.props["aria-label"]),
    ).toEqual(["Change the planning model", "Change Action risk check"]);
    // The check alone: only the decider is sent, and the model stays as it was.
    const checks = hosts(
      (node) =>
        node.props.role === "radiogroup" && node.props["aria-label"] === "Action risk check",
    )[0]!;
    await act(async () => checks.props["data-change"]("planner"));
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ decider: "planner" });
    expect(glanceText("check")).toContain("Same model");
    expect(glanceText("model")).toContain("GPT-6.1 Terra with your OpenAI key");
    // The check's note says what it does with the steps, not that it matches them to the request.
    expect(text()).toContain("GPT-6.1 Terra also rates its own steps.");
    expect(text()).toContain("Rates each click, typing or key press for risk before it runs.");
    expect(text()).not.toContain("matches what you asked");
  });

  it("blocks OpenAI Decisions without a key on the plan, says nothing is sent and never switches by itself", async () => {
    const bridge = fakeBridge({
      ...configured,
      provider: "codex-plan",
      model: "gpt-6.1-terra",
      prices: null,
      hasKey: false,
      decider: "openai-decisions",
      hasDecisionsKey: false,
    });
    bridge.status.mockImplementation(async () => ({
      ok: true as const,
      value: { ...readyStatus(["OpenAI"]), ready: false, reason: "no_decision_key" as const },
    }));
    setBridge(bridge);
    await render();
    expect(glanceText("check")).toContain("Add an OpenAI API key for OpenAI Decisions");
    expect(text()).toContain(
      "OpenAI Decisions needs an OpenAI API key. Nothing is sent or charged until you add one or pick another check.",
    );
    expect(text()).toContain(
      "Needs its own OpenAI API key and bills that API account, not your ChatGPT plan.",
    );
    expect(text()).toContain("Each checked step uses one more turn of your plan.");
    // Each check saves at once here, so each says who gets the step before it is chosen.
    expect(text()).toContain("OpenAI gets the step, its target, the app and your request.");
    expect(text()).toContain(
      "OpenRouter or TypeSafe gets the step, its target, the app and your request.",
    );
    expect(button("Start").props.disabled).toBe(true);
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("round 3 M6: keeps a saved check key visible, says which key checks use, and lets it go", async () => {
    // An OpenAI planner with its own key, and an older separate key in the checks slot.
    const bridge = fakeBridge({
      ...configured,
      provider: "openai",
      decider: "openai-decisions",
      hasDecisionsKey: true,
    });
    setBridge(bridge);
    await render();
    expect(text()).toContain("OpenAI key for checks");
    expect(text()).toContain("Checks use this key, not the model's key.");
    // Checks set to something else: the slot still shows, and says it is not used now.
    await act(async () => {
      await bridge.saveConfig({ decider: "planner" });
    });
    await render();
    expect(text()).toContain("Not used now: checks are not set to OpenAI Decisions.");
    const removes = hosts((node) => node.type === "button" && node.children.join("") === "Remove");
    expect(removes.length).toBeGreaterThan(0);
    await act(async () => removes.at(-1)!.props.onClick());
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ decisionsApiKey: "" });
    // With the slot empty and the planner on OpenAI, the planner's key is the one checks use.
    await act(async () => {
      await bridge.saveConfig({ decider: "openai-decisions" });
    });
    await render();
    expect(text()).not.toContain("OpenAI key for checks");
  });

  it("M3-06: names the OpenAI keys speech borrows and removes the earlier one by version", async () => {
    const bridge = fakeBridge({
      ...configured,
      provider: "openai-compatible",
      baseUrl: "http://localhost:11434/v1",
      decider: "planner",
      hasKey: false,
      hasDecisionsKey: true,
      hasEarlierOpenAIKey: true,
      speechBackend: "openai-realtime",
      speechKeyFrom: "decisions",
    });
    setBridge(bridge);
    await render(true, true);
    // The key for checks pays for speech: checks do not use it, speech does, in one paragraph.
    expect(text()).toContain("for checks and for OpenAI speech");
    expect(text()).toContain("Checks do not use it: they are not set to OpenAI Decisions.");
    expect(text()).not.toContain("Not used now: checks are not set to OpenAI Decisions.");
    // The earlier model's key stays visible, is not used while the checks key pays, and can go.
    expect(text()).toContain("OpenAI API key from an earlier model");
    expect(text()).toContain("It is not used now, but OpenAI speech would use it");
    const row = renderer.root.find(
      (node) => node.props.id === "live-agent-earlier-openai-key" && typeof node.type !== "string",
    );
    const remove = row.findAll(
      (node) => node.type === "button" && node.children.join("") === "Remove",
    );
    expect(remove).toHaveLength(1);
    expect(
      row.findAll((node) => node.type === "button" && node.children.join("") === "Replace"),
    ).toHaveLength(0);
    const version = (await bridge.getConfig()).value.version;
    await act(async () => remove[0]!.props.onClick());
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ apiKey: "", expectedVersion: version });
  });

  it("finding 12: says a free server on this Mac takes 0 and 0, not empty prices", async () => {
    setBridge(fakeBridge(configured));
    await render();
    expect(text()).toContain("For a free server on this Mac, enter 0 and 0.");
    expect(text()).not.toContain("Leave both empty");
  });

  it("explains a refusal without claiming a lost binding is still active", () => {
    const tx = (text: string, values?: Record<string, string>): string =>
      text.replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? "");
    const said = liveAgentErrorText("shortcut_taken", tx as never);
    expect(said).toContain("already used by another feature or app");
    expect(said).toContain("Change");
    expect(said).not.toContain("Something went wrong");
  });

  it("round 4 L1: after a refused save, shows the shortcut that is saved now", async () => {
    const bridge = fakeBridge({ ...configured, shortcut: "Control+Alt+H" });
    setBridge(bridge);
    await render();
    const field = () =>
      hosts((node) => node.type === "input" && node.props["aria-label"] === "Shortcut")[0]!;
    expect(field().props.value).toBe("Control+Alt+H");
    // The service saved the new chord, but the desktop could not keep it active and answered
    // with a refusal; what is saved is read back instead of trusting either side.
    bridge.saveConfig.mockImplementationOnce(
      async () => ({ ok: false, error: "shortcut_taken" }) as never,
    );
    bridge.getConfig.mockImplementationOnce(async () => ({
      ok: true as const,
      value: { ...configured, shortcut: "Control+Alt+J", version: 4 },
    }));
    await act(async () => field().props.onChange({ target: { value: "Control+Alt+J" } }));
    await act(async () => field().props.onBlur());
    expect(bridge.getConfig).toHaveBeenCalledTimes(2);
    expect(field().props.value).toBe("Control+Alt+J");
    expect(text()).toContain("That shortcut is already used by another feature or app.");
  });

  it("lists the screen first, keeps voice optional and offers only supported grants", async () => {
    const bridge = {
      ...fakeBridge(configured),
      permissionAction: vi.fn(async () => ({
        ok: true as const,
        value: {
          permissions: {
            microphone: "missing",
            speech: "granted",
            screen: "granted",
            accessibility: "missing",
            inputMonitoring: "notRequired",
          } as const,
          required: ["screen"] as const,
          ready: true,
          modes: ["guide"] as const,
        },
      })),
    };
    bridge.permissions.mockImplementation(
      async () =>
        ({
          ok: true as const,
          value: {
            permissions: {
              microphone: "missing",
              speech: "granted",
              screen: "granted",
              accessibility: "missing",
              inputMonitoring: "notRequired",
            },
            required: ["screen"],
            ready: true,
            modes: ["guide"],
          },
        }) as never,
    );
    setBridge(bridge as never);
    await render();
    const allows = hosts((node) => node.type === "button" && node.children.join("") === "Allow");
    const rows = hosts((node) => node.type === "li");
    const labels = rows.map((node) =>
      node
        .findAllByType("span")
        .map((span) => span.children.join(""))
        .join(" "),
    );
    const screen = labels.findIndex((label) => label.startsWith("Screen Recording"));
    const mic = labels.findIndex((label) => label.startsWith("Microphone"));
    expect(screen).toBeGreaterThanOrEqual(0);
    expect(mic).toBeGreaterThan(screen);
    expect(labels[mic]).toContain("Optional for voice");
    expect(rows[mic]?.findAllByType("span")[1]?.props.className).not.toContain("warning");
    expect(allows).toHaveLength(1);
    await act(async () => allows[0]!.props.onClick());
    expect(bridge.permissionAction).toHaveBeenCalledWith("microphone", "request");
    const panes = hosts(
      (node) => node.type === "button" && node.children.join("") === "Open System Settings",
    );
    expect(panes).toHaveLength(2);
  });

  it("keeps the System Settings path when the helper still needs a relaunch", async () => {
    const base = fakeBridge(configured);
    const bridge = { ...base, permissionAction: vi.fn(async () => base.permissions()) };
    const report = (await bridge.permissions()).value;
    bridge.permissions.mockResolvedValue({
      ok: true,
      value: {
        ...report,
        ready: false,
        permissions: { ...report.permissions, screen: "relaunch" },
      },
    });
    setBridge(bridge);
    await render();
    const row = hosts((node) => node.type === "li").find((node) =>
      node.findAllByType("span").some((span) => span.children.includes("Screen Recording")),
    )!;
    const button = row
      .findAllByType("button")
      .find((node) => node.children.includes("Open System Settings"))!;
    await act(async () => button.props.onClick());
    expect(bridge.permissionAction).toHaveBeenCalledWith("screen", "openPane");
  });

  it("review 2 M-05: names Jev, not OpenAI, when the Jev check is not set up", async () => {
    const bridge = fakeBridge({ ...configured, decider: "jev" });
    bridge.status.mockImplementation(async () => ({
      ok: true as const,
      value: {
        ...readyStatus(["OpenAI"]),
        decider: "jev" as const,
        ready: false,
        reason: "no_decision_key" as const,
      },
    }));
    setBridge(bridge);
    await render();
    expect(text()).toContain("Choose where Jev runs and add its key");
    expect(text()).not.toContain("Add an OpenAI API key for OpenAI Decisions");
  });

  it("offers no Guide, Act or Dry run choice and keeps spoken replies off by default", async () => {
    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render();
    expect(text()).not.toMatch(/Guide|Dry run|Starts in|\bAct\b/);
    expect(text()).toContain("Speak replies");
    const switches = hosts((node) => node.props.role === "switch");
    // Use Persi Jarvis, Speak replies, Show what Persi Jarvis heard, Show Persi Jarvis in screen
    // recordings, then Text window.
    expect(switches).toHaveLength(5);
    expect(switches[1]!.props["aria-checked"]).toBe(false);
  });

  it("shows Speech to text with the voice options, on this Mac until the person chooses", async () => {
    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render();
    const speech = text().indexOf("Speech to text");
    expect(speech).toBeGreaterThan(0);
    expect(text()).toContain("GPT-Live Transcribe");
    expect(text()).toContain("$0.017");
    expect(text().indexOf("Speak replies")).toBeGreaterThan(speech);
    expect(text()).toContain("Apple speech recognition. Your audio never leaves this Mac.");
    // Without local speech in this build there is no local model entry anywhere.
    expect(text()).not.toMatch(/Parakeet|local model/);
    expect(bridge.saveConfig).not.toHaveBeenCalled();
  });

  it("keeps Persi Jarvis out of screen recordings until the person turns it on", async () => {
    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render();
    const more = text().indexOf("More options");
    expect(text().indexOf("Show Persi Jarvis in screen recordings")).toBeGreaterThan(more);
    expect(text()).toContain(
      "When on, the pill, labels and your request text are visible to screen recordings and screen sharing.",
    );
    const toggle = () =>
      hosts(
        (node) =>
          node.props.role === "switch" &&
          node.props["aria-label"] === "Show Persi Jarvis in screen recordings",
      )[0]!;
    expect(toggle().props["aria-checked"]).toBe(false);
    await act(async () => toggle().props.onClick());
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ showInRecordings: true });
    expect(toggle().props["aria-checked"]).toBe(true);
    await act(async () => toggle().props.onClick());
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ showInRecordings: false });
    expect(toggle().props["aria-checked"]).toBe(false);
  });

  it("shows what Persi Jarvis heard by default, for every speech choice, and saves it off as display only", async () => {
    // The default build offers GPT-Live voice, and the setting still shows for every speech choice.
    expect(LIVE_AGENT_LIVE_VOICE).toBe(true);
    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render();
    const more = text().indexOf("More options");
    expect(text().indexOf("Show what Persi Jarvis heard")).toBeGreaterThan(more);
    expect(text()).toContain(
      "When off, the bar, the bubble and the practice check show only Persi Jarvis's replies, not your words.",
    );
    const toggle = () =>
      hosts(
        (node) =>
          node.props.role === "switch" &&
          node.props["aria-label"] === "Show what Persi Jarvis heard",
      )[0]!;
    expect(toggle().props["aria-checked"]).toBe(true);
    await act(async () => toggle().props.onClick());
    expect(bridge.saveConfig).toHaveBeenCalledExactlyOnceWith({ showHeard: false });
    expect(toggle().props["aria-checked"]).toBe(false);
  });

  it("shows the text window, changes its font and size live, and resets it", async () => {
    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render();
    const more = text().indexOf("More options");
    expect(text().indexOf("Text window")).toBeGreaterThan(more);
    const toggle = () =>
      hosts(
        (node) => node.props.role === "switch" && node.props["aria-label"] === "Text window",
      )[0]!;
    // Off by default, for a config saved before the setting existed too.
    expect(toggle().props["aria-checked"]).toBe(false);
    await act(async () => toggle().props.onClick());
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ textWindow: true });
    expect(toggle().props["aria-checked"]).toBe(true);

    const fonts = () => hosts((node) => node.props.role === "listbox")[0]!;
    expect(fonts().props["data-value"]).toBe("system");
    await act(async () => fonts().props["data-change"]("serif"));
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ textFont: "serif" });
    // An installed font by name: an empty or multi-line name is never sent.
    await act(async () => fonts().props["data-change"]("installed"));
    const name = () =>
      hosts((node) => node.type === "input" && node.props["aria-label"] === "Font name")[0]!;
    await act(async () => name().props.onChange({ target: { value: "Georgia" } }));
    await act(async () => name().props.onKeyDown({ key: "Enter" }));
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ textFont: "Georgia" });
    expect(fonts().props["data-value"]).toBe("installed");

    const size = () =>
      hosts((node) => node.type === "input" && node.props["aria-label"] === "Text window size")[0]!;
    expect(size().props.value).toBe("22");
    const calls = bridge.saveConfig.mock.calls.length;
    await act(async () => size().props.onChange({ target: { value: "500" } }));
    await act(async () => size().props.onBlur());
    expect(size().props["aria-invalid"]).toBe(true);
    expect(bridge.saveConfig.mock.calls.length).toBe(calls);
    await act(async () => size().props.onChange({ target: { value: "120" } }));
    await act(async () => size().props.onBlur());
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({ textSize: 120 });

    await click("Reset");
    expect(bridge.saveConfig).toHaveBeenLastCalledWith({
      textFont: "system",
      textSize: 22,
      textReset: 1,
    });
    expect(fonts().props["data-value"]).toBe("system");
    expect(size().props.value).toBe("22");
  });

  it("does not offer the ChatGPT plan on a build that cannot check it (H8)", async () => {
    setBridge(fakeBridge(configured));
    await render();
    expect(text()).not.toContain("Your ChatGPT plan");
    expect(text()).not.toContain("Not available in this version");
    expect(hosts((node) => node.props["data-radio"] === "codex-plan")).toHaveLength(0);
  });

  it("round 5 H-02: without the plan check, a saved plan stays listed and cannot be picked again", async () => {
    const bridge = fakeBridge({ ...configured, provider: "codex-plan" });
    setBridge(bridge);
    await render();
    const plan = hosts((node) => node.props["data-radio"] === "codex-plan")[0]!;
    expect(plan.props["data-disabled"]).toBe(true);
    expect(hosts((node) => node.props["data-radio"] === "openai")[0]!.props["data-disabled"]).toBe(
      false,
    );
    expect(text()).toContain("Uses your ChatGPT plan allowance, shared by ChatGPT and Codex");
    const planner = hosts(
      (node) =>
        node.props.role === "radiogroup" && node.props["aria-label"] === "Where the model runs",
    )[0]!;
    await act(async () => planner.props["data-change"]("codex-plan"));
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    // The server's refusal reads as the same reason, not a generic error.
    const tx = (said: string) => said;
    expect(liveAgentErrorText("codex_unavailable", tx as never)).toContain(
      "needs the Codex app on this Mac",
    );
  });

  it("offers the ChatGPT plan once it can be checked, and shows the same status after choosing it", async () => {
    const base = fakeBridge(configured);
    const planStatus = vi.fn(async (_recheck: boolean) => ({
      ok: true as const,
      value: {
        state: "signed_out",
        sentence: "The Codex CLI is not signed in.",
        next: "Run codex login.",
        action: "sign_in",
        model: "gpt-6.1-terra",
        effort: null,
        version: "0.177.3",
        resetsAtMs: null,
        checkedAtMs: 1,
        tier: "standard",
        models: [],
      },
    }));
    const bridge = { ...base, planStatus };
    setBridge(bridge);
    await render();
    // Nothing is checked until the plan is the choice.
    expect(planStatus).not.toHaveBeenCalled();
    const plan = hosts((node) => node.props["data-radio"] === "codex-plan")[0]!;
    expect(plan.props["data-disabled"]).toBe(false);
    const planner = hosts(
      (node) =>
        node.props.role === "radiogroup" && node.props["aria-label"] === "Where the model runs",
    )[0]!;
    await act(async () => planner.props["data-change"]("codex-plan"));
    expect(base.saveConfig).toHaveBeenCalledWith({ provider: "codex-plan" });
    expect(planStatus).toHaveBeenCalledWith(false);
    expect(text()).toContain("installed on this Mac but not signed in");
    expect(text()).toContain("covers planning only");
    const panel = hosts((node) => node.props["data-plan-state"] === "signed_out")[0]!;
    const again = panel.findAll(
      (node) => node.type === "button" && node.children.join("") === "Check again",
    )[0]!;
    await act(async () => again.props.onClick());
    expect(planStatus).toHaveBeenLastCalledWith(true);
  });
  it("chooses the plan's model and speed, recommends Terra and asks for consent again after a model change", async () => {
    const consented = {
      ...configured,
      provider: "codex-plan" as const,
      model: "gpt-6.1-terra",
      consent: {
        recipients: ["OpenAI"],
        version: LIVE_AGENT_CONSENT_VERSION,
        share: LIVE_AGENT_SHARE_SCREEN,
      },
    };
    const base = fakeBridge(consented);
    const models = [
      {
        id: "gpt-6.3-astra",
        label: "Astra",
        result: "tested",
        note: "Right on every test screen, but slower.",
        faster: false,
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
      {
        id: "gpt-6.2-sol",
        label: "Sol",
        result: "tested",
        note: "Missed 3 of 20 test screens.",
        faster: true,
        ultrafast: true,
      },
    ];
    type Tier = "standard" | "faster" | "ultrafast";
    const status = (model: string, tier: Tier) => ({
      state: "ready",
      sentence: "Codex is signed in with ChatGPT.",
      next: "Nothing to do.",
      action: "none",
      model,
      effort: "low",
      version: "0.177.3",
      resetsAtMs: null,
      checkedAtMs: 1,
      tier,
      models,
    });
    const planStatus = vi.fn(async (_recheck: boolean) => ({
      ok: true as const,
      value: status("gpt-6.1-terra", "standard"),
    }));
    let saved = { model: "gpt-6.1-terra", tier: "standard" as Tier };
    const planChoose = vi.fn(async (choice: { model?: string; tier?: Tier }) => {
      saved = { ...saved, ...choice };
      // The server clears consent when the model changes.
      if (choice.model !== undefined)
        await base.saveConfig({ consent: null } as unknown as LiveAgentConfigPatch);
      return { ok: true as const, value: status(saved.model, saved.tier) };
    });
    setBridge({ ...base, planStatus, planChoose });
    await render();
    const textOf = (node: ReactTestInstance): string =>
      node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join(" ");
    const radios = () =>
      hosts((node) => node.type === "button" && node.props.role === "radio").map(textOf);
    // Terra first, marked recommended; Standard is the saved speed.
    expect(radios()[0]).toContain("Terra");
    expect(radios()[0]).toContain("Recommended for planning, fastest");
    // t98: the measured step time shows with each tested model.
    expect(radios()[0]).toContain("About 1.9 s a step in testing.");
    expect(radios()[1]).toContain("About 2.3 s a step in testing.");
    expect(text()).toContain("On any speed, each step also readies the next one");
    expect(text()).toContain("each step uses more of your plan");
    // Three speeds; only the model that offers Ultrafast is marked with it.
    const tags = () =>
      hosts((node) => node.props["data-plan-tag"] === true).map((node) => textOf(node));
    expect(tags()).toEqual(["Ultrafast"]);
    expect(radios().find((radio) => radio.includes("Sol"))).toContain("Ultrafast");
    expect(
      radios()
        .map((radio) => /^(Standard|Faster|Ultrafast)\b/.exec(radio.trim())?.[1])
        .filter(Boolean),
    ).toEqual(["Standard", "Faster", "Ultrafast"]);
    const pick = (label: string) =>
      act(async () =>
        hosts(
          (node) =>
            node.type === "button" && node.props.role === "radio" && textOf(node).includes(label),
        )[0]!.props.onClick(),
      );
    expect(text()).toContain("You agreed to send to these companies.");
    await pick("Faster");
    expect(planChoose).toHaveBeenLastCalledWith({ tier: "faster" });
    expect(base.getConfig).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain("Fastest answers");
    await pick("Uses your plan fastest");
    expect(planChoose).toHaveBeenLastCalledWith({ tier: "ultrafast" });
    // The glance says what really runs, and the speed alone was sent.
    expect(glanceText("model")).toContain("Terra, Ultrafast (runs at Faster) on your ChatGPT plan");
    expect(planChoose.mock.calls.every(([choice]) => choice.model === undefined)).toBe(true);
    expect(text()).toContain(
      "so its steps run at Faster. That is about 2.5 times the Standard rate.",
    );
    // Settings names the recommended speed but never picks it.
    expect(textOf(hosts((node) => node.props["data-plan-recommended-tier"] === true)[0]!)).toBe(
      "Recommended speed for Terra: Faster",
    );
    // Terra lists Faster but not Ultrafast: the copy names what its steps run at.
    expect(text()).toContain(
      "Terra has no Ultrafast tier on your plan, so its steps run at Faster.",
    );
    await pick("Astra");
    expect(planChoose).toHaveBeenLastCalledWith({ model: "gpt-6.3-astra" });
    expect(text()).toContain(
      "Astra has no Ultrafast tier on your plan, so its steps run at Standard.",
    );
    expect(text()).toContain("You chose another model. Agree again before the next start.");
    // Astra has no faster tier either, and the copy says so for Faster too.
    await pick("Answers sooner");
    expect(planChoose).toHaveBeenLastCalledWith({ tier: "faster" });
    expect(text()).toContain(
      "Astra has no faster tier on your plan, so its steps run at Standard.",
    );
    expect(text()).not.toContain("has no Ultrafast tier");
    // Picking what is already saved sends nothing.
    await pick("Astra");
    expect(planChoose).toHaveBeenCalledTimes(4);
  });
});
