import { createFileRoute, redirect } from "@tanstack/react-router";

import { AgentInstructionsSettings } from "../components/settings/AgentInstructionsSettings";

/** Rows that moved from this page to Models > Defaults (1709), by anchor. */
const MOVED_TO_MODEL_DEFAULTS = new Set([
  "default-model",
  "default-model-section",
  "text-generation",
  "text-generation-model",
]);

/** Instructions: what every agent is told, and how it answers. */
function SettingsAgentsRoute() {
  return <AgentInstructionsSettings />;
}

export const Route = createFileRoute("/settings/agents")({
  beforeLoad: ({ location }) => {
    const anchor = location.hash.replace(/^#/, "");
    if (!MOVED_TO_MODEL_DEFAULTS.has(anchor)) return;
    throw redirect({
      to: "/settings/model-defaults",
      // Every key is kept so the remembered project and machine survive the move.
      search: { ...location.search } as never,
      hash: anchor,
      replace: true,
      state: { settingsTargetHighlight: true } as never,
    });
  },
  component: SettingsAgentsRoute,
});
