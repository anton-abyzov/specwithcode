import type {
  EnvironmentId,
  PendingModelReplacement,
  ProjectSettingsOverrides,
  ServerProvider,
  ServerSettings,
  ServerSettingsPatch,
} from "@specweave-studio/contracts";
import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import {
  type ModelReplacementPlan,
  planChangesSomething,
  planModelReplacement,
  type ReplaceModel,
} from "@specweave-studio/shared/modelReplace";

import { type ProjectOverrideEdit, planProjectOverrideEdits } from "./scopedSettings";

/** A machine as the replace reads it: its own settings and catalog, when connected. */
export interface ReplaceEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: {
    readonly settings: ServerSettings;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly environment?: {
      readonly capabilities: {
        readonly projectSettingsOverrides?: boolean | undefined;
        readonly projectSettingsOverrideChanges?: boolean | undefined;
      };
    };
  } | null;
}

/** The plan shape `useRunScopedPlan` runs: one settings write per machine. */
export type ReplaceWritePlan = ReturnType<typeof planProjectOverrideEdits>;

/** Why a machine cannot take the change from this window now; it waits instead. */
export type ReplaceWaitReason = "offline" | "no-settings-write";

export type MachineReplacement =
  | {
      readonly kind: "ready";
      readonly environment: ReplaceEnvironment;
      readonly plan: ModelReplacementPlan;
      /** Null when nothing changes on this machine. */
      readonly write: ReplaceWritePlan | null;
      readonly undo: ReplaceWritePlan | null;
    }
  | {
      readonly kind: "waiting";
      readonly environment: ReplaceEnvironment;
      readonly reason: ReplaceWaitReason;
    };

function onePlan(
  environment: ReplaceEnvironment,
  machine: ServerSettingsPatch,
  edits: ReadonlyArray<ProjectOverrideEdit>,
): ReplaceWritePlan | null {
  const projectPatch =
    edits.length === 0
      ? {}
      : (planProjectOverrideEdits([environment], edits).serverWrites[0]?.patch ?? {});
  const patch = { ...machine, ...projectPatch };
  if (Object.keys(patch).length === 0) return null;
  return {
    clientPatch: {},
    hasClientWrite: false,
    serverWrites: [{ environmentId: environment.environmentId, label: environment.label, patch }],
    unavailableReason: null,
  };
}

/**
 * The writes that carry `plan` out on its own machine, and the writes that put
 * each list back. Only changed lists are written; a project gets back exactly
 * the override value it stored.
 */
export function replacementWrites(
  environment: ReplaceEnvironment,
  plan: ModelReplacementPlan,
): { readonly write: ReplaceWritePlan | null; readonly undo: ReplaceWritePlan | null } {
  const settings = environment.serverConfig?.settings;
  if (settings === undefined || !planChangesSomething(plan)) return { write: null, undo: null };
  const machine = (lists: {
    routine?: ReadonlyArray<unknown>;
    complex?: ReadonlyArray<unknown>;
    reviewers?: ReadonlyArray<unknown>;
  }): ServerSettingsPatch =>
    ({
      ...(lists.routine !== undefined || lists.complex !== undefined
        ? {
            // The whole value, like every track save: each machine keeps its other lane.
            modelLanes: {
              ...settings.modelLanes,
              ...(lists.routine === undefined ? {} : { routine: lists.routine }),
              ...(lists.complex === undefined ? {} : { complex: lists.complex }),
            },
          }
        : {}),
      ...(lists.reviewers === undefined
        ? {}
        : { adversarialReview: { reviewers: lists.reviewers } }),
    }) as ServerSettingsPatch;
  const before = {
    ...(plan.machine.routine === undefined ? {} : { routine: settings.modelLanes.routine }),
    ...(plan.machine.complex === undefined ? {} : { complex: settings.modelLanes.complex }),
    ...(plan.machine.reviewers === undefined
      ? {}
      : { reviewers: settings.adversarialReview.reviewers }),
  };
  const edits = plan.projects.map((project): ProjectOverrideEdit => ({
    environmentId: environment.environmentId,
    projectId: project.projectId,
    set: {
      ...(project.modelLanes === undefined ? {} : { modelLanes: project.modelLanes }),
      ...(project.adversarialReview === undefined
        ? {}
        : { adversarialReview: project.adversarialReview }),
    } as ProjectSettingsOverrides,
  }));
  const undoEdits = plan.projects.map((project): ProjectOverrideEdit => {
    const stored = settings.projectSettingsOverrides[project.projectId];
    return {
      environmentId: environment.environmentId,
      projectId: project.projectId,
      set: {
        ...(project.modelLanes === undefined ? {} : { modelLanes: stored?.modelLanes }),
        ...(project.adversarialReview === undefined
          ? {}
          : { adversarialReview: stored?.adversarialReview }),
      } as ProjectSettingsOverrides,
    };
  });
  return {
    write: onePlan(environment, machine(plan.machine), edits),
    undo: onePlan(environment, machine(before), undoEdits),
  };
}

/**
 * What a replace does on each machine: a preview and its writes where this
 * window can write settings now, else the reason it waits.
 */
export function planMachineReplacements(input: {
  readonly environments: ReadonlyArray<ReplaceEnvironment>;
  /** Machines this window holds settings write on. */
  readonly writable: ReadonlySet<EnvironmentId>;
  readonly from: ReplaceModel;
  readonly to: ReplaceModel;
}): ReadonlyArray<MachineReplacement> {
  return input.environments.map((environment): MachineReplacement => {
    const config = environment.serverConfig;
    if (environment.connection.phase !== "connected" || config === null)
      return { kind: "waiting", environment, reason: "offline" };
    if (!input.writable.has(environment.environmentId))
      return { kind: "waiting", environment, reason: "no-settings-write" };
    const plan = planModelReplacement({
      settings: config.settings,
      providers: config.providers,
      from: input.from,
      to: input.to,
    });
    return { kind: "ready", environment, plan, ...replacementWrites(environment, plan) };
  });
}

/** Waiting requests are dropped after this long. */
export const PENDING_REPLACEMENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The queue without expired requests and without requests no machine waits for. */
export function livePendingReplacements(
  pending: ReadonlyArray<PendingModelReplacement>,
  nowMs: number,
): ReadonlyArray<PendingModelReplacement> {
  return pending.filter(
    (request) =>
      request.waiting.length > 0 &&
      nowMs - Date.parse(request.createdAt) < PENDING_REPLACEMENT_TTL_MS,
  );
}

/** The queue with `environmentId` no longer waiting on request `id`. */
export function settlePendingReplacement(
  pending: ReadonlyArray<PendingModelReplacement>,
  id: string,
  environmentId: EnvironmentId,
): ReadonlyArray<PendingModelReplacement> {
  return pending.flatMap((request) => {
    if (request.id !== id) return [request];
    const waiting = request.waiting.filter((machine) => machine.environmentId !== environmentId);
    return waiting.length === 0 ? [] : [{ ...request, waiting }];
  });
}
