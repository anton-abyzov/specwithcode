// Fictional providers for the Tracks rows (1807): Claude Code models with Ultracode, Gemini
// through GitHub Copilot naming its levels by id, Muse, and Codex rows with and without a
// speed choice. No usage readings: the rows' option controls are what this fixture shows.
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";

const checkedAt = "2026-12-11T18:58:00.000Z";
const copilotIcon = "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg";

const select = (id: string, ids: ReadonlyArray<string>, label: (id: string) => string) => ({
  id,
  label: "Reasoning",
  type: "select" as const,
  options: ids.map((level) => ({ id: level, label: label(level) })),
});
const titled = (id: string) =>
  id === "xhigh" ? "Extra High" : id.charAt(0).toUpperCase() + id.slice(1);
const claudeOptions = {
  optionDescriptors: [
    select("effort", ["low", "medium", "high", "xhigh", "max"], titled),
    { id: "ultracode", label: "Ultracode", type: "boolean" as const },
  ],
};
// GitHub Copilot over ACP names each level by its id.
const copilotOptions = {
  optionDescriptors: [select("reasoning_effort", ["low", "medium", "high", "xhigh"], (id) => id)],
};
const museOptions = {
  optionDescriptors: [select("effort", ["low", "medium", "high", "xhigh", "max"], titled)],
};
// A Codex model this sign-in lists without a speed choice.
const codexOptions = {
  optionDescriptors: [select("reasoningEffort", ["low", "medium", "high", "xhigh"], titled)],
};

function provider(
  id: string,
  driver: string,
  displayName: string,
  models: ReadonlyArray<readonly [slug: string, name: string, capabilities: unknown]>,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    version: null,
    models: models.map(([slug, name, capabilities]) => ({
      slug,
      name,
      isCustom: false,
      capabilities,
    })),
    slashCommands: [],
    skills: [],
    ...over,
  } as ServerProvider;
}

export const providers: ReadonlyArray<ServerProvider> = [
  provider("claudeAgent", "claudeAgent", "Claude", [
    ["claude-opus-5-5", "Claude Opus 5.5", claudeOptions],
    ["claude-fable-5-2", "Claude Fable 5.2", claudeOptions],
  ]),
  provider(
    "acpRegistry_github_copilot_2",
    "acpRegistry",
    "GitHub Copilot Enterprise",
    [["gemini-4-neon", "Gemini 4 Neon", copilotOptions]],
    { iconUrl: copilotIcon } as Partial<ServerProvider>,
  ),
  provider(
    "acpRegistry_github_copilot",
    "acpRegistry",
    "GitHub Copilot",
    [["gemini-4-neon", "Gemini 4 Neon", copilotOptions]],
    { iconUrl: copilotIcon } as Partial<ServerProvider>,
  ),
  provider("muse", "muse", "Muse Code", [
    ["muse-wonder-full-1.0", "Muse Wonder Full 1.0", museOptions],
  ]),
  provider("codex", "codex", "Codex", [["gpt-6-astra", "GPT-6-Astra", codexOptions]]),
];

const sel = (instanceId: string, model: string, options?: ReadonlyArray<object>) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
  ...(options === undefined ? {} : { options }),
});
const ultracode = { id: "ultracode", value: true };

const baseSettings = {
  ...DEFAULT_SERVER_SETTINGS,
  modelLanes: {
    routine: [
      sel("claudeAgent", "claude-opus-5-5", [{ id: "effort", value: "medium" }, ultracode]),
      sel("acpRegistry_github_copilot_2", "gemini-4-neon", [
        { id: "reasoning_effort", value: "xhigh" },
      ]),
      sel("muse", "muse-wonder-full-1.0", [{ id: "effort", value: "xhigh" }]),
    ],
    complex: [
      sel("claudeAgent", "claude-fable-5-2", [{ id: "effort", value: "medium" }, ultracode]),
      // Saved on Codex, which no longer lists it.
      sel("codex", "gpt-6.3-astra"),
      sel("codex", "gpt-6-astra", [{ id: "reasoningEffort", value: "medium" }]),
      sel("acpRegistry_github_copilot", "gemini-4-neon", [
        { id: "reasoning_effort", value: "medium" },
      ]),
    ],
  },
  adversarialReview: {
    ...DEFAULT_SERVER_SETTINGS.adversarialReview,
    autoOnFeatureComplete: true,
    tier: "regular",
    reviewers: [
      sel("acpRegistry_github_copilot_2", "gemini-4-neon", [
        { id: "reasoning_effort", value: "high" },
      ]),
      sel("claudeAgent", "claude-opus-5-5", [{ id: "effort", value: "medium" }, ultracode]),
    ],
  },
} as unknown as ServerSettings;

// `?complex=empty` shows Complex emptied by choice (1934); `&fallback=off` turns off
// "Use Daily when Complex has no model".
const search = new URLSearchParams(globalThis.location?.search ?? "");
const emptyComplex = search.get("complex") === "empty";
const fallbackOff = search.get("fallback") === "off";

export const settings = {
  ...baseSettings,
  modelLanes: {
    ...baseSettings.modelLanes,
    ...(emptyComplex ? { complex: [], complexEmpty: true } : {}),
    ...(fallbackOff ? { complexFallsBackToDaily: false } : {}),
  },
} as unknown as ServerSettings;
