import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type { ReactNode } from "react";
import {
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE,
  speechBackendOf,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentSpeechBackend,
} from "@specweave-studio/shared/liveAgent/protocol";

import { useTx } from "../../i18n";
import { ChoiceRow, KeyRow } from "./LiveAgentSettings";
import { SettingsRow } from "./settingsLayout";

const ON_THIS_MAC = {
  label: "On this Mac",
  hint: "Apple speech recognition. Your audio never leaves this Mac.",
};

const BACKENDS: ReadonlyArray<{
  readonly value: LiveAgentSpeechBackend;
  readonly label: string;
  readonly hint: string;
}> = [
  { value: "apple", ...ON_THIS_MAC },
  {
    value: "openai-realtime",
    label: "OpenAI real-time transcription (GPT-Live Transcribe)",
    hint: "Audio is sent to OpenAI while you speak. OpenAI bills each use to your API key. A ChatGPT subscription does not cover it.",
  },
];

// Three decimals: the listed price is under two cents, and rounding it would understate it.
const perMinute = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
}).format(LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE);

/** Which key OpenAI transcription uses with this config, in one sentence. */
function speechKeySource(
  config: Pick<LiveAgentConfig, "provider" | "hasKey" | "hasSpeechKey">,
  tx: ReturnType<typeof useTx>,
): string {
  if (config.hasSpeechKey === true) return tx("Speech uses this key.");
  if (config.provider === "openai" && config.hasKey)
    return tx(
      "Uses the OpenAI API key saved above. Add a separate key here to use a different one.",
    );
  return tx(
    "Add an OpenAI API key to use this. Until then {name} uses speech recognition on this Mac.",
    {
      name: LIVE_AGENT_NAME,
    },
  );
}

/**
 * Speech to text: Apple's recognizer on this Mac, or OpenAI's real-time transcription by an
 * explicit choice. With cloud speech off in this build there is nothing to choose, so the row
 * only states where speech runs.
 */
export function SpeechBackendChoice(props: {
  readonly config: LiveAgentConfig;
  readonly busy: boolean;
  readonly save: (patch: LiveAgentConfigPatch) => Promise<boolean>;
  readonly cloud?: boolean;
  /**
   * More options after "On this Mac", such as the local model where it can work. Each `below`
   * shows under the choice, outside the radio labels.
   */
  readonly extra?: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly hint: string;
    readonly disabled?: boolean;
    readonly below?: ReactNode;
  }>;
}) {
  const tx = useTx();
  const cloud = props.cloud ?? LIVE_AGENT_CLOUD_SPEECH;
  const extra = props.extra ?? [];
  const title = tx("Speech to text");
  if (!cloud && extra.length === 0)
    return (
      <SettingsRow
        id="live-agent-speech"
        title={title}
        literal
        description={tx(ON_THIS_MAC.hint)}
        control={<span className="text-sm font-medium">{tx(ON_THIS_MAC.label)}</span>}
      />
    );
  const saved: string = speechBackendOf(props.config, cloud, extra.length > 0);
  // A saved option that cannot run now (the local model is missing) is not what runs: Apple's
  // recognizer is, and the option's `below` says why.
  const backend = extra.some((option) => option.value === saved && option.disabled === true)
    ? "apple"
    : saved;
  const openai = backend === "openai-realtime";
  const [apple, ...others] = BACKENDS;
  const options = [
    apple!,
    ...extra.map(({ below: _below, ...option }) => option),
    ...(cloud ? others : []),
  ];
  return (
    <>
      <ChoiceRow
        id="live-agent-speech"
        title={title}
        description={tx("How {name} turns what you say into text.", { name: LIVE_AGENT_NAME })}
        value={backend}
        options={options.map((option) => ({
          ...option,
          label: tx(option.label),
          hint: tx(option.hint),
        }))}
        disabled={props.busy}
        onChange={(speechBackend) => void props.save({ speechBackend })}
      />
      {extra.map((option) =>
        option.below ? (
          <div key={option.value} data-speech-option={option.value} className="px-3 pb-3 sm:px-4">
            {option.below}
          </div>
        ) : null,
      )}
      {/* A saved key stays visible and removable after switching back to this Mac. */}
      {cloud && (openai || props.config.hasSpeechKey === true) ? (
        <KeyRow
          id="live-agent-speech-key"
          title={tx("OpenAI API key for speech")}
          description={tx(
            "Kept in this Mac's secret store and sent only to OpenAI for speech. It is never shown again.",
          )}
          hasKey={props.config.hasSpeechKey === true}
          disabled={props.busy}
          onSave={(speechApiKey) => props.save({ speechApiKey })}
        />
      ) : null}
      {openai ? (
        <div
          data-speech-notes
          className="max-w-xl space-y-1 px-3 pb-3 text-xs leading-normal text-muted-foreground sm:px-4"
        >
          <p>{speechKeySource(props.config, tx)}</p>
          <p>
            {tx(
              "When OpenAI cannot transcribe a request, {name} uses speech recognition on this Mac for that request and shows a note.",
              { name: LIVE_AGENT_NAME },
            )}
          </p>
          <p>
            {tx(
              "OpenAI lists {price} per minute of audio. It does not count toward the spend cap per session.",
              { price: perMinute },
            )}
          </p>
        </div>
      ) : cloud && props.config.hasSpeechKey === true ? (
        <p className="max-w-xl px-3 pb-3 text-xs leading-normal text-muted-foreground sm:px-4">
          {tx("Not used now: speech runs on this Mac. Remove it if you no longer need it.")}
        </p>
      ) : null}
    </>
  );
}
