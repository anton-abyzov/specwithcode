/**
 * The ways Persi Jarvis reaches a model, as people know them. The saved settings name three
 * providers; an OpenAI-compatible server is told apart by its address alone, so OpenRouter and
 * Ollama need no settings of their own:
 *
 * - host `openrouter.ai`: OpenRouter;
 * - this Mac (`localhost`, `127.0.0.1`, `[::1]`) on port 11434: Ollama;
 * - any other address: a custom server, on this Mac or elsewhere.
 *
 * The two checks a person runs before choosing such a route are described here too: what is asked
 * and the fixed words that answer. A provider's own error text never passes.
 */
import {
  isAllowedBaseUrl,
  type LiveAgentConfig,
  type LiveAgentPrices,
  type LiveAgentVisionCheck,
} from "./protocol.ts";

export const LIVE_AGENT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** The numeric address: `localhost` may resolve to IPv6 first, where Ollama does not listen. */
export const LIVE_AGENT_OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1";
export const LIVE_AGENT_OPENROUTER_KEYS_URL = "https://openrouter.ai/keys";
export const LIVE_AGENT_OLLAMA_URL = "https://ollama.com";

export const LIVE_AGENT_ROUTE_IDS = [
  "openai",
  "codex-plan",
  "openrouter",
  "ollama",
  "custom",
] as const;
export type LiveAgentRouteId = (typeof LIVE_AGENT_ROUTE_IDS)[number];

export interface LiveAgentRoute {
  readonly id: LiveAgentRouteId;
  /** The official product name, or the host of a custom server. */
  readonly name: string;
  /** The company or host that receives pictures and words; null for a first hop on this Mac. */
  readonly recipient: string | null;
  readonly local: boolean;
  /**
   * `plan`: the ChatGPT plan's limits. `api`: OpenAI bills the key. `free-local`: the model runs on
   * this Mac. `provider-billed`: the server's owner bills each use.
   */
  readonly cost: "plan" | "api" | "free-local" | "provider-billed";
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const OLLAMA_PORT = "11434";

function addressOf(baseUrl: string): URL | null {
  try {
    return new URL(baseUrl);
  } catch {
    return null;
  }
}

/** Which route an OpenAI-compatible address is. An unreadable address is a custom server. */
export function compatibleRouteId(baseUrl: string): "openrouter" | "ollama" | "custom" {
  const url = addressOf(baseUrl);
  if (url === null) return "custom";
  if (url.protocol === "https:" && url.hostname === "openrouter.ai") return "openrouter";
  if (LOOPBACK.has(url.hostname) && url.port === OLLAMA_PORT) return "ollama";
  return "custom";
}

/** Whether the address is on this Mac. */
export function isLocalBaseUrl(baseUrl: string): boolean {
  const url = addressOf(baseUrl);
  return url !== null && LOOPBACK.has(url.hostname);
}

/** The route of a saved or drafted config, with who receives the screen and how it is paid. */
export function liveAgentRoute(
  config: Pick<LiveAgentConfig, "provider" | "baseUrl">,
): LiveAgentRoute {
  if (config.provider === "openai")
    return { id: "openai", name: "OpenAI", recipient: "OpenAI", local: false, cost: "api" };
  if (config.provider === "codex-plan")
    return {
      id: "codex-plan",
      name: "ChatGPT plan",
      recipient: "OpenAI",
      local: false,
      cost: "plan",
    };
  const id = compatibleRouteId(config.baseUrl);
  if (id === "openrouter")
    return {
      id,
      name: "OpenRouter",
      recipient: "OpenRouter",
      local: false,
      cost: "provider-billed",
    };
  if (id === "ollama")
    return { id, name: "Ollama", recipient: null, local: true, cost: "free-local" };
  const host = addressOf(config.baseUrl)?.hostname ?? "";
  return isLocalBaseUrl(config.baseUrl)
    ? { id, name: host, recipient: null, local: true, cost: "free-local" }
    : {
        id,
        name: host,
        recipient: host === "" ? null : host,
        local: false,
        cost: "provider-billed",
      };
}

// ---------------------------------------------------------------------------------------------
// The checks

export const LIVE_AGENT_ROUTE_CHECKS = ["connection", "vision"] as const;
export type LiveAgentRouteCheckKind = (typeof LIVE_AGENT_ROUTE_CHECKS)[number];

/**
 * What a check is run on: the values on the page, saved or not. `apiKey` is the key as typed; left
 * out, the server uses the saved key when it was saved for this same address, and no key otherwise.
 * `model` may be empty for a connection check that only reads the endpoint's models.
 */
export interface LiveAgentRouteCheckRequest {
  readonly check: LiveAgentRouteCheckKind;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string;
}

/** A model the endpoint lists. `vision` and `prices` only where the endpoint says so itself. */
export interface LiveAgentRouteModel {
  readonly id: string;
  /** Whether the endpoint says the model takes pictures; null when it does not say. */
  readonly vision: boolean | null;
  /** USD per million tokens, as the endpoint lists them; null when it lists none. */
  readonly prices: LiveAgentPrices | null;
}

export const LIVE_AGENT_CONNECTION_CODES = [
  /** The endpoint answered with its models, the key was accepted and the model is listed. */
  "ok",
  /** As `ok`, but no model was named: the list is all that was asked for. */
  "listed",
  /** The endpoint answered and the key was accepted, but it does not list this model. */
  "model_missing",
  /** The endpoint asks for a key and none was given. */
  "key_missing",
  /** The endpoint refused the key. */
  "key_rejected",
  /** Nothing answered at this address, or the address may not be used. */
  "unreachable",
  /** Something answered, but not with an OpenAI-compatible model list. */
  "not_compatible",
  "timeout",
] as const;
export type LiveAgentConnectionCode = (typeof LIVE_AGENT_CONNECTION_CODES)[number];

export const LIVE_AGENT_VISION_CODES = [
  /** The model answered with the number in the test picture. */
  "ok",
  /** The model answered, without the number: it did not read the picture. */
  "wrong_answer",
  /** The endpoint refused the request with the picture (400, 404, 415 or 422). */
  "rejected",
  /** The model declined or answered in a form the planner cannot use. */
  "bad_output",
  "key_missing",
  "key_rejected",
  "rate_limited",
  "unreachable",
  "timeout",
] as const;
export type LiveAgentVisionCode = (typeof LIVE_AGENT_VISION_CODES)[number];

/** The most models one answer carries. */
export const LIVE_AGENT_ROUTE_MODELS_MAX = 500;

export interface LiveAgentConnectionResult {
  readonly check: "connection";
  readonly code: LiveAgentConnectionCode;
  /** The endpoint's models, picture-capable ones first; empty when none were read. */
  readonly models: readonly LiveAgentRouteModel[];
}

export interface LiveAgentVisionResult {
  readonly check: "vision";
  readonly code: LiveAgentVisionCode;
  /** How long the answer took, in milliseconds. */
  readonly ms: number;
  /**
   * What the server now holds for this address and model: set after a pass or a failed reading,
   * unchanged (and left out) when the check could not be made.
   */
  readonly saved?: LiveAgentVisionCheck;
}

export type LiveAgentRouteCheckResult = LiveAgentConnectionResult | LiveAgentVisionResult;

/** A failed reading: the model was reached and did not read the picture. Other failures say nothing about it. */
export function visionCodeIsVerdict(code: LiveAgentVisionCode): boolean {
  return code === "ok" || code === "wrong_answer" || code === "rejected";
}

const MODEL = /^[A-Za-z0-9._:/@+-]{0,100}$/;
const API_KEY = /^[\x21-\x7e]{1,512}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));

