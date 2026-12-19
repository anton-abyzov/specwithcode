import { expect, it } from "vite-plus/test";
import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import { setupSummary } from "./askPersiSummary";

const tx = (phrase: string, values?: Record<string, string>) =>
  phrase.replace(/\{(\w+)\}/g, (_, key) => values?.[key] ?? "");
const summary = (patch: Partial<LiveAgentConfig>, jev: string | null = null, hearAllowed = true) =>
  setupSummary(
    {
      config: { ...LIVE_AGENT_DEFAULT_CONFIG, ...patch },
      model: "Vision",
      cap: "$8",
      jev,
      hearAllowed,
    },
    tx,
  );
const ollama = {
  provider: "openai-compatible",
  baseUrl: "http://127.0.0.1:11434/v1",
  prices: { inputPerM: 0, outputPerM: 0 },
} as const;

it("follows model changes without stale recipients, plan claims or billing", () => {
  for (const [provider, baseUrl, recipient, model] of [
    ["openai", "", "OpenAI", "API key"],
    ["anthropic", "", "Anthropic", "Anthropic API key"],
    ["codex-plan", "", "OpenAI", "Codex"],
    ["openai-compatible", "https://openrouter.ai/api/v1", "OpenRouter", "OpenRouter"],
    ["openai-compatible", "https://other.example/v1", "other.example", "other.example"],
    ["openai-compatible", "http://[::1]:11434/v1", null, "Ollama"],
    ["openai-compatible", "http://localhost:8080/v1", null, "this Mac"],
  ] as const) {
    const row = summary({ ...ollama, provider, baseUrl, decider: "planner" });
    expect(row.model).toContain(model);
    expect(row.destinations).toEqual(recipient ? [recipient] : []);
    expect(row.leaves).toContain(recipient ?? "nothing");
    expect(row.cost.includes("$8")).toBe(!!recipient && provider !== "codex-plan");
    expect(row.cost.includes("ChatGPT")).toBe(provider === "codex-plan");
    if (recipient !== "OpenAI") expect(JSON.stringify(row)).not.toContain("OpenAI");
  }
});

it("names only the external text check on a local route and preserves its budget", () => {
  for (const [decider, jev, company] of [
    ["jev", "TypeSafe", "TypeSafe"],
    ["jev", "OpenRouter", "OpenRouter"],
    ["openai-decisions", null, "OpenAI"],
  ] as const) {
    const row = summary({ ...ollama, decider, speak: true, hasDecisionsKey: true }, jev);
    expect(row.destinations).toEqual([company]);
    expect(row.leaves).toContain(company);
    expect(row.leaves).toContain("as text");
    expect(row.cost).toContain(company);
    expect(row.cost).toContain("$8");
    expect(row.safety).toContain(jev ?? "OpenAI");
    expect(row.voice).toContain("Mac voice");
    if (jev) expect(JSON.stringify(row)).not.toContain("OpenAI");
  }
  const local = summary({ ...ollama, decider: "off", speak: false });
  expect(local.voice).toContain("Text replies");
  expect(local.cost).not.toContain("$8");
  expect(local.leaves).toContain("nothing");
});

it("combines shared destinations but separates a paid check from the plan", () => {
  const shared = summary(
    { ...ollama, baseUrl: "https://openrouter.ai/api/v1", decider: "jev" },
    "OpenRouter",
  );
  expect(shared.leaves.match(/OpenRouter/g)).toHaveLength(1);
  expect(shared.destinations).toEqual(["OpenRouter"]);
  const plan = summary({
    provider: "codex-plan",
    decider: "openai-decisions",
    hasDecisionsKey: true,
  });
  expect(plan.cost).toContain("ChatGPT");
  expect(plan.cost).toContain("OpenAI");
  expect(plan.cost).toContain("$8");
  const direct = summary({ provider: "anthropic", decider: "openai-decisions" });
  expect(direct.destinations).toEqual(["Anthropic", "OpenAI"]);
  expect(direct.leaves).toContain("Anthropic gets screen images");
  expect(direct.leaves).toContain("OpenAI gets your request and each step as text");
  expect(direct.cost).toContain("Anthropic API account");
  expect(direct.cost).toContain("OpenAI bills the check separately");
  const split = summary({ provider: "openai", decider: "jev" }, "TypeSafe");
  expect(split.destinations).toEqual(["OpenAI", "TypeSafe"]);
  expect(split.leaves).toContain("as text");
  expect(split.leaves.length).toBeLessThan(200);
  for (const route of [ollama, { provider: "codex-plan" }] as const) {
    const pending = summary({ ...route, decider: "jev" });
    expect(pending.leaves).toContain("until setup is finished");
    expect(pending.cost).toContain("Jev");
    expect(pending.cost).toContain("$8");
  }
  const incomplete = summary({ ...ollama, baseUrl: "", decider: "planner" });
  expect(incomplete.model).toContain("Choose a server");
  expect(incomplete.cost).not.toContain("Billed by");
});

