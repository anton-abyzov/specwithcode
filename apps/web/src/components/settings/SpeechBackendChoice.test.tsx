import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { act, useState, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vite-plus/test";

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
  Radio: ({ value }: { value: string }) => <span data-radio={value} />,
}));

import { SpeechBackendChoice } from "./SpeechBackendChoice";

const SECRET = "sk-test-SYNTHETIC-0000";
const PLANNER_KEY_LINE = "Uses the OpenAI API key saved for the model.";
const NO_KEY_LINE =
  "Add an OpenAI API key for speech. Until then, speech recognition runs on this Mac.";

// The fallback and price lines name what really happens and the setting the cap really has.
const FALLBACK_LINE =
  "When OpenAI cannot transcribe a request, Persi Jarvis uses speech recognition on this Mac for that request and shows a note.";
const LIVE_PRICE_LINE =
  "$0.05 a minute while the session is open, billed to your OpenAI API key, not your ChatGPT plan. It counts toward the spend cap per session.";
const LIVE_FALLBACK_LINE =
  "When GPT-Live cannot run, Persi Jarvis uses speech recognition and the voice on this Mac for that request and shows a note.";
const PRICE_LINE =
  "An OpenAI API key is required. Audio costs $0.017 per minute, outside the session cap.";

let renderer: ReactTestRenderer;

/** Renders the row over an in-memory config that a save patches, as the server would. */
async function render(initial: Partial<LiveAgentConfig>, cloud: boolean, live = false) {
  const save = vi.fn(async (_patch: LiveAgentConfigPatch) => true);
  function Harness() {
    const [config, setConfig] = useState<LiveAgentConfig>({
      ...LIVE_AGENT_DEFAULT_CONFIG,
      ...initial,
    });
    return (
      <SpeechBackendChoice
        config={config}
        busy={false}
        cloud={cloud}
        live={live}
        save={async (patch) => {
          await save(patch);
          const { speechApiKey, ...rest } = patch;
          setConfig((current) => ({
            ...current,
            ...rest,
            ...(speechApiKey === undefined ? {} : { hasSpeechKey: speechApiKey !== "" }),
          }));
          return true;
        }}
      />
    );
  }
  await act(async () => {
    renderer = create(<Harness />);
  });
  return save;
}

const text = () => JSON.stringify(renderer.toJSON());
const hosts = (match: (node: ReactTestInstance) => boolean) =>
  renderer.root.findAll((node) => typeof node.type === "string" && match(node));
const groupNamed = (label: string) =>
  hosts((node) => node.props.role === "radiogroup" && node.props["aria-label"] === label)[0];
const group = () => groupNamed("Speech to text")!;
const radios = (label: string) =>
  groupNamed(label)!
    .findAll((node) => typeof node.props["data-radio"] === "string")
    .map((node) => node.props["data-radio"] as string);
const choose = (value: string) => act(async () => group().props["data-change"](value));
const click = (label: string) =>
  act(async () =>
    hosts((node) => node.type === "button" && node.children.join("") === label)[0]!.props.onClick(),
  );

