/**
 * The Routines list's Provider filter choices: each provider instance a routine
 * runs on, with its mark (bundled logo, registry icon, or initials) and
 * "Off" / "Not installed" when it cannot run (1571).
 */
import { ProviderDriverKind } from "@specweave-studio/contracts";
import type { ReactNode } from "react";

import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerAvailabilityMark } from "../usage/usageProviderFilter";
import { type RoutineListEntry, routineFilterChoices } from "./routineList.logic";

export interface RoutineProviderChoice {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly mark: string | null;
}

export function routineProviderChoices(
  entries: readonly RoutineListEntry[],
): RoutineProviderChoice[] {
  const identities = new Map(
    entries.flatMap((entry) =>
      entry.providerIdentity ? [[entry.providerKey, entry.providerIdentity] as const] : [],
    ),
  );
  return routineFilterChoices(entries, (entry) => ({
    key: entry.providerKey,
    label: entry.providerLabel,
  })).map((choice) => {
    const identity = identities.get(choice.key);
    return {
      ...choice,
      icon: (
        <ProviderInstanceIcon
          driverKind={ProviderDriverKind.make(identity?.driverKind ?? choice.key)}
          displayName={choice.label}
          acpRegistryAgentId={identity?.acpRegistryAgentId}
          acpRegistryIconUrl={identity?.acpRegistryIconUrl}
          openModelPreset={identity?.openModelPreset}
          className="size-4"
          iconClassName="size-3.5"
        />
      ),
      mark: identity ? providerAvailabilityMark([identity]) : null,
    };
  });
}
