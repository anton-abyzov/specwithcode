import {
  type AuthEnvironmentScope,
  type EnvironmentId,
  type ModelSelection,
  type PendingModelReplacement,
  type ProjectId,
  type ProjectSettingsOverrides,
  requiredScopesForServerSettingsPatch,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@specweave-studio/contracts";
import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import {
  type ModelReplacementPlan,
  planChangesSomething,
  planModelReplacement,
  type ReplaceListOwner,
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
export type ReplaceWaitReason = "offline" | "no-settings-write" | "needs-grant";

export type MachineReplacement =
  | {
      readonly kind: "ready";
      readonly environment: ReplaceEnvironment;
      readonly plan: ModelReplacementPlan;
      /** Null when nothing changes on this machine. */
      readonly write: ReplaceWritePlan | null;
      /** The lists the write changes, for Undo. */
      readonly lists: ReadonlyArray<ReplacedList>;
    }
  | {
      readonly kind: "waiting";
      readonly environment: ReplaceEnvironment;
      readonly reason: ReplaceWaitReason;
    };

/** A list a replace writes: a machine lane, the machine's Review list, or one project's. */
export type ReplaceListKey = "routine" | "complex" | "reviewers";

/** One list a replace changed on its machine: as it was, and as it was written. */
export interface ReplacedList {
  readonly owner: ReplaceListOwner;
  readonly list: ReplaceListKey;
  readonly before: ReadonlyArray<ModelSelection>;
  readonly after: ReadonlyArray<ModelSelection>;
}

function storedList(
  settings: ServerSettings,
  owner: ReplaceListOwner,
  list: ReplaceListKey,
): ReadonlyArray<ModelSelection> | undefined {
  if (owner.kind === "machine")
    return list === "reviewers" ? settings.adversarialReview.reviewers : settings.modelLanes[list];
  const overrides = settings.projectSettingsOverrides[owner.projectId];
  return list === "reviewers"
    ? overrides?.adversarialReview?.reviewers
    : overrides?.modelLanes?.[list];
}

function sameList(
  a: ReadonlyArray<ModelSelection> | undefined,
  b: ReadonlyArray<ModelSelection>,
): boolean {
  return (
    a !== undefined &&
    a.length === b.length &&
    a.every(
      (entry, index) =>
        entry.instanceId === b[index]!.instanceId &&
        entry.model === b[index]!.model &&
        JSON.stringify(entry.options ?? []) === JSON.stringify(b[index]!.options ?? []),
    )
  );
}

/** The lists `plan` changes, with the values stored now. */
export function replacedLists(
  settings: ServerSettings,
  plan: ModelReplacementPlan,
): ReadonlyArray<ReplacedList> {
  const out: ReplacedList[] = [];
  const machine: ReplaceListOwner = { kind: "machine" };
  for (const list of ["routine", "complex", "reviewers"] as const) {
    const after = plan.machine[list];
    if (after !== undefined)
      out.push({ owner: machine, list, before: storedList(settings, machine, list) ?? [], after });
  }
  for (const project of plan.projects) {
    const owner: ReplaceListOwner = { kind: "project", projectId: project.projectId };
    const values: Array<[ReplaceListKey, ReadonlyArray<ModelSelection> | undefined]> = [
      ["routine", project.modelLanes?.routine],
      ["complex", project.modelLanes?.complex],
      ["reviewers", project.adversarialReview?.reviewers],
    ];
    for (const [list, after] of values) {
      const before = storedList(settings, owner, list);
      // The planner hands back the project's whole stored value; only changed lists count.
      if (after !== undefined && before !== undefined && !sameList(before, after))
        out.push({ owner, list, before, after });
    }
  }
  return out;
}

/**
 * One machine's settings write that sets each list in `values` and keeps
 * everything else as the machine stores it now: the other lane, a project's
 * other lists and its other override keys.
 */
function listWrites(
  environment: ReplaceEnvironment,
  values: ReadonlyArray<{
    readonly owner: ReplaceListOwner;
    readonly list: ReplaceListKey;
    readonly value: ReadonlyArray<ModelSelection>;
  }>,
): ReplaceWritePlan | null {
  const settings = environment.serverConfig?.settings;
  if (settings === undefined || values.length === 0) return null;
  const machine = values.filter((value) => value.owner.kind === "machine");
  const lane = (list: ReplaceListKey) => machine.find((value) => value.list === list)?.value;
  const machinePatch = {
    ...(lane("routine") !== undefined || lane("complex") !== undefined
      ? {
          // The whole value, like every track save: the machine keeps its other lane.
          modelLanes: {
            ...settings.modelLanes,
            ...(lane("routine") === undefined ? {} : { routine: lane("routine") }),
            ...(lane("complex") === undefined ? {} : { complex: lane("complex") }),
          },
        }
      : {}),
    ...(lane("reviewers") === undefined
      ? {}
      : { adversarialReview: { reviewers: lane("reviewers") } }),
  } as ServerSettingsPatch;
  const byProject = new Map<ProjectId, Array<(typeof values)[number]>>();
  for (const value of values)
    if (value.owner.kind === "project")
      byProject.set(value.owner.projectId, [
        ...(byProject.get(value.owner.projectId) ?? []),
        value,
      ]);
  const edits = [...byProject].map(([projectId, lists]): ProjectOverrideEdit => {
    const stored = settings.projectSettingsOverrides[projectId];
    const of = (list: ReplaceListKey) => lists.find((value) => value.list === list)?.value;
    const lanes = of("routine") !== undefined || of("complex") !== undefined;
    return {
      environmentId: environment.environmentId,
      projectId,
      set: {
        ...(lanes
          ? {
              modelLanes: {
                ...stored?.modelLanes,
                ...(of("routine") === undefined ? {} : { routine: of("routine") }),
                ...(of("complex") === undefined ? {} : { complex: of("complex") }),
              },
            }
          : {}),
        ...(of("reviewers") === undefined
          ? {}
          : { adversarialReview: { ...stored?.adversarialReview, reviewers: of("reviewers") } }),
      } as ProjectSettingsOverrides,
    };
  });
  const projectPatch =
    edits.length === 0
      ? {}
      : (planProjectOverrideEdits([environment], edits).serverWrites[0]?.patch ?? {});
  const patch = { ...machinePatch, ...projectPatch };
  if (Object.keys(patch).length === 0) return null;
  return {
    clientPatch: {},
    hasClientWrite: false,
    serverWrites: [{ environmentId: environment.environmentId, label: environment.label, patch }],
    unavailableReason: null,
  };
}

/** The write that carries `plan` out on its own machine, and the lists it changes. */
export function replacementWrites(
  environment: ReplaceEnvironment,
  plan: ModelReplacementPlan,
): { readonly write: ReplaceWritePlan | null; readonly lists: ReadonlyArray<ReplacedList> } {
  const settings = environment.serverConfig?.settings;
  if (settings === undefined || !planChangesSomething(plan)) return { write: null, lists: [] };
  const lists = replacedLists(settings, plan);
  return {
    write: listWrites(
      environment,
      lists.map((list) => ({ owner: list.owner, list: list.list, value: list.after })),
    ),
    lists,
  };
}

/**
 * The write that puts back what a replace changed, against what `environment`
 * stores now: a list edited since the replace is left as it is and counted.
 */
export function undoReplacementWrite(
  environment: ReplaceEnvironment | undefined,
  lists: ReadonlyArray<ReplacedList>,
): { readonly write: ReplaceWritePlan | null; readonly kept: number } {
  const settings = environment?.serverConfig?.settings;
  if (
    environment === undefined ||
    settings === undefined ||
    environment.connection.phase !== "connected"
  )
    return { write: null, kept: lists.length };
  const restorable = lists.filter((list) =>
    sameList(storedList(settings, list.owner, list.list), list.after),
  );
  return {
    write: listWrites(
      environment,
      restorable.map((list) => ({ owner: list.owner, list: list.list, value: list.before })),
    ),
    kept: lists.length - restorable.length,
  };
}

// The machines as this window last saw them, for an Undo pressed after the
// dialog closed. `ModelReplaceSync` keeps it current for the window's life.
let latestEnvironments: ReadonlyArray<ReplaceEnvironment> = [];

export function rememberReplaceEnvironments(environments: ReadonlyArray<ReplaceEnvironment>) {
  latestEnvironments = environments;
}

export function currentReplaceEnvironment(
  environmentId: EnvironmentId,
): ReplaceEnvironment | undefined {
  return latestEnvironments.find((environment) => environment.environmentId === environmentId);
}

/** A machine's settings and catalog as its server reports them now, or null when it cannot be read. */
export type ReadLiveConfig = (environmentId: EnvironmentId) => Promise<{
  readonly settings: ServerSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
} | null>;

/**
 * Undo for the machines that saved, built when Undo is pressed from each
 * machine's settings read live, never this window's cached copy: a list
 * another write changed meanwhile is left as it is. Run it under
 * `MODEL_REPLACE_LOCK` so no replace writes between the read and the undo.
 */
export async function undoReplacements(
  saved: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly lists: ReadonlyArray<ReplacedList>;
  }>,
  read: ReadLiveConfig,
): Promise<{ readonly write: ReplaceWritePlan | null; readonly kept: number }> {
  let kept = 0;
  const writes: ReplaceWritePlan[] = [];
  for (const machine of saved) {
    const environment = currentReplaceEnvironment(machine.environmentId);
    const live =
      environment === undefined || environment.connection.phase !== "connected"
        ? null
        : await read(machine.environmentId);
    const result = undoReplacementWrite(
      environment === undefined || live === null ? undefined : withLiveConfig(environment, live),
      machine.lists,
    );
    kept += result.kept;
    if (result.write !== null) writes.push(result.write);
  }
  return { write: writes.length === 0 ? null : combineWrites(writes), kept };
}

/** What the toast's Undo runs, and the lists it leaves because they changed since. */
export function undoFeedback(result: {
  readonly write: ReplaceWritePlan | null;
  readonly kept: number;
}): { readonly plan: ReplaceWritePlan | null; readonly description?: string } {
  if (result.kept === 0) return { plan: result.write };
  return {
    plan: result.write,
    description:
      result.kept === 1
        ? "1 list changed since the replace, or its machine is not connected, and stays as it is."
        : `${result.kept} lists changed since the replace, or their machine is not connected, and stay as they are.`,
  };
}

/** Every machine's write in one plan, so one toast reports them all. */
export function combineWrites(plans: ReadonlyArray<ReplaceWritePlan | null>): ReplaceWritePlan {
  return {
    clientPatch: {},
    hasClientWrite: false,
    serverWrites: plans.flatMap((plan) => plan?.serverWrites ?? []),
    unavailableReason: null,
  };
}

/** `environment` with the settings and catalog its server reported just now. */
export function withLiveConfig(
  environment: ReplaceEnvironment,
  live: { readonly settings: ServerSettings; readonly providers: ReadonlyArray<ServerProvider> },
): ReplaceEnvironment {
  if (environment.serverConfig === null) return environment;
  return {
    ...environment,
    serverConfig: {
      ...environment.serverConfig,
      settings: live.settings,
      providers: live.providers,
    },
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
  /**
   * Whether this window holds `scope` there. An older server takes a project
   * override as its whole entry, which can carry saved scripts, so the write
   * can need more than settings write.
   */
  readonly hasScope?: (environmentId: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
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
    const { write, lists } = replacementWrites(environment, plan);
    const hasScope = input.hasScope;
    const needsGrant =
      write !== null &&
      hasScope !== undefined &&
      write.serverWrites.some((serverWrite) =>
        requiredScopesForServerSettingsPatch(serverWrite.patch).some(
          (scope) => !hasScope(environment.environmentId, scope),
        ),
      );
    if (needsGrant) return { kind: "waiting", environment, reason: "needs-grant" };
    return { kind: "ready", environment, plan, write, lists };
  });
}

/** Waiting requests are dropped after this long. */
/**
 * Held while one window of this device reads, plans and writes a replace on
 * any machine: the reconnect sync and a manual Replace each build whole track
 * lists from one read, so two at once would undo each other.
 */
export const MODEL_REPLACE_LOCK = "specwithcode:model-replace-sync";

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
