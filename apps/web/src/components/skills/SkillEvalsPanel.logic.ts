/**
 * Pure helpers for the skill sheet's Evals view (increment 1928): budget
 * maths, labels, number formatting, near-duplicate pairs and the trade-off
 * rows. No React, no I/O.
 */
import {
  type ServerProvider,
  skillEvalCallBudget,
  type SkillEvalArm,
  type SkillEvalCase,
  type SkillEvalCaseSet,
  type SkillEvalCaseSource,
  type SkillEvalCell,
  type SkillEvalCellOutcome,
  type SkillEvalFieldCheck,
  type SkillEvalRefusalReason,
  type SkillEvalRepeats,
  type SkillEvalRun,
  type SkillEvalRunStatus,
  type SkillEvalRunSummary,
  type SkillEvalScalar,
  type SkillEvalSplit,
  type SkillEvalStage,
  type SkillEvalVerdict,
} from "@specweave-studio/contracts";
import { isOpenModelRoute } from "@specweave-studio/shared/openModelPresets";
import { isPaidModelOn } from "@specweave-studio/shared/providerFallback";

/** Below this many cases there is no split and every verdict is directional (AC-06). */
export const SKILL_EVAL_MIN_CASES_FOR_SPLIT = 15;
/** Above this many planned calls the run asks a second time (AC-04). */
export const SKILL_EVAL_SECOND_CONFIRM_CALLS = 100;
/** Cases one "Draft cases with model" press may ask for. */
export const SKILL_EVAL_DRAFT_MAX = 10;
/** Near-duplicate rule the server applies to the split (AC-07). */
export const SKILL_EVAL_NEAR_DUPLICATE_JACCARD = 0.6;
const SHINGLE_SIZE = 3;

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export function splitLabel(split: SkillEvalSplit | null): string {
  return split === "dev" ? "Dev" : split === "holdout" ? "Holdout" : "No split";
}

export function sourceLabel(source: SkillEvalCaseSource): string {
  return source === "hand-written"
    ? "Hand-written"
    : source === "generated"
      ? "Generated"
      : "Production-derived";
}

export function verdictLabel(verdict: SkillEvalVerdict | null): string {
  switch (verdict) {
    case "helps":
      return "Helps";
    case "hurts":
      return "Hurts";
    case "saturated":
      return "Saturated";
    case "cannot-tell":
      return "Cannot tell";
    default:
      return "Verdict withheld";
  }
}

export function verdictSentence(verdict: SkillEvalVerdict | null): string {
  switch (verdict) {
    case "helps":
      return "The skill beats the bare model on these cases, by more than the noise.";
    case "hurts":
      return "The bare model does better without the skill, by more than the noise.";
    case "saturated":
      return "The bare model already passes 95% or more. There is no room to show a gain.";
    case "cannot-tell":
      return "The difference is inside the noise, or the interval contains zero.";
    default:
      return "There is not enough clean data for a verdict.";
  }
}

/** The server's dev reason, the fallback signal for runs saved before `devOfSplit`. */
export const DEV_RUN_REASON = "Dev runs guide your edits. Run the holdout for the verdict.";

/**
 * True for a dev run of a suite with a split. Its banner reads "Dev result"
 * with no verdict word, since only the holdout run gives the verdict. A suite
 * under 15 cases has no split and keeps its verdict word, tagged directional.
 */
export function isDevResult(
  run: Pick<SkillEvalRun, "config">,
  summary: Pick<SkillEvalRunSummary, "devOfSplit" | "reasons">,
): boolean {
  if (run.config.stage !== "dev") return false;
  return summary.devOfSplit ?? summary.reasons.includes(DEV_RUN_REASON);
}

const VERDICT_WORDS = /\b(helps|hurts|saturated|cannot tell)\b/i;

/**
 * Reasons shown under "Dev result". The line above already points to the
 * holdout, so the dev reason, any reason that names a verdict and any that
 * asks for a holdout run are left out. Case IDs can contain those words.
 */
export function devResultReasons(reasons: ReadonlyArray<string>): ReadonlyArray<string> {
  return reasons.filter(
    (reason) =>
      reason.startsWith("The skill fails must-pass cases: ") ||
      (reason !== DEV_RUN_REASON && !VERDICT_WORDS.test(reason) && !/holdout/i.test(reason)),
  );
}

/**
 * Notes under "Dev result": the reasons left by `devResultReasons`, plus the
 * saturation fact. A dev run has no verdict, so the server sends that fact
 * as `bareSaturated` instead of a Saturated verdict.
 */
