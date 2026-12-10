// The model picker over the providers from the owner's report (increment 1761): Antigravity
// signed in with Agent Platform, Gemini CLI, and two GitHub Copilot accounts. Query:
//   ?theme=light|dark
// verify.mjs types "neon" into the search, as the owner did, and screenshots the picker.
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import type React from "react";
import { createRoot } from "react-dom/client";

import { ModelPickerContent } from "../../src/components/chat/ModelPickerContent";
import { deriveProviderInstanceEntries } from "../../src/providerInstances";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

// Enough models that the picker opens at its full height before the search, as in the app.
const MODELS = [
  ["gemini-4-neon", "Gemini 4 Neon"],
  ["gemini-4-carbon", "Gemini 4 Carbon"],
  ["gemini-4-argon", "Gemini 4 Argon"],
  ["gemini-3.8-flash", "Gemini 3.8 Flash"],
  ["gemini-4-hydrogen", "Gemini 4 Hydrogen"],
  ["gemini-3.7-flash", "Gemini 3.7 Flash"],
  ["gemini-3.6-flash", "Gemini 3.6 Flash"],
  ["gemini-3.5-flash", "Gemini 3.5 Flash"],
].map(([slug, name]) => ({ slug: slug!, name: name!, isCustom: false, capabilities: null }));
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
    models: MODELS,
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
    label: params.get("label") ?? "Agent Platform (Vertex AI)",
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
    <div
      className="w-[640px] rounded-xl border bg-popover p-3 shadow-lg"
      style={{ "--available-height": "600px" } as React.CSSProperties}
    >
      <ModelPickerContent
        activeInstanceId={ProviderInstanceId.make("antigravity")}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={
          new Map(
            entries.map((entry) => [
              entry.instanceId,
              MODELS.map(({ slug, name }) => ({ slug, name })),
            ]),
          )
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
