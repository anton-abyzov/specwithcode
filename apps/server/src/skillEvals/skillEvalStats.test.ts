import type {
  SkillEvalArm,
  SkillEvalCase,
  SkillEvalCell,
  SkillEvalCellOutcome,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { seededRandom } from "./skillEvalSplit.ts";
import {
  bootstrapAbsMeanP95,
  decideSkillEvalVerdict,
  groupDifferences,
  pairedCaseDifference,
  scoreOutcome,
  summariseSkillEvalRun,
  tInterval95,
  tQuantile975,
  type SkillEvalVerdictInput,
} from "./skillEvalStats.ts";

type StatsCase = Pick<SkillEvalCase, "id" | "group" | "source" | "veto">;

const cell = (
  caseId: string,
  arm: SkillEvalArm,
  repeat: number,
  outcome: SkillEvalCellOutcome,
  extra: Partial<SkillEvalCell> = {},
): SkillEvalCell => ({
  caseId,
  arm,
  repeat,
  outcome,
  outputTokens: 100,
  durationMs: 2000,
  skillInvoked: arm === "with",
  ...extra,
});

/** Cells where every repeat of an arm has the same outcome. */
const uniformCells = (
  caseId: string,
  repeats: number,
  outcomes: Partial<Record<SkillEvalArm, SkillEvalCellOutcome>>,
): SkillEvalCell[] =>
  (Object.entries(outcomes) as [SkillEvalArm, SkillEvalCellOutcome][]).flatMap(([arm, outcome]) =>
    Array.from({ length: repeats }, (_, r) => cell(caseId, arm, r, outcome)),
  );

const handCases = (count: number, group?: (i: number) => string): StatsCase[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `c${i}`,
    source: "hand-written" as const,
    ...(group ? { group: group(i) } : {}),
  }));

const baseVerdict: SkillEvalVerdictInput = {
  stage: "holdout",
  caseCount: 30,
  syntheticOnly: false,
  groups: 12,
  delta: 20,
  intervalLow: 8,
  intervalHigh: 32,
  measuredFloor: 5,
  minGainPoints: 10,
  withoutPassRate: 0.5,
  engagedRate: 0.9,
  excludedRate: 0,
  vetoRegressions: [],
};

describe("scoring", () => {
  it("counts timeouts, truncations and refusals as fails and drops excluded", () => {
    expect(scoreOutcome("pass")).toBe(1);
    for (const outcome of ["fail", "timeout", "truncated", "refusal"] as const) {
      expect(scoreOutcome(outcome)).toBe(0);
    }
    expect(scoreOutcome("excluded")).toBe("excluded");
    expect(scoreOutcome("not-run")).toBeUndefined();
  });

  it("drops a case-repeat pair only when either side is excluded", () => {
    const withArm = new Map<number, 0 | 1 | "excluded">([
      [0, 1],
      [1, "excluded"],
      [2, 1],
    ]);
    const withoutArm = new Map<number, 0 | 1 | "excluded">([
      [0, 0],
      [1, 0],
      [2, "excluded"],
    ]);
    expect(pairedCaseDifference(withArm, withoutArm)).toBe(1);
    expect(pairedCaseDifference(new Map([[0, "excluded"]]), new Map([[0, 1]]))).toBeNull();
  });
});

