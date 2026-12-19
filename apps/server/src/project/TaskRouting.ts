import {
  complexFallsBackToDaily,
  DEFAULT_SERVER_SETTINGS,
  isComplexTrackEmpty,
  OrchestratorMcpFailure,
  type ModelLane,
  type ModelSelection,
  type OrchestratorMcpTarget,
  type Project,
  type ServerProvider,
  type TaskClass,
  type TaskRoutingDecision,
} from "@specweave-studio/contracts";
import { withDefaultModelOptions } from "@specweave-studio/shared/coordinatorDefault";
import { modelSelectionEffortValue } from "@specweave-studio/shared/effortLevel";
import {
  formatProbability,
  readRoutingDecision,
  routingDecisionRequest,
  type RoutingDecision,
} from "@specweave-studio/shared/decisionModel";
import { dailyForComplexWork } from "@specweave-studio/shared/dailyContinuation";
import {
  classifyLane,
  laneEntryLabel,
  type LaneRoutingResult,
  resolveLaneRouting,
} from "@specweave-studio/shared/modelLanes";
import {
  isFreeTrackModel,
  isHeldSource,
  launchTrackLanes,
  trackStartEffort,
  withTrackEffort,
} from "@specweave-studio/shared/modelTracks";
import { isOpenModelRoute } from "@specweave-studio/shared/openModelPresets";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import {
  classifyTask,
  resolveTaskRouting,
  routingPromptNote,
  type TaskClassificationInput,
} from "@specweave-studio/shared/taskRouting";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  askDecisionModel,
  jevConfigFromSettings,
  ROUTING_DECISION_TIMEOUT_MS,
} from "../decisions/DecisionModel.ts";
import { simulatedUsageLimitInstances } from "../orchestration-v2/ProviderFailure.ts";
import { heldInstances, heldLimitSources } from "../orchestration-v2/UnopenableHolds.ts";
import { ProviderFallbackEnv } from "../orchestration-v2/ProviderFallbackWorker.ts";
import * as ServerSettings from "../serverSettings.ts";

/** How a refused launch of complex work starts when the Daily fallback switch is off. */
export const COMPLEX_UNAVAILABLE_PREFIX = "Complex work has no model that can run here";

/** The Daily fallback switch as Settings > Models > Tracks names it. */
export const COMPLEX_DAILY_SWITCH_LABEL = "Use Daily when Complex has no model";

/** Why complex work on Tracks does not start: no Complex model, and the switch is off. */
export function complexUnavailableMessage(why: string): string {
  return `${COMPLEX_UNAVAILABLE_PREFIX}: ${why}. "${COMPLEX_DAILY_SWITCH_LABEL}" is off, so it does not start on a Daily model. Add a model to the Complex track, turn on "${COMPLEX_DAILY_SWITCH_LABEL}" in Settings > Models > Tracks, or name a model.`;
}

/** How a refused launch of complex work starts when the only model left is a free one. */
export const COMPLEX_FREE_BASELINE_PREFIX = "No model that may take complex work can run now";

/** Why complex work does not start on the free model it would otherwise keep. */
export function complexFreeBaselineMessage(model: string): string {
  return `${COMPLEX_FREE_BASELINE_PREFIX}, and ${model} is a free model, which never takes complex work. Add a model to the Complex track, sign in to a plan in Settings > Models, or name a model.`;
}

const complexWorkRefusals = new WeakSet<object>();

/** A routing refusal raised for complex work, marked so callers never read it from the text. */
function refusingComplexWork(failure: OrchestratorMcpFailure): OrchestratorMcpFailure {
  complexWorkRefusals.add(failure);
  return failure;
}

/** Whether `cause` is `routeWorkerTask` refusing complex work (1934). */
export function refusedComplexWork(cause: unknown): boolean {
  return typeof cause === "object" && cause !== null && complexWorkRefusals.has(cause);
}

/** A caller named the model or provider: a pin, which Auto never touches. */
export function targetPinsModel(target: OrchestratorMcpTarget | undefined): boolean {
  return Boolean(target?.providerInstanceId || target?.driverKind || target?.model);
}

