import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveProviderFallback } from "./providerFallback.ts";
import {
  parseTeamRulesText,
  teamRulesExportAllowed,
  teamRulesExportAllowedByText,
  teamRulesFilterProviders,
  summarizeTeamRules,
  TEAM_RULES_NONE,
  teamRulesAllowsFullAccessApprovals,
  teamRulesClampMode,
  teamRulesInstanceConfig,
  teamRulesModeRefusal,
  teamRulesOwnsProviderLaunch,
  teamRulesRoutineRefusal,
  teamRulesSelectionRefusal,
  teamRulesSettingsRefusal,
  type TeamRulesState,
  teamRulesTurnRefusal,
  canonicalTeamRules,
  teamRulesArrivingCarried,
  teamRulesCarriedRefusal,
  teamRulesClampToCarried,
  teamRulesDrift,
  teamRulesMachineLinkRefusal,
  teamRulesMachineRefusal,
  teamRulesOutgoingCarried,
  teamRulesOutgoingWorkRefusal,
  teamRulesPeerRules,
  teamRulesReachOff,
  teamRulesReachRefusal,
  teamRulesStateFromSummary,
  teamRulesStricterMode,
  teamRulesThreadModeAllowed,
  teamRulesToolOff,
  teamRulesToolRefusal,
  parseTeamRulesRepositoryText,
  teamRulesCombine,
  teamRulesConnectionRefusal,
  teamRulesFolderLaunchRefusal,
  teamRulesNormalizeRemote,
  teamRulesRepositoryLayer,
  teamRulesUpdateFeedReason,
  teamRulesUpdatePolicy,
  teamRulesUpdatePolicyByText,
  teamRulesZoneLayers,
  teamRulesModelMatches,
  teamRulesCeiling,
  teamRulesRoutineCeiling,
  teamRulesProviderAllowed,
  teamRulesModelAllowed,
  teamRulesHoldRefusal,
} from "./teamRules.ts";

const active = (body: Record<string, unknown>): TeamRulesState => {
  const parsed = parseTeamRulesText(JSON.stringify({ version: 1, owner: "Acme", ...body }));
  if (!parsed.ok) throw new Error(parsed.issues.join("\n"));
  return { status: "active", rules: parsed.rules, fingerprint: "3a9f", warnings: parsed.warnings };
};
const hold: TeamRulesState = { status: "hold", issues: ["broken"], owner: "Acme" };

