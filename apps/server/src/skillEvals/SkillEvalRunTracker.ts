/**
 * Runs skill evals in the background and streams their progress (increment
 * 1928, AC-04, with the server side of AC-02, AC-03, AC-06 and AC-07).
 * Modelled on `ProjectCloneTracker`: a `Ref<Map>` of runs, a `PubSub` of
 * snapshots and a stream; `start` returns a run id and no run sits inside one
 * RPC.
 *
 * Before any call a run is refused when its cases are unverified or empty,
 * the person did not acknowledge them, a grader is a substring check or
 * malformed, the split leaks (near duplicates or a group on both sides), the
 * provider is not a Claude subscription instance, or a holdout run has no
 * frozen split or no dev floor. Otherwise the split is frozen, the run record
 * (repeats, smallest gain, frozen cases and grader settings) is written, and
 * cells run:
 *
 * - The budget (`cases × R × 3` on dev with the control arm, `cases × R × 2`
 *   on holdout) is a hard cap on spawned calls, retries included. When
 *   retries use it up the run ends as `stopped-budget`.
 * - At most 2 arm calls run at once per provider instance, across runs. The
 *   stop flag is checked again inside the permit, so nothing spawns after it.
 * - Arm order is shuffled within each case and repeat from a seed taken from
 *   the run id.
 * - Without cells run alone first until one reports its setup; every later
 *   cell's model, tools and skills are compared with the first setup seen.
 * - A transport error before the first token is retried at most 2 times,
 *   then the cell is excluded.
 * - The first usage-limit error stops the run; the rest is marked not run.
 * - An isolation failure from the arm runner, including a Read outside the
 *   arm folder that returned content, voids the whole run.
 * - A run with any cell not run gets no verdict, and only a dev run that ran
 *   every cell supplies the noise floor for holdout.
 * - Every cell change publishes a snapshot. Snapshots carry no answer text
 *   and no expected answer; holdout cells carry no detail either.
 *
 * @module skillEvals/SkillEvalRunTracker
 */
