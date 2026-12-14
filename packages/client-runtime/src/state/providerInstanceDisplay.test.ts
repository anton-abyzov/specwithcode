import { ProviderDriverKind, ProviderInstanceId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  normalizeProviderAccentColor,
  providerInstanceInitials,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
  isProviderInstanceAmbiguous,
  providerInstanceAccountLabel,
} from "./providerInstanceDisplay.ts";

const codex = ProviderDriverKind.make("codex");
const claude = ProviderDriverKind.make("claudeAgent");
const acpRegistry = ProviderDriverKind.make("acpRegistry");

describe("resolveProviderInstanceDisplayName", () => {
  it("keeps a snapshot name that differs from the brand label", () => {
    expect(
      resolveProviderInstanceDisplayName({
        instanceId: ProviderInstanceId.make("codex"),
        driver: codex,
        displayName: "Work",
      }),
    ).toBe("Work");
  });

  it("names Cursor and Grok instances Grok Build, even from a machine on an older version (1639)", () => {
    const cursor = ProviderDriverKind.make("cursor");
    const grok = ProviderDriverKind.make("grok");
    const name = (instanceId: string, driver: ProviderDriverKind, displayName?: string) =>
      resolveProviderInstanceDisplayName({
        instanceId: ProviderInstanceId.make(instanceId),
        driver,
        displayName,
      });
    expect(name("cursor", cursor, "Cursor")).toBe("Grok Build (Cursor account)");
    expect(name("cursor", cursor, "Grok Build (Cursor account)")).toBe(
      "Grok Build (Cursor account)",
    );
    expect(name("grok", grok, "Grok")).toBe("Grok Build");
    expect(name("grok", grok)).toBe("Grok Build");
    // A second instance still takes its id, and a chosen name still wins.
    expect(name("cursor_work", cursor, "Cursor")).toBe("Cursor Work");
    expect(name("cursor", cursor, "My Cursor plan")).toBe("My Cursor plan");
  });

  it("humanizes a custom instance id when the snapshot only carries the brand label", () => {
    expect(
      resolveProviderInstanceDisplayName({
        instanceId: ProviderInstanceId.make("codex_personal"),
        driver: codex,
        displayName: "Codex",
      }),
    ).toBe("Codex Personal");
  });

  it("uses the brand label for the default instance", () => {
    expect(
      resolveProviderInstanceDisplayName({
        instanceId: ProviderInstanceId.make("codex"),
        driver: codex,
      }),
    ).toBe("Codex");
  });
});

describe("providerInstanceInitials", () => {
  it("takes the first two characters of a single word", () => {
    expect(providerInstanceInitials("Codex")).toBe("CO");
  });

  it("takes the first character of each of the first two words", () => {
    expect(providerInstanceInitials("Codex Personal")).toBe("CP");
  });

  it("returns an empty string for an empty label", () => {
    expect(providerInstanceInitials("")).toBe("");
  });
});

describe("normalizeProviderAccentColor", () => {
  it("accepts a lowercase hex color", () => {
    expect(normalizeProviderAccentColor("#ff8800")).toBe("#ff8800");
  });

  it("rejects a non-hex value", () => {
    expect(normalizeProviderAccentColor("blue")).toBeUndefined();
  });

  it("treats undefined and blank as unset", () => {
    expect(normalizeProviderAccentColor(undefined)).toBeUndefined();
    expect(normalizeProviderAccentColor("   ")).toBeUndefined();
  });
});

