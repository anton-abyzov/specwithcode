/**
 * The parts of a project's model setup and where each one's value comes
 * from (1733). A project follows its machine's global model settings part by
 * part; a part becomes the project's own only when it is changed there. This
 * module reads, per part, which machines hold the project's own value and
 * which follow, so the Models page can say so and reset one part at a time.
 */
import {
  complexFallsBackToDaily,
  type EnvironmentId,
  isComplexTrackEmpty,
  type ModelLanes,
  type ProjectScopedServerSettingKey,
  type ProjectSettingsOverrides,
  type ServerSettings,
} from "@specweave-studio/contracts";

import {
  planProjectPartsClear,
  planScopedSettingsClear,
  type ProjectPartField,
  type WholeKeyReset,
} from "../settings/scopedSettings";

export const PROJECT_MODEL_PART_IDS = [
  "daily",
  "complex",
  "reviewOrder",
  "autoReview",
  "reviewDepth",
  "limits",
  "advisor",
] as const;
export type ProjectModelPartId = (typeof PROJECT_MODEL_PART_IDS)[number];

export const PROJECT_MODEL_PART_LABELS: Readonly<Record<ProjectModelPartId, string>> = {
  daily: "Daily track",
  complex: "Complex track",
  reviewOrder: "Reviewer order",
  autoReview: "Automatic review",
  reviewDepth: "Review depth",
  limits: "When a limit hits",
  advisor: "Advisor",
};

/** The settings keys "When a limit hits" covers; the part is the project's own when it holds any. */
export const PROJECT_LIMIT_PART_KEYS = [
  "providerLimitAction",
  "providerLimitFallbackModelSelection",
  "providerLimitFallbackModels",
  "providerLimitFallbackListOnly",
  "providerLimitExcludedModels",
  "providerLimitSwitchAtPercent",
  "providerLimitWaitUnderMinutes",
  "providerLimitRedeemResets",
  "autoApproveSubscriptionChange",
  "providerLimitSpendCredits",
  "providerLimitUseApiCredits",
  "providerLimitMachineTargets",
  "providerLimitTargetOrder",
  "providerLimitUnknownUsageEligible",
] as const satisfies ReadonlyArray<ProjectScopedServerSettingKey>;

/** Where a part is stored: one field of a field-wise key, or whole keys. */
export const PROJECT_MODEL_PART_STORAGE: Readonly<
  Record<
    ProjectModelPartId,
    ProjectPartField | { readonly keys: ReadonlyArray<ProjectScopedServerSettingKey> }
  >
> = {
  daily: { key: "modelLanes", field: "routine" },
  // The Complex card also holds the "Use Daily when Complex has no model" switch (1934).
  complex: { key: "modelLanes", field: "complex", also: ["complexFallsBackToDaily"] },
  reviewOrder: { key: "adversarialReview", field: "reviewers" },
  autoReview: { key: "adversarialReview", field: "autoOnFeatureComplete" },
  reviewDepth: { key: "adversarialReview", field: "tier" },
  limits: { keys: PROJECT_LIMIT_PART_KEYS },
  advisor: { keys: ["advisor"] },
};

/** The settings keys a part's save or reset can change, for the Undo snapshot. */
export function projectModelPartKeys(
  part: ProjectModelPartId,
): ReadonlyArray<ProjectScopedServerSettingKey> {
  const storage = PROJECT_MODEL_PART_STORAGE[part];
  return "keys" in storage ? storage.keys : [storage.key];
}

/** One machine's copy of the project, as the settings scope resolves it. */
export interface ProjectModelPartTarget {
  readonly environmentId: EnvironmentId;
  /** The machine's name. */
  readonly label: string;
  /** The project's effective settings there. */
  readonly settings: ServerSettings;
  /** The project's raw override entry there; absent means it holds nothing. */
  readonly overrides?: ProjectSettingsOverrides | undefined;
  /** The machine's own settings, which the project follows. */
  readonly global: ServerSettings;
}

export interface ProjectModelPartMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly value: unknown;
}

