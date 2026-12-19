/**
 * Deterministic model-by-name and speed-tier selection contract for Persi Jarvis.
 *
 * Keeps Persi Jarvis screen-action planning strictly separated from:
 * - Speech and voice backends (Apple Speech, Parakeet local speech, OpenAI Speech, GPT-Live 1.1/1.2)
 * - Cross-provider billing routes (never silently switches between ChatGPT plan, OpenAI API, Claude API, or compatible endpoints)
 * - Models excluded from ChatGPT plan screen planning (for example GPT-6 Luna, which failed accuracy testing)
 *
 * Returns either the exact server write contract (PUT /api/desktop/live-agent/plan-choice or
 * PUT /api/desktop/live-agent/config) or an honest refusal listing what is actually available.
 */
import {
  LIVE_AGENT_ANTHROPIC_MODELS,
  anthropicPrices,
  compatibleRouteId,
  isLocalBaseUrl,
  isOllamaCloudModel,
  liveAgentRoute,
  type LiveAgentRouteId,
  type LiveAgentRouteModel,
} from "./modelRoutes.ts";
import {
  LIVE_AGENT_PLAN_CHOICE_ROUTE,
  LIVE_AGENT_PLAN_DEFAULT_TIER,
  LIVE_AGENT_PLAN_TIER_TEXT,
  planModelLeftOut,
  planTierRuns,
  type LiveAgentPlanChoice,
  type LiveAgentPlanModel,
  type LiveAgentPlanTier,
} from "./planStatus.ts";
import {
  LIVE_AGENT_ROUTES,
  LIVE_AGENT_VISION_MODELS,
  type LiveAgentPrices,
  type LiveAgentProvider,
} from "./protocol.ts";

const LIVE_AGENT_NAME = "Persi Jarvis";

export type JarvisSpeedTier = LiveAgentPlanTier;

export interface JarvisModelCandidate {
  readonly id: string;
  readonly label: string;
  readonly faster: boolean;
  readonly ultrafast: boolean;
  readonly prices: LiveAgentPrices | null;
}

export interface JarvisModelSelectionContext {
  readonly provider: LiveAgentProvider;
  readonly baseUrl?: string;
  readonly currentModel: string;
  /** Current saved plan speed tier; only applies when `provider === "codex-plan"`. */
  readonly currentTier?: LiveAgentPlanTier;
  /** Models reported by `GET /api/desktop/live-agent/plan` when `provider === "codex-plan"`. */
  readonly planModels?: readonly LiveAgentPlanModel[];
  /** Optional account-discovered OpenAI model ids from `POST /api/desktop/live-agent/vision-models`. */
  readonly discoveredOpenAiModels?: readonly string[];
  /** Optional route-checked models from `POST /api/desktop/live-agent/route-check`. */
  readonly routeModels?: readonly LiveAgentRouteModel[];
}

export type JarvisModelRefusalReason =
  | "empty"
  | "speech_model_not_planner"
  | "wrong_billing_route"
  | "excluded_model"
  | "ambiguous"
  | "not_available";

export type JarvisModelResolution =
  | { readonly ok: true; readonly candidate: JarvisModelCandidate }
  | {
      readonly ok: false;
      readonly reason: JarvisModelRefusalReason;
      readonly message: string;
      readonly matches?: readonly string[];
      readonly available?: readonly string[];
      readonly requestedProvider?: LiveAgentRouteId;
    };

export type JarvisModelSpeedWrite =
  | {
      readonly route: "plan-choice";
      readonly method: "PUT";
      readonly path: typeof LIVE_AGENT_PLAN_CHOICE_ROUTE;
      readonly body: LiveAgentPlanChoice;
    }
  | {
      readonly route: "config";
      readonly method: "PUT";
      readonly path: typeof LIVE_AGENT_ROUTES.config;
      readonly body: { readonly model: string; readonly prices?: LiveAgentPrices };
    };