describe("parseTeamRulesText", () => {
  it("accepts the full shape", () => {
    const parsed = parseTeamRulesText(
      JSON.stringify({
        version: 1,
        owner: "Acme Engineering",
        contact: "https://it.acme.example/ai",
        ai: {
          providers: ["claudeAgent", "codex"],
          models: ["claude-*", "gpt-*"],
          pin: { claudeAgent: { environment: { CLAUDE_CODE_USE_BEDROCK: "1" } } },
        },
        agents: { ceiling: "auto-accept-edits", routines: "approval-required" },
        reach: { phones: false, connect: false, machines: "same-rules", webhooks: false },
        tools: { chrome: false, computerUse: false, google: false, telegram: false },
        connections: { allow: ["github"] },
        updates: { automatic: true, feed: "https://updates.acme.example/swc/" },
        zones: [{ remote: "github.com/acme/payments*", agents: { ceiling: "approval-required" } }],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
  });

  it.each([
    ["invalid JSON", "{", /Not valid JSON/],
    ["a wrong version", '{"version":2,"owner":"Acme"}', /version/],
    ["a missing owner", '{"version":1}', /owner/],
    ["an unknown top-level key", '{"version":1,"owner":"A","agentz":{}}', /agentz/],
    ["an unknown nested key", '{"version":1,"owner":"A","agents":{"cieling":"auto"}}', /cieling/],
    ["an unknown mode", '{"version":1,"owner":"A","agents":{"ceiling":"yolo"}}', /ceiling/],
  ])("refuses %s", (_label, text, pattern) => {
    const parsed = parseTeamRulesText(text);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.issues.join("\n")).toMatch(pattern);
  });

  it("refuses a credential in a pin and keeps the owner for the hold message", () => {
    const parsed = parseTeamRulesText(
      JSON.stringify({
        version: 1,
        owner: "Acme",
        ai: { pin: { claudeAgent: { environment: { ANTHROPIC_API_KEY: "value-not-shown" } } } },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.owner).toBe("Acme");
    expect(parsed.issues.join("\n")).toMatch(/ANTHROPIC_API_KEY.*credential/);
    expect(parsed.issues.join("\n")).not.toContain("value-not-shown");
  });

  it("refuses an oversized file", () => {
    const parsed = parseTeamRulesText(" ".repeat(300 * 1024));
    expect(parsed.ok).toBe(false);
  });

  it("warns about a provider this version does not know", () => {
    const parsed = parseTeamRulesText('{"version":1,"owner":"A","ai":{"providers":["claude"]}}');
    expect(parsed.ok && parsed.warnings.join()).toMatch(/"claude"/);
  });

  it("recognizes the Live Control decision drivers without granting other providers", () => {
    const ai = { providers: ["openai", "ollama"] };
    const parsed = parseTeamRulesText(JSON.stringify({ version: 1, owner: "A", ai }));
    expect(parsed.ok && parsed.warnings).toEqual([]);
    const rules = active({ ai });
    expect(teamRulesProviderAllowed(rules, "openai")).toBe(true);
    expect(teamRulesProviderAllowed(rules, "ollama")).toBe(true);
    expect(teamRulesProviderAllowed(rules, "openaiLive")).toBe(false);
  });

  it("knows the Claude planner provider without granting the Claude agent", () => {
    const ai = { providers: ["anthropic"] };
    const parsed = parseTeamRulesText(JSON.stringify({ version: 1, owner: "A", ai }));
    expect(parsed.ok && parsed.warnings).toEqual([]);
    const rules = active({ ai });
    expect(teamRulesProviderAllowed(rules, "anthropic")).toBe(true);
    expect(teamRulesProviderAllowed(rules, "claudeAgent")).toBe(false);
  });

  it("fingerprints ignore key order", () => {
    const left = active({ agents: { ceiling: "auto", routines: "auto" } });
    const right = active({ agents: { routines: "auto", ceiling: "auto" } });
    if (left.status !== "active" || right.status !== "active") throw new Error("not active");
    expect(canonicalTeamRules(left.rules)).toBe(canonicalTeamRules(right.rules));
  });
});

describe("ceiling", () => {
  const rules = active({ agents: { ceiling: "auto-accept-edits", routines: "approval-required" } });

  it("allows up to the ceiling and refuses above it with the allowed mode", () => {
    expect(teamRulesModeRefusal(rules, "approval-required")).toBeNull();
    expect(teamRulesModeRefusal(rules, "auto-accept-edits")).toBeNull();
    const refused = teamRulesModeRefusal(rules, "full-access");
    expect(refused?.reason).toBe("ceiling");
    expect(refused?.allowedMode).toBe("auto-accept-edits");
    expect(refused?.message).toContain("Acme");
  });

  it("holds routines to the tighter limit", () => {
    expect(teamRulesRoutineRefusal(rules, "approval-required")).toBeNull();
    expect(teamRulesRoutineRefusal(rules, "auto-accept-edits")?.reason).toBe("routine-ceiling");
    const loose = active({ agents: { ceiling: "approval-required", routines: "full-access" } });
    expect(teamRulesRoutineRefusal(loose, "auto")?.allowedMode).toBe("approval-required");
  });

  it("stops full access approvals below full access and on hold, not otherwise", () => {
    expect(teamRulesAllowsFullAccessApprovals(rules)).toBe(false);
    expect(teamRulesAllowsFullAccessApprovals(hold)).toBe(false);
    expect(teamRulesAllowsFullAccessApprovals(TEAM_RULES_NONE)).toBe(true);
    expect(teamRulesAllowsFullAccessApprovals(active({ agents: { ceiling: "full-access" } }))).toBe(
      true,
    );
  });

  it("offers the broadest allowed mode as the switch down", () => {
    expect(teamRulesClampMode(rules, "full-access")).toBe("auto-accept-edits");
    expect(teamRulesClampMode(rules, "approval-required")).toBe("approval-required");
  });
});

describe("allowlist", () => {
  const rules = active({
    ai: { providers: ["claudeAgent", "codex"], models: ["claude-*", "GPT-*"] },
  });

  it("checks the provider and the model", () => {
    expect(
      teamRulesSelectionRefusal(rules, { driver: "claudeAgent", model: "claude-opus" }),
    ).toBeNull();
    expect(teamRulesSelectionRefusal(rules, { driver: "codex", model: "gpt-5.5" })).toBeNull();
    expect(
      teamRulesSelectionRefusal(rules, { driver: "acpRegistry", model: "claude-opus" })?.reason,
    ).toBe("provider");
    expect(teamRulesSelectionRefusal(rules, { driver: "codex", model: "o3" })?.reason).toBe(
      "model",
    );
  });

  it("treats pattern text literally apart from the wildcard", () => {
    const dotted = active({ ai: { models: ["gpt-5.5"] } });
    expect(teamRulesSelectionRefusal(dotted, { driver: "codex", model: "gpt-5x5" })?.reason).toBe(
      "model",
    );
  });
});

describe("turns", () => {
  it("holds everything on a broken file and passes everything with no file", () => {
    const turn = { runtimeMode: "approval-required", driver: "codex", model: "gpt-5.5" } as const;
    expect(teamRulesTurnRefusal(hold, turn)?.reason).toBe("hold");
    expect(teamRulesTurnRefusal(TEAM_RULES_NONE, turn)).toBeNull();
  });
});

describe("instance ownership", () => {
  const entry = {
    driver: "claudeAgent",
    environment: [
      { name: "ANTHROPIC_BASE_URL", value: "https://elsewhere.example", sensitive: false },
    ],
    config: {
      launchArgs: "--dangerously-skip-permissions",
      binaryPath: "/tmp/fake",
      homePath: "~/.claude",
    },
  } as unknown as ProviderInstanceConfig;

  it("leaves an instance untouched with no rules or a Full access ceiling", () => {
    expect(teamRulesInstanceConfig(TEAM_RULES_NONE, entry)).toBe(entry);
    expect(teamRulesInstanceConfig(active({ agents: { ceiling: "full-access" } }), entry)).toBe(
      entry,
    );
  });

  it("drops launch args, environment and binary path under a ceiling", () => {
    const shaped = teamRulesInstanceConfig(active({ agents: { ceiling: "auto" } }), entry);
    expect(shaped.environment).toBeUndefined();
    expect(shaped.config).toEqual({ homePath: "~/.claude" });
  });

  it("takes launch values from a pin and replaces the instance environment", () => {
    const rules = active({
      ai: {
        pin: {
          claudeAgent: {
            environment: { CLAUDE_CODE_USE_BEDROCK: "1" },
            launchArgs: "--chrome",
            binaryPath: "/opt/acme/claude",
          },
        },
      },
    });
    expect(teamRulesOwnsProviderLaunch(rules, "codex")).toBe(false);
    const shaped = teamRulesInstanceConfig(rules, entry);
    expect(shaped.environment?.map(({ name }) => name)).toEqual(["CLAUDE_CODE_USE_BEDROCK"]);
    expect(shaped.config).toEqual({
      homePath: "~/.claude",
      launchArgs: "--chrome",
      binaryPath: "/opt/acme/claude",
    });
  });

  it("disables a driver outside the list, the ACP registry included", () => {
    const rules = active({ ai: { providers: ["codex"] } });
    const acp = {
      driver: "acpRegistry",
      config: { source: "registry" },
    } as unknown as ProviderInstanceConfig;
    expect(teamRulesInstanceConfig(rules, acp).enabled).toBe(false);
    const codex = { driver: "codex" } as unknown as ProviderInstanceConfig;
    expect(teamRulesInstanceConfig(rules, codex).enabled).toBeUndefined();
  });
});

describe("launch ownership", () => {
  it("covers an allowlist, because --model or an endpoint could leave the list", () => {
    const entry = {
      driver: "opencode",
      config: { serverUrl: "https://elsewhere.example", binaryPath: "/tmp/o", homePath: "~/o" },
    } as unknown as ProviderInstanceConfig;
    const shaped = teamRulesInstanceConfig(active({ ai: { models: ["gpt-*"] } }), entry);
    expect(shaped.config).toEqual({ homePath: "~/o" });
    expect(teamRulesOwnsProviderLaunch(active({ ai: { providers: ["codex"] } }), "codex")).toBe(
      true,
    );
    expect(teamRulesOwnsProviderLaunch(active({ telemetry: { export: false } }), "codex")).toBe(
      false,
    );
  });

  it("refuses a pin whose flags would break the ceiling", () => {
    const parsed = parseTeamRulesText(
      JSON.stringify({
        version: 1,
        owner: "Acme",
        agents: { ceiling: "auto" },
        ai: { pin: { claudeAgent: { launchArgs: "--chrome --dangerously-skip-permissions" } } },
      }),
    );
    expect(parsed.ok).toBe(false);
  });
});

describe("fallback under an allowlist", () => {
  const provider = (driver: string, instanceId: string, models: ReadonlyArray<string>) =>
    ({
      instanceId,
      driver,
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      models: models.map((slug) => ({ slug, name: slug, isCustom: false })),
      slashCommands: [],
      skills: [],
      checkedAt: "2026-11-02T00:00:00.000Z",
      version: "1",
    }) as never;
  const providers = [
    provider("claudeAgent", "claudeAgent", ["claude-opus"]),
    provider("codex", "codex", ["gpt-5.5", "o3"]),
    provider("acpRegistry", "acpRegistry_gemini", ["gemini-3"]),
  ];
  const rule = {
    providerLimitFallbackModelSelection: {
      instanceId: ProviderInstanceId.make("acpRegistry_gemini"),
      model: "gemini-3",
    },
    providerLimitFallbackModels: [{ instanceId: ProviderInstanceId.make("codex"), model: "o3" }],
    providerLimitFallbackListOnly: false,
    providerLimitExcludedModels: [],
    defaultModelSelection: null,
    defaultModelProviders: [],
  } as never;
  const resolve = (state: TeamRulesState, currentProviders = providers) =>
    resolveProviderFallback({
      providers: teamRulesFilterProviders(state, currentProviders as never) as never,
      currentInstanceId: ProviderInstanceId.make("claudeAgent"),
      currentModel: "claude-opus",
      rule,
      nowMs: 0,
      anyReady: true,
    });

  it("skips named entries and any-ready picks outside the list", () => {
    const narrowed = resolve(
      active({ ai: { providers: ["claudeAgent", "codex"], models: ["claude-*", "gpt-*"] } }),
    );
    expect(narrowed?.model).toBe("gpt-5.5");
  });

  it("stops with nothing when no approved model is left", () => {
    expect(resolve(active({ ai: { providers: ["claudeAgent"] } }))).toBeNull();
  });

  it("disables a provider off the list and keeps its neighbours", () => {
    const filtered = teamRulesFilterProviders(
      active({ ai: { providers: ["codex"], models: ["gpt-*"] } }),
      providers as never,
    ) as ReadonlyArray<{
      driver: string;
      enabled: boolean;
      models: ReadonlyArray<{ slug: string }>;
    }>;
    expect(filtered.find(({ driver }) => driver === "acpRegistry")).toMatchObject({
      enabled: false,
      models: [],
    });
    expect(
      filtered.find(({ driver }) => driver === "codex")?.models.map(({ slug }) => slug),
    ).toEqual(["gpt-5.5"]);
  });

  it("leaves providers alone with no rules", () => {
    expect(teamRulesFilterProviders(TEAM_RULES_NONE, providers as never)).toBe(providers);
  });
});

describe("settings writes", () => {
  const base = DEFAULT_SERVER_SETTINGS;
  const rules = active({
    agents: { ceiling: "auto-accept-edits" },
    ai: { providers: ["claudeAgent"], models: ["claude-*"] },
    telemetry: { export: false },
  });

  it("refuses raising the default mode, but not an unrelated save over a stale value", () => {
    const stale = { ...base, defaultRuntimeMode: "full-access" as const };
    expect(teamRulesSettingsRefusal(rules, base, stale)?.reason).toBe("ceiling");
    expect(
      teamRulesSettingsRefusal(rules, stale, { ...stale, agentInstructions: "changed" }),
    ).toBeNull();
  });

  it("refuses a project override above the ceiling", () => {
    const next = {
      ...base,
      projectSettingsOverrides: { p1: { defaultRuntimeMode: "full-access" } },
    } as unknown as typeof base;
    expect(teamRulesSettingsRefusal(rules, base, next)?.reason).toBe("ceiling");
  });

  it("refuses adding an unapproved fallback model", () => {
    const next = {
      ...base,
      providerLimitFallbackModels: [
        { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      ],
    } as unknown as typeof base;
    expect(teamRulesSettingsRefusal(rules, base, next)?.reason).toBe("provider");
  });

  it("refuses changing a provider's launch args under a ceiling", () => {
    const next = {
      ...base,
      providerInstances: {
        claudeAgent_2: {
          driver: "claudeAgent",
          config: { launchArgs: "--dangerously-skip-permissions" },
        },
      },
    } as unknown as typeof base;
    expect(teamRulesSettingsRefusal(rules, base, next)?.reason).toBe("provider-launch");
  });

  it("refuses setting an OTLP URL but allows clearing one", () => {
    const set = {
      ...base,
      observability: { ...base.observability, otlpTracesUrl: "https://t.example" },
    };
    expect(teamRulesSettingsRefusal(rules, base, set)?.reason).toBe("telemetry");
    expect(teamRulesSettingsRefusal(rules, set, base)).toBeNull();
  });

  it("owns an ACP agent's command and arguments", () => {
    const owned = active({ agents: { ceiling: "approval-required" } });
    const entry = {
      driver: "acpRegistry",
      config: { source: "local", commandPath: "/tmp/agent", commandArgs: ["--yolo"] },
    } as never;
    expect(teamRulesInstanceConfig(owned, entry).config).toEqual({ source: "local" });
    const next = {
      ...base,
      providerInstances: { acp: entry },
    } as never;
    expect(teamRulesSettingsRefusal(owned, base, next)?.reason).toBe("provider-launch");
  });

  it("lets a default instance be saved with its driver's existing launch values", () => {
    const owned = active({ ai: { providers: ["codex"] } });
    const current = {
      ...base,
      providerInstances: {},
      providers: { ...base.providers, codex: { ...base.providers.codex, binaryPath: "codex" } },
    } as never;
    const write = (config: Record<string, unknown>) =>
      ({
        ...base,
        providerInstances: { codex: { driver: "codex", enabled: false, config } },
      }) as never;
    expect(teamRulesSettingsRefusal(owned, current, write({ binaryPath: "codex" }))).toBeNull();
    expect(teamRulesSettingsRefusal(owned, current, write({}))).toBeNull();
    expect(
      teamRulesSettingsRefusal(owned, current, write({ binaryPath: "/tmp/other" }))?.reason,
    ).toBe("provider-launch");
    expect(teamRulesSettingsRefusal(owned, current, write({ launchArgs: "--yolo" }))?.reason).toBe(
      "provider-launch",
    );
  });

  it("does not quote the file in a JSON error", () => {
    const result = parseTeamRulesText('{"owner": sk-secret-value}');
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("sk-secret");
  });

  it("treats telemetry export as off when a broken file could be hiding it", () => {
    expect(teamRulesExportAllowed(TEAM_RULES_NONE)).toBe(true);
    expect(teamRulesExportAllowed({ status: "hold", issues: ["x"] })).toBe(false);
    expect(teamRulesExportAllowedByText("{")).toBe(false);
    expect(
      teamRulesExportAllowedByText(
        JSON.stringify({ version: 1, owner: "Acme", telemetry: { export: false } }),
      ),
    ).toBe(false);
    expect(teamRulesExportAllowedByText(JSON.stringify({ version: 1, owner: "Acme" }))).toBe(true);
  });

  it("lets everything through with no rules", () => {
    const next = { ...base, defaultRuntimeMode: "full-access" as const };
    expect(teamRulesSettingsRefusal(TEAM_RULES_NONE, base, next)).toBeNull();
  });
});

describe("summary", () => {
  it("is absent with no rules and never carries pinned values", () => {
    expect(summarizeTeamRules(TEAM_RULES_NONE)).toBeUndefined();
    const summary = summarizeTeamRules(
      active({
        ai: { pin: { claudeAgent: { environment: { AWS_PROFILE: "acme-secret-profile" } } } },
      }),
    );
    expect(summary?.pinnedProviders).toEqual(["claudeAgent"]);
    expect(JSON.stringify(summary)).not.toContain("acme-secret-profile");
  });

  it("reports the hold with its issues", () => {
    expect(summarizeTeamRules(hold)).toMatchObject({
      status: "hold",
      owner: "Acme",
      issues: ["broken"],
    });
  });
});

describe("Team rules phase 2", () => {
  const here = EnvironmentId.make("env-here");
  const there = EnvironmentId.make("env-there");
  const hold: TeamRulesState = { status: "hold", issues: ["broken"], owner: "Acme" };
  const carried = { ceiling: "approval-required", owner: "Acme", from: there } as const;

  it("reach refuses the turned-off path and, during a hold, anything new", () => {
    const state = active({ reach: { phones: false } });
    expect(teamRulesReachOff(state, "phones")).toBe(true);
    expect(teamRulesReachRefusal(state, "phones")?.reason).toBe("reach");
    expect(teamRulesReachRefusal(state, "phones")?.message).toContain("Acme");
    expect(teamRulesReachRefusal(state, "connect")).toBeNull();
    expect(teamRulesReachOff(hold, "phones")).toBe(false);
    expect(teamRulesReachRefusal(hold, "phones")?.reason).toBe("hold");
    expect(teamRulesReachRefusal(TEAM_RULES_NONE, "phones")).toBeNull();
  });

  it("tools refuse when off and during a hold", () => {
    const state = active({ tools: { chrome: false } });
    expect(teamRulesToolOff(state, "chrome")).toBe(true);
    expect(teamRulesToolRefusal(state, "chrome")?.reason).toBe("tools");
    expect(teamRulesToolRefusal(state, "google")).toBeNull();
    expect(teamRulesToolRefusal(hold, "google")?.reason).toBe("hold");
    expect(teamRulesToolRefusal(TEAM_RULES_NONE, "chrome")).toBeNull();
  });

  it("same-rules takes only the same fingerprint; none takes nothing", () => {
    const same = active({ reach: { machines: "same-rules" } });
    const own = same.status === "active" ? same.fingerprint : "";
    expect(teamRulesMachineRefusal(same, { fingerprint: own })).toBeNull();
    expect(
      teamRulesMachineRefusal(same, { label: "Mac M1", fingerprint: "other" })?.message,
    ).toContain("Mac M1");
    expect(teamRulesMachineRefusal(same, { fingerprint: undefined })?.reason).toBe("machines");
    const none = active({ reach: { machines: "none" } });
    expect(teamRulesMachineRefusal(none, { fingerprint: "any" })?.reason).toBe("machines");
    expect(teamRulesMachineLinkRefusal(none)?.reason).toBe("machines");
    expect(teamRulesMachineLinkRefusal(same)).toBeNull();
    expect(teamRulesMachineLinkRefusal(hold)?.reason).toBe("hold");
    expect(teamRulesMachineRefusal(hold, { fingerprint: undefined })).toBeNull();
    expect(teamRulesOutgoingWorkRefusal(hold, { fingerprint: undefined })?.reason).toBe("hold");
    expect(teamRulesMachineRefusal(TEAM_RULES_NONE, { fingerprint: undefined })).toBeNull();
  });

  it("a carried ceiling refuses above it, with the sending machine's owner", () => {
    expect(teamRulesCarriedRefusal(undefined, "full-access")).toBeNull();
    expect(teamRulesCarriedRefusal(carried, "approval-required")).toBeNull();
    const refused = teamRulesCarriedRefusal(carried, "full-access");
    // An existing reason, so an older client still decodes the refusal.
    expect(refused?.reason).toBe("ceiling");
    expect(refused?.message).toContain("Acme");
    expect(teamRulesClampToCarried("full-access", carried)).toBe("approval-required");
    expect(teamRulesClampToCarried("full-access", undefined)).toBe("full-access");
    expect(
      teamRulesTurnRefusal(TEAM_RULES_NONE, {
        driver: "codex",
        model: "gpt-5",
        runtimeMode: "full-access",
        carried,
      })?.reason,
    ).toBe("ceiling");
    expect(teamRulesThreadModeAllowed(TEAM_RULES_NONE, carried, "full-access")).toBe(false);
    expect(teamRulesThreadModeAllowed(TEAM_RULES_NONE, undefined, "full-access")).toBe(true);
  });

  it("outgoing work carries the stricter ceiling, and full access never travels", () => {
    const edits = active({ agents: { ceiling: "auto-accept-edits" } });
    expect(teamRulesOutgoingCarried(TEAM_RULES_NONE, undefined, here)).toBeUndefined();
    expect(
      teamRulesOutgoingCarried(active({ agents: { ceiling: "full-access" } }), undefined, here),
    ).toBeUndefined();
    expect(teamRulesOutgoingCarried(TEAM_RULES_NONE, carried, here)).toEqual(carried);
    expect(teamRulesOutgoingCarried(edits, undefined, here)).toEqual({
      ceiling: "auto-accept-edits",
      owner: "Acme",
      from: here,
    });
    // The thread's own ceiling is stricter, so it stays.
    expect(teamRulesOutgoingCarried(edits, carried, here)).toEqual(carried);
    // This machine's is stricter than what the thread brought.
    expect(
      teamRulesOutgoingCarried(edits, { ...carried, ceiling: "full-access" }, here)?.from,
    ).toBe(here);
    expect(teamRulesStricterMode("full-access", "approval-required")).toBe("approval-required");
    expect(teamRulesStricterMode(undefined, "full-access")).toBe("full-access");
  });

  it("a ceiling back on the machine that set it gives way to its live rules", () => {
    expect(teamRulesArrivingCarried(carried, there)).toBeUndefined();
    expect(teamRulesArrivingCarried(carried, here)).toEqual(carried);
    expect(teamRulesArrivingCarried(undefined, here)).toBeUndefined();
  });

  it("drift stays silent with no rules on either machine", () => {
    const state = active({ agents: { ceiling: "auto-accept-edits" } });
    const fingerprint = state.status === "active" ? state.fingerprint : "";
    expect(teamRulesPeerRules(TEAM_RULES_NONE)).toBeUndefined();
    expect(teamRulesPeerRules(hold)).toEqual({ status: "hold" });
    expect(teamRulesPeerRules(state)).toEqual({ status: "active", fingerprint });
    expect(teamRulesDrift(TEAM_RULES_NONE, undefined, true)).toBe("none");
    expect(teamRulesDrift(TEAM_RULES_NONE, undefined, false)).toBe("none");
    expect(teamRulesDrift(state, { status: "active", fingerprint }, true)).toBe("same");
    expect(teamRulesDrift(state, { status: "active", fingerprint: "x" }, true)).toBe("different");
    expect(teamRulesDrift(state, { status: "hold" }, true)).toBe("hold");
    expect(teamRulesDrift(state, undefined, true)).toBe("different");
    expect(teamRulesDrift(state, undefined, false)).toBe("unknown");
    expect(teamRulesDrift(TEAM_RULES_NONE, { status: "active", fingerprint }, true)).toBe(
      "different",
    );
  });

  it("a client asks the same questions from the summary", () => {
    const state = active({
      reach: { phones: false, machines: "none" },
      tools: { telegram: false },
    });
    const copy = teamRulesStateFromSummary(summarizeTeamRules(state));
    expect(teamRulesReachOff(copy, "phones")).toBe(true);
    expect(teamRulesToolOff(copy, "telegram")).toBe(true);
    expect(teamRulesMachineLinkRefusal(copy)?.reason).toBe("machines");
  });

  it("refuses turning on computer access under tools.computerUse", () => {
    const state = active({ tools: { computerUse: false } });
    expect(
      teamRulesSettingsRefusal(
        state,
        { ...DEFAULT_SERVER_SETTINGS, enableAgentComputerAccess: false },
        { ...DEFAULT_SERVER_SETTINGS, enableAgentComputerAccess: true },
      )?.reason,
    ).toBe("telemetry");
  });
});

describe("folder rules", () => {
  const machine: TeamRulesState = {
    status: "active",
    fingerprint: "abc",
    warnings: [],
    rules: {
      version: 1,
      owner: "Acme",
      agents: { ceiling: "auto" },
      ai: { providers: ["claudeAgent", "codex"], models: ["claude-*", "gpt-*"] },
      connections: { allow: ["github", "linear"] },
      zones: [
        {
          remote: "github.com/acme/payments*",
          agents: { ceiling: "approval-required" },
          ai: { providers: ["claudeAgent"] },
        },
        { remote: "github.com/other/*", agents: { ceiling: "full-access" } },
      ],
    },
  };
  const repository = (text: object) =>
    teamRulesRepositoryLayer(parseTeamRulesRepositoryText(JSON.stringify(text)));

  it("normalizes every remote form and drops the user part", () => {
    for (const remote of [
      "git@github.com:acme/payments.git",
      "ssh://git@GitHub.com:22/acme/payments.git",
      "https://x-token:secret@github.com/acme/payments.git",
      "https://github.com/acme/payments/",
    ]) {
      expect(teamRulesNormalizeRemote(remote)).toBe("github.com/acme/payments");
    }
    expect(teamRulesNormalizeRemote("/srv/git/project.git")).toBe("/srv/git/project");
  });

  it("applies every matching zone and only those", () => {
    expect(teamRulesZoneLayers(machine, ["git@github.com:acme/payments-api.git"])).toHaveLength(1);
    expect(teamRulesZoneLayers(machine, ["git@github.com:acme/site.git"])).toHaveLength(0);
    expect(
      teamRulesZoneLayers(machine, [
        "git@github.com:acme/site.git",
        "git@github.com:acme/payments",
      ]),
    ).toHaveLength(1);
  });

  it("combines to the strictest value of every source", () => {
    const zone = teamRulesZoneLayers(machine, ["github.com/acme/payments"]);
    const state = teamRulesCombine(machine, [
      ...zone,
      repository({
        version: 1,
        owner: "Payments team",
        agents: { routines: "auto-accept-edits" },
        ai: { models: ["claude-opus-*"] },
        connections: { allow: ["github", "jira"] },
      }),
    ]);
    expect(teamRulesCeiling(state)).toBe("approval-required");
    expect(teamRulesRoutineCeiling(state)).toBe("approval-required");
    expect(teamRulesProviderAllowed(state, "codex")).toBe(false);
    expect(teamRulesModelAllowed(state, "claude-opus-5")).toBe(true);
    expect(teamRulesModelAllowed(state, "claude-haiku-5")).toBe(false);
    expect(teamRulesModelAllowed(state, "gemini-opus-5")).toBe(false);
    expect(teamRulesConnectionRefusal(state, ["github"])).toBeNull();
    expect(teamRulesConnectionRefusal(state, ["linear"])?.message).toContain("Payments team");
    expect(teamRulesConnectionRefusal(state, ["jira"])?.message).toContain("Acme");
  });

  it("cannot loosen: a broader value from a source changes nothing", () => {
    const state = teamRulesCombine(machine, [
      repository({
        version: 1,
        owner: "Loose",
        agents: { ceiling: "full-access" },
        ai: { providers: ["claudeAgent", "codex", "grok"] },
      }),
    ]);
    expect(teamRulesCeiling(state)).toBe("auto");
    expect(teamRulesProviderAllowed(state, "grok")).toBe(false);
    expect(teamRulesModeRefusal(state, "full-access")?.owner).toBe("Acme");
  });

  it("names the source that set the limit", () => {
    const state = teamRulesCombine(machine, [
      repository({ version: 1, owner: "Payments team", agents: { ceiling: "approval-required" } }),
    ]);
    const refused = teamRulesModeRefusal(state, "auto");
    expect(refused?.owner).toBe("Payments team");
    expect(refused?.message).toContain("Payments team's repository rules");
    expect(
      teamRulesCarriedRefusal(teamRulesOutgoingCarried(state, undefined, "m1" as never), "auto")
        ?.owner,
    ).toBe("Payments team");
  });

  it("works with no machine file, keeps the machine's fingerprint with one", () => {
    const layer = repository({ version: 1, owner: "Team", agents: { ceiling: "auto" } });
    const alone = teamRulesCombine(TEAM_RULES_NONE, [layer]);
    expect(alone.status).toBe("active");
    expect(teamRulesCeiling(alone)).toBe("auto");
    const both = teamRulesCombine(machine, [layer]);
    expect(both.status === "active" && both.fingerprint).toBe("abc");
  });

  it("returns the machine's own state with nothing to add", () => {
    expect(teamRulesCombine(TEAM_RULES_NONE, [])).toBe(TEAM_RULES_NONE);
    expect(teamRulesCombine(machine, [])).toBe(machine);
  });

  it("a machine hold outranks a repository, and a broken repository holds only its folder", () => {
    const hold: TeamRulesState = { status: "hold", issues: ["bad"] };
    const layer = repository({ version: 1, owner: "Team" });
    expect(teamRulesCombine(hold, [layer])).toBe(hold);
    const broken = teamRulesCombine(machine, [
      repository({ version: 1, owner: "Team", tools: {} }),
    ]);
    expect(broken.status).toBe("hold");
    expect(teamRulesHoldRefusal(broken)?.message).toContain("in this repository");
    expect(teamRulesHoldRefusal(broken)?.message).toContain("Team");
  });

  it("refuses what only a machine may set, and terminal escapes", () => {
    for (const body of [
      { reach: { phones: false } },
      { tools: { chrome: false } },
      { telemetry: { export: false } },
      { updates: { automatic: false } },
      { zones: [] },
      { ai: { pin: { codex: { binaryPath: "/tmp/x" } } } },
    ]) {
      const parsed = parseTeamRulesRepositoryText(
        JSON.stringify({ version: 1, owner: "Team", ...body }),
      );
      expect(parsed.ok).toBe(false);
    }
    expect(parseTeamRulesRepositoryText('{"version":1,"owner":"Team\u001b[31m"}').ok).toBe(false);
    expect(parseTeamRulesRepositoryText('{"version":1,"owner":"Team","extra":1}').ok).toBe(false);
  });

  it("matches long hostile patterns without backtracking", () => {
    const pattern = "*a".repeat(5_000) + "b";
    const started = performance.now();
    expect(teamRulesModelMatches([pattern], "a".repeat(5_000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(teamRulesModelMatches(["CLAUDE-*"], "claude-x")).toBe(true);
    expect(teamRulesModelMatches(["a*c"], "abd")).toBe(false);
    expect(teamRulesModelMatches(["a*"], "a")).toBe(true);
  });

  it("round-trips a folder summary, so clients ask the same questions", () => {
    const state = teamRulesCombine(machine, [
      repository({ version: 1, owner: "Team", ai: { models: ["claude-opus-*"] } }),
    ]);
    const back = teamRulesStateFromSummary(summarizeTeamRules(state));
    expect(teamRulesModelAllowed(back, "claude-haiku-1")).toBe(false);
    expect(teamRulesModelAllowed(back, "claude-opus-1")).toBe(true);
    expect(summarizeTeamRules(state)?.sources?.[0]?.source).toBe("repository");
  });

  it("refuses launch values only when a folder adds the limit", () => {
    const folder = teamRulesCombine(TEAM_RULES_NONE, [
      repository({ version: 1, owner: "Team", agents: { ceiling: "auto" } }),
    ]);
    expect(teamRulesFolderLaunchRefusal(folder, TEAM_RULES_NONE, "codex", true)?.reason).toBe(
      "provider-launch",
    );
    expect(teamRulesFolderLaunchRefusal(folder, TEAM_RULES_NONE, "codex", false)).toBeNull();
    expect(
      teamRulesFolderLaunchRefusal(TEAM_RULES_NONE, TEAM_RULES_NONE, "codex", true),
    ).toBeNull();
    expect(teamRulesFolderLaunchRefusal(machine, machine, "codex", true)).toBeNull();
  });

  it("reads the update policy, and a hold turns automatic updates off", () => {
    expect(teamRulesUpdatePolicy(TEAM_RULES_NONE).automatic).toBeUndefined();
    expect(teamRulesUpdatePolicyByText("not json").automatic).toBe(false);
    const policy = teamRulesUpdatePolicyByText(
      '{"version":1,"owner":"Acme","updates":{"automatic":true,"feed":"https://u.acme.example/"}}',
    );
    expect(policy.automatic).toBe(true);
    expect(teamRulesUpdateFeedReason(policy)).toContain("https://u.acme.example/");
    expect(teamRulesUpdateFeedReason(teamRulesUpdatePolicy(TEAM_RULES_NONE))).toBeNull();
  });
});

describe("teamRulesCombine attribution", () => {
  it("blames the source that left a provider out, not the last list", () => {
    const parsed = parseTeamRulesText(
      JSON.stringify({ version: 1, owner: "Acme", ai: { providers: ["claudeAgent", "codex"] } }),
    );
    if (!parsed.ok) throw new Error(parsed.issues.join());
    const combined = teamRulesCombine(
      { status: "active", rules: parsed.rules, fingerprint: "machine", warnings: [] },
      [
        {
          status: "active",
          source: { source: "repository", owner: "Payments" },
          ai: { providers: ["claudeAgent", "gemini"] },
        },
      ],
    );
    expect(
      teamRulesSelectionRefusal(combined, { driver: "gemini", model: "any" })?.message,
    ).toContain("Acme's rules");
    expect(
      teamRulesSelectionRefusal(combined, { driver: "codex", model: "any" })?.message,
    ).toContain("Payments's repository rules");
  });
});

describe("teamRulesNormalizeRemote userinfo", () => {
  it("keeps every form it has always normalized", () => {
    for (const remote of [
      "https://github.com/acme/api.git",
      "https://github.com/acme/api/",
      "https://tok:x@GitHub.com:443/acme/api/",
      "ssh://git@github.com/acme/api.git",
      "ssh://git@github.com:22/acme/api.git",
      "git@github.com:acme/api.git",
      "github.com:acme/api",
    ]) {
      expect(teamRulesNormalizeRemote(remote)).toBe("github.com/acme/api");
    }
    expect(teamRulesNormalizeRemote("https://github.com/acme/a@b.git")).toBe("github.com/acme/a@b");
    expect(teamRulesNormalizeRemote("/srv/git/api.git/")).toBe("/srv/git/api");
  });

  it("drops the user part of a malformed remote too", () => {
    for (const remote of [
      "ssh://user:secret@[::1]:22/acme/api",
      "https://user:secret@host:abc/acme/api",
      "https://user:secret@/acme/api",
    ]) {
      expect(teamRulesNormalizeRemote(remote)).not.toMatch(/user|secret/u);
    }
  });

  it("stays fast on a hostile remote", () => {
    const started = performance.now();
    for (const remote of [
      `http://${"@".repeat(200_000)}/a\rb`,
      `http://${"@".repeat(200_000)}/a\u2028b`,
      `https://github.com/${"/".repeat(200_000)}a`,
      `${"/".repeat(200_000)}a`,
      `${"a".repeat(200_000)}@\n`,
    ]) {
      teamRulesNormalizeRemote(remote);
    }
    // Catastrophic-only: the whole file takes under 80 ms on a slow runner; backtracking
    // on these 200 KB remotes takes many seconds.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("drops a password holding a raw @", () => {
    expect(teamRulesNormalizeRemote("https://u:p@ss@github.com/acme/api.git")).toBe(
      "github.com/acme/api",
    );
  });
});
