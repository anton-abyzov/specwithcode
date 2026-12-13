import { createFileRoute } from "@tanstack/react-router";

import { MachineDifferenceNote } from "../components/settings/MachineDifferenceNote";
import { ProjectDefaultsSettings } from "../components/settings/ProjectDefaultsSettings";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { TextGenerationSettings } from "../components/settings/TextGenerationSettings";

/**
 * Models > Defaults (1709): the model a new thread starts on and the one that
 * writes titles and other generated text, moved from the Agents page with the
 * same scopes. Where machines differ, each row says which runs which.
 */
function SettingsModelDefaultsRoute() {
  return (
    <SettingsPageContainer>
      <ProjectDefaultsSettings category="general" modelRow="alone" />
      <MachineDifferenceNote settingKey="defaultModelSelection" title="Default model" />
      <SettingsSection id="text-generation" title="Text generation">
        <TextGenerationSettings />
      </SettingsSection>
      <MachineDifferenceNote
        settingKey="textGenerationModelSelection"
        title="Text generation model"
      />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/settings/model-defaults")({
  component: SettingsModelDefaultsRoute,
});
