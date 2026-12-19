import { liveAgentRoute } from "@specweave-studio/shared/liveAgent/modelRoutes";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_LIVE_AUDIO_RECIPIENT,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_PLAN_VOICE,
  LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  speechAudioRecipients,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";

import {
  hasSpeechKey,
  liveVoiceBilling,
  liveVoiceConsent,
  planVoiceBilling,
  planVoiceConsent,
  speechBilling,
  speechKeySource,
} from "./jarvisSpeech";

type Tx = (phrase: string, values?: Record<string, string>) => string;

export function modelShareText(share: LiveAgentConfig["share"] | undefined, tx: Tx) {
  return share?.kind === "app"
    ? tx(
        "The model sees {app}’s windows, including parts hidden behind other windows. It gets control names and positions, your request, the pointer, earlier steps and your last few requests in this session.",
        { app: share.name },
      )
    : tx(
        "The model gets a screen picture, the front app, control names and positions, your request, the pointer, earlier steps and your last few requests in this session.",
      );
}

interface SummaryInput {
  config: LiveAgentConfig;
  hearAllowed: boolean;
  /** Speech Recognition is allowed, so the recognizer on this Mac can hear or back OpenAI up. */
  appleSpeech?: boolean;
  /** Display label, including speed when the plan offers it. */
  model: string;
  /** Jev's actual destination from the server, if connected. */
  jev: string | null;
  cap: string;
  /** Whether this build offers GPT-Live voice; tests set it so they do not depend on the build. */
  live?: boolean;
  /** Whether this build offers ChatGPT voice; tests set it so they do not depend on the build. */
  plan?: boolean;
}

