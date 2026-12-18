import { createFileRoute } from "@tanstack/react-router";

import { LiveAgentSettings } from "../components/settings/LiveAgentSettings";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { isThisMachineTarget } from "../connection/desktopLocal";
import { isElectron } from "../env";

function SettingsJarvisRoute() {
  const { environment } = useSettingsScope();
  // A remote selection must never read or configure the local desktop bridge.
  const onThisMac =
    isElectron &&
    environment?.entry.target._tag === "PrimaryConnectionTarget" &&
    isThisMachineTarget(environment.entry);
  return (
    <SettingsPageContainer>
      <LiveAgentSettings onThisMac={onThisMac} />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/settings/jarvis")({ component: SettingsJarvisRoute });
