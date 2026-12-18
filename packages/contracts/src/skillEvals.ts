import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProjectSkillName } from "./projectSkills.ts";

/**
 * Skill evals: does a skill beat the bare model on a fixed set of cases.
 *
 * Units used throughout: pass rates and other rates are fractions from 0 to 1;
 * differences (delta, interval bounds, measured floor, control delta, smallest
 * gain) are percentage points from -100 to 100.
 */

const boundedText = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/** A rate as a fraction from 0 to 1. */
export const SkillEvalRate = Schema.Number.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(1),
);
/** A difference in percentage points. */
export const SkillEvalPoints = Schema.Number.check(
  Schema.isGreaterThanOrEqualTo(-100),
  Schema.isLessThanOrEqualTo(100),
);
/** A finite non-negative measurement such as tokens or seconds. */
const NonNegativeNumber = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0));

// ---------------------------------------------------------------------------
// Skill reference
// ---------------------------------------------------------------------------

/** Identifies a skill the same way the Skills view does (see `projectSkills.ts`). */
export const SkillEvalSkillRef = Schema.Struct({
  projectId: ProjectId,
  /** The project root or one of its thread worktrees. */
  cwd: Schema.optional(TrimmedNonEmptyString),
  threadId: Schema.optional(ThreadId),
  /** A row of the machine-wide, user-level view. */
  userLevel: Schema.optional(Schema.Boolean),
  /** The row's name in the Skills view. */
  skill: ProjectSkillName,
});
export type SkillEvalSkillRef = typeof SkillEvalSkillRef.Type;

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

/** A case id: safe as a file name and a JSON key. */
export const SkillEvalCaseId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
);
export type SkillEvalCaseId = typeof SkillEvalCaseId.Type;

export const SkillEvalGrader = Schema.Literals(["exact", "structured"]);
export type SkillEvalGrader = typeof SkillEvalGrader.Type;

export const SkillEvalSplit = Schema.Literals(["dev", "holdout"]);
export type SkillEvalSplit = typeof SkillEvalSplit.Type;

/** `production-derived`: a real request a person redacted and typed in. */
export const SkillEvalCaseSource = Schema.Literals([
  "hand-written",
  "generated",
  "production-derived",
]);
export type SkillEvalCaseSource = typeof SkillEvalCaseSource.Type;

/** A JSON scalar a structured check compares against. */
export const SkillEvalScalar = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
]);
export type SkillEvalScalar = typeof SkillEvalScalar.Type;

/** One structured field check: the value at `path` (dot and [index] syntax) must equal `equals`. */
export const SkillEvalFieldCheck = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  equals: SkillEvalScalar,
});
export type SkillEvalFieldCheck = typeof SkillEvalFieldCheck.Type;

/** One eval case. Substring checks do not exist on purpose (AC-07). */
export const SkillEvalCase = Schema.Struct({
  id: SkillEvalCaseId,
  /** Optional short label, carried over from vskill `name`. */
  name: Schema.optional(boundedText(200)),
  prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  /** The exact expected answer; for `structured` a JSON text kept for reading. */
  expected: boundedText(20_000),
  grader: SkillEvalGrader,
  /** Field checks for the `structured` grader; at least one when grader is `structured`. */
  checks: Schema.Array(SkillEvalFieldCheck).check(Schema.isMaxLength(50)),
  /** Null until the split is drawn. */
  split: Schema.NullOr(SkillEvalSplit),
  source: SkillEvalCaseSource,
  /** Seed root: a seed and its variants share a group and stay on one side of the split. */
  group: Schema.optional(boundedText(100)),
  /** Strata for the split. */
  tags: Schema.Array(boundedText(60)).check(Schema.isMaxLength(20)),
  /** The model id that drafted the case, when generated. */
  draftedBy: Schema.optional(TrimmedNonEmptyString),
  /** False until a person edits or approves the expected answer; a run is refused while any is false. */
  verified: Schema.Boolean,
  /** A must-pass case: failing it with the skill blocks a Helps verdict. */
  veto: Schema.optional(Schema.Boolean),
}).check(
  Schema.makeFilter((value) => value.grader !== "structured" || value.checks.length > 0, {
    expected: "a structured case with at least one field check",
  }),
);
export type SkillEvalCase = typeof SkillEvalCase.Type;

export const SkillEvalCaseStorage = Schema.Literals(["skill-folder", "app-data"]);
export type SkillEvalCaseStorage = typeof SkillEvalCaseStorage.Type;

