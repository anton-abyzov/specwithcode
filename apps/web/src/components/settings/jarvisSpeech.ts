import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE,
  LIVE_AGENT_LIVE_MIN_SECONDS,
  LIVE_AGENT_LIVE_USD_PER_MINUTE,
  type LiveAgentConfig,
  type LiveAgentLiveModel,
  type LiveAgentSpeechBackend,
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

/**
 * GPT-Live voice (1953): OpenAI hears the person and speaks the lines Persi released. Persi still
 * plans and acts. No speed wording: the measurement does not back one.
 */
export const LIVE_VOICE_LABEL = "GPT-Live voice";
export const LIVE_VOICE_DETAIL =
  "OpenAI GPT-Live listens to you and speaks Persi's answers. Persi still plans and acts.";

/** The price line, always shown with GPT-Live voice. */
export function liveVoiceBilling(tx: Tx) {
  return tx(
    "{price} a minute while the session is open, billed to your OpenAI API key, not your ChatGPT plan. It counts toward the spend cap per session.",
    { price: `$${LIVE_AGENT_LIVE_USD_PER_MINUTE.toFixed(2)}` },
  );
}

/** OpenAI's minimum charge for a started session, said where the choice is made. */
export function liveVoiceMinimum(tx: Tx) {
  return tx("OpenAI bills at least {seconds} seconds of every session.", {
    seconds: String(LIVE_AGENT_LIVE_MIN_SECONDS),
  });
}

/** What GPT-Live adds to the consent text: audio for the whole session and replies as text. */
export function liveVoiceConsent(tx: Tx) {
  return [
    tx(
      "Microphone audio streams to OpenAI GPT-Live for the whole open session, not only during requests.",
    ),
    tx("Persi's replies, which describe the screen, go to OpenAI as text to be spoken."),
  ].join(" ");
}

export function liveVoiceFallback(tx: Tx) {
  return tx(
    "When GPT-Live cannot run, {name} uses speech recognition and the voice on this Mac for that request and shows a note.",
    { name: LIVE_AGENT_NAME },
  );
}

/** The GPT-Live models in the order offered. The default, 1.2, is the one marked Recommended. */
export const LIVE_MODEL_OPTIONS: ReadonlyArray<{
  readonly value: LiveAgentLiveModel;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "gpt-live-1.2",
    label: "GPT-Live 1.2",
    hint: "Recommended. It made fewer word errors in Persi's tests.",
  },
  { value: "gpt-live-1.1", label: "GPT-Live 1.1", hint: "The earlier model, at the same price." },
];

/** The speech choices that use the OpenAI speech key slot. */
export const usesSpeechKey = (backend: string): backend is LiveAgentSpeechBackend =>
  backend === "openai-realtime" || backend === "openai-live";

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
