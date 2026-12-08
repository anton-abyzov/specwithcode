import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId } from "@specweave-studio/contracts";

import { ModelOverviewPanel } from "../components/settings/ModelOverviewPanel";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";

/** Models > Overview: one machine's tracks and providers at a glance (1709). */
function SettingsModelOverviewRoute() {
  const { environment, scope } = useSettingsScope();
  if (!environment) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {scope.kind === "environment"
          ? `Reconnect ${scope.label} to see its models.`
          : "Connect an environment to see its models."}
      </p>
    );
  }
  return <ModelOverviewPanel environment={environment} />;
}

export const Route = createFileRoute("/settings/model-overview")({
  validateSearch: (raw: Record<string, unknown>) => ({
    ...(typeof raw.environmentId === "string" && raw.environmentId.trim()
      ? { environmentId: EnvironmentId.make(raw.environmentId) }
      : {}),
  }),
  component: SettingsModelOverviewRoute,
});
