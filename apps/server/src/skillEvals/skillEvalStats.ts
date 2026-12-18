/**
 * Statistics and verdict for skill evals (AC-05, AC-06, AC-08). Pure
 * functions; the bootstrap takes an injected `() => number` in [0, 1).
 *
 * Units: rates are fractions from 0 to 1; differences, intervals, the floor
 * and the smallest gain are percentage points from -100 to 100.
 *
 * Method:
 * - Each cell scores pass = 1; fail, timeout, truncated, refusal = 0;
 *   excluded is dropped; not-run, pending and running are not finished: they
 *   are counted in `notRunCells` and withhold the verdict.
 * - For each case, repeat r of the with arm pairs with repeat r of the without
 *   arm. A pair is dropped only when either side is excluded (or unfinished).
 *   The case difference is mean(with) minus mean(without) over kept pairs.
 * - The group difference d_g is the mean of its cases' differences. Variants of
 *   one seed share a group, so they count once.
 * - The interval is mean(d) ± t(n-1, 0.975) · sd(d) / sqrt(n) with n = number
 *   of groups. Repeats only sharpen each d_g; they never raise n.
 * - The measured floor is the 95th percentile of |mean| over bootstrap
 *   resamples of the groups' control-minus-without differences.
 */
import type {
  SkillEvalCase,
  SkillEvalCaseResult,
  SkillEvalCell,
  SkillEvalCellOutcome,
  SkillEvalRunSummary,
  SkillEvalStage,
  SkillEvalTradeOffs,
  SkillEvalVerdict,
} from "@specweave-studio/contracts";

import { SKILL_EVAL_MIN_CASES_FOR_SPLIT, skillEvalGroupKey } from "./skillEvalSplit.ts";

export const SKILL_EVAL_MAX_EXCLUDED_RATE = 0.1;
export const SKILL_EVAL_MIN_ENGAGED_RATE = 0.8;
export const SKILL_EVAL_MIN_HOLDOUT_GROUPS = 10;
export const SKILL_EVAL_SATURATED_RATE = 0.95;
export const SKILL_EVAL_BOOTSTRAP_SAMPLES = 2000;

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** 1 or 0 for a counted cell, `"excluded"` for a dropped one, undefined while unfinished. */
export function scoreOutcome(outcome: SkillEvalCellOutcome): 0 | 1 | "excluded" | undefined {
  switch (outcome) {
    case "pass":
      return 1;
    case "fail":
    case "timeout":
    case "truncated":
    case "refusal":
      return 0;
    case "excluded":
      return "excluded";
    default:
      return undefined;
  }
}

const mean = (values: ReadonlyArray<number>): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

const sampleSd = (values: ReadonlyArray<number>): number => {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1));
};

const toPoints = (fraction: number): number => Math.max(-100, Math.min(100, fraction * 100));

const round = (value: number, digits = 6): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

// ---------------------------------------------------------------------------
// t quantile
// ---------------------------------------------------------------------------

/** Two-sided 95% critical values t(df, 0.975) for df 1 to 30. */
const T_975: ReadonlyArray<number> = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
];
/** Anchors above 30, interpolated linearly in 1/df. */
const T_975_TAIL: ReadonlyArray<readonly [number, number]> = [
  [30, 2.042],
  [40, 2.021],
  [60, 2.0],
  [120, 1.98],
  [Number.POSITIVE_INFINITY, 1.96],
];

export function tQuantile975(df: number): number {
  if (!Number.isFinite(df) || df < 1) return Number.NaN;
  const whole = Math.floor(df);
  if (whole <= 30) return T_975[whole - 1] as number;
  for (let index = 1; index < T_975_TAIL.length; index += 1) {
    const [dfHigh, tHigh] = T_975_TAIL[index] as readonly [number, number];
    const [dfLow, tLow] = T_975_TAIL[index - 1] as readonly [number, number];
    if (whole <= dfHigh) {
      const x = 1 / whole;
      const xLow = 1 / dfLow;
      const xHigh = dfHigh === Number.POSITIVE_INFINITY ? 0 : 1 / dfHigh;
      return tLow + ((x - xLow) * (tHigh - tLow)) / (xHigh - xLow);
    }
  }
  return 1.96;
}

export interface SkillEvalInterval {
  readonly mean: number;
  readonly low: number;
  readonly high: number;
  readonly n: number;
}

