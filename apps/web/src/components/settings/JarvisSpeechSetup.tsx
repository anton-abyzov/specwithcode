import {
  LIVE_AGENT_CLOUD_SPEECH,
  speechBackendOf,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useState } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  hasSpeechKey,
  OPENAI_SPEECH_DETAIL,
  OPENAI_SPEECH_LABEL,
  speechBilling,
  speechKeySource,
} from "./jarvisSpeech";
import {
  localSpeechListModel,
  localSpeechMissing,
  LocalSpeechMissingNote,
  retryLocalSpeech,
  type LocalSpeechModel,
} from "./LocalSpeechModel";
import { SpeechKeyWhy } from "./SpeechKeyWhy";
import { MAC_SPEECH_MODEL, SpeechModelList, type SpeechModel } from "./SpeechModelList";

/** Picking a recognizer saves only the preference. The review step asks for audio consent. */
export function JarvisSpeechSetup({
  config,
  local,
  busy,
  save,
}: {
  config: LiveAgentConfig;
  local: LocalSpeechModel | null;
  busy: boolean;
  save: (patch: LiveAgentConfigPatch) => void;
}) {
  const tx = useTx();
  const [draft, setDraft] = useState("");
  const backend = speechBackendOf(config, LIVE_AGENT_CLOUD_SPEECH, !!local);
  const missing = local && localSpeechMissing(config, local);
  const models: SpeechModel[] = [MAC_SPEECH_MODEL];
  if (local) models.push(localSpeechListModel(local, tx));
  if (LIVE_AGENT_CLOUD_SPEECH) {
    models.push({
      id: "openai-realtime",
      kind: "cloud",
      state: "ready",
      name: OPENAI_SPEECH_LABEL,
      detail: OPENAI_SPEECH_DETAIL,
      note: speechBilling(tx),
    });
  }
  return (
    <>
      <SpeechModelList
        label={tx("Speech to text")}
        models={models}
        current={missing || backend === "apple" ? MAC_SPEECH_MODEL.id : backend}
        disabled={busy || local?.pending === true}
        onUse={(id) => {
          setDraft("");
          if (id === MAC_SPEECH_MODEL.id) save({ speechBackend: "apple" });
          else if (id === "openai-realtime" || id === "parakeet-v3") save({ speechBackend: id });
        }}
        onDownload={() => local && retryLocalSpeech(local)}
        onCancel={() => local?.cancel()}
      />
      {missing && <LocalSpeechMissingNote />}
      {local && local.failure !== null && local.status !== null && (
        <p className="text-xs text-error-foreground">{local.failure}</p>
      )}
      {backend === "openai-realtime" && (
        <>
          <p className="text-sm text-muted-foreground">{speechKeySource(config, tx)}</p>
          <SpeechKeyWhy config={config} />
          {!hasSpeechKey(config) && (
            <form
              className="grid gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (busy || !draft.trim()) return;
                setDraft("");
                save({ speechApiKey: draft.trim() });
              }}
            >
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  aria-label={tx("OpenAI API key for speech")}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={tx("OpenAI API key for speech")}
                  disabled={busy}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <Button type="submit" size="sm" variant="outline" disabled={busy || !draft.trim()}>
                  {tx("Save key")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {tx("Saved in this Mac’s secret store. Manage it in Settings > Persi Jarvis.")}
              </p>
            </form>
          )}
        </>
      )}
    </>
  );
}
