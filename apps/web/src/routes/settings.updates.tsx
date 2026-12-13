import { createFileRoute } from "@tanstack/react-router";

import { UpdatesSettingsPanel } from "../components/settings/UpdatesSettingsPanel";

export const Route = createFileRoute("/settings/updates")({
  component: UpdatesSettingsPanel,
});
