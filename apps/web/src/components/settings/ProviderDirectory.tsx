import type { ProviderDriverKind } from "@specweave-studio/contracts";
import {
  OPEN_MODEL_PRESETS,
  type OpenModelPresetId,
} from "@specweave-studio/shared/openModelPresets";
import { BlocksIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import { useTx } from "../../i18n";
import { isProviderBrand, ProviderLogo } from "../ProviderLogo";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Input } from "../ui/input";
import { WizardPanel } from "../ui/wizard";
import { DRIVER_OPTIONS } from "./providerDriverMeta";

const hints: Record<string, string> = {
  codex: "ChatGPT or Codex CLI",
  claudeAgent: "Claude account or CLI",
  cursor: "Sign in or use an API key",
  grok: "Use or install the CLI",
  muse: "Meta · Preview",
  opencode: "OpenCode CLI",
  antigravity: "Google account",
  pi: "Pi coding agent",
  acpRegistry: "Copilot, Gemini CLI…",
};

export function ProviderDirectory({
  query,
  onQuery,
  onDriver,
  onPreset,
}: {
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onDriver: (driver: ProviderDriverKind) => void;
  readonly onPreset: (id: OpenModelPresetId) => void;
}) {
  const tx = useTx();
  const term = query.trim().toLowerCase();
  const agents = DRIVER_OPTIONS.map(({ value, label }) => ({
    id: value,
    name: value === "cursor" ? "Cursor" : label,
    hint: tx(hints[value] ?? label),
    keywords: [
      hints[value] ?? "",
      value === "claudeAgent" ? "claude code anthropic" : "",
      value === "acpRegistry" ? "github copilot local command" : "",
      value === "cursor" ? "cursor account sdk" : "",
      value === "grok" ? "grok build cli xai" : "",
    ],
    icon:
      value === "acpRegistry" ? (
        <BlocksIcon className="size-5" aria-hidden />
      ) : value === "cursor" ? (
        <ProviderLogo brand="cursor" className="size-5" />
      ) : (
        <ProviderInstanceIcon
          openModelPreset={null}
          driverKind={value}
          displayName={label}
          iconClassName="size-5"
        />
      ),
    select: () => onDriver(value),
  }));
  const models = OPEN_MODEL_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.label,
    hint: preset.kind === "local" ? tx("Local runtime") : tx("API key"),
    keywords: [
      preset.id,
      preset.id === "kimi" ? "moonshot kini" : "",
      preset.id === "zai" ? "zhipu" : "",
      ...(preset.knownModels ?? []).flatMap((model) => [model.name, model.id]),
    ],
    icon: isProviderBrand(preset.brand) ? (
      <ProviderLogo brand={preset.brand} className="size-5" />
    ) : null,
    select: () => onPreset(preset.id),
  }));
  const words = term.split(/\s+/);
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  // Prefer the vendor over an aggregator carrying the same model.
  const named = [...agents, ...models].some((entry) => matches(entry.name));
  const sections = [
    { title: tx("Coding agents"), entries: agents },
    { title: tx("API keys and local models"), entries: models },
  ]
    .map((section) => ({
      ...section,
      entries: section.entries.filter((entry) =>
        named
          ? matches(entry.name)
          : matches([entry.name, entry.hint, ...entry.keywords].join(" ")),
      ),
    }))
    .filter((section) => section.entries.length);
  return (
    <WizardPanel>
      <div className="grid gap-5">
        <div className="relative">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label={tx("Search providers and models")}
            placeholder={tx("Search providers and models")}
            className="pl-9"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && term && !event.nativeEvent.isComposing)
                sections[0]?.entries[0]?.select();
            }}
          />
        </div>
        {sections.map(({ title, entries }) => (
          <section
            key={title}
            className="grid gap-2 border-t border-border/70 pt-4 first-of-type:border-0 first-of-type:pt-0"
          >
            <h3 className="text-compact font-medium text-muted-foreground">{title}</h3>
            <div className="grid grid-cols-1 gap-1 min-[460px]:grid-cols-2 sm:grid-cols-3">
              {entries.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  data-provider={entry.id}
                  onClick={entry.select}
                  className="group flex min-w-0 items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card ring-1 ring-border">
                    {entry.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{entry.name}</span>
                    <span className="block text-xs text-muted-foreground">{entry.hint}</span>
                  </span>
                  <ChevronRightIcon
                    className="size-3.5 shrink-0 text-muted-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100"
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </section>
        ))}
        {!sections.length && (
          <div role="status" className="grid justify-items-center gap-2 py-6 text-sm">
            {tx("No matching providers or models.")}
            <button className="text-primary hover:underline" onClick={() => onQuery("")}>
              {tx("Show all providers")}
            </button>
          </div>
        )}
      </div>
    </WizardPanel>
  );
}