describe("interval", () => {
  it("uses the t table", () => {
    expect(tQuantile975(1)).toBeCloseTo(12.706, 3);
    expect(tQuantile975(9)).toBeCloseTo(2.262, 3);
    expect(tQuantile975(1_000_000)).toBeCloseTo(1.96, 2);
    expect(tQuantile975(50)).toBeGreaterThan(2.0);
    expect(tQuantile975(50)).toBeLessThan(2.021);
  });

  it("computes mean ± t·sd/sqrt(n)", () => {
    const interval = tInterval95([0, 1, 0, 1]);
    expect(interval?.mean).toBe(0.5);
    const half = (3.182 * Math.sqrt(1 / 3)) / 2;
    expect(interval?.low).toBeCloseTo(0.5 - half, 6);
    expect(tInterval95([1])).toBeNull();
  });

  it("averages cases within a group first", () => {
    expect(
      groupDifferences([
        { group: "a", difference: 1 },
        { group: "a", difference: 0 },
        { group: "b", difference: null },
        { group: "c", difference: -1 },
      ]),
    ).toEqual([0.5, -1]);
  });

  it("AC-05: 5 identical repeats give the same interval width as 1 repeat", () => {
    const cases = handCases(12);
    const pattern = (i: number): Partial<Record<SkillEvalArm, SkillEvalCellOutcome>> => ({
      with: i % 3 === 0 ? "fail" : "pass",
      without: i % 2 === 0 ? "pass" : "fail",
      control: i % 4 === 0 ? "fail" : "pass",
    });
    const run = (repeats: number) =>
      summariseSkillEvalRun({
        cases,
        cells: cases.flatMap((c, i) => uniformCells(c.id, repeats, pattern(i))),
        stage: "dev",
        minGainPoints: 10,
        holdoutLooks: 0,
        random: seededRandom(3),
      });
    const one = run(1);
    const five = run(5);
    expect(one.intervalLow).not.toBeNull();
    expect((five.intervalHigh ?? 0) - (five.intervalLow ?? 0)).toBeCloseTo(
      (one.intervalHigh ?? 0) - (one.intervalLow ?? 0),
      9,
    );
    expect(five.groups).toBe(one.groups);
    expect(five.groups).toBe(12);
  });

  it("correlated variants in one group do not narrow the interval", () => {
    const outcomes = (i: number): Partial<Record<SkillEvalArm, SkillEvalCellOutcome>> => ({
      with: i % 3 === 0 ? "fail" : "pass",
      without: i % 2 === 0 ? "pass" : "fail",
    });
    const single = handCases(10);
    const singleRun = summariseSkillEvalRun({
      cases: single,
      cells: single.flatMap((c, i) => uniformCells(c.id, 3, outcomes(i))),
      stage: "dev",
      minGainPoints: 10,
      holdoutLooks: 0,
      random: seededRandom(1),
    });
    // Each seed gets two variants that behave exactly like it.
    const variants: StatsCase[] = single.flatMap((c) =>
      ["", "-v1", "-v2"].map((suffix) => ({
        id: `${c.id}${suffix}`,
        group: c.id,
        source: "hand-written" as const,
      })),
    );
    const variantRun = summariseSkillEvalRun({
      cases: variants,
      cells: variants.flatMap((c) =>
        uniformCells(c.id, 3, outcomes(Number((c.group ?? "").slice(1)))),
      ),
      stage: "dev",
      minGainPoints: 10,
      holdoutLooks: 0,
      random: seededRandom(1),
    });
    expect(variantRun.groups).toBe(10);
    expect(variantRun.intervalLow).toBeCloseTo(singleRun.intervalLow ?? Number.NaN, 9);
    expect(variantRun.intervalHigh).toBeCloseTo(singleRun.intervalHigh ?? Number.NaN, 9);
  });
});

describe("control floor", () => {
  it("is the 95th percentile of the absolute bootstrap mean and is seeded", () => {
    expect(bootstrapAbsMeanP95([0, 0, 0], seededRandom(1))).toBe(0);
    expect(bootstrapAbsMeanP95([], seededRandom(1))).toBeNull();
    const values = [0.2, -0.2, 0, 0.4, -0.4, 0, 0.2, 0];
    const a = bootstrapAbsMeanP95(values, seededRandom(9));
    expect(a).toBe(bootstrapAbsMeanP95(values, seededRandom(9)));
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThanOrEqual(0.4);
  });
});

describe("decideSkillEvalVerdict", () => {
  it("Helps when every condition holds on a holdout of 10 or more groups", () => {
    const result = decideSkillEvalVerdict(baseVerdict);
    expect(result.verdict).toBe("helps");
    expect(result.directional).toBe(false);
  });

  it("Hurts is the mirror of Helps and is checked first", () => {
    const result = decideSkillEvalVerdict({
      ...baseVerdict,
      delta: -20,
      intervalLow: -32,
      intervalHigh: -8,
    });
    expect(result.verdict).toBe("hurts");
    // A drop inside the floor is not Hurts.
    expect(
      decideSkillEvalVerdict({ ...baseVerdict, delta: -4, intervalLow: -6, intervalHigh: -2 })
        .verdict,
    ).toBe("cannot-tell");
  });

  it("blocks Helps below the smallest gain, the floor, 80% engagement, 10 holdout groups, on dev and on a veto", () => {
    const blocked: Partial<SkillEvalVerdictInput>[] = [
      { minGainPoints: 25 },
      { measuredFloor: 22 },
      { engagedRate: 0.79 },
      { groups: 9 },
      { stage: "dev" },
      { vetoRegressions: ["c3"] },
      { measuredFloor: null },
    ];
    for (const change of blocked) {
      const result = decideSkillEvalVerdict({ ...baseVerdict, ...change });
      expect(result.verdict).toBe("cannot-tell");
      expect(result.reasons.length).toBeGreaterThan(0);
    }
  });

  it("Saturated when the bare model passes 95% or more and nothing else applies", () => {
    expect(
      decideSkillEvalVerdict({
        ...baseVerdict,
        delta: 2,
        intervalLow: -3,
        intervalHigh: 7,
        withoutPassRate: 0.96,
      }).verdict,
    ).toBe("saturated");
  });

  it("Cannot tell when the interval contains 0, with the reason", () => {
    const result = decideSkillEvalVerdict({
      ...baseVerdict,
      delta: 3,
      intervalLow: -5,
      intervalHigh: 11,
    });
    expect(result.verdict).toBe("cannot-tell");
    expect(result.reasons.join(" ")).toContain("contains 0");
  });

  it("Cannot tell when the headroom is below the floor", () => {
    const result = decideSkillEvalVerdict({
      ...baseVerdict,
      delta: 1,
      intervalLow: -2,
      intervalHigh: 4,
      withoutPassRate: 0.92,
      measuredFloor: 10,
    });
    expect(result.verdict).toBe("cannot-tell");
    expect(result.reasons.join(" ")).toContain("headroom");
  });

  it("withholds the verdict above 10% excluded", () => {
    const result = decideSkillEvalVerdict({ ...baseVerdict, excludedRate: 0.11 });
    expect(result.verdict).toBeNull();
    expect(result.reasons.join(" ")).toContain("withheld");
    expect(decideSkillEvalVerdict({ ...baseVerdict, excludedRate: 0.1 }).verdict).toBe("helps");
  });

  it("is directional below 15 cases or for a synthetic-only suite", () => {
    const small = decideSkillEvalVerdict({
      ...baseVerdict,
      caseCount: 12,
      stage: "dev",
      groups: 12,
    });
    expect(small.directional).toBe(true);
    expect(small.verdict).toBe("helps");
    const synthetic = decideSkillEvalVerdict({ ...baseVerdict, syntheticOnly: true });
    expect(synthetic.directional).toBe(true);
    expect(synthetic.verdict).toBe("helps");
  });
});

