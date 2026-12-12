import { resolveOfficialAcpRegistryIconUrl } from "@specweave-studio/contracts";
import { openModelPresetById } from "@specweave-studio/shared/openModelPresets";

import { cn } from "~/lib/utils";
import { GitHubCopilotIcon } from "./GitHubCopilotIcon";
import type { Icon } from "./Icons";
import {
  AmpLogo,
  AntigravityLogo,
  AuggieLogo,
  ClaudeLogo,
  ClineLogo,
  CursorLogo,
  DeepSeekLogo,
  FactoryLogo,
  GeminiLogo,
  GooseLogo,
  GrokLogo,
  JunieLogo,
  KimiLogo,
  KiroLogo,
  LmStudioLogo,
  MetaLogo,
  MistralLogo,
  OllamaLogo,
  OpenAILogo,
  OpenCodeLogo,
  OpenRouterLogo,
  PiLogo,
  QwenLogo,
  ZaiLogo,
} from "./ProviderLogoMarks";

/** A provider's brand; several drivers and registry agents can share one. */
export type ProviderBrand =
  | "claude"
  | "openai"
  | "grok"
  | "gemini"
  | "copilot"
  | "cursor"
  | "opencode"
  | "antigravity"
  | "pi"
  | "meta"
  | "ollama"
  | "qwen"
  | "kimi"
  | "mistral"
  | "kiro"
  | "goose"
  | "cline"
  | "auggie"
  | "factory"
  | "amp"
  | "junie"
  | "deepseek"
  | "zai"
  | "openrouter"
  | "lmstudio";

const LOGO_BY_BRAND: Readonly<Record<ProviderBrand, Icon>> = {
  claude: ClaudeLogo,
  openai: OpenAILogo,
  grok: GrokLogo,
  gemini: GeminiLogo,
  copilot: GitHubCopilotIcon,
  cursor: CursorLogo,
  opencode: OpenCodeLogo,
  antigravity: AntigravityLogo,
  pi: PiLogo,
  meta: MetaLogo,
  ollama: OllamaLogo,
  qwen: QwenLogo,
  kimi: KimiLogo,
  mistral: MistralLogo,
  kiro: KiroLogo,
  goose: GooseLogo,
  cline: ClineLogo,
  auggie: AuggieLogo,
  factory: FactoryLogo,
  amp: AmpLogo,
  junie: JunieLogo,
  deepseek: DeepSeekLogo,
  zai: ZaiLogo,
  openrouter: OpenRouterLogo,
  lmstudio: LmStudioLogo,
};

const BRAND_BY_DRIVER: Readonly<Record<string, ProviderBrand>> = {
  deepseek: "deepseek",
  gemini: "gemini",
  copilot: "copilot",
  claudeAgent: "claude",
  codex: "openai",
  grok: "grok",
  // Cursor became Grok Build, and the vendor draws Grok Build with the Grok mark
  // (its own pages and its registry entry). Both connections wear it.
  cursor: "grok",
  opencode: "opencode",
  antigravity: "antigravity",
  pi: "pi",
  muse: "meta",
  ollama: "ollama",
};

/**
 * ACP Registry agent ids, which the registry assigns (never a user-editable
 * name). Exact ids first, then the vendor's id family.
 */
const BRAND_BY_ACP_AGENT: ReadonlyArray<readonly [RegExp, ProviderBrand]> = [
  [/^github-copilot(?:-cli)?$/, "copilot"],
  [/^gemini(?:-cli)?$/, "gemini"],
  [/^grok(?:-|$)/, "grok"],
  [/^(?:codex|openai)(?:-|$)/, "openai"],
  [/^claude(?:-|$)/, "claude"],
  [/^cursor(?:-|$)/, "cursor"],
  [/^opencode(?:-|$)/, "opencode"],
  [/^qwen(?:-|$)/, "qwen"],
  [/^kimi(?:-|$)/, "kimi"],
  [/^mistral(?:-|$)/, "mistral"],
  [/^kiro(?:-|$)/, "kiro"],
  [/^goose$/, "goose"],
  [/^cline$/, "cline"],
  [/^auggie$/, "auggie"],
  [/^(?:factory-)?droid$/, "factory"],
  [/^amp(?:-|$)/, "amp"],
  [/^junie$/, "junie"],
  [/^deepseek(?:-|$)/, "deepseek"],
];

