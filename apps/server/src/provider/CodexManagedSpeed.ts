import type { ServerProviderModel } from "@specweave-studio/contracts";

/**
 * A managed Codex sign-in (ChatGPT subscription sharing) runs every turn at
 * Standard: the adapter sends no `serviceTier` on it (`omitServiceTier`),
 * because token sharing did not accept one when it shipped (1.0.5). The
 * catalog still lists each model's tiers, so they are moved out of the
 * selectable options into `unavailableSpeed`, which the composer shows
 * disabled with the reason and the fix (1570). Nothing reads
 * `unavailableSpeed` as something to send.
 */
export const MANAGED_SPEED_REASON =
  "This Codex account signs in through SpecWithCode, which runs every turn at Standard speed.";
export const MANAGED_SPEED_FIX =
  "To use Fast or Ultrafast, run `codex login` in a terminal on this machine, then add Codex in Settings > Providers > Add provider. That Codex uses the Codex CLI sign-in.";

export function withManagedSpeedUnavailable(model: ServerProviderModel): ServerProviderModel {
  const descriptors = model.capabilities?.optionDescriptors;
  if (model.capabilities === null || model.capabilities === undefined || !descriptors) return model;
  const speed = descriptors.find((descriptor) => descriptor.id === "serviceTier");
  if (speed === undefined) return model;
  const optionDescriptors = descriptors.filter((descriptor) => descriptor.id !== "serviceTier");
  const faster =
    speed.type === "select" ? speed.options.filter((option) => option.id !== "default") : [];
  return {
    ...model,
    capabilities: {
      ...model.capabilities,
      optionDescriptors,
      ...(faster.length === 0
        ? {}
        : {
            unavailableSpeed: {
              options: speed.type === "select" ? speed.options : [],
              reason: MANAGED_SPEED_REASON,
              fix: MANAGED_SPEED_FIX,
            },
          }),
    },
  };
}
