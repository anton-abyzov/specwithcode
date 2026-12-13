import { useLayoutEffect, useMemo } from "react";

import { useSettingsProjectGroups } from "../components/settings/useSettingsProjectGroups";
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import {
  buildLocalProjectMembership,
  publishLocalProjectMembership,
} from "../notificationProjectScope";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";

/**
 * Publishes which projects live on this machine for "Projects on this machine" alerts,
 * from the same groups the sidebar lists. Mounted once, by the notification coordinator;
 * delivery reads it at the last moment.
 */
export function usePublishLocalProjectMembership(): void {
  const groups = useSettingsProjectGroups();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const membership = useMemo(() => {
    // A sandbox on this device (desktop-local, WSL) is a copy here, as in the sidebar.
    const desktopLocal = new Set(
      environments
        .filter((entry) => entry.entry && isDesktopLocalConnectionTarget(entry.entry.target))
        .map((entry) => entry.environmentId),
    );
    return buildLocalProjectMembership({
      groups,
      primaryEnvironmentId,
      isDesktopLocalEnvironment: (id) => desktopLocal.has(id),
    });
  }, [environments, groups, primaryEnvironmentId]);
  useLayoutEffect(() => {
    publishLocalProjectMembership(membership);
  }, [membership]);
  useLayoutEffect(() => () => publishLocalProjectMembership(null), []);
}