import {
  type SkillEvalArm,
  type SkillEvalCase,
  type SkillEvalCell,
  type SkillEvalRefusal,
  type SkillEvalRun,
  type SkillEvalRunConfig,
  type SkillEvalRunEvent,
  type SkillEvalRunStatus,
  type SkillEvalSkillRef,
  type SkillEvalsStartResult,
  skillEvalCallBudget,
  type SkillEvalsError,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import {
  compareArmInventories,
  type SkillEvalArmRequest,
  type SkillEvalArmResult,
} from "./SkillEvalArmRunner.ts";
import type { SkillEvalArmInit } from "./skillEvalArmStream.ts";
import { runBlockers } from "./SkillEvalCaseDrafts.ts";
import { gradeCase, validateGraders } from "./skillEvalGraders.ts";
import {
  checkSkillEvalSplit,
  drawSkillEvalSplit,
  seededRandom,
  SKILL_EVAL_MIN_CASES_FOR_SPLIT,
} from "./skillEvalSplit.ts";
import { summariseSkillEvalRun } from "./skillEvalStats.ts";
import type { SkillEvalLocation, SkillEvalStoreShape } from "./SkillEvalStore.ts";

/** Above this many planned calls a run is refused outright. */
export const SKILL_EVAL_MAX_CALLS = 600;
/** Arm calls at once per provider instance (AC-04). */
export const SKILL_EVAL_CONCURRENCY = 2;
/** Transport retries per cell (AC-05). */
export const SKILL_EVAL_MAX_RETRIES = 2;
/** Finished runs kept in memory for late subscribers. */
const FINISHED_KEPT = 20;

/** The Claude instance the arms run on, or why it cannot. */
export type SkillEvalProvider =
  | {
      readonly ok: true;
      readonly instanceId: string;
      readonly binaryPath: string;
      readonly environment: NodeJS.ProcessEnv;
    }
  | { readonly ok: false; readonly refusal: SkillEvalRefusal };

export interface SkillEvalStartRequest {
  readonly location: SkillEvalLocation;
  readonly config: SkillEvalRunConfig;
  /** The digest the person reviewed. */
  readonly caseSetDigest: string;
  readonly provider: SkillEvalProvider;
}

export interface SkillEvalRunTrackerDeps {
  readonly store: SkillEvalStoreShape;
  /** One cell; never fails (see `runSkillEvalArm`). Tests pass a fake. */
  readonly runArm: (request: SkillEvalArmRequest) => Effect.Effect<SkillEvalArmResult>;
  /** Capacity admission before each call: null when admitted, else the reason. */
  readonly admit: (input: {
    readonly instanceId: string;
    readonly cwd: string;
    readonly model: string;
  }) => Effect.Effect<string | null>;
  readonly makeRunId: Effect.Effect<string>;
  readonly maxCalls?: number;
  readonly armTimeoutMs?: number;
}

export interface SkillEvalRunTrackerShape {
  readonly start: (
    request: SkillEvalStartRequest,
  ) => Effect.Effect<SkillEvalsStartResult, SkillEvalsError>;
  /** Stops a running run; false when it is not running here. */
  readonly cancel: (runId: string) => Effect.Effect<boolean>;
  readonly get: (runId: string) => Effect.Effect<SkillEvalRun | null>;
  /** Runs of a skill this server holds in memory, running or recently finished. */
  readonly list: (ref: SkillEvalSkillRef) => Effect.Effect<ReadonlyArray<SkillEvalRun>>;
  /** Every tracked run first, then each changed run. */
  readonly stream: Stream.Stream<SkillEvalRunEvent>;
}

export class SkillEvalRunTracker extends Context.Service<
  SkillEvalRunTracker,
  SkillEvalRunTrackerShape
>()("specweave-studio/skillEvals/SkillEvalRunTracker") {}

interface Job {
  readonly index: number;
  readonly evalCase: SkillEvalCase;
  readonly arm: SkillEvalArm;
  readonly repeat: number;
}

type StopReason = "cancelled" | "usage" | "voided" | "budget";

interface Control {
  stop: StopReason | null;
  stopDetail: string | null;
  refusal: SkillEvalRefusal | null;
}

interface Tracked {
  readonly run: SkillEvalRun;
  readonly key: string;
  readonly control: Control;
  readonly fiber: Fiber.Fiber<unknown, unknown> | null;
}

const refused = (reason: SkillEvalRefusal["reason"], detail?: string): SkillEvalsStartResult => ({
  status: "refused",
  refusal: { reason, ...(detail === undefined ? {} : { detail: detail.slice(0, 500) }) },
});

const clip = (text: string, limit = 300) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

/** A 32-bit seed from the run id, so a run's arm order and split can be replayed. */
export function seedFromRunId(runId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < runId.length; index += 1) {
    hash ^= runId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function shuffled<T>(items: ReadonlyArray<T>, random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other] as T, copy[index] as T];
  }
  return copy;
}

/**
 * The cells of a run in call order: repeat by repeat, every case, arms in a
 * seeded random order within each case and repeat.
 */
export function planSkillEvalCells(
  cases: ReadonlyArray<SkillEvalCase>,
  repeats: number,
  stage: SkillEvalRunConfig["stage"],
  random: () => number,
): ReadonlyArray<Omit<Job, "index">> {
  const arms: ReadonlyArray<SkillEvalArm> =
    stage === "dev" ? ["with", "without", "control"] : ["with", "without"];
  const jobs: Array<Omit<Job, "index">> = [];
  for (let repeat = 0; repeat < repeats; repeat += 1) {
    for (const evalCase of cases) {
      for (const arm of shuffled(arms, random)) jobs.push({ evalCase, arm, repeat });
    }
  }
  return jobs;
}

const isGraded = (outcome: SkillEvalCell["outcome"]) =>
  outcome === "pass" ||
  outcome === "fail" ||
  outcome === "timeout" ||
  outcome === "truncated" ||
  outcome === "refusal";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

const isFinished = (outcome: SkillEvalCell["outcome"]) =>
  isGraded(outcome) || outcome === "excluded";