export interface ProjectModelPartState {
  readonly id: ProjectModelPartId;
  /** Machines where the part is the project's own, with the value they hold. */
  readonly owners: readonly ProjectModelPartMachine[];
  /** Machines where the part follows global, with the global value there. */
  readonly followers: readonly ProjectModelPartMachine[];
  readonly owned: boolean;
  /** Owned on some machines only, or owned with different values. */
  readonly split: boolean;
  /** The value in effect on the machine in view. */
  readonly resolved: unknown;
  /** The global value on the machine in view. */
  readonly global: unknown;
  /** Every owning machine holds exactly what its global is now. */
  readonly sameAsGlobal: boolean;
  /** The machines' global values for this part differ. */
  readonly globalDiffers: boolean;
  /** What an editor starts from: the view's own value, else the first owner's, else global. */
  readonly seed: unknown;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The Complex part's value: its list, and its empty state and Daily switch
 * only when they differ from the defaults, so a part without them compares
 * as before.
 */
export interface ComplexPartValue {
  readonly complex: ModelLanes["complex"];
  readonly complexEmpty?: true;
  readonly complexFallsBackToDaily?: false;
}

export function complexPartValue(lanes: ModelLanes | undefined): ComplexPartValue {
  return {
    complex: lanes?.complex ?? [],
    ...(isComplexTrackEmpty(lanes) ? { complexEmpty: true as const } : {}),
    ...(complexFallsBackToDaily(lanes) ? {} : { complexFallsBackToDaily: false as const }),
  };
}

/** The fields a Use everywhere save writes for the Complex part, from what the view shows. */
export function complexPartFields(value: unknown): Readonly<Record<string, unknown>> {
  const part = value as Partial<ComplexPartValue> | undefined;
  return {
    complex: part?.complex ?? [],
    complexEmpty: part?.complexEmpty === true,
    complexFallsBackToDaily: part?.complexFallsBackToDaily !== false,
  };
}

function partValue(part: ProjectModelPartId, settings: ServerSettings): unknown {
  if (part === "complex") return complexPartValue(settings.modelLanes);
  const storage = PROJECT_MODEL_PART_STORAGE[part];
  if ("keys" in storage)
    return storage.keys.length === 1
      ? settings[storage.keys[0]!]
      : Object.fromEntries(storage.keys.map((key) => [key, settings[key]]));
  const value: unknown = settings[storage.key];
  return (value as Record<string, unknown> | undefined)?.[storage.field];
}

/** Whether a project's override entry holds this part. */
export function ownsProjectModelPart(
  part: ProjectModelPartId,
  overrides: ProjectSettingsOverrides | undefined,
): boolean {
  if (overrides === undefined) return false;
  const storage = PROJECT_MODEL_PART_STORAGE[part];
  if ("keys" in storage)
    return storage.keys.some((key) => {
      const value: unknown = overrides[key];
      if (value === undefined) return false;
      // A field-wise key with no field left holds nothing.
      return key === "advisor"
        ? typeof value === "object" &&
            value !== null &&
            Object.values(value).some((field) => field !== undefined)
        : true;
    });
  const own: unknown = overrides[storage.key];
  return (
    typeof own === "object" &&
    own !== null &&
    [storage.field, ...(storage.also ?? [])].some(
      (field) => (own as Record<string, unknown>)[field] !== undefined,
    )
  );
}

/**
 * One part across the project's connected machines. `viewEnvironmentId` is
 * the machine whose values the page shows; it falls back to the first target.
 */
export function describeProjectModelPart(
  part: ProjectModelPartId,
  targets: readonly ProjectModelPartTarget[],
  viewEnvironmentId: EnvironmentId | null,
): ProjectModelPartState {
  const view =
    targets.find((target) => target.environmentId === viewEnvironmentId) ?? targets[0] ?? null;
  const owners: ProjectModelPartMachine[] = [];
  const followers: ProjectModelPartMachine[] = [];
  for (const target of targets) {
    if (ownsProjectModelPart(part, target.overrides))
      owners.push({
        environmentId: target.environmentId,
        label: target.label,
        value: partValue(part, target.settings),
      });
    else
      followers.push({
        environmentId: target.environmentId,
        label: target.label,
        value: partValue(part, target.global),
      });
  }
  const owned = owners.length > 0;
  const firstOwner = owners[0];
  const viewOwner = owners.find((owner) => owner.environmentId === view?.environmentId);
  const globals = targets.map((target) => partValue(part, target.global));
  return {
    id: part,
    owners,
    followers,
    owned,
    split:
      owned &&
      (followers.length > 0 || owners.some((owner) => !same(owner.value, firstOwner?.value))),
    resolved: view ? partValue(part, view.settings) : undefined,
    global: view ? partValue(part, view.global) : undefined,
    sameAsGlobal:
      owned &&
      owners.every((owner) => {
        const target = targets.find((candidate) => candidate.environmentId === owner.environmentId);
        return target !== undefined && same(owner.value, partValue(part, target.global));
      }),
    globalDiffers: globals.some((value) => !same(value, globals[0])),
    seed:
      viewOwner?.value ?? firstOwner?.value ?? (view ? partValue(part, view.global) : undefined),
  };
}

export function describeProjectModelParts(
  targets: readonly ProjectModelPartTarget[],
  viewEnvironmentId: EnvironmentId | null,
  parts: readonly ProjectModelPartId[] = PROJECT_MODEL_PART_IDS,
): readonly ProjectModelPartState[] {
  return parts.map((part) => describeProjectModelPart(part, targets, viewEnvironmentId));
}

/** The parts the project holds on any connected machine. */
export function ownedProjectModelParts(
  states: readonly ProjectModelPartState[],
): readonly ProjectModelPartId[] {
  return states.filter((state) => state.owned).map((state) => state.id);
}

/**
 * Machine names for a sentence: at most `limit` inline and the rest counted,
 * with every name in `all` for a hover text.
 */
export function machineNameList(
  names: readonly string[],
  limit = 3,
): { readonly shown: readonly string[]; readonly more: number; readonly all: readonly string[] } {
  const all = [...new Set(names)];
  return { shown: all.slice(0, limit), more: Math.max(0, all.length - limit), all };
}

type ClearPlan = ReturnType<typeof planProjectPartsClear>;

/**
 * The plan that makes `parts` follow global again on every reachable machine:
 * field parts lose their field, key parts lose their keys, in one write per
 * machine. `wholeKeyResets` names the machines that reset more than was asked.
 */
export function planProjectModelPartsReset(
  scope: Parameters<typeof planProjectPartsClear>[0],
  environments: Parameters<typeof planProjectPartsClear>[1],
  parts: readonly ProjectModelPartId[],
): ClearPlan & { readonly wholeKeyResets: readonly WholeKeyReset[] } {
  const fields: ProjectPartField[] = [];
  const keys: ProjectScopedServerSettingKey[] = [];
  for (const part of parts) {
    const storage = PROJECT_MODEL_PART_STORAGE[part];
    if ("keys" in storage) keys.push(...storage.keys);
    else fields.push(storage);
  }
  const fieldPlan = planProjectPartsClear(scope, environments, fields);
  if (keys.length === 0) return fieldPlan;
  const keyPlan = planScopedSettingsClear(scope, environments, keys);
  // Field and key parts touch different keys, so their writes merge per machine.
  const byEnvironment = new Map(
    fieldPlan.serverWrites.map((write) => [write.environmentId, write]),
  );
  const serverWrites = keyPlan.serverWrites.map((write) => {
    const other = byEnvironment.get(write.environmentId);
    byEnvironment.delete(write.environmentId);
    return other === undefined
      ? write
      : { ...write, patch: mergeOverridePatches(other.patch, write.patch) };
  });
  return {
    ...fieldPlan,
    serverWrites: [...serverWrites, ...byEnvironment.values()],
    unavailableReason:
      serverWrites.length > 0 || fieldPlan.serverWrites.length > 0
        ? null
        : (fieldPlan.unavailableReason ?? keyPlan.unavailableReason),
  };
}

type OverridePatch = ClearPlan["serverWrites"][number]["patch"];

/** Two override patches for one machine that name different keys, as one patch. */
function mergeOverridePatches(a: OverridePatch, b: OverridePatch): OverridePatch {
  const changes = { ...a.projectSettingsOverrideChanges };
  for (const [projectId, change] of Object.entries(b.projectSettingsOverrideChanges ?? {})) {
    const current = changes[projectId as keyof typeof changes];
    changes[projectId as keyof typeof changes] = {
      ...(current?.set || change.set ? { set: { ...current?.set, ...change.set } } : {}),
      ...(current?.clear || change.clear
        ? { clear: [...(current?.clear ?? []), ...(change.clear ?? [])] }
        : {}),
    };
  }
  // A server without per-key changes gets whole entries: apply the second to the first's result.
  const entries = { ...a.projectSettingsOverrides };
  for (const [projectId, entry] of Object.entries(b.projectSettingsOverrides ?? {})) {
    const first = entries[projectId as keyof typeof entries];
    entries[projectId as keyof typeof entries] =
      first === undefined
        ? entry
        : first === null || entry === null
          ? (null as never)
          : keepOnlySharedKeys(first, entry);
    // Nothing left of the project's own: the entry goes, as a whole-entry server expects.
    const merged = entries[projectId as keyof typeof entries];
    if (merged && Object.keys(merged).length === 0)
      entries[projectId as keyof typeof entries] = null as never;
  }
  return {
    ...(Object.keys(changes).length > 0 ? { projectSettingsOverrideChanges: changes } : {}),
    ...(Object.keys(entries).length > 0 ? { projectSettingsOverrides: entries } : {}),
  };
}

/**
 * Both whole entries were built from the same stored entry, each with its own
 * keys removed or rewritten: the merge keeps a key only when both kept it, and
 * takes the rewritten value where one of them changed it.
 */
function keepOnlySharedKeys(
  a: ProjectSettingsOverrides,
  b: ProjectSettingsOverrides,
): ProjectSettingsOverrides {
  const b_ = b as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(a as Record<string, unknown>).filter(([key]) => Object.hasOwn(b_, key)),
  ) as ProjectSettingsOverrides;
}

