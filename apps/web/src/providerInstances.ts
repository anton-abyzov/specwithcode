/**
 * Instance-aware view over the wire `ServerProvider[]`.
 *
 * The wire carries one `ServerProvider` per *configured instance* — the
 * default built-in codex instance, a user-authored `codex_personal`, an
 * unavailable shadow for a fork driver, etc. Legacy UI code collapsed these
 * into a single bucket per built-in driver via `.find((p) => p.driver === kind)`,
 * which silently dropped every custom instance after the first. This module
 * replaces that pattern with `ProviderInstanceEntry[]`, keyed on
 * `ProviderInstanceId`, so the model picker, settings list, and composer
 * can treat built-in and custom instances uniformly.
 *
 * @module providerInstances
 */
import {
  DEFAULT_MODEL_BY_PROVIDER,
  defaultInstanceIdForDriver,
  localAcpAgentIdForCommand,
  resolveProviderInstanceEnabled,
  type ModelSelection,
  type ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
  type ServerProviderState,
} from "@specweave-studio/contracts";
import {
  isDefaultProviderInstance,
  isProviderInstanceAmbiguous,
  normalizeProviderAccentColor,
  providerInstanceAccountLabel,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@specweave-studio/client-runtime/state/provider-instance-display";
import { reviewOnlyModel } from "@specweave-studio/shared/regularTrack";

export {
  isDefaultProviderInstance,
  isProviderInstanceAmbiguous,
  normalizeProviderAccentColor,
  providerInstanceAccountLabel,
  shouldShowInstanceBadge,
};

/**
 * Local-only placeholder used while a draft has no provider it can safely
 * target. It must never be persisted or dispatched; the composer disables
 * send until a live provider replaces it.
 */
export const NO_PROVIDER_MODEL_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("studio_no_provider"),
  model: "",
};

/**
 * UI-facing projection of one configured provider instance. Carries the
 * snapshot verbatim for callers that need server-side fields we don't
 * hoist here, plus the precomputed `instanceId` / `driverKind` /
 * `displayName` used by every picker and settings view.
 */
export interface ProviderInstanceEntry {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  /** Registry identity used to resolve the official icon for generic ACP instances. */
  readonly acpRegistryAgentId?: string | undefined;
  /** Catalog-advertised icon URL. The renderer still applies the official-CDN allowlist. */
  readonly acpRegistryIconUrl?: string | undefined;
  /** The open-model preset a Claude Code instance was made from, for the vendor's mark. */
  readonly openModelPreset?: string | undefined;
  /** Where an ACP instance's agent comes from: the user's own command or a Studio-managed install. */
  readonly acpSource?: "local" | "registry" | undefined;
  readonly continuationGroupKey?: string | undefined;
  readonly enabled: boolean;
  readonly installed: boolean;
  readonly status: ServerProviderState;
  /**
   * True when this entry is the default instance for its driver kind —
   * i.e. its instance id equals `defaultInstanceIdForDriver(driverKind)`.
   * The settings panel and picker sort defaults before customs.
   */
  readonly isDefault: boolean;
  /** True when `availability === "unavailable"` is absent or "available". */
  readonly isAvailable: boolean;
  readonly snapshot: ServerProvider;
  readonly models: ReadonlyArray<ServerProviderModel>;
}

export type ProviderCatalogAvailability = "loading" | "ready" | "unavailable" | "unconfigured";

/**
 * Keep a provider catalogue that has not arrived yet distinct from a loaded
 * catalogue with no usable entries. Environment config streams are reactive:
 * treating their initial `null` as a final empty list strands otherwise
 * recoverable threads behind a misleading "no providers" state.
 */
export function resolveProviderCatalogAvailability(input: {
  readonly catalogLoaded: boolean;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly selectedEntry: ProviderInstanceEntry | undefined;
}): ProviderCatalogAvailability {
  if (!input.catalogLoaded) return "loading";
  if (input.selectedEntry !== undefined) return "ready";
  return input.entries.length === 0 ? "unconfigured" : "unavailable";
}

/**
 * Whether an instance can currently contribute models to an interactive picker.
 *
 * Disabling an instance updates `enabled` independently, while its previous
 * `ready` probe status can remain in the streamed snapshot until reconciliation.
 */
export function isProviderInstancePickerReady(entry: ProviderInstanceEntry): boolean {
  return entry.enabled && entry.isAvailable && entry.status === "ready";
}

/** Whether the user may deliberately select an installed provider. */
export function isProviderInstancePickerSelectable(entry: ProviderInstanceEntry): boolean {
  // A probe warning (including quota telemetry) is advisory for a deliberate
  // selection. Installation, sign-in and explicit availability still gate it.
  return (
    entry.enabled &&
    entry.installed &&
    entry.isAvailable &&
    entry.snapshot.auth.status !== "unauthenticated" &&
    (entry.status === "ready" || entry.status === "warning")
  );
}

