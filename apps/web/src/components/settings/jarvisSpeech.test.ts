import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import { describe, expect, it } from "vite-plus/test";

import { setupSummary } from "./askPersiSummary";
import { hasSpeechKey, speechKeyFrom, speechKeySource } from "./jarvisSpeech";

const tx = (text: string) => text;
const plan: LiveAgentConfig = {
  ...LIVE_AGENT_DEFAULT_CONFIG,
  provider: "codex-plan",
  hasKey: false,
  hasSpeechKey: false,
};

// M3-06: on the ChatGPT plan, a key already saved in Persi Jarvis is not asked for again.
describe("which saved key pays for OpenAI speech", () => {
  it("names the key saved for safety checks on the plan, so the key field stays away", () => {
    const config: LiveAgentConfig = {
      ...plan,
      hasDecisionsKey: true,
      speechKeyFrom: "decisions",
    };
    expect(hasSpeechKey(config)).toBe(true);
    expect(speechKeySource(config, tx)).toBe("Uses the OpenAI API key saved for safety checks.");
  });

  it("names the OpenAI model key kept from before the move to the plan", () => {
    const config = { ...plan, speechKeyFrom: "model" as const };
    expect(hasSpeechKey(config)).toBe(true);
    expect(speechKeySource(config, tx)).toBe("Uses the OpenAI API key saved for the model.");
  });

  it("asks for a key and says speech stays on this Mac when none can pay", () => {
    expect(hasSpeechKey(plan)).toBe(false);
    expect(speechKeySource(plan, tx)).toBe(
      "Add an OpenAI API key for speech. Until then, speech recognition runs on this Mac.",
    );
  });

  it("reads an older server that sends no source as before", () => {
    const older = { ...LIVE_AGENT_DEFAULT_CONFIG, provider: "openai" as const, hasKey: true };
    expect(speechKeyFrom(older)).toBe("model");
    const checksOnly: LiveAgentConfig = { ...plan, hasDecisionsKey: true };
    expect(speechKeyFrom(checksOnly)).toBeNull();
    expect(speechKeyFrom({ ...plan, hasSpeechKey: true })).toBe("speech");
  });
});

// The setup's last page shows this Voice row above "Agree and listen once" (HandsWelcome's
// review page, `data-summary="voice"`), so the paying key is named before consent is given.
describe("the consent page names the key that will pay for speech", () => {
  const row = (patch: Partial<LiveAgentConfig>) =>
    setupSummary(
      {
        config: { ...plan, speechBackend: "openai-realtime", ...patch },
        model: "GPT-6.1 Terra",
        cap: "$2",
        jev: null,
        hearAllowed: true,
      },
      tx,
    );
  const voice = (patch: Partial<LiveAgentConfig>) => row(patch).voice;

  it("names the key for safety checks, and OpenAI speech, not this Mac", () => {
    const text = voice({ hasDecisionsKey: true, speechKeyFrom: "decisions" });
    expect(text).toContain("GPT-Live Transcribe");
    expect(text).toContain("Uses the OpenAI API key saved for safety checks.");
  });

  it("keeps the audio price outside the session cap beside it, on the same page", () => {
    expect(row({ hasDecisionsKey: true, speechKeyFrom: "decisions" }).cost).toContain(
      "per minute, outside the session cap.",
    );
  });

  it("names the OpenAI model key kept from before the plan", () => {
    expect(voice({ speechKeyFrom: "model" })).toContain(
      "Uses the OpenAI API key saved for the model.",
    );
  });

  it("says speech runs on this Mac when no saved key can pay", () => {
    const text = voice({});
    expect(text).toContain("Speech to text on this Mac.");
    expect(text).toContain("Until then, speech recognition runs on this Mac.");
  });
});
