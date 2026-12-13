import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind } from "@specweave-studio/contracts";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { describeHarness, describeProviderRow } from "./HarnessDescription";

function entry(overrides: Partial<ProviderInstanceEntry> = {}): ProviderInstanceEntry {
  return {
    instanceId: "my-pi",
    driverKind: "pi",
    displayName: "Private Pi",
    enabled: false,
    installed: false,
    status: "warning",
    isAvailable: true,
    isDefault: false,
    snapshot: { message: "Disabled" },
    models: [],
    ...overrides,
  } as ProviderInstanceEntry;
}

describe("HarnessDescription", () => {
  it("puts the provider's full name, account and harness in the row's tooltip", () => {
    const text = describeProviderRow(
      entry({
        driverKind: ProviderDriverKind.make("acpRegistry"),
        displayName: "Copilot Enterprise (acme)",
        snapshot: {
          auth: { status: "authenticated", label: "Copilot Enterprise", email: "a@example.com" },
        } as never,
      }),
      { slug: "m", name: "M", isCustom: false, capabilities: null },
    );
    expect(text.split("\n")).toEqual([
      "Copilot Enterprise (acme)",
      "Copilot Enterprise · a••••@ex••••le.com",
      "Harness: Copilot Enterprise (acme) · ACP",
      "Billing not reported",
    ]);
  });
  it("preserves an actionable probe failure instead of saying runtime ready", () => {
    const result = describeHarness(
      entry({
        enabled: true,
        installed: true,
        snapshot: { message: "RPC startup failed" } as ProviderInstanceEntry["snapshot"],
      }),
    );
    expect(result.readiness).toBe("RPC startup failed");
  });
});
