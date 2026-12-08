import { createFileRoute, Link } from "@tanstack/react-router";
import { EnvironmentId } from "@specweave-studio/contracts";
import { useMemo } from "react";

import { useTx } from "../i18n";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsPageContainer, useRelativeTimeTick } from "../components/settings/settingsLayout";
import { UsageLimitsSection } from "../components/usage/UsageLimitsSection";

/** Models > Usage: the picked machine's provider limits; the full sheet is one click away (1709). */
function SettingsModelUsageRoute() {
  const tx = useTx();
  const { environment, scope } = useSettingsScope();
  const now = useRelativeTimeTick(60_000);
  const selected = useMemo(
    () => (environment ? new Set([environment.environmentId]) : null),
    [environment],
  );
  if (!environment || !selected) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {scope.kind === "environment"
          ? `Reconnect ${scope.label} to see its usage.`
          : "Connect an environment to see its usage."}
      </p>
    );
  }
  return (
    <SettingsPageContainer width="wide" className="gap-4">
      <div className="flex justify-end">
        <Link to="/usage" className="text-xs font-medium text-primary hover:underline">
          {tx("Open full usage")}
        </Link>
      </div>
      <UsageLimitsSection selectedEnvironmentIds={selected} now={now} />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/settings/model-usage")({
  validateSearch: (raw: Record<string, unknown>) => ({
    ...(typeof raw.environmentId === "string" && raw.environmentId.trim()
      ? { environmentId: EnvironmentId.make(raw.environmentId) }
      : {}),
  }),
  component: SettingsModelUsageRoute,
});
