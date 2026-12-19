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

  it("treats explicit empty discovery lists as zero available models instead of falling back to the full catalog", () => {
    const openaiEmpty = resolveJarvisModelByName("GPT-6.1 Terra", {
      provider: "openai",
      currentModel: "gpt-6-luna",
      discoveredOpenAiModels: [],
    });
    expect(openaiEmpty.ok).toBe(false);
    if (!openaiEmpty.ok) {
      expect(openaiEmpty.reason).toBe("not_available");
      expect(openaiEmpty.available).toEqual([]);
    }

    const evalEmpty = evaluateJarvisModelSpeedChange({
      provider: "openai",
      currentModel: "gpt-6-luna",
      requestedModel: "GPT-6.1 Terra",
      discoveredOpenAiModels: [],
    });
    expect(evalEmpty.ok).toBe(false);
    if (!evalEmpty.ok) expect(evalEmpty.reason).toBe("not_available");

    const claudeEmpty = resolveJarvisModelByName("Claude Opus 5.5", {
      provider: "anthropic",
      currentModel: "claude-sonnet-5-5",
      routeModels: [],
    });
    expect(claudeEmpty.ok).toBe(false);
    if (!claudeEmpty.ok) {
      expect(claudeEmpty.reason).toBe("not_available");
      expect(claudeEmpty.available).toEqual([]);
    }
  });

  it("matches spoken/spaced decimal versions without collapsing duplicate digits and preserves exact major versions", () => {
    const opus55 = resolveJarvisModelByName("Opus 5 5", {
      provider: "anthropic",
      currentModel: "claude-sonnet-5-5",
    });
    expect(opus55.ok).toBe(true);
    if (opus55.ok) expect(opus55.candidate.id).toBe("claude-opus-5-5");

    const sonnet55 = resolveJarvisModelByName("Sonnet 5 5", {
      provider: "anthropic",
      currentModel: "claude-opus-5-5",
    });
    expect(sonnet55.ok).toBe(true);
    if (sonnet55.ok) expect(sonnet55.candidate.id).toBe("claude-sonnet-5-5");

    const haiku55 = resolveJarvisModelByName("Haiku 5 5", {
      provider: "anthropic",
      currentModel: "claude-sonnet-5-5",
    });
    expect(haiku55.ok).toBe(true);
    if (haiku55.ok) expect(haiku55.candidate.id).toBe("claude-haiku-5-5");

    const sonnet5 = resolveJarvisModelByName("Sonnet 5", {
      provider: "anthropic",
      currentModel: "claude-sonnet-5-5",
    });
    expect(sonnet5.ok).toBe(true);
    if (sonnet5.ok) expect(sonnet5.candidate.id).toBe("claude-sonnet-5");

    const reversedVersion = resolveJarvisModelByName("1.5", {
      provider: "anthropic",
      currentModel: "claude-sonnet-5-5",
    });
    expect(reversedVersion.ok).toBe(false);
    if (!reversedVersion.ok) expect(reversedVersion.reason).toBe("not_available");
  });

  it("marks bare GPT-6 as ambiguous when multiple GPT-6 models exist on the active route", () => {
    const openAiGpt6 = resolveJarvisModelByName("GPT-6", {
      provider: "openai",
      currentModel: "gpt-6.1-terra",
    });
    expect(openAiGpt6.ok).toBe(false);
    if (!openAiGpt6.ok) {
      expect(openAiGpt6.reason).toBe("ambiguous");
      expect(openAiGpt6.matches).toEqual(
        expect.arrayContaining(["gpt-6.1-terra", "gpt-6.3-astra", "gpt-6-luna"]),
      );
    }

    const planGpt6 = resolveJarvisModelByName("GPT-6", {
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      planModels: [
        {
          id: "gpt-6.1-terra",
          label: "GPT-6.1 Terra",
          faster: true,
          ultrafast: false,
          result: "tested",
          note: "",
        },
        {
          id: "gpt-6-astra",
          label: "GPT-6 Astra",
          faster: true,
          ultrafast: true,
          result: "tested",
          note: "",
        },
      ],
    });
    expect(planGpt6.ok).toBe(false);
    if (!planGpt6.ok) {
      expect(planGpt6.reason).toBe("ambiguous");
      expect(planGpt6.matches).toEqual(["gpt-6.1-terra", "gpt-6-astra"]);
    }
  });

  it("refuses OpenAI Speech, Local Speech, TTS, and parakeet-v3 as screen-action planners on every route", () => {
    for (const [phrase, context] of [
      ["OpenAI Speech", { provider: "anthropic" as const, currentModel: "claude-sonnet-5-5" }],
      ["OpenAI Speech", { provider: "openai" as const, currentModel: "gpt-6.1-terra" }],
      ["Local Speech", { provider: "openai" as const, currentModel: "gpt-6.1-terra" }],
      ["gpt-4o-mini-tts", { provider: "openai" as const, currentModel: "gpt-6.1-terra" }],
      [
        "parakeet-v3",
        {
          provider: "openai-compatible" as const,
          baseUrl: "http://127.0.0.1:11434/v1",
          currentModel: "qwen2.5vl:7b",
          routeModels: [{ id: "parakeet-v3", vision: null, prices: null }],
        },
      ],
    ] as const) {
      const res = resolveJarvisModelByName(phrase, context);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("speech_model_not_planner");
    }
  });

  it("refuses speed-only requests on codex-plan when planModels are unchecked or missing the current model", () => {
    const unchecked = evaluateJarvisModelSpeedChange({
      provider: "codex-plan",
      currentModel: "gpt-6.1-terra",
      currentTier: "standard",
      requestedSpeed: "faster",
    });
    expect(unchecked.ok).toBe(false);
    if (!unchecked.ok) {
      expect(unchecked.reason).toBe("plan_unchecked");
      expect(unchecked.message).toMatch(/check your chatgpt plan/i);
    }

    const unlisted = evaluateJarvisModelSpeedChange({
      provider: "codex-plan",
      currentModel: "gpt-6-removed",
      currentTier: "standard",
      requestedSpeed: "faster",
      planModels: [
        {
          id: "gpt-6.1-terra",
          label: "GPT-6.1 Terra",
          faster: true,
          ultrafast: false,
          result: "tested",
          note: "",
        },
      ],
    });
    expect(unlisted.ok).toBe(false);
    if (!unlisted.ok) {
      expect(unlisted.reason).toBe("not_available");
      expect(unlisted.availableModels).toEqual(["gpt-6.1-terra"]);
    }
  });

  it("blocks Ollama :cloud models, strips remote $0/$0 prices, and warns about cleared vision checks on openai-compatible switches", () => {
    const ollamaCloud = evaluateJarvisModelSpeedChange({
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      currentModel: "qwen2.5vl:7b",
      requestedModel: "qwen3-vl:235b-cloud",
      routeModels: [
        { id: "qwen2.5vl:7b", vision: true, prices: null },
        { id: "qwen3-vl:235b-cloud", vision: true, prices: null },
      ],
    });
    expect(ollamaCloud.ok).toBe(false);
    if (!ollamaCloud.ok) {
      expect(ollamaCloud.reason).toBe("excluded_model");
      expect(ollamaCloud.availableModels).toEqual(["qwen2.5vl:7b"]);
    }

    const openRouterFree = evaluateJarvisModelSpeedChange({
      provider: "openai-compatible",
      baseUrl: "https://openrouter.ai/api/v1",
      currentModel: "openai/gpt-4o",
      requestedModel: "qwen/qwen2.5-vl-72b:free",
      routeModels: [
        {
          id: "qwen/qwen2.5-vl-72b:free",
          vision: true,
          prices: { inputPerM: 0, outputPerM: 0 },
        },
      ],
    });
    expect(openRouterFree.ok).toBe(true);
    if (openRouterFree.ok) {
      expect(openRouterFree.write).toEqual({
        route: "config",
        method: "PUT",
        path: LIVE_AGENT_ROUTES.config,
        body: { model: "qwen/qwen2.5-vl-72b:free" },
      });
      expect(openRouterFree.note).toMatch(/positive token prices/i);
      expect(openRouterFree.note).toMatch(/vision check/i);
    }

    const openRouterPaid = evaluateJarvisModelSpeedChange({
      provider: "openai-compatible",
      baseUrl: "https://openrouter.ai/api/v1",
      currentModel: "openai/gpt-4o",
      requestedModel: "qwen/qwen2.5-vl-72b-instruct",
      routeModels: [
        {
          id: "qwen/qwen2.5-vl-72b-instruct",
          vision: true,
          prices: { inputPerM: 0.4, outputPerM: 1.2 },
        },
      ],
    });
    expect(openRouterPaid.ok).toBe(true);
    if (openRouterPaid.ok) {
      expect(openRouterPaid.write?.body).toEqual({
        model: "qwen/qwen2.5-vl-72b-instruct",
        prices: { inputPerM: 0.4, outputPerM: 1.2 },
      });
      expect(openRouterPaid.note).toMatch(/vision check/i);
    }
  });

  it("never matches minor version digits as standalone major version queries", () => {
    for (const phrase of ["GPT-3", "GPT-1"]) {
      const openaiMiss = resolveJarvisModelByName(phrase, {
        provider: "openai",
        currentModel: "gpt-6.1-terra",
      });
      expect(openaiMiss.ok).toBe(false);
      if (!openaiMiss.ok) expect(openaiMiss.reason).toBe("not_available");
    }

    for (const phrase of ["Sonnet 6", "Opus 6", "Opus 7", "Opus 8", "Fable 1", "Fable 2"]) {
      const anthropicMiss = resolveJarvisModelByName(phrase, {
        provider: "anthropic",
        currentModel: "claude-sonnet-4-6",
      });
      expect(anthropicMiss.ok).toBe(false);
      if (!anthropicMiss.ok) expect(anthropicMiss.reason).toBe("not_available");
    }

    const haiku5Only45 = resolveJarvisModelByName("Haiku 5", {
      provider: "anthropic",
      currentModel: "claude-haiku-4-5-20251001",
      routeModels: [
        { id: "claude-haiku-4-5-20251001", vision: true, prices: { inputPerM: 1, outputPerM: 5 } },
      ],
    });
    expect(haiku5Only45.ok).toBe(false);
    if (!haiku5Only45.ok) expect(haiku5Only45.reason).toBe("not_available");

    const haiku5Full = resolveJarvisModelByName("Haiku 5", {
      provider: "anthropic",
      currentModel: "claude-sonnet-4-6",
    });
    expect(haiku5Full.ok).toBe(true);
    if (haiku5Full.ok) expect(haiku5Full.candidate.id).toBe("claude-haiku-5-5");

    const qwen5 = resolveJarvisModelByName("Qwen 5", {
      provider: "openai-compatible",
      currentModel: "openai/gpt-4o",
      baseUrl: "https://openrouter.ai/api/v1",
      routeModels: [
        {
          id: "qwen/qwen2.5-vl-72b-instruct",
          vision: true,
          prices: { inputPerM: 0.4, outputPerM: 1.2 },
        },
      ],
    });
    expect(qwen5.ok).toBe(false);
    if (!qwen5.ok) expect(qwen5.reason).toBe("not_available");

    const qwen25 = resolveJarvisModelByName("Qwen 2.5", {
      provider: "openai-compatible",
      currentModel: "openai/gpt-4o",
      baseUrl: "https://openrouter.ai/api/v1",
      routeModels: [
        {
          id: "qwen/qwen2.5-vl-72b-instruct",
          vision: true,
          prices: { inputPerM: 0.4, outputPerM: 1.2 },
        },
      ],
    });
    expect(qwen25.ok).toBe(true);
    if (qwen25.ok) expect(qwen25.candidate.id).toBe("qwen/qwen2.5-vl-72b-instruct");
  });

  it("preserves local $0/$0 prices, warns when local prices are null, and handles space-separated Ollama cloud names", () => {
    const localZero = evaluateJarvisModelSpeedChange({
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:8080/v1",
      currentModel: "llava:latest",
      requestedModel: "qwen2.5vl:7b",
      routeModels: [{ id: "qwen2.5vl:7b", vision: true, prices: { inputPerM: 0, outputPerM: 0 } }],
    });
    expect(localZero.ok).toBe(true);
    if (localZero.ok) {
      expect(localZero.write?.body).toEqual({
        model: "qwen2.5vl:7b",
        prices: { inputPerM: 0, outputPerM: 0 },
      });
      expect(localZero.note).toMatch(/vision check/i);
      expect(localZero.note).not.toMatch(/Set token prices/i);
    }

    const ollamaNull = evaluateJarvisModelSpeedChange({
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      currentModel: "llava:latest",
      requestedModel: "qwen2.5vl:7b",
      routeModels: [{ id: "qwen2.5vl:7b", vision: true, prices: null }],
    });
    expect(ollamaNull.ok).toBe(true);
    if (ollamaNull.ok) {
      expect(ollamaNull.write?.body).toEqual({ model: "qwen2.5vl:7b" });
      expect(ollamaNull.note).toMatch(/\$0\/\$0/);
      expect(ollamaNull.note).toMatch(/vision check/i);
    }

    const ollamaSpacedCloud = resolveJarvisModelByName("qwen3-vl 235b cloud", {
      provider: "openai-compatible",
      currentModel: "qwen2.5vl:7b",
      baseUrl: "http://127.0.0.1:11434/v1",
      routeModels: [{ id: "qwen2.5vl:7b", vision: true, prices: null }],
    });
    expect(ollamaSpacedCloud.ok).toBe(false);
    if (!ollamaSpacedCloud.ok) expect(ollamaSpacedCloud.reason).toBe("excluded_model");

    const emptyBase = evaluateJarvisModelSpeedChange({
      provider: "openai-compatible",
      baseUrl: "",
      currentModel: "qwen2.5vl:7b",
      requestedModel: "qwen2.5vl:7b",
      routeModels: [{ id: "qwen2.5vl:7b", vision: true, prices: null }],
    });
    expect(emptyBase.ok).toBe(true);
    if (emptyBase.ok) expect(emptyBase.summary).toContain("your own server");
  });
});
