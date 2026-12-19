import {
  LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";

type Tx = (phrase: string, values?: Record<string, string>) => string;
type SpeechKeys = Pick<LiveAgentConfig, "provider" | "hasKey" | "hasSpeechKey">;

export const OPENAI_SPEECH_LABEL = "OpenAI real-time transcription (GPT-Live Transcribe)";
export const OPENAI_SPEECH_DETAIL =
  "OpenAI receives audio for each spoken request. A ChatGPT subscription does not cover it.";

export function speechBilling(tx: Tx) {
  return tx(
    "An OpenAI API key is required. Audio costs {price} per minute, outside the session cap.",
    {
      price: `$${LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE.toFixed(3)}`,
    },
  );
}

/** Matches the server's speechKeyFor. A plan, compatible server or safety check key cannot pay. */
export function hasSpeechKey(config: SpeechKeys) {
  return config.hasSpeechKey === true || (config.provider === "openai" && config.hasKey);
}

export function speechKeySource(config: SpeechKeys, tx: Tx) {
  if (config.hasSpeechKey === true)
    return config.provider === "openai" && config.hasKey
      ? tx("Uses the speech key. Removing it switches speech to the model’s OpenAI API key.")
      : tx("Speech uses this key.");
  if (hasSpeechKey(config)) return tx("Uses the OpenAI API key saved for the model.");
  return tx("Add an OpenAI API key for speech. Until then, speech recognition runs on this Mac.");
}

export const OPENAI_KEYS_URL = "https://platform.openai.com/api-keys";
/** OpenAI's own list of what a ChatGPT plan does not cover in other apps. */
export const OPENAI_PLAN_LIMITS_URL =
  "https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations";

/**
 * Why OpenAI speech asks for an API key, for the person who chose it. OpenAI offers no
 * transcription on a ChatGPT plan in other apps, so a plan can run the model but not pay for speech.
 */
export function speechKeyReasons(config: SpeechKeys, tx: Tx): string[] {
  const onPlan = config.provider === "codex-plan";
  return [
    tx(
      "This choice only turns your speech into text. It is not a GPT-Live voice conversation, and your model still decides and acts.",
    ),
    onPlan
      ? tx(
          "Your ChatGPT plan keeps running the model. It cannot pay for this transcription choice, because OpenAI does not include transcription on a ChatGPT plan in other apps. This choice needs an OpenAI API key, billed separately.",
        )
      : tx("OpenAI bills transcription to an API key, separately from any ChatGPT plan."),
  ];
}