it("keeps the data disclosure short for each route, safety check and reply mode", () => {
  for (const route of [
    { provider: "openai" },
    { provider: "codex-plan" },
    ollama,
    { ...ollama, baseUrl: "http://localhost:1234/v1" },
    { ...ollama, baseUrl: "https://openrouter.ai/api/v1" },
    { ...ollama, baseUrl: "https://llm.example.com/v1" },
    { ...ollama, baseUrl: "https://" + "a".repeat(52) + "." + "b".repeat(44) + ".example.com/v1" },
  ] as const) {
    for (const decider of ["planner", "off", "openai-decisions", "jev"] as const) {
      for (const speak of [true, false]) {
        const row = summary({ ...route, decider, speak }, "OpenRouter");
        expect(row.leaves.length).toBeLessThan(200);
        expect(row.leaves.split(/\.\s+/).length).toBeLessThanOrEqual(2);
        expect(row.voice.includes("Mac voice")).toBe(speak);
        expect(row.voice).toContain("Speech to text on this Mac.");
        const typed = summary({ ...route, decider, speak }, "OpenRouter", false);
        expect(typed.voice).toBe(
          row.voice.replace("Speech to text on this Mac.", "Type your request."),
        );
      }
    }
  }
});

it("names the plan and the OpenAI Decisions bill apart, and says the check needs its own key", () => {
  const plan = { provider: "codex-plan", prices: null, hasKey: false } as const;
  const row = summary({ ...plan, decider: "openai-decisions" });
  expect(row.cost).toContain("Model: shared ChatGPT plan allowance");
  expect(row.cost).toContain("Action risk check: billed to your OpenAI API account.");
  expect(row.safety).toBe("Needs an API key, not your plan.");
  // Same model on the plan: one bill, no key.
  const same = summary({ ...plan, decider: "planner" });
  expect(same.cost).not.toContain("API account");
  expect(same.cost).not.toContain("Model:");
});

it("discloses speech separately for a local model and a plan, including a missing speech key", () => {
  const config = {
    ...ollama,
    decider: "off",
    speechBackend: "openai-realtime",
    hasKey: true,
  } as const;
  const local = summary(config);
  expect(local.destinations).toEqual(["OpenAI"]);
  const incomplete = summary({ ...config, decider: "jev", hasSpeechKey: true });
  expect(incomplete.leaves).toBe("Nothing is sent until setup is finished.");
  expect(incomplete.cost).toContain("$0.017");
  expect(local.leaves).toContain("OpenAI receives microphone audio");
  expect(local.leaves).not.toContain("nothing off this Mac");
  expect(local.voice).toContain("Add an OpenAI API key for speech");
  const plan = summary({ ...config, provider: "codex-plan", hasSpeechKey: true });
  expect(plan.destinations).toEqual(["OpenAI"]);
  expect(plan.cost).toContain("$0.017");
  expect(plan.cost).toContain("outside the session cap");
  expect(plan.voice).toContain("GPT-Live Transcribe");
  expect(plan.voice).toContain("Text replies only");
  // Claude plans and OpenAI transcribes: setup names both, each for what it receives.
  const claude = summary({ ...config, provider: "anthropic", baseUrl: "", prices: null });
  expect(claude.destinations).toEqual(["Anthropic", "OpenAI"]);
  expect(claude.leaves).toContain("Anthropic gets screen images");
  expect(claude.leaves).toContain("OpenAI receives microphone audio");
  expect(claude.voice).toContain("Add an OpenAI API key for speech");
  const typing = summary({ ...config, provider: "openai" }, null, false);
  expect(typing.voice).toBe("Type your request. Text replies only.");
  expect(typing.cost).toContain("If you enable the microphone later");
  expect(typing.cost).toContain("$0.017");
});

