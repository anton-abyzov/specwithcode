import { describe, expect, it } from "@effect/vitest";
import { windowAppliesToModel } from "@specweave-studio/shared/usageWindows";
import {
  antigravityPlanLabel,
  attachAntigravityModelSlugs,
  parseAntigravityQuota,
  parseAntigravityUsageJson,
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

  // The groups and buckets of a real `agy usage --json` answer (December 11, 2026).
  const cliUsage = {
    conversation_id: "",
    status: "SUCCESS",
    num_turns: 0,
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description:
              "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon)",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.8726955056190491,
                reset_time: "2026-12-17T16:30:34Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.922714114189148,
                reset_time: "2026-12-11T19:21:50Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
            buckets: [
              {
                id: "3p-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 1,
              },
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 1,
              },
            ],
          },
        ],
      },
    },
  };
  const cliModels = [
    { slug: "gemini-4-neon", name: "Gemini 4 Neon", aliases: ["antigravity-default"] },
    { slug: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { slug: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  ];

  it("reads the CLI's JSON groups into windows bound to each group's models", () => {
    const limits = parseAntigravityUsageJson(JSON.stringify(cliUsage), checkedAt);
    expect(limits.unavailable).toBeUndefined();
    expect(limits.windows).toHaveLength(4);
    expect(limits.windows).toEqual(
      expect.arrayContaining([
        {
          id: "Gemini%20Models/gemini-weekly",
          kind: "weekly",
          windowDurationMins: 10_080,
          modelScope: "Gemini Models",
          label: "Gemini Models: Weekly",
          modelIds: [
            "Gemini 4 Neon",
            "Gemini 4 Carbon",
            "Gemini 4 Hydrogen",
            "Orchestrator (Neon)",
            "Orchestrator (Carbon)",
            "Orchestrator (Argon)",
          ],
          usedPercent: 13,
          resetsAt: "2026-12-17T16:30:34.000Z",
        },
        expect.objectContaining({
          id: "Gemini%20Models/gemini-5h",
          kind: "session",
          windowDurationMins: 300,
          label: "Gemini Models: Five Hour",
          usedPercent: 8,
          resetsAt: "2026-12-11T19:21:50.000Z",
        }),
        {
          id: "Claude%20and%20GPT%20models/3p-5h",
          kind: "session",
          windowDurationMins: 300,
          modelScope: "Claude and GPT models",
          label: "Claude and GPT models: Five Hour",
          modelIds: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
          usedPercent: 0,
        },
      ]),
    );
    const mapped = attachAntigravityModelSlugs(limits, cliModels);
    const claude = mapped.windows.find((window) => window.id.endsWith("/3p-5h"))!;
    const gemini = mapped.windows.find((window) => window.id.endsWith("/gemini-5h"))!;
    for (const slug of ["claude-opus-5-5", "claude-sonnet-5-5"]) {
      expect(windowAppliesToModel(claude, slug)).toBe(true);
      expect(windowAppliesToModel(gemini, slug)).toBe(false);
    }
    for (const slug of ["gemini-4-neon", "antigravity-default", "gemini-pro-orchestrator"]) {
      expect(windowAppliesToModel(gemini, slug)).toBe(true);
      expect(windowAppliesToModel(claude, slug)).toBe(false);
    }
    // With no model named, neither group caps the source.
    expect(windowAppliesToModel(claude, undefined)).toBe(false);
  });

  it("binds a CLI group that lists no members to no model", () => {
    const [group] = cliUsage.command.data.groups.slice(1);
    const limits = parseAntigravityUsageJson(
      JSON.stringify({
        command: { data: { groups: [{ ...group, description: "Shared limits." }] } },
      }),
      checkedAt,
    );
    expect(limits.windows).toHaveLength(2);
    for (const window of limits.windows) {
      expect(window.modelIds).toEqual([]);
      for (const slug of ["claude-opus-5-5", "gemini-4-neon", undefined]) {
        expect(windowAppliesToModel(window, slug)).toBe(false);
      }
    }
  });

  it("reports 100% used only when no quota remains", () => {
    const usage = (fractions: ReadonlyArray<number>) =>
      parseAntigravityUsageJson(
        JSON.stringify({
          command: {
            data: {
              groups: [
                {
                  name: "Gemini Models",
                  models: ["gemini-4-neon"],
                  buckets: fractions.map((fraction, index) => ({
                    id: `b${index}`,
                    name: `Bucket ${index}`,
                    window: "weekly",
                    remaining_fraction: fraction,
                  })),
                },
              ],
            },
          },
        }),
        checkedAt,
      ).windows.map((window) => window.usedPercent);
    expect(usage([0.004, 0.0001, 0, 0.5, 0.996])).toEqual([99, 99, 100, 50, 0]);
  });

  it("treats unreadable CLI output and invalid buckets as usage unknown", () => {
    for (const output of [
      "",
      "not json",
      JSON.stringify({ status: "ERROR" }),
      JSON.stringify({
        command: {
          data: {
            groups: [
              {
                name: "Gemini Models",
                buckets: [
                  { name: "Weekly", window: "weekly", remaining_fraction: 1.5 },
                  { name: "Five Hour", window: "5h", remaining_fraction: "0.5" },
                  { window: "weekly", remaining_fraction: Number.NaN },
                ],
              },
            ],
          },
        },
      }),
    ]) {
      const limits = parseAntigravityUsageJson(output, checkedAt);
      expect(limits.windows).toEqual([]);
      expect(limits.unavailable?.reason).toBe("probeFailed");
    }
  });
});
