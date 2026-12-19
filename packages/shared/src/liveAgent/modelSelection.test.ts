import { describe, expect, it } from "vite-plus/test";
import { LIVE_AGENT_ANTHROPIC_MODELS, anthropicPrices } from "./modelRoutes.ts";
import {
  evaluateJarvisModelSpeedChange,
  parseJarvisSpeed,
  resolveJarvisModelByName,
} from "./modelSelection.ts";
import { LIVE_AGENT_PLAN_CHOICE_ROUTE, type LiveAgentPlanModel } from "./planStatus.ts";
import { LIVE_AGENT_ROUTES, LIVE_AGENT_VISION_MODELS } from "./protocol.ts";

const PRO_500_MODELS: readonly LiveAgentPlanModel[] = [
  {
    id: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    result: "recommended",
    note: "Right on every test screen, and the fastest.",
    faster: true,
    ultrafast: false,
  },
  {
    id: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    result: "tested",
    note: "Right on every test screen, but slower.",
    faster: true,
    ultrafast: false,
  },
  {
    id: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    result: "tested",
    note: "Missed 3 of 20 test screens.",
    faster: true,
    ultrafast: true,
  },
  {
    id: "gpt-6.2-astra",
    label: "GPT-6.2 Astra",
    result: "untested",
    note: "Not tested with Persi Jarvis yet.",
    faster: true,
    ultrafast: true,
  },
  {
    id: "gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    result: "untested",
    note: "Not tested with Persi Jarvis yet.",
    faster: true,
    ultrafast: true,
  },
  {
    id: "gpt-6-astra",
    label: "GPT-6 Astra",
    result: "untested",
    note: "Not tested with Persi Jarvis yet.",
    faster: true,
    ultrafast: true,
  },
];

describe("parseJarvisSpeed", () => {
  it("normalizes natural spoken and typed speed names", () => {
    expect(parseJarvisSpeed("Ultra Fast")).toBe("ultrafast");
    expect(parseJarvisSpeed("ultra-fast mode")).toBe("ultrafast");
    expect(parseJarvisSpeed("ultrafast")).toBe("ultrafast");
    expect(parseJarvisSpeed("fast")).toBe("faster");
    expect(parseJarvisSpeed("priority speed")).toBe("faster");
    expect(parseJarvisSpeed("normal")).toBe("standard");
    expect(parseJarvisSpeed("standard")).toBe("standard");
    expect(parseJarvisSpeed("turbo")).toBeNull();
  });
});

