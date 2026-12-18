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
import {
  complexFallsBackToDaily,
  isComplexTrackEmpty,
  MACHINE_SETUP_SECTION_KEYS,
} from "@specweave-studio/contracts";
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
  | "tracks.complexEmpty"
  | "tracks.complexFallsBackToDaily"
  | "advisor.enabled"
  | "advisor.model"
  | "advisor.longWaitFallback"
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
  /** Added rows that cannot run on the machine as saved, with the reason. */
  readonly blocked: ReadonlyArray<BlockedRow>;
}

export interface BlockedRow {
  /** Its place in `added`: two rows can share a name. */
  readonly index: number;
  readonly row: string;
  readonly problem: RowProblem;
  /** The machine has a source of the same name under another id, so the row still cannot run. */
  readonly otherId?: true;
}

export interface SetupFieldChange {
  readonly field: SetupFieldKey;
  readonly from: string;
  readonly to: string;
  /** The new value is a model row that cannot run on the machine as saved. */
  readonly problem?: RowProblem;
}

/** Normalised spelling of a model id, for matching one model across catalogs. */
const slugKey = (model: string) => model.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/**
 * The name any catalog gives `model`, whatever source lists it. Only for an
 * id with a digit: "auto" or "default" name different models on different
 * sources, so one source's name for them says nothing about another's.
 */
function modelNameAnywhere(model: string, catalogs: ReadonlyArray<Providers>): string | undefined {
  const key = slugKey(model);
  if (!/\d/.test(key)) return undefined;
  for (const exact of [true, false])
    for (const providers of catalogs)
      for (const provider of providers) {
        const found = provider.models.find((candidate) =>
          exact ? candidate.slug === model : slugKey(candidate.slug) === key,
        );
        if (found?.name) return found.name;
      }
  return undefined;
}

/**
 * "GPT-6 Sol (Codex)": the model and the source it runs on, as `providers`
 * name them. A machine that has neither the source nor the model would show
 * raw ids, so `others` (the catalogs of the other machines, the nearest
 * first) name what `providers` cannot.
 */
export function rowName(
  entry: ModelSelection,
  providers: Providers,
  others: ReadonlyArray<Providers> = [],
): string {
  let source: string | undefined;
  let model: string | undefined;
  for (const catalog of [providers, ...others]) {
    const provider = catalog.find((candidate) => candidate.instanceId === entry.instanceId);
    if (provider === undefined) continue;
    source ??= provider.displayName;
    model ??= describeModel(provider, entry.model).name;
    if (model !== undefined) break;
  }
  model ??= modelNameAnywhere(entry.model, [providers, ...others]);
  return `${model ?? entry.model} (${source ?? entry.instanceId})`;
}

function sourceName(
  instanceId: string,
  providers: Providers,
  others: ReadonlyArray<Providers>,
): string {
  for (const catalog of [providers, ...others]) {
    const provider = catalog.find((candidate) => candidate.instanceId === instanceId);
    if (provider?.displayName !== undefined) return provider.displayName;
  }
  return instanceId;
}

function excludedName(
  entry: Excluded,
  providers: Providers,
  others: ReadonlyArray<Providers>,
): string {
  if (entry.instanceId === undefined)
    return modelNameAnywhere(entry.model, [providers, ...others]) ?? entry.model;
  return rowName({ instanceId: entry.instanceId, model: entry.model }, providers, others);
}

/** One model on one source, whatever spelling the catalog uses for it. */
function sameRow(a: ModelSelection, b: ModelSelection, providers: Providers): boolean {
  if (a.instanceId !== b.instanceId) return false;
  if (a.model === b.model) return true;
  const provider = providers.find((candidate) => candidate.instanceId === a.instanceId);
  return isSameModel(describeModel(provider, a.model), describeModel(provider, b.model));
}

