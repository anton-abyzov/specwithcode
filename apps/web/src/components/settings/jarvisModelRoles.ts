import {
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE,
  LIVE_AGENT_LIVE_USD_PER_MINUTE,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_PLAN_VOICE,
  LIVE_AGENT_RECOMMENDED_MODEL,
  LIVE_AGENT_VISION_MODELS,
  STEP_TIME_PHRASE,
  speechBackendOf,
  stepSeconds,
  type LiveAgentConfig,
  type LiveAgentProvider,
  type LiveAgentSpeechBackend,
} from "@specweave-studio/shared/liveAgent/protocol";
import { friendlyModel } from "./liveAgentDeciderText";
import { hasSpeechKey } from "./jarvisSpeech";

type Tx = (phrase: string, values?: Record<string, string>) => string;

/** The three jobs of Persi Jarvis, in the order Settings shows them. */
export const JARVIS_JOBS = ["plans", "hears", "speaks"] as const;
export type JarvisJob = (typeof JARVIS_JOBS)[number];

/** Who pays for a job as it is set now. */
export type JarvisPayer =
  | "chatgpt-plan"
  | "openai-key"
  | "anthropic-key"
  | "own-server"
  | "this-mac"
  | "nobody";

/**
 * A mark is read inside its job. `recommended` is given only to the planning model Persi
 * recommends. `default` is the choice a new setup starts with; it is never called recommended.
 */
export type JarvisMark = "recommended" | "default" | null;

export interface JarvisJobRow {
  readonly job: JarvisJob;
  readonly label: string;
  readonly role: string;
  /** The model or engine in use, in plain words. */
  readonly value: string;
  readonly payer: JarvisPayer;
  readonly mark: JarvisMark;
  /** One short sentence on why, from what Persi has verified. */
  readonly why: string;
}

const JOB_TEXT: Readonly<Record<JarvisJob, { readonly label: string; readonly role: string }>> = {
  plans: { label: "Plans and acts", role: "Looks at your screen and picks each step" },
  hears: { label: "Hears you", role: "Turns your speech into text" },
  speaks: { label: "Speaks", role: "Reads replies aloud" },
};

/** The text under the three jobs: answers "why is a voice model not recommended here?". */
export const JARVIS_JOBS_NOTE =
  "Each job is set on its own. The recommended model is for planning, because that job must see your screen and act. Voice models listen and talk, but they cannot see your screen or act, so they cannot plan.";

/** Badge text per mark, named with its job so it never reads as the model for all of Persi Jarvis. */
export const JARVIS_MARK_TEXT: Readonly<Record<Exclude<JarvisMark, null>, string>> = {
  recommended: "Recommended for planning",
  default: "Default",
};

const PLANNER_PAYER: Readonly<Record<LiveAgentProvider, JarvisPayer>> = {
  "codex-plan": "chatgpt-plan",
  openai: "openai-key",
  anthropic: "anthropic-key",
  "openai-compatible": "own-server",
};

/**
 * How Persi Jarvis hears you, one entry per speech backend. A new way to hear you is one more
 * entry here (and one more id in `LIVE_AGENT_SPEECH_BACKENDS`).
 */
const HEARS: {
  readonly [backend in LiveAgentSpeechBackend]: {
    readonly value: string;
    readonly payer: JarvisPayer;
    readonly mark: JarvisMark;
    readonly why: string;
  };
} = {
  apple: {
    value: "Apple speech on this Mac",
    payer: "this-mac",
    mark: "default",
    why: "Free, and your audio never leaves this Mac.",
  },
  "openai-realtime": {
    value: "OpenAI transcription (GPT-Live Transcribe)",
    payer: "openai-key",
    mark: null,
    why: "Paid with your OpenAI API key, {price} a minute. A ChatGPT plan does not cover it.",
  },
  "openai-live": {
    value: "OpenAI GPT-Live voice",
    payer: "openai-key",
    mark: null,
    why: "Paid with your OpenAI API key, {price} a minute while open. A ChatGPT plan does not cover it.",
  },
  "chatgpt-voice": {
    value: "ChatGPT voice, on your ChatGPT plan",
    payer: "chatgpt-plan",
    mark: null,
    why: "Uses your ChatGPT plan's voice allowance, not an API key.",
  },
  "parakeet-v3": {
    value: "Local speech model on this Mac",
    payer: "this-mac",
    mark: null,
    why: "Free, and your audio never leaves this Mac.",
  },
};