/** Picker rails contain configured, enabled instances only. */
export function isProviderInstancePickerVisible(entry: ProviderInstanceEntry): boolean {
  return entry.enabled;
}

/**
 * Project the wire `ServerProvider[]` into instance entries, one per
 * configured instance. Preserves the server's ordering (which sources
 * from `deriveProviderInstanceConfigMap` — explicit `providerInstances.*`
 * first, synthesized defaults after) so callers that want "default first"
 * should sort with `sortProviderInstanceEntries` below.
 */
export function deriveProviderInstanceEntries(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ProviderInstanceEntry> {
  return providers.map((snapshot) => {
    const instanceId = snapshot.instanceId;
    const driverKind = snapshot.driver;
    const defaultId = defaultInstanceIdForDriver(driverKind);
    const isDefault = instanceId === defaultId;
    return {
      instanceId,
      driverKind,
      displayName: resolveProviderInstanceDisplayName(snapshot),
      accentColor: normalizeProviderAccentColor(snapshot.accentColor),
      ...(driverKind === "acpRegistry" && snapshot.iconUrl
        ? { acpRegistryIconUrl: snapshot.iconUrl }
        : {}),
      ...(snapshot.openModelPreset ? { openModelPreset: snapshot.openModelPreset } : {}),
      continuationGroupKey: snapshot.continuation?.groupKey,
      enabled: snapshot.enabled,
      installed: snapshot.installed,
      status: snapshot.status,
      isDefault,
      isAvailable: snapshot.availability !== "unavailable",
      snapshot,
      models: snapshot.models,
    } satisfies ProviderInstanceEntry;
  });
}

/**
 * Project several environments' `ServerProvider[]` into a nested
 * `environmentId → instanceId → entry` lookup.
 *
 * Instance ids are per-environment routing keys, and `defaultInstanceIdForDriver`
 * makes the default id literally the driver slug, so every environment running
 * the same driver reports the same id. Flattening across environments would
 * clobber entries and mis-resolve accent colors; lookups must stay scoped to
 * the thread's own environment.
 */
export function deriveProviderEntriesByEnvironment(
  providersByEnvironment: Iterable<
    readonly [
      string,
      ReadonlyArray<ServerProvider>,
      Pick<ServerSettings, "providerInstances" | "providers">?,
    ]
  >,
): ReadonlyMap<string, ReadonlyMap<string, ProviderInstanceEntry>> {
  const byEnvironment = new Map<string, ReadonlyMap<string, ProviderInstanceEntry>>();
  for (const [environmentId, providers, settings] of providersByEnvironment) {
    const derived = deriveProviderInstanceEntries(providers);
    const entries = settings ? applyProviderInstanceSettings(derived, settings) : derived;
    byEnvironment.set(
      environmentId,
      new Map(entries.map((entry) => [entry.instanceId as string, entry] as const)),
    );
  }
  return byEnvironment;
}

/**
 * Overlay the current settings configuration onto streamed provider snapshots.
 * Provider probes can briefly retain their previous `enabled` value after a
 * settings write, so picker visibility must follow settings rather than waiting
 * for probe reconciliation.
 *
 * Only built-in default instances have a legacy `providers` entry. Every
 * other instance exists through `providerInstances`; if it is absent there,
 * its streamed snapshot is stale (for example immediately after deletion)
 * and is treated as disabled.
 */
export function applyProviderInstanceSettings(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  settings: Pick<ServerSettings, "providerInstances" | "providers">,
): ReadonlyArray<ProviderInstanceEntry> {
  const legacyProviders = settings.providers as Readonly<
    Record<string, { readonly enabled?: boolean } | undefined>
  >;

  const applied = entries.map((entry) => {
    const explicitInstance = Object.hasOwn(settings.providerInstances, entry.instanceId)
      ? settings.providerInstances[entry.instanceId]
      : undefined;
    const legacyProvider = Object.hasOwn(legacyProviders, entry.driverKind)
      ? legacyProviders[entry.driverKind]
      : undefined;
    const enabled = explicitInstance
      ? resolveProviderInstanceEnabled(explicitInstance)
      : entry.isDefault && legacyProvider
        ? (legacyProvider.enabled ?? entry.enabled)
        : false;
    if (entry.driverKind !== "acpRegistry" || explicitInstance === undefined) {
      return enabled === entry.enabled ? entry : { ...entry, enabled };
    }
    const config =
      explicitInstance.config !== null && typeof explicitInstance.config === "object"
        ? (explicitInstance.config as Readonly<Record<string, unknown>>)
        : null;
    const agentId = acpAgentIdForInstanceConfig(explicitInstance.config);
    if (config?.source === "local") {
      return {
        ...entry,
        enabled,
        acpRegistryAgentId: agentId,
        acpRegistryIconUrl: undefined,
        acpSource: "local" as const,
      };
    }
    const iconUrl = config?.registryIconUrl;
    return {
      ...entry,
      enabled,
      acpSource: "registry" as const,
      ...(agentId ? { acpRegistryAgentId: agentId } : {}),
      ...(typeof iconUrl === "string" && iconUrl.trim()
        ? { acpRegistryIconUrl: iconUrl.trim() }
        : {}),
    };
  });
  return labelSharedAcpAgentSources(applied);
}

/**
 * The ACP agent an `acpRegistry` instance config runs. A local install counts
 * only when it is recognisably Copilot or DeepSeek Harness; other local
 * commands have no agent id.
 */
export function acpAgentIdForInstanceConfig(config: unknown): string | undefined {
  if (config === null || typeof config !== "object") return undefined;
  const { agentId, source, commandPath } = config as Readonly<Record<string, unknown>>;
  if (source === "local") {
    return (
      localAcpAgentIdForCommand(
        typeof agentId === "string" ? agentId : null,
        typeof commandPath === "string" ? commandPath : null,
      ) ?? undefined
    );
  }
  return typeof agentId === "string" && agentId.trim() ? agentId.trim() : undefined;
}

/**
 * Stable regroup: items sharing a key move up next to the first item with
 * that key; items without a key stay where they are relative to the groups.
 */
export function groupBySharedKey<T>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string | undefined,
): T[] {
  const groups = new Map<unknown, T[]>();
  for (const item of items) {
    const key = keyOf(item) ?? item;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].flat();
}
const ACP_SOURCE_QUALIFIERS = {
  local: { label: "your install", present: /\b(?:your|local|install(?:ed)?)\b/iu },
  registry: { label: "Persi-managed", present: /\bmanaged\b/iu },
} as const;