export type JarvisModelSpeedRefusalReason =
  | JarvisModelRefusalReason
  | "invalid_speed"
  | "plan_unchecked"
  | "speed_unsupported_on_route"
  | "unavailable_speed";

export type JarvisModelSpeedDecision =
  | {
      readonly ok: true;
      readonly changed: boolean;
      readonly model: string;
      readonly label: string;
      readonly tier: LiveAgentPlanTier;
      readonly effectiveTier: LiveAgentPlanTier;
      /**
       * True when the server will bump config version, revoke active grants and require fresh
       * consent (any model change on any route). Tier-only changes on `codex-plan` keep consent.
       */
      readonly requiresConsent: boolean;
      readonly write: JarvisModelSpeedWrite | null;
      readonly summary: string;
      readonly note?: string;
    }
  | {
      readonly ok: false;
      readonly reason: JarvisModelSpeedRefusalReason;
      readonly message: string;
      readonly availableSpeeds?: readonly LiveAgentPlanTier[];
      readonly ultrafastModels?: readonly string[];
      readonly matches?: readonly string[];
      readonly availableModels?: readonly string[];
    };

const SPEED_PHRASES: Readonly<Record<string, JarvisSpeedTier>> = {
  ultrafast: "ultrafast",
  "ultra fast": "ultrafast",
  ultra: "ultrafast",
  "ultrafast mode": "ultrafast",
  "ultra fast mode": "ultrafast",
  "ultrafast speed": "ultrafast",
  "ultra fast speed": "ultrafast",
  faster: "faster",
  fast: "faster",
  priority: "faster",
  "fast mode": "faster",
  "faster mode": "faster",
  "fast speed": "faster",
  "faster speed": "faster",
  "priority mode": "faster",
  "priority speed": "faster",
  standard: "standard",
  normal: "standard",
  default: "standard",
  regular: "standard",
  "standard speed": "standard",
  "normal speed": "standard",
  "default speed": "standard",
  "standard mode": "standard",
  "normal mode": "standard",
};

/** Parses a spoken or typed speed request into a canonical speed tier, or null. */
export function parseJarvisSpeed(phrase: string): JarvisSpeedTier | null {
  const normalized = phrase
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return SPEED_PHRASES[normalized] ?? null;
}

const SPEECH_MODEL_PATTERN =
  /\b(gpt[\s._-]*live(?:\b|[\s._-]*1(?:\.[12])?)|gpt[\s._-]*4o[\s._-]*(?:mini[\s._-]*)?(?:transcribe|tts)|transcribe|tts|whisper|apple[\s._-]*speech|on[\s._-]*device[\s._-]*speech|openai[\s._-]*speech|local[\s._-]*speech|parakeet(?:[\s._-]*v\d+)?|realtime)\b/i;

const CLAUDE_FAMILY_PATTERN = /\b(claude|sonnet|opus|haiku|fable|anthropic)\b/i;
const OPENAI_FAMILY_PATTERN = /\b(gpt|terra|luna|astra|sol|openai|chatgpt)\b/i;

/** Canonical short-name preferences within the active route's available candidates. */
const PREFERRED_ALIASES: Readonly<Record<string, string>> = {
  luna: "gpt-6-luna",
  terra: "gpt-6.1-terra",
  astra: "gpt-6.3-astra",
  sonnet: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
  haiku: "claude-haiku-5-5",
  fable: "claude-fable-5-2",
};

const PREFIX_NOISE = new Set(["gpt", "claude", "openai", "anthropic", "model"]);

function normalizeKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeParts(text: string): readonly string[] {
  return text.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
}

function meaningfulTokens(tokens: readonly string[]): readonly string[] {
  const filtered = tokens.filter((token) => !PREFIX_NOISE.has(token));
  return filtered.length > 0 ? filtered : tokens;
}

function sameTokenSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((token, index) => token === b[index]);
}

function isDigits(token: string): boolean {
  return /^\d+$/.test(token);
}

