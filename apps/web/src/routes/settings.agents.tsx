import { createFileRoute } from "@tanstack/react-router";

import { AgentInstructionsSettings } from "../components/settings/AgentInstructionsSettings";
import { ProjectDefaultsSettings } from "../components/settings/ProjectDefaultsSettings";
import { SettingsSection } from "../components/settings/settingsLayout";
import { TextGenerationSettings } from "../components/settings/TextGenerationSettings";

function SettingsAgentsRoute() {
  return (
    <AgentInstructionsSettings
      modelSections={
        <>
          <ProjectDefaultsSettings category="general" modelRow="alone" />
          <SettingsSection id="text-generation" title="Text generation">
            <TextGenerationSettings />
          </SettingsSection>
        </>
      }
    />
  );
}

export const Route = createFileRoute("/settings/agents")({
  component: SettingsAgentsRoute,
});
