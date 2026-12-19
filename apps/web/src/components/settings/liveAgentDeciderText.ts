import {
  LIVE_AGENT_VISION_MODELS,
  OPENAI_DECISIONS_MODEL,
  type LiveAgentConfig,
  type LiveAgentDecider,
  type LiveAgentProvider,
} from "@specweave-studio/shared/liveAgent/protocol";

/** A model's name for people: the preset's label, or the id a custom server or plan uses. */
export function friendlyModel(id: string): string {
  const claude = /^claude-(haiku|sonnet|opus|fable)-(\d+)(?:-(\d))?(?:-\d{8})?$/.exec(id);
  if (claude) {
    const family = claude[1]!;
    return (
      "Claude " +
      family.charAt(0).toUpperCase() +
      family.slice(1) +
      " " +
      claude[2] +
      (claude[3] ? "." + claude[3] : "")
    );
  }
  if (id === OPENAI_DECISIONS_MODEL) return DECISIONS_MODEL_LABEL;
  return LIVE_AGENT_VISION_MODELS.find((preset) => preset.value === id)?.label ?? id;
}

/** A saved Claude name alone does not mean this Mac can still authenticate it. */
export function claudeModelLabel(
  config: Pick<LiveAgentConfig, "model" | "hasKey">,
  tx: (text: string, values?: Record<string, string>) => string,
): string {
  if (!config.model) return tx("Not chosen yet");
  const model = friendlyModel(config.model);
  return config.hasKey
    ? tx("{model} with your Anthropic key", { model })
    : tx("{model}, no Anthropic key saved", { model });
}

/**
 * The names the setup window, Settings and the sidebar menu share. The model (the planner) sees
 * the screen and picks every step. The safety check never picks a step: it rates one planned
 * click, typing, key press, drag or drawing for risk (`LiveAgentDecider`, "only risk is asked,
 * never intent"), and a rating of 0.6 or more turns the step into a question to you. A check that
 * is late, fails or has no key also asks you, so a missing check never lets a step through.
 */
export const MODEL_ROLE = "Sees your screen and picks each step.";
export const SAFETY_CHECK_ROLE =
  "Rates each click, typing or key press for risk before it runs. Built-in rules always run; a risky step asks you first. The model still picks each step.";

/** The same two roles in a few words, beside each current value. */
export const MODEL_ROLE_SHORT = "Picks each step";
export const SAFETY_CHECK_ROLE_SHORT = "Rates each step for risk";
/** The safety check page's own line: short enough to stay on one line in the setup window. */
export const SAFETY_CHECK_PAGE_LINE =
  "Rates each step for risk before it runs. Built-in rules always run; a risky step asks you first.";

export const DECIDER_LABELS: Readonly<Record<LiveAgentDecider, string>> = {
  "openai-decisions": "OpenAI Decisions",
  jev: "Jev",
  planner: "Same model",
  off: "Built-in rules only",
};
/** The usual check order. On the ChatGPT plan `deciderOrder` puts the checks that need no key first. */
export const DECIDER_ORDER: readonly LiveAgentDecider[] = [
  "openai-decisions",
  "jev",
  "planner",
  "off",
];
const PLAN_DECIDER_ORDER: readonly LiveAgentDecider[] = [
  "planner",
  "off",
  "jev",
  "openai-decisions",
];
/** The one model OpenAI's Decisions API accepts (`OPENAI_DECISIONS_MODEL`, `gpt-6-luna`). */
export const DECISIONS_MODEL_LABEL = "GPT-6 Luna";

/** "OpenAI Decisions (GPT-6 Luna)": the provider's product name with the model it runs. */
export function deciderTitle(decider: LiveAgentDecider, tx: (text: string) => string): string {
  return decider === "openai-decisions"
    ? `${tx(DECIDER_LABELS[decider])} (${DECISIONS_MODEL_LABEL})`
    : tx(DECIDER_LABELS[decider]);
}

/**
 * What each check does with your steps, who gets them, who pays and whether it needs a key, in
 * one or two lines. `model` is the planner's name, for Same model. `needsOwnKey` is true when
 * OpenAI Decisions has no OpenAI API key to use (`decisionsNeedsOwnKey`). OpenAI Decisions is a
 * separate OpenAI API that takes only an API key, so on the ChatGPT plan it bills that API
 * account, never the plan.
 */