export const makeSkillEvalRunTracker = Effect.fn("SkillEvalRunTracker.make")(function* (
  deps: SkillEvalRunTrackerDeps,
) {
  const runs = yield* Ref.make(new Map<string, Tracked>());
  const changes = yield* PubSub.unbounded<SkillEvalRunEvent>();
  const startLock = yield* Semaphore.make(1);
  const limiters = new Map<string, Semaphore.Semaphore>();
  const runScope = yield* Scope.make("parallel");
  yield* Effect.addFinalizer(() => Scope.close(runScope, Exit.void));
  const maxCalls = deps.maxCalls ?? SKILL_EVAL_MAX_CALLS;

  const limiterFor = (instanceId: string) => {
    const existing = limiters.get(instanceId);
    if (existing) return existing;
    const created = Semaphore.makeUnsafe(SKILL_EVAL_CONCURRENCY);
    limiters.set(instanceId, created);
    return created;
  };

  const publish = (run: SkillEvalRun) =>
    PubSub.publish(changes, { type: "snapshot", run } satisfies SkillEvalRunEvent);

  const update = (runId: string, mutate: (run: SkillEvalRun) => SkillEvalRun) =>
    Ref.modify(runs, (current) => {
      const tracked = current.get(runId);
      if (!tracked) return [null, current] as const;
      const run = mutate(tracked.run);
      const next = new Map(current);
      next.set(runId, { ...tracked, run });
      return [run, next] as const;
    }).pipe(Effect.tap((run) => (run ? publish(run) : Effect.void)));

  const setCell = (runId: string, index: number, cell: Partial<SkillEvalCell>) =>
    update(runId, (run) => ({
      ...run,
      cells: run.cells.map((existing, at) => (at === index ? { ...existing, ...cell } : existing)),
    }));

  const prune = Ref.update(runs, (current) => {
    const finished = [...current.values()]
      .filter((tracked) => tracked.run.status !== "running")
      .sort((a, b) => (a.run.startedAt < b.run.startedAt ? 1 : -1));
    if (finished.length <= FINISHED_KEPT) return current;
    const next = new Map(current);
    for (const tracked of finished.slice(FINISHED_KEPT)) next.delete(tracked.run.runId);
    return next;
  });

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  const execute = (input: {
    readonly runId: string;
    readonly location: SkillEvalLocation;
    readonly config: SkillEvalRunConfig;
    readonly provider: Extract<SkillEvalProvider, { ok: true }>;
    readonly jobs: ReadonlyArray<Job>;
    readonly control: Control;
    readonly cap: number;
  }) =>
    Effect.gen(function* () {
      const { runId, location, config, provider, control } = input;
      const holdout = config.stage === "holdout";
      const limiter = limiterFor(provider.instanceId);
      // Calls reserved against the cap, retries included. A reservation is
      // released when admission or the stop flag keeps the call from spawning.
      let used = 0;
      // Calls actually spawned; what the snapshot shows, and it only grows.
      let spawned = 0;
      let builtInSkills: ReadonlyArray<string> | undefined;
      let baseline: SkillEvalArmInit | undefined;

      const stopWith = (reason: StopReason, detail: string, refusal?: SkillEvalRefusal) => {
        if (control.stop !== null) return;
        control.stop = reason;
        control.stopDetail = detail;
        if (refusal) control.refusal = refusal;
      };

      // Every cell's inventory, control cells and late cells included, is
      // compared with the first one any cell reported.
      const noteInit = (arm: SkillEvalArm, init: SkillEvalArmInit | null) => {
        if (init === null) return;
        if (arm === "without" && builtInSkills === undefined) builtInSkills = init.skills;
        if (baseline === undefined) {
          baseline = init;
          return;
        }
        const same = compareArmInventories(baseline, init, location.skillName);
        if (!same.same) {
          stopWith("voided", same.detail, { reason: "arm_mismatch", detail: same.detail });
        }
      };

      // Cells left pending when the run stops are marked not run once, in
      // `finalize`; a stopped run publishes no snapshot per skipped cell.
      const runJob = (job: Job) =>
        Effect.gen(function* () {
          for (let attempt = 0; attempt <= SKILL_EVAL_MAX_RETRIES; attempt += 1) {
            if (control.stop !== null) return;
            if (used >= input.cap) {
              stopWith("budget", "The call budget is used up.");
              return;
            }
            // Reserved in the same step as the check, before anything yields, so
            // concurrent cells cannot both pass it: the cap bounds spawned calls,
            // retries included.
            used += 1;
            const refusedByCapacity = yield* deps.admit({
              instanceId: provider.instanceId,
              cwd: location.cwd,
              model: config.modelSelection.model,
            });
            if (refusedByCapacity !== null) {
              used -= 1;
              stopWith("usage", clip(refusedByCapacity));
              return;
            }
            const result = yield* limiter.withPermits(1)(
              Effect.gen(function* () {
                // A stop can land while this cell waits for a permit: never
                // spawn after it.
                if (control.stop !== null) {
                  used -= 1;
                  return null;
                }
                spawned += 1;
                yield* update(runId, (run) => ({
                  ...run,
                  budget: { ...run.budget, used: Math.max(run.budget.used, spawned) },
                  cells: run.cells.map((cell, at) =>
                    at === job.index ? { ...cell, outcome: "running" as const } : cell,
                  ),
                }));
                return yield* deps.runArm({
                  skillPath: location.skillFolder,
                  skillName: location.skillName,
                  arm: job.arm,
                  prompt: job.evalCase.prompt,
                  model: config.modelSelection.model,
                  binaryPath: provider.binaryPath,
                  environment: provider.environment,
                  ...(deps.armTimeoutMs === undefined ? {} : { timeoutMs: deps.armTimeoutMs }),
                  ...(builtInSkills === undefined ? {} : { builtInSkills }),
                });
              }),
            );
            if (result === null) return;
            switch (result._tag) {
              case "Completed": {
                noteInit(job.arm, result.init);
                let outcome: SkillEvalCell["outcome"];
                let detail: string | undefined;
                if (result.outcome === "answered") {
                  const grade = gradeCase(job.evalCase, result.text);
                  outcome = grade.pass ? "pass" : "fail";
                  detail = grade.detail;
                } else {
                  outcome = result.outcome;
                }
                if (!holdout) {
                  // Raw answers stay on disk for dev runs only, never in a snapshot.
                  yield* deps.store
                    .appendOutput(runId, {
                      caseId: job.evalCase.id,
                      arm: job.arm,
                      repeat: job.repeat,
                      attempt,
                      text: result.text,
                    })
                    .pipe(Effect.ignore);
                }
                yield* setCell(runId, job.index, {
                  outcome,
                  outputTokens: Math.max(0, Math.round(result.outputTokens)),
                  durationMs: Math.max(0, Math.round(result.durationMs)),
                  skillInvoked: result.skillInvoked,
                  ...(holdout || detail === undefined ? {} : { detail: clip(detail) }),
                });
                return;
              }
              case "CellVoided": {
                // The only cell-level void is a Read outside the arm folder that
                // returned content. Isolation failed, so the whole run is void
                // (AC-03), not just this cell.
                const detail = clip(result.detail);
                stopWith("voided", detail, { reason: "read_outside_arm", detail });
                return;
              }
              case "TransportError":
                if (attempt < SKILL_EVAL_MAX_RETRIES) continue;
                yield* setCell(runId, job.index, {
                  outcome: "excluded",
                  durationMs: Math.max(0, Math.round(result.durationMs)),
                  ...(holdout
                    ? {}
                    : { detail: clip(`Excluded after ${attempt + 1} tries: ${result.detail}`) }),
                });
                return;
              case "UsageLimit":
                stopWith("usage", clip(`A usage limit stopped the run: ${result.detail}`));
                return;
              case "RunVoided":
                stopWith(
                  "voided",
                  clip(result.refusal.detail ?? "An isolation check failed."),
                  result.refusal,
                );
                return;
            }
          }
        });

      // Without cells run first and alone until one reports its setup: its
      // skill list is the baseline every other cell is checked against. A
      // without cell that times out or fails before init does not leave the
      // rest of the run unchecked.
      const queue = [...input.jobs];
      const hasBaseline = () => builtInSkills !== undefined;
      while (control.stop === null && !hasBaseline()) {
        const at = queue.findIndex((job) => job.arm === "without");
        if (at < 0) break;
        const [job] = queue.splice(at, 1);
        if (job) yield* runJob(job);
      }
      if (control.stop === null && !hasBaseline() && queue.length > 0) {
        const detail =
          "No without-skill call reported its setup, so the other arms cannot be checked.";
        stopWith("voided", detail, { reason: "init_missing", detail });
      }

      // Workers pull the next job until the queue is empty or the run stops;
      // nothing is iterated after a stop.
      let next = 0;
      const worker = Effect.gen(function* () {
        while (control.stop === null && next < queue.length) {
          const job = queue[next] as Job;
          next += 1;
          yield* runJob(job);
        }
      });
      yield* Effect.all(
        Array.from({ length: SKILL_EVAL_CONCURRENCY }, () => worker),
        { concurrency: "unbounded", discard: true },
      );
    });

  const finalize = (input: {
    readonly runId: string;
    readonly location: SkillEvalLocation;
    readonly config: SkillEvalRunConfig;
    /** The cases this run ran: the stage slice when the suite has a split. */
    readonly cases: ReadonlyArray<SkillEvalCase>;
    /** The whole suite, for the split and synthetic-only rules (AC-02, AC-06). */
    readonly suite: ReadonlyArray<SkillEvalCase>;
    readonly control: Control;
    readonly priorFloor: number | null;
    /** Holdout looks on earlier versions of the case set (holdout runs only). */
    readonly earlierLooks: number;
    readonly exit: Exit.Exit<unknown, unknown>;
  }) =>
    Effect.gen(function* () {
      const { control, exit } = input;
      const interrupted = Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
      const status: SkillEvalRunStatus =
        Exit.isFailure(exit) && !interrupted
          ? "failed"
          : control.stop === "cancelled" || (interrupted && control.stop === null)
            ? "cancelled"
            : control.stop === "usage"
              ? "stopped-usage-limit"
              : control.stop === "budget"
                ? "stopped-budget"
                : control.stop === "voided"
                  ? "refused"
                  : "completed";
      const tracked = (yield* Ref.get(runs)).get(input.runId);
      if (!tracked) return;
      const stopDetail =
        status === "cancelled" ? "The run was cancelled." : (control.stopDetail ?? "Not run.");
      const cells = tracked.run.cells.map((cell) =>
        cell.outcome === "pending" || cell.outcome === "running"
          ? { ...cell, outcome: "not-run" as const, detail: stopDetail }
          : cell,
      );
      const digest = tracked.run.caseSetDigest;
      const holdout = input.config.stage === "holdout";
      // A look counts only when the results are shown: a holdout run that
      // completed with every cell run (the rule `redactHoldoutRun` uses). A
      // cancelled, stopped or refused run shows nothing, so it is not a look.
      const looked =
        holdout &&
        status === "completed" &&
        !cells.some((cell) => cell.outcome === "not-run") &&
        cells.some((cell) => isGraded(cell.outcome));
      const looks = yield* (
        looked ? deps.store.addHoldoutLook(digest) : deps.store.holdoutLooks(digest)
      ).pipe(Effect.orElseSucceed(() => 0));
      const summary =
        status === "refused" || status === "failed" || !cells.some((c) => isFinished(c.outcome))
          ? null
          : {
              ...summariseSkillEvalRun({
                cases: input.cases,
                suite: input.suite,
                cells,
                stage: input.config.stage,
                minGainPoints: input.config.minGainPoints,
                holdoutLooks: looks,
                random: seededRandom(seedFromRunId(input.runId) ^ 0x5bd1e995),
                priorFloorPoints: input.priorFloor,
              }),
              // Editing the cases starts a new look count; the old one stays visible (AC-07).
              ...(input.earlierLooks > 0 ? { earlierHoldoutLooks: input.earlierLooks } : {}),
            };
      const finishedAt = yield* nowIso;
      const run: SkillEvalRun = {
        ...tracked.run,
        status,
        refusal: status === "refused" ? control.refusal : null,
        cells,
        summary,
        finishedAt,
      };
      // On disk before the final snapshot: a client that starts the holdout as
      // soon as it sees the dev run finish must find the run record.
      yield* deps.store.writeRun(run).pipe(Effect.ignore);
      yield* update(input.runId, () => run);
      yield* prune;
    });

  // -------------------------------------------------------------------------
  // Start
  // -------------------------------------------------------------------------

  const startUnlocked = (request: SkillEvalStartRequest) =>
    Effect.gen(function* () {
      const { location, config } = request;
      const current = yield* Ref.get(runs);
      if ([...current.values()].some((t) => t.key === location.key && t.run.status === "running")) {
        return refused("run_in_progress", "A run of this skill is already going.");
      }
      const loaded = yield* deps.store.loadCases(location);
      let cases = loaded.caseSet.cases;
      if (request.caseSetDigest !== loaded.caseSet.digest) {
        return refused("digest_mismatch", "The cases changed since you reviewed them. Look again.");
      }
      if (!config.acknowledgedCases) {
        return refused("not_acknowledged", "Confirm the cases and the call budget first.");
      }
      if (config.repeats !== 3 && config.repeats !== 5) {
        return refused("budget_over_cap", "Repeats must be 3 or 5.");
      }
      const blockers = runBlockers(cases, { armModel: config.modelSelection.model });
      if (blockers.length > 0) {
        const first = blockers[0] as SkillEvalRefusal;
        return refused(first.reason, first.detail);
      }
      const problems = [...loaded.problems, ...validateGraders(cases)];
      const substring = problems.find((problem) => problem.kind === "substring_grader");
      if (substring) return refused("substring_grader", substring.detail);
      if (problems.length > 0)
        return refused("invalid_grader", (problems[0] as { detail: string }).detail);
      if (!request.provider.ok) {
        return {
          status: "refused",
          refusal: request.provider.refusal,
        } satisfies SkillEvalsStartResult;
      }
      const provider = request.provider;

      const runId = yield* deps.makeRunId;
      const seed = seedFromRunId(runId);
      const hasSplit = cases.length >= SKILL_EVAL_MIN_CASES_FOR_SPLIT;
      let digest = loaded.caseSet.digest;
      if (config.stage === "holdout") {
        if (!hasSplit) {
          return refused(
            "split_not_frozen",
            `Below ${SKILL_EVAL_MIN_CASES_FOR_SPLIT} cases there is no holdout.`,
          );
        }
        if (!loaded.caseSet.frozenSplit) {
          return refused("split_not_frozen", "Run dev first to draw and freeze the split.");
        }
        const check = checkSkillEvalSplit(cases);
        if (!check.ok) return refused(check.reason, check.detail);
      } else if (hasSplit) {
        const splitCount = cases.filter((c) => c.split !== null).length;
        if (splitCount > 0 && splitCount < cases.length && loaded.explicitSplits.size > 0) {
          return refused(
            "split_not_frozen",
            "Some cases have a split and others do not. Set a split for every case or clear them all.",
          );
        }
        if (splitCount < cases.length) {
          const drawn = drawSkillEvalSplit(
            cases.map((c) => ({ ...c, split: null })),
            seededRandom(seed),
          );
          cases = drawn.cases;
        }
        const check = checkSkillEvalSplit(cases);
        if (!check.ok) return refused(check.reason, check.detail);
        if (!loaded.caseSet.frozenSplit || splitCount < cases.length) {
          digest = yield* deps.store.freezeSplit(location, cases);
        }
      }

      let priorFloor: number | null = null;
      if (config.stage === "holdout") {
        // Only a dev run that ran every cell supplies the floor (completedDevFloor).
        priorFloor = yield* deps.store.devFloor(location.ref, digest);
        if (priorFloor === null) {
          return refused(
            "no_dev_floor",
            "Finish a dev run on these cases first. Its noise floor is reused on holdout.",
          );
        }
      }

      const stageCases = hasSplit ? cases.filter((c) => c.split === config.stage) : cases;
      if (stageCases.length === 0) return refused("no_cases", `No ${config.stage} cases.`);
      const planned = skillEvalCallBudget(stageCases.length, config.repeats, config.stage);
      if (planned > maxCalls) {
        return refused(
          "budget_over_cap",
          `The run needs ${planned} calls. The limit is ${maxCalls}. Use fewer cases or repeats.`,
        );
      }
      const admitted = yield* deps.admit({
        instanceId: provider.instanceId,
        cwd: location.cwd,
        model: config.modelSelection.model,
      });
      if (admitted !== null) return refused("provider_unavailable", admitted);

      const plan = planSkillEvalCells(
        stageCases,
        config.repeats,
        config.stage,
        seededRandom(seed + 1),
      );
      const jobs: Job[] = plan.map((job, index) => ({ ...job, index }));
      const startedAt = yield* nowIso;
      const run: SkillEvalRun = {
        runId,
        skill: location.ref,
        config,
        caseSetDigest: digest,
        status: "running",
        refusal: null,
        budget: { planned, used: 0, cap: planned },
        cells: jobs.map((job) => ({
          caseId: job.evalCase.id,
          arm: job.arm,
          repeat: job.repeat,
          outcome: "pending",
          outputTokens: 0,
          durationMs: 0,
          skillInvoked: false,
        })),
        summary: null,
        startedAt,
        finishedAt: null,
      };
      // Repeats, smallest gain, cases and grader settings are fixed before any call.
      yield* deps.store.writeRunCases(runId, stageCases);
      yield* deps.store.writeRun(run);

      const control: Control = { stop: null, stopDetail: null, refusal: null };
      yield* Ref.update(runs, (map) =>
        new Map(map).set(runId, { run, key: location.key, control, fiber: null }),
      );
      yield* publish(run);
      const fiber = yield* execute({
        runId,
        location,
        config,
        provider,
        jobs,
        control,
        cap: planned,
      }).pipe(
        Effect.onExit((exit) =>
          finalize({
            runId,
            location,
            config,
            cases: stageCases,
            suite: cases,
            control,
            priorFloor,
            earlierLooks: config.stage === "holdout" ? loaded.earlierHoldoutLooks : 0,
            exit,
          }),
        ),
        Effect.forkIn(runScope),
      );
      yield* Ref.update(runs, (map) => {
        const tracked = map.get(runId);
        return tracked ? new Map(map).set(runId, { ...tracked, fiber }) : map;
      });
      return { status: "started", runId } satisfies SkillEvalsStartResult;
    });

  const start: SkillEvalRunTrackerShape["start"] = (request) =>
    startLock.withPermits(1)(startUnlocked(request));

  const cancel: SkillEvalRunTrackerShape["cancel"] = (runId) =>
    Effect.gen(function* () {
      const tracked = (yield* Ref.get(runs)).get(runId);
      if (!tracked || tracked.run.status !== "running") return false;
      if (tracked.control.stop === null) {
        tracked.control.stop = "cancelled";
        tracked.control.stopDetail = "The run was cancelled.";
      }
      if (tracked.fiber) yield* Fiber.interrupt(tracked.fiber);
      return true;
    });

  const get: SkillEvalRunTrackerShape["get"] = (runId) =>
    Ref.get(runs).pipe(Effect.map((map) => map.get(runId)?.run ?? null));

  const list: SkillEvalRunTrackerShape["list"] = (ref) =>
    Ref.get(runs).pipe(
      Effect.map((map) =>
        [...map.values()]
          .map((tracked) => tracked.run)
          .filter(
            (run) =>
              run.skill.projectId === ref.projectId &&
              run.skill.skill === ref.skill &&
              (run.skill.userLevel === true) === (ref.userLevel === true),
          )
          .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)),
      ),
    );

  const stream: SkillEvalRunTrackerShape["stream"] = Stream.callback<SkillEvalRunEvent>(
    (mailbox) =>
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        for (const tracked of (yield* Ref.get(runs)).values()) {
          Queue.offerUnsafe(mailbox, { type: "snapshot", run: tracked.run });
        }
        yield* Stream.fromSubscription(subscription).pipe(
          Stream.runForEach((event) => Effect.sync(() => Queue.offerUnsafe(mailbox, event))),
          Effect.forkScoped,
        );
      }),
    // Snapshots are whole states; a slow socket may skip intermediate ones.
    { bufferSize: 256, strategy: "sliding" },
  );

  return SkillEvalRunTracker.of({ start, cancel, get, list, stream });
});