/**
 * Two enabled instances can run the same ACP agent, one from the user's own
 * install and one Studio manages. Same glyph, near-identical names: say which
 * is which unless the name already does.
 */
function labelSharedAcpAgentSources(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<ProviderInstanceEntry> {
  const sourcesByAgent = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.enabled || !entry.acpRegistryAgentId || !entry.acpSource) continue;
    const sources = sourcesByAgent.get(entry.acpRegistryAgentId) ?? new Set<string>();
    sources.add(entry.acpSource);
    sourcesByAgent.set(entry.acpRegistryAgentId, sources);
  }
  return entries.map((entry) => {
    if (!entry.enabled || !entry.acpRegistryAgentId || !entry.acpSource) return entry;
    if ((sourcesByAgent.get(entry.acpRegistryAgentId)?.size ?? 0) < 2) return entry;
    const qualifier = ACP_SOURCE_QUALIFIERS[entry.acpSource];
    if (qualifier.present.test(entry.displayName)) return entry;
    return { ...entry, displayName: `${entry.displayName} (${qualifier.label})` };
  });
}

/**
 * Sort instance entries so the default instance of each driver kind appears
 * before any custom instances of the same kind. Within a kind, custom
 * instances keep their settings-author order (which is how the server
 * emits them), except that instances running the same ACP agent (a local
 * Copilot install and the managed one) sit together. Stable across kinds:
 * entries retain the server's cross-driver ordering.
 */
