import { ProviderInstanceId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { chipAccountTag, providerColumnLabels, providerShortLabels } from "./providerShortLabel";

const entry = (
  id: string,
  driverKind: string,
  displayName: string,
  auth: Record<string, unknown> = { status: "unknown" },
  acpRegistryAgentId?: string,
) =>
  ({
    instanceId: ProviderInstanceId.make(id),
    driverKind,
    displayName,
    acpRegistryAgentId,
    snapshot: { auth },
  }) as never;

describe("providerShortLabels", () => {
  it("tells two accounts of one product apart by the word that differs", () => {
    const labels = providerShortLabels([
      entry("a", "acpRegistry", "Copilot Enterprise (acme-corp)", undefined, "github-copilot"),
      entry("b", "acpRegistry", "Copilot personal (fixture-person)", undefined, "github-copilot"),
    ]);
    expect([...labels.values()]).toEqual(["Enterprise", "Personal"]);
  });
});

describe("names a provider by its product (1761)", () => {
  // The owner's picker on December 10, 2026: Antigravity on Agent Platform, Gemini CLI,
  // two Copilot accounts.
  const owner = [
    entry("antigravity", "antigravity", "Antigravity", {
      status: "authenticated",
      label: "Agent Platform (Vertex AI)",
    }),
    entry("gemini", "acpRegistry", "Gemini CLI", { status: "authenticated" }, "gemini"),
    entry("cop", "acpRegistry", "GitHub Copilot", undefined, "github-copilot-cli"),
    entry("cop2", "acpRegistry", "GitHub Copilot Enterprise", undefined, "github-copilot-cli"),
    entry("claudeAgent", "claudeAgent", "Claude", {
      status: "authenticated",
      label: "Claude Max Subscription",
    }),
  ];

  it("never names a row by its sign-in method or plan", () => {
    expect(Object.fromEntries(providerShortLabels(owner))).toEqual({
      antigravity: "Antigravity",
      gemini: "Gemini CLI",
      cop: "Copilot",
      cop2: "Copilot Enterprise",
      claudeAgent: "Claude",
    });
  });

  it("shortens only twins in the left column, so the word that differs is never cut", () => {
    expect(Object.fromEntries(providerColumnLabels(owner))).toEqual({
      antigravity: "Antigravity",
      gemini: "Gemini CLI",
      cop: "Copilot",
      cop2: "Copilot Enterprise",
      claudeAgent: "Claude",
    });
    const one = providerColumnLabels([owner[2]!]);
    expect([...one.values()]).toEqual(["GitHub Copilot"]);
  });
});

describe("chipAccountTag", () => {
  const signedIn = { status: "authenticated" };
  const copilots = [
    entry("a", "acpRegistry", "Copilot Enterprise (acme-corp)", signedIn, "github-copilot"),
    entry("b", "acpRegistry", "Copilot personal (fixture-person)", signedIn, "github-copilot"),
    entry("claudeAgent", "claudeAgent", "Claude Code", {
      status: "authenticated",
      label: "Claude Max",
    }),
  ];
  it("tags the chip only when the product is signed in more than once", () => {
    expect(chipAccountTag(copilots, ProviderInstanceId.make("b"))).toBe("Personal");
    expect(chipAccountTag(copilots, ProviderInstanceId.make("claudeAgent"))).toBeNull();
    expect(chipAccountTag(copilots, ProviderInstanceId.make("missing"))).toBeNull();
  });

  it("ignores a signed-out twin and names too alike for a chip", () => {
    const one = [
      entry(
        "a",
        "acpRegistry",
        "Copilot Enterprise (acme-corp)",
        { status: "unauthenticated" },
        "github-copilot",
      ),
      entry("b", "acpRegistry", "Copilot personal (fixture-person)", signedIn, "github-copilot"),
    ];
    expect(chipAccountTag(one, ProviderInstanceId.make("b"))).toBeNull();
    const alike = [
      entry("c1", "claudeAgent", "Claude (work)", signedIn),
      entry("c2", "claudeAgent", "Claude (home)", signedIn),
    ];
    expect(chipAccountTag(alike, ProviderInstanceId.make("c1"))).toBeNull();
  });
});
