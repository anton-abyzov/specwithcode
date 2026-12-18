/**
 * The Usage page's Providers filter (1571). Its keys are provider groups, not
 * driver kinds: a built-in driver is its own key, and each ACP Registry agent
 * (GitHub Copilot, Gemini CLI, ...) gets its own `acpRegistry:<brand>` key from
 * `providerGroupOf`, so the filter never shows one "ACP Registry" entry that
 * stands for several agents. Every tab maps its rows onto the same keys.
 */
import type { ServerProvider, UsageSummary } from "@specweave-studio/contracts";
import { openModelPresetById } from "@specweave-studio/shared/openModelPresets";
import { usageAccountKey, usageAccountKeyDriver } from "@specweave-studio/shared/usageAccountKey";

import {
  isOpenModelGroup,
  type ProviderGroupSource,
  REGISTRY_DRIVER,
  providerGroupOf,
} from "./subscriptions/providerGroups";
import { driverLabel, keepsDriver, usageKindOfDriver } from "./usageScope";
import { PROVIDER_ORDER } from "./usageProviders";

/** Why a provider is listed but cannot run: switched off, or its program is missing. */
export type ProviderAvailabilityMark = "Off" | "Not installed";

export interface ProviderFilterOption {
  readonly key: string;
  readonly label: string;
  readonly driver: string;
  /** A registry icon URL naming the agent, for its mark; null for built-in drivers. */
  readonly iconUrl: string | null;
  /** The open-model preset when the key is a vendor run through Claude Code (`deepseek`). */
  readonly openModelPreset: string | null;
  readonly mark: ProviderAvailabilityMark | null;
}

/** The preset a provider key names, when it is an open model run through Claude Code. */
function presetOfKey(key: string): string | null {
  return openModelPresetById(key) ? key : null;
}

/** A provider instance as a machine reports it, enough to group, name and mark it. */
export type ProviderFilterInstance = ProviderGroupSource & {
  readonly enabled?: boolean | undefined;
  readonly installed?: boolean | undefined;
};

/** The filter key a provider instance, account or row counts under. */
export function providerFilterKeyOf(source: ProviderGroupSource): string {
  return providerGroupOf(source).key;
}

/** A provider's name as the Usage page reads it: Cost's label, or the registry agent's. */
export function providerSourceLabel(source: ProviderGroupSource): string {
  const group = providerGroupOf(source);
  return isOpenModelGroup(group) || group.driver === REGISTRY_DRIVER
    ? group.label
    : driverLabel(String(source.driver));
}

// Bare acpRegistry is the legacy selection for all agents. Keep the new
// picker option for unidentified agents separate from that saved selection.
const OTHER_REGISTRY = "acpRegistry:other";
const optionKey = (key: string) => (key === REGISTRY_DRIVER ? OTHER_REGISTRY : key);

/** Empty selection keeps everything. */
export function keepsProviderKey(selected: ReadonlySet<string>, key: string): boolean {
  return keepsDriver(selected, key);
}

export function keepsProviderSource(
  selected: ReadonlySet<string>,
  source: ProviderGroupSource,
): boolean {
  return (
    (source.driver === REGISTRY_DRIVER && selected.has(REGISTRY_DRIVER)) ||
    keepsProviderKey(selected, providerFilterKeyOf(source))
  );
}

/**
 * "Off" when every instance of a provider is switched off, "Not installed"
 * when none that is on has its program; null when one can run. Uses the
 * words of Settings > Providers.
 */
export function providerAvailabilityMark(
  instances: ReadonlyArray<{
    readonly enabled?: boolean | undefined;
    readonly installed?: boolean | undefined;
  }>,
): ProviderAvailabilityMark | null {
  if (instances.length === 0) return null;
  const on = instances.filter((instance) => instance.enabled !== false);
  if (on.length === 0) return "Off";
  return on.some((instance) => instance.installed !== false) ? null : "Not installed";
}