/**
 * Whether Auto may choose this worker's model: nothing named a model, and
 * either the app is already choosing it (a project coordinator's worker) or
 * the caller asked for routing with a task class. Any other thread keeps
 * inheriting its own model, so a lane pinned to one model stays on it.
 */
export function autoRoutingApplies(input: {
  readonly pinned: boolean;
  readonly isCoordinator: boolean;
  readonly taskClass: TaskClass | undefined;
  readonly taskLane?: ModelLane | undefined;
  /** The project starts unnamed workers on its tracks, whoever launches them. */
  readonly tracks?: boolean | undefined;
}): boolean {
  return (
    !input.pinned &&
    (input.tracks === true ||
      input.isCoordinator ||
      input.taskClass !== undefined ||
      input.taskLane !== undefined)
  );
}

/**
 * The routing decision for one worker, or null when neither the model lanes
 * nor Auto have anything to say for the project. `baseline` is the model the
 * app would use otherwise. The lanes go first: a worker starts on the first
 * entry of its lane (complex or routine) that can run now. When the lane is
 * empty, or none of its entries can run, Auto tiers decide if Auto is on.
 * Reads the project's resolved settings, the switch threshold and provider
 * order. The only model call is to the decision model, when one is set up and
 * the rules could not settle the lane or the kind of work; it waits at most
 * two seconds and any failure keeps the rules' answer. The decision is logged
 * whether or not it moved the worker.
 */
