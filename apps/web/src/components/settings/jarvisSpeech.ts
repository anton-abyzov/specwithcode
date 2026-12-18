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
