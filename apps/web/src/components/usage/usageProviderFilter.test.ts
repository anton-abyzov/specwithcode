import { driversWithoutCost, usageKindsOfDrivers } from "./usageScope";
import { NO_USAGE_FILTERS, usageBucketFilter } from "./usageFilters";
import { describe, expect, it } from "vite-plus/test";

import {
  accountProviderKeyResolver,
  keepsProviderSource,
  keepsProviderKey,
  limitEntryProviderKey,
  providerAvailabilityMark,
  providerFilterCatalog,
  providerFilterKeyOf,
  providerFilterOptions,
} from "./usageProviderFilter";

const ICON = "https://cdn.agentclientprotocol.com/registry/v1/latest";
const registry = (displayName: string, agent?: string) => ({
  driver: "acpRegistry" as never,
  displayName,
  iconUrl: agent ? `${ICON}/${agent}.svg` : null,
});
const copilot = registry("GitHub Copilot", "github-copilot-cli");
const copilotEnterprise = registry("GitHub Copilot Enterprise", "github-copilot-cli");
const gemini = registry("Gemini CLI", "gemini");

describe("provider filter keys (1571)", () => {
  it("keys each registry agent as the provider it is, never one ACP Registry", () => {
    expect(providerFilterKeyOf(copilot)).toBe("acpRegistry:copilot");
    expect(providerFilterKeyOf(copilotEnterprise)).toBe("acpRegistry:copilot");
    expect(providerFilterKeyOf(gemini)).toBe("acpRegistry:gemini");
    expect(providerFilterKeyOf({ driver: "codex" as never })).toBe("codex");
    // A renamed Copilot instance still counts as Copilot: the registry icon wins.
    expect(providerFilterKeyOf(registry("Work agent", "github-copilot-cli"))).toBe(
      "acpRegistry:copilot",
    );
  });

  it("distinguishes a saved registry selection from unidentified agents", () => {
    const selected = new Set(["acpRegistry"]);
    const unnamed = { driver: "acpRegistry" as never };
    for (const source of [gemini, copilot, unnamed, registry("Custom")]) {
      expect(keepsProviderSource(selected, source)).toBe(true);
      expect(keepsProviderKey(selected, providerFilterKeyOf(source))).toBe(true);
    }
    expect(keepsProviderKey(selected, "codex")).toBe(false);
    expect(keepsProviderKey(selected, "acpRegistryExtra:x")).toBe(false);
    const options = providerFilterOptions({
      catalog: providerFilterCatalog([unnamed, copilot]),
      used: ["acpRegistry"],
      selected,
    });
    expect(options.map(({ key, label }) => [key, label])).toEqual(
      expect.arrayContaining([
        ["acpRegistry", "All registry agents"],
        ["acpRegistry:other", "Other registry agents"],
      ]),
    );
  });

  it("keeps only the picked agent's rows", () => {
    const geminiOnly = new Set(["acpRegistry:gemini"]);
    expect(keepsProviderSource(geminiOnly, gemini)).toBe(true);
    expect(keepsProviderSource(geminiOnly, copilot)).toBe(false);
    expect(keepsProviderSource(geminiOnly, copilotEnterprise)).toBe(false);
    expect(keepsProviderSource(new Set(), copilot)).toBe(true);
    // The catch-all is only the agents nothing identifies.
    const other = new Set(["acpRegistry:other"]);
    expect(keepsProviderSource(other, copilot)).toBe(false);
    expect(keepsProviderSource(other, { driver: "acpRegistry" as never })).toBe(true);
  });
});

describe("Off and Not installed marks", () => {
  it("uses Settings' words and lets any runnable instance clear the mark", () => {
    expect(providerAvailabilityMark([{ enabled: false, installed: true }])).toBe("Off");
    expect(providerAvailabilityMark([{ enabled: true, installed: false }])).toBe("Not installed");
    expect(
      providerAvailabilityMark([{ enabled: false }, { enabled: true, installed: false }]),
    ).toBe("Not installed");
    expect(
      providerAvailabilityMark([
        { enabled: false, installed: true },
        { enabled: true, installed: true },
      ]),
    ).toBeNull();
    expect(providerAvailabilityMark([])).toBeNull();
  });

  it("hides a marked provider without use unless it is selected", () => {
    const catalog = providerFilterCatalog([
      { driver: "codex" as never, enabled: true, installed: true },
      { driver: "cursor" as never, enabled: false, installed: true },
      { driver: "opencode" as never, enabled: true, installed: false },
      { driver: "grok" as never, enabled: false, installed: true },
      { ...copilot, enabled: true, installed: true },
      { ...copilotEnterprise, enabled: false, installed: true },
      { ...gemini, enabled: true, installed: true },
    ]);
    const options = providerFilterOptions({
      catalog,
      used: ["codex", "grok"],
      selected: new Set(["opencode"]),
    });
    expect(options.map((option) => [option.label, option.mark])).toEqual([
      ["Codex", null],
      ["Grok Build", "Off"],
      ["OpenCode", "Not installed"],
      ["Gemini CLI", null],
      // Copilot Enterprise is off, but Copilot itself still runs.
      ["GitHub Copilot", null],
    ]);
    expect(options.find((option) => option.key === "acpRegistry:copilot")?.iconUrl).toBe(
      `${ICON}/github-copilot-cli.svg`,
    );
  });
});

