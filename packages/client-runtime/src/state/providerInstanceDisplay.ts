/**
 * How a configured provider instance presents itself in a client: its label,
 * its accent color, and whether its icon carries the account badge. Shared by
 * web and mobile so both clients name and badge the same instance identically.
 *
 * @module providerInstanceDisplay
 */
import {
  defaultInstanceIdForDriver,
  PROVIDER_DISPLAY_NAMES,
  savedProviderDisplayName,
  type ProviderDriverKind,
  type ServerProvider,
} from "@specweave-studio/contracts";

/**
 * Title-case a slug: splits on `_` / `-` and camelCase boundaries, so
 * `codex_personal` becomes "Codex Personal" and `myCustomInstance` becomes
 * "My Custom Instance".
 */
function humanizeSlug(slug: string): string {
  return slug
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

/**
 * Resolve an instance's label with a tiered priority:
 *
 *   1. A snapshot `displayName` that differs from the driver's brand label —
 *      the server has explicitly named this instance, trust it.
 *   2. For non-default instances, a humanized `instanceId` — the server fell
 *      back to the driver-level label (the same for every instance of that
 *      kind), so the slug is what keeps "Codex" and "Codex Personal" apart.
 *   3. The snapshot's `displayName`, or the brand label from contracts.
 */
export function resolveProviderInstanceDisplayName(
  snapshot: Pick<ServerProvider, "instanceId" | "driver" | "displayName">,
): string {
  // A machine on an older version still sends a renamed driver's former name ("Cursor").
  const trimmedSnapshotName = savedProviderDisplayName(snapshot.driver, snapshot.displayName);
  const kindLabel = PROVIDER_DISPLAY_NAMES[snapshot.driver] ?? humanizeSlug(snapshot.driver);
  if (trimmedSnapshotName && trimmedSnapshotName !== kindLabel) return trimmedSnapshotName;
  if (snapshot.instanceId !== defaultInstanceIdForDriver(snapshot.driver)) {
    const humanized = humanizeSlug(snapshot.instanceId);
    if (humanized.length > 0) return humanized;
  }
  return trimmedSnapshotName || kindLabel;
}

/**
 * Turn a display name into up to two initials for the badge: the first two
 * characters of a single word, or the first character of each of the first
 * two words. Iterates by code point so an emoji never splits into surrogates.
 */
export function providerInstanceInitials(label: string): string {
  const words = label.replace(/[_-]+/g, " ").split(/\s+/u).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return Array.from(words[0]!).slice(0, 2).join("").toUpperCase();
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? "")
    .join("");
}

/** Only `#rrggbb` accent colors render; anything else is treated as unset. */
export function normalizeProviderAccentColor(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^#[0-9a-fA-F]{6}$/u.test(trimmed) ? trimmed : undefined;
}

/** True for the instance a driver gets by default (its id is the driver slug). */
export function isDefaultProviderInstance(entry: {
  readonly instanceId: string;
  readonly driverKind: ProviderDriverKind;
}): boolean {
  return entry.instanceId === defaultInstanceIdForDriver(entry.driverKind);
}

/**
 * Whether the brand glyph alone cannot tell this instance apart: it has an
 * accent color, or several instances share its provider. ACP agents have
 * distinct glyphs even though they share the registry driver. Text that names
 * the account (hover cards, tooltips) follows this; the badge follows
 * `shouldShowInstanceBadge`.
 */
export function isProviderInstanceAmbiguous(
  entry: {
    readonly driverKind: ProviderDriverKind;
    readonly accentColor?: string | undefined;
    readonly acpRegistryAgentId?: string | undefined;
    readonly acpRegistryIconUrl?: string | undefined;
  },
  entries: Iterable<{
    readonly driverKind: ProviderDriverKind;
    readonly acpRegistryAgentId?: string | undefined;
    readonly acpRegistryIconUrl?: string | undefined;
  }>,
): boolean {
  if (entry.accentColor) return true;
  let sharedProviderCount = 0;
  for (const candidate of entries) {
    if (candidate.driverKind !== entry.driverKind) continue;
    if (entry.driverKind === "acpRegistry" && acpAgentKey(candidate) !== acpAgentKey(entry)) {
      continue;
    }
    if (++sharedProviderCount > 1) return true;
  }
  return false;
}

/**
 * Which ACP agent an entry runs. Settings-applied entries carry the agent id;
 * entries straight from snapshots carry only the registry icon, which names
 * the same agent (`.../github-copilot-cli.svg`).
 */
function acpAgentKey(entry: {
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
}): string | undefined {
  return entry.acpRegistryAgentId ?? entry.acpRegistryIconUrl;
}

/**
 * Whether an instance's icon carries the account badge. Only a non-default
 * instance does, and only when the glyph alone is ambiguous: the default
 * instance is what a bare logo already means, so initials such as "CL" on it
 * read as a second provider (1798). Shared by every web surface and the
 * iPhone thread list.
 */
export function shouldShowInstanceBadge(
  entry: {
    readonly instanceId: string;
    readonly driverKind: ProviderDriverKind;
    readonly accentColor?: string | undefined;
    readonly acpRegistryAgentId?: string | undefined;
    readonly acpRegistryIconUrl?: string | undefined;
  },
  entries: Iterable<{
    readonly driverKind: ProviderDriverKind;
    readonly acpRegistryAgentId?: string | undefined;
    readonly acpRegistryIconUrl?: string | undefined;
  }>,
): boolean {
  if (isDefaultProviderInstance(entry)) return false;
  return isProviderInstanceAmbiguous(entry, entries);
}

/** The agent harness a driver runs, as people know it ("Claude Code", not "Claude"). */
const PROVIDER_HARNESS_NAMES: Partial<Record<string, string>> = {
  claudeAgent: "Claude Code",
  cursor: "Grok Build",
  acpRegistry: "ACP agent",
};

export function providerHarnessName(driverKind: ProviderDriverKind): string {
  return (
    PROVIDER_HARNESS_NAMES[driverKind] ??
    PROVIDER_DISPLAY_NAMES[driverKind] ??
    humanizeSlug(driverKind)
  );
}

/**
 * What the account badge means, for its host's tooltip and accessible name:
 * "Claude Code · account: Claude Work", or "… (default)" for the default instance.
 */
export function providerInstanceAccountLabel(entry: {
  readonly instanceId: string;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  /** An open model run through Claude Code: named for the vendor, with its harness after. */
  readonly openModelPreset?: string | undefined;
}): string {
  if (entry.openModelPreset)
    return `${entry.displayName} · via ${providerHarnessName(entry.driverKind)}`;
  const suffix = isDefaultProviderInstance(entry) ? " (default)" : "";
  // A name that already says "account" ("Grok Build (Cursor account)") is not labelled twice.
  const account = /\baccount\b/iu.test(entry.displayName)
    ? entry.displayName
    : `account: ${entry.displayName}`;
  return `${providerHarnessName(entry.driverKind)} · ${account}${suffix}`;
}