/** Display names only. Consent uses the server's exact recipient strings, including local servers. */
export function setupSummary(
  {
    config,
    model: label,
    jev,
    cap,
    hearAllowed,
    live = LIVE_AGENT_LIVE_VOICE,
    plan = LIVE_AGENT_PLAN_VOICE,
    appleSpeech = true,
  }: SummaryInput,
  tx: Tx,
) {
  const route = liveAgentRoute(config);
  const { decider, prices } = config;
  const check = decider === "openai-decisions" ? "OpenAI" : decider === "jev" ? jev : null;
  const separate = check && check !== route.recipient ? check : null;
  const audio = speechAudioRecipients(config, LIVE_AGENT_CLOUD_SPEECH, live, plan);
  const cloud = audio.length > 0;
  // GPT-Live hears the whole open session and speaks Persi's replies: its own price and text.
  const talking = audio.includes(LIVE_AGENT_LIVE_AUDIO_RECIPIENT);
  // ChatGPT voice does the same on the ChatGPT plan through Codex: no key and no dollar price.
  const planned = audio.includes(LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT);
  const destinations = [
    ...new Set([route.recipient, separate, ...audio].filter((name): name is string => !!name)),
  ];
  const model =
    route.id === "codex-plan"
      ? tx("{model} through Codex.", { model: label })
      : route.id === "anthropic"
        ? tx("Your Anthropic API key.")
        : route.id === "openai"
          ? tx("Your OpenAI API key.")
          : route.id === "openrouter"
            ? tx("Your OpenRouter key.")
            : route.id === "ollama"
              ? tx("Ollama on this Mac.")
              : route.local
                ? tx("Your server on this Mac.")
                : route.name
                  ? tx("Your server at {host}.", { host: route.name })
                  : tx("Choose a server.");

  const safety =
    decider === "openai-decisions"
      ? config.hasDecisionsKey
        ? tx("Uses its own OpenAI key.")
        : config.provider === "openai" && config.hasKey
          ? tx("Uses the same OpenAI key.")
          : config.provider === "codex-plan"
            ? tx("Needs an API key, not your plan.")
            : tx("Add an OpenAI key for action risk checks.")
      : decider === "jev"
        ? jev
          ? tx("Checks each step through {provider}.", { provider: jev })
          : tx("Choose where Jev runs.")
        : decider === "planner"
          ? config.provider === "codex-plan"
            ? tx("Rates its own steps for risk. Each checked step uses one more turn of your plan.")
            : config.provider === "anthropic"
              ? tx("Each check adds a Claude request billed by Anthropic.")
              : tx("Rates its own steps for risk.")
          : tx("No risk rating. Built-in rules still ask first.");

  // Only the first hop is known. A loopback service may forward data, even if its price is zero.
  const incomplete = (decider === "jev" && !jev) || (!route.local && !route.recipient);
  const screen = incomplete
    ? tx("Nothing is sent until setup is finished.")
    : config.share?.kind === "app"
      ? tx(
          "{name} gets a picture of {app}’s windows on this screen, including parts hidden behind other windows, plus control names, your request and prior steps. Everything else is black. {agent} acts only in {app}.",
          {
            name: route.local
              ? tx("Your server on this Mac")
              : route.recipient && route.recipient.length <= 75
                ? route.recipient
                : tx("Your server"),
            app: config.share.name,
            agent: LIVE_AGENT_NAME,
          },
        ) +
        (separate
          ? " " + tx("{name} gets your request and each step as text.", { name: separate })
          : route.local && !cloud
            ? " " + tx("Persi sends nothing off this Mac.")
            : "") +
        (route.local ? " " + tx("Your local server may forward requests.") : "")
      : route.recipient
        ? (route.recipient.length > 75
            ? tx("Your server gets screen images, app details, your request and prior steps.")
            : tx("{name} gets screen images, app details, your request and prior steps.", {
                name: route.recipient,
              })) +
          (separate
            ? " " + tx("{name} gets your request and each step as text.", { name: separate })
            : "")
        : separate
          ? tx(
              "{name} gets your request and each step as text only. Screen images go to your local server.",
              { name: separate },
            )
          : cloud
            ? tx("Screen images go to your local server, which may forward requests.")
            : tx("Persi sends nothing off this Mac. Your local server may forward requests.");
  const leaves =
    cloud && !incomplete
      ? screen +
        " " +
        (talking
          ? liveVoiceConsent(tx)
          : planned
            ? planVoiceConsent(tx)
            : tx(
                "OpenAI receives microphone audio for each spoken request when a key is available.",
              ))
      : screen;

  const priced = prices && (prices.inputPerM > 0 || prices.outputPerM > 0);
  const metered =
    route.cost === "api" || route.cost === "provider-billed" || (route.local && priced);
  // Two bills, two labels: the plan pays for the model, the API account for OpenAI Decisions.
  const planAndDecisions = route.cost === "plan" && decider === "openai-decisions";
  const modelCost =
    route.cost === "plan"
      ? planAndDecisions
        ? tx(
            "Model: shared ChatGPT plan allowance, never bought credits. OpenAI’s terms and your data settings apply.",
          )
        : tx(
            "Shared ChatGPT plan allowance, never bought credits. OpenAI’s terms and your data settings apply.",
          )
      : route.id === "anthropic"
        ? tx("Billed to your Anthropic API account.")
        : route.cost === "api"
          ? tx("Billed to your OpenAI API account.")
          : route.id === "openrouter"
            ? check === "OpenRouter"
              ? tx("OpenRouter bills the model and Jev checks.")
              : tx("Billed to your OpenRouter account.")
            : route.local
              ? priced
                ? tx("Local model at your entered prices.")
                : tx("No local model charge.")
              : route.name
                ? tx("Billed by {host}.", { host: route.name })
                : tx("Cost depends on your server.");
  const checkCost = planAndDecisions
    ? tx("Action risk check: billed to your OpenAI API account.")
    : decider === "openai-decisions" && (route.id !== "openai" || config.hasDecisionsKey)
      ? tx("OpenAI bills the check separately.")
      : decider === "jev" && (!jev || check !== route.recipient)
        ? jev
          ? tx("{provider} bills Jev checks.", { provider: jev })
          : tx("Jev uses a separate key.")
        : "";
  // A typing-only start can still save consent for later microphone use. Keep the
  // price and recipient in the agreement, without suggesting that typing uses a speech key.
  const cost = [
    modelCost,
    checkCost,
    metered || decider === "jev" || decider === "openai-decisions" || talking
      ? tx("Limit {cap} per session.", { cap })
      : "",
    talking
      ? (hearAllowed
          ? ""
          : tx("If you enable the microphone later, OpenAI GPT-Live can hear and answer you.") +
            " ") +
        liveVoiceBilling(tx) +
        (!hearAllowed && hasSpeechKey(config) ? " " + speechKeySource(config, tx) : "")
      : planned
        ? (hearAllowed
            ? ""
            : tx("If you enable the microphone later, OpenAI ChatGPT voice can hear you.") + " ") +
          planVoiceBilling(tx)
        : cloud
          ? (hearAllowed
              ? ""
              : tx("If you enable the microphone later, OpenAI can transcribe your speech.") +
                " ") +
            speechBilling(tx) +
            " " +
            tx("Your ChatGPT subscription does not cover transcription.") +
            // Typing now: the key that will pay once the microphone is allowed is named here.
            (!hearAllowed && hasSpeechKey(config) ? " " + speechKeySource(config, tx) : "")
          : "",
  ]
    .filter(Boolean)
    .join(" ");

  const input = !hearAllowed
    ? tx("Type your request.")
    : talking && hasSpeechKey(config)
      ? appleSpeech
        ? tx("GPT-Live voice, with this Mac as backup.")
        : tx("GPT-Live voice. Turn on Speech Recognition on this Mac before speaking.")
      : planned
        ? appleSpeech
          ? tx("ChatGPT voice, with this Mac as backup.")
          : tx("ChatGPT voice. Turn on Speech Recognition on this Mac before speaking.")
        : cloud && hasSpeechKey(config)
          ? appleSpeech
            ? tx("GPT-Live Transcribe, with this Mac as backup.")
            : tx("GPT-Live Transcribe. Speech Recognition is off, so this Mac is not a backup.")
          : tx("Speech to text on this Mac.");
  const replies =
    // Speak replies stays the person's choice: with it off, GPT-Live only listens.
    talking && hearAllowed && hasSpeechKey(config) && config.speak
      ? tx("GPT-Live speaks replies, with your Mac voice as backup.")
      : config.speak
        ? tx("Replies spoken with your Mac voice.")
        : tx("Text replies only.");
  const voice = [
    input,
    hearAllowed && cloud && !planned ? speechKeySource(config, tx) : "",
    replies,
  ]
    .filter(Boolean)
    .join(" ");

  return { model, safety, destinations, leaves, cost, voice, local: route.local };
}
