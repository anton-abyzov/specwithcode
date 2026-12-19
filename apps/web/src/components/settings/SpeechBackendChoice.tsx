import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type { ReactNode } from "react";
import {
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_LIVE_VOICE_BACKEND,
  liveModelOf,
  speechBackendOf,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentSpeechBackend,
} from "@specweave-studio/shared/liveAgent/protocol";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import {
  LIVE_MODEL_OPTIONS,
  LIVE_VOICE_DETAIL,
  LIVE_VOICE_LABEL,
  liveVoiceBilling,
  liveVoiceFallback,
  liveVoiceMinimum,
  OPENAI_SPEECH_DETAIL,
  OPENAI_SPEECH_LABEL,
  hasSpeechKey,
  speechBilling,
  speechKeySource,
  usesSpeechKey,
} from "./jarvisSpeech";
import { ChoiceRow, KeyRow } from "./LiveAgentSettings";
import { SettingsRow } from "./settingsLayout";
import { SpeechKeyWhy } from "./SpeechKeyWhy";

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
    label: OPENAI_SPEECH_LABEL,
    hint: OPENAI_SPEECH_DETAIL,
  },
];

const LIVE_VOICE = {
  value: LIVE_AGENT_LIVE_VOICE_BACKEND,
  label: LIVE_VOICE_LABEL,
  hint: LIVE_VOICE_DETAIL,
} as const;

/**
 * Speech to text: Apple's recognizer on this Mac, OpenAI's real-time transcription, or GPT-Live
 * voice, each only by an explicit choice. With every other choice off in this build there is
 * nothing to choose, so the row only states where speech runs.
 */
export function SpeechBackendChoice(props: {
  readonly config: LiveAgentConfig;
  readonly busy: boolean;
  readonly save: (patch: LiveAgentConfigPatch) => Promise<boolean>;
  readonly cloud?: boolean;
  /** Whether this build offers GPT-Live voice; tests set it so they do not depend on the build. */
  readonly live?: boolean;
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
  const live = props.live ?? LIVE_AGENT_LIVE_VOICE;
  const extra = props.extra ?? [];
  const title = tx("Speech to text");
  if (!cloud && !live && extra.length === 0)
    return (
      <SettingsRow
        id="live-agent-speech"
        title={title}
        literal
        description={tx(ON_THIS_MAC.hint)}
        control={<span className="text-sm font-medium">{tx(ON_THIS_MAC.label)}</span>}
      />
    );
  const saved: string = speechBackendOf(props.config, cloud, extra.length > 0, live);
  // A saved option that cannot run now (the local model is missing) is not what runs: Apple's
  // recognizer is, and the option's `below` says why.
  const backend = extra.some((option) => option.value === saved && option.disabled === true)
    ? "apple"
    : saved;
  const openai = backend === "openai-realtime";
  const talking = backend === LIVE_AGENT_LIVE_VOICE_BACKEND;
  const keyed = cloud || live;
  const [apple, ...others] = BACKENDS;
  const options = [
    apple!,
    ...extra.map(({ below: _below, ...option }) => option),
    ...(cloud ? others : []),
    ...(live ? [LIVE_VOICE] : []),
  ];
  const model = liveModelOf(props.config);
  return (
    <>
      <ChoiceRow
        id="live-agent-speech"
        title={title}
        description={
          live
            ? tx("Choose how {name} hears you. Your model stays the same.", {
                name: LIVE_AGENT_NAME,
              })
            : tx("Choose how {name} hears you. Your model and spoken replies stay the same.", {
                name: LIVE_AGENT_NAME,
              })
        }
        value={backend}
        options={options.map((option) => ({
          ...option,
          label: tx(option.label),
          hint:
            option.value === "openai-realtime"
              ? [tx(option.hint), speechBilling(tx)].join(" ")
              : option.value === LIVE_AGENT_LIVE_VOICE_BACKEND
                ? [tx(option.hint), liveVoiceBilling(tx)].join(" ")
                : tx(option.hint),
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
      {talking ? (
        // The model is saved alone: it keeps the recipient, the audio and the price, so it never
        // asks for consent again.
        <ChoiceRow
          id="live-agent-live-model"
          title={tx("GPT-Live model")}
          description={tx("Both cost the same. You can change it at any time.")}
          value={model}
          options={LIVE_MODEL_OPTIONS.map((option) => ({
            ...option,
            label: tx(option.label),
            hint: tx(option.hint),
          }))}
          disabled={props.busy}
          onChange={(liveModel) => void props.save({ liveModel })}
        />
      ) : null}
      {/* A saved key stays visible and removable after switching back to this Mac. */}
      {keyed && (usesSpeechKey(backend) || props.config.hasSpeechKey === true) ? (
        <KeyRow
          id="live-agent-speech-key"
          title={tx("OpenAI API key for speech")}
          description={tx(
            "Kept in this Mac's secret store and sent only to OpenAI for speech. It is never shown again.",
          )}
          hasKey={props.config.hasSpeechKey === true}
          emptyLabel={hasSpeechKey(props.config) ? tx("No separate key saved") : undefined}
          disabled={props.busy}
          onSave={(speechApiKey) => props.save({ speechApiKey })}
        />
      ) : null}
      {openai || talking ? (
        <div
          data-speech-notes
          className="max-w-xl space-y-1 px-3 pb-3 text-xs leading-normal text-muted-foreground sm:px-4"
        >
          <p>{speechKeySource(props.config, tx)}</p>
          <SpeechKeyWhy config={props.config} />
          {talking ? <p>{liveVoiceMinimum(tx)}</p> : null}
          {talking && !props.config.speak ? (
            // Offered here, where GPT-Live was chosen, and changed only by this click.
            <p data-speak-offer className="flex flex-wrap items-center gap-2">
              <span>
                {tx("Speak replies is off, so GPT-Live only listens. Replies show as text.")}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={props.busy}
                onClick={() => void props.save({ speak: true })}
              >
                {tx("Turn on Speak replies")}
              </Button>
            </p>
          ) : null}
          <p>
            {talking
              ? liveVoiceFallback(tx)
              : tx(
                  "When OpenAI cannot transcribe a request, {name} uses speech recognition on this Mac for that request and shows a note.",
                  { name: LIVE_AGENT_NAME },
                )}
          </p>
        </div>
      ) : keyed && props.config.hasSpeechKey === true ? (
        <p className="max-w-xl px-3 pb-3 text-xs leading-normal text-muted-foreground sm:px-4">
          {tx("Not used now: speech runs on this Mac. Remove it if you no longer need it.")}
        </p>
      ) : null}
    </>
  );
}