/** The registry agent id an official ACP Registry icon URL names, or null. */
export function acpAgentIdFromIconUrl(iconUrl: string | null | undefined): string | null {
  const allowed = resolveOfficialAcpRegistryIconUrl(iconUrl);
  if (allowed === null) return null;
  return (
    /\/registry\/v1\/latest\/([a-z0-9._-]+)\.svg$/.exec(new URL(allowed).pathname)?.[1] ?? null
  );
}

export function isProviderBrand(value: string): value is ProviderBrand {
  return Object.hasOwn(LOGO_BY_BRAND, value);
}

/**
 * The vendor brand of a Claude Code instance made from an open-model preset
 * (its `SPECWITHCODE_OPEN_MODEL_PRESET` marker), or null. Other drivers, and
 * Claude instances without the marker, keep their own mark.
 */
export function openModelBrandFor(
  driverKind: string,
  openModelPreset: string | null | undefined,
): ProviderBrand | null {
  if (driverKind !== "claudeAgent") return null;
  const brand = openModelPresetById(openModelPreset)?.brand;
  return brand && isProviderBrand(brand) ? brand : null;
}

/** The bundled brand for a driver, or for an ACP Registry agent by its registry identity. */
export function providerBrandFor(input: {
  readonly driverKind: string;
  readonly acpRegistryAgentId?: string | null | undefined;
  readonly acpRegistryIconUrl?: string | null | undefined;
  /** The open-model preset id a Claude Code instance was made from. */
  readonly openModelPreset?: string | null | undefined;
}): ProviderBrand | null {
  const openModelBrand = openModelBrandFor(input.driverKind, input.openModelPreset);
  if (openModelBrand) return openModelBrand;
  if (input.driverKind !== "acpRegistry") return BRAND_BY_DRIVER[input.driverKind] ?? null;
  const agentId =
    input.acpRegistryAgentId?.trim() || acpAgentIdFromIconUrl(input.acpRegistryIconUrl);
  if (!agentId) return null;
  return BRAND_BY_ACP_AGENT.find(([pattern]) => pattern.test(agentId))?.[1] ?? null;
}

/** Words in a provider's own name that identify a bundled brand ("Copilot Enterprise"). */
const BRAND_BY_NAME: ReadonlyArray<readonly [RegExp, ProviderBrand]> = [
  [/\bcopilot\b/i, "copilot"],
  [/\bgemini\b/i, "gemini"],
  [/\bgrok\b/i, "grok"],
  [/\bcursor\b/i, "cursor"],
  [/\bclaude\b/i, "claude"],
  [/\b(?:codex|openai)\b/i, "openai"],
  [/\bopencode\b/i, "opencode"],
  [/\bqwen\b/i, "qwen"],
  [/\bkimi\b/i, "kimi"],
  [/\bmistral\b/i, "mistral"],
  [/\bkiro\b/i, "kiro"],
  [/\bdeepseek\b/i, "deepseek"],
];

/**
 * The bundled brand a provider's name points to, for an ACP instance whose registry
 * identity was never recorded. Never a guess from partial words.
 */
export function providerBrandForName(
  ...names: ReadonlyArray<string | undefined>
): ProviderBrand | null {
  const text = names.filter(Boolean).join(" ").replace(/[-_]/g, " ");
  return BRAND_BY_NAME.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/**
 * The one way the web app draws a provider's mark. Multicolour marks keep their
 * brand colours; monochrome ones follow the surrounding text colour.
 */
export function ProviderLogo({
  brand,
  className,
}: {
  readonly brand: ProviderBrand;
  readonly className?: string | undefined;
}) {
  const Logo = LOGO_BY_BRAND[brand];
  return <Logo className={cn("size-4 shrink-0", className)} data-provider-brand={brand} />;
}