describe("shouldShowInstanceBadge", () => {
  it("hides badges for distinct ACP agents sharing the registry driver", () => {
    const mistral = {
      instanceId: "vibe",
      driverKind: acpRegistry,
      acpRegistryAgentId: "mistral-vibe",
    };
    const devin = { instanceId: "devin", driverKind: acpRegistry, acpRegistryAgentId: "devin" };
    expect(shouldShowInstanceBadge(mistral, [mistral, devin])).toBe(false);
    expect(shouldShowInstanceBadge(devin, [mistral, devin])).toBe(false);
  });

  it("shows badges for multiple instances of the same ACP agent", () => {
    const first = {
      instanceId: "vibe",
      driverKind: acpRegistry,
      acpRegistryAgentId: "mistral-vibe",
    };
    const second = { ...first, instanceId: "vibe_work" };
    expect(shouldShowInstanceBadge(first, [first, second])).toBe(true);
  });

  it("keeps an explicit accent on a single non-default ACP agent", () => {
    const entry = {
      instanceId: "vibe",
      driverKind: acpRegistry,
      acpRegistryAgentId: "mistral-vibe",
      accentColor: "#ff8800",
    };
    expect(shouldShowInstanceBadge(entry, [entry])).toBe(true);
  });

  it("distinguishes registry instances whose agent identity is unavailable", () => {
    const entry = { instanceId: "agent_one", driverKind: acpRegistry };
    expect(shouldShowInstanceBadge(entry, [entry, { ...entry, instanceId: "agent_two" }])).toBe(
      true,
    );
  });

  it("badges the second instance of a driver, never the default one (1798)", () => {
    const first = { instanceId: "codex", driverKind: codex, accentColor: undefined };
    const second = { instanceId: "codex_personal", driverKind: codex, accentColor: undefined };
    expect(shouldShowInstanceBadge(first, [first, second])).toBe(false);
    expect(shouldShowInstanceBadge(second, [first, second])).toBe(true);
  });

  it("never badges the default Claude instance, which drew a confusing CL (1798)", () => {
    const fallback = { instanceId: "claudeAgent", driverKind: claude, accentColor: "#d97757" };
    const work = { instanceId: "claude_work", driverKind: claude };
    expect(shouldShowInstanceBadge(fallback, [fallback, work])).toBe(false);
    expect(shouldShowInstanceBadge(work, [fallback, work])).toBe(true);
  });

  it("hides the badge for a single instance of a driver with no accent", () => {
    const entry = { instanceId: "codex_personal", driverKind: codex, accentColor: undefined };
    const other = { instanceId: "claudeAgent", driverKind: claude, accentColor: undefined };
    expect(shouldShowInstanceBadge(entry, [entry, other])).toBe(false);
  });
});

describe("isProviderInstanceAmbiguous", () => {
  it("tells ACP agents apart by their registry icon when the agent id is missing (1798)", () => {
    const copilot = {
      driverKind: acpRegistry,
      acpRegistryIconUrl:
        "https://cdn.agentclientprotocol.com/registry/icons/github-copilot-cli.svg",
    };
    const gemini = {
      driverKind: acpRegistry,
      acpRegistryIconUrl: "https://cdn.agentclientprotocol.com/registry/icons/gemini.svg",
    };
    expect(isProviderInstanceAmbiguous(copilot, [copilot, gemini])).toBe(false);
    expect(isProviderInstanceAmbiguous(copilot, [copilot, { ...copilot }])).toBe(true);
  });

  it("still names the default instance in text when a second instance shares its driver", () => {
    const first = { driverKind: codex };
    expect(isProviderInstanceAmbiguous(first, [first, { driverKind: codex }])).toBe(true);
    expect(isProviderInstanceAmbiguous(first, [first])).toBe(false);
  });
});

describe("providerInstanceAccountLabel", () => {
  it("names the harness and the account, and marks the default instance (1798)", () => {
    expect(
      providerInstanceAccountLabel({
        instanceId: "claudeAgent",
        driverKind: claude,
        displayName: "Claude",
      }),
    ).toBe("Claude Code · account: Claude (default)");
    expect(
      providerInstanceAccountLabel({
        instanceId: "claude_work",
        driverKind: claude,
        displayName: "Claude Work",
      }),
    ).toBe("Claude Code · account: Claude Work");
    expect(
      providerInstanceAccountLabel({
        instanceId: "codex_personal",
        driverKind: codex,
        displayName: "Codex Personal",
      }),
    ).toBe("Codex · account: Codex Personal");
  });

  it("names Grok Build and ACP agents without saying account twice", () => {
    expect(
      providerInstanceAccountLabel({
        instanceId: "cursor",
        driverKind: ProviderDriverKind.make("cursor"),
        displayName: "Grok Build (Cursor account)",
      }),
    ).toBe("Grok Build · Grok Build (Cursor account) (default)");
    expect(
      providerInstanceAccountLabel({
        instanceId: "copilot_work",
        driverKind: acpRegistry,
        displayName: "Copilot Work",
      }),
    ).toBe("ACP agent · account: Copilot Work");
  });
});
