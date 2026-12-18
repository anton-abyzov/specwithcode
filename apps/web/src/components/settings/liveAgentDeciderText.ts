import type {
  LiveAgentConfig,
  LiveAgentDecider,
} from "@specweave-studio/shared/liveAgent/protocol";

/**
 * Measured on December 17, 2026 on 71 written steps (server side, p50): Jev on OpenRouter 91 ms
 * (t101), OpenAI Decisions 189 ms, Same model on the fast preset 1385 ms with no more stops than
 * the built-in rules (t92). Jev ran at another time and load than the others. The settings page and
 * the setup window both say it.
 */
export const DECIDER_MEASURED =
  "By measurement, Jev on OpenRouter takes about 0.1 s per checked step and OpenAI Decisions about 0.2 s, while Same model on a fast model adds about 1.4 s and stops no more than the built-in rules.";

/**
 * t101: Jev on OpenRouter stopped 32 of 33 risky test steps (OpenAI Decisions 30) and made a few
 * more needless stops on new ordinary steps. Shown where Jev is the best check within reach.
 */
export const JEV_SUGGESTED =
  "Suggested here: Jev on OpenRouter. In testing it took about 0.1 s per checked step and stopped 32 of 33 risky test steps, with a few more needless confirmations than OpenAI Decisions.";

/** The Jev settings the suggestion reads: where it runs, whether a key is saved, its model. */
export interface JevSettings {
  readonly provider: string;
  readonly apiKey: string;
  readonly model: string;
}

/**
 * Whether to suggest Jev: an OpenRouter key is saved for Jev with its default model, and there is
 * no OpenAI key for OpenAI Decisions (the ChatGPT plan or your own server, with no key for checks).
 * Only a suggestion: a saved check is never changed, and OpenAI Decisions stays the default with an
 * OpenAI key.
 */
export function suggestsJev(
  config: Pick<LiveAgentConfig, "provider" | "decider" | "hasDecisionsKey">,
  jev: JevSettings,
): boolean {
  return (
    config.provider !== "openai" &&
    config.hasDecisionsKey !== true &&
    config.decider !== "jev" &&
    jev.provider === "openrouter" &&
    jev.apiKey.length > 0 &&
    jev.model.trim() === ""
  );
}

/**
 * Why OpenAI Decisions asks for a key beside a planner that has none: it is OpenAI's separate
 * Decisions API (POST /v1/decisions), which takes only an OpenAI API key and bills that API
 * account. A ChatGPT plan sign-in cannot pay for it.
 */
export function decisionsOwnKey(config: Pick<LiveAgentConfig, "provider">): string {
  return config.provider === "codex-plan"
    ? "OpenAI Decisions is a separate OpenAI API. It needs its own API key and bills your API account, not your ChatGPT plan."
    : "OpenAI Decisions is a separate OpenAI API. It needs its own API key and bills your API account.";
}

/** Whether OpenAI Decisions would need a key of its own: the planner holds no OpenAI key. */
export function decisionsNeedsOwnKey(
  config: Pick<LiveAgentConfig, "provider" | "hasKey" | "hasDecisionsKey">,
): boolean {
  return config.hasDecisionsKey !== true && !(config.provider === "openai" && config.hasKey);
}

/**
 * The check order a setup shows. Beside a planner with no OpenAI key of its own (the ChatGPT plan,
 * a compatible or local server), the checks that need no key come first. A saved choice is never
 * changed by the order.
 */
export function deciderOrder(
  config: Pick<LiveAgentConfig, "provider">,
): readonly LiveAgentDecider[] {
  return config.provider === "openai"
    ? ["openai-decisions", "jev", "planner", "off"]
    : ["planner", "off", "jev", "openai-decisions"];
}