/** The cases of one skill as stored, with the digest that freezes the split. */
export const SkillEvalCaseSet = Schema.Struct({
  skill: SkillEvalSkillRef,
  cases: Schema.Array(SkillEvalCase).check(Schema.isMaxLength(500)),
  /** Digest of the case set; holdout looks are counted per digest. */
  digest: boundedText(128),
  /** True once the split is drawn and frozen by `digest`. */
  frozenSplit: Schema.Boolean,
  /** `skill-folder`: `evals/evals.json` in the project; `app-data`: the app's state folder. */
  storage: SkillEvalCaseStorage,
  /** True only for a skill inside the project folder. */
  savable: Schema.Boolean,
  /** Absolute path of `evals/evals.json` when savable, else null. */
  targetPath: Schema.NullOr(TrimmedNonEmptyString),
  /**
   * Holdout looks on earlier versions of this case set, before cases changed
   * after a freeze. Absent when there are none.
   */
  earlierHoldoutLooks: Schema.optional(NonNegativeInt),
}).check(
  Schema.makeFilter((value) => value.savable === (value.targetPath !== null), {
    expected: "a target path exactly when the case set is savable",
  }),
);
export type SkillEvalCaseSet = typeof SkillEvalCaseSet.Type;

// ---------------------------------------------------------------------------
// Run configuration and budget
// ---------------------------------------------------------------------------

export const SkillEvalRepeats = Schema.Literals([3, 5]);
export type SkillEvalRepeats = typeof SkillEvalRepeats.Type;

export const SkillEvalStage = Schema.Literals(["dev", "holdout"]);
export type SkillEvalStage = typeof SkillEvalStage.Type;

/** Fixed in the run record before any call (AC-04, AC-06). */
export const SkillEvalRunConfig = Schema.Struct({
  repeats: SkillEvalRepeats,
  /** Smallest gain worth having, in percentage points. */
  minGainPoints: Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100)),
  modelSelection: ModelSelection,
  stage: SkillEvalStage,
  /** The person confirmed the cases and the call budget. */
  acknowledgedCases: Schema.Boolean,
});
export type SkillEvalRunConfig = typeof SkillEvalRunConfig.Type;

/** Arm calls a run needs: `cases × R × 3` on dev (with the control), `cases × R × 2` on holdout. */
export function skillEvalCallBudget(
  cases: number,
  repeats: SkillEvalRepeats,
  stage: SkillEvalStage,
): number {
  return cases * repeats * (stage === "dev" ? 3 : 2);
}

export const SkillEvalBudget = Schema.Struct({
  planned: NonNegativeInt,
  used: NonNegativeInt,
  /** Hard cap the server enforces. */
  cap: NonNegativeInt,
});
export type SkillEvalBudget = typeof SkillEvalBudget.Type;

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

/** `control`: a second without-skill call that measures the noise floor. */
export const SkillEvalArm = Schema.Literals(["with", "without", "control"]);
export type SkillEvalArm = typeof SkillEvalArm.Type;

/** Timeout, truncated and refusal count as fails; only `excluded` leaves the denominator. */
export const SkillEvalCellOutcome = Schema.Literals([
  "pass",
  "fail",
  "timeout",
  "truncated",
  "refusal",
  "excluded",
  "not-run",
  "pending",
  "running",
]);
export type SkillEvalCellOutcome = typeof SkillEvalCellOutcome.Type;

/** One case × arm × repeat. Carries no model output text, so holdout answers never reach the client. */
export const SkillEvalCell = Schema.Struct({
  caseId: SkillEvalCaseId,
  arm: SkillEvalArm,
  /** Zero-based repeat index. */
  repeat: NonNegativeInt,
  outcome: SkillEvalCellOutcome,
  outputTokens: NonNegativeInt,
  durationMs: NonNegativeInt,
  /** The Skill tool was called for the skill under test. */
  skillInvoked: Schema.Boolean,
  /** A short reason such as a grader message; never the model's answer. */
  detail: Schema.optional(boundedText(300)),
});
export type SkillEvalCell = typeof SkillEvalCell.Type;

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

export const SkillEvalVerdict = Schema.Literals(["helps", "hurts", "saturated", "cannot-tell"]);
export type SkillEvalVerdict = typeof SkillEvalVerdict.Type;

/** Cost per case for one arm. */
export const SkillEvalArmCost = Schema.Struct({
  outputTokensPerCase: NonNegativeNumber,
  secondsPerCase: NonNegativeNumber,
});
export type SkillEvalArmCost = typeof SkillEvalArmCost.Type;

