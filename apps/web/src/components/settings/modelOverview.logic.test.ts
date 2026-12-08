import type { ServerProvider } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { overviewProviders } from "./modelOverview.logic";

const provider = (patch: Partial<Record<string, unknown>>): ServerProvider =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [],
    ...patch,
  }) as unknown as ServerProvider;

describe("overviewProviders", () => {
  it("says each provider's sign-in state", () => {
    const rows = overviewProviders(
      [
        provider({}),
        provider({ instanceId: "a", auth: { status: "unauthenticated" } }),
        provider({ instanceId: "b", installed: false }),
        provider({ instanceId: "c", enabled: false }),
        provider({ instanceId: "d", auth: { status: "unknown" } }),
      ],
      0,
    );
    expect(rows.map((row) => row.signIn)).toEqual([
      "signed-in",
      "sign-in",
      "not-installed",
      "off",
      "unknown",
    ]);
  });

  it("has no usage percent when the provider reports no limits", () => {
    expect(overviewProviders([provider({})], 0)[0]?.usedPercent).toBeNull();
  });
});
