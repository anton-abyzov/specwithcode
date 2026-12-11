import { describe, expect, it } from "@effect/vitest";
import {
  antigravityPlanLabel,
  attachAntigravityModelSlugs,
  parseAntigravityQuota,
  supportsAntigravityUsageCommand,
} from "./antigravityUsageLimits.ts";

const checkedAt = "2031-03-02T01:10:00.000Z";

describe("Antigravity usage", () => {
  it("keeps groups distinct and leaves absent resets unknown", () => {
    const limits = parseAntigravityQuota(
      [
        "### Session Usage",
        "- **Session total:** 100 tokens",
        "### Quota Limits",
        "- **Sample Group**",
        "  *(Models within this group: Example Model A, Example Model B)*",
        "  - **Weekly Limit Remaining:** 73% remaining (resets Mar 7, 2031, 10:45 UTC)",
        "  - **Five Hour Limit Remaining:** 38% remaining (resets Mar 3, 2031, 02:15 UTC)",
        "- **Other Group**",
        "  - **Weekly Limit Remaining:** 100% remaining",
        "  - **Five Hour Limit Remaining:** 0% remaining",
        "  - **Unknown Limit:** 100 units remaining",
        "  - **Invalid:** 101% remaining",
      ].join("\n"),
      checkedAt,
    );
    expect(limits.windows).toHaveLength(4);
    expect(limits.windows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          modelScope: "Sample Group",
          modelIds: ["Example Model A", "Example Model B"],
          kind: "session",
          label: "Sample Group: Five Hour",
          windowDurationMins: 300,
          usedPercent: 62,
          resetsAt: "2031-03-03T02:15:00.000Z",
        }),
        expect.objectContaining({
          modelScope: "Sample Group",
          modelIds: ["Example Model A", "Example Model B"],
          kind: "weekly",
          usedPercent: 27,
          resetsAt: "2031-03-07T10:45:00.000Z",
        }),
        expect.objectContaining({
          modelScope: "Other Group",
          kind: "session",
          usedPercent: 100,
        }),
        expect.objectContaining({
          modelScope: "Other Group",
          kind: "weekly",
          usedPercent: 0,
        }),
      ]),
    );
    expect(
      limits.windows
        .filter((w) => w.modelScope === "Other Group")
        .every((w) => w.resetsAt === undefined && w.modelIds === undefined),
    ).toBe(true);
  });

  it("publishes a bounded error when no percentage was reported", () => {
    const limits = parseAntigravityQuota(
      "### Quota Limits\n- Unable to retrieve quota status (upstream detail)",
      checkedAt,
    );
    expect(limits.windows).toEqual([]);
    expect(limits.unavailable?.reason).toBe("probeFailed");
    expect(limits.unavailable?.message).not.toContain("upstream detail");
  });

  it("accepts only the session tier name and the verified advertised native command", () => {
    expect(antigravityPlanLabel({ antigravity: { tier: true } })).toBeUndefined();
    expect(antigravityPlanLabel({ antigravity: { tier: { name: "A\nB" } } })).toBeUndefined();
    const initialize = {
      protocolVersion: 1,
      agentInfo: { name: "antigravity-acp", version: "1.5.2" },
    };
    expect(supportsAntigravityUsageCommand(initialize, true)).toBe(true);
    expect(supportsAntigravityUsageCommand(initialize, false)).toBe(false);
    expect(
      supportsAntigravityUsageCommand(
        { ...initialize, agentInfo: { name: "antigravity-acp", version: "1.3.0" } },
        true,
      ),
    ).toBe(false);
    for (const [version, supported] of [
      ["1.5.3", true],
      ["1.10.0", true],
      ["2.0.0-rc.1", true],
      ["1.5.1", false],
      ["unknown", false],
    ] as const) {
      expect(
        supportsAntigravityUsageCommand(
          { ...initialize, agentInfo: { name: "antigravity-acp", version } },
          true,
        ),
      ).toBe(supported);
    }
  });

  it("names only the kind of a quota service failure", () => {
    const http = parseAntigravityQuota(
      '### Quota Limits\n- Unable to retrieve quota status (retrieveUserQuotaSummary failed (HTTP 403): {"project": "example"})',
      checkedAt,
    );
    expect(http.unavailable?.message).toContain("HTTP 403");
    expect(http.unavailable?.message).not.toContain("example");
  });

  it("adds the session's model values to the members a group names", () => {
    const limits = parseAntigravityQuota(
      [
        "### Quota Limits",
        "- **Sample Group**",
        "  *(Models within this group: Example Model A, Example Model B)*",
        "  - **Weekly Limit Remaining:** 73% remaining",
      ].join("\n"),
      checkedAt,
    );
    const mapped = attachAntigravityModelSlugs(limits, [
      { slug: "example-model-a", name: "Example Model A", aliases: ["example-default"] },
      { slug: "unrelated-slug", name: "Unrelated" },
    ]);
    expect(mapped.windows[0]?.modelIds).toEqual([
      "Example Model A",
      "example-model-a",
      "example-default",
      "Example Model B",
    ]);
    expect(attachAntigravityModelSlugs(limits, [])).toBe(limits);
  });
});