export function devResultNotes(
  summary: Pick<SkillEvalRunSummary, "reasons" | "bareSaturated" | "passRate">,
): ReadonlyArray<string> {
  const notes = devResultReasons(summary.reasons);
  if (!summary.bareSaturated || notes.some((note) => note.startsWith("The bare model"))) {
    return notes;
  }
  return [
    ...notes,
    `The bare model already passes ${formatRate(summary.passRate.without)} of cases.`,
  ];
}

/** The plain line under "Dev result": the difference, its interval and what to do next. */
export function devResultSentence(
  summary: Pick<SkillEvalRunSummary, "delta" | "intervalLow" | "intervalHigh">,
): string {
  const next = "This is a directional result. Run the holdout for the verdict.";
  if (summary.delta === null) return `There is no difference to show on dev yet. ${next}`;
  const interval =
    summary.intervalLow === null || summary.intervalHigh === null
      ? ""
      : ` (${formatInterval(summary.intervalLow, summary.intervalHigh)})`;
  return `With the skill: ${formatPoints(summary.delta)} on dev${interval}. ${next}`;
}

export function armLabel(arm: SkillEvalArm): string {
  return arm === "with" ? "With skill" : arm === "without" ? "Without skill" : "Control";
}

export function outcomeLabel(outcome: SkillEvalCellOutcome): string {
  switch (outcome) {
    case "pass":
      return "Pass";
    case "fail":
      return "Fail";
    case "timeout":
      return "Timeout";
    case "truncated":
      return "Truncated";
    case "refusal":
      return "Refusal";
    case "excluded":
      return "Excluded";
    case "not-run":
      return "Not run";
    case "pending":
      return "Waiting";
    case "running":
      return "Running";
  }
}

export function runStatusLabel(status: SkillEvalRunStatus): string {
  switch (status) {
    case "running":
      return "Running";
    case "completed":
      return "Finished";
    case "cancelled":
      return "Cancelled";
    case "stopped-usage-limit":
      return "Stopped: usage limit reached";
    case "stopped-budget":
      return "Stopped: call budget used up";
    case "refused":
      return "Refused";
    case "failed":
      return "Failed";
    default:
      // A status this build does not know yet still reads as a stop.
      return "Stopped before the end";
  }
}

/** Cells that never ran because the run stopped first. */
export function notRunCount(run: Pick<SkillEvalRun, "cells" | "summary">): number {
  const counted = run.cells.filter((cell) => cell.outcome === "not-run").length;
  return Math.max(counted, run.summary?.notRunCells ?? 0);
}

/**
 * Why a finished run is not a clean completion, or null when it ran to the
 * end (or is still running). A run that reports "completed" with cells left
 * over stopped on its call budget.
 */
export function runStopLabel(
  run: Pick<SkillEvalRun, "status" | "cells" | "summary">,
): string | null {
  if (run.status === "running") return null;
  if (run.status === "completed")
    return notRunCount(run) > 0 ? "Stopped: call budget used up" : null;
  return runStatusLabel(run.status);
}

/** A plain sentence for each refusal reason; the server's detail is shown verbatim beside it. */
export function refusalLabel(reason: SkillEvalRefusalReason): string {
  switch (reason) {
    case "no_cases":
      return "There are no cases to run.";
    case "unverified_cases":
      return "Some cases are unverified.";
    case "digest_mismatch":
      return "The cases changed since you reviewed them.";
    case "split_not_frozen":
      return "The split is not frozen yet.";
    case "near_duplicate_split":
      return "A dev case and a holdout case are near duplicates.";
    case "substring_grader":
      return "Substring checks are not allowed.";
    case "not_acknowledged":
      return "Confirm that you read every case.";
    case "budget_over_cap":
      return "The run needs more calls than the limit.";
    case "run_in_progress":
      return "Another run of this skill is in progress.";
    case "provider_unavailable":
      return "The provider cannot run evals now.";
    case "per_token_source":
      return "This provider bills per token. Evals run on a Claude subscription only.";
    case "init_missing":
      return "The model did not report its setup.";
    case "skill_leaked":
      return "The skill reached the without-skill arm.";
    case "skill_not_listed":
      return "The skill was not offered to the with-skill arm.";
    case "extra_skill_loaded":
      return "Another skill was loaded into an arm.";
    case "arm_mismatch":
      return "The two arms did not get the same model and tools.";
    case "symlink_in_skill":
      return "The skill folder contains a link.";
    case "invalid_grader":
      return "A grader setting is malformed.";
    case "no_dev_floor":
      return "Finish a dev run on these cases first.";
    case "read_outside_arm":
      return "An arm read a file outside its folder.";
    default:
      return "The run was stopped by a check.";
  }
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** A fraction from 0 to 1 as a whole percentage. */
export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return "n/a";
  return `${Math.round(rate * 100)}%`;
}

const trimDecimal = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
};