/** What a key reads as when no instance names it: the driver's label, or the agent's. */
export function providerKeyLabel(key: string): string {
  if (!key.startsWith(`${REGISTRY_DRIVER}:`)) {
    const preset = openModelPresetById(key);
    if (preset) return preset.label;
    return key === REGISTRY_DRIVER ? "Other registry agents" : driverLabel(key);
  }
  if (key === OTHER_REGISTRY) return "Other registry agents";
  const rest = key.slice(REGISTRY_DRIVER.length + 1);
  if (rest === "agent:devin") return "Devin";
  if (rest.startsWith("agent:")) return rest.slice("agent:".length);
  if (rest.startsWith("name:")) return rest.slice("name:".length);
  return providerGroupOf({ driver: REGISTRY_DRIVER as ServerProvider["driver"], displayName: rest })
    .label;
}

/** The driver a key belongs to. */
export function driverOfProviderKey(key: string): string {
  const colon = key.indexOf(":");
  return colon === -1 ? key : key.slice(0, colon);
}

/** Keys in a stable order: Cost's provider order, then the others by label. */
export function sortProviderKeys(
  keys: Iterable<string>,
  labelOf: (key: string) => string = providerKeyLabel,
): string[] {
  const unique = [...new Set(keys)];
  const rank = (key: string) => {
    const kind = usageKindOfDriver(key);
    return kind === null ? PROVIDER_ORDER.length : PROVIDER_ORDER.indexOf(kind);
  };
  return unique.toSorted(
    (left, right) => rank(left) - rank(right) || labelOf(left).localeCompare(labelOf(right)),
  );
}

/**
 * Every provider the machines report, one option per key, with the mark from
 * all its instances together: a provider on anywhere is not marked.
 */
export function providerFilterCatalog(
  instances: Iterable<ProviderFilterInstance>,
): ReadonlyMap<string, ProviderFilterOption> {
  const grouped = new Map<
    string,
    { label: string; driver: string; iconUrl: string | null; members: ProviderFilterInstance[] }
  >();
  for (const instance of instances) {
    const group = providerGroupOf(instance);
    const key = optionKey(group.key);
    const entry = grouped.get(key);
    if (entry === undefined) {
      grouped.set(key, {
        label: providerSourceLabel(instance),
        driver: String(group.driver),
        iconUrl: group.iconUrl,
        members: [instance],
      });
    } else {
      entry.members.push(instance);
      entry.iconUrl ??= group.iconUrl;
    }
  }
  return new Map(
    [...grouped].map(([key, entry]) => [
      key,
      {
        key,
        label: entry.label,
        driver: entry.driver,
        iconUrl: entry.iconUrl,
        openModelPreset: entry.driver === "claudeAgent" ? presetOfKey(key) : null,
        mark: providerAvailabilityMark(entry.members),
      },
    ]),
  );
}

/**
 * The filter's options: every provider with use in the range or one that can
 * run, plus anything selected. A provider that is off or not installed and
 * has no use is left out; one with use keeps its mark.
 */
export function providerFilterOptions(input: {
  readonly catalog: ReadonlyMap<string, ProviderFilterOption>;
  /** Keys with measured use in the range. */
  readonly used: Iterable<string>;
  readonly selected: ReadonlySet<string>;
}): readonly ProviderFilterOption[] {
  const used = new Set(Array.from(input.used, optionKey));
  const keys = new Set<string>();
  for (const [key, option] of input.catalog) {
    if (option.mark === null || used.has(key) || input.selected.has(key)) keys.add(key);
  }
  for (const key of used) keys.add(key);
  for (const key of input.selected) keys.add(key);
  const optionOf = (key: string): ProviderFilterOption =>
    input.catalog.get(key) ?? {
      key,
      label: key === REGISTRY_DRIVER ? "All registry agents" : providerKeyLabel(key),
      // A vendor key with no instance left (`deepseek`) is still drawn as the vendor.
      driver: presetOfKey(key) ? "claudeAgent" : driverOfProviderKey(key),
      iconUrl: null,
      openModelPreset: presetOfKey(key),
      mark: null,
    };
  return sortProviderKeys(keys, (key) => optionOf(key).label).map(optionOf);
}

