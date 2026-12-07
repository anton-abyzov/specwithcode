import type { EnvironmentId } from "@specweave-studio/contracts";
import { useMemo } from "react";

import { cloudEnvironments } from "../state/cloudEnvironments";
import { useEnvironmentQuery } from "../state/query";
import { cloudPickerText } from "./cloudEnvironments.logic";

/**
 * The machine picker's line for cloud environments this machine created
 * (1648), keyed by the VM's environment id: "sleeping, work sent to it wakes it".
 * `hostEnvironmentId` is this machine when its server answers cloudEnvironments.*
 * and this connection holds the settings scope (the list is a guarded read, which
 * would otherwise ask for the scope).
 */
export function useCloudPickerHints(
  hostEnvironmentId: EnvironmentId | null,
): ReadonlyMap<string, string> {
  const list = useEnvironmentQuery(
    hostEnvironmentId === null
      ? null
      : cloudEnvironments.list({ environmentId: hostEnvironmentId, input: {} }),
  );
  const environments = list.data?.environments;
  return useMemo(() => {
    const hints = new Map<string, string>();
    for (const environment of environments ?? []) {
      const text = cloudPickerText(environment);
      if (text !== null && environment.environmentId !== null)
        hints.set(environment.environmentId, text);
    }
    return hints;
  }, [environments]);
}