describe("resolveJarvisModelByName", () => {
  it("resolves GPT-6 Luna by short name on OpenAI API key with verified pricing", () => {
    const resolved = resolveJarvisModelByName("Luna", {
      provider: "openai",
      currentModel: "gpt-6.1-terra",
    });
    expect(resolved).toEqual({
      ok: true,
      candidate: expect.objectContaining({
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        prices: { inputPerM: 0.1, outputPerM: 0.5 },
      }),
    });
    expect(LIVE_AGENT_VISION_MODELS.some((m) => m.value === "gpt-6-luna" && !m.retired)).toBe(true);
  });

  it("honestly explains that Luna is excluded on ChatGPT plan instead of switching routes", () => {
    const resolved = resolveJarvisModelByName("Luna", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: PRO_500_MODELS,
    });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) {
      expect(resolved.reason).toBe("excluded_model");
      expect(resolved.message).toMatch(/GPT-6 Luna is not available.*ChatGPT plan/i);
      expect(resolved.available).toContain("gpt-6.1-terra");
    }
  });

  it("refuses cross-provider names rather than silently switching billing routes", () => {
    const claudeOnPlan = resolveJarvisModelByName("Claude Sonnet", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: PRO_500_MODELS,
    });
    expect(claudeOnPlan.ok).toBe(false);
    if (!claudeOnPlan.ok) {
      expect(claudeOnPlan.reason).toBe("wrong_billing_route");
      expect(claudeOnPlan.requestedProvider).toBe("anthropic");
      expect(claudeOnPlan.message).toMatch(/billing/i);
    }

    const lunaOnClaude = resolveJarvisModelByName("gpt-6-luna", {
      provider: "anthropic",
      currentModel: "claude-sonnet-5-5",
    });
    expect(lunaOnClaude.ok).toBe(false);
    if (!lunaOnClaude.ok) {
      expect(lunaOnClaude.reason).toBe("wrong_billing_route");
      expect(lunaOnClaude.requestedProvider).toBe("openai");
    }
  });

  it("keeps speech models separate from the screen-action planner model", () => {
    for (const phrase of ["GPT-Live", "gpt-live-1.2", "Apple speech", "gpt-4o-transcribe"]) {
      const result = resolveJarvisModelByName(phrase, {
        provider: "codex-plan",
        currentModel: "gpt-6.1-terra",
        planModels: PRO_500_MODELS,
      });
      expect(result.ok, phrase).toBe(false);
      if (!result.ok) {
        expect(result.reason, phrase).toBe("speech_model_not_planner");
        expect(result.message, phrase).toMatch(/separately/i);
      }
    }
  });

  it("disambiguates canonical aliases and flags bare ambiguous names like Sol", () => {
    const astra = resolveJarvisModelByName("Astra", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: PRO_500_MODELS,
    });
    expect(astra.ok && astra.candidate.id).toBe("gpt-6.3-astra");

    const astra62 = resolveJarvisModelByName("6.2 Astra", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: PRO_500_MODELS,
    });
    expect(astra62.ok && astra62.candidate.id).toBe("gpt-6.2-astra");

    const bareSol = resolveJarvisModelByName("Sol", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: PRO_500_MODELS,
    });
    expect(bareSol.ok).toBe(false);
    if (!bareSol.ok) {
      expect(bareSol.reason).toBe("ambiguous");
      expect(bareSol.matches).toEqual(["gpt-6.2-sol", "gpt-6.1-sol"]);
    }

    const sol62 = resolveJarvisModelByName("6.2 Sol", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: PRO_500_MODELS,
    });
    expect(sol62.ok && sol62.candidate.id).toBe("gpt-6.2-sol");
  });

  it("exports every reviewed direct Claude model with matching pricing", () => {
    for (const model of LIVE_AGENT_ANTHROPIC_MODELS) {
      expect(anthropicPrices(model.value)).toEqual(model.prices);
    }
    const sonnet = resolveJarvisModelByName("Sonnet", {
      provider: "anthropic",
      currentModel: "claude-haiku-5-5",
    });
    expect(sonnet.ok && sonnet.candidate.id).toBe("claude-sonnet-5-5");
    const sonnet5 = resolveJarvisModelByName("Sonnet 5", {
      provider: "anthropic",
      currentModel: "claude-haiku-5-5",
    });
    expect(sonnet5.ok && sonnet5.candidate.id).toBe("claude-sonnet-5");
  });
});

