import { Link } from "@tanstack/react-router";

import { useTx } from "../../i18n";
import { canHostVoiceCall } from "../../studio/voiceCallSupport";
import { Button } from "../ui/button";
import { AideSetting } from "./AideSetting";
import { PercySharedSetting } from "./PercySharedSetting";
import { PercyVoiceRows } from "./PercyVoiceRows";
import {
  SettingsCompactDescriptions,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { keybindingSearchAnchorId } from "./settingsSearch";

/*
 * Voice follows the groups of the voice design (thread report
 * 2026-12-06-voice-percy-live-conversation-car), in this order: Talk to,
 * Engine, Reply voice, Listening, Hands-free. Listening holds the rows built
 * today; the others arrive with the voice increment and take their place in
 * the Voice section without moving a row.
 */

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

/** Percy: what the assistant can do, hear and reach on this account and machine. */
export function PercySettingsPanel() {
  return (
    <SettingsCompactDescriptions>
      <SettingsPageContainer>
        <SettingsSection id="personal-assistant" title="Assistant">
          <AideSetting />
          <PercySharedSetting />
        </SettingsSection>

        <SettingsSection id="percy-voice" title="Voice">
          {/* Listening: the rows built today. */}
          <PercyVoiceRows />
          {canHostVoiceCall() ? <DictationShortcutLink /> : null}
          {/* Room for Talk to, Engine, Reply voice and Hands-free. */}
          <SettingsRow
            title="More voice settings"
            description="Who you talk to, the voice engine and its key, the reply voice and hands-free will be set here."
          />
        </SettingsSection>

        <SettingsSection id="percy-photos" title="Photos">
          {/* Room for the photo-approval setting (decision_percy_front_door). */}
          <SettingsRow
            title="Photo approval"
            description="Whether photos you send Percy need your approval will be set here."
          />
        </SettingsSection>
      </SettingsPageContainer>
    </SettingsCompactDescriptions>
  );
}
