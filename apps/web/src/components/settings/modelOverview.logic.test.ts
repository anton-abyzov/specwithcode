import type { ServerProvider } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { overviewProviders } from "./modelOverview.logic";

const now = Date.parse("2026-12-11T18:00:00.000Z");
const checkedAt = "2026-12-11T17:58:00.000Z";

const provider = (patch: Partial<Record<string, unknown>>): ServerProvider =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    ...patch,
  }) as unknown as ServerProvider;

const spentCopilot = {
  checkedAt,
  ordinaryUsageAllowed: true,
  windows: [
    {
      id: "premium_interactions",
      kind: "monthly",
      label: "Premium requests",
      usedPercent: 100,
      resetsAt: "2027-01-01T00:00:00.000Z",
    },
  ],
};

describe("overviewProviders", () => {
  it("says each provider's sign-in state", () => {
    const rows = overviewProviders(
      [
        provider({}),
        provider({ instanceId: "a", auth: { status: "unauthenticated" } }),
        provider({ instanceId: "b", installed: false }),
        provider({ instanceId: "c", enabled: false }),
        provider({ instanceId: "d", driver: "acpRegistry", auth: { status: "unknown" } }),
        provider({
          instanceId: "e",
          driver: "acpRegistry",
          auth: { status: "unknown" },
          usageLimits: spentCopilot,
        }),
        provider({
          instanceId: "f",
          driver: "acpRegistry",
          status: "warning",
          auth: { status: "unknown" },
        }),
      ],
      now,
    );
    expect(rows.map((row) => row.signIn)).toEqual([
      "signed-in",
      "sign-in",
      "not-installed",
      "off",
      "ready",
      "signed-in",
      "unknown",
    ]);
  });

  it("carries the shared usage reading, not a bare percent", () => {
    const [row] = overviewProviders(
      [
        provider({
          driver: "acpRegistry",
          iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
          auth: { status: "unknown" },
          usageLimits: spentCopilot,
        }),
      ],
      now,
    );
    expect(row?.reading).toEqual({
      kind: "spent",
      resetsAt: Date.parse("2027-01-01T00:00:00.000Z"),
      stillRuns: true,
      unit: null,
      scope: null,
    });
  });
});
