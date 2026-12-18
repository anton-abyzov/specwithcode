import { describe, expect, it } from "vite-plus/test";
import type { SkillEvalCase, SkillEvalRun, SkillEvalRunSummary } from "@specweave-studio/contracts";
import {
  budgetPlan,
  formatInterval,
  formatPoints,
  formatRate,
  holdoutGate,
  isSyntheticOnly,
  nearDuplicatePairs,
  parseFieldChecks,
  startBlocker,
  tradeOffRows,
} from "./SkillEvalsPanel.logic";

const makeCase = (id: string, patch: Partial<SkillEvalCase> = {}): SkillEvalCase => ({
  id,
  prompt: `Prompt ${id}`,
  expected: "answer",
  grader: "exact",
  checks: [],
  split: null,
  source: "hand-written",
  tags: [],
  verified: true,
  ...patch,
});

const summary = (patch: Partial<SkillEvalRunSummary> = {}): SkillEvalRunSummary => ({
  passRate: { with: 0.8, without: 0.6, control: 0.6 },
  delta: 20,
  intervalLow: 5,
  intervalHigh: 35,
  groups: 12,
  measuredFloor: 6,
  controlDelta: 2,
  verdict: "helps",
  directional: false,
  syntheticOnly: false,
  reasons: [],
  engagedRate: 0.9,
  excludedRate: 0,
  holdoutLooks: 0,
  tradeOffs: {
    with: { outputTokensPerCase: 300, secondsPerCase: 12 },
    without: { outputTokensPerCase: 200, secondsPerCase: 8 },
    outputTokensRatio: 1.5,
    secondsRatio: 1.5,
  },
  cases: [],
  ...patch,
});

const devRun = (digest: string, floor: number | null): SkillEvalRun =>
  ({
    runId: "run-1",
    skill: { projectId: "p", skill: "s" },
    config: {
      repeats: 3,
      minGainPoints: 10,
      modelSelection: { instanceId: "claude", model: "m" },
      stage: "dev",
      acknowledgedCases: true,
    },
    caseSetDigest: digest,
    status: "completed",
    refusal: null,
    budget: { planned: 1, used: 1, cap: 1 },
    cells: [],
    summary: summary({ measuredFloor: floor, holdoutLooks: 2 }),
    startedAt: "2026-12-18T10:00:00.000Z",
    finishedAt: "2026-12-18T10:10:00.000Z",
  }) as unknown as SkillEvalRun;

describe("budget line", () => {
  it("counts cases x repeats x 3 arms on dev", () => {
    const plan = budgetPlan(
      Array.from({ length: 5 }, (_, i) => makeCase(`c${i}`)),
      3,
      "dev",
    );
    expect(plan.calls).toBe(45);
    expect(plan.line).toBe("45 calls: 5 cases x 3 repeats x 3 arms, on your Claude subscription");
  });
  it("counts holdout cases x repeats x 2 arms on holdout", () => {
    const cases = Array.from({ length: 20 }, (_, i) =>
      makeCase(`c${i}`, { split: i < 12 ? "dev" : "holdout" }),
    );
    const plan = budgetPlan(cases, 5, "holdout");
    expect(plan.calls).toBe(80);
    expect(plan.line).toBe("80 calls: 8 cases x 5 repeats x 2 arms, on your Claude subscription");
  });
  it("gives an upper bound before the split is drawn", () => {
    const plan = budgetPlan(
      Array.from({ length: 15 }, (_, i) => makeCase(`c${i}`)),
      3,
      "dev",
    );
    expect(plan.upperBound).toBe(true);
    expect(plan.line.startsWith("Up to 135 calls")).toBe(true);
  });
});

describe("start gate", () => {
  const base = {
    cases: [makeCase("a")],
    unsaved: false,
    acknowledged: true,
    canOperate: true,
    hasModel: true,
    running: false,
    holdout: { enabled: false, reason: "no", looks: 0 },
    stage: "dev" as const,
  };
  it("allows a reviewed, saved, acknowledged dev run", () => {
    expect(startBlocker(base)).toBeNull();
  });
  it("blocks until the box is ticked", () => {
    expect(startBlocker({ ...base, acknowledged: false })).toMatch(/read every case/);
  });
  it("blocks while a case is unverified", () => {
    expect(startBlocker({ ...base, cases: [makeCase("a", { verified: false })] })).toMatch(
      /unverified/,
    );
  });
  it("blocks unsaved cases", () => {
    expect(startBlocker({ ...base, unsaved: true })).toMatch(/Save the cases/);
  });
});

describe("holdout gate", () => {
  const cases = Array.from({ length: 15 }, (_, i) =>
    makeCase(`c${i}`, { split: i < 9 ? "dev" : "holdout" }),
  );
  it("needs a frozen split", () => {
    const gate = holdoutGate({ cases, frozenSplit: false, digest: "d" }, []);
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toMatch(/freeze the split/);
  });
  it("needs a finished dev run on the same digest", () => {
    expect(
      holdoutGate({ cases, frozenSplit: true, digest: "d" }, [devRun("other", 5)]).enabled,
    ).toBe(false);
    const gate = holdoutGate({ cases, frozenSplit: true, digest: "d" }, [devRun("d", 5)]);
    expect(gate.enabled).toBe(true);
    expect(gate.looks).toBe(2);
  });
});

describe("cases", () => {
  it("labels a suite with no human case synthetic only", () => {
    expect(isSyntheticOnly([makeCase("a", { source: "generated" })])).toBe(true);
    expect(
      isSyntheticOnly([
        makeCase("a", { source: "generated" }),
        makeCase("b", { source: "production-derived" }),
      ]),
    ).toBe(false);
  });
  it("parses field checks with typed values", () => {
    expect(parseFieldChecks('status = "ok"\ncount = 3\nflag = true')).toEqual({
      checks: [
        { path: "status", equals: "ok" },
        { path: "count", equals: 3 },
        { path: "flag", equals: true },
      ],
    });
    expect("error" in parseFieldChecks("no equals sign")).toBe(true);
  });
  it("finds near duplicates across the split only", () => {
    const pairs = nearDuplicatePairs([
      makeCase("d1", { split: "dev", prompt: "Summarise the release notes for version two" }),
      makeCase("h1", { split: "holdout", prompt: "Summarise the release notes for version two!" }),
      makeCase("h2", { split: "holdout", prompt: "Something else entirely here" }),
      makeCase("d2", { split: "dev", prompt: "Something else entirely here" }),
    ]);
    expect(pairs.map((p) => `${p.dev.id}:${p.holdout.id}`).sort()).toEqual(["d1:h1", "d2:h2"]);
  });
});

describe("formatting and trade-offs", () => {
  it("formats rates, points and intervals", () => {
    expect(formatRate(0.725)).toBe("73%");
    expect(formatPoints(12.5)).toBe("+12.5 points");
    expect(formatPoints(-1)).toBe("-1 point");
    expect(formatInterval(-3, 8)).toBe("95% interval -3 to +8");
  });
  it("greys the pass-rate difference inside the floor", () => {
    const inside = tradeOffRows(summary({ delta: 4, measuredFloor: 6 }));
    expect(inside.find((row) => row.key === "pass")?.insideNoise).toBe(true);
    const outside = tradeOffRows(summary());
    expect(outside.find((row) => row.key === "pass")?.insideNoise).toBe(false);
    expect(outside.find((row) => row.key === "tokens")?.ratio).toBe("1.50x");
  });
});
