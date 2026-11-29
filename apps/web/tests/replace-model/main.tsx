// Headless fixture: the production Replace a model controls and dialog over
// three machines shaped like the owner's: M5 and m4 connected, win offline.
// M5 saves GPT-6.1 Sol on Daily and in one project; m4 saves it on Daily and
// on Review through a Copilot sign-in that lists only GPT-6.1 Sol.
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { createRoot } from "react-dom/client";

import { ReplaceModelControls } from "~/components/settings/ReplaceModelDialog";
import { fixture } from "./stubs/store";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const NAMES: Record<string, string> = {
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.1-sol": "GPT-6.1 Sol",
  "gpt-6-luna": "GPT-6 Luna",
  "claude-opus-5-5": "Claude Opus 5.5",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "claude-fable-5-2": "Claude Fable 5.2",
  "muse-wonder-full-1.0": "Muse Wonder Full 1.0",
};
function provider(
  id: string,
  driver: string,
  slugs: ReadonlyArray<string>,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date().toISOString(),
    version: null,
    models: slugs.map((slug) => ({
      slug,
      name: NAMES[slug] ?? slug,
      isCustom: false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
    ...over,
  };
}
const sel = (instanceId: string, model: string, effort?: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
  ...(effort === undefined ? {} : { options: [{ id: "reasoningEffort", value: effort }] }),
});
const codex = provider("codex", "codex", ["gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-luna"]);
const claude = provider("claudeAgent", "claudeAgent", [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
]);
const muse = provider("muse", "muse", ["muse-wonder-full-1.0"]);
const copilot = provider("copilot", "acpRegistry", ["gpt-6.1-sol", "claude-opus-5-5"], {
  iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
});

function settings(over: Partial<ServerSettings>): ServerSettings {
  return { ...DEFAULT_SERVER_SETTINGS, ...over };
}
const m5Settings = settings({
  modelLanes: {
    routine: [sel("claudeAgent", "claude-opus-5-5"), sel("codex", "gpt-6.1-sol", "high")],
    complex: [],
  },
  adversarialReview: {
    ...DEFAULT_SERVER_SETTINGS.adversarialReview,
    reviewers: [sel("muse", "muse-wonder-full-1.0", "xhigh"), sel("codex", "gpt-6.2-sol")],
  },
  projectSettingsOverrides: {
    p1: {
      modelLanes: {
        routine: [sel("claudeAgent", "claude-opus-5-5"), sel("codex", "gpt-6.1-sol", "medium")],
      },
    },
  } as unknown as ServerSettings["projectSettingsOverrides"],
});
const m4Settings = settings({
  modelLanes: {
    routine: [sel("codex", "gpt-6.1-sol"), sel("claudeAgent", "claude-sonnet-5-5")],
    complex: [sel("claudeAgent", "claude-fable-5-2")],
  },
  adversarialReview: {
    ...DEFAULT_SERVER_SETTINGS.adversarialReview,
    reviewers: [sel("copilot", "gpt-6.1-sol")],
  },
});
const capabilities = { projectSettingsOverrides: true, projectSettingsOverrideChanges: true };
fixture.environments = [
  {
    environmentId: "M5",
    label: "M5",
    connection: { phase: "connected" },
    serverConfig: {
      settings: m5Settings,
      providers: [codex, claude, muse],
      environment: { capabilities },
    },
  },
  {
    environmentId: "m4",
    label: "m4",
    connection: { phase: "connected" },
    serverConfig: {
      settings: m4Settings,
      providers: [codex, claude, copilot],
      environment: { capabilities },
    },
  },
  { environmentId: "win", label: "win", connection: { phase: "offline" }, serverConfig: null },
];
fixture.writable = new Set(["M5", "m4"]);
fixture.projects = [{ environmentId: "M5", id: "p1", title: "specweave" }];

createRoot(document.getElementById("root")!).render(
  <div className="mx-auto max-w-3xl p-6">
    <ReplaceModelControls
      environmentId={"M5" as EnvironmentId}
      settings={m5Settings}
      providers={[codex, claude, muse]}
    />
  </div>,
);
