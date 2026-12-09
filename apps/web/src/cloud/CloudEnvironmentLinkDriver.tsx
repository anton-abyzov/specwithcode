import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import { useEffect } from "react";

import { cloudEnvironments } from "../state/cloudEnvironments";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useCloudLinkDriver } from "./useCloudLinkDriver";

/** How often a signed-in window checks for a VM that waits to link (a launch may wake one). */
const WATCH_EVERY_MS = 30_000;
const keepSlots = () => {};

/**
 * Mounted once per signed-in window (1648). A cloud VM woken by a launch, or
 * created from another tab, links through this machine with the window's
 * Connect sign-in, so it must not depend on Settings being open. Only this
 * window's own machine, and only with the settings scope (the list is guarded).
 */
export function CloudEnvironmentLinkDriver() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(primaryEnvironmentId);
  const capable = environment?.serverConfig?.environment.capabilities.cloudEnvironments === true;
  const canWrite = useEnvironmentScope(primaryEnvironmentId, AuthSettingsWriteScope);
  const hostEnvironmentId = capable && canWrite ? primaryEnvironmentId : null;
  const list = useEnvironmentQuery(
    hostEnvironmentId === null
      ? null
      : cloudEnvironments.list({ environmentId: hostEnvironmentId, input: {} }),
  );
  const refresh = list.refresh;
  useEffect(() => {
    if (hostEnvironmentId === null) return;
    const timer = setInterval(refresh, WATCH_EVERY_MS);
    return () => clearInterval(timer);
  }, [hostEnvironmentId, refresh]);
  // Without any VM, SSH host or slot to free there is nothing to hand over; skip the relay read too.
  const snapshot =
    list.data !== null &&
    (list.data.environments.length > 0 ||
      list.data.pendingUnlinks > 0 ||
      (list.data.sshHosts?.length ?? 0) > 0)
      ? list.data
      : null;
  useCloudLinkDriver(hostEnvironmentId, snapshot, keepSlots, refresh);
  return null;
}
