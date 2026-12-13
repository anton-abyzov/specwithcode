import { createFileRoute } from "@tanstack/react-router";

import { PercySettingsPanel } from "../components/settings/PercySettingsPanel";

export const Route = createFileRoute("/settings/percy")({
  component: PercySettingsPanel,
});