/**
 * The three jobs as they are set in this config. `planner` is the planning model's text as
 * Settings shows it ("GPT-6.1 Terra on your ChatGPT plan"). `cloud` and `local` are the same
 * flags `speechBackendOf` takes in Settings, so the hearing row names what really runs: OpenAI
 * speech without a usable key runs on this Mac.
 */
export function jarvisModelRoles(
  config: Pick<
    LiveAgentConfig,
    | "provider"
    | "model"
    | "hasKey"
    | "hasSpeechKey"
    | "speechKeyFrom"
    | "hasDecisionsKey"
    | "hasEarlierOpenAIKey"
    | "speechBackend"
    | "speak"
  >,
  options: {
    readonly planner?: string;
    readonly cloud?: boolean;
    readonly local?: boolean;
    readonly live?: boolean;
    readonly plan?: boolean;
  },
  tx: Tx,
): readonly JarvisJobRow[] {
  const recommendedModel = config.model === LIVE_AGENT_RECOMMENDED_MODEL;
  // Marked only on the routes Persi tested it on; on a server of your own it is not the preset.
  const recommended =
    recommendedModel && (config.provider === "openai" || config.provider === "codex-plan");
  const recommendedStepMs =
    LIVE_AGENT_VISION_MODELS.find((m) => m.value === LIVE_AGENT_RECOMMENDED_MODEL)?.stepMs ?? null;
  const stepNote =
    recommendedStepMs === null
      ? ""
      : ` ${tx(STEP_TIME_PHRASE, { seconds: stepSeconds(recommendedStepMs) })}`;
  const chosen = speechBackendOf(
    config,
    options.cloud ?? LIVE_AGENT_CLOUD_SPEECH,
    options.local,
    options.live ?? LIVE_AGENT_LIVE_VOICE,
    options.plan ?? LIVE_AGENT_PLAN_VOICE,
  );
  const backend =
    (chosen === "openai-realtime" || chosen === "openai-live") && !hasSpeechKey(config)
      ? "apple"
      : chosen;
  const hears = HEARS[backend];
  const job = (id: JarvisJob) => ({
    job: id,
    label: tx(JOB_TEXT[id].label),
    role: tx(JOB_TEXT[id].role),
  });
  return [
    {
      ...job("plans"),
      value: options.planner ?? (config.model ? friendlyModel(config.model) : tx("Not chosen yet")),
      payer: PLANNER_PAYER[config.provider],
      mark: recommended ? "recommended" : null,
      why: recommended
        ? `${tx("This job must see your screen and act.")}${stepNote}`
        : recommendedModel
          ? tx("This job must see your screen and act.")
          : `${tx("This job must see your screen and act. {model} is recommended for it.", {
              model: friendlyModel(LIVE_AGENT_RECOMMENDED_MODEL),
            })}${stepNote}`,
    },
    {
      ...job("hears"),
      value: tx(hears.value),
      payer: hears.payer,
      mark: hears.mark,
      why: tx(hears.why, {
        price:
          backend === "openai-live"
            ? `$${LIVE_AGENT_LIVE_USD_PER_MINUTE.toFixed(2)}`
            : `$${LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE.toFixed(3)}`,
      }),
    },
    config.speak
      ? backend === "openai-live"
        ? {
            ...job("speaks"),
            value: tx("OpenAI GPT-Live voice"),
            payer: "openai-key",
            mark: null,
            why: tx("Included in your GPT-Live voice session, with your Mac voice as backup."),
          }
        : {
            ...job("speaks"),
            value: tx("Your Mac voice"),
            payer: "this-mac",
            mark: null,
            why: tx("Free, and it runs on this Mac."),
          }
      : {
          ...job("speaks"),
          value: tx("Off"),
          payer: "nobody",
          mark: "default",
          why: tx("Replies stay as text."),
        },
  ];
}
