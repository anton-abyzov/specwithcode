/**
 * The ways Persi Jarvis reaches a model, as people know them. The saved settings name three
 * providers; an OpenAI-compatible server is told apart by its address alone, so OpenRouter and
 * Ollama need no settings of their own:
 *
 * - host `openrouter.ai`: OpenRouter;
 * - this Mac (`localhost`, `127.0.0.1`, `[::1]`) on port 11434: Ollama;
 * - any other address: a custom server, on this Mac or elsewhere.
 */
import type { LiveAgentConfig } from "./protocol.ts";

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
