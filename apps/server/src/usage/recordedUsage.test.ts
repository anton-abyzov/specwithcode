import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, UsageDay, UsageSource } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import {
  recordedSources,
  type RecordedTurn,
  recordedKind,
  reportingDriver,
} from "./recordedUsage.ts";
import { UsageAggregator } from "./usageAggregation.ts";
const input = {
  sinceDay: UsageDay.make("2026-12-01"),
  untilDay: UsageDay.make("2026-12-01"),
  timeZone: "UTC",
};
function turn(instance: string, id: string, status = "complete"): RecordedTurn {
  return {
    instance,
    id,
    thread: "t",
    at: "2026-12-01T12:00:00Z",
    native: "n",
    nativeTurn: id,
    usage: JSON.stringify({
      usageScope: "main_agent",
      hasSubagents: false,
      usageStatus: status,
      inputTokens: 100,
      cachedInputTokens: 70,
      cacheCreationTokens: 10,
      outputTokens: 10,
      reasoningTokens: 5,
    }),
    selection: JSON.stringify({ instanceId: instance, model: "example" }),
  };
}
function read(rows: RecordedTurn[], instances: Parameters<typeof recordedSources>[1] = {}) {
  const aggregator = new UsageAggregator({
    ...input,
    rates: new Map([
      [
        "example",
        {
          inputCostPerToken: 1,
          outputCostPerToken: 1,
          cacheReadCostPerToken: 0,
          cacheCreationCostPerToken: 1,
          fast: null,
          ultrafast: null,
        },
      ],
    ]),
  });
  const result = recordedSources(rows, instances, input, aggregator, "host", "state", "dev:inode");
  return { ...result, buckets: aggregator.finish().buckets };
}
describe("Recorded usage", () => {
  it("counts one native turn per instance, excludes transcript drivers and keeps missing and partial history", () => {
    const first = turn("acpRegistry_github_copilot", "1");
    const result = read([
      first,
      { ...first, id: "replay" },
      turn("acpRegistry_github_copilot_2", "1", "partial"),
      turn("claudeAgent", "2"),
      turn("codex", "3"),
      { ...turn("muse", "4"), usage: null },
      turn("acpRegistry_devin", "5", "unavailable"),
      { ...first, at: "2026-12-02T00:00:00Z", nativeTurn: "6" },
    ]);
    expect(result.sources.every((s) => Schema.is(UsageSource)(s))).toBe(true);
    expect(result.sources.map((s) => s.recorded?.missing)).toEqual([0, 0, 1, 1]);
    expect(result.sources.map((s) => s.recorded?.tokens)).toEqual([110, 110, 0, 0]);
    expect(result.sources[1]?.recorded?.partial).toBe(1);
    expect(result.buckets.map((b) => b.unpricedRecords)).toEqual([0, 1]);
    expect(result.buckets[0]?.costUsd).toBe(40);
  });
  it("reserves DeepSeek sessions for recorded usage and keeps cache and reasoning inside totals", () => {
    const result = read([turn("claudeAgent_deepseek", "1")]);
    expect(result.deepSeekSessions.has("n")).toBe(true);
    expect(result.buckets[0]).toMatchObject({
      provider: "deepseek",
      totals: {
        uncachedInputTokens: 20,
        cachedInputTokens: 70,
        cacheCreationTokens: 10,
        outputTokens: 10,
      },
    });
    expect(recordedKind({}, "acpRegistry_devin")).toBe("devin");
  });
});

it("reserves DeepSeek ownership even without a count or when completion crosses midnight", () => {
  const a = turn("claudeAgent_deepseek", "a");
  const r = read([
    { ...a, usage: null },
    { ...a, id: "b", native: "late", at: "2026-12-02T00:01:00Z" },
  ]);
  expect([...r.deepSeekSessions]).toEqual(["n", "late"]);
  expect(r.sources[0]?.fingerprint.volumeId).toBe("dev:inode");
  expect(r.buckets).toHaveLength(0);
});
it("uses persisted drivers for removed sources and recognizes secondary registry agents", () => {
  expect(recordedKind({}, "custom", "claudeAgent")).toBeNull();
  expect(recordedKind({}, "codex_2", "codex_2")).toBeNull();
  expect(recordedKind({}, "acpRegistry_gemini_cli_2", "acpRegistry")).toBe("gemini");
  const instances = {
    local: { driver: ProviderDriverKind.make("acpRegistry"), config: { commandPath: "/bin/dsh" } },
  } as const;
  expect(reportingDriver(instances, "local", "acpRegistry")).toBe("deepseek");
});

it("uses the official registry identity for a renamed agent without a stored icon", () => {
  const driver = ProviderDriverKind.make("acpRegistry");
  const result = read([turn("remote", "1"), turn("local", "2")], {
    remote: { driver, displayName: "Work", config: { agentId: "kilo" } },
    local: { driver, displayName: "Local", config: { agentId: "kilo", source: "local" } },
  });
  expect(result.sources[0]?.recorded?.iconUrl).toBe(
    "https://cdn.agentclientprotocol.com/registry/v1/latest/kilo.svg",
  );
  expect(result.sources[1]?.recorded?.iconUrl).toBeUndefined();
});
