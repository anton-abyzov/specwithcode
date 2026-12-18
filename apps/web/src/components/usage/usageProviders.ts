import type { UsageProviderKind } from "@specweave-studio/contracts";

import { ProviderDriverKind } from "@specweave-studio/contracts";

type UsageProviderPresentation = {
  readonly label: string;
  readonly color: string;
  readonly driverKind: ProviderDriverKind;
};

/**
 * Exhaustive presentation for providers supported by the usage contract.
 * Declaration order is reused by every chart and table, so adding a provider
 * only requires its contract support and one entry here.
 */
export const PROVIDER_PRESENTATION = {
  codex: {
    label: "Codex",
    color: "var(--contrast-foreground)",
    driverKind: ProviderDriverKind.make("codex"),
  },
  claude: {
    label: "Claude Code",
    color: "#d97757",
    driverKind: ProviderDriverKind.make("claudeAgent"),
  },
  grok: {
    label: "Grok Build",
    // Contrast-aware neutral between the Codex series and muted chart chrome.
    color: "color-mix(in oklab, var(--contrast-foreground) 72%, var(--background))",
    driverKind: ProviderDriverKind.make("grok"),
  },
  cursor: {
    label: "Grok Build (Cursor account)",
    color: "#8b8b8b",
    driverKind: ProviderDriverKind.make("cursor"),
  },
  opencode: {
    label: "OpenCode",
    color: "#5b9bbd",
    driverKind: ProviderDriverKind.make("opencode"),
  },
  antigravity: {
    label: "Antigravity",
    color: "#8c7bd1",
    driverKind: ProviderDriverKind.make("antigravity"),
  },
  deepseek: {
    label: "DeepSeek",
    // DeepSeek's own blue, the colour of its mark.
    color: "#4D6BFE",
    driverKind: ProviderDriverKind.make("deepseek"),
  },
  gemini: { label: "Gemini CLI", color: "#4285f4", driverKind: ProviderDriverKind.make("gemini") },
  copilot: {
    label: "GitHub Copilot",
    color: "#78909c",
    driverKind: ProviderDriverKind.make("copilot"),
  },
  devin: { label: "Devin", color: "#239f9f", driverKind: ProviderDriverKind.make("devin") },
  muse: { label: "Muse Code", color: "#b38438", driverKind: ProviderDriverKind.make("muse") },
  other: {
    label: "Other recorded providers",
    color: "#7d8892",
    driverKind: ProviderDriverKind.make("other"),
  },
} satisfies Record<UsageProviderKind, UsageProviderPresentation>;

/** Stable provider reading order across charts, summaries, tables, and hover rows. */
export const PROVIDER_ORDER = Object.keys(PROVIDER_PRESENTATION) as UsageProviderKind[];

/** Providers with real activity, independent of the metric currently displayed. */
export function providersWithUsage(
  totals: readonly {
    readonly provider: UsageProviderKind;
    readonly costUsd: number;
    readonly totalTokens: number;
  }[],
): readonly UsageProviderKind[] {
  const active = new Set(
    totals
      .filter((entry) => entry.totalTokens > 0 || entry.costUsd > 0)
      .map((entry) => entry.provider),
  );
  return PROVIDER_ORDER.filter((provider) => active.has(provider));
}