export const routeWorkerTask = Effect.fn("project.routeWorkerTask")(function* (input: {
  readonly project: Project;
  readonly baseline: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly task: TaskClassificationInput;
  /** The caller's judgement of the work: complex or routine. */
  readonly laneHint?: ModelLane | undefined;
  readonly runnableInstanceIds?: ReadonlySet<string>;
  /** The settings service a long-lived caller captured; else the current context's. */
  readonly settings?: Option.Option<ServerSettings.ServerSettingsService["Service"]>;
  /** Only an unnamed interactive launch records an automatic return. */
  readonly onCapacityFallback?: (preferred: ModelSelection) => void;
  /** How the decision model is reached; tests pass a fake. */
  readonly decisionFetch?: typeof fetch;
}) {
  const settings =
    input.settings !== undefined && Option.isSome(input.settings)
      ? input.settings
      : yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const preferences = Option.isSome(settings)
    ? yield* settings.value.getSettings.pipe(Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS))
    : DEFAULT_SERVER_SETTINGS;
  const resolved = resolveProjectSettings(preferences, input.project.id, input.project).settings;
  // A project on Tracks routes by its tracks even when nobody saved one: the
  // built-in order, fitted to what is installed here, stands in for an empty
  // track, and each model is tried on every account that runs it, in Sources order.
  const tracks = resolved.threadModelMode === "tracks";
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
  const rule = tracks
    ? {
        ...resolved,
        modelLanes: launchTrackLanes(
          resolved.modelLanes,
          input.providers,
          resolved.defaultModelProviders,
          nowMs,
        ),
      }
    : resolved;
  // On Tracks nobody named the worker's starting model, so a model billed per
  // token or with unknown billing is never what it falls back to.
  const baselineProvider = input.providers.find(
    (provider) => provider.instanceId === input.baseline.instanceId,
  );
  const heldBaseline =
    tracks &&
    baselineProvider !== undefined &&
    isHeldSource(baselineProvider, input.baseline.model);
  const refuseHeldBaseline = () =>
    new OrchestratorMcpFailure({
      code: "model_unavailable",
      message: `No model on this project's tracks can run now, and ${input.baseline.model} here is ${baselineProvider !== undefined && isOpenModelRoute(baselineProvider) ? "an open-model route" : "billed per use"}, so it is never started automatically. Name a model, or sign in to a plan in Settings > Models.`,
    });
  // A Complex track emptied by choice is a setting too: complex work then
  // starts on Daily or is refused, never left to the caller's model unasked.
  // So is the switch turned off: complex work is refused even when the
  // built-in orders fit to nothing here. And a free baseline on Tracks is
  // judged too, as complex work never stays on a free model.
  const freeModel = tracks && isFreeTrackModel({ slug: input.baseline.model });
  const lanesSet =
    rule.modelLanes.complex.length > 0 ||
    rule.modelLanes.routine.length > 0 ||
    rule.learnedModelPreferences.length > 0 ||
    freeModel ||
    (tracks && (isComplexTrackEmpty(rule.modelLanes) || !complexFallsBackToDaily(rule.modelLanes)));
  if (rule.taskRouting.mode !== "auto" && !lanesSet) {
    if (heldBaseline) return yield* refuseHeldBaseline();
    return null;
  }
  const limited = new Set<string>(simulatedUsageLimitInstances(yield* ProviderFallbackEnv));
  // A provider can still read as ready after a failed open or an unreported limit.
  for (const instanceId of yield* heldInstances(nowMs)) limited.add(instanceId);
  const heldSelections = yield* heldLimitSources(nowMs);
  const ruled = classifyTask(input.task);
  // The decision model settles what the rules cannot: a lane nobody named, or
  // a kind of work the keywords left uncertain. Any failure keeps the rules.
  const needsLane =
    lanesSet &&
    input.laneHint === undefined &&
    classifyLane({
      task: input.task,
      classification: ruled,
      preferences: rule.learnedModelPreferences,
    }).source === "rules";
  const needsClass =
    rule.taskRouting.mode === "auto" &&
    input.task.hint === undefined &&
    ruled.confidence === "uncertain";
  const decided: RoutingDecision | null =
    (needsLane || needsClass) && jevConfigFromSettings(preferences.decisionModel) !== null
      ? yield* askDecisionModel(routingDecisionRequest(input.task), {
          timeoutMs: ROUTING_DECISION_TIMEOUT_MS,
          settings,
          ...(input.decisionFetch === undefined ? {} : { send: input.decisionFetch }),
        }).pipe(
          Effect.map(readRoutingDecision),
          Effect.tapError((error) =>
            Effect.logWarning("project.task-routing.decision-model-failed", {
              projectId: input.project.id,
              reason: error.message,
            }),
          ),
          Effect.orElseSucceed(() => null),
        )
      : null;
  const decidedClass = needsClass ? (decided?.taskClass ?? null) : null;
  const classification =
    decidedClass === null
      ? ruled
      : {
          ...ruled,
          taskClass: decidedClass.value,
          confidence: "high" as const,
          signals: [
            `decision model: ${decidedClass.value} ${formatProbability(decidedClass.probability)}`,
            ...ruled.signals,
          ].slice(0, 12),
        };
  const laneDecision =
    needsLane && decided?.lane != null
      ? { lane: decided.lane.value, probability: decided.lane.probability }
      : null;
  const routingInput = {
    preferences: rule.learnedModelPreferences,
    task: input.task,
    classification,
    baseline: input.baseline,
    providers: input.providers,
    nowMs,
    policy: rule.taskRouting,
    switchAtPercent: rule.providerLimitSwitchAtPercent,
    limitedInstanceIds: limited,
    heldSelections,
    ...(input.runnableInstanceIds === undefined
      ? {}
      : { runnableInstanceIds: input.runnableInstanceIds }),
  };
  const first = lanesSet
    ? resolveLaneRouting({
        ...routingInput,
        lanes: rule.modelLanes,
        laneHint: input.laneHint,
        laneDecision,
        // On Tracks an empty Complex is a miss the Daily pass below can answer.
        emptyComplexDecides: tracks,
      })
    : null;
  // Complex work on Tracks with no Complex entry that can run: one pass over
  // Daily when the switch is on, else a refusal that says why (1934). Two
  // straight calls of the resolver, never a loop.
  const complexMiss = tracks && first !== null && !first.found && first.decision.lane === "complex";
  if (complexMiss && !complexFallsBackToDaily(rule.modelLanes))
    return yield* refusingComplexWork(
      new OrchestratorMcpFailure({
        code: "model_unavailable",
        message: complexUnavailableMessage(first.missReason ?? "no Complex model can run now"),
      }),
    );
  const onDaily = complexMiss
    ? dailyPassForComplexWork(first, rule.modelLanes, routingInput)
    : null;
  const rememberHome = () => {
    const home = first?.capacityFallbackFrom;
    if (!home || !tracks || !input.onCapacityFallback) return;
    const source = input.providers.find((p) => p.instanceId === home.instanceId);
    if (source && !isHeldSource(source, home.model) && !isFreeTrackModel({ slug: home.model }))
      input.onCapacityFallback(home);
  };
  if (onDaily !== null) {
    rememberHome();
    yield* logDecision(input.project, onDaily);
    return onDaily;
  }
  // Complex work that neither Complex nor Daily can take never stays on a
  // free model: free models never take complex work (1934 AC-05).
  // It wins over every other reason the baseline cannot run (review round 2).
  const freeBaseline = complexMiss && freeModel;
  const refuseFreeBaseline = () =>
    refusingComplexWork(
      new OrchestratorMcpFailure({
        code: "model_unavailable",
        message: complexFreeBaselineMessage(input.baseline.model),
      }),
    );
  const unavailableBaseline = (lane: TaskRoutingDecision["lane"], why: string) => {
    const failure = new OrchestratorMcpFailure({
      code: "model_unavailable",
      message: `No permitted ${lane} model can run now. Baseline ${input.baseline.model}: ${why}. Update the model lane or learned preference before retrying.`,
    });
    return lane === "complex" ? refusingComplexWork(failure) : failure;
  };
  // A Complex track emptied by choice stands where its list stood: when Daily
  // cannot take the work and the baseline cannot run either, the launch is
  // refused as it was for the built-in order, not left to fail on that model.
  if (
    complexMiss &&
    first.emptyLane === true &&
    isComplexTrackEmpty(rule.modelLanes) &&
    first.baselineUnavailable !== null
  )
    return yield* freeBaseline
      ? refuseFreeBaseline()
      : unavailableBaseline("complex", first.baselineUnavailable);
  // A Complex track with no entry at all is what the lanes had nothing to say
  // about before: Auto, or the caller's model, decides as it did then.
  const lane = first?.emptyLane === true ? null : first;
  if (lane !== null) {
    if (!lane.found && freeBaseline) return yield* refuseFreeBaseline();
    if (!lane.found && lane.baselineUnavailable !== null)
      return yield* unavailableBaseline(lane.decision.lane, lane.baselineUnavailable);
    if (!lane.found && heldBaseline) return yield* refuseHeldBaseline();
    if (lane.found) rememberHome();
    yield* logDecision(input.project, lane.decision);
    return lane.decision;
  }
  if (rule.taskRouting.mode !== "auto") {
    if (heldBaseline) return yield* refuseHeldBaseline();
    if (freeBaseline) return yield* refuseFreeBaseline();
    return null;
  }
  const tiered = resolveTaskRouting({
    policy: rule.taskRouting,
    classification,
    baseline: input.baseline,
    providers: input.providers,
    nowMs,
    switchAtPercent: rule.providerLimitSwitchAtPercent,
    limitedInstanceIds: limited,
    heldSelections,
    preferredProviders: rule.defaultModelProviders,
    ...(input.runnableInstanceIds === undefined
      ? {}
      : { runnableInstanceIds: input.runnableInstanceIds }),
  });
  // Auto kept the baseline: on Tracks that is still nobody's spending choice.
  if (!tiered.moved && heldBaseline) return yield* refuseHeldBaseline();
  if (!tiered.moved && freeBaseline) return yield* refuseFreeBaseline();
  // Auto may not do what the Daily pass refused: move complex work that
  // missed Complex onto a free model. Paid and open-model moves stay under
  // Auto's own spending policy, as before.
  if (complexMiss && tiered.moved && isFreeTrackModel({ slug: tiered.selection.model }))
    return yield* refusingComplexWork(
      new OrchestratorMcpFailure({
        code: "model_unavailable",
        message: complexFreeBaselineMessage(tiered.selection.model),
      }),
    );
  yield* logDecision(input.project, tiered);
  return tiered;
});

