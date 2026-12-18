import { describe, expect, it } from "vite-plus/test";
import type {
  ServerProvider,
  SkillEvalCase,
  SkillEvalCell,
  SkillEvalRun,
  SkillEvalRunSummary,
} from "@specweave-studio/contracts";
import {
  budgetPlan,
  devResultSentence,
  evalRunAgents,
  formatInterval,
  formatPoints,
  formatRate,
  holdoutGate,
  isDevResult,
  isSyntheticOnly,
  latestDevFloor,
  nearDuplicatePairs,
  parseFieldChecks,
  runCallProgress,
  runStatusLabel,
  runStopLabel,
  sameSkill,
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
    holdout: { enabled: false, reason: "no", looks: 0, earlierLooks: 0 },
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
  it("does not take the floor from a dev run that stopped on its call budget", () => {
    const stopped = { ...devRun("d", 5), cells: [cellOf("not-run")] } as SkillEvalRun;
    expect(holdoutGate({ cases, frozenSplit: true, digest: "d" }, [stopped]).enabled).toBe(false);
  });
  it("takes the repeats hint floor only from a cleanly completed dev run", () => {
    const cancelled = { ...devRun("d", 9), status: "cancelled" } as SkillEvalRun;
    const budgetStop = { ...devRun("d", 8), cells: [cellOf("not-run")] } as SkillEvalRun;
    // Newest first: the stopped runs come before the clean one.
    expect(latestDevFloor([cancelled, budgetStop, devRun("d", 5)], "d")).toBe(5);
    expect(latestDevFloor([cancelled, budgetStop], "d")).toBeNull();
    expect(latestDevFloor([devRun("other", 5)], "d")).toBeNull();
  });
  it("keeps looks on earlier versions of the cases apart from the new count", () => {
    const gate = holdoutGate({ cases, frozenSplit: true, digest: "d", earlierHoldoutLooks: 3 }, [
      devRun("d", 5),
    ]);
    expect(gate.looks).toBe(2);
    expect(gate.earlierLooks).toBe(3);
    expect(holdoutGate({ cases, frozenSplit: false, digest: "d" }, []).earlierLooks).toBe(0);
  });
});

const cellOf = (outcome: SkillEvalCell["outcome"]): SkillEvalCell => ({
  caseId: "c",
  arm: "with",
  repeat: 0,
  outcome,
  outputTokens: 0,
  durationMs: 0,
  skillInvoked: false,
});

describe("run status", () => {
  const run = (status: SkillEvalRun["status"], outcomes: SkillEvalCell["outcome"][]) =>
    ({ status, cells: outcomes.map(cellOf), summary: null }) as Pick<
      SkillEvalRun,
      "status" | "cells" | "summary"
    >;
  it("names every way a run can stop before the end", () => {
    expect(runStopLabel(run("completed", ["pass", "fail"]))).toBeNull();
    expect(runStopLabel(run("running", ["pass", "pending"]))).toBeNull();
    expect(runStopLabel(run("cancelled", ["pass", "not-run"]))).toBe("Cancelled");
    expect(runStopLabel(run("stopped-usage-limit", ["not-run"]))).toBe(
      "Stopped: usage limit reached",
    );
    expect(runStopLabel(run("completed", ["pass", "not-run"]))).toBe(
      "Stopped: call budget used up",
    );
    expect(runStopLabel(run("stopped-budget", ["pass", "not-run"]))).toBe(
      "Stopped: call budget used up",
    );
    expect(runStatusLabel("some-new-status" as SkillEvalRun["status"])).toBe(
      "Stopped before the end",
    );
  });

  it("counts holdout progress from the planned calls, since finished cells are not sent", () => {
    const holdout = (
      status: SkillEvalRun["status"],
      outcomes: SkillEvalCell["outcome"][],
      used = 8,
    ) =>
      ({
        status,
        config: { stage: "holdout" },
        budget: { planned: 10, used, cap: 10 },
        cells: outcomes.map(cellOf),
        summary: null,
      }) as unknown as SkillEvalRun;
    expect(runCallProgress(holdout("running", ["running", "pending", "pending"]))).toEqual({
      done: 7,
      total: 10,
      running: 1,
      notRun: 0,
    });
    expect(runCallProgress(holdout("cancelled", ["not-run", "not-run"]))).toEqual({
      done: 8,
      total: 10,
      running: 0,
      notRun: 2,
    });
  });

  it("never counts more finished holdout calls than a stopped run made", () => {
    const holdout = (status: SkillEvalRun["status"], used: number) =>
      ({
        status,
        config: { stage: "holdout" },
        budget: { planned: 60, used, cap: 60 },
        cells: [],
        summary: null,
      }) as unknown as SkillEvalRun;
    // A run the server lost on a restart arrives failed with no cells.
    expect(runCallProgress(holdout("failed", 0)).done).toBe(0);
    expect(runCallProgress(holdout("failed", 12)).done).toBe(12);
    expect(runCallProgress(holdout("stopped-usage-limit", 5)).done).toBe(5);
    expect(runCallProgress(holdout("cancelled", 0)).done).toBe(0);
    // A clean completion shows every planned call.
    expect(runCallProgress(holdout("completed", 60)).done).toBe(60);
  });
});

