import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { LIVE_AGENT_VOICE_TESTED_CODEX } from "@specweave-studio/shared/liveAgent/planStatus";
import {
  LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE,
  LIVE_AGENT_LIVE_MIN_SECONDS,
  LIVE_AGENT_LIVE_USD_PER_MINUTE,
  type LiveAgentConfig,
  type LiveAgentLiveModel,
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
 * GPT-Live voice (1953): OpenAI hears the person and speaks the lines Persi released. Persi still
 * plans and acts. No speed wording: the measurement does not back one.
 */
export const LIVE_VOICE_LABEL = "GPT-Live voice";
export const LIVE_VOICE_DETAIL =
  "OpenAI GPT-Live listens to you. With Speak replies on, it also speaks Persi's answers. Persi still plans and acts.";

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
    "When GPT-Live cannot run, {name} uses speech recognition and the voice on this Mac for the rest of the session and shows a note.",
    { name: LIVE_AGENT_NAME },
  );
}

/**
 * ChatGPT voice (1953, route B): the person's own Codex sign-in hears them, on their ChatGPT
 * plan's voice allowance. It only listens: the voice on this Mac speaks Persi's lines, since the
 * live check heard it say words of its own for a line it was given. No API key, no price in
 * dollars, no model name: nothing reports one.
 */
export const PLAN_VOICE_LABEL = "ChatGPT voice, on your ChatGPT plan";
export const PLAN_VOICE_DETAIL =
  "ChatGPT voice hears you, and the voice on this Mac speaks Persi's answers. It uses your ChatGPT sign-in in Codex. Persi still plans and acts.";

/** The plan line, always shown with ChatGPT voice. */
export function planVoiceBilling(tx: Tx) {
  return tx(
    "Uses your ChatGPT plan's voice allowance, not an API key. Persi cannot see how much is left.",
  );
}

/** The Codex releases ChatGPT voice was checked with, as a phrase. */
export function planVoiceTested(tx: Tx) {
  const all = LIVE_AGENT_VOICE_TESTED_CODEX;
  const list = all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
  return tx("Works with Codex {versions}.", { versions: list });
}

/** What ChatGPT voice adds to the consent text. It names its own recipient. */
export function planVoiceConsent(tx: Tx) {
  return [
    tx(
      "Microphone audio streams to OpenAI ChatGPT voice for the whole open session, not only during requests.",
    ),
    tx("Persi uses whichever ChatGPT account Codex is signed in to."),
  ].join(" ");
}

export function planVoiceFallback(tx: Tx) {
  return tx(
    "When ChatGPT voice cannot serve a request, {name} uses speech recognition and the voice on this Mac for it and shows a note.",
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
export const usesSpeechKey = (backend: string): boolean =>
  backend === "openai-realtime" || backend === "openai-live";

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
        "Uses the speech key. Removing it switches speech to the OpenAI API key saved for action risk checks.",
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
  if (from === "decisions") return tx("Uses the OpenAI API key saved for action risk checks.");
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
