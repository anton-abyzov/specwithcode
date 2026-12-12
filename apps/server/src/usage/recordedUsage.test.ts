import { describe, expect, it } from "@effect/vitest";
import { UsageDay, UsageSource } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { recordedSources, type RecordedTurn, recordedKind } from "./recordedUsage.ts";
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
function read(rows: RecordedTurn[]) {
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
  const result = recordedSources(rows, {}, input, aggregator, "host", "state");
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
