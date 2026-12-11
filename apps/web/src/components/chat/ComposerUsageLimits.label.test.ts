import { describe, expect, it } from "vite-plus/test";

import { accountLabel } from "./ComposerUsageLimits";

const account = (driver: string, instanceId: string, displayName?: string) =>
  ({ driver, instanceId, displayName, label: "fallback" }) as never;

describe("usage banner account names (1761)", () => {
  it("names a registry agent by its product, never ACP Registry", () => {
    expect(accountLabel(account("acpRegistry", "copilot", "GitHub Copilot"))).toBe(
      "GitHub Copilot",
    );
    expect(accountLabel(account("acpRegistry", "copilot_2", "GitHub Copilot Enterprise"))).toBe(
      "GitHub Copilot Enterprise",
    );
    expect(accountLabel(account("acpRegistry", "gemini", "Gemini CLI"))).toBe("Gemini CLI");
  });

  it("keeps a built-in driver's name and adds an instance name that differs", () => {
    expect(accountLabel(account("antigravity", "antigravity", "Antigravity"))).toBe("Antigravity");
    expect(accountLabel(account("codex", "codex_work", "Work"))).toBe("Codex · Work");
  });
});