/** Trade-offs beside the pass rate (AC-08); ratios are with/without, null when without is 0. */
export const SkillEvalTradeOffs = Schema.Struct({
  with: SkillEvalArmCost,
  without: SkillEvalArmCost,
  outputTokensRatio: Schema.NullOr(NonNegativeNumber),
  secondsRatio: Schema.NullOr(NonNegativeNumber),
});
export type SkillEvalTradeOffs = typeof SkillEvalTradeOffs.Type;

/** "k of R" for one arm of one case. */
export const SkillEvalArmTally = Schema.Struct({
  passes: NonNegativeInt,
  /** Repeats that count (excluded cells left out). */
  counted: NonNegativeInt,
});
export type SkillEvalArmTally = typeof SkillEvalArmTally.Type;

/** Per-case result; dev runs only, holdout runs send aggregates only (AC-07). */
export const SkillEvalCaseResult = Schema.Struct({
  caseId: SkillEvalCaseId,
  group: boundedText(100),
  with: SkillEvalArmTally,
  without: SkillEvalArmTally,
  control: Schema.NullOr(SkillEvalArmTally),
  /** With minus without pass rate, in points; null when an arm has no counted repeat. */
  difference: Schema.NullOr(SkillEvalPoints),
});
export type SkillEvalCaseResult = typeof SkillEvalCaseResult.Type;

export const SkillEvalArmPassRates = Schema.Struct({
  with: Schema.NullOr(SkillEvalRate),
  without: Schema.NullOr(SkillEvalRate),
  /** Null on holdout, which has no control arm. */
  control: Schema.NullOr(SkillEvalRate),
});
export type SkillEvalArmPassRates = typeof SkillEvalArmPassRates.Type;

export const SkillEvalRunSummary = Schema.Struct({
  passRate: SkillEvalArmPassRates,
  /** With minus without, in points. */
  delta: Schema.NullOr(SkillEvalPoints),
  /** 95% interval of `delta` over groups, in points. */
  intervalLow: Schema.NullOr(SkillEvalPoints),
  intervalHigh: Schema.NullOr(SkillEvalPoints),
  /** Independent groups the interval is computed over. */
  groups: NonNegativeInt,
  /** 95th percentile of the absolute control difference, in points. */
  measuredFloor: Schema.NullOr(SkillEvalPoints),
  /** Without against control, in points. */
  controlDelta: Schema.NullOr(SkillEvalPoints),
  /**
   * Null when the verdict is withheld (for example more than 10% excluded)
   * and on every dev run of a suite with a split (`devOfSplit`).
   */
  verdict: Schema.NullOr(SkillEvalVerdict),
  /**
   * The bare model passes 95% or more, the Saturated threshold. A plain fact
   * kept on dev runs, which have no verdict. Absent on runs saved before the
   * field existed.
   */
  bareSaturated: Schema.optional(Schema.Boolean),
  /**
   * True for a suite under 15 cases; with a split, for every dev run and a
   * holdout run under 10 groups; and for a synthetic-only suite.
   */
  directional: Schema.Boolean,
  /**
   * A dev run of a suite with a split. Its numbers guide edits; it has no
   * verdict and no verdict word in its reasons. The holdout run gives the
   * verdict. Absent on runs saved before the field existed.
   */
  devOfSplit: Schema.optional(Schema.Boolean),
  /** No hand-written or production-derived case (AC-02). */
  syntheticOnly: Schema.Boolean,
  /** Plain sentences explaining the verdict or why it is withheld. */
  reasons: Schema.Array(boundedText(300)),
  /** Share of with-arm repeats that invoked the skill. */
  engagedRate: Schema.NullOr(SkillEvalRate),
  /** Share of cells excluded for transport errors. */
  excludedRate: SkillEvalRate,
  /** Holdout runs counted for this case-set digest, shown next to the verdict. */
  holdoutLooks: NonNegativeInt,
  /** Holdout runs counted on earlier versions of this case set. Absent when none. */
  earlierHoldoutLooks: Schema.optional(NonNegativeInt),
  /**
   * Cells that never ran (cancelled, usage limit, call budget). Above 0 the
   * verdict is withheld. Absent on runs saved before the field existed.
   */
  notRunCells: Schema.optional(NonNegativeInt),
  tradeOffs: Schema.NullOr(SkillEvalTradeOffs),
  /** Dev runs only; empty on holdout. */
  cases: Schema.Array(SkillEvalCaseResult),
});
export type SkillEvalRunSummary = typeof SkillEvalRunSummary.Type;

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export const SkillEvalRunId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));
export type SkillEvalRunId = typeof SkillEvalRunId.Type;