export function parseRouteCheckRequest(value: unknown): LiveAgentRouteCheckRequest | null {
  if (!isRecord(value) || !onlyKeys(value, ["check", "baseUrl", "model", "apiKey"])) return null;
  const { check, baseUrl, model, apiKey } = value;
  if (check !== "connection" && check !== "vision") return null;
  if (typeof baseUrl !== "string" || !isAllowedBaseUrl(baseUrl)) return null;
  if (typeof model !== "string" || !MODEL.test(model)) return null;
  if (check === "vision" && model === "") return null;
  if (apiKey !== undefined && (typeof apiKey !== "string" || !API_KEY.test(apiKey))) return null;
  return { check, baseUrl, model, ...(apiKey === undefined ? {} : { apiKey }) };
}

const price = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000;

function parseRouteModel(value: unknown): LiveAgentRouteModel | null {
  if (!isRecord(value) || !onlyKeys(value, ["id", "vision", "prices"])) return null;
  const { id, vision, prices } = value;
  if (typeof id !== "string" || id === "" || !MODEL.test(id)) return null;
  if (vision !== null && typeof vision !== "boolean") return null;
  if (prices !== null) {
    if (!isRecord(prices) || !onlyKeys(prices, ["inputPerM", "outputPerM"])) return null;
    if (!price(prices.inputPerM) || !price(prices.outputPerM)) return null;
  }
  return value as unknown as LiveAgentRouteModel;
}

export function parseVisionCheck(value: unknown): LiveAgentVisionCheck | null {
  if (!isRecord(value) || !onlyKeys(value, ["baseUrl", "model", "ok", "atMs"])) return null;
  const { baseUrl, model, ok, atMs } = value;
  if (typeof baseUrl !== "string" || !isAllowedBaseUrl(baseUrl)) return null;
  if (typeof model !== "string" || model === "" || !MODEL.test(model)) return null;
  if (typeof ok !== "boolean") return null;
  if (typeof atMs !== "number" || !Number.isSafeInteger(atMs) || atMs < 0) return null;
  return value as unknown as LiveAgentVisionCheck;
}

export function parseRouteCheckResult(value: unknown): LiveAgentRouteCheckResult | null {
  if (!isRecord(value)) return null;
  if (value.check === "connection") {
    if (!onlyKeys(value, ["check", "code", "models"])) return null;
    if (!(LIVE_AGENT_CONNECTION_CODES as readonly unknown[]).includes(value.code)) return null;
    if (!Array.isArray(value.models) || value.models.length > LIVE_AGENT_ROUTE_MODELS_MAX)
      return null;
    if (!value.models.every((model) => parseRouteModel(model) !== null)) return null;
    return value as unknown as LiveAgentConnectionResult;
  }
  if (value.check === "vision") {
    if (!onlyKeys(value, ["check", "code", "ms", "saved"])) return null;
    if (!(LIVE_AGENT_VISION_CODES as readonly unknown[]).includes(value.code)) return null;
    if (typeof value.ms !== "number" || !Number.isFinite(value.ms) || value.ms < 0) return null;
    if (value.saved !== undefined && parseVisionCheck(value.saved) === null) return null;
    return value as unknown as LiveAgentVisionResult;
  }
  return null;
}

/**
 * The saved vision result that speaks for this address and model, or null: a result for another
 * address or model says nothing about this one.
 */
export function visionCheckFor(
  config: Pick<LiveAgentConfig, "provider" | "baseUrl" | "model" | "visionCheck">,
): LiveAgentVisionCheck | null {
  const saved = config.visionCheck;
  if (config.provider !== "openai-compatible" || saved === undefined || saved === null) return null;
  return saved.baseUrl === config.baseUrl && saved.model === config.model ? saved : null;
}
