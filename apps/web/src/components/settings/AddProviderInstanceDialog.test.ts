import { describe, expect, it } from "vite-plus/test";

import {
  deriveAvailableInstanceId,
  getProviderIdentityDraft,
  isConfiguredAcpRegistryAgent,
  additionalCopilotHome,
  configuredAcpRegistryAgentIds,
  nextCopilotAccountLabel,
  partitionAcpRegistryResults,
  resolveAcpRegistryWizardNavigation,
  resolveWizardNavigation,
  updateProviderIdentityDraft,
} from "./AddProviderInstanceDialog.logic";

describe("resolveWizardNavigation", () => {
  const invalidId = { instanceIdError: "Instance ID is required." };
  const validId = { instanceIdError: null };

  it("allows moving from Driver to Identity before the instance id is valid", () => {
    expect(resolveWizardNavigation(0, 1, 3, invalidId)).toEqual({ kind: "navigate", step: 1 });
  });

  it("blocks Next from Identity to Config while the instance id is invalid", () => {
    expect(resolveWizardNavigation(1, 2, 3, invalidId)).toEqual({
      kind: "blocked",
      step: 1,
      error: "Instance ID is required.",
    });
  });

  it("stops a direct Driver-to-Config skip at Identity and surfaces its error", () => {
    expect(resolveWizardNavigation(0, 2, 3, invalidId)).toEqual({
      kind: "blocked",
      step: 1,
      error: "Instance ID is required.",
    });
  });

  it("allows advancing and skipping forward once the instance id is valid", () => {
    expect(resolveWizardNavigation(1, 2, 3, validId)).toEqual({ kind: "navigate", step: 2 });
    expect(resolveWizardNavigation(0, 2, 3, validId)).toEqual({ kind: "navigate", step: 2 });
  });

  it("always preserves backward Driver and Identity navigation", () => {
    expect(resolveWizardNavigation(2, 1, 3, invalidId)).toEqual({ kind: "navigate", step: 1 });
    expect(resolveWizardNavigation(2, 0, 3, invalidId)).toEqual({ kind: "navigate", step: 0 });
    expect(resolveWizardNavigation(1, 0, 3, invalidId)).toEqual({ kind: "navigate", step: 0 });
  });

  it("clamps requested steps to the wizard bounds", () => {
    expect(resolveWizardNavigation(2, 8, 3, validId)).toEqual({ kind: "navigate", step: 2 });
    expect(resolveWizardNavigation(0, -1, 3, invalidId)).toEqual({ kind: "navigate", step: 0 });
  });
});

describe("ACP Registry wizard", () => {
  it("requires a prepared result or valid manual configuration before Identity", () => {
    expect(
      resolveAcpRegistryWizardNavigation(0, 1, {
        instanceIdError: null,
        selectionError: "Select an ACP or configure one manually.",
      }),
    ).toEqual({
      kind: "blocked",
      step: 0,
      error: "Select an ACP or configure one manually.",
    });

    expect(
      resolveAcpRegistryWizardNavigation(0, 1, {
        instanceIdError: null,
        selectionError: null,
      }),
    ).toEqual({ kind: "navigate", step: 1 });
  });

  it("derives a collision-free instance id without exceeding the slug limit", () => {
    const derive = (label: string) => `acpRegistry_${label}`;
    const existing = new Set(["acpRegistry_gemini", "acpRegistry_gemini_2"]);

    expect(deriveAvailableInstanceId(derive, "gemini", existing)).toBe("acpRegistry_gemini_3");

    const longBase = `acpRegistry_${"a".repeat(48)}`;
    expect(deriveAvailableInstanceId(() => longBase, "ignored", new Set([longBase]))).toHaveLength(
      62,
    );
  });

  it("only marks matching ACP Registry instances as already added", () => {
    const instances = {
      codex: { driver: "codex", config: { agentId: "gemini" } },
      registry: { driver: "acpRegistry", config: { agentId: "gemini" } },
    };

    expect(isConfiguredAcpRegistryAgent(instances, "gemini")).toBe(true);
    expect(isConfiguredAcpRegistryAgent(instances, "codex")).toBe(false);
  });

  it("keeps registry-prefilled identity separate from other drivers", () => {
    const registryDrafts = updateProviderIdentityDraft({}, "acpRegistry", {
      label: "Gemini CLI",
      instanceIdOverride: "acpRegistry_gemini_cli",
    });

    expect(getProviderIdentityDraft(registryDrafts, "codex")).toEqual({
      label: "",
      accentColor: "",
      instanceIdOverride: null,
    });

    const drafts = updateProviderIdentityDraft(registryDrafts, "codex", {
      label: "Work",
      instanceIdOverride: "codex_work",
    });
    expect(getProviderIdentityDraft(drafts, "acpRegistry")).toMatchObject({
      label: "Gemini CLI",
      instanceIdOverride: "acpRegistry_gemini_cli",
    });
  });
});

describe("additional Copilot accounts", () => {
  const copilot = (displayName?: string) => ({
    driver: "acpRegistry",
    ...(displayName ? { displayName } : {}),
    config: { agentId: "github-copilot-cli" },
  });

  it("counts only registry Copilot instances", () => {
    const instances = {
      acpRegistry_github_copilot: copilot("GitHub Copilot"),
      local: { driver: "acpRegistry", config: { source: "local", agentId: "github-copilot-cli" } },
      gemini: { driver: "acpRegistry", config: { agentId: "gemini" } },
    };
    expect(configuredAcpRegistryAgentIds(instances, "github-copilot-cli")).toEqual([
      "acpRegistry_github_copilot",
    ]);
  });

  it("numbers the next account after the ones already added", () => {
    expect(nextCopilotAccountLabel({ first: copilot("GitHub Copilot") })).toBe(
      "GitHub Copilot (2)",
    );
    expect(
      nextCopilotAccountLabel({
        first: copilot("GitHub Copilot"),
        second: copilot("GitHub Copilot (2)"),
      }),
    ).toBe("GitHub Copilot (3)");
    // A renamed or removed account never makes two instances share a name.
    expect(
      nextCopilotAccountLabel({
        first: copilot("GitHub Copilot"),
        other: { driver: "codex", displayName: "GitHub Copilot (2)" },
      }),
    ).toBe("GitHub Copilot (3)");
  });

  it("gives each additional account its own Copilot folder", () => {
    expect(additionalCopilotHome("acpRegistry_github_copilot_2")).toBe(
      "~/.copilot-acpRegistry_github_copilot_2",
    );
  });
});

describe("partitionAcpRegistryResults", () => {
  const agents = ["amp-acp", "codex-acp", "claude-acp", "gemini", "opencode", "opencode-v2"].map(
    (id) => ({ id }),
  );

  it("never lists a registry agent that repeats a built-in provider", () => {
    const { listed, builtInMatches } = partitionAcpRegistryResults(agents, ["gemini"]);
    expect(listed.map((agent) => agent.id)).toEqual(["amp-acp"]);
    expect(builtInMatches).toEqual(["Codex", "Claude", "OpenCode"]);
  });

  it("lists featured agents again once they are not hidden", () => {
    const { listed } = partitionAcpRegistryResults(agents, []);
    expect(listed.map((agent) => agent.id)).toEqual(["amp-acp", "gemini"]);
  });

  it("treats Grok Build as the installer for the built-in Grok provider", () => {
    expect(partitionAcpRegistryResults([{ id: "grok-build" }], [])).toEqual({
      listed: [],
      builtInMatches: ["Grok Build"],
    });
  });
});
