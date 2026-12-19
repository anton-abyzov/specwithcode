import { describe, expect, it } from "vite-plus/test";

import {
  describePlanState,
  encodePlanTurnHeader,
  LIVE_AGENT_PLAN_DEFAULT_MODEL,
  LIVE_AGENT_PLAN_DEFAULT_TIER,
  LIVE_AGENT_PLAN_TIER_TEXT,
  LIVE_AGENT_PLAN_WARM_SENTENCE,
  parsePlanChoice,
  parsePlanStatus,
  parsePlanTurnHeader,
  parsePlanWarm,
  parsePlanWarmRequest,
  planCodexOlderThanTested,
  planFastestModel,
  planModelLeftOut,
  planModelTest,
  planRecommendedTier,
  planTierRuns,
  planTierUsage,
} from "./planStatus.ts";
import { clearlyFastest } from "./protocol.ts";

const STATUS = {
  state: "ready",
  sentence: "Codex is signed in with ChatGPT.",
  next: "Nothing to do.",
  action: "none",
  model: LIVE_AGENT_PLAN_DEFAULT_MODEL,
  effort: "low",
  version: "0.177.3",
  resetsAtMs: null,
  checkedAtMs: 1,
  tier: "faster",
  tierSaved: true,
  models: [
    {
      id: LIVE_AGENT_PLAN_DEFAULT_MODEL,
      label: "GPT-6.1 Terra",
      result: "recommended",
      note: "Right on every test screen, and the fastest.",
      faster: true,
      ultrafast: false,
    },
  ],
};

describe("plan status contract", () => {
  it("carries the tier and the offered models, and refuses a left-out model", () => {
    expect(parsePlanStatus(STATUS)).toEqual(STATUS);
    const ultra = {
      ...STATUS,
      tier: "ultrafast",
      models: [{ ...STATUS.models[0]!, id: "gpt-6.2-sol", ultrafast: true }],
    };
    expect(parsePlanStatus(ultra)).toEqual(ultra);
    expect(parsePlanStatus({ ...STATUS, tier: "fastest" })).toBeNull();
    const { ultrafast: _ultrafast, ...noUltrafast } = STATUS.models[0]!;
    expect(parsePlanStatus({ ...STATUS, models: [noUltrafast] })).toBeNull();
    expect(
      parsePlanStatus({ ...STATUS, models: [{ ...STATUS.models[0]!, ultrafast: "yes" }] }),
    ).toBeNull();
    const { tier: _tier, ...noTier } = STATUS;
    expect(parsePlanStatus(noTier)).toBeNull();
    const luna = { ...STATUS.models[0]!, id: "gpt-6-luna", result: "untested" };
    expect(parsePlanStatus({ ...STATUS, models: [luna] })).toBeNull();
    expect(parsePlanStatus({ ...STATUS, models: [{ ...STATUS.models[0]!, extra: 1 }] })).toBeNull();
  });

  it("says whether a speed was ever saved, and reads an older status as saved", () => {
    expect(parsePlanStatus({ ...STATUS, tierSaved: false })?.tierSaved).toBe(false);
    const { tierSaved: _saved, ...older } = STATUS;
    // An older server sends no mark: counted as saved, so a setup never preselects over it.
    expect(parsePlanStatus(older)).toEqual({ ...older, tierSaved: true });
    expect(parsePlanStatus({ ...STATUS, tierSaved: "no" })).toBeNull();
    // A key a newer service adds is left out, as with the turn header, never a reason to drop it.
    expect(parsePlanStatus({ ...STATUS, warmedAtMs: 5 })).toEqual(STATUS);
  });

  it("recommends Faster only on a model that offers it, never Ultrafast", () => {
    const terra = STATUS.models[0]!;
    const both: typeof terra = { ...terra, ultrafast: true };
    expect(planRecommendedTier(terra)).toBe("faster");
    expect(planRecommendedTier({ ...terra, faster: false })).toBe("standard");
    expect(planRecommendedTier(both)).toBe("faster");
    expect(planRecommendedTier(undefined)).toBe("standard");
  });

  it("knows how fast a speed uses the plan on the models with published rates", () => {
    expect(planTierUsage("gpt-6.1-terra", "standard")).toBe(1);
    expect(planTierUsage("gpt-6.1-terra", "faster")).toBe(2.5);
    expect(planTierUsage("gpt-6.1-terra", "ultrafast")).toBeNull();
    expect(planTierUsage("gpt-6.2-sol", "ultrafast")).toBe(6);
    expect(planTierUsage("gpt-6-luna", "faster")).toBe(2.5);
    expect(planTierUsage("gpt-6-luna", "ultrafast")).toBeNull();
    expect(planTierUsage("gpt-unlisted", "faster")).toBeNull();
  });

  it("Faster says it uses more of the plan, and Standard is the default", () => {
    expect(LIVE_AGENT_PLAN_DEFAULT_TIER).toBe("standard");
    expect(LIVE_AGENT_PLAN_TIER_TEXT.faster.sentence).toMatch(/more of your plan/);
    expect(LIVE_AGENT_PLAN_TIER_TEXT.ultrafast.label).toBe("Ultrafast");
    expect(LIVE_AGENT_PLAN_TIER_TEXT.ultrafast.sentence).toMatch(/Uses your plan fastest/);
    expect(LIVE_AGENT_PLAN_TIER_TEXT.ultrafast.sentence).toMatch(/Only some models/);
    // Each step also warms the next thread: the copy says it uses the plan for that too.
    expect(LIVE_AGENT_PLAN_WARM_SENTENCE).toMatch(/one more turn of your plan/);
  });

  it("marks Terra recommended, leaves Luna out and labels others as not tested", () => {
    expect(planModelTest(LIVE_AGENT_PLAN_DEFAULT_MODEL).result).toBe("recommended");
    expect(planModelLeftOut("gpt-6-luna")).toBe(true);
    expect(planModelLeftOut("gpt-5.6-luna")).toBe(true);
    expect(planModelLeftOut("gpt-6.1-terra")).toBe(false);
    expect(planModelTest("gpt-7-new")).toEqual({
      result: "untested",
      note: "Not tested with Persi Jarvis yet.",
    });
  });

  it("parses a choice, a warm request and answer, and the per-turn header", () => {
    expect(parsePlanChoice({ tier: "faster" })).toEqual({ tier: "faster" });
    expect(parsePlanChoice({ model: "gpt-6.3-astra", tier: "standard" })).not.toBeNull();
    expect(parsePlanChoice({})).toBeNull();
    expect(parsePlanChoice({ model: "gpt-6-luna" })).toBeNull();
    expect(parsePlanChoice({ tier: "faster", other: 1 })).toBeNull();
    expect(parsePlanChoice({ tier: "ultrafast" })).toEqual({ tier: "ultrafast" });
    expect(parsePlanChoice({ tier: "priority" })).toBeNull();
    expect(parsePlanWarmRequest({ session: "hands-0123456789" })).toEqual({
      session: "hands-0123456789",
    });
    expect(parsePlanWarmRequest({ session: "x" })).toBeNull();
    expect(parsePlanWarm({ warm: "ready" })).toEqual({ warm: "ready" });
    expect(parsePlanWarm({ warm: "hot" })).toBeNull();
    const turn = { model: LIVE_AGENT_PLAN_DEFAULT_MODEL, effort: "low", tier: "faster" } as const;
    expect(parsePlanTurnHeader(encodePlanTurnHeader(turn))).toEqual(turn);
    const ultraTurn = { model: "gpt-6.2-sol", effort: "low", tier: "ultrafast" } as const;
    expect(parsePlanTurnHeader(encodePlanTurnHeader(ultraTurn))).toEqual(ultraTurn);
    expect(parsePlanTurnHeader(null)).toBeNull();
    expect(parsePlanTurnHeader('{"model":"m","effort":null}')).toBeNull();
    const asked = { ...turn, asked: "ultrafast" } as const;
    expect(parsePlanTurnHeader(encodePlanTurnHeader(asked))).toEqual(asked);
    expect(parsePlanTurnHeader(JSON.stringify({ ...turn, asked: "priority" }))).toBeNull();
    // A key a newer service adds is left out; the known fields still reach the timing log.
    expect(parsePlanTurnHeader(JSON.stringify({ ...asked, thread: "warm" }))).toEqual(asked);
    expect(
      parsePlanTurnHeader(JSON.stringify({ ...turn, tier: undefined, thread: "warm" })),
    ).toBeNull();
  });
});