/**
 * Complex work started on the Daily track after a Complex miss, or null when
 * no Daily entry that may take complex work can run either. The Daily entries
 * are `dailyForComplexWork`'s, in Daily's order, under the same limits,
 * holds and avoid rules; a learned prefer rule already had its turn. The
 * decision keeps the Complex lane, so a later limit never drops the work to a
 * free model, and its reason says it started on Daily.
 */
function dailyPassForComplexWork(
  first: LaneRoutingResult,
  lanes: {
    readonly complex: ReadonlyArray<ModelSelection>;
    readonly routine: ReadonlyArray<ModelSelection>;
  },
  routingInput: Omit<
    Parameters<typeof resolveLaneRouting>[0],
    "lanes" | "laneHint" | "laneDecision" | "emptyComplexDecides"
  >,
): TaskRoutingDecision | null {
  const daily = dailyForComplexWork(lanes, routingInput.providers);
  if (daily.length === 0) return null;
  // Read as Complex work over the Daily entries: avoid rules for complex work count.
  const second = resolveLaneRouting({
    ...routingInput,
    preferences: routingInput.preferences.filter((rule) => rule.action.kind === "avoid"),
    lanes: { complex: daily, routine: [] },
    laneHint: "complex",
    laneDecision: null,
  });
  if (second === null || !second.found) return null;
  const skipped = [...(first.decision.skipped ?? []), ...(second.decision.skipped ?? [])];
  const why = first.missReason ?? "no Complex model can run now";
  // Only avoid rules went in, so the Daily pick carries no preference of its own.
  return {
    ...second.decision,
    lane: "complex",
    confidence: first.decision.confidence,
    signals: first.decision.signals,
    ...(first.decision.preferenceId === undefined
      ? {}
      : { preferenceId: first.decision.preferenceId }),
    ...(skipped.length === 0 ? {} : { skipped: skipped.slice(0, 8) }),
    reason: `Complex had no model that can run (${why}), so it started on the Daily track: ${laneEntryLabel(routingInput.providers, second.decision.selection)}.`,
  };
}