function sameExcluded(a: Excluded, b: Excluded): boolean {
  return a.instanceId === b.instanceId && slugKey(a.model) === slugKey(b.model);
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
  others: ReadonlyArray<Providers> = [],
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
      return problem === null ? [] : [{ list, row: rowName(entry, providers, others), problem }];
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
  more: {
    /** False for a set: its order means nothing, so a move is not a change. */
    readonly ordered?: boolean;
    readonly problem?: (entry: T) => Omit<BlockedRow, "row" | "index"> | null;
  } = {},
): SetupListChange | null {
  const added = after.filter((entry) => !before.some((old) => same(old, entry)));
  const removed = before.filter((entry) => !after.some((now) => same(now, entry)));
  const keptBefore = before.filter((entry) => after.some((now) => same(now, entry)));
  const keptAfter = after.filter((entry) => before.some((old) => same(old, entry)));
  const moved =
    more.ordered === false
      ? []
      : keptAfter.filter((entry, index) => {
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
    blocked: added.flatMap((entry, index) => {
      const problem = more.problem?.(entry) ?? null;
      return problem === null ? [] : [{ index, row: name(entry), ...problem }];
    }),
  };
}

function show(value: unknown, providers: Providers, others: ReadonlyArray<Providers>): string {
  if (value === undefined) return "—";
  if (value === null) return "none";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "object" && "instanceId" in value)
    return rowName(value as ModelSelection, providers, others);
  return String(value);
}

const problemOf = (problem: RowProblem | null) => (problem === null ? {} : { problem });

/**
 * What changes on one machine when `next` replaces `current`, for the given
 * sections. `providers` is that machine's catalog: it decides which rows are
 * the same and which added rows cannot run there. `others` only names rows
 * that catalog does not know.
 */
export function diffSetupValues(
  current: MachineSetupValues,
  next: MachineSetupValues,
  sections: ReadonlyArray<MachineSetupSection>,
  providers: Providers,
  others: ReadonlyArray<Providers> = [],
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
        (entry) => rowName(entry, providers, others),
        (x, y) => optionsKey(x) !== optionsKey(y),
        {
          problem: (entry) => {
            const problem = rowProblem(entry, providers);
            if (problem === null) return null;
            const label = sourceName(entry.instanceId, [], others);
            // Another id only when this one is absent: a source that is here but off is not it.
            const otherId =
              problem === "no-source" &&
              !providers.some((p) => p.instanceId === entry.instanceId) &&
              providers.some((p) => p.displayName === label);
            return otherId ? { problem, otherId } : { problem };
          },
        },
      ),
    );
  const field = (key: SetupFieldKey, a: unknown, b: unknown) => {
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null))
      fields.push({
        field: key,
        from: show(a, providers, others),
        to: show(b, providers, others),
        ...(key === "advisor.model" && typeof b === "object" && b !== null
          ? problemOf(rowProblem(b as ModelSelection, providers))
          : {}),
      });
  };
  if (keys.has("modelLanes")) {
    rows("daily", current.modelLanes?.routine, next.modelLanes?.routine);
    rows("complex", current.modelLanes?.complex, next.modelLanes?.complex);
    // The two Complex flags read by their meaning: absent is "has the
    // built-in order" and "uses Daily" (1934).
    field(
      "tracks.complexEmpty",
      isComplexTrackEmpty(current.modelLanes),
      isComplexTrackEmpty(next.modelLanes),
    );
    field(
      "tracks.complexFallsBackToDaily",
      complexFallsBackToDaily(current.modelLanes),
      complexFallsBackToDaily(next.modelLanes),
    );
  }
  if (keys.has("defaultModelProviders"))
    push(
      listDiff(
        "sources",
        current.defaultModelProviders ?? [],
        next.defaultModelProviders ?? [],
        (x, y) => x === y,
        (id) => sourceName(id, providers, others),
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
      "longWaitFallback",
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
        (entry) => excludedName(entry, providers, others),
        () => false,
        { ordered: false },
      ),
    );
  return { lists, fields };
}

/**
 * How far apart two setups are: one for each row added, removed or given
 * other options, one for a list whose order differs, one for each field.
 */
export function setupDistance(
  a: MachineSetupValues,
  b: MachineSetupValues,
  sections: ReadonlyArray<MachineSetupSection>,
  providers: Providers,
): number {
  const { lists, fields } = diffSetupValues(a, b, sections, providers);
  return (
    fields.length +
    lists.reduce(
      (sum, change) =>
        sum +
        change.added.length +
        change.removed.length +
        change.updated.length +
        (change.moved.length > 0 ? 1 : 0),
      0,
    )
  );
}
