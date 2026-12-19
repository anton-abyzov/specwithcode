// Speech to text in Settings > Persi Jarvis over an in-memory config. Query:
//   ?state=<a key of STATES>&theme=light|dark
//   &localmodel=<a key of LOCAL_MODEL_STATES in ../hands-welcome/localSpeech.tsx>   the local
//   model offered too, in that state; &localsaved=1 starts with it as the saved choice
// The `live-*` states force the GPT-Live voice switch on, as a build that offers it would.
// The real row sits in the Persi Jarvis section, beside Speak replies.
// Saves patch the config in memory the way the server does: a key is only reported as saved.
import { LIVE_AGENT_SETTINGS_LABEL } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_DEFAULT_CONFIG,
  speechAudioRecipients,
  speechBackendOf,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AskPersiMark } from "../../src/components/settings/AskPersiMark";
import { ConsentRow } from "../../src/components/settings/LiveAgentSettings";
import { SettingsRow, SettingsSection } from "../../src/components/settings/settingsLayout";
import { SpeechBackendChoice } from "../../src/components/settings/SpeechBackendChoice";
import { localSpeechOption, WithLocalSpeech } from "../../src/components/settings/LocalSpeechModel";
import { useTx } from "../../src/i18n";
import { LocalSpeechHost } from "../hands-welcome/localSpeech";
import { Switch } from "../../src/components/ui/switch";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const base: LiveAgentConfig = {
  ...LIVE_AGENT_DEFAULT_CONFIG,
  enabled: true,
  provider: "openai",
  hasKey: false,
};
const openai = { speechBackend: "openai-realtime" } as const;
const live = { speechBackend: "openai-live" } as const;
const STATES: Record<
  string,
  { cloud: boolean; live?: true; config: LiveAgentConfig; consent?: true }
> = {
  "flag-off": { cloud: false, config: { ...base, ...openai, hasKey: true } },
  "on-this-mac": { cloud: true, config: base },
  "on-this-mac-saved-key": { cloud: true, config: { ...base, hasSpeechKey: true } },
  "openai-no-key": { cloud: true, config: { ...base, ...openai } },
  // The model runs on a ChatGPT plan, which cannot pay for speech.
  "openai-on-plan": { cloud: true, config: { ...base, ...openai, provider: "codex-plan" } },
  "openai-planner-key": { cloud: true, config: { ...base, ...openai, hasKey: true } },
  "openai-own-key": {
    cloud: true,
    config: { ...base, ...openai, provider: "openai-compatible", hasKey: true, hasSpeechKey: true },
  },
  // The consent row below, after the speech choice cleared an earlier agreement.
  "consent-on-this-mac": { cloud: true, config: { ...base, hasKey: true }, consent: true },
  "consent-openai": { cloud: true, config: { ...base, ...openai, hasKey: true }, consent: true },
  "live-on-this-mac": { cloud: true, live: true, config: base },
  "live-voice": { cloud: true, live: true, config: { ...base, ...live, hasKey: true } },
  "consent-live": {
    cloud: true,
    live: true,
    config: { ...base, ...live, hasKey: true },
    consent: true,
  },
};
const picked = STATES[params.get("state") ?? "on-this-mac"] ?? STATES["on-this-mac"]!;
const chosen =
  params.get("localsaved") === "1"
    ? { ...picked, config: { ...picked.config, speechBackend: "parakeet-v3" } }
    : picked;

function Page() {
  const tx = useTx();
  const [config, setConfig] = useState(chosen.config);
  const save = async (patch: LiveAgentConfigPatch) => {
    const { speechApiKey, apiKey: _apiKey, decisionsApiKey: _decisions, ...rest } = patch;
    setConfig((current) => ({
      ...current,
      ...(rest as Partial<LiveAgentConfig>),
      ...(speechApiKey === undefined ? {} : { hasSpeechKey: speechApiKey !== "" }),
    }));
    return true;
  };
  return (
    <main className="mx-auto max-w-3xl p-6" data-state={params.get("state") ?? "on-this-mac"}>
      <SettingsSection
        id="live-agent"
        title={LIVE_AGENT_SETTINGS_LABEL}
        literal
        icon={<AskPersiMark small className="w-4 shrink-0" />}
      >
        <WithLocalSpeech>
          {(local) => (
            <SpeechBackendChoice
              config={config}
              busy={false}
              save={save}
              cloud={chosen.cloud}
              live={chosen.live === true}
              extra={local ? [localSpeechOption(local, config, tx)] : []}
            />
          )}
        </WithLocalSpeech>
        {chosen.consent ? (
          <ConsentRow
            recipients={[
              "OpenAI",
              ...speechAudioRecipients(config, chosen.cloud, chosen.live === true),
            ]}
            consented={false}
            changed
            speechChanged={
              speechBackendOf(config, chosen.cloud, false, chosen.live === true) !== "apple"
            }
            speech={speechBackendOf(config, chosen.cloud, false, chosen.live === true)}
            audio={speechAudioRecipients(config, chosen.cloud, chosen.live === true)}
            statusRead
            disabled={false}
            onRetry={() => undefined}
            onAgree={() => undefined}
          />
        ) : null}
        <SettingsRow
          id="live-agent-speak"
          title="Speak replies"
          description="Off by default. Reads short replies aloud with your Mac voice. Listening pauses while it speaks."
          control={
            <Switch
              checked={config.speak}
              aria-label="Speak replies"
              onCheckedChange={(speak) => void save({ speak })}
            />
          }
        />
      </SettingsSection>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <LocalSpeechHost>
    <Page />
  </LocalSpeechHost>,
);
