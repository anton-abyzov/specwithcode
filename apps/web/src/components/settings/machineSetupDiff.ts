/**
 * The shared model setup (1711) as the card shows it: what a setup changes on
 * a machine (rows added, removed and moved; fields changed) and which shared
 * rows cannot run on a machine, with the reason. Pure.
 */
import type {
  MachineSetupKey,
  MachineSetupSection,
  MachineSetupValues,
  ModelSelection,
  ServerProvider,
} from "@specweave-studio/contracts";
import { MACHINE_SETUP_SECTION_KEYS } from "@specweave-studio/contracts";
import { describeModel, isSameModel, sameModelOn } from "@specweave-studio/shared/modelIdentity";
import { unprovenBillingHold } from "@specweave-studio/shared/modelTrackRules";
import {
  trackEntryOffersUltracode,
  trackEntryUltracode,
} from "@specweave-studio/shared/modelTracks";

type Providers = ReadonlyArray<ServerProvider>;
type Excluded = NonNullable<MachineSetupValues["providerLimitExcludedModels"]>[number];

/** A shared list, as the card names it. */
export type SetupListKey =
  | "daily"
  | "complex"
  | "sources"
  | "review"
  | "fallback"
  | "excluded"
  | "advisor";

/** A scalar the card lists when it changes. */
export type SetupFieldKey =
  | "review.tier"
  | "review.autoOnFeatureComplete"
  | "advisor.enabled"
  | "advisor.model"
  | "advisor.claudeBuiltIn"
  | "advisor.builtInContextLimit"
  | "advisor.maxConsultsPerRun"
  | "advisor.briefTokenBudget";

export interface SetupListChange {
  readonly list: SetupListKey;
  readonly added: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<string>;
  readonly moved: ReadonlyArray<string>;
  /** Same model on the same source, with another effort or Ultracode. */
  readonly updated: ReadonlyArray<string>;
}

export interface SetupFieldChange {
  readonly field: SetupFieldKey;
  readonly from: string;
  readonly to: string;
}

/** "GPT-6 Sol (Codex)": the model and the source it runs on, as `providers` name them. */
export function rowName(entry: ModelSelection, providers: Providers): string {
  const provider = providers.find((candidate) => candidate.instanceId === entry.instanceId);
  const model = describeModel(provider, entry.model).name ?? entry.model;
  return `${model} (${provider?.displayName ?? entry.instanceId})`;
}

function sourceName(instanceId: string, providers: Providers): string {
  return providers.find((p) => p.instanceId === instanceId)?.displayName ?? instanceId;
}

function excludedName(entry: Excluded, providers: Providers): string {
  if (entry.instanceId === undefined) return entry.model;
  return rowName({ instanceId: entry.instanceId, model: entry.model }, providers);
}

/** One model on one source, whatever spelling the catalog uses for it. */
function sameRow(a: ModelSelection, b: ModelSelection, providers: Providers): boolean {
  if (a.instanceId !== b.instanceId) return false;
  if (a.model === b.model) return true;
  const provider = providers.find((candidate) => candidate.instanceId === a.instanceId);
  return isSameModel(describeModel(provider, a.model), describeModel(provider, b.model));
}

function sameExcluded(a: Excluded, b: Excluded): boolean {
  const norm = (model: string) => model.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return a.instanceId === b.instanceId && norm(a.model) === norm(b.model);
}

const optionsKey = (entry: ModelSelection) => JSON.stringify(entry.options ?? []);

/** Why a shared row cannot run on a machine as saved. */
export type RowProblem =
  | "no-source"
  | "not-listed"
  | "per-token"
  | "unknown-billing"
  | "signed-out"
  | "not-installed"
  | "no-ultracode";

/** Why `entry` cannot run on the machine whose catalog is `providers`, or null when it can. */
export function rowProblem(entry: ModelSelection, providers: Providers): RowProblem | null {
  const provider = providers.find((candidate) => candidate.instanceId === entry.instanceId);
  if (provider === undefined || !provider.enabled) return "no-source";
  const served = sameModelOn(provider, { slug: entry.model });
  if (served === undefined) return "not-listed";
  const hold = unprovenBillingHold(provider, served);
  if (hold !== null) return hold;
  if (!provider.installed) return "not-installed";
  if (provider.auth.status === "unauthenticated") return "signed-out";
  if (
    trackEntryUltracode(entry) &&
    !trackEntryOffersUltracode({ ...entry, model: served }, providers)
  )
    return "no-ultracode";
  return null;
}

export interface UnrunnableRow {
  readonly list: SetupListKey;
  readonly row: string;
  readonly problem: RowProblem;
}