/**
 * The provider key of a Limits entry (1571): its own name and icon first; a
 * registry entry that names neither (a history reading, an instance with no
 * name) is looked up by its account key on every machine, so it lands under
 * GitHub Copilot or Gemini CLI rather than "Other registry agents".
 */
export function limitEntryProviderKey(
  entry: ProviderGroupSource,
  accountKey: string | null,
  resolveAccount: (accountKey: string, fallbackName?: string | null) => string,
): string {
  const key = providerFilterKeyOf(entry);
  if (key !== REGISTRY_DRIVER || accountKey === null) return key;
  return resolveAccount(accountKey, entry.displayName ?? null);
}

/** A provider instance with what its account key is made of. */
export type ProviderAccountInstance = ProviderGroupSource & Parameters<typeof usageAccountKey>[0];

/**
 * The filter key of an account key, from every machine's providers; for an
 * account no machine reports now, its driver, or the agent its name points to.
 */
export function accountProviderKeyResolver(
  instances: Iterable<ProviderAccountInstance>,
): (accountKey: string, fallbackName?: string | null) => string {
  const byAccount = new Map<string, string>();
  const aliases = new Map<string, string | null>();
  for (const instance of instances) {
    // An open model never claims the Claude account key of the home it shares.
    const preset = instance.driver === "claudeAgent" ? instance.openModelPreset : null;
    const accountKey = preset
      ? `${preset}:instance:${instance.instanceId}`
      : usageAccountKey(instance);
    const key = providerFilterKeyOf(instance);
    if (!byAccount.has(accountKey) || byAccount.get(accountKey) === REGISTRY_DRIVER) {
      byAccount.set(accountKey, key);
    }
    if (instance.driver !== REGISTRY_DRIVER || key === REGISTRY_DRIVER) continue;
    // A successful probe changes the primary key. Keep historical identities
    // without guessing when two different agents share an alias.
    const email = instance.auth.email?.trim().toLowerCase();
    const login = instance.auth.login?.trim().toLowerCase();
    const fingerprint = instance.usageLimits?.credentialFingerprint;
    for (const alias of [
      `acpRegistry:instance:${instance.instanceId}`,
      email && `acpRegistry:${email}`,
      login && `acpRegistry:login:${login}`,
      fingerprint && `acpRegistry:credential:${fingerprint}`,
    ]) {
      if (!alias) continue;
      const previous = aliases.get(alias);
      aliases.set(alias, previous === undefined || previous === key ? key : null);
    }
  }
  return (accountKey, fallbackName) => {
    // The subscription digest still identifies the agent if no machine
    // currently has a reading. Never use the digest itself as a label.
    if (accountKey.startsWith("acpRegistry:subscription:copilot:sha256:"))
      return "acpRegistry:copilot";
    const exact = byAccount.get(accountKey);
    if (exact && exact !== REGISTRY_DRIVER) return exact;
    return (
      aliases.get(accountKey) ??
      exact ??
      providerFilterKeyOf({
        driver: usageAccountKeyDriver(accountKey) as ServerProvider["driver"],
        displayName: fallbackName ?? null,
      })
    );
  };
}

/** A shared chart series is not a filter key. Keep each recorded source addressable. */
export function otherRecordedDrivers(
  environments: readonly { summary?: UsageSummary | null | undefined }[],
) {
  const drivers = new Map<string, string>();
  for (const { summary } of environments)
    for (const { recorded, fingerprint } of summary?.sources ?? []) {
      if (!recorded || fingerprint.provider !== "other") continue;
      drivers.set(
        fingerprint.resolvedHomePath,
        providerFilterKeyOf({
          driver: recorded.driver as ServerProvider["driver"],
          displayName: recorded.name,
          iconUrl: recorded.iconUrl,
        }),
      );
    }
  return drivers;
}