export const SkillEvalRunStatus = Schema.Literals([
  "running",
  "completed",
  "cancelled",
  "stopped-usage-limit",
  /** Retries used up the call budget before every cell ran. */
  "stopped-budget",
  "refused",
  "failed",
]);
export type SkillEvalRunStatus = typeof SkillEvalRunStatus.Type;

/** Why a run is refused before it starts or aborted by an isolation check (AC-02, AC-03, AC-07). */
export const SkillEvalRefusalReason = Schema.Literals([
  "no_cases",
  "unverified_cases",
  "digest_mismatch",
  "split_not_frozen",
  "near_duplicate_split",
  "substring_grader",
  "not_acknowledged",
  "budget_over_cap",
  "run_in_progress",
  "provider_unavailable",
  "per_token_source",
  "init_missing",
  "skill_leaked",
  "skill_not_listed",
  "extra_skill_loaded",
  "arm_mismatch",
  "symlink_in_skill",
  /** A grader setting other than a substring check is malformed (unknown grader, empty answer, bad path). */
  "invalid_grader",
  /** A holdout run needs a finished dev run on the same case set for its noise floor. */
  "no_dev_floor",
  /** An arm read a file outside its folder and got content: isolation failed, the run is void. */
  "read_outside_arm",
]);
export type SkillEvalRefusalReason = typeof SkillEvalRefusalReason.Type;

export const SkillEvalRefusal = Schema.Struct({
  reason: SkillEvalRefusalReason,
  detail: Schema.optional(boundedText(500)),
});
export type SkillEvalRefusal = typeof SkillEvalRefusal.Type;

export const SkillEvalRun = Schema.Struct({
  runId: SkillEvalRunId,
  skill: SkillEvalSkillRef,
  config: SkillEvalRunConfig,
  caseSetDigest: boundedText(128),
  status: SkillEvalRunStatus,
  /** Set when status is `refused`. */
  refusal: Schema.NullOr(SkillEvalRefusal),
  budget: SkillEvalBudget,
  cells: Schema.Array(SkillEvalCell),
  /** Null until enough cells finish. */
  summary: Schema.NullOr(SkillEvalRunSummary),
  startedAt: IsoDateTime,
  finishedAt: Schema.NullOr(IsoDateTime),
});
export type SkillEvalRun = typeof SkillEvalRun.Type;

// ---------------------------------------------------------------------------
// RPC payloads
// ---------------------------------------------------------------------------

export const SkillEvalsReadInput = SkillEvalSkillRef;
export type SkillEvalsReadInput = typeof SkillEvalsReadInput.Type;

export const SkillEvalsReadResult = Schema.Struct({
  caseSet: SkillEvalCaseSet,
  /** Newest first. */
  runs: Schema.Array(SkillEvalRun),
});
export type SkillEvalsReadResult = typeof SkillEvalsReadResult.Type;

export const SkillEvalsSaveCasesInput = Schema.Struct({
  ...SkillEvalSkillRef.fields,
  cases: Schema.Array(SkillEvalCase).check(Schema.isMaxLength(500)),
  /** False previews the diff and target path; true writes. */
  confirm: Schema.Boolean,
  /** The digest the preview showed; a write is refused when the stored set changed since. */
  expectedDigest: Schema.optional(boundedText(128)),
});
export type SkillEvalsSaveCasesInput = typeof SkillEvalsSaveCasesInput.Type;

export const SkillEvalsSaveCasesResult = Schema.Struct({
  saved: Schema.Boolean,
  /** Unified diff of the stored file, set when not confirmed. */
  diff: Schema.NullOr(Schema.String),
  /** Absolute path that is or would be written; null for app-data storage. */
  targetPath: Schema.NullOr(TrimmedNonEmptyString),
  caseSet: SkillEvalCaseSet,
});
export type SkillEvalsSaveCasesResult = typeof SkillEvalsSaveCasesResult.Type;

export const SkillEvalsDraftCasesInput = Schema.Struct({
  ...SkillEvalSkillRef.fields,
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)),
  modelSelection: ModelSelection,
});
export type SkillEvalsDraftCasesInput = typeof SkillEvalsDraftCasesInput.Type;

