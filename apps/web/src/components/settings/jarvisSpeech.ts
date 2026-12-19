import {
  LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";

type Tx = (phrase: string, values?: Record<string, string>) => string;
type SpeechKeys = Pick<
  LiveAgentConfig,
  | "provider"
  | "hasKey"
  | "hasSpeechKey"
  | "speechKeyFrom"
  | "hasDecisionsKey"
  | "hasEarlierOpenAIKey"
>;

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

/**
 * Which saved OpenAI key pays for speech, as the server's speechKeyFor reads it (M3-06): its own,
 * the model's while the model is OpenAI, the one saved for safety checks, then one kept from an
 * earlier OpenAI model. An older server sends no `speechKeyFrom`, and there only its own key or an
 * OpenAI model's key pays.
 */
export function speechKeyFrom(config: SpeechKeys) {
  if (config.speechKeyFrom !== undefined) return config.speechKeyFrom;
  if (config.hasSpeechKey === true) return "speech";
  return config.provider === "openai" && config.hasKey ? "model" : null;
}

/** A plan, Claude or compatible-server credential never pays; any saved OpenAI API key does. */
export function hasSpeechKey(config: SpeechKeys) {
  return speechKeyFrom(config) !== null;
}

/** The key speech would use once its own key is removed, in the server's order. */
function speechKeyAfterOwn(config: SpeechKeys) {
  if (config.provider === "openai" && config.hasKey) return "model";
  // An older server reports no sources and never lends the other keys to speech.
  if (config.speechKeyFrom === undefined) return null;
  if (config.hasDecisionsKey === true) return "decisions";
  return config.hasEarlierOpenAIKey === true ? "earlier" : null;
}

export function speechKeySource(config: SpeechKeys, tx: Tx) {
  if (config.hasSpeechKey === true) {
    const next = speechKeyAfterOwn(config);
    if (next === "model")
      return tx("Uses the speech key. Removing it switches speech to the model’s OpenAI API key.");
    if (next === "decisions")
      return tx(
        "Uses the speech key. Removing it switches speech to the OpenAI API key saved for safety checks.",
      );
    if (next === "earlier")
      return tx(
        "Uses the speech key. Removing it switches speech to the OpenAI API key from an earlier model.",
      );
    return tx("Speech uses this key.");
  }
  const from = speechKeyFrom(config);
  if (from === "model")
    return config.provider === "openai"
      ? tx("Uses the OpenAI API key saved for the model.")
      : tx("Uses the OpenAI API key saved earlier for an OpenAI model.");
  if (from === "decisions") return tx("Uses the OpenAI API key saved for safety checks.");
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