const logDecision = (project: Project, decision: TaskRoutingDecision) =>
  Effect.logInfo("project.task-routing.decided", {
    projectId: project.id,
    lane: decision.lane ?? null,
    taskClass: decision.taskClass,
    confidence: decision.confidence,
    moved: decision.moved,
    selected: `${decision.selection.instanceId}/${decision.selection.model}`,
    baseline: `${decision.baseline.instanceId}/${decision.baseline.model}`,
    skipped: decision.skipped ?? [],
    reason: decision.reason,
  });

/**
 * The target a routed worker is resolved with: the routed model, the effort
 * the caller named, else the track entry's own, else the one the baseline ran at (mapped to the new model by
 * target resolution) and any options the caller named, never the baseline's
 * own options, which belong to another model. An unmoved decision keeps the
 * original target.
 */
export function routedTarget(
  decision: TaskRoutingDecision,
  original: OrchestratorMcpTarget | undefined,
): OrchestratorMcpTarget | undefined {
  if (!decision.moved) return original;
  // A track entry's saved effort is the person's choice for that model and beats the baseline's.
  const effort =
    original?.effort ??
    modelSelectionEffortValue(decision.selection) ??
    modelSelectionEffortValue(decision.baseline) ??
    undefined;
  return {
    providerInstanceId: decision.selection.instanceId,
    model: decision.selection.model,
    ...(effort === undefined ? {} : { effort }),
    // Options the caller named go with the task; one the routed model cannot take
    // fails resolution, and the worker keeps its baseline.
    ...(original?.options === undefined ? {} : { options: original.options }),
  };
}

/** The worker's own default options (Thinking) on a model Auto moved it to. */
export function routedSelection(
  decision: TaskRoutingDecision,
  resolved: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection {
  return decision.moved ? withDefaultModelOptions(resolved, providers, "worker") : resolved;
}

/**
 * A new worker's model with an effort level: its own, else the track's start
 * level, matched to the nearest level the model offers. Only threads being
 * created pass through here.
 */
export function withStartEffort<T extends { readonly modelSelection: ModelSelection }>(
  target: T,
  providers: ReadonlyArray<ServerProvider>,
  review: boolean,
): T {
  const { model } = target.modelSelection;
  const modelSelection = withTrackEffort(
    target.modelSelection,
    providers,
    trackStartEffort(review ? "review" : "complex", model),
  );
  return modelSelection === target.modelSelection ? target : { ...target, modelSelection };
}

/** The task prompt with the routing plan appended when its input needs steps outside the model. */
export function promptWithRoutingNote(
  prompt: string,
  decision: TaskRoutingDecision | null,
): string {
  const note = decision === null ? null : routingPromptNote(decision);
  return note === null ? prompt : `${prompt}\n\n${note}`;
}
