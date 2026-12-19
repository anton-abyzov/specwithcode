import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_LIVE_VOICE_BACKEND,
  LIVE_AGENT_PLAN_VOICE,
  LIVE_AGENT_PLAN_VOICE_BACKEND,
  liveModelOf,
  speechBackendOf,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentSpeechBackend,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  parsePlanVoiceCheck,
  type LiveAgentPlanVoiceCheck,
  LIVE_AGENT_PLAN_VOICE_CHECK_STEPS,
  type LiveAgentPlanVoiceCheckStep,
} from "@specweave-studio/shared/liveAgent/voiceSession";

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
  PLAN_VOICE_DETAIL,
  PLAN_VOICE_LABEL,
  hasSpeechKey,
  planVoiceBilling,
  planVoiceFallback,
  planVoiceTested,
  speechBilling,
  speechKeySource,
  usesSpeechKey,
} from "./jarvisSpeech";
import type { HandsBridge } from "./liveAgentBridge";
import { ChoiceRow, KeyRow } from "./LiveAgentSettings";
import { SettingsRow } from "./settingsLayout";
import { SpeechKeyWhy } from "./SpeechKeyWhy";

type Tx = (phrase: string, values?: Record<string, string>) => string;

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

const PLAN_VOICE = {
  value: LIVE_AGENT_PLAN_VOICE_BACKEND,
  label: PLAN_VOICE_LABEL,
  hint: PLAN_VOICE_DETAIL,
} as const;

/** The ChatGPT voice check as Settings sees it. */
export type PlanVoiceCheckView =
  /** This desktop build has no check, so the choice cannot be made. */
  | { readonly kind: "unsupported" }
  | { readonly kind: "reading" }
  | {
      readonly kind: "checking";
      readonly last: LiveAgentPlanVoiceCheck | null;
      /** The step the running check is on, once the desktop named one. */
      readonly step?: LiveAgentPlanVoiceCheckStep;
    }
  | { readonly kind: "read"; readonly check: LiveAgentPlanVoiceCheck }
  /** The answer could not be read. Nothing is selectable until one is. */
  | { readonly kind: "failed" };

/**
 * Reads the last ChatGPT voice check once `wanted` turns on. A new check runs only from `check`,
 * a click, because it uses some of the plan's voice allowance. Only the latest answer shows.
 */
export function usePlanVoiceCheck(bridge: HandsBridge, wanted: boolean) {
  const supported = typeof bridge.planVoiceCheck === "function";
  const [view, setView] = useState<PlanVoiceCheckView>(
    supported ? { kind: "reading" } : { kind: "unsupported" },
  );
  const ticket = useRef(0);
  const run = useCallback(
    async (go: boolean) => {
      const ask = bridge.planVoiceCheck;
      if (!ask) return;
      const mine = ++ticket.current;
      setView((previous) =>
        go
          ? {
              kind: "checking",
              last:
                previous.kind === "read"
                  ? previous.check
                  : previous.kind === "checking"
                    ? previous.last
                    : null,
            }
          : { kind: "reading" },
      );
      // Each step the desktop names shows while this check is the latest one.
      const onStep = (step: string) => {
        if (ticket.current !== mine) return;
        const known = LIVE_AGENT_PLAN_VOICE_CHECK_STEPS.find((name) => name === step);
        if (known !== undefined)
          setView((previous) =>
            previous.kind === "checking" ? { ...previous, step: known } : previous,
          );
      };
      try {
        const result = go ? await ask(true, onStep) : await ask(false);
        if (ticket.current !== mine) return;
        const check = result.ok ? parsePlanVoiceCheck(result.value) : null;
        setView(check ? { kind: "read", check } : { kind: "failed" });
      } catch {
        if (ticket.current === mine) setView({ kind: "failed" });
      }
    },
    [bridge],
  );
  const started = useRef(false);
  useEffect(() => {
    if (!wanted || !supported || started.current) return;
    started.current = true;
    void run(false);
  }, [wanted, supported, run]);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [],
  );
  const check = useCallback(() => void run(true), [run]);
  return { view, check } as const;
}