/** Percentage points with a sign: "+12.5 points", "-3 points", "0 points". */
export function formatPoints(points: number | null | undefined, signed = true): string {
  if (points === null || points === undefined || !Number.isFinite(points)) return "n/a";
  const text = trimDecimal(Math.abs(points));
  const sign = !signed || text === "0" ? "" : points > 0 ? "+" : "-";
  return `${sign}${text} ${text === "1" ? "point" : "points"}`;
}

export function formatInterval(low: number | null, high: number | null): string {
  if (low === null || high === null) return "no interval";
  const fmt = (value: number) => {
    const text = trimDecimal(Math.abs(value));
    return `${text === "0" ? "" : value > 0 ? "+" : "-"}${text}`;
  };
  return `95% interval ${fmt(low)} to ${fmt(high)}`;
}

export function formatRatio(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "n/a";
  return `${(Math.round(ratio * 100) / 100).toFixed(2)}x`;
}

const roundTenth = (value: number) => Math.round(value * 10) / 10;

/** `text` of a magnitude with "+" or "-" from `value`; zero has no sign. */
const signed = (text: string, value: number) => {
  const bare = text.replace(/^-/, "");
  return value > 0 ? `+${bare}` : value < 0 ? `-${bare}` : bare;
};

export function formatCount(value: number): string {
  return String(Math.round(value));
}

export function formatSeconds(value: number): string {
  return `${trimDecimal(value)} s`;
}

export function timesLabel(count: number): string {
  return count === 1 ? "1 time" : `${count} times`;
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

/** True when no case was written or redacted by a person (AC-02). */
export function isSyntheticOnly(cases: ReadonlyArray<Pick<SkillEvalCase, "source">>): boolean {
  return cases.length > 0 && cases.every((c) => c.source === "generated");
}

export function unverifiedCount(cases: ReadonlyArray<Pick<SkillEvalCase, "verified">>): number {
  return cases.filter((c) => !c.verified).length;
}

/**
 * A free case id. It follows the suite's own pattern when one exists: the
 * prefix most ids share before a trailing number, with the same zero padding
 * (`bcl-03` gives `bcl-31`). Otherwise `case-7`.
 */
export function nextCaseId(cases: ReadonlyArray<Pick<SkillEvalCase, "id">>): string {
  const taken = new Set(cases.map((c) => c.id));
  // A valid case ID can contain more digits than a Number can increment exactly.
  type Pattern = { count: number; width: number; max: bigint };
  const patterns = new Map<string, Pattern>();
  for (const c of cases) {
    const match = /^(.*?)(\d+)$/.exec(c.id);
    if (!match) continue;
    const prefix = match[1] ?? "";
    const digits = match[2] ?? "";
    const value = BigInt(digits);
    const entry = patterns.get(prefix) ?? { count: 0, width: 0, max: 0n };
    patterns.set(prefix, {
      count: entry.count + 1,
      width: Math.max(entry.width, digits.startsWith("0") ? digits.length : 0),
      max: value > entry.max ? value : entry.max,
    });
  }
  let best: [string, Pattern] | undefined;
  for (const entry of patterns) if (!best || entry[1].count > best[1].count) best = entry;
  if (best && best[0].length > 0) {
    const [prefix, { width, max }] = best;
    const id = prefix + String(max + 1n).padStart(width, "0");
    if (CASE_ID_PATTERN.test(id)) return id;
  }
  let index = cases.length + 1;
  while (taken.has(`case-${index}`)) index += 1;
  return `case-${index}`;
}

/** Same rule as the server's case id: safe as a file name and a JSON key. */
export const CASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Why a typed case id cannot be used, or null. */
export function caseIdProblem(
  id: string,
  cases: ReadonlyArray<Pick<SkillEvalCase, "id">>,
): string | null {
  if (!CASE_ID_PATTERN.test(id))
    return "Use letters, digits, dots, dashes or underscores for the id, starting with a letter or digit.";
  if (cases.some((c) => c.id === id)) return `Another case already has the id ${id}.`;
  return null;
}

/**
 * The evals file's path inside the project, for display: relative to the
 * project folder when it is known, else from the `.claude` folder, else from
 * the skill folder's name. A home path is never shown.
 */
export function evalsPathLabel(targetPath: string, projectFolder?: string | undefined): string {
  const target = targetPath.replace(/\\/g, "/");
  const folder = projectFolder?.replace(/\\/g, "/").replace(/\/+$/, "");
  if (folder && target.startsWith(`${folder}/`)) return target.slice(folder.length + 1);
  const parts = target.split("/").filter((part) => part.length > 0);
  const claude = parts.lastIndexOf(".claude");
  if (claude >= 0) return parts.slice(claude).join("/");
  return parts.slice(Math.max(0, parts.length - 3)).join("/");
}

function parseScalar(text: string): SkillEvalScalar {
  const trimmed = text.trim();
  if (trimmed === "null") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Fall through to the raw text.
    }
  }
  return trimmed;
}

