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
 * Voice follows the voice design (thread report
 * 2026-12-06-voice-percy-live-conversation-car, engine list settled by the Mac
 * tests of December 6, 2026). Built today: voice calls and dictation language
 * and mode. The rest arrives with the voice increment and takes its place in
 * the Voice section without moving a row; until then one line names it.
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
          {/* Listening: the rows built today. */}
          <PercyVoiceRows />
          {canHostVoiceCall() ? <DictationShortcutLink /> : null}
          {/*
           * Room for, in this order: Talk to (Persi or a coordinator), Engine
           * (Built-in, GPT-Live, Gemini Live), its API key (kept on the machine,
           * never shown again), monthly spend limit ($10 default), Speak replies
           * (Short or Full) and Locked iPhone (off by default). Approvals stay a
           * tap, so no voice-approval switch.
           */}
          <SettingsRow
            title="More voice settings"
            description="Who you talk to, the voice engine (Built-in, GPT-Live or Gemini Live) with its key and monthly spend limit, how replies are spoken, and voice on a locked iPhone will be set here."
          />
        </SettingsSection>

        <SettingsSection id="percy-photos" title="Photos">
          {/* Room for the photo-approval setting (decision_percy_front_door). */}
          <SettingsRow
            title="Photo approval"
            description="Whether photos you send Persi need your approval will be set here."
          />
        </SettingsSection>
      </SettingsPageContainer>
    </SettingsCompactDescriptions>
  );
}
