import { Link } from "@tanstack/react-router";

import { useTx } from "../../i18n";
import { canHostVoiceCall } from "../../studio/voiceCallSupport";
import { Button } from "../ui/button";
import { AideSetting } from "./AideSetting";
import { PercySharedSetting } from "./PercySharedSetting";
import { LiveVoiceKeySetting } from "./LiveVoiceKeySetting";
import { LockedPhoneVoiceSetting } from "./LockedPhoneVoiceSetting";
import { PercyVoiceRows } from "./PercyVoiceRows";
import {
  SettingsCompactDescriptions,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { keybindingSearchAnchorId } from "./settingsSearch";

function DictationShortcutLink() {
  const tx = useTx();
  return (
    <SettingsRow
      title="Dictation keyboard shortcut"
      description="Set with the other shortcuts on the Keybindings page."
      control={
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              to="/settings/keybindings"
              hash={keybindingSearchAnchorId("composer.dictation.toggle")}
              state={{ settingsTargetHighlight: true }}
            />
          }
        >
          {tx("Open Keybindings")}
        </Button>
      }
    />
  );
}

/** Persi: what the assistant can do, hear and reach on this account and machine. */
export function PercySettingsPanel() {
  return (
    <SettingsCompactDescriptions>
      <SettingsPageContainer>
        <SettingsSection id="personal-assistant" title="Assistant">
          <AideSetting />
          <PercySharedSetting />
        </SettingsSection>

        <SettingsSection id="percy-voice" title="Voice">
          <PercyVoiceRows />
          {canHostVoiceCall() ? <DictationShortcutLink /> : null}
          <LiveVoiceKeySetting />
          <LockedPhoneVoiceSetting />
        </SettingsSection>
      </SettingsPageContainer>
    </SettingsCompactDescriptions>
  );
}
