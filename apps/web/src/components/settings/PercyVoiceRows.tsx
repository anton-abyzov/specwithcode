import { useTx } from "../../i18n";
import { canHostVoiceCall, voiceHostName } from "../../studio/voiceCallSupport";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { DictationSettings } from "./DictationSettings";
import { searchableSetting } from "./settingsSearch";

/** The voice rows built today: calls with the coordinator, dictation language and mode. */
export function PercyVoiceRows() {
  const tx = useTx();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  return (
    <>
      {canHostVoiceCall() ? (
        <SettingsRow
          {...searchableSetting("voice-calls")}
          description={`Call a project's coordinator and talk, or dictate into its message box. The microphone is on only during a call or dictation, and speech is turned into text on ${voiceHostName()}.`}
          control={
            <Switch
              checked={settings.voiceCallsAllowed}
              onCheckedChange={(checked) => updateSettings({ voiceCallsAllowed: checked })}
              aria-label={tx("Voice calls with the coordinator")}
            />
          }
        />
      ) : null}
      {canHostVoiceCall() ? <DictationSettings /> : null}
    </>
  );
}
