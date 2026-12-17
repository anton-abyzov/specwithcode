import type {
  ModelSelection,
  ProviderOptionDescriptor,
  ServerProvider,
  ProviderOptionSelection,
} from "@specweave-studio/contracts";

// Type-only imports keep this module free of runtime contracts code, so tests
// that mock `@specweave-studio/contracts` can still load what imports it.
const getModelSelectionStringOptionValue = (
  selection: ModelSelection,
  id: string,
): string | undefined => {
  const value = selection.options?.find((option) => option.id === id)?.value;
  return typeof value === "string" ? value : undefined;
};

type SelectDescriptor = Extract<ProviderOptionDescriptor, { readonly type: "select" }>;

/** The Codex speed choice (`serviceTier`) a model's catalog lists, if any. */
export function codexSpeedDescriptor(
  descriptors?: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): SelectDescriptor | undefined {
  return descriptors?.find(
    (descriptor): descriptor is SelectDescriptor =>
      descriptor.id === "serviceTier" && descriptor.type === "select",
  );
}

export function supportsCodexUltrafast(
  descriptors?: ReadonlyArray<ProviderOptionDescriptor> | undefined,
) {
  return codexSpeedDescriptor(descriptors)?.options.some(({ id }) => id === "ultrafast") === true;
}

/**
 * The speed a launch named explicitly that the catalog does not confirm for
 * this model and sign-in, so the launch is refused instead of quietly running
 * slower. Standard is never refused: every model runs it, listed or not. A
 * model missing from the catalog, or with no speed choice, confirms nothing,
 * so an explicit Fast or Ultrafast is refused there too (1570 AC-03). Saved or
 * inherited speeds are fitted with `fitCodexSpeed` instead.
 */
export function requestedCodexSpeedUnavailable(
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): string | undefined {
  const tier = requestedCodexSpeed(options);
  if (tier === undefined) return undefined;
  return codexSpeedDescriptor(descriptors)?.options.some(({ id }) => id === tier)
    ? undefined
    : tier;
}

/** `options` without a `serviceTier: "default"` the model's catalog does not list. */
export function withoutUnlistedCodexStandard(
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (
    options === undefined ||
    !options.some(({ id, value }) => id === "serviceTier" && value === "default") ||
    codexSpeedDescriptor(descriptors)?.options.some(({ id }) => id === "default")
  )
    return options;
  // Only the Standard entries go: a second, faster entry is still checked.
  const rest = options.filter(({ id, value }) => !(id === "serviceTier" && value === "default"));
  return rest.length === 0 ? undefined : rest;
}

/** An explicit speed above Standard in `options`, the one a launch must not silently drop. */
export function requestedCodexSpeed(
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
): string | undefined {
  const tier = options?.find(({ id }) => id === "serviceTier")?.value;
  return typeof tier === "string" && tier !== "default" ? tier : undefined;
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
  const fitted = fitCodexSpeed(withSpeed, providers);
  return fitted.options?.some(({ id }) => id === "serviceTier") ? fitted : selection;
}

/**
 * The speed a saved one runs at on a model: itself where listed, Fast for an
 * unlisted Ultrafast where Fast is listed, otherwise none (Standard). Track
 * rows show this, so the row and the launch agree.
 */
export function fittedCodexSpeed(
  saved: string | undefined,
  descriptor: SelectDescriptor | undefined,
): string | undefined {
  if (saved === undefined || descriptor === undefined) return undefined;
  if (descriptor.options.some(({ id }) => id === saved)) return saved;
  return saved === "ultrafast" && descriptor.options.some(({ id }) => id === "priority")
    ? "priority"
    : undefined;
}

/**
 * Fit a saved speed to the exact model/account that will run, including a track
 * fallback. A saved Ultrafast steps down to Fast where only Fast is listed;
 * any other unlisted speed is dropped (Standard).
 */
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
  const fitted = fittedCodexSpeed(speed, codexSpeedDescriptor(descriptors));
  if (fitted === speed) return selection;
  if (fitted !== undefined)
    return {
      ...selection,
      options: selection.options?.map((option) =>
        option.id === "serviceTier" ? { ...option, value: fitted } : option,
      ),
    };
  const { options, ...rest } = selection;
  const remaining = options?.filter(({ id }) => id !== "serviceTier");
  return (remaining?.length ? { ...rest, options: remaining } : rest) as S;
}