/** 95% t-interval of the mean. Null below 2 values. Same unit as the input. */
export function tInterval95(values: ReadonlyArray<number>): SkillEvalInterval | null {
  if (values.length < 2) return null;
  const m = mean(values);
  const half = (tQuantile975(values.length - 1) * sampleSd(values)) / Math.sqrt(values.length);
  return { mean: m, low: m - half, high: m + half, n: values.length };
}

/**
 * 95th percentile of |mean| over `samples` bootstrap resamples of `values`
 * (drawn with replacement, same size). Null for an empty input. Same unit as
 * the input.
 */
export function bootstrapAbsMeanP95(
  values: ReadonlyArray<number>,
  random: () => number,
  samples = SKILL_EVAL_BOOTSTRAP_SAMPLES,
): number | null {
  if (values.length === 0) return null;
  const means: number[] = [];
  for (let s = 0; s < samples; s += 1) {
    let sum = 0;
    for (let i = 0; i < values.length; i += 1) {
      sum += values[Math.floor(random() * values.length)] as number;
    }
    means.push(Math.abs(sum / values.length));
  }
  means.sort((a, b) => a - b);
  const rank = Math.ceil(0.95 * means.length) - 1;
  return means[Math.max(0, rank)] as number;
}

// ---------------------------------------------------------------------------
// Per case
// ---------------------------------------------------------------------------

type ArmName = "with" | "without" | "control";
type StatsCase = Pick<SkillEvalCase, "id" | "group" | "source" | "veto">;

interface ArmCells {
  /** Score by repeat index; "excluded" or a 0/1 score. Unfinished repeats are absent. */
  readonly byRepeat: Map<number, 0 | 1 | "excluded">;
  readonly cells: SkillEvalCell[];
}

interface CaseData {
  readonly evalCase: StatsCase;
  readonly group: string;
  readonly arms: Record<ArmName, ArmCells>;
}

const emptyArm = (): ArmCells => ({ byRepeat: new Map(), cells: [] });

const tally = (arm: ArmCells) => {
  let passes = 0;
  let counted = 0;
  for (const score of arm.byRepeat.values()) {
    if (score === "excluded") continue;
    counted += 1;
    passes += score;
  }
  return { passes, counted };
};

/** Paired difference (fraction) of arm `a` minus arm `b`; null when no pair is kept. */
export function pairedCaseDifference(
  a: ReadonlyMap<number, 0 | 1 | "excluded">,
  b: ReadonlyMap<number, 0 | 1 | "excluded">,
): number | null {
  let sumA = 0;
  let sumB = 0;
  let kept = 0;
  for (const [repeat, scoreA] of a) {
    const scoreB = b.get(repeat);
    if (scoreA === "excluded" || scoreB === undefined || scoreB === "excluded") continue;
    sumA += scoreA;
    sumB += scoreB;
    kept += 1;
  }
  return kept === 0 ? null : (sumA - sumB) / kept;
}

