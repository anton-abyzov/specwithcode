import { createFileRoute } from "@tanstack/react-router";

import { QuickAskSettings } from "../components/settings/QuickAskSettings";

function SettingsQuickAskRoute() {
  return <QuickAskSettings />;
}

export const Route = createFileRoute("/settings/quick-ask")({
  component: SettingsQuickAskRoute,
});
