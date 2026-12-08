import { createFileRoute, redirect, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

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
  const hash = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  const navigate = useNavigate();
  const moved = MOVED_TO_MODEL_DEFAULTS.has(hash);
  // A hash-only change on this page may not load the route again; follow it here too.
  useEffect(() => {
    if (!moved) return;
    void navigate({
      to: "/settings/model-defaults",
      hash,
      search: (previous) => previous as never,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true } as never,
    });
  }, [hash, moved, navigate]);
  if (moved) return null;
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