describe("evaluateJarvisModelSpeedChange", () => {
  it("switches ChatGPT plan model and Ultrafast together when supported and marks consent required", () => {
    const decision = evaluateJarvisModelSpeedChange({
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      currentTier: "faster",
      planModels: PRO_500_MODELS,
      requestedModel: "6.2 Sol",
      requestedSpeed: "Ultra Fast",
    });
    expect(decision).toEqual({
      ok: true,
      changed: true,
      model: "gpt-6.2-sol",
      label: "GPT-6.2 Sol",
      tier: "ultrafast",
      effectiveTier: "ultrafast",
      requiresConsent: true,
      write: {
        route: "plan-choice",
        method: "PUT",
        path: LIVE_AGENT_PLAN_CHOICE_ROUTE,
        body: { model: "gpt-6.2-sol", tier: "ultrafast" },
      },
      summary: expect.stringContaining("GPT-6.2 Sol"),
    });
  });

  it("keeps consent intact on speed-only ChatGPT plan changes", () => {
    const decision = evaluateJarvisModelSpeedChange({
      provider: "codex-plan",
      currentModel: "gpt-6.2-sol",
      currentTier: "standard",
      planModels: PRO_500_MODELS,
      requestedSpeed: "ultrafast",
    });
    expect(decision.ok).toBe(true);
    if (decision.ok) {
      expect(decision.changed).toBe(true);
      expect(decision.requiresConsent).toBe(false);
      expect(decision.write).toEqual({
        route: "plan-choice",
        method: "PUT",
        path: LIVE_AGENT_PLAN_CHOICE_ROUTE,
        body: { tier: "ultrafast" },
      });
    }
  });

  it("honestly refuses Ultrafast on Terra and names the models on the plan that offer it", () => {
    const decision = evaluateJarvisModelSpeedChange({
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      currentTier: "faster",
      planModels: PRO_500_MODELS,
      requestedSpeed: "Ultra Fast",
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) {
      expect(decision.reason).toBe("unavailable_speed");
      expect(decision.availableSpeeds).toEqual(["standard", "faster"]);
      expect(decision.ultrafastModels).toEqual([
        "gpt-6.2-sol",
        "gpt-6.2-astra",
        "gpt-6.1-sol",
        "gpt-6-astra",
      ]);
      expect(decision.message).toMatch(/GPT-6\.1 Terra does not offer Ultrafast/i);
      expect(decision.message).toMatch(/GPT-6\.2 Sol/);
    }
  });

  it("warns when an already-saved Ultrafast tier steps down on a model change", () => {
    const decision = evaluateJarvisModelSpeedChange({
      provider: "codex-plan",
      currentModel: "gpt-6.2-sol",
      currentTier: "ultrafast",
      planModels: PRO_500_MODELS,
      requestedModel: "Terra",
    });
    expect(decision.ok).toBe(true);
    if (decision.ok) {
      expect(decision.tier).toBe("ultrafast");
      expect(decision.effectiveTier).toBe("faster");
      expect(decision.note).toMatch(/steps down to Faster/i);
      expect(decision.write).toEqual({
        route: "plan-choice",
        method: "PUT",
        path: LIVE_AGENT_PLAN_CHOICE_ROUTE,
        body: { model: "gpt-6.1-terra" },
      });
    }
  });

  it("writes model + prices in one config patch for OpenAI API key and refuses paid speed tiers", () => {
    const luna = evaluateJarvisModelSpeedChange({
      provider: "openai",
      currentModel: "gpt-6.1-terra",
      requestedModel: "Luna",
    });
    expect(luna.ok).toBe(true);
    if (luna.ok) {
      expect(luna.requiresConsent).toBe(true);
      expect(luna.write).toEqual({
        route: "config",
        method: "PUT",
        path: LIVE_AGENT_ROUTES.config,
        body: { model: "gpt-6-luna", prices: { inputPerM: 0.1, outputPerM: 0.5 } },
      });
    }

    const ultrafastOnApi = evaluateJarvisModelSpeedChange({
      provider: "openai",
      currentModel: "gpt-6-luna",
      requestedSpeed: "Ultra Fast",
    });
    expect(ultrafastOnApi.ok).toBe(false);
    if (!ultrafastOnApi.ok) {
      expect(ultrafastOnApi.reason).toBe("speed_unsupported_on_route");
      expect(ultrafastOnApi.availableSpeeds).toEqual(["standard"]);
      expect(ultrafastOnApi.message).toMatch(/never switches billing routes/i);
    }
  });

  it("writes model-only config patch for direct Claude API key so server fills reviewed prices", () => {
    const claude = evaluateJarvisModelSpeedChange({
      provider: "anthropic",
      currentModel: "claude-haiku-5-5",
      requestedModel: "Sonnet 5.5",
    });
    expect(claude.ok).toBe(true);
    if (claude.ok) {
      expect(claude.requiresConsent).toBe(true);
      expect(claude.write).toEqual({
        route: "config",
        method: "PUT",
        path: LIVE_AGENT_ROUTES.config,
        body: { model: "claude-sonnet-5-5" },
      });
    }
  });
});