describe("SpeechBackendChoice", () => {
  it("states this Mac with no choice when cloud speech is off, even for a saved OpenAI choice", async () => {
    await render({ speechBackend: "openai-realtime" }, false);
    expect(text()).toContain("On this Mac");
    expect(text()).not.toContain("OpenAI");
    expect(hosts((node) => node.props.role === "radiogroup")).toHaveLength(0);
    expect(hosts((node) => node.type === "button" || node.type === "input")).toHaveLength(0);
  });

  it("starts on this Mac and switches to OpenAI only by its option", async () => {
    const save = await render({}, true);
    expect(group().props["data-value"]).toBe("apple");
    expect(text()).not.toContain("OpenAI API key for speech");
    expect(text()).toContain(PRICE_LINE);
    expect(text()).toContain("A ChatGPT subscription does not cover it.");
    expect(text()).toContain("OpenAI receives audio");
    expect(save).not.toHaveBeenCalled();
    await choose("openai-realtime");
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechBackend: "openai-realtime" });
    expect(group().props["data-value"]).toBe("openai-realtime");
    expect(text()).toContain("OpenAI API key for speech");
    expect(text()).toContain("OpenAI real-time transcription (GPT-Live Transcribe)");
    expect(text()).toContain(PRICE_LINE);
    expect(text()).toContain(FALLBACK_LINE);
    await choose("apple");
    expect(save).toHaveBeenLastCalledWith({ speechBackend: "apple" });
    expect(text()).not.toContain("OpenAI API key for speech");
  });

  it("names the key speech uses in each key state", async () => {
    await render({ speechBackend: "openai-realtime", provider: "openai", hasKey: false }, true);
    expect(text()).toContain(NO_KEY_LINE);
    await render({ speechBackend: "openai-realtime", provider: "openai", hasKey: true }, true);
    expect(text()).toContain(PLANNER_KEY_LINE);
    expect(text()).not.toContain(NO_KEY_LINE);
    await render({ speechBackend: "openai-realtime", provider: "codex-plan", hasKey: true }, true);
    expect(text()).toContain(NO_KEY_LINE);
    await render(
      { speechBackend: "openai-realtime", provider: "openai", hasKey: true, hasSpeechKey: true },
      true,
    );
    expect(text()).toContain("Removing it switches speech to the model’s OpenAI API key.");
    expect(text()).not.toContain(PLANNER_KEY_LINE);
  });

  it("keeps a saved speech key removable after switching back to this Mac", async () => {
    const save = await render({ speechBackend: "apple", hasSpeechKey: true }, true);
    expect(group().props["data-value"]).toBe("apple");
    expect(text()).toContain("OpenAI API key for speech");
    expect(text()).toContain("Not used now: speech runs on this Mac.");
    expect(text()).toContain(PRICE_LINE);
    await click("Remove");
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechApiKey: "" });
    expect(text()).not.toContain("OpenAI API key for speech");
  });

  it("saves only the speech key, never shows it, and can remove it", async () => {
    const save = await render({ speechBackend: "openai-realtime" }, true);
    await click("Add key");
    const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
    await act(async () => field.props.onChange({ target: { value: SECRET } }));
    const form = hosts((node) => node.type === "form")[0]!;
    await act(async () => form.props.onSubmit({ preventDefault() {} }));
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechApiKey: SECRET });
    expect(text()).not.toContain(SECRET);
    expect(text()).toContain("Saved");
    await click("Remove");
    expect(save).toHaveBeenLastCalledWith({ speechApiKey: "" });
    expect(text()).toContain("No key saved");
  });

  it("hides GPT-Live voice while its switch is off, and a saved choice reads as this Mac", async () => {
    await render({ speechBackend: "openai-live", liveModel: "gpt-live-1.1" }, true, false);
    expect(radios("Speech to text")).toEqual(["apple", "openai-realtime"]);
    expect(group().props["data-value"]).toBe("apple");
    expect(groupNamed("GPT-Live model")).toBeUndefined();
    expect(text()).not.toContain("GPT-Live voice");
    expect(text()).not.toContain("$0.05");
    // With no other choice offered either, the row only says where speech runs.
    await render({ speechBackend: "openai-live" }, false, false);
    expect(hosts((node) => node.props.role === "radiogroup")).toHaveLength(0);
    expect(text()).not.toContain("GPT-Live");
  });

  it("offers GPT-Live voice with its price only by its own option, and keeps this Mac the default", async () => {
    const save = await render({ provider: "anthropic", hasKey: true }, true, true);
    expect(radios("Speech to text")).toEqual(["apple", "openai-realtime", "openai-live"]);
    expect(group().props["data-value"]).toBe("apple");
    expect(text()).toContain("GPT-Live voice");
    expect(text()).toContain(
      "OpenAI GPT-Live listens to you and speaks Persi's answers. Persi still plans and acts.",
    );
    expect(text()).toContain(LIVE_PRICE_LINE);
    expect(groupNamed("GPT-Live model")).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    await choose("openai-live");
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechBackend: "openai-live" });
    expect(group().props["data-value"]).toBe("openai-live");
    expect(text()).toContain("OpenAI API key for speech");
    expect(text()).toContain(NO_KEY_LINE);
    expect(text()).toContain("OpenAI bills at least 15 seconds of every session.");
    expect(text()).toContain(LIVE_FALLBACK_LINE);
    expect(text()).not.toContain(FALLBACK_LINE);
  });

  it("defaults the GPT-Live model to 1.2, marked Recommended, and saves a model change alone", async () => {
    const save = await render({ speechBackend: "openai-live" }, true, true);
    expect(radios("GPT-Live model")).toEqual(["gpt-live-1.2", "gpt-live-1.1"]);
    expect(groupNamed("GPT-Live model")!.props["data-value"]).toBe("gpt-live-1.2");
    const textOf = (node: ReactTestInstance | string): string =>
      typeof node === "string" ? node : node.children.map(textOf).join(" ");
    const labels = hosts((node) => node.type === "label").map(textOf);
    const recommended = labels.filter((label) => label.includes("Recommended"));
    expect(recommended).toHaveLength(1);
    expect(recommended[0]).toContain("GPT-Live 1.2");
    await act(async () => groupNamed("GPT-Live model")!.props["data-change"]("gpt-live-1.1"));
    // Only the model: no speech choice, so nothing asks for consent again.
    expect(save).toHaveBeenCalledExactlyOnceWith({ liveModel: "gpt-live-1.1" });
    expect(groupNamed("GPT-Live model")!.props["data-value"]).toBe("gpt-live-1.1");
    expect(group().props["data-value"]).toBe("openai-live");
    // A model id from a newer build reads as the recommended one.
    await render({ speechBackend: "openai-live", liveModel: "gpt-live-9" }, true, true);
    expect(groupNamed("GPT-Live model")!.props["data-value"]).toBe("gpt-live-1.2");
  });

  it("keeps GPT-Live copy free of speed claims and banned names", async () => {
    await render({ speechBackend: "openai-live" }, true, true);
    const shown = text();
    for (const banned of [
      /fast/i,
      /quick/i,
      /speed/i,
      /latency/i,
      /instant/i,
      /experimental/i,
      /beta/i,
      /Studio/,
      /SpecWithCode/,
      /\u2014/,
    ])
      expect(shown).not.toMatch(banned);
    // Product copy names Persi Jarvis, never a bare Jarvis.
    expect(shown.replaceAll("Persi Jarvis", "")).not.toContain("Jarvis");
  });
});