/**
 * Checks whether `hay` contains every token in `needle` with at least the same multiplicity
 * and preserves contiguous numeric runs anchored at a numeric-run start (so "5 5" or "5.5"
 * matches 5.5 without matching a lone 5, "1.5" never matches "5.1", and minor version digits
 * like ".3" in "6.3" or "-5" in "4-5" never match standalone major queries like "GPT-3" or "Haiku 5").
 */
function matchesTokens(hay: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0) return false;
  const counts = new Map<string, number>();
  for (const token of hay) counts.set(token, (counts.get(token) ?? 0) + 1);
  for (const token of needle) {
    const remaining = counts.get(token) ?? 0;
    if (remaining <= 0) return false;
    counts.set(token, remaining - 1);
  }
  const usedNumericIndices = new Set<number>();
  for (let i = 0; i < needle.length;) {
    if (!isDigits(needle[i]!)) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < needle.length && isDigits(needle[j]!)) j += 1;
    const runLen = j - i;
    let matchedStart = -1;
    for (let start = 0; start <= hay.length - runLen; start += 1) {
      if (start > 0 && isDigits(hay[start - 1]!)) continue;
      let allEqual = true;
      for (let k = 0; k < runLen; k += 1) {
        if (usedNumericIndices.has(start + k) || hay[start + k] !== needle[i + k]) {
          allEqual = false;
          break;
        }
      }
      if (allEqual) {
        matchedStart = start;
        break;
      }
    }
    if (matchedStart < 0) return false;
    for (let k = 0; k < runLen; k += 1) usedNumericIndices.add(matchedStart + k);
    i = j;
  }
  return true;
}

function hasValidPrices(
  prices: LiveAgentPrices | null,
  allowZero: boolean,
): prices is LiveAgentPrices {
  if (prices === null) return false;
  if (!Number.isFinite(prices.inputPerM) || !Number.isFinite(prices.outputPerM)) return false;
  return allowZero
    ? prices.inputPerM >= 0 && prices.outputPerM >= 0
    : prices.inputPerM > 0 && prices.outputPerM > 0;
}

function candidatesFor(context: JarvisModelSelectionContext): readonly JarvisModelCandidate[] {
  if (context.provider === "codex-plan") {
    return (context.planModels ?? [])
      .filter((model) => !planModelLeftOut(model.id))
      .map((model) => ({
        id: model.id,
        label: model.label,
        faster: model.faster,
        ultrafast: model.ultrafast,
        prices: null,
      }));
  }
  if (context.provider === "openai") {
    const allowed =
      context.discoveredOpenAiModels !== undefined ? new Set(context.discoveredOpenAiModels) : null;
    return LIVE_AGENT_VISION_MODELS.filter(
      (model) => !model.retired && (allowed === null || allowed.has(model.value)),
    ).map((model) => ({
      id: model.value,
      label: model.label,
      faster: false,
      ultrafast: false,
      prices: model.prices,
    }));
  }
  if (context.provider === "anthropic") {
    const allowed =
      context.routeModels !== undefined
        ? new Set(
            context.routeModels
              .filter((model) => anthropicPrices(model.id) !== null)
              .map((model) => model.id),
          )
        : null;
    return LIVE_AGENT_ANTHROPIC_MODELS.filter(
      (model) => allowed === null || allowed.has(model.value),
    ).map((model) => ({
      id: model.value,
      label: model.label,
      faster: false,
      ultrafast: false,
      prices: model.prices,
    }));
  }
  const isOllama = compatibleRouteId(context.baseUrl ?? "") === "ollama";
  return (context.routeModels ?? [])
    .filter((model) => model.vision !== false && !(isOllama && isOllamaCloudModel(model.id)))
    .map((model) => ({
      id: model.id,
      label: model.id,
      faster: false,
      ultrafast: false,
      prices: model.prices,
    }));
}