/** The rows of one shared section that cannot run as saved on this machine. */
export function unrunnableRows(
  section: MachineSetupSection,
  values: MachineSetupValues,
  providers: Providers,
): ReadonlyArray<UnrunnableRow> {
  const lists: Array<[SetupListKey, ReadonlyArray<ModelSelection> | undefined]> =
    section === "tracks"
      ? [
          ["daily", values.modelLanes?.routine],
          ["complex", values.modelLanes?.complex],
        ]
      : section === "review"
        ? [["review", values.adversarialReview?.reviewers]]
        : section === "fallback"
          ? [["fallback", values.providerLimitFallbackModels]]
          : [["advisor", values.advisor?.model ? [values.advisor.model] : []]];
  return lists.flatMap(([list, entries]) =>
    (entries ?? []).flatMap((entry) => {
      const problem = rowProblem(entry, providers);
      return problem === null ? [] : [{ list, row: rowName(entry, providers), problem }];
    }),
  );
}

function listDiff<T>(
  list: SetupListKey,
  before: ReadonlyArray<T>,
  after: ReadonlyArray<T>,
  same: (a: T, b: T) => boolean,
  name: (entry: T) => string,
  changed: (a: T, b: T) => boolean,
): SetupListChange | null {
  const added = after.filter((entry) => !before.some((old) => same(old, entry)));
  const removed = before.filter((entry) => !after.some((now) => same(now, entry)));
  const keptBefore = before.filter((entry) => after.some((now) => same(now, entry)));
  const keptAfter = after.filter((entry) => before.some((old) => same(old, entry)));
  const moved = keptAfter.filter((entry, index) => {
    const was = keptBefore[index];
    return was === undefined || !same(was, entry);
  });
  const updated = keptAfter.filter((entry) => {
    const old = before.find((candidate) => same(candidate, entry));
    return old !== undefined && changed(old, entry);
  });
  if (added.length + removed.length + moved.length + updated.length === 0) return null;
  return {
    list,
    added: added.map(name),
    removed: removed.map(name),
    moved: moved.map(name),
    updated: updated.map(name),
  };
}

function show(value: unknown, providers: Providers): string {
  if (value === undefined) return "—";
  if (value === null) return "none";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "object" && "instanceId" in value)
    return rowName(value as ModelSelection, providers);
  return String(value);
}

/** What changes on one machine when `next` replaces `current`, for the given sections. */
export function diffSetupValues(
  current: MachineSetupValues,
  next: MachineSetupValues,
  sections: ReadonlyArray<MachineSetupSection>,
  providers: Providers,
): { readonly lists: SetupListChange[]; readonly fields: SetupFieldChange[] } {
  const keys = new Set<MachineSetupKey>(
    sections.flatMap((section) => MACHINE_SETUP_SECTION_KEYS[section]),
  );
  const lists: SetupListChange[] = [];
  const fields: SetupFieldChange[] = [];
  const push = (change: SetupListChange | null) => {
    if (change !== null) lists.push(change);
  };
  const rows = (
    list: SetupListKey,
    a?: ReadonlyArray<ModelSelection>,
    b?: ReadonlyArray<ModelSelection>,
  ) =>
    push(
      listDiff(
        list,
        a ?? [],
        b ?? [],
        (x, y) => sameRow(x, y, providers),
        (entry) => rowName(entry, providers),
        (x, y) => optionsKey(x) !== optionsKey(y),
      ),
    );
  const field = (key: SetupFieldKey, a: unknown, b: unknown) => {
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null))
      fields.push({ field: key, from: show(a, providers), to: show(b, providers) });
  };
  if (keys.has("modelLanes")) {
    rows("daily", current.modelLanes?.routine, next.modelLanes?.routine);
    rows("complex", current.modelLanes?.complex, next.modelLanes?.complex);
  }
  if (keys.has("defaultModelProviders"))
    push(
      listDiff(
        "sources",
        current.defaultModelProviders ?? [],
        next.defaultModelProviders ?? [],
        (x, y) => x === y,
        (id) => sourceName(id, providers),
        () => false,
      ),
    );
  if (keys.has("adversarialReview")) {
    rows("review", current.adversarialReview?.reviewers, next.adversarialReview?.reviewers);
    field("review.tier", current.adversarialReview?.tier, next.adversarialReview?.tier);
    field(
      "review.autoOnFeatureComplete",
      current.adversarialReview?.autoOnFeatureComplete,
      next.adversarialReview?.autoOnFeatureComplete,
    );
  }
  if (keys.has("advisor"))
    for (const name of [
      "enabled",
      "model",
      "claudeBuiltIn",
      "builtInContextLimit",
      "maxConsultsPerRun",
      "briefTokenBudget",
    ] as const)
      field(`advisor.${name}`, current.advisor?.[name], next.advisor?.[name]);
  if (keys.has("providerLimitFallbackModels"))
    rows("fallback", current.providerLimitFallbackModels, next.providerLimitFallbackModels);
  if (keys.has("providerLimitExcludedModels"))
    push(
      listDiff(
        "excluded",
        current.providerLimitExcludedModels ?? [],
        next.providerLimitExcludedModels ?? [],
        sameExcluded,
        (entry) => excludedName(entry, providers),
        () => false,
      ),
    );
  return { lists, fields };
}
