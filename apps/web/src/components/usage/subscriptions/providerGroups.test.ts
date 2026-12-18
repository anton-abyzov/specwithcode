import { ProviderDriverKind } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupResolver,
  openModelPresetOfGroup,
  providerDisplayLabel,
  providerGroupOf,
} from "./providerGroups";

const acp = ProviderDriverKind.make("acpRegistry");
const codex = ProviderDriverKind.make("codex");
const icon = (id: string) => `https://cdn.agentclientprotocol.com/registry/v1/latest/${id}.svg`;

describe("providerGroupOf", () => {
  it("keeps a built-in driver as its own provider", () => {
    expect(providerGroupOf({ driver: codex, displayName: "Codex work" })).toMatchObject({
      key: "codex",
      driver: codex,
      iconUrl: null,
    });
  });

  it("names a registry agent by its registry identity before its instance name", () => {
    expect(
      providerGroupOf({
        driver: acp,
        displayName: "My agent",
        iconUrl: icon("github-copilot-cli"),
      }),
    ).toMatchObject({ key: "acpRegistry:copilot", label: "GitHub Copilot" });
    expect(providerGroupOf({ driver: acp, iconUrl: icon("gemini") })).toMatchObject({
      key: "acpRegistry:gemini",
      label: "Gemini CLI",
    });
  });

  it("falls back to the instance name, and never to the transport's name", () => {
    expect(
      providerGroupOf({ driver: acp, displayName: "GitHub Copilot Enterprise" }),
    ).toMatchObject({ key: "acpRegistry:copilot", label: "GitHub Copilot" });
    expect(providerGroupOf({ driver: acp, displayName: "Zed Helper" })).toMatchObject({
      key: "acpRegistry:name:zed helper",
      label: "Zed Helper",
    });
    expect(providerGroupOf({ driver: acp }).label).toBe("Other registry agents");
  });

  it("ignores an icon URL off the registry's own origin", () => {
    expect(
      providerGroupOf({
        driver: acp,
        displayName: "Agent",
        iconUrl: "https://example.com/gemini.svg",
      }).key,
    ).toBe("acpRegistry:name:agent");
  });
});

describe("groupResolver", () => {
  it("files a ledger period under the agent of the account it belongs to", () => {
    const groupOf = groupResolver([
      { accountKey: "acpRegistry:a@example.com", driver: acp, iconUrl: icon("github-copilot-cli") },
      { accountKey: null, driver: acp, displayName: "Gemini CLI" },
    ]);
    expect(groupOf("acpRegistry:a@example.com", acp).label).toBe("GitHub Copilot");
    // An account no row describes stays with its driver's catch-all, never another agent.
    expect(groupOf("acpRegistry:gone@example.com", acp).label).toBe("Other registry agents");
  });
  it("never lets an instance name outrank the registry id of an agent without a mark", () => {
    const icon = "https://cdn.agentclientprotocol.com/registry/v1/latest/new-agent.svg";
    const night = providerGroupOf({ driver: acp, displayName: "Night shift", iconUrl: icon });
    const named = providerGroupOf({ driver: acp, displayName: "Copilot testing", iconUrl: icon });
    expect(named.key).toBe("acpRegistry:agent:new-agent");
    expect(named.key).toBe(night.key);
  });
});

describe("providerDisplayLabel (1571)", () => {
  const ICON = "https://cdn.agentclientprotocol.com/registry/v1/latest";
  const registry = ProviderDriverKind.make("acpRegistry");
  it("names a registry agent by what it is, never ACP Registry", () => {
    expect(
      providerDisplayLabel({ driver: registry, iconUrl: `${ICON}/github-copilot-cli.svg` }),
    ).toBe("GitHub Copilot");
    expect(providerDisplayLabel({ driver: registry, displayName: "Gemini CLI" })).toBe(
      "Gemini CLI",
    );
    expect(providerDisplayLabel({ driver: registry })).toBe("Registry agent");
    expect(
      providerDisplayLabel({
        driver: ProviderDriverKind.make("claudeAgent"),
        openModelPreset: "deepseek",
      }),
    ).toBe("DeepSeek");
    expect(providerDisplayLabel({ driver: ProviderDriverKind.make("codex") })).toBe("Codex");
  });
});

describe("open models on Claude Code", () => {
  it("count under their vendor, never Claude", () => {
    const claude = ProviderDriverKind.make("claudeAgent");
    expect(providerGroupOf({ driver: claude, openModelPreset: "deepseek" })).toMatchObject({
      key: "deepseek",
      label: "DeepSeek",
    });
    expect(providerGroupOf({ driver: claude, openModelPreset: "kimi" })).toMatchObject({
      key: "kimi",
      label: "Kimi",
    });
    expect(providerDisplayLabel({ driver: claude, openModelPreset: "ollama" })).toBe("Ollama");
    expect(
      openModelPresetOfGroup(providerGroupOf({ driver: claude, openModelPreset: "zai" })),
    ).toBe("zai");
    // No marker, or one Persi does not know, stays Claude.
    expect(providerGroupOf({ driver: claude }).label).toBe("Claude");
    expect(providerGroupOf({ driver: claude, openModelPreset: "mistral" }).key).toBe("claudeAgent");
    expect(openModelPresetOfGroup(providerGroupOf({ driver: claude }))).toBeNull();
  });
});