describe("summariseSkillEvalRun", () => {
  const cases = handCases(20);
  const cells = cases.flatMap((c, i) =>
    uniformCells(c.id, 3, {
      with: i < 18 ? "pass" : "fail",
      without: i < 8 ? "pass" : i % 2 === 0 ? "timeout" : "fail",
      control: i < 8 ? "pass" : i === 9 ? "pass" : "fail",
    }),
  );

  it("summarises a dev run with tallies, floor, trade-offs and engaged rate", () => {
    const summary = summariseSkillEvalRun({
      cases,
      cells: [...cells, cell("c0", "with", 3, "not-run")],
      stage: "dev",
      minGainPoints: 10,
      holdoutLooks: 0,
      random: seededRandom(5),
    });
    expect(summary.passRate.with).toBeCloseTo(0.9, 6);
    expect(summary.passRate.without).toBeCloseTo(0.4, 6);
    expect(summary.delta).toBeCloseTo(50, 6);
    expect(summary.groups).toBe(20);
    expect(summary.measuredFloor).toBeGreaterThan(0);
    expect(summary.controlDelta).toBeCloseTo(5, 6);
    expect(summary.engagedRate).toBe(1);
    expect(summary.excludedRate).toBe(0);
    expect(summary.cases).toHaveLength(20);
    expect(summary.cases[0]).toMatchObject({
      caseId: "c0",
      with: { passes: 3, counted: 3 },
      difference: 0,
    });
    expect(summary.tradeOffs).toMatchObject({ outputTokensRatio: 1, secondsRatio: 1 });
    expect(summary.tradeOffs?.with.secondsPerCase).toBe(2);
    // Dev cannot read Helps: it needs a holdout run.
    expect(summary.verdict).toBe("cannot-tell");
    expect(summary.directional).toBe(false);
  });

  it("leaves per-case results out on holdout and uses the dev floor", () => {
    const holdoutCells = cells.filter((c) => c.arm !== "control");
    const summary = summariseSkillEvalRun({
      cases,
      cells: holdoutCells,
      stage: "holdout",
      minGainPoints: 10,
      holdoutLooks: 1,
      random: seededRandom(5),
      priorFloorPoints: 6,
    });
    expect(summary.cases).toEqual([]);
    expect(summary.measuredFloor).toBe(6);
    expect(summary.passRate.control).toBeNull();
    expect(summary.holdoutLooks).toBe(1);
    expect(summary.verdict).toBe("helps");
  });

  it("withholds the verdict when more than 10% of cells are excluded", () => {
    const withExcluded = cells.map((c, index) =>
      index % 6 === 0 ? { ...c, outcome: "excluded" as const } : c,
    );
    const summary = summariseSkillEvalRun({
      cases,
      cells: withExcluded,
      stage: "dev",
      minGainPoints: 10,
      holdoutLooks: 0,
      random: seededRandom(5),
    });
    expect(summary.excludedRate).toBeGreaterThan(0.1);
    expect(summary.verdict).toBeNull();
  });

  it("marks a suite with only generated cases as synthetic only", () => {
    const generated = cases.map((c) => ({ ...c, source: "generated" as const }));
    const summary = summariseSkillEvalRun({
      cases: generated,
      cells,
      stage: "dev",
      minGainPoints: 10,
      holdoutLooks: 0,
      random: seededRandom(5),
    });
    expect(summary.syntheticOnly).toBe(true);
    expect(summary.directional).toBe(true);
  });

  it("flags a veto regression", () => {
    const vetoCases = cases.map((c, i) => (i === 0 ? { ...c, veto: true } : c));
    const vetoCells = cells.map((c) =>
      c.caseId === "c0" && c.arm === "with" ? { ...c, outcome: "fail" as const } : c,
    );
    const summary = summariseSkillEvalRun({
      cases: vetoCases,
      cells: vetoCells.filter((c) => c.arm !== "control"),
      stage: "holdout",
      minGainPoints: 10,
      holdoutLooks: 1,
      random: seededRandom(5),
      priorFloorPoints: 6,
    });
    expect(summary.verdict).toBe("cannot-tell");
    expect(summary.reasons.join(" ")).toContain("must-pass");
  });
});
