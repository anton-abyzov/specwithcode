import {
  isLocalWorkerMachine,
  type ModelLane,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestratorMcpFailure,
  type OrchestratorMcpLaunchNeed,
  type Project,
  type ProjectId,
  projectWorkerMachineOrder,
  type ProviderInteractionMode,
  type RuntimeMode,
  type TaskClass,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import {
  chooseForNeeds,
  type NeedsCandidate,
  type NeedsChoice,
} from "../../../fleet/launchNeeds.ts";
import { thisMachinePlatform } from "../../../fleet/thisMachinePlatform.ts";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { teamRulesOutgoingCarried } from "@specweave-studio/shared/teamRules";
import {
  delegationRefusal,
  mayReturnToOrigin,
  outgoingDelegation,
} from "../../../fleet/workGrantPolicy.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { currentTeamRules, teamRulesForFolder } from "../../../teamRules/TeamRules.ts";
import type { Caller } from "../../threadAccess.ts";
import { fleetPrincipalOf } from "../orchestrator/remote.ts";
import { addToMachineHint, type ExistingCopyOutcome, linkExistingCopy } from "./addToMachine.ts";
import { remotePickedModel } from "./remoteLaunchModel.ts";
import { workGrantOf } from "../../workGrantAccess.ts";

export interface LaunchTargetInput {
  readonly machine?: string | undefined;
  readonly machineProjectId?: ProjectId | undefined;
  readonly reportBack?: boolean | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly scratch?: boolean | undefined;
  readonly title: string;
  readonly modelSelection?: ModelSelection | undefined;
  readonly effort?: string | undefined;
  readonly provider?: string | undefined;
  readonly tier?: string | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly workspaceStrategy?: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined;
  readonly userAskedForWorktree?: boolean | undefined;
  readonly message?: string | undefined;
  readonly attachments?: ReadonlyArray<unknown> | undefined;
  readonly increment?: string | undefined;
  /** What the work needs from its machine, such as an iOS Simulator. */
  readonly needs?: ReadonlyArray<OrchestratorMcpLaunchNeed> | undefined;
  /** The caller's hints for the model pick when it names no model. */
  readonly taskClass?: TaskClass | undefined;
  readonly taskLane?: ModelLane | undefined;
}

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** Why a launch runs where it does, reported to the agent as `placement`. */
export type PlacementReason = "explicit" | "project_worker_machine" | "this_machine" | "needs";

export interface SkippedMachine {
  readonly machine: string;
  readonly reason: string;
}

export interface LaunchCandidate {
  readonly target: RemoteWorkers.MachineTarget;
  readonly reason: PlacementReason;
  /** Why this machine when the work states needs, for the launch result. */
  readonly note?: string | undefined;
  /**
   * Priority tier before load ordering (lower is strictly higher priority,
   * e.g. preferred-fit Mac with Xcode before no-Xcode or unknown-fit peers).
   * Load-based skipping only reorders free vs busy within the same tier.
   */
  readonly tier?: number | undefined;
  /** Original candidate index before load reordering, for post-landing skip notes. */
  readonly originalIndex?: number | undefined;
  /** Fresh busy reasons observed when this candidate was deferred by load. */
  readonly busyReasons?: ReadonlyArray<string> | undefined;
}

export const candidateMachineLabel = (candidate: LaunchCandidate): string =>
  candidate.target.kind === "local" ? "this machine" : candidate.target.machine.label;

/**
 * Computes the final `placement` object AFTER a launch lands on a candidate.
 * Only higher-priority candidates (originalIndex < landed.originalIndex and
 * tier <= landed.tier) that were deferred due to fresh busy load — and were not
 * already tried and failed — are reported as load-skipped. Trailing busy
 * candidates or the landed machine itself are never falsely listed as skipped.
 */
export const finalizePlacement = (input: {
  readonly placed: LaunchPlacement;
  readonly landed: LaunchCandidate | undefined;
  readonly attemptSkipped: ReadonlyArray<SkippedMachine>;
  readonly explicit: boolean;
}): {
  readonly machine: string;
  readonly reason: PlacementReason;
  readonly note?: string | undefined;
  readonly skipped: ReadonlyArray<SkippedMachine>;
} => {
  const { placed, landed, attemptSkipped, explicit } = input;
  if (landed === undefined) {
    return {
      machine: "this machine",
      reason: explicit ? "explicit" : "this_machine",
      skipped: attemptSkipped,
    };
  }
  const alreadySkipped = new Set(attemptSkipped.map((entry) => entry.machine));
  const landedIndex = landed.originalIndex;
  const landedTier = landed.tier ?? 0;
  const loadSkippedCandidates =
    explicit || landedIndex === undefined
      ? []
      : placed.candidates
          .filter(
            (candidate) =>
              candidate !== landed &&
              candidate.originalIndex !== undefined &&
              candidate.originalIndex < landedIndex &&
              (candidate.tier ?? 0) <= landedTier &&
              candidate.busyReasons !== undefined &&
              candidate.busyReasons.length > 0 &&
              !alreadySkipped.has(candidateMachineLabel(candidate)),
          )
          .toSorted((left, right) => (left.originalIndex ?? 0) - (right.originalIndex ?? 0));

  const loadSkipped: ReadonlyArray<SkippedMachine> = loadSkippedCandidates.map((candidate) => ({
    machine: candidateMachineLabel(candidate),
    reason: `Busy (${candidate.busyReasons!.join(", ")})`,
  }));
  const skipped = [...attemptSkipped, ...loadSkipped];
  const allAvailableBusy =
    !explicit &&
    landed.busyReasons !== undefined &&
    landed.busyReasons.length > 0 &&
    placed.candidates.every(
      (candidate) =>
        alreadySkipped.has(candidateMachineLabel(candidate)) ||
        (candidate.busyReasons !== undefined && candidate.busyReasons.length > 0),
    );
  const loadNote =
    loadSkippedCandidates.length > 0
      ? `Skipped busy ${loadSkippedCandidates.length === 1 ? "machine" : "machines"}: ${loadSkippedCandidates
          .map(
            (candidate) =>
              `${candidateMachineLabel(candidate)} (${candidate.busyReasons!.join(", ")})`,
          )
          .join("; ")}.`
      : allAvailableBusy
        ? `All available worker machines are currently busy; using ${candidateMachineLabel(landed)} (${landed.busyReasons!.join(", ")}).`
        : !explicit && landed.busyReasons !== undefined && landed.busyReasons.length > 0
          ? `Using ${candidateMachineLabel(landed)} despite current load (${landed.busyReasons!.join(", ")}).`
          : undefined;
  const note =
    landed.note !== undefined && loadNote !== undefined
      ? `${landed.note} ${loadNote}`
      : (landed.note ?? loadNote);
  return {
    machine: candidateMachineLabel(landed),
    reason: explicit
      ? "explicit"
      : landed.target.kind === "local"
        ? landed.reason === "needs"
          ? "needs"
          : "this_machine"
        : landed.reason,
    ...(note === undefined ? {} : { note }),
    skipped,
  };
};

/**
 * Where a launch may run, best first. `strict`: the project's list leaves this
 * machine out, so a launch none of the candidates takes fails instead of
 * running here.
 */
export interface LaunchPlacement {
  readonly candidates: ReadonlyArray<LaunchCandidate>;
  readonly skipped: ReadonlyArray<SkippedMachine>;
  readonly strict: boolean;
}

/**
 * Failures that prove the other machine started nothing, so the next
 * candidate may take the thread. A launch whose outcome is unknown is never
 * retried elsewhere.
 */
const PLACEMENT_SKIPPABLE = new Set<OrchestratorMcpFailure["code"]>([
  "unknown_machine",
  "machine_unreachable",
  "machine_identity_mismatch",
  "machine_not_authorized",
  "machine_unsupported",
  "project_unavailable_on_machine",
  "project_ambiguous_on_machine",
  "model_unavailable_on_machine",
  "outside_grant_scope",
  "account_not_allowed",
  "delegation_cycle",
  "delegation_limit",
]);

export const placementSkippable = (error: unknown): error is OrchestratorMcpFailure =>
  Schema.is(OrchestratorMcpFailure)(error) && PLACEMENT_SKIPPABLE.has(error.code);

/**
 * Where a launch runs: the machine the agent named (refused, never
 * substituted, when it cannot take the thread); else, for the project's
 * coordinator, the project's worker machines in the user's order, where
 * "local" is this machine; else this machine, the coordinator's own. A listed
 * machine that cannot be resolved is skipped with its reason here, and one
 * that refuses the launch is skipped by the caller, so one machine being out
 * does not stop the project.
 */
const isLocalOnlyLaunch = (input: LaunchTargetInput): boolean =>
  input.effort !== undefined ||
  input.provider !== undefined ||
  input.tier !== undefined ||
  (input.attachments !== undefined && input.attachments.length > 0);

export const launchTarget = Effect.fn("mcp.launchTarget")(function* (
  context: Caller,
  input: LaunchTargetInput,
  project: Project | undefined,
) {
  const placement = yield* usualLaunchTarget(context, input, project);
  const needs = input.needs ?? [];
  const placed = needs.length === 0 ? placement : yield* placeByNeeds(needs, placement, project);
  const shouldEvaluateLoad =
    input.machine === undefined && !isLocalOnlyLaunch(input) && placed.candidates.length > 0;
  return shouldEvaluateLoad ? yield* orderByLoad(placed) : placed;
});

/**
 * Reorders free vs busy candidates strictly within each placement tier using
 * ONLY already-cached remote probes (never issues blocking network probes on
 * launch) plus this machine's local load sample. Busy machines stay as trailing
 * fallbacks inside their tier, and `placement.skipped` is intentionally left
 * untouched until a candidate actually lands (`finalizePlacement`).
 */
const orderByLoad = Effect.fn("mcp.orderByLoad")(function* (placement: LaunchPlacement) {
  const remote = yield* RemoteWorkers.RemoteWorkers;
  const cachedFacts =
    remote.cachedMachineFacts === undefined
      ? new Map<string, RemoteWorkers.CachedMachineFacts>()
      : yield* remote.cachedMachineFacts;
  const hasLocal = placement.candidates.some((candidate) => candidate.target.kind === "local");
  const localFacts =
    hasLocal && remote.localMachineFacts !== undefined
      ? yield* remote.localMachineFacts
      : undefined;

  const annotated: Array<LaunchCandidate> = placement.candidates.map((candidate, index) => {
    const load =
      candidate.target.kind === "local"
        ? localFacts?.load
        : cachedFacts.get(candidate.target.machine.environmentId)?.load;
    const busyReasons =
      load?.busy === true && load.busyReasons.length > 0 ? load.busyReasons : undefined;
    return {
      ...candidate,
      tier: candidate.tier ?? 0,
      originalIndex: index,
      ...(busyReasons === undefined ? {} : { busyReasons }),
    };
  });

  // Preserve tier order (non-decreasing) while moving busy candidates after
  // free/unknown candidates within each tier, keeping saved order in each half.
  const tiers: Array<number> = [];
  for (const candidate of annotated) {
    const tier = candidate.tier ?? 0;
    if (!tiers.includes(tier)) tiers.push(tier);
  }
  const reordered: Array<LaunchCandidate> = [];
  for (const tier of tiers) {
    const group = annotated.filter((candidate) => (candidate.tier ?? 0) === tier);
    const free = group.filter((candidate) => candidate.busyReasons === undefined);
    const busy = group.filter((candidate) => candidate.busyReasons !== undefined);
    reordered.push(...free, ...busy);
  }
  return {
    ...placement,
    candidates: reordered,
  } satisfies LaunchPlacement;
});

const usualLaunchTarget = Effect.fn("mcp.usualLaunchTarget")(function* (
  context: Caller,
  input: LaunchTargetInput,
  project: Project | undefined,
) {
  const remote = yield* RemoteWorkers.RemoteWorkers;
  if (input.machine !== undefined)
    return {
      candidates: [{ target: yield* remote.resolveMachine(input.machine), reason: "explicit" }],
      skipped: [],
      strict: true,
    } satisfies LaunchPlacement;
  const here: LaunchPlacement = {
    candidates: [{ target: { kind: "local" }, reason: "this_machine" }],
    skipped: [],
    strict: false,
  };
  const isCoordinator =
    context.caller !== undefined &&
    project !== undefined &&
    project.workspaceSettings?.coordinatorThreadId === context.caller.id;
  if (!isCoordinator) return here;
  const order = projectWorkerMachineOrder(project.workspaceSettings, context.scope.environmentId);
  if (order.length === 1 && isLocalWorkerMachine(order[0]!)) return here;
  if (input.scratch === true) {
    if (isLocalWorkerMachine(order[0]!)) return here;
    return yield* invalid(
      'This project\'s workers run on another machine, and scratch threads run here. Pass machine:"local" with scratch to start one here.',
    );
  }
  const candidates: LaunchCandidate[] = [];
  const skipped: SkippedMachine[] = [];
  for (const configured of order) {
    if (isLocalWorkerMachine(configured)) {
      candidates.push({ target: { kind: "local" }, reason: "this_machine" });
      continue;
    }
    const resolved = yield* remote.resolveMachine(configured.machineId).pipe(Effect.result);
    if (resolved._tag === "Failure") {
      skipped.push({ machine: configured.machineId, reason: resolved.failure.message });
      continue;
    }
    // The setting pins the machine it was saved for; a fleet entry re-pointed elsewhere is not it.
    if (
      resolved.success.kind === "remote" &&
      resolved.success.machine.environmentId !== configured.environmentId
    ) {
      skipped.push({
        machine: resolved.success.machine.label,
        reason: `${resolved.success.machine.label} is now a different machine than the one chosen for this project's workers; the user can choose it again in project settings.`,
      });
      continue;
    }
    candidates.push({
      target: resolved.success,
      reason: resolved.success.kind === "remote" ? "project_worker_machine" : "this_machine",
    });
  }
  return {
    candidates,
    skipped,
    strict: !order.some(isLocalWorkerMachine),
  } satisfies LaunchPlacement;
});

/**
 * Keeps the usual order but only machines that can do the work: a named
 * machine known not to qualify is refused. Without one, the usual candidates
 * (the project's worker machines, or this machine) keep the work when one of
 * them reports the need; only when none does, the other connected machines
 * this one may start work on are used, and the note says so. Machines that
 * report the need come before ones that have not said. Nothing falls back to a
 * machine known not to qualify, so the result is strict. The machine chosen
 * still authorizes the launch itself.
 */
const placeByNeeds = Effect.fn("mcp.placeByNeeds")(function* (
  needs: ReadonlyArray<OrchestratorMcpLaunchNeed>,
  usual: LaunchPlacement,
  project: Project | undefined,
) {
  const remote = yield* RemoteWorkers.RemoteWorkers;
  const local = yield* thisMachinePlatform;
  const listed = yield* remote.listMachines({ projectId: project?.id, probe: true });
  const candidate = (launch: LaunchCandidate): NeedsCandidate<LaunchCandidate> => {
    if (launch.target.kind === "local")
      return { key: "local", label: "this machine", platform: local, value: launch };
    const id = launch.target.machine.id;
    return {
      key: id,
      label: launch.target.machine.label,
      platform: listed.machines.find((row) => row.id === id)?.platform,
      value: launch,
    };
  };
  const connected = listed.machines
    .filter(
      (row) =>
        (row.status === "ready" || row.status === "grant_expiring") &&
        row.reachable !== false &&
        row.teamRulesRefused === undefined,
    )
    .map((row) =>
      candidate({
        target: {
          kind: "remote",
          machine: { id: row.id, label: row.label, environmentId: row.environmentId },
        },
        reason: "needs",
      }),
    );
  const here = candidate({ target: { kind: "local" }, reason: "needs" });
  const explicit = usual.candidates.find((launch) => launch.reason === "explicit");
  const choice = chooseForNeeds({
    needs,
    explicit: explicit === undefined ? undefined : candidate(explicit),
    preferred: explicit === undefined ? usual.candidates.map(candidate) : [here],
    fallback: [...connected, here],
  });
  if (!choice.ok) return yield* invalid(choice.message);
  return {
    candidates: choice.chosen.map((chosen) => ({
      ...chosen.candidate.value,
      note: chosen.note,
      tier: needsChoiceTier(needs, chosen),
    })),
    skipped: [...usual.skipped, ...choice.skipped],
    strict: true,
  } satisfies LaunchPlacement;
});

const needsChoiceTier = (
  needs: ReadonlyArray<OrchestratorMcpLaunchNeed>,
  choice: NeedsChoice<LaunchCandidate>,
): number => {
  const platform = choice.candidate.platform;
  const xRank =
    needs.includes("macos") && platform?.os === "darwin"
      ? platform.xcodeBuild === undefined
        ? 1
        : platform.xcodeBuild
          ? 0
          : 2
      : 0;
  if (choice.fit === "yes") return xRank;
  return choice.candidate.value.reason === "needs" ? 11 : 10;
};

/** The refusal when no machine in the project's list could take a launch. */
export const noWorkerMachineFailure = (skipped: ReadonlyArray<SkippedMachine>, byNeeds = false) => {
  const reasons =
    skipped.length > 0
      ? `: ${skipped.map((entry) => `${entry.machine}: ${entry.reason}`).join("; ")}`
      : ".";
  return new OrchestratorMcpFailure({
    code: "machine_unreachable",
    message: byNeeds
      ? `No machine that can do this work could take the thread${reasons} Nothing was started. Tell the user in one line; studio_machine_list shows which machines are connected.`
      : `None of this project's worker machines could take the thread${reasons} The project's list leaves this machine out, so nothing started here. Tell the user in one line, and offer to run it here with machine:"local".`,
  });
};

/**
 * The unnamed model already picked for a launch request. Placement calls
 * `launchRemote` once per candidate machine with the same params, and the pick
 * (which may ask the decision model) does not depend on the machine.
 */
const pickedModels = new WeakMap<
  LaunchTargetInput,
  { readonly selection: ModelSelection | undefined }
>();

/**
 * The title of the project a calling thread works in, sent with its launches as
 * display text. None for a chat (the "No project" folder) or an unreadable project.
 */
const projectLabelOf = (caller: { readonly projectId: ProjectId }) =>
  Effect.gen(function* () {
    const folders = yield* Effect.serviceOption(ManagedProjectFolders.ManagedProjectFolders);
    if (Option.isSome(folders) && (yield* folders.value.isScratch(caller.projectId)))
      return undefined;
    const projects = yield* ProjectService.ProjectService;
    const found = Option.getOrUndefined(yield* projects.getById(caller.projectId));
    const title = found?.title.replace(/\s+/g, " ").trim();
    return title === undefined || title.length === 0 ? undefined : title.slice(0, 200);
  }).pipe(Effect.orElseSucceed(() => undefined));

/**
 * Starts the thread on another machine. A thread caller's worker is followed
 * and reports back to it; an outside MCP client's is not (it reads and waits
 * on the thread instead), and runs within the lower of the client's approved
 * access and the machine's grant. With no project, or `scratch`, the thread
 * runs in a scratch folder there.
 */
export const launchRemote = Effect.fn("mcp.launchRemote")(function* (input: {
  readonly context: Caller;
  readonly machine: RemoteWorkers.MachineTarget & { readonly kind: "remote" };
  readonly params: LaunchTargetInput;
  readonly assistantWorker?: boolean;
  readonly project: Project | undefined;
  readonly commandId: string;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}) {
  const { context, params } = input;
  const principal = yield* fleetPrincipalOf(context, "act");
  // A project named here that is not here is an error, never a scratch launch there.
  if (params.projectId !== undefined && input.project === undefined)
    return yield* invalid("The project was not found.");
  // No project here: the one named there, else a scratch folder there.
  const scratch = params.scratch === true || input.project === undefined;
  if (
    params.scratch === true &&
    (params.projectId !== undefined ||
      params.machineProjectId !== undefined ||
      params.workspaceStrategy !== undefined)
  )
    return yield* invalid(
      "scratch:true runs in a scratch folder on that machine; omit projectId, machineProjectId and workspaceStrategy.",
    );
  if ((params.attachments ?? []).length > 0)
    return yield* invalid(
      "Attachments cannot be sent to another machine; describe the files in message or launch here.",
    );
  const project = scratch ? undefined : input.project;
  const caller = principal.kind === "thread" ? principal.caller : undefined;
  const isCoordinator =
    caller !== undefined && project?.workspaceSettings?.coordinatorThreadId === caller.id;
  const remote = yield* RemoteWorkers.RemoteWorkers;
  // Work that reached this machine from another carries its path on, so no
  // chain of launches can come back to a machine it passed through. A
  // client's launch starts a path here.
  const grants = yield* WorkGrants.WorkGrants;
  const origin =
    caller === undefined
      ? undefined
      : yield* grants.originOf(caller).pipe(
          Effect.mapError(
            () =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message:
                  "This machine could not read where this thread's work came from. Try again.",
              }),
          ),
        );
  const storage = () =>
    new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "This machine could not read who may run work on it. Try again.",
    });
  const outgoing = outgoingDelegation({
    localEnvironmentId: context.scope.environmentId,
    targetEnvironmentId: input.machine.machine.environmentId,
    origin,
    returnToOrigin:
      origin !== undefined &&
      mayReturnToOrigin({
        grant: yield* grants
          .forCoordinator(origin.coordinatorEnvironmentId)
          .pipe(Effect.mapError(storage)),
        origin,
        targetEnvironmentId: input.machine.machine.environmentId,
      }),
    carried: teamRulesOutgoingCarried(
      yield* teamRulesForFolder(caller?.worktreePath ?? project?.workspaceRoot),
      caller?.origin?.carried,
      context.scope.environmentId,
    ),
  });
  if (!outgoing.ok)
    return yield* new OrchestratorMcpFailure({
      code: outgoing.code,
      message: delegationRefusal(
        outgoing,
        new Map([...(yield* remote.machineLabels), [context.scope.environmentId, "this machine"]]),
      ),
    });
  // Picked once per request: a retry in a copy linked a moment ago, and each
  // machine placement tries, is the same project and task.
  const picked = pickedModels.get(params);
  const pickedModelSelection =
    params.modelSelection !== undefined
      ? undefined
      : picked !== undefined
        ? picked.selection
        : yield* remotePickedModel({
            project,
            callerModel: caller?.modelSelection ?? undefined,
            isCoordinator,
            title: params.title,
            message: params.message,
            taskClass: params.taskClass,
            taskLane: params.taskLane,
            grantAccounts: (yield* workGrantOf(context))?.grant.accounts,
          });
  pickedModels.set(params, { selection: pickedModelSelection });
  // A helper on a machine without this project still names it there.
  const callerProjectLabel = caller === undefined ? undefined : yield* projectLabelOf(caller);
  const launch = (localProject: Project | undefined = project) =>
    remote.launch({
      machine: input.machine.machine,
      commandId: input.commandId,
      ...(caller === undefined ? {} : { callerThreadId: caller.id }),
      launchedBy: principal.launchedBy,
      localProject,
      // A scratch launch from a project thread stays on that project's page here.
      ...(localProject === undefined && caller !== undefined
        ? { listedUnder: caller.projectId }
        : {}),
      machineProjectId: params.scratch === true ? undefined : params.machineProjectId,
      title: params.title,
      explicitModelSelection: params.modelSelection,
      // What the caller itself runs on: the model a thread there started on
      // before the project's models picked one, and still the one after them.
      inheritedModelSelection:
        (isCoordinator
          ? project?.defaultModelSelection
          : (caller?.modelSelection ?? project?.defaultModelSelection)) ?? undefined,
      pickedModelSelection,
      runtimeMode: input.runtimeMode,
      requestedRuntimeMode: params.runtimeMode,
      interactionMode: input.interactionMode,
      workspaceStrategy: params.workspaceStrategy,
      // Never forwarded: an older worker would let it override its own Use worktrees switch.
      userAskedForWorktree: false,
      message: params.message,
      // Resolved by the machine that runs the thread, against its own checkout.
      increment: params.increment,
      // Decides there, with the increment, whether the thread gets a worktree (1731).
      taskClass: params.taskClass,
      // Only a thread here can be woken when its worker finishes.
      reportBack: principal.kind === "thread" && (params.reportBack ?? true),
      delegation: input.assistantWorker
        ? {
            ...outgoing.delegation,
            singleHop: true,
            carried: {
              ...(outgoing.delegation.carried ?? {
                owner: "Persi",
                from: context.scope.environmentId,
              }),
              ceiling: "approval-required",
              workerPolicyCeiling: outgoing.delegation.carried?.ceiling ?? null,
            },
          }
        : outgoing.delegation,
      // Display text for the badge there: the client's name, or the thread here.
      originHint:
        principal.kind === "client"
          ? { clientLabel: principal.client.label }
          : {
              parentThreadId: principal.caller.id,
              ...(callerProjectLabel === undefined ? {} : { projectLabel: callerProjectLabel }),
            },
    });
  if (project === undefined) return yield* launch();
  const machine = input.machine.machine;
  const hinted = (error: OrchestratorMcpFailure, extra: string) =>
    new OrchestratorMcpFailure({ code: error.code, message: `${error.message} ${extra}` });
  return yield* launch().pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (error.code !== "project_unavailable_on_machine") return yield* error;
        // The repository may already be a project of its own there, added on that
        // machine separately, so every machine lists it twice. Link that copy into
        // this project and launch in it. Work another machine started here cannot
        // change projects elsewhere, and a person's explicit choice there is kept.
        // Only when this project has nothing there at all: a listed member that could
        // not be read or no longer matches (the person unlinked it there, or that
        // machine is briefly out), or a saved project for that machine, is not a
        // missing copy, and linking another one would undo their choice.
        const logical = project.workspaceSettings?.logicalProject;
        const listedThere =
          logical?.members.some((member) => member.environmentId === machine.environmentId) ===
            true || RemoteWorkers.savedWorkerMachine(project, machine)?.projectId != null;
        if (listedThere)
          return yield* hinted(
            error,
            `This project is already on ${machine.label}, and it cannot be used now: that machine may be briefly out, or the project was moved or unlinked there. Do not add it again. Check studio_machine_list, try again later, or ask the user to relink it (its sidebar menu > Link…).`,
          );
        // A machineProjectId naming an unlinked copy of this repository is linked too,
        // and only that one: launching in it is refused until it is.
        const named = params.scratch === true ? undefined : params.machineProjectId;
        const linkable = logical != null && (yield* workGrantOf(context)) === undefined;
        const existing = linkable
          ? yield* linkExistingCopy({ project, machine, copyId: named }).pipe(
              Effect.catch(() => Effect.succeed({ kind: "none" } as ExistingCopyOutcome)),
            )
          : ({ kind: "none" } as ExistingCopyOutcome);
        const projects = yield* ProjectService.ProjectService;
        const reread = projects.getById(project.id).pipe(
          Effect.map(Option.getOrUndefined),
          Effect.orElseSucceed(() => undefined),
        );
        if (existing.kind === "linked")
          // The link added that machine's copy to this project's members.
          return yield* launch((yield* reread) ?? project);
        if (existing.kind === "unlinked") {
          // Another launch may have linked the same copy a moment ago.
          const fresh = yield* reread;
          if (
            fresh?.workspaceSettings?.logicalProject?.members.some(
              (member) =>
                member.environmentId === machine.environmentId &&
                member.projectId === existing.copy.id,
            )
          )
            return yield* launch(fresh);
        }
        if (existing.kind === "ambiguous")
          return yield* hinted(
            error,
            `${machine.label} has several projects of this repository: ${existing.candidates
              .map((copy) => `${copy.title} (${copy.id}, ${copy.workspaceRoot})`)
              .join(
                ", ",
              )}. Ask the user which one to link (its sidebar menu > Link…), then launch again.`,
          );
        // studio_project_add_to_machine would return this same copy, so it is not offered.
        if (existing.kind === "unlinked")
          return yield* hinted(
            error,
            `${machine.label} has this repository as a separate project, ${existing.copy.title} (${existing.copy.id}), not linked to this one. ${existing.problem} Do not call studio_project_add_to_machine for it: that finds this same project.`,
          );
        if (named !== undefined)
          return yield* hinted(
            error,
            `${named} on ${machine.label} is not this project's repository, so it cannot be linked. studio_machine_list shows this project on ${machine.label}, if it has it. ${addToMachineHint(machine, project.id)}`,
          );
        // A project that is not there yet can be put there over MCP.
        return yield* hinted(error, addToMachineHint(machine, project.id));
      }),
    ),
  );
});