describe("the tier steps run at", () => {
  it("steps Ultrafast down to Faster, then Standard, and never steps up", () => {
    const both = { faster: true, ultrafast: true };
    const fastOnly = { faster: true, ultrafast: false };
    const none = { faster: false, ultrafast: false };
    expect(planTierRuns("ultrafast", both)).toBe("ultrafast");
    expect(planTierRuns("ultrafast", fastOnly)).toBe("faster");
    expect(planTierRuns("ultrafast", none)).toBe("standard");
    expect(planTierRuns("faster", both)).toBe("faster");
    expect(planTierRuns("faster", none)).toBe("standard");
    expect(planTierRuns("standard", both)).toBe("standard");
  });
});

describe("the fastest plan model (t98)", () => {
  it("marks a model fastest only when it is clearly quicker than every other", () => {
    expect(planFastestModel(["gpt-6.3-astra", "gpt-6.1-terra"])).toBe("gpt-6.1-terra");
    expect(planFastestModel(["gpt-6.3-astra"])).toBe("gpt-6.3-astra");
    expect(planFastestModel(["gpt-6.2-sol", "unknown-model"])).toBeNull();
    expect(
      clearlyFastest([
        ["a", 1700],
        ["b", 1720],
      ]),
    ).toBeNull();
    expect(
      clearlyFastest([
        ["a", 1500],
        ["b", 1720],
      ]),
    ).toBe("a");
  });
});

describe("a Codex older than every tested release", () => {
  it("is a plain release below the oldest tested one, or a pre-release of it", () => {
    for (const version of ["0.177.2", "0.176.1", "0.99.0", "0.177.3-alpha.1"])
      expect(planCodexOlderThanTested(version), version).toBe(true);
    for (const version of ["0.177.3", "0.177.4-alpha.1", "0.178.0", "0.180.0", "1.0.0"])
      expect(planCodexOlderThanTested(version), version).toBe(false);
  });

  it("is never a malformed version", () => {
    for (const version of ["", "0.", "-1", "0.177", "0.176.x", "v0.176.1", "0.176.1 ", "a.b.c"])
      expect(planCodexOlderThanTested(version), JSON.stringify(version)).toBe(false);
  });

  it("tells the reader to update Codex only when it is older", () => {
    expect(describePlanState("untested_version", undefined, "0.176.1").next).toContain(
      "Update Codex",
    );
    expect(describePlanState("untested_version", undefined, "0.180.0").next).not.toContain(
      "Update Codex",
    );
    expect(describePlanState("untested_version", undefined, "0.180.0").next).toContain(
      "Check again",
    );
  });
});
