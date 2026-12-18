/**
 * The provider a subscription is counted under in the usage summaries.
 *
 * A built-in driver is its own provider. ACP Registry is a transport, not a
 * provider: GitHub Copilot, Gemini CLI and the other registry agents each get
 * their own group, named and drawn as the agent, so a summary never shows one
 * "ACP Registry" row for several agents. The registry identity comes from the
 * instance's registry icon URL (assigned by the registry); the instance's name
 * is only the fallback, as it is for the icons elsewhere.
 */
import type { ServerProvider } from "@specweave-studio/contracts";
import { openModelPresetById } from "@specweave-studio/shared/openModelPresets";

import {
  type ProviderBrand,
  acpAgentIdFromIconUrl,
  providerBrandFor,
  providerBrandForName,
} from "../../ProviderLogo";
import { getDriverOption } from "../../settings/providerDriverMeta";

export interface ProviderGroup {
  /** The driver for a built-in provider; `acpRegistry:<brand>` for a registry agent. */
  readonly key: string;
  readonly label: string;
  readonly driver: ServerProvider["driver"];
  /** A registry icon URL that names the agent, for its mark. */
  readonly iconUrl: string | null;
}

export interface ProviderGroupSource {
  readonly openModelPreset?: string | null | undefined;
  readonly driver: ServerProvider["driver"];
  readonly displayName?: string | null | undefined;
  readonly iconUrl?: string | null | undefined;
}

/** What each registry agent is called, whatever an instance of it was named. */
const AGENT_NAMES: Partial<Record<ProviderBrand, string>> = {
  copilot: "GitHub Copilot",
  gemini: "Gemini CLI",
  claude: "Claude Agent",
  openai: "Codex",
  grok: "Grok Build",
  // Told apart from the grok agent: the two can sit in one list.
  cursor: "Grok Build (Cursor account)",
  opencode: "OpenCode",
  qwen: "Qwen Code",
  kimi: "Kimi",
  mistral: "Mistral Vibe",
  kiro: "Kiro",
  goose: "Goose",
  cline: "Cline",
  auggie: "Auggie",
  factory: "Factory Droid",
  amp: "Amp",
  junie: "Junie",
  deepseek: "DeepSeek",
};

export const REGISTRY_DRIVER = "acpRegistry";

export function providerGroupOf(source: ProviderGroupSource): ProviderGroup {
  const driver = source.driver;
  const name = source.displayName?.trim() || null;
  const iconUrl = source.iconUrl?.trim() || null;
  // An open model run through Claude Code is its vendor's provider, never Claude's.
  const preset = driver === "claudeAgent" ? openModelPresetById(source.openModelPreset) : undefined;
  if (preset) return { key: preset.id, label: preset.label, driver, iconUrl: null };
  if (driver !== REGISTRY_DRIVER) {
    return {
      key: String(driver),
      label: getDriverOption(driver)?.label ?? String(driver),
      driver,
      iconUrl: null,
    };
  }
  // The registry's own identity first: its icon names a brand we draw, or at least an
  // agent id, and either outranks whatever an instance was called. Only an instance with
  // no registry icon is named by its display name.
  const iconBrand = providerBrandFor({
    openModelPreset: null,
    driverKind: REGISTRY_DRIVER,
    acpRegistryIconUrl: iconUrl,
  });
  const agentId = acpAgentIdFromIconUrl(iconUrl);
  const brand = iconBrand ?? (agentId === null ? providerBrandForName(name ?? undefined) : null);
  if (brand === "deepseek") return { key: "deepseek", label: "DeepSeek", driver, iconUrl };
  if (agentId === "devin" || (!agentId && name?.toLowerCase() === "devin"))
    return { key: "acpRegistry:agent:devin", label: "Devin", driver, iconUrl };
  if (brand !== null) {
    return {
      key: `${REGISTRY_DRIVER}:${brand}`,
      label: AGENT_NAMES[brand] ?? name ?? brand,
      driver,
      iconUrl,
    };
  }
  if (agentId !== null) {
    return { key: `${REGISTRY_DRIVER}:agent:${agentId}`, label: name ?? agentId, driver, iconUrl };
  }
  if (name !== null) {
    return { key: `${REGISTRY_DRIVER}:name:${name.toLowerCase()}`, label: name, driver, iconUrl };
  }
  return { key: REGISTRY_DRIVER, label: "Other registry agents", driver, iconUrl };
}

/**
 * An open-model vendor's group (DeepSeek, Kimi, Ollama): a Claude Code instance
 * made from a preset, or a registry agent drawn as DeepSeek.
 */
export function isOpenModelGroup(group: ProviderGroup): boolean {
  return (
    group.key === "deepseek" || (group.driver === "claudeAgent" && group.key !== "claudeAgent")
  );
}

/** The open-model preset a group stands for (`deepseek`), or null; for its mark. */
export function openModelPresetOfGroup(group: ProviderGroup): string | null {
  return group.driver === "claudeAgent" && group.key !== "claudeAgent" ? group.key : null;
}

/** What one unidentified registry instance is called on its own row. */
export const UNNAMED_REGISTRY_AGENT = "Registry agent";

/**
 * A provider's name for one row or sentence (1571): a registry agent by the
 * agent it is (GitHub Copilot, Gemini CLI), never "ACP Registry"; a built-in
 * driver by its own label.
 */
export function providerDisplayLabel(source: ProviderGroupSource): string {
  const group = providerGroupOf(source);
  if (isOpenModelGroup(group)) return group.label;
  return group.key === REGISTRY_DRIVER ? UNNAMED_REGISTRY_AGENT : group.label;
}

/**
 * The group of every account key the rows name, for ledger periods, which
 * carry an account key and a driver but no instance.
 */
export function groupResolver(
  rows: ReadonlyArray<ProviderGroupSource & { readonly accountKey: string | null }>,
): (accountKey: string, driver: ServerProvider["driver"]) => ProviderGroup {
  const byKey = new Map<string, ProviderGroup>();
  for (const row of rows) {
    if (row.accountKey === null) continue;
    const group = providerGroupOf(row);
    // A named agent beats the catch-all when two machines describe one account.
    if (!byKey.has(row.accountKey) || byKey.get(row.accountKey)?.key === REGISTRY_DRIVER) {
      byKey.set(row.accountKey, group);
    }
  }
  return (accountKey, driver) => byKey.get(accountKey) ?? providerGroupOf({ driver });
}