export function deciderNote(
  decider: LiveAgentDecider,
  planner: {
    readonly provider: LiveAgentProvider;
    readonly model: string;
    readonly needsOwnKey?: boolean;
  },
  tx: (text: string, values?: Record<string, string>) => string,
): string {
  const plan = planner.provider === "codex-plan";
  // With an OpenAI key planner the key pays for every check, so none is called keyless there.
  const keyless = planner.provider !== "openai";
  switch (decider) {
    case "openai-decisions":
      return plan
        ? planner.needsOwnKey
          ? tx(
              "OpenAI’s Decisions API rates each step on {model}. Needs its own OpenAI API key and bills that API account, not your ChatGPT plan.",
              { model: DECISIONS_MODEL_LABEL },
            )
          : tx(
              "OpenAI’s Decisions API rates each step on {model}. Billed to your OpenAI API account, not your ChatGPT plan.",
              { model: DECISIONS_MODEL_LABEL },
            )
        : keyless && planner.needsOwnKey
          ? tx("OpenAI’s Decisions API rates each step on {model}. Needs its own OpenAI API key.", {
              model: DECISIONS_MODEL_LABEL,
            })
          : tx("OpenAI’s Decisions API rates each step on {model}. Billed to your OpenAI key.", {
              model: DECISIONS_MODEL_LABEL,
            });
    case "jev":
      return tx(
        "Very fast, low-cost risk rating. OpenRouter or TypeSafe, as set for Jev, bills it.",
      );
    case "planner":
      if (planner.provider === "anthropic")
        return tx(
          "{model} rates its own steps. Each check adds a request billed to your Anthropic API account.",
          { model: planner.model },
        );
      return plan
        ? tx(
            "{model} also rates its own steps. Nothing goes to another company. Each checked step uses one more turn of your plan. No key needed.",
            { model: planner.model },
          )
        : tx("{model} also rates its own steps. Nothing goes to another company.", {
            model: planner.model,
          }) + (keyless ? " " + tx("No extra key needed.") : "");
    case "off":
      return (
        tx(
          "No risk rating. It still asks before it sends, pays, deletes, types a password or submits a sign-in.",
        ) + (keyless ? " " + tx("No key needed.") : "")
      );
  }
}

/**
 * What a check's company receives for each rated step (`riskState`: the action, its target, the
 * app and the request). Empty for a check that sends nothing to another company. Settings saves a
 * check at once, so it says this beside each choice.
 */
export function deciderSends(
  decider: LiveAgentDecider,
  tx: (text: string, values?: Record<string, string>) => string,
): string {
  switch (decider) {
    case "openai-decisions":
      return tx("OpenAI gets the step, its target, the app and your request.");
    case "jev":
      return tx("OpenRouter or TypeSafe gets the step, its target, the app and your request.");
    case "planner":
    case "off":
      return "";
  }
}

/**
 * With OpenAI Decisions chosen and no OpenAI key, nothing starts: no step is sent and nothing is
 * charged. These are the other checks offered in one click, each with its cost. Built-in rules
 * only is never offered here: it would weaken the check to get past a missing key.
 */
export function missingKeyAlternatives(input: {
  readonly provider: LiveAgentProvider;
  readonly jevReady: boolean;
}): readonly LiveAgentDecider[] {
  const jev = input.jevReady ? (["jev"] as const) : [];
  // On the ChatGPT plan the check that needs no key comes first, as in the picker.
  return input.provider === "codex-plan" ? ["planner", ...jev] : [...jev, "planner"];
}
export const MISSING_DECISIONS_KEY =
  "OpenAI Decisions needs an OpenAI API key. Nothing is sent or charged until you add one or pick another check.";
/**
 * The same under the safety check picker, where the chosen card above already says the check
 * needs its own key. One line, so the picker fits the setup window without scrolling.
 */
export const MISSING_DECISIONS_KEY_SHORT =
  "Nothing is sent or charged until you add a key or pick another check.";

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

/** Whether OpenAI Decisions would need a key of its own: the planner holds no OpenAI key. */
export function decisionsNeedsOwnKey(
  config: Pick<LiveAgentConfig, "provider" | "hasKey" | "hasDecisionsKey">,
): boolean {
  return config.hasDecisionsKey !== true && !(config.provider === "openai" && config.hasKey);
}

/**
 * The check order setup and Settings show. On the ChatGPT plan, which holds no OpenAI API key,
 * the checks that need no key come first. A saved choice is never changed by the order.
 */
export function deciderOrder(
  config: Pick<LiveAgentConfig, "provider">,
): readonly LiveAgentDecider[] {
  return config.provider === "codex-plan" ? PLAN_DECIDER_ORDER : DECIDER_ORDER;
}
