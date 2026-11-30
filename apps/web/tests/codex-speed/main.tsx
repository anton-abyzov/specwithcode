// The composer's options menu for Codex speed (1570), over fictional data:
//   ?model=unavailable-sol  GPT-6.2 Sol on a sign-in that cannot use speed tiers: shown disabled with the fix
//   ?model=sol          GPT-6.2 Sol on the Codex CLI sign-in: Standard, Fast, Ultrafast
//   ?model=astra        GPT-6.2 Astra on the Codex CLI sign-in: Standard and Fast, with a note
//   ?theme=light|dark
// Speed rows and their descriptions are the 0.172.0 catalog's, mapped as the
// server maps them (CodexProvider). Managed and Codex CLI sign-ins both offer them (1570 follow-up).
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ServerProviderModel,
} from "@specweave-studio/contracts";
import { createRoot } from "react-dom/client";

import { TraitsPicker } from "~/components/chat/TraitsPicker";
import { TooltipProvider } from "~/components/ui/tooltip";
import { ENVIRONMENT_ID } from "../advisor/mocks";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const which = params.get("model") ?? "unavailable-sol";

const effort: ProviderOptionDescriptor = {
  id: "reasoningEffort",
  label: "Reasoning",
  type: "select",
  options: [
    { id: "low", label: "Low", isDefault: true },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
    { id: "xhigh", label: "Extra High" },
    { id: "max", label: "Max" },
    { id: "ultra", label: "Ultra" },
  ],
  currentValue: "xhigh",
};
const speed = (ultrafast: boolean): ProviderOptionDescriptor => ({
  id: "serviceTier",
  label: "Speed",
  type: "select",
  options: [
    { id: "default", label: "Standard", isDefault: true },
    { id: "priority", label: "Fast", description: "2x speed, increased usage" },
    ...(ultrafast
      ? [
          {
            id: "ultrafast",
            label: "Ultrafast",
            description: "The fastest available responses for latency-sensitive work.",
          },
        ]
      : []),
  ],
  currentValue: "default",
});
const model = (slug: string, name: string, ultrafast: boolean): ServerProviderModel => ({
  slug,
  name,
  isCustom: false,
  capabilities: { optionDescriptors: [effort, speed(ultrafast)] },
});

// A sign-in that cannot use speed tiers: they move out of the options, shown disabled.
function withSpeedUnavailable(entry: ServerProviderModel): ServerProviderModel {
  const descriptors = entry.capabilities?.optionDescriptors ?? [];
  const tier = descriptors.find((descriptor) => descriptor.id === "serviceTier");
  return {
    ...entry,
    capabilities: {
      optionDescriptors: descriptors.filter((descriptor) => descriptor.id !== "serviceTier"),
      unavailableSpeed: {
        options: tier?.type === "select" ? tier.options : [],
        reason: "This sign-in runs every turn at Standard speed.",
        fix: "To use Fast or Ultrafast, run `codex login` in a terminal on this machine.",
      },
    },
  };
}

const models: Record<string, ServerProviderModel> = {
  "unavailable-sol": withSpeedUnavailable(model("gpt-6.2-sol", "GPT-6.2-Sol", true)),
  sol: model("gpt-6.2-sol", "GPT-6.2-Sol", true),
  astra: model("gpt-6.2-astra", "GPT-6.2-Astra", false),
};
const chosen = models[which] ?? models["unavailable-sol"]!;

function Composer() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-end px-3 pb-10">
      <div
        data-fixture-composer
        className="w-full max-w-2xl rounded-2xl border border-border bg-card p-3 shadow-sm"
      >
        <p className="px-1 pb-8 text-sm text-muted-foreground">
          Ask anything, @tag files/folders, $use skills, or / for commands
        </p>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="px-1">{chosen.name}</span>
          <span aria-hidden className="h-4 w-px bg-border" />
          <TraitsPicker
            provider={ProviderDriverKind.make("codex")}
            instanceId={ProviderInstanceId.make("codex")}
            models={[chosen]}
            model={chosen.slug}
            prompt=""
            onPromptChange={() => {}}
            planModeEnabled={false}
            threadRef={{ environmentId: ENVIRONMENT_ID, threadId: "thread-atlas-1" } as never}
            advisorRowAvailable
          />
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <Composer />
  </TooltipProvider>,
);
