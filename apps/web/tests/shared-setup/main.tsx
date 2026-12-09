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
  "claude-opus-5-5": "Claude Opus 5.5",
  "muse-wonder-full-1.0": "Muse Wonder Full 1.0",
  auto: "Auto",
  default: "Default",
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
  const m4 = applyServerSettingsPatch(m4Edit, {
    sharedModelSetup: publishLocalEdits(
      m4Edit,
      { environmentId: "m4", label: "m4" },
      new Date("2026-12-08T15:09:00.000Z"),
    )!,
  });
  const m1Shared = on(m1Old);
  const m1 = applyServerSettingsPatch(m1Shared, keepSectionLocal("review"));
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
  // Shaped like the owner's four machines: each has its own sources and ids
  // for them, and a long "Never continue on" list.
  const sol = ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-luna"];
  const old = ["gpt-5-mini", "gpt-5.1", "gpt-5.2", "gpt-5.4", "gpt-5.4-mini", "gpt-5.5"];
  const flash = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash"];
  const named = (slug: string) => {
    const [head = "", ...rest] = slug.split("-");
    const words = rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1));
    return head === "gpt"
      ? `GPT-${words.join(" ")}`
      : [head.charAt(0).toUpperCase() + head.slice(1), ...words].join(" ");
  };
  const cat = (pid: string, name: string, slugs: string[]) => {
    const made = provider(pid, name, slugs);
    return {
      ...made,
      models: made.models.map((m) => ({ ...m, name: NAMES[m.slug] ?? named(m.slug) })),
    };
  };
  const opus = "claude-opus-5-5";
  const claudeAll = cat("claudeAgent", "Claude", ["claude-fable-5-2", "claude-sonnet-5-5", opus]);
  const codexAll = cat("codex", "Codex", ["gpt-6-astra", ...sol]);
  const museAll = cat("muse", "Muse Code", ["muse-wonder-full-1.0"]);
  const m5Providers = [
    claudeAll,
    codexAll,
    museAll,
    cat("acpRegistry_github_copilot", "Copilot personal (anton-abyzov)", [
      "gemini-4-neon",
      "auto",
      "default",
    ]),
    cat("acpRegistry_github_copilot_2", "Copilot Enterprise (abycrash)", [
      "gemini-4-neon",
      "auto",
      "default",
    ]),
    cat("acpRegistry_gemini_cli", "Gemini CLI (Vertex AI)", ["gemini-4-neon"]),
  ];
  const m4Providers = [
    claudeAll,
    codexAll,
    museAll,
    cat("copilotEnterprise", "Copilot Enterprise (abycrash)", ["gemini-4-neon"]),
    cat("geminiVertex", "Gemini CLI (Vertex AI)", ["gemini-4-neon"]),
    cat("grok", "Grok Build (Cursor account)", ["gemini-4-carbon", "auto", "default"]),
  ];
  const miniProviders = [
    cat("claudeAgent", "Claude", ["claude-fable-5-2", "claude-sonnet-5-5", opus]),
    codexAll,
    cat("muse", "Muse Code", []),
    cat("copilot", "GitHub Copilot", ["gemini-4-neon", "default"]),
    cat("antigravity", "Antigravity", ["gemini-4-neon", "gemini-4-carbon", ...flash]),
  ];
  const high = (entry: ModelSelection): ModelSelection => ({
    ...entry,
    options: [{ id: "reasoningEffort", value: "high" }],
  });
  const never = (models: string[], instanceId?: string) =>
    models.map((model) => (instanceId ? { model, instanceId: id(instanceId) } : { model }));
  const m5Wide = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    modelLanes: {
      complex: [
        high(sel("claudeAgent", "claude-fable-5-2")),
        high(sel("codex", "gpt-6-astra")),
        sel("acpRegistry_github_copilot", "gemini-4-neon"),
        sel("claudeAgent", opus),
      ],
      routine: [
        sel("claudeAgent", "claude-sonnet-5-5"),
        high(sel("muse", "muse-wonder-full-1.0")),
        sel("acpRegistry_github_copilot_2", "gemini-4-neon"),
      ],
    },
    adversarialReview: {
      reviewers: [
        sel("acpRegistry_github_copilot_2", "gemini-4-neon"),
        sel("acpRegistry_gemini_cli", "gemini-4-neon"),
        sel("claudeAgent", opus),
      ],
      autoOnFeatureComplete: true,
    },
    advisor: { enabled: true },
    providerLimitExcludedModels: [
      ...never(sol),
      ...never(["auto", "default"], "acpRegistry_github_copilot"),
      ...never(["auto", "default"], "acpRegistry_github_copilot_2"),
    ],
  });
  const m4Wide = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    modelLanes: {
      complex: [sel("claudeAgent", "claude-fable-5-2"), sel("codex", "gpt-6-astra")],
      routine: [sel("claudeAgent", "claude-sonnet-5-5"), sel("muse", "muse-wonder-full-1.0")],
    },
    adversarialReview: {
      reviewers: [
        sel("copilotEnterprise", "gemini-4-neon"),
        sel("geminiVertex", "gemini-4-neon"),
        sel("grok", "gemini-4-carbon"),
      ],
      autoOnFeatureComplete: true,
    },
    providerLimitExcludedModels: [
      ...never(old),
      ...never(["auto", "default", "gemini-4-carbon"], "grok"),
      ...never(sol.toReversed()),
    ],
  });
  const miniWide = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    modelLanes: {
      complex: [
        sel("claudeAgent", "claude-fable-5-2"),
        sel("codex", "gpt-6-astra"),
        sel("claudeAgent", opus),
      ],
      routine: [sel("claudeAgent", "claude-sonnet-5-5")],
    },
    adversarialReview: { reviewers: [sel("copilot", "gemini-4-neon")] },
    providerLimitExcludedModels: [
      ...never(sol, "codex"),
      ...never(["gemini-4-carbon", "gemini-4-neon", ...flash], "antigravity"),
      ...never(["default"], "copilot"),
    ],
  });
  fixture.writable = new Set(["M5", "m4", "linux-mini", "m1"]);
  fixture.environments = [
    machine("m4", m4Wide, m4Providers),
    machine("linux-mini", miniWide, miniProviders),
    machine("m1", applyServerSettingsPatch(m5Wide, { advisor: { enabled: false } }), m5Providers),
    machine("M5", m5Wide, m5Providers),
    machine("mini", null),
  ];
}

const width = params.get("width");
createRoot(document.getElementById("root")!).render(
  <div className={width ? "p-3" : "mx-auto max-w-3xl p-6"}>
    <SharedModelSetupCard environmentId={"M5" as EnvironmentId} />
  </div>,
);