it("says one app's picture stays on this Mac with a local server, as the whole screen does", () => {
  const share = {
    kind: "app",
    name: "Safari",
    bundleId: "com.apple.Safari",
    path: "/Applications/Safari.app",
  } as const;
  const local = summary({ ...ollama, share, decider: "planner", speechBackend: "apple" });
  expect(local.leaves).toContain("Your server on this Mac gets a picture of Safari’s windows");
  expect(local.leaves).toContain("including parts hidden behind other windows");
  expect(local.leaves).toContain("Persi sends nothing off this Mac.");
  expect(local.leaves).not.toContain("Your server gets");
  expect(summary({ ...ollama, decider: "planner", speechBackend: "apple" }).leaves).toContain(
    "Persi sends nothing off this Mac.",
  );
  // A cloud model names its company and never says nothing leaves.
  const cloud = summary({ provider: "openai", share, decider: "planner" });
  expect(cloud.leaves).toContain("OpenAI gets a picture of Safari’s windows");
  expect(cloud.leaves).not.toContain("nothing off this Mac");
});

it("describes GPT-Live voice by its own price, cap and audio, never as transcription", () => {
  const live = (patch: Partial<LiveAgentConfig>, hearAllowed = true, on = true) =>
    setupSummary(
      {
        config: { ...LIVE_AGENT_DEFAULT_CONFIG, ...patch },
        model: "Vision",
        cap: "$8",
        jev: null,
        hearAllowed,
        live: on,
      },
      tx,
    );
  const row = live({
    provider: "anthropic",
    hasKey: true,
    hasSpeechKey: true,
    decider: "planner",
    speechBackend: "openai-live",
    speak: true,
  });
  expect(row.destinations).toEqual(["Anthropic", "OpenAI GPT-Live"]);
  expect(row.leaves).toContain("for the whole open session");
  expect(row.cost).toContain("$0.05 a minute while the session is open");
  expect(row.cost).toContain("Limit $8 per session.");
  expect(row.cost).not.toMatch(/\$0\.017|transcription/);
  expect(row.voice).not.toContain("GPT-Live Transcribe");
  expect(row.voice).toContain("GPT-Live voice, with this Mac as backup.");
  expect(row.voice).toContain("GPT-Live speaks replies");
  // With Speak replies off, GPT-Live only listens.
  const quiet = live({
    provider: "anthropic",
    hasKey: true,
    hasSpeechKey: true,
    decider: "planner",
    speechBackend: "openai-live",
  });
  expect(quiet.voice).toContain("Text replies only.");
  expect(quiet.voice).not.toContain("GPT-Live speaks replies");
  // Without a key that can pay, speech and replies stay on this Mac.
  const unpaid = live({
    provider: "anthropic",
    hasKey: true,
    decider: "planner",
    speechBackend: "openai-live",
  });
  expect(unpaid.voice).toContain("Speech to text on this Mac.");
  expect(unpaid.voice).not.toContain("GPT-Live speaks replies");
  // While the switch is off, a saved choice reads as this Mac and names no audio recipient.
  const off = live(
    { provider: "anthropic", hasKey: true, decider: "planner", speechBackend: "openai-live" },
    true,
    false,
  );
  expect(off.destinations).toEqual(["Anthropic"]);
  expect(off.cost).not.toContain("GPT-Live");
  expect(off.voice).toContain("Speech to text on this Mac.");
});