export function sortProviderInstanceEntries(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<ProviderInstanceEntry> {
  // Group by driver kind preserving first-appearance order, then emit
  // default-first within each kind. Using a Map keeps the "first-seen"
  // semantics for kinds whose default instance is absent (unusual but
  // possible during the migration).
  const byKind = new Map<ProviderDriverKind, ProviderInstanceEntry[]>();
  for (const entry of entries) {
    const bucket = byKind.get(entry.driverKind);
    if (bucket) {
      bucket.push(entry);
    } else {
      byKind.set(entry.driverKind, [entry]);
    }
  }
  const sorted: ProviderInstanceEntry[] = [];
  for (const bucket of byKind.values()) {
    const defaults = bucket.filter((entry) => entry.isDefault);
    const customs = bucket.filter((entry) => !entry.isDefault);
    sorted.push(...defaults, ...groupBySharedKey(customs, (entry) => entry.acpRegistryAgentId));
  }
  return sorted;
}

/**
 * Look up a single instance entry by exact `instanceId`. Missing snapshots
 * are not inferred from driver kind in UI routing code.
 */
export function getProviderInstanceEntry(
  providers: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
): ProviderInstanceEntry | undefined {
  return deriveProviderInstanceEntries(providers).find((entry) => entry.instanceId === instanceId);
}

const isReviewOnlyModel = reviewOnlyModel({});

/**
 * Default model slug for a specific instance: its declared built-in default,
 * then its first built-in model, then any model it reports, then the driver-level default.
 * Models that run only on the Review track come last. Custom
 * instances can serve a different model list than the default instance of
 * the same driver kind, so the lookup must be instance-scoped rather than
 * kind-scoped.
 */
export function getDefaultProviderInstanceModel(
  providers: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
): string | undefined {
  const entry = getProviderInstanceEntry(providers, instanceId);
  if (!entry) return undefined;
  // A guessed default is regular work, so a Review-only model is passed over
  // even when the instance marks it its default (Muse lists Wonder Full as
  // its default). It stays only when the instance offers nothing else.
  const regular = entry.models.filter((model) => !isReviewOnlyModel({ model: model.slug }));
  const builtIn = DEFAULT_MODEL_BY_PROVIDER[entry.driverKind];
  return (
    regular.find((model) => model.isDefault && !model.isCustom)?.slug ??
    regular.find((model) => !model.isCustom)?.slug ??
    regular[0]?.slug ??
    (builtIn !== undefined && !isReviewOnlyModel({ model: builtIn }) ? builtIn : undefined) ??
    entry.models.find((model) => model.isDefault && !model.isCustom)?.slug ??
    entry.models.find((model) => !model.isCustom)?.slug ??
    entry.models[0]?.slug ??
    builtIn
  );
}

const isSelectableProviderInstanceEntry = (entry: ProviderInstanceEntry): boolean =>
  entry.enabled && entry.isAvailable;

/**
 * Resolve an exact stored instance when it remains enabled and available.
 * Otherwise choose a deterministic fallback that can plausibly start now:
 * ready first, then a non-error probe result. An errored provider is retained
 * only when it was explicitly requested; it is never invented as a new-user
 * default.
 */
export function resolveSelectableProviderInstanceEntry(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  instanceId: ProviderInstanceId | undefined,
): ProviderInstanceEntry | undefined {
  if (instanceId !== undefined) {
    const requested = entries.find((entry) => entry.instanceId === instanceId);
    if (requested && isSelectableProviderInstanceEntry(requested)) {
      return requested;
    }
  }
  return (
    entries.find(isProviderInstancePickerReady) ??
    entries.find((entry) => isSelectableProviderInstanceEntry(entry) && entry.status !== "error")
  );
}

/**
 * Resolve the routing key for a selection that may reference an instance
 * id that no longer exists (e.g. a persisted thread selection after the
 * user deleted the custom instance). Returns a ready or non-error fallback,
 * or `undefined` when no provider can safely become a new selection.
 */
export function resolveSelectableProviderInstance(
  providers: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId | undefined,
): ProviderInstanceId | undefined {
  const entries = deriveProviderInstanceEntries(providers);
  return resolveSelectableProviderInstanceEntry(entries, instanceId)?.instanceId;
}

/**
 * A guessed default for regular work, such as a machine added as a limit
 * fallback: the first ready instance whose default is not a Review-only
 * model, or null when every ready instance offers only Review-only models
 * (a Muse Code that lists only the Wonder line).
 */
export function resolveRegularDefaultModelSelection(
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  const first = resolveDefaultProviderModelSelection(providers, null);
  if (first === null || !isReviewOnlyModel({ model: first.model })) return first;
  for (const entry of deriveProviderInstanceEntries(providers)) {
    if (!isProviderInstancePickerReady(entry)) continue;
    const model = getDefaultProviderInstanceModel(providers, entry.instanceId);
    if (model !== undefined && !isReviewOnlyModel({ model }))
      return { instanceId: entry.instanceId, model };
  }
  return null;
}

/**
 * Resolve the model selection persisted for a project or new thread. A valid
 * stored selection is preserved byte-for-byte. Falling back to another
 * instance also resets the model to that instance's own default, avoiding
 * cross-provider instance/model pairs.
 */
export function resolveDefaultProviderModelSelection(
  providers: ReadonlyArray<ServerProvider>,
  selection: ModelSelection | null | undefined,
): ModelSelection | null {
  const instanceId = resolveSelectableProviderInstance(providers, selection?.instanceId);
  if (instanceId === undefined) return null;
  if (selection?.instanceId === instanceId) return selection;
  const model = getDefaultProviderInstanceModel(providers, instanceId);
  return model ? { instanceId, model } : null;
}
