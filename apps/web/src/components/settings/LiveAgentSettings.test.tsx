import type {
  LiveAgentBridge,
  LiveAgentConfig,
  LiveAgentConfigPatch,
  LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { LIVE_AGENT_DEFAULT_CONFIG } from "@specweave-studio/shared/liveAgent/protocol";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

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
  Switch: (props: { checked: boolean; onCheckedChange: (on: boolean) => void }) => (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      onClick={() => props.onCheckedChange(!props.checked)}
    />
  ),
}));
vi.mock("../ui/radio-group", () => ({
  RadioGroup: (props: {
    "aria-label": string;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) => (
    <div role="radiogroup" aria-label={props["aria-label"]} data-change={props.onValueChange}>
      {props.children}
    </div>
  ),
  Radio: ({ value }: { value: string }) => <span data-radio={value} />,
}));

import { LiveAgentSettings } from "./LiveAgentSettings";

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
function fakeBridge(initial: LiveAgentConfig) {
  let config = initial;
  const recipients = () =>
    config.provider === "openai-compatible" ? ["Local server"] : ["OpenAI"];
  const bridge = {
    getConfig: vi.fn(async () => ({ ok: true as const, value: config })),
    saveConfig: vi.fn(async (patch: LiveAgentConfigPatch) => {
      const { apiKey, ...rest } = patch;
      config = {
        ...config,
        ...rest,
        version: config.version + 1,
        hasKey: apiKey === undefined ? config.hasKey : apiKey !== "",
      };
      return { ok: true as const, value: config };
    }),
    status: vi.fn(async () => ({ ok: true as const, value: readyStatus(recipients()) })),
    permissions: vi.fn(async () => ({
      ok: true as const,
      value: {
        permissions: {
          microphone: "granted",
          speech: "granted",
          screen: "granted",
          accessibility: "missing",
          inputMonitoring: "notRequired",
        } as const,
        required: ["microphone", "speech", "screen"] as const,
        ready: true,
        modes: ["guide"] as const,
      },
    })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: "started" as const } })),
  } satisfies LiveAgentBridge;
  return bridge;
}

let renderer: ReactTestRenderer;

async function render(onThisMac = true) {
  await act(async () => {
    renderer = create(<LiveAgentSettings onThisMac={onThisMac} />);
  });
}

function setBridge(bridge: LiveAgentBridge | undefined) {
  vi.stubGlobal("window", {
    desktopBridge: bridge === undefined ? {} : { liveAgent: bridge },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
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

describe("LiveAgentSettings", () => {
  beforeEach(() => setBridge(undefined));
  afterEach(() => vi.unstubAllGlobals());

  it("shows only where it is set up without the desktop bridge or off this Mac", async () => {
    await render();
    expect(text()).toContain("Persi Hands is set up in the Persi app on your Mac.");
    expect(hosts((node) => node.type === "button")).toHaveLength(0);

    const bridge = fakeBridge(configured);
    setBridge(bridge);
    await render(false);
    expect(hosts((node) => node.type === "button")).toHaveLength(0);
    expect(bridge.getConfig).not.toHaveBeenCalled();
  });

  it("never renders the key: shows Saved, and a replaced key leaves the screen at once", async () => {
    const bridge = fakeBridge({ ...configured, consent: { recipients: ["OpenAI"], version: 1 } });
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
      consent: { recipients: ["OpenAI"], version: 1 },
    });
    expect(button("Start").props.disabled).toBe(false);
    await click("Start");
    expect(bridge.start).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Persi Hands started.");
  });

  it("asks again after a change of recipient", async () => {
    const bridge = fakeBridge({ ...configured, consent: { recipients: ["OpenAI"], version: 1 } });
    setBridge(bridge);
    await render();
    expect(button("Start").props.disabled).toBe(false);

    const planner = hosts(
      (node) => node.props.role === "radiogroup" && node.props["aria-label"] === "Planner",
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

  it("says the ChatGPT plan uses plan limits and is slower", async () => {
    setBridge(fakeBridge(configured));
    await render();
    expect(text()).toContain("Your ChatGPT plan (signed-in Codex CLI)");
    expect(text()).toContain("Uses your plan limits and is slower.");
  });
});
