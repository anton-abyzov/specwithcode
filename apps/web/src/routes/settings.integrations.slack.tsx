import { createFileRoute } from "@tanstack/react-router";

import { SlackTab } from "../components/settings/integrations/SlackTab";

export const Route = createFileRoute("/settings/integrations/slack")({
  component: SlackTab,
});