describe("run with picker", () => {
  const entry = (
    id: string,
    auth: Partial<ServerProvider["auth"]> = {},
    extra: Partial<ServerProvider> = {},
    models: ReadonlyArray<{ slug: string; billing?: string }> = [{ slug: "m" }],
  ) => {
    const snapshot = {
      instanceId: id,
      driver: "claudeAgent",
      auth: { status: "authenticated", ...auth },
      models,
      ...extra,
    } as unknown as ServerProvider;
    return {
      instanceId: id,
      driverKind: "claudeAgent",
      enabled: true,
      installed: true,
      isAvailable: true,
      snapshot,
      models,
    };
  };
  it("offers only Claude subscription instances and models not billed per token", () => {
    const agents = evalRunAgents([
      entry("subscription", { type: "claude.ai" }),
      entry("console", { apiKeyBilling: true }),
      entry("key", { type: "apiKey" }),
      entry("bedrock", { type: "bedrock" }),
      entry("route", {}, { openModelPreset: "deepseek" }),
      entry("target", { vertexTarget: { project: "p", location: "us-east5" } }),
      entry("mixed", {}, {}, [{ slug: "m" }, { slug: "paid", billing: "api" }]),
      { ...entry("codex"), driverKind: "codex" },
      { ...entry("off"), enabled: false },
    ]);
    expect(agents.map((agent) => [agent.instanceId, agent.models.map((m) => m.slug)])).toEqual([
      ["subscription", ["m"]],
      ["mixed", ["m"]],
    ]);
  });
});

describe("same skill", () => {
  it("matches a run from another worktree of the project, as the server lists it", () => {
    const panel = { projectId: "p", skill: "s", cwd: "/work/p" };
    expect(sameSkill(panel, { projectId: "p", skill: "s", cwd: "/work/p-thread" })).toBe(true);
    expect(sameSkill(panel, { projectId: "p", skill: "s" })).toBe(true);
    expect(sameSkill(panel, { projectId: "p", skill: "s", userLevel: true })).toBe(false);
    expect(sameSkill(panel, { projectId: "p", skill: "other" })).toBe(false);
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

describe("dev result", () => {
  const dev = { config: { stage: "dev" } } as SkillEvalRun;
  const holdoutRun = { config: { stage: "holdout" } } as SkillEvalRun;
  it("marks only a dev run of a split suite", () => {
    expect(isDevResult(dev, { devOfSplit: true, reasons: [] })).toBe(true);
    expect(isDevResult(dev, { devOfSplit: false, reasons: [] })).toBe(false);
    expect(isDevResult(holdoutRun, { devOfSplit: true, reasons: [] })).toBe(false);
    expect(
      isDevResult(dev, {
        reasons: ["Dev runs guide your edits. Run the holdout for the verdict."],
      }),
    ).toBe(true);
    expect(isDevResult(dev, { reasons: ["Only 10 cases."] })).toBe(false);
  });
  it("states the dev difference with its interval and the next step", () => {
    expect(devResultSentence({ delta: 98, intervalLow: 94, intervalHigh: 100 })).toBe(
      "With the skill: +98 points on dev (95% interval +94 to +100). This is a directional result. Run the holdout for the verdict.",
    );
    expect(devResultSentence({ delta: 5, intervalLow: null, intervalHigh: null })).toBe(
      "With the skill: +5 points on dev. This is a directional result. Run the holdout for the verdict.",
    );
    expect(devResultSentence({ delta: null, intervalLow: null, intervalHigh: null })).toBe(
      "There is no difference to show on dev yet. This is a directional result. Run the holdout for the verdict.",
    );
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