function formatList(items: readonly string[]): string {
  if (items.length === 0) return "none";
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function speedLabels(speeds: readonly LiveAgentPlanTier[]): string {
  return formatList(speeds.map((tier) => LIVE_AGENT_PLAN_TIER_TEXT[tier].label));
}

function routeLabel(context: Pick<JarvisModelSelectionContext, "provider" | "baseUrl">): string {
  const route = liveAgentRoute({
    provider: context.provider,
    baseUrl: context.baseUrl ?? "",
  });
  return route.id === "openai"
    ? "OpenAI API key"
    : route.id === "anthropic"
      ? "Claude API key"
      : route.name || "your own server";
}

/**
 * Resolves a spoken or typed model name strictly within the active billing route.
 * Never silently crosses billing routes or substitutes a speech model for the action planner.
 */
export function resolveJarvisModelByName(
  phrase: string,
  context: JarvisModelSelectionContext,
): JarvisModelResolution {
  const trimmed = phrase.trim();
  if (trimmed === "") {
    return { ok: false, reason: "empty", message: "Name a model to switch to." };
  }

  if (SPEECH_MODEL_PATTERN.test(trimmed)) {
    return {
      ok: false,
      reason: "speech_model_not_planner",
      message: `Voice and speech models are set separately from ${LIVE_AGENT_NAME}'s screen-action model. Change speech in Settings > ${LIVE_AGENT_NAME}.`,
    };
  }

  const currentRoute = routeLabel(context);
  if (
    (context.provider === "codex-plan" || context.provider === "openai") &&
    CLAUDE_FAMILY_PATTERN.test(trimmed)
  ) {
    return {
      ok: false,
      reason: "wrong_billing_route",
      requestedProvider: "anthropic",
      message: `${LIVE_AGENT_NAME} is using ${currentRoute}. Switching to Claude changes billing to an Anthropic API key, so change the provider in Settings > ${LIVE_AGENT_NAME}.`,
    };
  }
  if (context.provider === "anthropic" && OPENAI_FAMILY_PATTERN.test(trimmed)) {
    return {
      ok: false,
      reason: "wrong_billing_route",
      requestedProvider: "openai",
      message: `${LIVE_AGENT_NAME} is using ${currentRoute}. Switching to an OpenAI model changes billing, so change the provider in Settings > ${LIVE_AGENT_NAME}.`,
    };
  }

  const candidates = candidatesFor(context);
  const availableIds = candidates.map((candidate) => candidate.id);
  const availableLabels = candidates.map((candidate) => candidate.label);

  if (
    context.provider === "codex-plan" &&
    (/\bluna\b/i.test(trimmed) || planModelLeftOut(trimmed.toLowerCase().replace(/\s+/g, "-")))
  ) {
    const excludedName = /\bluna\b/i.test(trimmed) ? "GPT-6 Luna" : trimmed;
    const suffix =
      availableLabels.length > 0 ? ` Available models: ${formatList(availableLabels)}.` : "";
    return {
      ok: false,
      reason: "excluded_model",
      available: availableIds,
      message: `${excludedName} is not available for screen planning on your ChatGPT plan because it failed accuracy testing (3 of 12).${suffix}`,
    };
  }

  if (
    context.provider === "openai-compatible" &&
    compatibleRouteId(context.baseUrl ?? "") === "ollama" &&
    (isOllamaCloudModel(trimmed) || /(?:^|[\s:/-])cloud$/i.test(trimmed))
  ) {
    const suffix =
      availableLabels.length > 0 ? ` Available models: ${formatList(availableLabels)}.` : "";
    return {
      ok: false,
      reason: "excluded_model",
      available: availableIds,
      message: `"${trimmed}" forwards requests to Ollama Cloud and cannot run under local Ollama consent.${suffix}`,
    };
  }

  const queryKey = normalizeKey(trimmed);
  const exactId = candidates.find((candidate) => normalizeKey(candidate.id) === queryKey);
  if (exactId !== undefined) return { ok: true, candidate: exactId };

  const exactLabel = candidates.find((candidate) => normalizeKey(candidate.label) === queryKey);
  if (exactLabel !== undefined) return { ok: true, candidate: exactLabel };

  const preferredId = PREFERRED_ALIASES[queryKey];
  if (preferredId !== undefined) {
    const preferred = candidates.find((candidate) => candidate.id === preferredId);
    if (preferred !== undefined) return { ok: true, candidate: preferred };
  }

  const rawTokens = tokenizeParts(trimmed);
  const queryTokens = meaningfulTokens(rawTokens);

  if (queryTokens.length === 1) {
    const singlePreferred = PREFERRED_ALIASES[queryTokens[0]!];
    if (singlePreferred !== undefined) {
      const preferred = candidates.find((candidate) => candidate.id === singlePreferred);
      if (preferred !== undefined) return { ok: true, candidate: preferred };
    }
  }

  const exactMeaningful = candidates.filter(
    (candidate) =>
      sameTokenSequence(meaningfulTokens(tokenizeParts(candidate.label)), queryTokens) ||
      sameTokenSequence(meaningfulTokens(tokenizeParts(candidate.id)), queryTokens),
  );
  if (exactMeaningful.length === 1) return { ok: true, candidate: exactMeaningful[0]! };
  if (exactMeaningful.length > 1) {
    return {
      ok: false,
      reason: "ambiguous",
      matches: exactMeaningful.map((candidate) => candidate.id),
      message: `"${trimmed}" matches multiple models on ${currentRoute}: ${formatList(exactMeaningful.map((candidate) => candidate.label))}. Say the exact version.`,
    };
  }

  const labelMatched = candidates.filter((candidate) =>
    matchesTokens(tokenizeParts(candidate.label), queryTokens),
  );
  const matched =
    labelMatched.length > 0
      ? labelMatched
      : candidates.filter((candidate) => matchesTokens(tokenizeParts(candidate.id), queryTokens));

  if (matched.length === 1) return { ok: true, candidate: matched[0]! };
  if (matched.length > 1) {
    return {
      ok: false,
      reason: "ambiguous",
      matches: matched.map((candidate) => candidate.id),
      message: `"${trimmed}" matches multiple models on ${currentRoute}: ${formatList(matched.map((candidate) => candidate.label))}. Say the exact version.`,
    };
  }

  const suffix =
    availableLabels.length > 0 ? ` Available models: ${formatList(availableLabels)}.` : "";
  return {
    ok: false,
    reason: "not_available",
    available: availableIds,
    message: `"${trimmed}" is not available on ${currentRoute}.${suffix}`,
  };
}

/**
 * Evaluates a model and/or speed change request and returns either the exact server write contract
 * or an honest refusal naming what is actually available on the active billing route.
 */
export function evaluateJarvisModelSpeedChange(
  input: JarvisModelSelectionContext & {
    readonly requestedModel?: string | null;
    readonly requestedSpeed?: JarvisSpeedTier | string | null;
  },
): JarvisModelSpeedDecision {
  const modelPhrase = input.requestedModel?.trim() ?? "";
  const hasModelRequest = modelPhrase !== "";
  const hasSpeedRequest =
    input.requestedSpeed !== undefined &&
    input.requestedSpeed !== null &&
    String(input.requestedSpeed).trim() !== "";

  if (!hasModelRequest && !hasSpeedRequest) {
    return {
      ok: false,
      reason: "empty",
      message: "Say a model name or speed (Standard, Faster, or Ultrafast).",
    };
  }

  let requestedTier: JarvisSpeedTier | null = null;
  if (hasSpeedRequest) {
    requestedTier = parseJarvisSpeed(String(input.requestedSpeed));
    if (requestedTier === null) {
      return {
        ok: false,
        reason: "invalid_speed",
        message: `"${String(input.requestedSpeed).trim()}" is not a recognized speed. Choose Standard, Faster, or Ultrafast.`,
      };
    }
  }

  const candidates = candidatesFor(input);
  let target: JarvisModelCandidate;
  if (hasModelRequest) {
    const resolved = resolveJarvisModelByName(modelPhrase, input);
    if (!resolved.ok) {
      return {
        ok: false,
        reason: resolved.reason,
        message: resolved.message,
        ...(resolved.matches ? { matches: resolved.matches } : {}),
        ...(resolved.available ? { availableModels: resolved.available } : {}),
      };
    }
    target = resolved.candidate;
  } else {
    const existing = candidates.find((candidate) => candidate.id === input.currentModel);
    if (input.provider === "codex-plan" && existing === undefined) {
      const planUnchecked = !input.planModels || input.planModels.length === 0;
      const availableLabels = candidates.map((candidate) => candidate.label);
      const suffix =
        availableLabels.length > 0 ? ` Available models: ${formatList(availableLabels)}.` : "";
      return {
        ok: false,
        reason: planUnchecked ? "plan_unchecked" : "not_available",
        availableModels: candidates.map((candidate) => candidate.id),
        message: planUnchecked
          ? `Check your ChatGPT plan in Settings > ${LIVE_AGENT_NAME} first so Persi knows which speeds ${input.currentModel || "your current model"} supports.`
          : `${input.currentModel} is not listed on your current ChatGPT plan check, so Persi cannot verify its speed options.${suffix}`,
      };
    }
    const knownVision = LIVE_AGENT_VISION_MODELS.find((m) => m.value === input.currentModel);
    const knownClaude = LIVE_AGENT_ANTHROPIC_MODELS.find((m) => m.value === input.currentModel);
    target = existing ?? {
      id: input.currentModel,
      label: knownVision?.label ?? knownClaude?.label ?? input.currentModel,
      faster: false,
      ultrafast: false,
      prices: knownVision?.prices ?? knownClaude?.prices ?? null,
    };
  }

  const currentRoute = routeLabel(input);
  const modelChanged = target.id !== input.currentModel;

  if (input.provider !== "codex-plan") {
    if (requestedTier !== null && requestedTier !== "standard") {
      const extra =
        requestedTier === "ultrafast"
          ? " Ultrafast is only available on eligible ChatGPT Pro plans through Codex, and Persi never switches billing routes automatically."
          : " Persi Jarvis runs API routes at Standard speed so your dollar cap stays predictable.";
      return {
        ok: false,
        reason: "speed_unsupported_on_route",
        availableSpeeds: ["standard"],
        message: `${LIVE_AGENT_PLAN_TIER_TEXT[requestedTier].label} speed is not available on ${currentRoute}.${extra}`,
      };
    }

    if (!modelChanged) {
      return {
        ok: true,
        changed: false,
        model: target.id,
        label: target.label,
        tier: "standard",
        effectiveTier: "standard",
        requiresConsent: false,
        write: null,
        summary: `Already using ${target.label} at Standard speed on ${currentRoute}.`,
      };
    }

    const localCompatible =
      input.provider === "openai-compatible" && isLocalBaseUrl(input.baseUrl ?? "");
    const compatiblePrices = hasValidPrices(target.prices, localCompatible) ? target.prices : null;
    const body: { readonly model: string; readonly prices?: LiveAgentPrices } =
      input.provider === "anthropic"
        ? { model: target.id }
        : input.provider === "openai"
          ? target.prices !== null
            ? { model: target.id, prices: target.prices }
            : { model: target.id }
          : compatiblePrices !== null
            ? { model: target.id, prices: compatiblePrices }
            : { model: target.id };

    const note =
      input.provider === "openai-compatible"
        ? compatiblePrices === null
          ? localCompatible
            ? `Set token prices ($0/$0 for a free local server) and pass the vision check in Settings > ${LIVE_AGENT_NAME} before running this model.`
            : `Set positive token prices and pass the vision check in Settings > ${LIVE_AGENT_NAME} before running this model.`
          : `Changing the model clears its saved vision check; pass the vision check in Settings > ${LIVE_AGENT_NAME} before running.`
        : undefined;

    return {
      ok: true,
      changed: true,
      model: target.id,
      label: target.label,
      tier: "standard",
      effectiveTier: "standard",
      requiresConsent: true,
      write: {
        route: "config",
        method: "PUT",
        path: LIVE_AGENT_ROUTES.config,
        body,
      },
      summary: `Switched ${LIVE_AGENT_NAME} to ${target.label} on ${currentRoute}. Confirm screen sharing before the next run.`,
      ...(note ? { note } : {}),
    };
  }

  // ChatGPT plan (`codex-plan`) speed and model evaluation
  const availableSpeeds: LiveAgentPlanTier[] = [
    "standard",
    ...(target.faster ? (["faster"] as const) : []),
    ...(target.ultrafast ? (["ultrafast"] as const) : []),
  ];
  const ultrafastModels = candidates.filter((candidate) => candidate.ultrafast);

  if (requestedTier === "ultrafast" && !target.ultrafast) {
    const ultraNote =
      ultrafastModels.length > 0
        ? ` Models with Ultrafast on your plan: ${formatList(ultrafastModels.map((m) => m.label))}.`
        : " No model on your current ChatGPT plan offers Ultrafast (Ultrafast requires ChatGPT Pro 200 or Pro 500).";
    return {
      ok: false,
      reason: "unavailable_speed",
      availableSpeeds,
      ultrafastModels: ultrafastModels.map((model) => model.id),
      message: `${target.label} does not offer Ultrafast on your ChatGPT plan (it supports ${speedLabels(availableSpeeds)}).${ultraNote}`,
    };
  }

  if (requestedTier === "faster" && !target.faster) {
    return {
      ok: false,
      reason: "unavailable_speed",
      availableSpeeds,
      message: `${target.label} does not offer Faster on your ChatGPT plan (it supports ${speedLabels(availableSpeeds)}).`,
    };
  }

  const savedTier = input.currentTier ?? LIVE_AGENT_PLAN_DEFAULT_TIER;
  const targetTier = requestedTier ?? savedTier;
  const effectiveTier = planTierRuns(targetTier, target);
  const tierChanged = requestedTier !== null && targetTier !== savedTier;

  if (!modelChanged && !tierChanged) {
    const stepNote =
      effectiveTier !== targetTier
        ? ` Your saved speed is ${LIVE_AGENT_PLAN_TIER_TEXT[targetTier].label}, which steps down to ${LIVE_AGENT_PLAN_TIER_TEXT[effectiveTier].label} on ${target.label}.`
        : "";
    return {
      ok: true,
      changed: false,
      model: target.id,
      label: target.label,
      tier: targetTier,
      effectiveTier,
      requiresConsent: false,
      write: null,
      summary: `Already using ${target.label} at ${LIVE_AGENT_PLAN_TIER_TEXT[effectiveTier].label} speed on your ChatGPT plan.${stepNote}`,
      ...(stepNote ? { note: stepNote.trim() } : {}),
    };
  }

  const choice: LiveAgentPlanChoice = {
    ...(modelChanged ? { model: target.id } : {}),
    ...(tierChanged ? { tier: targetTier } : {}),
  };

  const stepDownNote =
    effectiveTier !== targetTier
      ? `Saved speed ${LIVE_AGENT_PLAN_TIER_TEXT[targetTier].label} steps down to ${LIVE_AGENT_PLAN_TIER_TEXT[effectiveTier].label} on ${target.label}.`
      : undefined;

  const summary = modelChanged
    ? `Switched ${LIVE_AGENT_NAME} to ${target.label} at ${LIVE_AGENT_PLAN_TIER_TEXT[effectiveTier].label} speed on your ChatGPT plan. Confirm screen sharing before the next run.`
    : `Set ${LIVE_AGENT_NAME} speed to ${LIVE_AGENT_PLAN_TIER_TEXT[effectiveTier].label} on ${target.label} for the next turn.`;

  return {
    ok: true,
    changed: true,
    model: target.id,
    label: target.label,
    tier: targetTier,
    effectiveTier,
    requiresConsent: modelChanged,
    write: {
      route: "plan-choice",
      method: "PUT",
      path: LIVE_AGENT_PLAN_CHOICE_ROUTE,
      body: choice,
    },
    summary,
    ...(stepDownNote ? { note: stepDownNote } : {}),
  };
}