describe("account keys", () => {
  it("resolves an account to its agent, and falls back to its name when no machine has it", () => {
    const resolve = accountProviderKeyResolver([
      { ...copilot, instanceId: "copilot" as never, auth: { login: "octo" } },
      { ...gemini, instanceId: "gemini" as never, auth: {} },
      { driver: "codex" as never, instanceId: "codex" as never, auth: { email: "a@b.c" } },
    ]);
    expect(resolve("acpRegistry:login:octo")).toBe("acpRegistry:copilot");
    expect(resolve("acpRegistry:instance:gemini")).toBe("acpRegistry:gemini");
    expect(resolve("codex:a@b.c")).toBe("codex");
    expect(resolve("acpRegistry:instance:gone", "Gemini CLI")).toBe("acpRegistry:gemini");
    expect(resolve("acpRegistry:instance:gone")).toBe("acpRegistry");
  });

  it("never lets an open model claim the Claude account of the home it shares", () => {
    const resolve = accountProviderKeyResolver([
      {
        driver: "claudeAgent" as never,
        instanceId: "claudeAgent_kimi" as never,
        openModelPreset: "kimi",
        auth: { email: "a@b.c" },
      },
      {
        driver: "claudeAgent" as never,
        instanceId: "claudeAgent" as never,
        auth: { email: "a@b.c" },
      },
    ]);
    expect(resolve("claudeAgent:a@b.c")).toBe("claudeAgent");
    expect(resolve("kimi:instance:claudeAgent_kimi")).toBe("kimi");
  });
});

describe("Limits entries without a name (1571)", () => {
  it("finds the agent by account key instead of Other registry agents", () => {
    const resolve = accountProviderKeyResolver([
      { ...copilot, instanceId: "copilot" as never, auth: { login: "octo" } },
    ]);
    const bare = { driver: "acpRegistry" as never };
    expect(limitEntryProviderKey(bare, "acpRegistry:login:octo", resolve)).toBe(
      "acpRegistry:copilot",
    );
    expect(limitEntryProviderKey(gemini, "acpRegistry:login:octo", resolve)).toBe(
      "acpRegistry:gemini",
    );
    expect(limitEntryProviderKey(bare, null, resolve)).toBe("acpRegistry");
  });
});

describe("recorded registry usage", () => {
  it("matches named transcripts and recorded sources without leaking named agents into Other", () => {
    const all = new Set(["acpRegistry"]);
    const other = new Set(["acpRegistry:other"]);
    const sources = new Map([
      ["custom", "acpRegistry:name:custom"],
      ["unknown", "acpRegistry"],
    ]);
    const keep = (drivers: Set<string>, provider: string, sourcePath = "") =>
      usageBucketFilter({ ...NO_USAGE_FILTERS, drivers }, false, sources)!({
        provider,
        sourcePath,
      } as never);
    expect(keep(all, "gemini")).toBe(true);
    expect(keep(all, "other", "custom")).toBe(true);
    expect(keep(all, "codex")).toBe(false);
    expect(keep(other, "other", "custom")).toBe(false);
    expect(keep(other, "other", "unknown")).toBe(true);
    expect(usageKindsOfDrivers(all).has("copilot")).toBe(true);
    expect(usageKindsOfDrivers(other).has("copilot")).toBe(false);
    expect(driversWithoutCost(all, ["gemini"])).toEqual([]);
    expect(driversWithoutCost(other, ["other"], ["acpRegistry"])).toEqual([]);
    expect(driversWithoutCost(other, ["gemini"])).toEqual(["acpRegistry:other"]);
  });
  it("resolves Copilot subscription history with and without a live quota probe", () => {
    const subscriptionKey = "copilot:sha256:fixture";
    const historical = "acpRegistry:subscription:" + subscriptionKey;
    expect(accountProviderKeyResolver([])(historical, "Work")).toBe("acpRegistry:copilot");
    const live = {
      ...copilot,
      instanceId: "work" as never,
      auth: { login: "Octo", email: "A@B.C" },
      usageLimits: { subscriptionKey, credentialFingerprint: "fp" } as never,
    };
    const resolve = accountProviderKeyResolver([live]);
    for (const alias of ["instance:work", "login:octo", "a@b.c", "credential:fp"]) {
      expect(resolve("acpRegistry:" + alias)).toBe("acpRegistry:copilot");
    }
    expect(
      accountProviderKeyResolver([
        live,
        { ...gemini, instanceId: "gem" as never, auth: { email: "a@b.c", login: "octo" } },
      ])("acpRegistry:login:octo"),
    ).toBe("acpRegistry");
  });
});
