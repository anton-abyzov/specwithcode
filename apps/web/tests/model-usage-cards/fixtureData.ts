// Fictional providers in the shapes the 1804 research read on a real machine: one per
// reading kind. The verifier freezes the clock at December 11, 2026, 19:00 UTC.
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerSettings,
} from "@specweave-studio/contracts";

const NOW = Date.parse("2026-12-11T19:00:00.000Z");
const DAY = 86_400_000;
const checkedAt = new Date(NOW - 2 * 60_000).toISOString();
const weeklyReset = new Date(NOW + 3 * DAY).toISOString();
const sessionReset = new Date(NOW + 2 * 3_600_000).toISOString();
const monthlyReset = "2027-01-01T00:00:00.000Z";
const copilotIcon = "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg";

function provider(
  id: string,
  driver: string,
  displayName: string,
  models: ReadonlyArray<string>,
  usageLimits: ServerProviderUsageLimits | undefined,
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
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...(usageLimits === undefined ? {} : { usageLimits }),
    ...over,
  } as ServerProvider;
}

const copilotSpent: ServerProviderUsageLimits = {
  checkedAt,
  ordinaryUsageAllowed: true,
  windows: [
    {
      id: "premium_interactions",
      kind: "monthly",
      label: "Premium requests",
      usedPercent: 100,
      resetsAt: monthlyReset,
      used: 175000,
      limit: 175000,
      unit: "premium requests",
    },
  ],
} as ServerProviderUsageLimits;

export const providers: ReadonlyArray<ServerProvider> = [
  provider("claudeAgent", "claudeAgent", "Claude", ["claude-opus-5-5", "claude-fable-5-2"], {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 40,
        resetsAt: sessionReset,
      },
      { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 77, resetsAt: weeklyReset },
    ],
  } as ServerProviderUsageLimits),
  provider("codex", "codex", "Codex", ["gpt-6.1-sol"], {
    checkedAt,
    windows: [],
    externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/codex/settings/usage" },
    unavailable: {
      reason: "unsupported",
      message: "Usage limits are not available for this sign-in.",
    },
  } as ServerProviderUsageLimits),
  provider(
    "acpRegistry_github_copilot",
    "acpRegistry",
    "GitHub Copilot",
    ["gpt-6.1-sol"],
    copilotSpent,
    {
      iconUrl: copilotIcon,
      auth: { status: "unknown" },
    } as Partial<ServerProvider>,
  ),
  provider(
    "acpRegistry_github_copilot_2",
    "acpRegistry",
    "GitHub Copilot Enterprise",
    ["gpt-6.1-sol"],
    copilotSpent,
    { iconUrl: copilotIcon, auth: { status: "unknown" } } as Partial<ServerProvider>,
  ),
  provider("antigravity", "antigravity", "Antigravity", ["gemini-3-pro", "claude-sonnet-5"], {
    checkedAt,
    windows: [
      {
        id: "Gemini%20Pro/Weekly",
        kind: "weekly",
        label: "Gemini Pro: Weekly",
        usedPercent: 38,
        resetsAt: weeklyReset,
        modelScope: "Gemini Pro",
        modelIds: ["gemini-3-pro"],
      },
      {
        id: "Claude/Weekly",
        kind: "weekly",
        label: "Claude: Weekly",
        usedPercent: 64,
        resetsAt: weeklyReset,
        modelScope: "Claude",
        modelIds: ["claude-sonnet-5"],
      },
    ],
  } as ServerProviderUsageLimits),
  provider(
    "claudeAgent_deepseek",
    "claudeAgent",
    "DeepSeek",
    ["deepseek-v4"],
    {
      checkedAt,
      windows: [],
      deepSeekBalance: {
        isAvailable: true,
        balances: [{ currency: "USD", total: "12.50", granted: "0", toppedUp: "12.50" }],
      },
    } as ServerProviderUsageLimits,
    {
      openModelPreset: "deepseek",
      auth: { status: "authenticated", type: "apiKey" },
    } as Partial<ServerProvider>,
  ),
  provider("acpRegistry_gemini", "acpRegistry", "Gemini CLI", ["gemini-3-pro"], undefined, {
    auth: { status: "unknown", type: "vertex-ai" },
  } as Partial<ServerProvider>),
  provider("muse", "muse", "Muse Code", ["muse-wonder-full-1.0"], undefined),
];

const sel = (instanceId: string, model: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});

/** Daily starts on the spent Copilot, so its row carries the same limit chip as Sources. */
export const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  modelLanes: {
    routine: [
      sel("acpRegistry_github_copilot", "gpt-6.1-sol"),
      sel("claudeAgent", "claude-opus-5-5"),
    ],
    complex: [sel("claudeAgent", "claude-fable-5-2"), sel("codex", "gpt-6.1-sol")],
  },
  adversarialReview: {
    ...DEFAULT_SERVER_SETTINGS.adversarialReview,
    autoOnFeatureComplete: false,
    tier: "regular",
    reviewers: [sel("codex", "gpt-6.1-sol"), sel("muse", "muse-wonder-full-1.0")],
  },
} as unknown as ServerSettings;