/** The check result shown now: the one read, or the last one while a new check runs. */
const shownCheck = (view: PlanVoiceCheckView | undefined): LiveAgentPlanVoiceCheck | null =>
  view?.kind === "read" ? view.check : view?.kind === "checking" ? view.last : null;

/** Whether ChatGPT voice can be chosen: only after the check passed for this Mac as it is now. */
export const planVoiceSelectable = (view: PlanVoiceCheckView | undefined) =>
  shownCheck(view)?.state === "passed";

/** One plain line on where the check stands. Never a reason code. */
export function planVoiceCheckNote(view: PlanVoiceCheckView | undefined, tx: Tx): string {
  if (view === undefined || view.kind === "unsupported")
    return tx(
      "This version of the Persi app cannot check ChatGPT voice yet, so it cannot be chosen.",
    );
  if (view.kind === "reading") return tx("Reading the ChatGPT voice check…");
  if (view.kind === "checking")
    switch (view.step) {
      case "starting":
        return tx("Checking ChatGPT voice: starting Codex…");
      case "connecting":
        return tx("Checking ChatGPT voice: connecting…");
      case "listening":
        return tx("Checking ChatGPT voice: playing a test sentence…");
      case "stopping":
        return tx("Checking ChatGPT voice: stopping…");
      default:
        return tx("Checking ChatGPT voice. This takes about 20 seconds…");
    }
  if (view.kind === "failed") return tx("Persi could not read the ChatGPT voice check. Try again.");
  const { state, version } = view.check;
  switch (state) {
    case "passed":
      return version
        ? tx("ChatGPT voice passed its check on this Mac with Codex {version}.", { version })
        : tx("ChatGPT voice passed its check on this Mac.");
    case "needed":
      return tx(
        "Check ChatGPT voice before you use it. The check uses a little of your plan's voice allowance and no microphone.",
      );
    case "failed":
      return planVoiceFailureNote(view.check.failure, tx);
    case "codex_missing":
      return tx(
        "ChatGPT voice needs the Codex CLI on this Mac. Install it in Settings > Providers > Codex, then check again.",
      );
    case "signed_out":
      return tx(
        "Codex is not signed in. Run codex login in Terminal, choose Sign in with ChatGPT, then check again.",
      );
    case "not_chatgpt":
      return tx(
        "Codex is not signed in with ChatGPT. Run codex login in Terminal, choose Sign in with ChatGPT, then check again.",
      );
    case "untested_version":
      return version
        ? tx("Codex {version} was not checked with ChatGPT voice, so it is off.", { version })
        : tx("This Codex version was not checked with ChatGPT voice, so it is off.");
    case "not_isolated":
      return tx(
        "ChatGPT voice is off. Persi turns off your Codex MCP servers for voice, but one would still start, your Codex config.toml changes its realtime settings, or a .env file in the Codex home folder could add an API key. Rename any MCP server whose name has a character other than letters, digits, hyphens and underscores, such as a dot. Remove those realtime settings or the .env file, then check again.",
      );
  }
}