/** Drafted cases come back with source `generated` and verified false; nothing is stored. */
export const SkillEvalsDraftCasesResult = Schema.Struct({
  cases: Schema.Array(SkillEvalCase),
  /** Model calls the request made: one per batch of at most 10 cases, plus at most one spare. */
  modelCalls: Schema.optional(NonNegativeInt),
});
export type SkillEvalsDraftCasesResult = typeof SkillEvalsDraftCasesResult.Type;

export const SkillEvalsStartInput = Schema.Struct({
  ...SkillEvalSkillRef.fields,
  config: SkillEvalRunConfig,
  /** The case-set digest the person reviewed; a mismatch is refused. */
  caseSetDigest: boundedText(128),
});
export type SkillEvalsStartInput = typeof SkillEvalsStartInput.Type;

export const SkillEvalsStartResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("started"), runId: SkillEvalRunId }),
  Schema.Struct({ status: Schema.Literal("refused"), refusal: SkillEvalRefusal }),
]);
export type SkillEvalsStartResult = typeof SkillEvalsStartResult.Type;

export const SkillEvalsCancelInput = Schema.Struct({ runId: SkillEvalRunId });
export type SkillEvalsCancelInput = typeof SkillEvalsCancelInput.Type;

export const SkillEvalsCancelResult = Schema.Struct({ cancelled: Schema.Boolean });
export type SkillEvalsCancelResult = typeof SkillEvalsCancelResult.Type;

/** Filter for `subscribeSkillEvalRuns`; empty means every run. */
export const SkillEvalsSubscribeInput = Schema.Struct({
  runId: Schema.optional(SkillEvalRunId),
  projectId: Schema.optional(ProjectId),
});
export type SkillEvalsSubscribeInput = typeof SkillEvalsSubscribeInput.Type;

/** Stream event: the full run snapshot, keyed by `run.runId`. */
export const SkillEvalRunEvent = Schema.Struct({
  type: Schema.Literal("snapshot"),
  run: SkillEvalRun,
});
export type SkillEvalRunEvent = typeof SkillEvalRunEvent.Type;

export class SkillEvalsError extends Schema.TaggedError<SkillEvalsError>()("SkillEvalsError", {
  reason: Schema.Literals([
    "project_not_found",
    "skill_not_found",
    "cwd_not_allowed",
    "read_failed",
    "write_failed",
    "invalid",
    "stale",
    "not_found",
    "generation_failed",
    "unavailable",
  ]),
  cause: Schema.optional(Schema.Defect()),
  detail: Schema.optional(boundedText(1000)),
}) {
  override get message() {
    return this.detail ?? `Skill evals: ${this.reason.replaceAll("_", " ")}.`;
  }
}

// ---------------------------------------------------------------------------
// vskill evals.json compatibility
// ---------------------------------------------------------------------------

/** vskill Skill Studio's `evals/evals.json`; extra keys are ignored. */
export const VskillEvalsFile = Schema.Struct({
  skill_name: Schema.String,
  evals: Schema.Array(
    Schema.Struct({
      id: Schema.Union([Schema.Number, Schema.String]),
      name: Schema.optional(Schema.String),
      prompt: Schema.String,
      expected_output: Schema.String,
      files: Schema.optional(Schema.Array(Schema.String)),
      assertions: Schema.optional(
        Schema.Array(
          Schema.Struct({
            id: Schema.Union([Schema.Number, Schema.String]),
            text: Schema.String,
            type: Schema.String,
          }),
        ),
      ),
    }),
  ),
});
export type VskillEvalsFile = typeof VskillEvalsFile.Type;

/**
 * Maps a vskill evals file to cases: exact grader, hand-written, unverified,
 * no split. vskill assertions are prose for an LLM judge and are not carried over.
 */
export function fromVskillEvals(file: VskillEvalsFile): Array<SkillEvalCase> {
  return file.evals.map((entry, index) => {
    const id = String(entry.id)
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, "-")
      .replace(/^[^A-Za-z0-9]+/, "")
      .slice(0, 100);
    const name = entry.name?.trim().slice(0, 200);
    return {
      id: id.length > 0 ? id : `case-${index + 1}`,
      ...(name ? { name } : {}),
      prompt: entry.prompt,
      expected: entry.expected_output,
      grader: "exact" as const,
      checks: [],
      split: null,
      source: "hand-written" as const,
      tags: [],
      verified: false,
    };
  });
}
