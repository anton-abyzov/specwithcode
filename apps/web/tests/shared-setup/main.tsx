// Headless fixture: the production shared model setup card over four machines
// shaped like the owner's. ?state=choice shows the one-time choice (sharing
// off everywhere); ?state=status shows sharing on, with m4 behind after an
// edit, m1 keeping Review as its own, mini offline and Codex signed out on M5.
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import {
  enableSharing,
  keepSectionLocal,
  machineSetupValues,
  publishLocalEdits,
} from "@specweave-studio/shared/sharedModelSetup";
import { createRoot } from "react-dom/client";

import { SharedModelSetupCard } from "~/components/settings/SharedModelSetupCard";
import { fixture } from "./stubs/store";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const NAMES: Record<string, string> = {
  "claude-fable-5-2": "Claude Fable 5.2",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "gpt-6-astra": "GPT-6 Astra",
  "gemini-4-neon": "Gemini 4 Neon",
  "muse-code-1.0": "Muse Code 1.0",
};
function provider(
  id: string,
  name: string,
  slugs: string[],
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(id),
    displayName: name,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-08T15:00:00.000Z",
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
const sel = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const claude = provider("claudeAgent", "Claude", ["claude-fable-5-2", "claude-sonnet-5-5"]);
const codex = provider("codex", "Codex", ["gpt-6-astra"]);
const copilot = provider("copilot", "GitHub Copilot", ["gemini-4-neon", "gpt-6-astra"]);
const muse = provider("muse", "Muse Code", ["muse-code-1.0"]);
const providers = [claude, codex, copilot, muse];
const id = (value: string) => ProviderInstanceId.make(value);

const m5Setup = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
  modelLanes: {
    complex: [sel("claudeAgent", "claude-fable-5-2"), sel("codex", "gpt-6-astra")],
    routine: [sel("claudeAgent", "claude-sonnet-5-5"), sel("muse", "muse-code-1.0")],
  },
  defaultModelProviders: [id("muse"), id("copilot"), id("claudeAgent"), id("codex")],
  adversarialReview: { reviewers: [sel("copilot", "gemini-4-neon")] },
  advisor: { enabled: true },
});
const m4Old = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
  modelLanes: {
    complex: [sel("claudeAgent", "claude-fable-5-2"), sel("copilot", "gpt-6-astra")],
    routine: [sel("claudeAgent", "claude-sonnet-5-5")],
  },
  defaultModelProviders: [id("copilot"), id("muse"), id("claudeAgent")],
  adversarialReview: { reviewers: [sel("copilot", "gemini-4-neon")], tier: "frontier" },
});
const m1Old = m5Setup;

function machine(
  label: string,
  settings: ServerSettings | null,
  list: ServerProvider[] = providers,
) {
  return {
    environmentId: label as EnvironmentId,
    label,
    connection: { phase: settings === null ? "offline" : "connected" },
    serverConfig: settings === null ? null : { settings, providers: list },
  };
}

fixture.writable = new Set(["M5", "m4", "m1"]);
if (params.get("state") === "status") {
  const on = (s: ServerSettings) =>
    applyServerSettingsPatch(
      s,
      enableSharing(
        machineSetupValues(m5Setup),
        { environmentId: "M5", label: "M5" },
        new Date("2026-12-08T15:04:00.000Z"),
      ),
    );
  const m5 = on(m5Setup);
  // m4 moved GPT-6 Astra to the top after sharing; M5 has not heard yet.
  const m4Edit = applyServerSettingsPatch(on(m4Old), {
    modelLanes: {
      complex: [sel("codex", "gpt-6-astra"), sel("claudeAgent", "claude-fable-5-2")],
      routine: m5Setup.modelLanes.routine,
    },
  });
  const m4 = {
    ...m4Edit,
    sharedModelSetup: publishLocalEdits(
      m4Edit,
      { environmentId: "m4", label: "m4" },
      new Date("2026-12-08T15:09:00.000Z"),
    )!,
  };
  const m1Shared = on(m1Old);
  const m1 = applyServerSettingsPatch(
    m1Shared,
    keepSectionLocal(m1Shared.sharedModelSetup, "review"),
  );
  fixture.environments = [
    machine("M5", m5, [
      claude,
      provider("codex", "Codex", ["gpt-6-astra"], { auth: { status: "unauthenticated" } }),
      copilot,
      muse,
    ]),
    machine("m4", m4),
    machine("m1", m1),
    machine("mini", null),
  ];
  fixture.snapshots = [
    {
      environmentId: "m4",
      label: "m4",
      createdAt: "2026-12-08T15:04:00.000Z",
      values: machineSetupValues(m4Old),
    },
  ];
} else {
  fixture.environments = [
    machine("M5", m5Setup),
    machine("m4", m4Old),
    machine("m1", m1Old),
    machine("mini", null),
  ];
}

createRoot(document.getElementById("root")!).render(
  <div className="mx-auto max-w-3xl p-6">
    <SharedModelSetupCard environmentId={"M5" as EnvironmentId} />
  </div>,
);
