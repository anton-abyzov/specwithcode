import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { limitCardOrder, recommendedLimitChoice } from "./limitCardChoices";

const now = Date.parse("2026-11-30T19:26:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const id = ProviderInstanceId.make;
const reset = iso(now + 5 * 24 * 60 * 60_000);
const weekly = (used: number): ServerProviderUsageWindow => ({
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: used,
  resetsAt: reset,
});

function source(
  instance: string,
  driver: string,
  models: ReadonlyArray<string>,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  readAt = now,
): ServerProvider {
  return {
    instanceId: id(instance),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: iso(now),
    version: null,
    models: models.map((slug, index) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: null,
      ...(index === 0 ? { isDefault: true } : {}),
    })),
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt: iso(readAt), windows: [...windows] },
  } as ServerProvider;
}

const FABLE = "claude-fable-5-2";
const OPUS = "claude-opus-5-5";
const claudeSpent = source("claudeAgent", "claudeAgent", [OPUS, FABLE], [weekly(100)]);
const codex = (used: number, readAt = now) =>
  source("codex", "codex", ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"], [weekly(used)], readAt);
const rule = {
  threadModelMode: "tracks" as const,
  providerLimitFallbackModelSelection: null,
  providerLimitFallbackModels: [],
  modelLanes: {
    routine: [
      { instanceId: id("claudeAgent"), model: OPUS },
      { instanceId: id("codex"), model: "gpt-6-luna" },
    ],
    complex: [],
  },
};
const order = (providers: ReadonlyArray<ServerProvider>) =>
  limitCardOrder({
    providers,
    currentInstanceId: id("claudeAgent"),
    currentModel: FABLE,
    rule,
    nowMs: now,
    belowPercent: 100,
  });
const ctx = (providers: ReadonlyArray<ServerProvider>, review?: boolean) => ({
  providers,
  ...(review === undefined ? {} : { review }),
});
const keys = (entries: ReturnType<typeof order>) =>
  entries.map((entry) => [entry.selection.model, entry.unavailable]);

describe("the usage-limit card's choices (1579)", () => {
  it("lists the Daily track after Complex for a Complex thread", () => {
    expect(keys(order([claudeSpent, codex(10, now - 60 * 60_000)]))).toEqual([
      [FABLE, "current"],
      ["gpt-6.2-astra", "unverified"],
      [OPUS, "full"],
      ["gpt-6-luna", "unverified"],
    ]);
  });

  it("recommends the first model with room, else the first with unread usage", () => {
    const all = () => true;
    expect(
      recommendedLimitChoice(order([claudeSpent, codex(10, now - 60 * 60_000)]), all, ctx([]))
        ?.selection.model,
    ).toBe("gpt-6.2-astra");
    // Codex read now with room: Astra can run, so it is the pick.
    expect(
      recommendedLimitChoice(order([claudeSpent, codex(10)]), all, ctx([]))?.selection.model,
    ).toBe("gpt-6.2-astra");
    // Everything full: nothing is recommended, the menu still lists each with its reason.
    expect(recommendedLimitChoice(order([claudeSpent, codex(100)]), all, ctx([]))).toBeNull();
  });

  it("keeps a Daily thread's card on Daily", () => {
    const daily = limitCardOrder({
      providers: [claudeSpent, codex(10)],
      currentInstanceId: id("claudeAgent"),
      currentModel: OPUS,
      lane: "routine",
      rule,
      nowMs: now,
      belowPercent: 100,
    });
    expect(daily.map((entry) => entry.selection.model)).not.toContain(FABLE);
  });

  it("recommends nothing for review work, and never a model billed per token", () => {
    const all = () => true;
    const ready = [claudeSpent, codex(10)];
    expect(recommendedLimitChoice(order(ready), all, ctx(ready, true))).toBeNull();
    // A model the person named in the fallback list but billed per token (the
    // named-model exception lets it into the order): menu only, never the button.
    const paidCodex = {
      ...codex(10),
      auth: { status: "authenticated", type: "apiKey" },
    } as ServerProvider;
    const named = [
      { selection: { instanceId: id("codex"), model: "gpt-6.2-astra" }, unavailable: null },
    ] as unknown as ReturnType<typeof order>;
    expect(recommendedLimitChoice(named, all, ctx([claudeSpent, codex(10)]))).not.toBeNull();
    expect(recommendedLimitChoice(named, all, ctx([claudeSpent, paidCodex]))).toBeNull();
  });
});