/** Why the last check did not pass, in plain words, and what the person can do. */
function planVoiceFailureNote(failure: LiveAgentPlanVoiceCheck["failure"], tx: Tx): string {
  switch (failure) {
    case "start":
      return tx(
        "The last check did not pass: Codex did not start ChatGPT voice, so it is off. You can check again.",
      );
    case "credits":
      return tx(
        "The check stopped: your ChatGPT plan could charge credits for voice, so ChatGPT voice is off.",
      );
    case "limit_reached":
      return tx(
        "The check stopped: your ChatGPT plan's voice limit is reached. Check again after it resets.",
      );
    case "connect":
      return tx(
        "The last check did not pass: the voice connection did not open on this Mac. Check your network, then check again.",
      );
    case "not_heard":
      return tx(
        "The last check did not pass: ChatGPT voice did not hear the test sentence as it was said. You can check again.",
      );
    case "handoff":
      return tx(
        "The last check did not pass: Codex took the test sentence as a task and did not stop at once, so ChatGPT voice is off.",
      );
    case "stop":
      return tx(
        "The last check did not pass: ChatGPT voice or Codex did not stop cleanly, so it is off. You can check again.",
      );
    default:
      return tx("The last check did not pass, so ChatGPT voice is off. You can check again.");
  }
}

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
  /** Whether this build offers ChatGPT voice; tests set it so they do not depend on the build. */
  readonly plan?: boolean;
  /** The ChatGPT voice check (`usePlanVoiceCheck`). Without it the choice cannot be made. */
  readonly planCheck?: { readonly view: PlanVoiceCheckView; readonly check: () => void };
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
  const plan = props.plan ?? LIVE_AGENT_PLAN_VOICE;
  const extra = props.extra ?? [];
  const title = tx("Speech to text");
  if (!cloud && !live && !plan && extra.length === 0)
    return (
      <SettingsRow
        id="live-agent-speech"
        title={title}
        literal
        description={tx(ON_THIS_MAC.hint)}
        control={<span className="text-sm font-medium">{tx(ON_THIS_MAC.label)}</span>}
      />
    );
  const saved: string = speechBackendOf(props.config, cloud, extra.length > 0, live, plan);
  const checkView = props.planCheck?.view;
  const planReady = plan && planVoiceSelectable(checkView);
  // A saved option that cannot run now (the local model is missing) is not what runs: Apple's
  // recognizer is, and the option's `below` says why. A saved ChatGPT voice stays shown as
  // chosen even when its check no longer covers this Mac: nothing falls back to this Mac for
  // that, so the row never claims the audio stays here. Its note says how to stop it.
  const backend = extra.some((option) => option.value === saved && option.disabled === true)
    ? "apple"
    : saved;
  const openai = backend === "openai-realtime";
  const talking = backend === LIVE_AGENT_LIVE_VOICE_BACKEND;
  const planTalking = backend === LIVE_AGENT_PLAN_VOICE_BACKEND;
  const keyed = cloud || live;
  const [apple, ...others] = BACKENDS;
  const options = [
    apple!,
    ...extra.map(({ below: _below, ...option }) => option),
    ...(cloud ? others : []),
    ...(live ? [LIVE_VOICE] : []),
    // Shown only while this build offers it; chosen only after its check passed on this Mac.
    ...(plan ? [planReady ? PLAN_VOICE : { ...PLAN_VOICE, disabled: true }] : []),
  ];
  const checking = checkView?.kind === "checking" || checkView?.kind === "reading";
  const lastCheck = shownCheck(checkView);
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
                : option.value === LIVE_AGENT_PLAN_VOICE_BACKEND
                  ? [tx(option.hint), planVoiceBilling(tx)].join(" ")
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
      {plan ? (
        <div
          data-speech-option={LIVE_AGENT_PLAN_VOICE_BACKEND}
          className="max-w-xl space-y-1 px-3 pb-3 text-xs leading-normal text-muted-foreground sm:px-4"
        >
          <p>{planVoiceTested(tx)}</p>
          <p role="status">{planVoiceCheckNote(checkView, tx)}</p>
          {planTalking && !planReady ? (
            <p className="text-warning-foreground">
              {tx(
                "ChatGPT voice is still chosen, but its check has not passed on this Mac as it is now. Check again, or choose On this Mac.",
              )}
            </p>
          ) : null}
          {planTalking ? <p>{planVoiceFallback(tx)}</p> : null}
          {planTalking && !props.config.speak ? (
            <p>{tx("Speak replies is off, so replies show as text.")}</p>
          ) : null}
          {props.planCheck && checkView?.kind !== "unsupported" ? (
            <Button
              size="xs"
              variant="outline"
              disabled={props.busy || checking}
              onClick={props.planCheck.check}
            >
              {lastCheck !== null && lastCheck.state !== "needed"
                ? tx("Check again")
                : tx("Check ChatGPT voice")}
            </Button>
          ) : null}
        </div>
      ) : null}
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
          {planTalking
            ? tx(
                "Not used now: ChatGPT voice uses your ChatGPT plan, not this OpenAI API key. Remove it if you no longer need it.",
              )
            : tx("Not used now: speech runs on this Mac. Remove it if you no longer need it.")}
        </p>
      ) : null}
    </>
  );
}
