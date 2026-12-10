// The model picker over the providers from the owner's report (increment 1761): Antigravity
// signed in with Agent Platform, Gemini CLI, and two GitHub Copilot accounts. Query:
//   ?theme=light|dark
// verify.mjs types "neon" into the search, as the owner did, and screenshots the picker.
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { createRoot } from "react-dom/client";

import { ModelPickerContent } from "../../src/components/chat/ModelPickerContent";
import { deriveProviderInstanceEntries } from "../../src/providerInstances";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const neon = { slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false, capabilities: null };
const provider = (
  instanceId: string,
  driver: string,
  displayName: string,
  auth: ServerProvider["auth"],
): ServerProvider =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth,
    checkedAt: "2026-12-10T15:30:00.000Z",
    models: [neon],
    slashCommands: [],
    skills: [],
    setup: { canAuthenticate: true, canInstall: false },
  }) as ServerProvider;

const agentIds: Record<string, string> = {
  acpRegistry_github_copilot_2: "github-copilot-cli",
  acpRegistry_github_copilot: "github-copilot-cli",
  acpRegistry_gemini_cli: "gemini",
};
const entries = deriveProviderInstanceEntries([
  provider("antigravity", "antigravity", "Antigravity", {
    status: "authenticated",
    label: "Agent Platform",
  }),
  provider("acpRegistry_gemini_cli", "acpRegistry", "Gemini CLI", { status: "authenticated" }),
  provider("acpRegistry_github_copilot", "acpRegistry", "GitHub Copilot", {
    status: "authenticated",
  }),
  provider("acpRegistry_github_copilot_2", "acpRegistry", "GitHub Copilot Enterprise", {
    status: "authenticated",
  }),
]).map((entry) =>
  agentIds[entry.instanceId] ? { ...entry, acpRegistryAgentId: agentIds[entry.instanceId] } : entry,
);

createRoot(document.getElementById("root")!).render(
  <div className="p-6">
    <div className="w-[640px] h-[560px] rounded-xl border bg-popover shadow-lg overflow-hidden flex flex-col">
      <ModelPickerContent
        activeInstanceId={ProviderInstanceId.make("antigravity")}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={
          new Map(entries.map((entry) => [entry.instanceId, [{ slug: neon.slug, name: neon.name }]]))
        }
        terminalOpen={false}
        title="Model for this thread"
        onManageProviders={() => undefined}
        onEditFallbackOrder={() => undefined}
        onInstanceModelChange={() => undefined}
      />
    </div>
  </div>,
);
