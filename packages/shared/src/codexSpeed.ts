import type {
  ModelSelection,
  ProviderOptionDescriptor,
  ServerProvider,
  ProviderOptionSelection,
} from "@specweave-studio/contracts";
import { getModelSelectionStringOptionValue } from "./model.ts";

export function codexSpeedDescriptor(descriptors?: ReadonlyArray<ProviderOptionDescriptor>) {
  return descriptors?.find(
    (descriptor) => descriptor.id === "serviceTier" && descriptor.type === "select",
  );
}

export function supportsCodexUltrafast(descriptors?: ReadonlyArray<ProviderOptionDescriptor>) {
  return codexSpeedDescriptor(descriptors)?.options.some(({ id }) => id === "ultrafast") === true;
}

/**
 * The speed a launch named that this model and sign-in do not offer, so the
 * launch can be refused instead of quietly running slower. Standard is never
 * refused: every model runs it, listed or not. A model whose catalog is not
 * known here is not judged; `fitCodexSpeed` drops what it cannot confirm.
 */
export function requestedCodexSpeedUnavailable(
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): string | undefined {
  const tier = options?.find(({ id }) => id === "serviceTier")?.value;
  if (typeof tier !== "string" || tier === "default" || descriptors === undefined) return undefined;
  return codexSpeedDescriptor(descriptors)?.options.some(({ id }) => id === tier)
    ? undefined
    : tier;
}

/** A caller's explicit speed wins. A row contributes speed only to an eligible model. */
export function withTrackEntryCodexSpeed<S extends ModelSelection>(
  selection: S,
  row: ModelSelection,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): S {
  if (selection.options?.some(({ id }) => id === "serviceTier")) return selection;
  if (
    !providers.some(
      ({ instanceId, driver }) => instanceId === selection.instanceId && driver === "codex",
    )
  )
    return selection;
  const value = getModelSelectionStringOptionValue(row, "serviceTier");
  if (value === undefined) return selection;
  const withSpeed = {
    ...selection,
    options: [...(selection.options ?? []), { id: "serviceTier", value }],
  };
  return fitCodexSpeed(withSpeed, providers) === withSpeed ? withSpeed : selection;
}

/** Fit a saved speed to the exact model/account that will run, including a track fallback. */
export function fitCodexSpeed<S extends ModelSelection>(
  selection: S,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): S {
  const speed = getModelSelectionStringOptionValue(selection, "serviceTier");
  if (speed === undefined) return selection;
  const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
  if (provider?.driver !== "codex") return selection;
  const descriptors = provider.models.find(({ slug }) => slug === selection.model)?.capabilities
    ?.optionDescriptors;
  if (codexSpeedDescriptor(descriptors)?.options.some(({ id }) => id === speed)) return selection;
  const { options, ...rest } = selection;
  const remaining = options?.filter(({ id }) => id !== "serviceTier");
  return (remaining?.length ? { ...rest, options: remaining } : rest) as S;
}