it("describes ChatGPT voice on the plan by its own recipient, with no key and no price", () => {
  const voice = (patch: Partial<LiveAgentConfig>, hearAllowed = true, on = true) =>
    setupSummary(
      {
        config: { ...LIVE_AGENT_DEFAULT_CONFIG, ...patch },
        model: "Vision",
        cap: "$8",
        jev: null,
        hearAllowed,
        plan: on,
      },
      tx,
    );
  const row = voice({ provider: "codex-plan", speechBackend: "chatgpt-voice", speak: true });
  expect(row.destinations).toEqual(["OpenAI", "OpenAI ChatGPT voice"]);
  expect(row.leaves).toContain(
    "Microphone audio streams to OpenAI ChatGPT voice for the whole open session",
  );
  expect(row.leaves).toContain("Persi uses whichever ChatGPT account Codex is signed in to.");
  expect(row.cost).toContain("Uses your ChatGPT plan's voice allowance, not an API key.");
  expect(row.cost).not.toMatch(/\$0\.|transcription|GPT-Live/);
  expect(row.voice).toBe(
    "ChatGPT voice, with this Mac as backup. Replies spoken with your Mac voice.",
  );
  const typing = voice({ provider: "codex-plan", speechBackend: "chatgpt-voice" }, false);
  expect(typing.cost).toContain(
    "If you enable the microphone later, OpenAI ChatGPT voice can hear you.",
  );
  // While the switch is off, a saved choice reads as this Mac and names no audio recipient.
  const off = voice({ provider: "codex-plan", speechBackend: "chatgpt-voice" }, true, false);
  expect(off.destinations).toEqual(["OpenAI"]);
  expect(off.leaves).not.toContain("ChatGPT voice");
  expect(off.voice).toContain("Speech to text on this Mac.");
});

// M3-06: the review page, where consent is given, names the saved key that will pay for speech.
it("names the borrowed OpenAI key on the consent page, beside the price outside the cap", () => {
  const plan = { provider: "codex-plan", hasKey: false, speechBackend: "openai-realtime" } as const;
  const checks = summary({ ...plan, hasDecisionsKey: true, speechKeyFrom: "decisions" });
  expect(checks.voice).toContain("GPT-Live Transcribe");
  expect(checks.voice).toContain("Uses the OpenAI API key saved for action risk checks.");
  expect(checks.cost).toContain("outside the session cap");
  expect(summary({ ...plan, speechKeyFrom: "model" }).voice).toContain(
    "Uses the OpenAI API key saved earlier for an OpenAI model.",
  );
  expect(summary(plan).voice).toContain("Speech to text on this Mac.");
  // Typing only: the agreement still names the key that pays once the microphone is allowed.
  const typing = summary(
    { ...plan, hasDecisionsKey: true, speechKeyFrom: "decisions" },
    null,
    false,
  );
  expect(typing.cost).toContain("Uses the OpenAI API key saved for action risk checks.");
  expect(summary(plan, null, false).cost).not.toContain("Uses the OpenAI API key");
});

// M3-03: with Speech Recognition off, OpenAI hears alone and the summary never claims a backup.
it("says this Mac is not a backup when Speech Recognition is off", () => {
  const config = {
    ...LIVE_AGENT_DEFAULT_CONFIG,
    speechBackend: "openai-realtime",
    hasKey: true,
  } as const;
  const input = { config, model: "Vision", cap: "$8", jev: null, hearAllowed: true };
  expect(setupSummary(input, tx).voice).toContain("GPT-Live Transcribe, with this Mac as backup.");
  const off = setupSummary({ ...input, appleSpeech: false }, tx).voice;
  expect(off).toContain(
    "GPT-Live Transcribe. Speech Recognition is off, so this Mac is not a backup.",
  );
  expect(off).not.toContain("with this Mac as backup");
  expect(off).not.toContain("Speech to text on this Mac.");
});

it("asks to turn on Speech Recognition for ChatGPT voice when Speech Recognition is off", () => {
  const config = {
    ...LIVE_AGENT_DEFAULT_CONFIG,
    provider: "codex-plan",
    speechBackend: "chatgpt-voice",
  } as const;
  const off = setupSummary(
    {
      config,
      model: "Terra",
      cap: "$8",
      jev: null,
      hearAllowed: true,
      appleSpeech: false,
      plan: true,
    },
    tx,
  ).voice;
  expect(off).toContain("ChatGPT voice. Turn on Speech Recognition on this Mac before speaking.");
  expect(off).not.toContain("not a backup");
});