/** Field checks typed one per line as `path = value`. */
export function parseFieldChecks(
  text: string,
): { readonly checks: ReadonlyArray<SkillEvalFieldCheck> } | { readonly error: string } {
  const checks: SkillEvalFieldCheck[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (const [index, line] of lines.entries()) {
    const at = line.indexOf("=");
    if (at <= 0) return { error: `Line ${index + 1} needs the form path = value.` };
    const path = line.slice(0, at).trim();
    if (path.length === 0 || path.length > 200)
      return { error: `Line ${index + 1} has no field path.` };
    checks.push({ path, equals: parseScalar(line.slice(at + 1)) });
  }
  if (checks.length === 0) return { error: "Add at least one field check." };
  if (checks.length > 50) return { error: "Use at most 50 field checks." };
  return { checks };
}

export function formatFieldChecks(checks: ReadonlyArray<SkillEvalFieldCheck>): string {
  return checks
    .map(
      (check) =>
        `${check.path} = ${typeof check.equals === "string" ? check.equals : JSON.stringify(check.equals)}`,
    )
    .join("\n");
}

/** Stable text for comparing the working cases with the stored ones. */
export function casesKey(cases: ReadonlyArray<SkillEvalCase>): string {
  return JSON.stringify(cases);
}

// ---------------------------------------------------------------------------
// Near duplicates across the split (mirrors the server rule, AC-07)
// ---------------------------------------------------------------------------

export function normaliseCaseText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("und")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function shingles(text: string): ReadonlySet<string> {
  const tokens = normaliseCaseText(text)
    .split(" ")
    .filter((token) => token.length > 0);
  const result = new Set<string>();
  if (tokens.length === 0) return result;
  if (tokens.length < SHINGLE_SIZE) {
    result.add(tokens.join(" "));
    return result;
  }
  for (let index = 0; index + SHINGLE_SIZE <= tokens.length; index += 1)
    result.add(tokens.slice(index, index + SHINGLE_SIZE).join(" "));
  return result;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export interface NearDuplicatePair {
  readonly dev: Pick<SkillEvalCase, "id" | "prompt">;
  readonly holdout: Pick<SkillEvalCase, "id" | "prompt">;
  readonly identical: boolean;
  readonly similarity: number;
}

export function nearDuplicatePairs(
  cases: ReadonlyArray<Pick<SkillEvalCase, "id" | "prompt" | "split">>,
): ReadonlyArray<NearDuplicatePair> {
  const prepare = (c: Pick<SkillEvalCase, "id" | "prompt">) => ({
    c,
    normalised: normaliseCaseText(c.prompt),
    shingles: shingles(c.prompt),
  });
  const dev = cases.filter((c) => c.split === "dev").map(prepare);
  const holdout = cases.filter((c) => c.split === "holdout").map(prepare);
  const pairs: NearDuplicatePair[] = [];
  for (const a of dev)
    for (const b of holdout) {
      const identical = a.normalised === b.normalised;
      const similarity = identical ? 1 : jaccard(a.shingles, b.shingles);
      if (identical || similarity >= SKILL_EVAL_NEAR_DUPLICATE_JACCARD)
        pairs.push({
          dev: { id: a.c.id, prompt: a.c.prompt },
          holdout: { id: b.c.id, prompt: b.c.prompt },
          identical,
          similarity,
        });
    }
  return pairs.sort((x, y) => y.similarity - x.similarity);
}

// ---------------------------------------------------------------------------
// Budget and run gates
// ---------------------------------------------------------------------------

export interface SkillEvalBudgetPlan {
  /** The calls the run makes, or its most when `upperBound`. */
  readonly calls: number;
  /** The cases the run uses, or its most when `upperBound`. */
  readonly cases: number;
  /** The fewest cases the run may use; equals `cases` when the count is exact. */
  readonly minCases: number;
  /** Every case of the suite, split or not. */
  readonly totalCases: number;
  readonly arms: 2 | 3;
  /** True when the split is not drawn yet and the dev run may use fewer cases. */
  readonly upperBound: boolean;
  /** True when the dev run draws the split as it starts. */
  readonly drawsSplit: boolean;
  readonly line: string;
}

/** Holdout share of groups the server draws (`SKILL_EVAL_HOLDOUT_SHARE`). */
const HOLDOUT_SHARE = 0.4;

/** The group a case is split with: its group, else its own id (as the server keys it). */
export function caseGroupKey(evalCase: Pick<SkillEvalCase, "id" | "group">): string {
  const group = evalCase.group?.trim();
  return group && group.length > 0 ? group : evalCase.id;
}

/**
 * Cases a stage runs: every case below 15, else the cases on that side of the
 * split. A dev run with any unsided case draws the whole split as it starts:
 * `round(0.4 x groups)` groups go to holdout, at least one group stays in dev.
 * When every group has the same size the dev count is exact; otherwise it
 * lies between the two extremes and `upperBound` is set.
 */
export function stageCaseCount(
  cases: ReadonlyArray<Pick<SkillEvalCase, "id" | "group" | "split">>,
  stage: SkillEvalStage,
): {
  readonly count: number;
  readonly minCount: number;
  readonly upperBound: boolean;
  readonly drawsSplit: boolean;
} {
  if (cases.length < SKILL_EVAL_MIN_CASES_FOR_SPLIT)
    return { count: cases.length, minCount: cases.length, upperBound: false, drawsSplit: false };
  const unsplit = cases.some((c) => c.split === null);
  if (!unsplit || stage !== "dev") {
    const onSide = cases.filter((c) => c.split === stage).length;
    return { count: onSide, minCount: onSide, upperBound: false, drawsSplit: false };
  }
  const sizes = new Map<string, number>();
  for (const c of cases) sizes.set(caseGroupKey(c), (sizes.get(caseGroupKey(c)) ?? 0) + 1);
  const ascending = [...sizes.values()].sort((a, b) => a - b);
  const groups = ascending.length;
  const target = Math.min(groups - 1, Math.max(1, Math.round(groups * HOLDOUT_SHARE)));
  const sum = (list: ReadonlyArray<number>) => list.reduce((total, size) => total + size, 0);
  const most = cases.length - sum(ascending.slice(0, target));
  const fewest = cases.length - sum(ascending.slice(groups - target));
  return { count: most, minCount: fewest, upperBound: most !== fewest, drawsSplit: true };
}

/** "45 calls: 5 cases x 3 repeats x 3 arms, on your Claude subscription" (AC-04). */
export function budgetPlan(
  cases: ReadonlyArray<Pick<SkillEvalCase, "id" | "group" | "split">>,
  repeats: SkillEvalRepeats,
  stage: SkillEvalStage,
): SkillEvalBudgetPlan {
  const { count, minCount, upperBound, drawsSplit } = stageCaseCount(cases, stage);
  const calls = skillEvalCallBudget(count, repeats, stage);
  const arms = stage === "dev" ? 3 : 2;
  const line = `${upperBound ? "Up to " : ""}${calls} ${calls === 1 ? "call" : "calls"}: ${count} ${count === 1 ? "case" : "cases"} x ${repeats} repeats x ${arms} arms, on your Claude subscription`;
  return {
    calls,
    cases: count,
    minCases: minCount,
    totalCases: cases.length,
    arms,
    upperBound,
    drawsSplit,
    line,
  };
}

/** The note under the budget line when the dev run draws the split, else null. */
export function splitDrawNote(plan: SkillEvalBudgetPlan): string | null {
  if (!plan.drawsSplit) return null;
  const range = plan.upperBound ? `${plan.minCases} to ${plan.cases}` : String(plan.cases);
  return `The split is drawn when the run starts. Dev gets ${range} of the ${plan.totalCases} cases.`;
}

/**
 * A dev run that completed with every cell run and measured a floor: the only
 * dev run the holdout gate and the repeats hint trust.
 */
export function isCleanDevRun(
  run: Pick<SkillEvalRun, "config" | "status" | "cells" | "summary">,
): boolean {
  return (
    run.config.stage === "dev" &&
    run.status === "completed" &&
    runStopLabel(run) === null &&
    run.summary !== null &&
    run.summary.measuredFloor !== null
  );
}

/** The floor of the newest clean dev run on `digest`, or null. Runs are newest first. */
export function latestDevFloor(
  runs: ReadonlyArray<SkillEvalRun>,
  digest: string | undefined,
): number | null {
  const run = runs.find(
    (candidate) => candidate.caseSetDigest === digest && isCleanDevRun(candidate),
  );
  return run?.summary?.measuredFloor ?? null;
}

export interface HoldoutGate {
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly looks: number;
  /** Holdout looks on earlier versions of these cases, before they changed. */
  readonly earlierLooks: number;
}

/** Holdout opens once the split is frozen and a dev run on the same digest finished (AC-07). */
export function holdoutGate(
  caseSet: Pick<SkillEvalCaseSet, "frozenSplit" | "digest" | "cases" | "earlierHoldoutLooks">,
  runs: ReadonlyArray<SkillEvalRun>,
): HoldoutGate {
  const sameDigest = runs.filter((run) => run.caseSetDigest === caseSet.digest);
  const looks = sameDigest.reduce((max, run) => Math.max(max, run.summary?.holdoutLooks ?? 0), 0);
  const earlierLooks = caseSet.earlierHoldoutLooks ?? 0;
  if (caseSet.cases.length < SKILL_EVAL_MIN_CASES_FOR_SPLIT)
    return {
      enabled: false,
      reason: `Holdout needs at least ${SKILL_EVAL_MIN_CASES_FOR_SPLIT} cases.`,
      looks,
      earlierLooks,
    };
  if (!caseSet.frozenSplit)
    return {
      enabled: false,
      reason: "Run dev first to draw and freeze the split.",
      looks,
      earlierLooks,
    };
  const devDone = sameDigest.some(isCleanDevRun);
  if (!devDone)
    return {
      enabled: false,
      reason: "Finish a dev run on these cases first. Its noise floor is reused on holdout.",
      looks,
      earlierLooks,
    };
  return { enabled: true, reason: null, looks, earlierLooks };
}

/** The first reason Start is disabled, or null. */
export function startBlocker(input: {
  readonly cases: ReadonlyArray<SkillEvalCase>;
  /** The stored cases, to tell unsaved drafts from saved ones. */
  readonly saved?: ReadonlyArray<SkillEvalCase>;
  readonly unsaved: boolean;
  readonly acknowledged: boolean;
  readonly canOperate: boolean;
  readonly hasModel: boolean;
  readonly running: boolean;
  readonly holdout: HoldoutGate;
  readonly stage: SkillEvalStage;
}): string | null {
  if (!input.canOperate) return "You do not have permission to run agents on this machine.";
  if (input.running) return "A run of this skill is in progress.";
  if (input.cases.length === 0) return "Add at least one case.";
  if (input.unsaved) {
    const saved = new Map((input.saved ?? []).map((c) => [c.id, casesKey([c])]));
    const unreviewed = input.cases.some((c) => !c.verified && saved.get(c.id) !== casesKey([c]));
    return unreviewed
      ? "Review the drafted cases, then save."
      : "Save the cases first. A run uses the saved cases.";
  }
  const unverified = unverifiedCount(input.cases);
  if (unverified > 0)
    return `${unverified === 1 ? "1 case is" : `${unverified} cases are`} unverified. Approve or edit each one.`;
  if (input.stage === "holdout" && !input.holdout.enabled)
    return input.holdout.reason ?? "Holdout is not available.";
  if (!input.hasModel) return "Choose a Claude model to run with.";
  if (!input.acknowledged) return "Tick the box to confirm you read every case.";
  return null;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export const FAIL_COLUMNS = ["timeout", "truncated", "refusal", "excluded"] as const;
export type FailColumn = (typeof FAIL_COLUMNS)[number];

export function failColumnLabel(column: FailColumn): string {
  return column === "timeout"
    ? "Timeout"
    : column === "truncated"
      ? "Truncated"
      : column === "refusal"
        ? "Refusal"
        : "Excluded";
}

export type FailCounts = Readonly<Record<FailColumn, number>>;

export function failCounts(cells: ReadonlyArray<Pick<SkillEvalCell, "outcome">>): FailCounts {
  const counts = { timeout: 0, truncated: 0, refusal: 0, excluded: 0 };
  for (const cell of cells) if (cell.outcome in counts) counts[cell.outcome as FailColumn] += 1;
  return counts;
}

export interface RunProgress {
  /** Calls that finished, graded or excluded. */
  readonly done: number;
  readonly total: number;
  readonly running: number;
  /** Calls the run stopped before making. */
  readonly notRun: number;
}

export function runProgress(cells: ReadonlyArray<Pick<SkillEvalCell, "outcome">>): RunProgress {
  let done = 0;
  let running = 0;
  let notRun = 0;
  for (const cell of cells) {
    if (cell.outcome === "running") running += 1;
    else if (cell.outcome === "not-run") notRun += 1;
    else if (cell.outcome !== "pending") done += 1;
  }
  return { done, total: cells.length, running, notRun };
}

/**
 * Progress of a run as the client sees it. A holdout run sends only the cells
 * that tell no outcome (unfinished while live, not-run once stopped), so the
 * total comes from the planned calls and the rest are finished calls. A
 * holdout run that stopped or failed may arrive with no cells at all (one the
 * server lost on a restart), so its finished calls never exceed the calls it
 * actually made (`budget.used`).
 */
export function runCallProgress(
  run: Pick<SkillEvalRun, "status" | "cells" | "budget" | "config" | "summary">,
): RunProgress {
  const counted = runProgress(run.cells);
  const notRun = notRunCount(run);
  if (run.config.stage !== "holdout") return { ...counted, notRun };
  const total = Math.max(run.budget.planned, run.cells.length);
  const pending = run.cells.filter((cell) => cell.outcome === "pending").length;
  const left = Math.max(0, total - counted.running - pending - notRun);
  const done = runStopLabel(run) === null ? left : Math.min(left, run.budget.used);
  return { done, total, running: counted.running, notRun };
}

export interface ProgressRow {
  readonly caseId: string;
  readonly arms: ReadonlyArray<{
    readonly arm: SkillEvalArm;
    readonly cells: ReadonlyArray<SkillEvalCell>;
  }>;
}

/** Cells per case, then arm, then repeat, for the live grid. Dev runs only. */
export function progressRows(cells: ReadonlyArray<SkillEvalCell>): ReadonlyArray<ProgressRow> {
  const order: SkillEvalArm[] = ["with", "without", "control"];
  const byCase = new Map<string, SkillEvalCell[]>();
  for (const cell of cells) {
    const list = byCase.get(cell.caseId) ?? [];
    list.push(cell);
    byCase.set(cell.caseId, list);
  }
  return [...byCase.entries()].map(([caseId, list]) => ({
    caseId,
    arms: order
      .map((arm) => ({
        arm,
        cells: list.filter((cell) => cell.arm === arm).sort((a, b) => a.repeat - b.repeat),
      }))
      .filter((entry) => entry.cells.length > 0),
  }));
}

export function tallyText(
  tally: { readonly passes: number; readonly counted: number } | null,
): string {
  return tally === null ? "n/a" : `${tally.passes} of ${tally.counted}`;
}

export interface TradeOffRow {
  readonly key: "pass" | "tokens" | "seconds" | "engaged";
  readonly label: string;
  readonly target: boolean;
  readonly with: string;
  readonly without: string;
  readonly difference: string;
  readonly ratio: string;
  /** The difference sits inside the measured floor. */
  readonly insideNoise: boolean;
}

/**
 * Trade-off rows (AC-08). The measured floor is a pass-rate measure, so only
 * the pass-rate difference can be judged inside or outside the noise.
 */
export function tradeOffRows(summary: SkillEvalRunSummary): ReadonlyArray<TradeOffRow> {
  const rows: TradeOffRow[] = [];
  const withRate = summary.passRate.with;
  const withoutRate = summary.passRate.without;
  const floor = summary.measuredFloor;
  rows.push({
    key: "pass",
    label: "Pass rate",
    target: true,
    with: formatRate(withRate),
    without: formatRate(withoutRate),
    difference: formatPoints(summary.delta),
    ratio:
      withRate !== null && withoutRate !== null && withoutRate > 0
        ? formatRatio(withRate / withoutRate)
        : "n/a",
    insideNoise: summary.delta !== null && floor !== null && Math.abs(summary.delta) <= floor,
  });
  // The means are per call (one case, one repeat). Each difference is taken
  // from the two values as shown, so the row adds up.
  const trade = summary.tradeOffs;
  if (trade) {
    const tokensWith = Math.round(trade.with.outputTokensPerCase);
    const tokensWithout = Math.round(trade.without.outputTokensPerCase);
    rows.push({
      key: "tokens",
      label: "Output tokens per call",
      target: false,
      with: formatCount(tokensWith),
      without: formatCount(tokensWithout),
      difference: signed(formatCount(tokensWith - tokensWithout), tokensWith - tokensWithout),
      ratio: formatRatio(trade.outputTokensRatio),
      insideNoise: false,
    });
    const secondsWith = roundTenth(trade.with.secondsPerCase);
    const secondsWithout = roundTenth(trade.without.secondsPerCase);
    const secondsDiff = roundTenth(secondsWith - secondsWithout);
    rows.push({
      key: "seconds",
      label: "Seconds per call",
      target: false,
      with: formatSeconds(secondsWith),
      without: formatSeconds(secondsWithout),
      difference: signed(formatSeconds(Math.abs(secondsDiff)), secondsDiff),
      ratio: formatRatio(trade.secondsRatio),
      insideNoise: false,
    });
  }
  rows.push({
    key: "engaged",
    label: "Skill engaged",
    target: false,
    with: formatRate(summary.engagedRate),
    without: "n/a",
    difference: "n/a",
    ratio: "n/a",
    insideNoise: false,
  });
  return rows;
}

export interface IntervalPlotGeometry {
  readonly min: number;
  readonly max: number;
  readonly x: (points: number) => number;
}

/** A symmetric domain that fits the interval, the floor and zero, in points. */
export function intervalPlotGeometry(
  summary: Pick<SkillEvalRunSummary, "delta" | "intervalLow" | "intervalHigh" | "measuredFloor">,
  width: number,
  padding = 12,
): IntervalPlotGeometry {
  const values = [summary.delta, summary.intervalLow, summary.intervalHigh, summary.measuredFloor]
    .filter((value): value is number => value !== null && Number.isFinite(value))
    .map((value) => Math.abs(value));
  const reach = Math.min(100, Math.max(10, ...values) * 1.15);
  const span = width - padding * 2;
  return {
    min: -reach,
    max: reach,
    x: (points) =>
      padding + ((Math.max(-reach, Math.min(reach, points)) + reach) / (2 * reach)) * span,
  };
}

/** Narrowest interval the plot draws, in pixels, so a zero-width interval stays visible. */
export const INTERVAL_MIN_WIDTH = 8;

/**
 * Where the interval's whiskers go. An interval narrower than `minWidth`
 * pixels is widened around its middle, kept inside the axis.
 */
export function intervalMarks(
  plot: IntervalPlotGeometry,
  low: number,
  high: number,
  minWidth = INTERVAL_MIN_WIDTH,
): { readonly x1: number; readonly x2: number } {
  let x1 = plot.x(Math.min(low, high));
  let x2 = plot.x(Math.max(low, high));
  if (x2 - x1 >= minWidth) return { x1, x2 };
  const start = plot.x(plot.min);
  const end = plot.x(plot.max);
  const middle = Math.max(start + minWidth / 2, Math.min(end - minWidth / 2, (x1 + x2) / 2));
  x1 = middle - minWidth / 2;
  x2 = middle + minWidth / 2;
  return { x1, x2 };
}

/** A run's start as "December 18 at 08:17", in the viewer's time zone. */
export function runStartLabel(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, {
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

/** Which edges of a scrolled table hide columns, for the edge fades. */
export function scrollEdges(box: {
  readonly scrollLeft: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}): { readonly start: boolean; readonly end: boolean } {
  // Right to left layouts report a negative scrollLeft.
  const offset = Math.abs(box.scrollLeft);
  const hidden = box.scrollWidth - box.clientWidth;
  return { start: hidden > 1 && offset > 1, end: hidden > 1 && offset < hidden - 1 };
}

/** Runs of this skill, newest first, with live snapshots replacing stored ones. */
export function mergeLiveRuns(
  stored: ReadonlyArray<SkillEvalRun>,
  live: ReadonlyMap<string, SkillEvalRun>,
): ReadonlyArray<SkillEvalRun> {
  const byId = new Map<string, SkillEvalRun>();
  for (const run of stored) byId.set(run.runId, run);
  for (const run of live.values()) byId.set(run.runId, run);
  return [...byId.values()].sort((a, b) =>
    a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0,
  );
}

/**
 * The instances the "Run with" picker offers: enabled, ready Claude instances
 * on a Claude subscription, each with only the models not billed per token.
 * The rule is the one the server applies (`isPaidModelOn`, open-model routes
 * refused, a Vertex target refused), so the picker never offers a choice the
 * server would refuse.
 */
export function evalRunAgents<
  Entry extends {
    readonly driverKind: string;
    readonly enabled: boolean;
    readonly installed: boolean;
    readonly isAvailable: boolean;
    readonly snapshot: ServerProvider;
    readonly models: ReadonlyArray<{ readonly slug: string }>;
  },
>(entries: Iterable<Entry>): Entry[] {
  const eligible: Entry[] = [];
  for (const entry of entries) {
    if (entry.driverKind !== "claudeAgent" || !entry.enabled) continue;
    if (!entry.installed || !entry.isAvailable) continue;
    if (isOpenModelRoute(entry.snapshot)) continue;
    if (entry.snapshot.auth.vertexTarget !== undefined) continue;
    const models = entry.models.filter((model) => !isPaidModelOn(entry.snapshot, model.slug));
    if (models.length === 0) continue;
    eligible.push(models.length === entry.models.length ? entry : { ...entry, models });
  }
  return eligible;
}

/**
 * Whether a run belongs to the skill the panel shows. The worktree is not
 * compared: the server keeps one set of runs per skill across a project's
 * worktrees, so a run started from another worktree is listed here too.
 */
export function sameSkill(
  a: {
    readonly projectId: string;
    readonly skill: string;
    readonly cwd?: string | undefined;
    readonly userLevel?: boolean | undefined;
  },
  b: {
    readonly projectId: string;
    readonly skill: string;
    readonly cwd?: string | undefined;
    readonly userLevel?: boolean | undefined;
  },
): boolean {
  return (
    a.projectId === b.projectId &&
    a.skill === b.skill &&
    (a.userLevel ?? false) === (b.userLevel ?? false)
  );
}