/** Mean of each group's case differences; groups with no difference are left out. */
export function groupDifferences(
  perCase: ReadonlyArray<{ readonly group: string; readonly difference: number | null }>,
): ReadonlyArray<number> {
  const groups = new Map<string, number[]>();
  for (const row of perCase) {
    if (row.difference === null) continue;
    const list = groups.get(row.group);
    if (list) list.push(row.difference);
    else groups.set(row.group, [row.difference]);
  }
  return [...groups.keys()].sort().map((key) => mean(groups.get(key) as number[]));
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

export interface SkillEvalVerdictInput {
  readonly stage: SkillEvalStage;
  /** Cases in the whole suite, not the stage slice: it decides whether a split exists. */
  readonly caseCount: number;
  /** No case in the whole suite is hand-written or production-derived. */
  readonly syntheticOnly: boolean;
  /** Groups with a measured difference in this run. */
  readonly groups: number;
  /** Cells of this run that never finished (not run, pending or running). */
  readonly notRunCells: number;
  /** Every planned cell of this run. */
  readonly plannedCells: number;
  /** Points. */
  readonly delta: number | null;
  readonly intervalLow: number | null;
  readonly intervalHigh: number | null;
  /** Points; null when no control was measured. */
  readonly measuredFloor: number | null;
  readonly minGainPoints: number;
  readonly withoutPassRate: number | null;
  readonly engagedRate: number | null;
  readonly excludedRate: number;
  /** Veto case ids the skill regressed on. Never shown on holdout, only counted. */
  readonly vetoRegressions: ReadonlyArray<string>;
}

export interface SkillEvalVerdictResult {
  /** Null when withheld. */
  readonly verdict: SkillEvalVerdict | null;
  readonly directional: boolean;
  readonly reasons: ReadonlyArray<string>;
}

const pts = (value: number): string => `${round(value, 1)} points`;
const pct = (value: number): string => `${round(value * 100, 1)}%`;

/** The first reason on every dev run of a suite with a split; such a run has no verdict. */
export const SKILL_EVAL_DEV_RUN_REASON =
  "Dev runs guide your edits. Run the holdout for the verdict.";

/** Prefix of the reason for a run that stopped before every call ran. */
export const SKILL_EVAL_NOT_FINISHED_PREFIX = "Run did not finish:";

const notFinishedReason = (notRun: number, planned: number) =>
  `${SKILL_EVAL_NOT_FINISHED_PREFIX} ${notRun} of ${planned} calls not made.`;

/** True when the bare model passes 95% or more, the Saturated threshold. */
export const isBareSaturated = (withoutPassRate: number | null): boolean =>
  withoutPassRate !== null && withoutPassRate >= SKILL_EVAL_SATURATED_RATE;

/**
 * AC-06, evaluated in the order Hurts, Helps, Saturated, Cannot tell.
 *
 * - Withheld (verdict null) when any cell did not run (cancelled, usage
 *   limit, call budget) or more than 10% of cells are excluded.
 * - Hurts: interval upper bound below 0 and a drop larger than the floor.
 * - Helps: lower bound above 0; delta at or above the smallest gain and the
 *   floor; engaged in at least 80% of with-arm repeats; no veto regression;
 *   and, whenever the suite has a split, a holdout run with at least 10
 *   groups. Below 15 cases there is no split, so the holdout rule cannot
 *   apply and the verdict is directional.
 * - Saturated: the bare model passes 95% or more.
 * - Cannot tell: anything else, including an interval that contains 0 and
 *   headroom below the floor.
 * - Directional: a suite under 15 cases; with a split, every dev run and a
 *   holdout run with fewer than 10 groups; or a synthetic-only suite.
 * - No verdict on a dev run of a suite with a split: its numbers guide edits
 *   and only the holdout run gives the verdict. Its reasons say so first, then
 *   only plain facts with no verdict word: an unfinished run and, on dev
 *   where case ids are shown, the must-pass cases the skill fails.
 *
 * `caseCount` and `syntheticOnly` describe the whole suite, never the stage
 * slice: a 30-case suite has a 12-case holdout, and that is still a split.
 */
export function decideSkillEvalVerdict(input: SkillEvalVerdictInput): SkillEvalVerdictResult {
  const reasons: string[] = [];
  const noSplit = input.caseCount < SKILL_EVAL_MIN_CASES_FOR_SPLIT;
  const holdout = input.stage === "holdout";
  const devOfSplit = !noSplit && !holdout;
  if (devOfSplit) {
    reasons.push(SKILL_EVAL_DEV_RUN_REASON);
    if (input.notRunCells > 0)
      reasons.push(notFinishedReason(input.notRunCells, input.plannedCells));
    if (input.vetoRegressions.length > 0) {
      reasons.push(
        `The skill fails must-pass cases: ${input.vetoRegressions.slice(0, 5).join(", ")}.`,
      );
    }
    return { verdict: null, directional: true, reasons };
  }
  const smallHoldout = !noSplit && holdout && input.groups < SKILL_EVAL_MIN_HOLDOUT_GROUPS;
  const directional = noSplit || smallHoldout || input.syntheticOnly;
  if (noSplit) {
    reasons.push(
      `Only ${input.caseCount} cases. Below ${SKILL_EVAL_MIN_CASES_FOR_SPLIT} there is no holdout, so the verdict is directional.`,
    );
  }
  if (smallHoldout) {
    reasons.push(
      `The holdout has ${input.groups} groups. Below ${SKILL_EVAL_MIN_HOLDOUT_GROUPS} the verdict is directional.`,
    );
  }
  if (input.syntheticOnly) {
    reasons.push("Every case was drafted by a model. The verdict is directional.");
  }
  if (input.notRunCells > 0) {
    reasons.push(notFinishedReason(input.notRunCells, input.plannedCells));
    return { verdict: null, directional, reasons };
  }
  if (input.excludedRate > SKILL_EVAL_MAX_EXCLUDED_RATE) {
    reasons.push(
      `${pct(input.excludedRate)} of cells were excluded for transport errors. The verdict is withheld above 10%.`,
    );
    return { verdict: null, directional, reasons };
  }

  const { delta, intervalLow: low, intervalHigh: high, measuredFloor: floor } = input;
  if (delta === null || low === null || high === null) {
    reasons.push("Too few groups to compute an interval. At least 2 are needed.");
    return { verdict: "cannot-tell", directional, reasons };
  }
  const interval = `${pts(delta)} (95% interval ${round(low, 1)} to ${round(high, 1)}, ${input.groups} groups)`;
  if (floor === null) {
    reasons.push(
      `The difference is ${interval}. No noise floor was measured, so neither Helps nor Hurts can be claimed.`,
    );
  }

  // Hurts
  if (floor !== null && high < 0 && -delta > floor) {
    reasons.push(
      `With the skill the pass rate drops by ${pts(-delta)}, more than the noise floor of ${pts(floor)}. The whole interval is below 0.`,
    );
    return { verdict: "hurts", directional, reasons };
  }

  // Helps
  if (floor !== null && low > 0) {
    const blockers: string[] = [];
    if (delta < input.minGainPoints) {
      blockers.push(
        `the gain of ${pts(delta)} is below the smallest gain worth having (${pts(input.minGainPoints)})`,
      );
    }
    if (delta < floor)
      blockers.push(`the gain of ${pts(delta)} is below the noise floor of ${pts(floor)}`);
    if (input.engagedRate === null || input.engagedRate < SKILL_EVAL_MIN_ENGAGED_RATE) {
      blockers.push(
        `the skill was used in ${input.engagedRate === null ? "no" : pct(input.engagedRate)} of with-arm repeats, below 80%`,
      );
    }
    if (input.vetoRegressions.length > 0) {
      const count = input.vetoRegressions.length;
      // AC-07: holdout results show aggregates only, so holdout case ids stay hidden.
      blockers.push(
        holdout
          ? `the skill fails ${count} must-pass ${count === 1 ? "case" : "cases"}`
          : `the skill fails must-pass cases: ${input.vetoRegressions.slice(0, 5).join(", ")}`,
      );
    }
    if (smallHoldout) {
      blockers.push(
        `the holdout has ${input.groups} groups, fewer than ${SKILL_EVAL_MIN_HOLDOUT_GROUPS}`,
      );
    }
    if (blockers.length === 0) {
      reasons.push(
        `With the skill the pass rate rises by ${interval}, above the noise floor and the smallest gain.`,
      );
      return { verdict: "helps", directional, reasons };
    }
    reasons.push(`The difference is ${interval}, but ${blockers.join("; ")}.`);
  }

  // Saturated
  if (input.withoutPassRate !== null && isBareSaturated(input.withoutPassRate)) {
    reasons.push(`The bare model already passes ${pct(input.withoutPassRate)} of cases.`);
    return { verdict: "saturated", directional, reasons };
  }

  // Cannot tell
  if (low <= 0 && high >= 0) {
    reasons.push(`The interval ${round(low, 1)} to ${round(high, 1)} contains 0.`);
  }
  if (floor !== null && input.withoutPassRate !== null) {
    const headroom = (1 - input.withoutPassRate) * 100;
    if (headroom < floor) {
      reasons.push(`The headroom of ${pts(headroom)} is below the noise floor of ${pts(floor)}.`);
    }
  }
  if (floor !== null && high < 0 && -delta <= floor) {
    reasons.push(`The drop of ${pts(-delta)} is inside the noise floor of ${pts(floor)}.`);
  }
  return { verdict: "cannot-tell", directional, reasons };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

export interface SkillEvalStatsInput {
  /** The cases this run ran: the stage slice when the suite has a split. */
  readonly cases: ReadonlyArray<StatsCase>;
  /**
   * The whole suite the stage was drawn from. Whether a split exists and
   * whether the suite is synthetic only depend on it, never on the slice.
   */
  readonly suite: ReadonlyArray<Pick<SkillEvalCase, "source">>;
  readonly cells: ReadonlyArray<SkillEvalCell>;
  readonly stage: SkillEvalStage;
  readonly minGainPoints: number;
  /** Holdout runs counted for the case-set digest, including this one when holdout. */
  readonly holdoutLooks: number;
  /** Seeded randomness for the bootstrap. */
  readonly random: () => number;
  /**
   * Floor in points to use when this run has no control arm (holdout): the
   * dev run's measured floor. Ignored when the run has control cells.
   */
  readonly priorFloorPoints?: number | null;
  readonly bootstrapSamples?: number;
}

const isTerminal = (outcome: SkillEvalCellOutcome): boolean =>
  outcome !== "not-run" && outcome !== "pending" && outcome !== "running";

const armCost = (cells: ReadonlyArray<SkillEvalCell>, caseCount: number) => {
  // Excluded cells are transport errors before the first token; they carry no cost signal.
  const counted = cells.filter(
    (c) => scoreOutcome(c.outcome) === 0 || scoreOutcome(c.outcome) === 1,
  );
  if (counted.length === 0 || caseCount === 0) return null;
  const byCase = new Map<string, SkillEvalCell[]>();
  for (const cell of counted) {
    const list = byCase.get(cell.caseId);
    if (list) list.push(cell);
    else byCase.set(cell.caseId, [cell]);
  }
  const perCase = [...byCase.values()];
  return {
    outputTokensPerCase: round(mean(perCase.map((list) => mean(list.map((c) => c.outputTokens))))),
    secondsPerCase: round(mean(perCase.map((list) => mean(list.map((c) => c.durationMs / 1000))))),
  };
};

export function computeTradeOffs(
  cells: ReadonlyArray<SkillEvalCell>,
  caseCount: number,
): SkillEvalTradeOffs | null {
  const withCost = armCost(
    cells.filter((c) => c.arm === "with"),
    caseCount,
  );
  const withoutCost = armCost(
    cells.filter((c) => c.arm === "without"),
    caseCount,
  );
  if (!withCost || !withoutCost) return null;
  return {
    with: withCost,
    without: withoutCost,
    outputTokensRatio:
      withoutCost.outputTokensPerCase > 0
        ? round(withCost.outputTokensPerCase / withoutCost.outputTokensPerCase)
        : null,
    secondsRatio:
      withoutCost.secondsPerCase > 0
        ? round(withCost.secondsPerCase / withoutCost.secondsPerCase)
        : null,
  };
}

/** A veto regression: the bare model passes in at least R-1 counted repeats and the skill in at most 1. */
const isVetoRegression = (
  withTally: { passes: number; counted: number },
  withoutTally: { passes: number; counted: number },
) =>
  withTally.counted > 0 &&
  withoutTally.counted > 0 &&
  withoutTally.passes >= Math.max(1, withoutTally.counted - 1) &&
  withTally.passes <= 1 &&
  withTally.passes < withTally.counted;

export function summariseSkillEvalRun(input: SkillEvalStatsInput): SkillEvalRunSummary {
  const data = new Map<string, CaseData>();
  for (const evalCase of input.cases) {
    data.set(evalCase.id, {
      evalCase,
      group: skillEvalGroupKey(evalCase),
      arms: { with: emptyArm(), without: emptyArm(), control: emptyArm() },
    });
  }
  let terminal = 0;
  let excluded = 0;
  let notRun = 0;
  for (const cell of input.cells) {
    if (!isTerminal(cell.outcome)) notRun += 1;
    const row = data.get(cell.caseId);
    if (!row || !isTerminal(cell.outcome)) continue;
    const score = scoreOutcome(cell.outcome);
    if (score === undefined) continue;
    terminal += 1;
    if (score === "excluded") excluded += 1;
    row.arms[cell.arm].byRepeat.set(cell.repeat, score);
    row.arms[cell.arm].cells.push(cell);
  }

  const rows = [...data.values()].sort((a, b) => (a.evalCase.id < b.evalCase.id ? -1 : 1));
  const hasControl = rows.some((row) => row.arms.control.byRepeat.size > 0);
  const caseResults: SkillEvalCaseResult[] = [];
  const withDiffs: { group: string; difference: number | null }[] = [];
  const controlDiffs: { group: string; difference: number | null }[] = [];
  const armRates: Record<ArmName, number[]> = { with: [], without: [], control: [] };
  const vetoRegressions: string[] = [];
  let engaged = 0;
  let withCounted = 0;

  for (const row of rows) {
    const withTally = tally(row.arms.with);
    const withoutTally = tally(row.arms.without);
    const controlTally = tally(row.arms.control);
    for (const arm of ["with", "without", "control"] as const) {
      const t = arm === "with" ? withTally : arm === "without" ? withoutTally : controlTally;
      if (t.counted > 0) armRates[arm].push(t.passes / t.counted);
    }
    for (const cell of row.arms.with.cells) {
      if (cell.outcome === "excluded") continue;
      withCounted += 1;
      if (cell.skillInvoked) engaged += 1;
    }
    const difference = pairedCaseDifference(row.arms.with.byRepeat, row.arms.without.byRepeat);
    withDiffs.push({ group: row.group, difference });
    if (hasControl) {
      controlDiffs.push({
        group: row.group,
        difference: pairedCaseDifference(row.arms.control.byRepeat, row.arms.without.byRepeat),
      });
    }
    if (row.evalCase.veto === true && isVetoRegression(withTally, withoutTally)) {
      vetoRegressions.push(row.evalCase.id);
    }
    caseResults.push({
      caseId: row.evalCase.id as SkillEvalCaseResult["caseId"],
      group: row.group,
      with: withTally,
      without: withoutTally,
      control: hasControl ? controlTally : null,
      difference: difference === null ? null : round(toPoints(difference)),
    });
  }

  const groupDiffs = groupDifferences(withDiffs);
  const interval = tInterval95(groupDiffs);
  const delta = groupDiffs.length > 0 ? mean(groupDiffs) : null;
  const controlGroupDiffs = groupDifferences(controlDiffs);
  const floorFraction = hasControl
    ? bootstrapAbsMeanP95(controlGroupDiffs, input.random, input.bootstrapSamples)
    : null;
  const measuredFloor =
    floorFraction !== null ? round(toPoints(floorFraction)) : (input.priorFloorPoints ?? null);
  const controlDelta =
    controlGroupDiffs.length > 0 ? round(toPoints(mean(controlGroupDiffs))) : null;

  const rate = (values: number[]) => (values.length === 0 ? null : round(mean(values)));
  const passRate = {
    with: rate(armRates.with),
    without: rate(armRates.without),
    control: hasControl ? rate(armRates.control) : null,
  };
  const excludedRate = terminal === 0 ? 0 : round(excluded / terminal);
  const engagedRate = withCounted === 0 ? null : round(engaged / withCounted);
  const syntheticOnly =
    input.suite.length > 0 && input.suite.every((c) => c.source === "generated");

  const deltaPoints = delta === null ? null : round(toPoints(delta));
  const intervalLow = interval ? round(toPoints(interval.low)) : null;
  const intervalHigh = interval ? round(toPoints(interval.high)) : null;
  const verdict = decideSkillEvalVerdict({
    stage: input.stage,
    caseCount: input.suite.length,
    syntheticOnly,
    groups: groupDiffs.length,
    notRunCells: notRun,
    plannedCells: input.cells.length,
    delta: deltaPoints,
    intervalLow,
    intervalHigh,
    measuredFloor,
    minGainPoints: input.minGainPoints,
    withoutPassRate: passRate.without,
    engagedRate,
    excludedRate,
    vetoRegressions,
  });

  return {
    passRate,
    delta: deltaPoints,
    intervalLow,
    intervalHigh,
    groups: groupDiffs.length,
    measuredFloor,
    controlDelta,
    verdict: verdict.verdict,
    directional: verdict.directional,
    devOfSplit: input.stage === "dev" && input.suite.length >= SKILL_EVAL_MIN_CASES_FOR_SPLIT,
    bareSaturated: isBareSaturated(passRate.without),
    syntheticOnly,
    reasons: verdict.reasons.map((r) => (r.length <= 300 ? r : `${r.slice(0, 297)}...`)),
    engagedRate,
    excludedRate,
    holdoutLooks: input.holdoutLooks,
    notRunCells: notRun,
    tradeOffs: computeTradeOffs(input.cells, input.cases.length),
    // AC-07: holdout results show aggregates only.
    cases: input.stage === "holdout" ? [] : caseResults,
  };
}