/** The parts Models lists: One model mode has no tracks, and the assistant has no increments to review. */
export function projectModelPartsFor(options: {
  readonly usesTracks: boolean;
  readonly personal: boolean;
  readonly advisor: boolean;
}): readonly ProjectModelPartId[] {
  return PROJECT_MODEL_PART_IDS.filter(
    (part) =>
      (options.usesTracks || (part !== "daily" && part !== "complex")) &&
      (!options.personal || part !== "autoReview") &&
      (options.advisor || part !== "advisor"),
  );
}

const REVIEW_DEPTH_WORDS: Readonly<Record<string, string>> = {
  regular: "Regular model",
  frontier: "Frontier model",
};

/**
 * One part's value in a line, as people read it: model names joined by
 * arrows, On or Off, never a raw enum. `modelName` names one list entry.
 */
export function projectModelPartLine(
  part: ProjectModelPartId,
  value: unknown,
  modelName: (selection: { readonly instanceId: string; readonly model: string }) => string,
  format: (key: keyof ServerSettings, value: unknown) => string,
): string {
  switch (part) {
    case "complex": {
      const own = value as Partial<ComplexPartValue> | undefined;
      const list =
        own?.complexEmpty === true
          ? "No models"
          : projectModelPartLine("daily", own?.complex, modelName, format);
      return own?.complexFallsBackToDaily === false ? `${list}. Use Daily: Off` : list;
    }
    case "daily":
    case "reviewOrder": {
      const models = Array.isArray(value) ? value : [];
      return models.length === 0
        ? "Built-in order"
        : models
            .map((model) => modelName(model as { instanceId: string; model: string }))
            .join(" → ");
    }
    case "autoReview":
      return value === true ? "On: each finished increment is reviewed" : "Off";
    case "reviewDepth":
      return REVIEW_DEPTH_WORDS[String(value)] ?? "Regular model";
    case "limits":
      return format(
        "providerLimitAction",
        (value as Record<string, unknown> | undefined)?.providerLimitAction,
      );
    case "advisor":
      return (value as { enabled?: boolean } | undefined)?.enabled === true
        ? format("advisor", value)
        : "Off";
  }
}

/** "M5, m4 and win" with at most `limit` names, then "+N more"; `title` holds every name. */
export function machineNameWords(
  names: readonly string[],
  locale = "en",
  limit = 3,
): { readonly text: string; readonly title: string } {
  const { shown, more, all } = machineNameList(names, limit);
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  return {
    text: more > 0 ? `${shown.join(", ")} +${more} more` : list.format(shown),
    title: list.format(all),
  };
}
