import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { limitCardExtras, limitCardOrder, recommendedLimitChoice } from "./limitCardChoices";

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
      // 1664: every other ready provider here offers its first model last.
      ["gpt-6.2-sol", "unverified"],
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

describe("the usage-limit card's pick for complex work on Daily (1934)", () => {
  const all = () => true;
  const ready = [claudeSpent, codex(10)];
  const ownComplex = {
    ...rule,
    modelLanes: { ...rule.modelLanes, complex: [{ instanceId: id("claudeAgent"), model: FABLE }] },
  };
  const card = (lane: "complex" | "routine", modelLanes = ownComplex.modelLanes) =>
    limitCardOrder({
      providers: ready,
      currentInstanceId: id("claudeAgent"),
      currentModel: lane === "complex" ? FABLE : OPUS,
      lane,
      rule: { ...ownComplex, modelLanes },
      nowMs: now,
      belowPercent: 100,
    });

  it("never recommends a free Daily model for a Complex thread, and still lists it", () => {
    const complex = card("complex");
    expect(complex.map((entry) => entry.selection.model)).toContain("gpt-6-luna");
    const pick = recommendedLimitChoice(complex, all, ctx(ready));
    expect(pick?.selection.model).not.toBe("gpt-6-luna");
    expect(pick?.selection.model).toBe("gpt-6.2-sol");
    // Complex emptied by choice: the Daily entries are all it crosses to.
    const emptied = card("complex", { ...rule.modelLanes, complexEmpty: true } as never);
    expect(recommendedLimitChoice(emptied, all, ctx(ready))?.selection.model).not.toBe(
      "gpt-6-luna",
    );
  });

  it("still recommends a free Daily model for a Daily thread", () => {
    expect(recommendedLimitChoice(card("routine"), all, ctx(ready))?.selection.model).toBe(
      "gpt-6-luna",
    );
  });
});

describe("the usage-limit card offers the same account and this machine (1664)", () => {
  const SONNET = "claude-sonnet-5-5";
  const HAIKU = "claude-haiku-5-5";
  const OLD_FABLE = "claude-fable-5-1";
  const fableWeekly = (used: number): ServerProviderUsageWindow => ({
    id: "seven_day_fable",
    kind: "weekly",
    label: "Weekly · Fable",
    modelScope: "Fable",
    usedPercent: used,
    resetsAt: reset,
  });
  // Only the Fable weekly is spent; the account's weekly has 37% left.
  const claudeFableSpent = source(
    "claudeAgent",
    "claudeAgent",
    [OPUS, FABLE, SONNET, HAIKU, OLD_FABLE, "claude-opus-4-8"],
    [weekly(63), fableWeekly(100)],
  );
  const grokOnCursor = source("grok", "grok", ["grok-4.7"], [weekly(1)]);
  // A One model project whose saved order names a model this machine's Grok lacks.
  const oneModel = {
    threadModelMode: "model" as const,
    providerLimitFallbackModelSelection: null,
    providerLimitFallbackModels: [{ instanceId: id("grok"), model: FABLE }],
    modelLanes: { routine: [], complex: [] },
  };
  const card = (providers: ReadonlyArray<ServerProvider>, ruleIn: typeof oneModel | typeof rule) =>
    limitCardOrder({
      providers,
      currentInstanceId: id("claudeAgent"),
      currentModel: FABLE,
      rule: ruleIn,
      nowMs: now,
      belowPercent: 100,
    });

  it("lists other models of the same account with room first, then the order, then this machine", () => {
    const entries = card([claudeFableSpent, codex(10), grokOnCursor], oneModel);
    expect(keys(entries)).toEqual([
      [OPUS, null],
      [SONNET, null],
      [HAIKU, null],
      // The saved order's entry: Grok here offers no claude-fable-5-2.
      [FABLE, "missing"],
      ["gpt-6.2-sol", null],
      ["grok-4.7", null],
    ]);
    // Fable 5.1 shares the spent Fable weekly, so it is never offered.
    expect(entries.map((entry) => entry.selection.model)).not.toContain(OLD_FABLE);
    expect(recommendedLimitChoice(entries, () => true, ctx([claudeFableSpent]))?.selection).toEqual(
      { instanceId: id("claudeAgent"), model: OPUS },
    );
  });

  it("does the same on a Tracks project", () => {
    const models = card([claudeFableSpent, codex(10)], rule).map((entry) => entry.selection.model);
    expect(models.slice(0, 3)).toEqual([OPUS, SONNET, HAIKU]);
    expect(models).toContain("gpt-6.2-sol");
  });

  it("offers nothing more on the account when its weekly is spent", () => {
    const models = card([claudeSpent, codex(10)], oneModel).map((entry) => entry.selection);
    expect(models.filter((selection) => selection.instanceId === id("claudeAgent"))).toEqual([]);
  });
});

describe("same-account choices need a verified one-model limit (1664 review)", () => {
  const SONNET = "claude-sonnet-5-5";
  const fableWeekly = (used: number): ServerProviderUsageWindow => ({
    id: "seven_day_fable",
    kind: "weekly",
    label: "Weekly · Fable",
    modelScope: "Fable",
    usedPercent: used,
    resetsAt: reset,
  });
  const card = (providers: ReadonlyArray<ServerProvider>, excluded?: unknown) =>
    limitCardExtras({
      providers,
      currentInstanceId: id("claudeAgent"),
      currentModel: FABLE,
      nowMs: now,
      ...(excluded ? { excluded: excluded as never } : {}),
    }).sameAccount;
  const claudeOn = (windows: ReadonlyArray<ServerProviderUsageWindow>, readAt = now) =>
    source("claudeAgent", "claudeAgent", [OPUS, FABLE, SONNET], windows, readAt);
  const sameAccount = (entries: ReturnType<typeof card>) => entries;

  it("offers nothing on the account when its read is stale", () => {
    expect(
      sameAccount(card([claudeOn([weekly(63), fableWeekly(100)], now - 60 * 60_000)])),
    ).toEqual([]);
  });

  it("offers nothing on the account when the thread's own model still reads room", () => {
    expect(sameAccount(card([claudeOn([weekly(63), fableWeekly(40)])]))).toEqual([]);
  });

  it("never offers a model the project excluded from fallback", () => {
    const models = sameAccount(
      card([claudeOn([weekly(63), fableWeekly(100)])], [{ model: OPUS }]),
    ).map((entry) => entry.selection.model);
    expect(models).toEqual([SONNET]);
  });
});

describe('the usage-limit card with "Use Daily when Complex has no model" off (1934)', () => {
  const offRule = { ...rule, modelLanes: { ...rule.modelLanes, complexFallsBackToDaily: false } };
  const card = (modelLanes: typeof offRule.modelLanes) =>
    limitCardOrder({
      providers: [claudeSpent, codex(10, now - 60 * 60_000)],
      currentInstanceId: id("claudeAgent"),
      currentModel: FABLE,
      rule: { ...rule, modelLanes },
      nowMs: now,
      belowPercent: 100,
    });

  it("offers no Daily entry to a Complex thread", () => {
    const models = card(offRule.modelLanes).map((entry) => entry.selection.model);
    expect(models).toContain("gpt-6.2-astra");
    expect(models).not.toContain(OPUS);
    expect(models).not.toContain("gpt-6-luna");
  });

  it("offers Daily again with the switch on", () => {
    const models = card({ ...rule.modelLanes, complexFallsBackToDaily: true }).map(
      (entry) => entry.selection.model,
    );
    expect(models).toContain(OPUS);
  });
});
