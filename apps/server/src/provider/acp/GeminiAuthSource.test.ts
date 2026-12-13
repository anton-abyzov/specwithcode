import * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";
import { describe, expect, it } from "vite-plus/test";

import {
  describeGeminiAuthSource,
  geminiAuthSourceLabel,
  geminiInvalidKeyMessage,
  isGeminiInvalidKeyMessage,
} from "./GeminiAuthSource.ts";
import { acpRegistryPromptFailure } from "../../orchestration-v2/Adapters/AcpRegistryAdapterV2.ts";

const apiKeySettings = { security: { auth: { selectedType: "gemini-api-key" } } };

describe("Gemini CLI's auth source", () => {
  it("names where an API key comes from, never the key", () => {
    // M5, December 4, 2026: no variable set, so Gemini CLI used its saved keychain key.
    const saved = describeGeminiAuthSource({ settings: apiKeySettings, environment: {} });
    expect(saved).toEqual({ method: "gemini-api-key", keySource: "saved-key" });
    expect(geminiAuthSourceLabel(saved)).toBe("Gemini API key (saved in Gemini CLI)");
    const fromEnvironment = describeGeminiAuthSource({
      settings: apiKeySettings,
      environment: { GOOGLE_API_KEY: "AIza-secret", GEMINI_API_KEY: " " },
    });
    expect(geminiAuthSourceLabel(fromEnvironment)).toBe("Gemini API key (from GOOGLE_API_KEY)");
    expect(JSON.stringify(fromEnvironment)).not.toContain("AIza-secret");
  });

  it("reads the older settings key and Vertex AI without a key source", () => {
    const vertex = describeGeminiAuthSource({
      settings: { selectedAuthType: "vertex-ai" },
      environment: { GEMINI_API_KEY: "x" },
    });
    expect(vertex).toEqual({ method: "vertex-ai", keySource: null });
    expect(geminiAuthSourceLabel(vertex)).toBe("Vertex AI");
    expect(
      geminiAuthSourceLabel(describeGeminiAuthSource({ settings: null, environment: {} })),
    ).toBeNull();
  });

  it("says which credential Google rejected and how to fix it", () => {
    expect(isGeminiInvalidKeyMessage("API key not valid. Please pass a valid API key.")).toBe(true);
    expect(isGeminiInvalidKeyMessage("Quota exceeded")).toBe(false);
    const message = geminiInvalidKeyMessage({ method: "gemini-api-key", keySource: "saved-key" });
    expect(message).toContain("the key Gemini CLI saved in this machine's keychain");
    expect(message).toContain("Settings > Providers > Gemini CLI");
    expect(
      geminiInvalidKeyMessage({ method: "gemini-api-key", keySource: "GEMINI_API_KEY" }),
    ).toContain("GEMINI_API_KEY environment variable");
  });

  it("rewrites only Gemini's invalid-key prompt failure", () => {
    const environment = { HOME: "/nonexistent-home-for-test" };
    const fail = (agentId: string, errorMessage: string) =>
      acpRegistryPromptFailure(
        agentId,
        new EffectAcpErrors.AcpRequestError({ code: -32603, errorMessage }),
        environment,
      );
    expect(
      JSON.stringify(fail("gemini", "API key not valid. Please pass a valid API key.")),
    ).toContain("Google rejected the Gemini API key");
    expect(JSON.stringify(fail("github-copilot-cli", "API key not valid."))).not.toContain(
      "Google rejected",
    );
  });
});
