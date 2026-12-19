import {
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_SPEECH_BACKENDS,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import { describe, expect, it } from "vite-plus/test";

import {
  JARVIS_JOBS,
  JARVIS_JOBS_NOTE,
  JARVIS_MARK_TEXT,
  jarvisModelRoles,
} from "./jarvisModelRoles";

const tx = (phrase: string, values?: Record<string, string>) =>
  phrase.replace(/\{(\w+)\}/g, (_, key: string) => values?.[key] ?? `{${key}}`);

const base: LiveAgentConfig = { ...LIVE_AGENT_DEFAULT_CONFIG, enabled: true };
const roles = (
  patch: Partial<LiveAgentConfig>,
  options: { cloud?: boolean; local?: boolean } = {},
) => jarvisModelRoles({ ...base, ...patch }, { cloud: true, ...options }, tx);
const job = (patch: Partial<LiveAgentConfig>, id: string, options = {}) =>
  roles(patch, options).find((row) => row.job === id)!;

describe("jarvisModelRoles", () => {
  it("names the three jobs in order: plans and acts, hears you, speaks", () => {
    expect(roles({}).map((row) => [row.job, row.label])).toEqual([
      ["plans", "Plans and acts"],
      ["hears", "Hears you"],
      ["speaks", "Speaks"],
    ]);
    expect(JARVIS_JOBS).toEqual(["plans", "hears", "speaks"]);
  });

  it("marks GPT-6.1 Terra recommended for planning on the ChatGPT plan and on an OpenAI key", () => {
    const plan = job({ provider: "codex-plan", model: "gpt-6.1-terra" }, "plans");
    expect(plan).toMatchObject({
      payer: "chatgpt-plan",
      mark: "recommended",
      value: "GPT-6.1 Terra",
    });
    const key = job({ provider: "openai", model: "gpt-6.1-terra", hasKey: true }, "plans");
    expect(key).toMatchObject({ payer: "openai-key", mark: "recommended" });
    expect(key.why).toBe("This job must see your screen and act. About 1.7 s a step in testing.");
    expect(JARVIS_MARK_TEXT.recommended).toBe("Recommended for planning");
  });

  it("never marks another planner recommended and names the recommended one instead", () => {
    for (const [patch, payer] of [
      [{ provider: "openai", model: "gpt-6.3-astra" }, "openai-key"],
      [{ provider: "codex-plan", model: "gpt-6.2-sol" }, "chatgpt-plan"],
      [{ provider: "anthropic", model: "claude-sonnet-5-5" }, "anthropic-key"],
      [{ provider: "openai-compatible", model: "llava" }, "own-server"],
    ] as const) {
      const row = job(patch, "plans");
      expect(row.payer).toBe(payer);
      expect(row.mark).toBeNull();
      expect(row.why).toBe(
        "This job must see your screen and act. GPT-6.1 Terra is recommended for it. About 1.7 s a step in testing.",
      );
    }
    // GPT-6.1 Terra through a server of your own is not the preset Persi tested: no mark, and
    // the row does not tell you to pick the model you already run.
    expect(job({ provider: "openai-compatible", model: "gpt-6.1-terra" }, "plans")).toMatchObject({
      payer: "own-server",
      mark: null,
      why: "This job must see your screen and act.",
    });
    expect(job({ provider: "anthropic", model: "claude-sonnet-5-5" }, "plans").value).toBe(
      "Claude Sonnet 5.5",
    );
    expect(job({ model: "" }, "plans").value).toBe("Not chosen yet");
  });

  it("shows the planner text Settings passes in", () => {
    const rows = jarvisModelRoles(
      { ...base, provider: "codex-plan", model: "gpt-6.1-terra" },
      { planner: "GPT-6.1 Terra, Faster on your ChatGPT plan", cloud: true },
      tx,
    );
    expect(rows[0]!.value).toBe("GPT-6.1 Terra, Faster on your ChatGPT plan");
  });

  it("hears with Apple speech by default, free on this Mac, and never calls it recommended", () => {
    const row = job({}, "hears");
    expect(row).toMatchObject({
      value: "Apple speech on this Mac",
      payer: "this-mac",
      mark: "default",
      why: "Free, and your audio never leaves this Mac.",
    });
  });

  it("hears with OpenAI transcription on an OpenAI API key, also on the ChatGPT plan", () => {
    const openai = { speechBackend: "openai-realtime" } as const;
    const own = job({ ...openai, provider: "openai", hasKey: true }, "hears");
    expect(own).toMatchObject({
      value: "OpenAI transcription (GPT-Live Transcribe)",
      payer: "openai-key",
      mark: null,
      why: "Paid with your OpenAI API key, $0.017 a minute. A ChatGPT plan does not cover it.",
    });
    // The plan never pays for speech: a speech key does.
    expect(
      job(
        { ...openai, provider: "codex-plan", model: "gpt-6.1-terra", hasSpeechKey: true },
        "hears",
      ).payer,
    ).toBe("openai-key");
    // A saved OpenAI key for safety checks or an earlier model also pays for speech (M3-06).
    expect(
      job(
        {
          ...openai,
          provider: "codex-plan",
          hasSpeechKey: false,
          speechKeyFrom: "decisions",
          hasDecisionsKey: true,
        },
        "hears",
      ),
    ).toMatchObject({ value: "OpenAI transcription (GPT-Live Transcribe)", payer: "openai-key" });
    expect(
      job(
        {
          ...openai,
          provider: "codex-plan",
          hasSpeechKey: false,
          speechKeyFrom: "model",
          hasEarlierOpenAIKey: true,
        },
        "hears",
      ),
    ).toMatchObject({ value: "OpenAI transcription (GPT-Live Transcribe)", payer: "openai-key" });
  });

  it("names what really hears you when OpenAI speech cannot run", () => {
    const openai = { speechBackend: "openai-realtime" } as const;
    // No usable key: speech recognition runs on this Mac until one is added.
    expect(job({ ...openai, provider: "codex-plan", hasSpeechKey: false }, "hears").value).toBe(
      "Apple speech on this Mac",
    );
    // The cloud route switched off in this build.
    expect(
      job({ ...openai, provider: "openai", hasKey: true }, "hears", { cloud: false }).value,
    ).toBe("Apple speech on this Mac");
  });

  it("has a hearing entry for every speech backend", () => {
    for (const speechBackend of LIVE_AGENT_SPEECH_BACKENDS) {
      const row = job(
        { speechBackend, provider: "openai", hasKey: true, hasSpeechKey: true },
        "hears",
        { local: true },
      );
      expect(row.value).not.toBe("");
      expect(row.why).not.toBe("");
      expect(row.mark).not.toBe("recommended");
    }
    expect(job({ speechBackend: "parakeet-v3" }, "hears", { local: true }).payer).toBe("this-mac");
  });

  it("speaks with the Mac voice when on, and is off by default", () => {
    expect(job({ speak: true }, "speaks")).toMatchObject({
      value: "Your Mac voice",
      payer: "this-mac",
      mark: null,
    });
    expect(job({ speak: false }, "speaks")).toMatchObject({
      value: "Off",
      payer: "nobody",
      mark: "default",
    });
  });

  it("says why a voice model is not the planner, with no product claims", () => {
    expect(JARVIS_JOBS_NOTE).toContain("The recommended model is for planning");
    expect(JARVIS_JOBS_NOTE).toContain("cannot see your screen or act");
    expect(job({}, "plans").why).toContain("About 1.7 s a step in testing.");
    expect(job({ provider: "anthropic", model: "claude-sonnet-5-5" }, "plans").why).toContain(
      "About 1.7 s a step in testing.",
    );
    const all = [JARVIS_JOBS_NOTE, ...roles({}).flatMap((row) => [row.value, row.why])].join(" ");
    expect(all).not.toMatch(/Studio|SpecWithCode|experimental|beta|fast|—/i); // persi-rename-keep
  });
});
