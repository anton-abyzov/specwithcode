/**
 * Machines `environmentId` created itself: cloud environments and SSH hosts
 * (1724). They are managed from their own fleet row, so the join card does
 * not offer them. Read only where the cloud list is readable without asking
 * for a scope, as Settings > Machines > Cloud environments reads it.
 */
import {
  AuthSettingsWriteScope,
  type CloudEnvironmentsSnapshot,
  type EnvironmentId,
} from "@specweave-studio/contracts";
import { useMemo } from "react";

import { cloudEnvironments } from "../state/cloudEnvironments";
import { useEnvironment } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";

const NONE: ReadonlySet<EnvironmentId> = new Set();

export function managedMachineIds(
  snapshot: CloudEnvironmentsSnapshot | null | undefined,
): ReadonlySet<EnvironmentId> {
  if (!snapshot) return NONE;
  const ids = [
    ...snapshot.environments.map((entry) => entry.environmentId),
    ...(snapshot.sshHosts ?? []).map((host) => host.environmentId),
  ].filter((id): id is string => id !== null && id !== "");
  return ids.length === 0 ? NONE : new Set(ids as EnvironmentId[]);
}

export function useManagedMachineIds(
  environmentId: EnvironmentId | null,
): ReadonlySet<EnvironmentId> {
  const machine = useEnvironment(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const readable =
    environmentId !== null &&
    canWrite &&
    machine?.serverConfig?.environment.capabilities.cloudEnvironments === true;
  const list = useEnvironmentQuery(
    readable ? cloudEnvironments.list({ environmentId, input: {} }) : null,
  );
  return useMemo(() => managedMachineIds(list.data), [list.data]);
}
