/**
 * Replace one model with another on every saved track row of one machine:
 * the machine's Daily, Complex and Review lists and every project override
 * that stores one of them (1564). Pure: the caller hands in that machine's
 * own settings and catalog and writes the result through that machine's
 * own settings write, so each machine changes only itself.
 *
 * @module modelReplace
 */
import {
  DEFAULT_MODEL_TRACKS,
  type ModelLanesOverride,
  type ModelSelection,
  type ModelTrack,
  type ProjectId,
  providerModelBilling,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";

import { describeModel, isSameModel, sameModelOn } from "./modelIdentity.ts";
import { modelFamily, newerOfFamily } from "./modelTiers.ts";
import { sourceHold, type SourceHold } from "./modelTrackRules.ts";
import {
  isFreeTrackModel,
  TRACK_LANES,
  trackEntryOffersUltracode,
  trackEntryUltracode,
  withTrackUltracode,
} from "./modelTracks.ts";
import { isOpenModelRoute } from "./openModelPresets.ts";

/** A model as its maker spells it, with the name a picker showed. */
export interface ReplaceModel {
  readonly slug: string;
  readonly name?: string;
}

/** Where a row lives: the machine's own list, or one project's override. */
export type ReplaceListOwner =
  | { readonly kind: "machine" }
  | { readonly kind: "project"; readonly projectId: ProjectId };

export interface ReplacedRow {
  readonly owner: ReplaceListOwner;
  readonly track: ModelTrack;
  /** 1-based, in the list as it was. */
  readonly position: number;
  readonly before: ModelSelection;
  /** The entry it becomes; null when the list already had the new model and this copy goes. */
  readonly after: ModelSelection | null;
  /**
   * `newer-release`: the row's source lists the new model as the newer
   * release of the saved one (`newerOfFamily`); the saved list named the older one.
   * `merged`: the new model was already on the list earlier, so this row goes.
   * `duplicate-removed`: an existing copy of the new model after this row goes.
   */
  readonly note: "newer-release" | "merged" | "duplicate-removed" | null;
}

export type ReplaceSkipReason =
  | "no-source"
  | "not-listed"
  | SourceHold
  | "free-in-hard-track"
  | "free-not-last"
  | "open-model-review";

export interface SkippedRow {
  readonly owner: ReplaceListOwner;
  readonly track: ModelTrack;
  readonly position: number;
  readonly before: ModelSelection;
  readonly reason: ReplaceSkipReason;
}

/** One project's override as it is written back: only the keys it already stores. */
export interface ProjectReplacement {
  readonly projectId: ProjectId;
  readonly modelLanes?: ModelLanesOverride;
  readonly adversarialReview?: NonNullable<
    ServerSettings["projectSettingsOverrides"][ProjectId]["adversarialReview"]
  >;
}

export interface ModelReplacementPlan {
  readonly rows: ReadonlyArray<ReplacedRow>;
  readonly skipped: ReadonlyArray<SkippedRow>;
  /** Machine tracks on the built-in order that run this family: never saved by a replace. */
  readonly builtIn: ReadonlyArray<ModelTrack>;
  /** The machine's changed lists only; a list left out is unchanged. */
  readonly machine: {
    readonly routine?: ReadonlyArray<ModelSelection>;
    readonly complex?: ReadonlyArray<ModelSelection>;
    readonly reviewers?: ReadonlyArray<ModelSelection>;
  };
  readonly projects: ReadonlyArray<ProjectReplacement>;
}

const TRACKS: ReadonlyArray<ModelTrack> = ["daily", "complex", "review"];

type Providers = ReadonlyArray<ServerProvider>;

function names(entry: ModelSelection, providers: Providers) {
  return describeModel(
    providers.find((provider) => provider.instanceId === entry.instanceId),
    entry.model,
  );
}

/**
 * Whether `entry` is `model`. Identity keys drop spellings without a digit
 * ("auto", "default"), so those match only by their exact slug.
 */
function isModel(entry: ModelSelection, model: ReplaceModel, providers: Providers): boolean {
  return entry.model === model.slug || isSameModel(names(entry, providers), model);
}

/**
 * Whether two rows run one model. A spelling without a digit ("auto") names
 * a different selector on each source, so those rows are the same only on
 * the same source.
 */
function sameRowModel(a: ModelSelection, b: ModelSelection, providers: Providers): boolean {
  if (isSameModel(names(a, providers), names(b, providers))) return true;
  return a.instanceId === b.instanceId && a.model === b.model;
}

/**
 * Why a source cannot take `slug` on a track by itself, or null when it can.
 * A source whose models report their billing one by one mixes billing kinds
 * (Pi lists subscription models beside OpenRouter ones), so a model there
 * that reports none, or one the person added, is not proven free of
 * per-token cost.
 */
function billingHold(provider: ServerProvider, slug: string): ReplaceSkipReason | null {
  const hold = sourceHold(provider, slug);
  if (hold !== null) return hold;
  if (providerModelBilling(provider, slug) !== undefined) return null;
  // A model the person added (Pi's OpenRouter routes) proves nothing about its
  // cost, and Pi can list them before its catalog reports any billing.
  const custom = provider.models.find((model) => model.slug === slug)?.isCustom === true;
  const reportsBilling = provider.models.some((model) => model.billing !== undefined);
  return custom || reportsBilling || provider.driver === "pi" ? "unknown-billing" : null;
}

/** Why `entry` cannot become `to` on its own source here, or the entry it becomes. */
function replaceEntry(
  track: ModelTrack,
  entry: ModelSelection,
  to: ReplaceModel,
  providers: Providers,
):
  | { readonly after: ModelSelection; readonly ranAs: boolean }
  | { readonly reason: ReplaceSkipReason } {
  const provider = providers.find((candidate) => candidate.instanceId === entry.instanceId);
  if (provider === undefined || !provider.enabled) return { reason: "no-source" };
  const served = sameModelOn(provider, to);
  if (served === undefined) return { reason: "not-listed" };
  // A replace never consents to a source or release that bills another way.
  const hold = billingHold(provider, served);
  if (hold !== null) return { reason: hold };
  const servedNames = describeModel(provider, served);
  if (track !== "daily" && isFreeTrackModel(servedNames)) return { reason: "free-in-hard-track" };
  if (track === "review" && isOpenModelRoute(provider)) return { reason: "open-model-review" };
  let after: ModelSelection = { ...entry, model: served };
  if (trackEntryUltracode(after) && !trackEntryOffersUltracode(after, providers))
    after = withTrackUltracode(after, false);
  const listsOld = provider.models.some((model) => model.slug === entry.model);
  return { after, ranAs: listsOld && newerOfFamily(provider, entry.model) === served };
}

/** One list after the replace, with what happened to each row; `next` is null when nothing changed. */
function replaceList(input: {
  readonly owner: ReplaceListOwner;
  readonly track: ModelTrack;
  readonly list: ReadonlyArray<ModelSelection>;
  readonly from: ReplaceModel;
  readonly to: ReplaceModel;
  readonly providers: Providers;
}): {
  readonly next: ReadonlyArray<ModelSelection> | null;
  readonly rows: ReadonlyArray<ReplacedRow>;
  readonly skipped: ReadonlyArray<SkippedRow>;
} {
  const { owner, track, providers } = input;
  const rows: ReplacedRow[] = [];
  const skipped: SkippedRow[] = [];
  // Rows that now hold the new model, by position, before duplicates go.
  const changed = new Map<number, { after: ModelSelection; ranAs: boolean }>();
  input.list.forEach((entry, index) => {
    if (!isModel(entry, input.from, providers)) return;
    const result = replaceEntry(track, entry, input.to, providers);
    if ("reason" in result) {
      skipped.push({ owner, track, position: index + 1, before: entry, reason: result.reason });
      return;
    }
    changed.set(index, result);
  });
  if (changed.size === 0) return { next: null, rows, skipped };

  const replaced = input.list.map((entry, index) => changed.get(index)?.after ?? entry);
  // The new model is never on the list twice: its earlier copy stays where it is.
  // Other entries stay as they are, even ones the list already held twice.
  const isTo = (entry: ModelSelection) => isModel(entry, input.to, providers);
  const next: ModelSelection[] = [];
  replaced.forEach((entry, index) => {
    const before = input.list[index]!;
    const change = changed.get(index);
    const duplicate =
      isTo(entry) && next.some((kept) => isTo(kept) && sameRowModel(kept, entry, providers));
    if (change !== undefined) {
      rows.push({
        owner,
        track,
        position: index + 1,
        before,
        after: duplicate ? null : change.after,
        note: duplicate ? "merged" : change.ranAs ? "newer-release" : null,
      });
      if (!duplicate) next.push(entry);
      return;
    }
    if (duplicate) {
      rows.push({
        owner,
        track,
        position: index + 1,
        before,
        after: null,
        note: "duplicate-removed",
      });
      return;
    }
    next.push(entry);
  });
  // On Daily a free model stays after every other one, so it is only used
  // last. The list as it ends up is what counts.
  if (track === "daily") {
    const free = next.map((entry) => isFreeTrackModel(names(entry, providers)));
    const firstFree = free.indexOf(true);
    if (firstFree !== -1 && free.slice(firstFree).includes(false)) {
      for (const index of changed.keys())
        skipped.push({
          owner,
          track,
          position: index + 1,
          before: input.list[index]!,
          reason: "free-not-last",
        });
      skipped.sort((a, b) => a.position - b.position);
      return { next: null, rows: [], skipped };
    }
  }
  rows.sort((a, b) => a.position - b.position);
  return { next, rows, skipped };
}

/** Whether a built-in track runs a release of `model`'s family. */
function builtInRunsFamily(track: ModelTrack, model: ReplaceModel): boolean {
  const family = modelFamily(model.slug);
  return DEFAULT_MODEL_TRACKS[track].some((entry) => {
    if (isSameModel({ slug: entry.model, name: entry.name }, model)) return true;
    const other = modelFamily(entry.model);
    return family !== null && other !== null && other.stem === family.stem;
  });
}

/**
 * Every saved track row on one machine that names `from`, replaced by `to`
 * as each row's own source lists it. Rows that cannot run as asked are
 * skipped with the reason; a built-in track is never saved.
 */
export function planModelReplacement(input: {
  readonly settings: Pick<
    ServerSettings,
    "modelLanes" | "adversarialReview" | "projectSettingsOverrides"
  >;
  readonly providers: Providers;
  readonly from: ReplaceModel;
  readonly to: ReplaceModel;
}): ModelReplacementPlan {
  const { settings, providers, from, to } = input;
  const rows: ReplacedRow[] = [];
  const skipped: SkippedRow[] = [];
  const builtIn: ModelTrack[] = [];
  const machine: {
    routine?: ReadonlyArray<ModelSelection>;
    complex?: ReadonlyArray<ModelSelection>;
    reviewers?: ReadonlyArray<ModelSelection>;
  } = {};
  if (from.slug === to.slug || isSameModel(from, to))
    return { rows, skipped, builtIn, machine, projects: [] };

  const machineOwner: ReplaceListOwner = { kind: "machine" };
  for (const track of TRACKS) {
    const list =
      track === "review"
        ? settings.adversarialReview.reviewers
        : settings.modelLanes[TRACK_LANES[track]];
    if (list.length === 0) {
      if (builtInRunsFamily(track, from) || builtInRunsFamily(track, to)) builtIn.push(track);
      continue;
    }
    const result = replaceList({ owner: machineOwner, track, list, from, to, providers });
    rows.push(...result.rows);
    skipped.push(...result.skipped);
    if (result.next === null) continue;
    if (track === "review") machine.reviewers = result.next;
    else machine[TRACK_LANES[track]] = result.next;
  }

  const projects: ProjectReplacement[] = [];
  for (const [id, overrides] of Object.entries(settings.projectSettingsOverrides ?? {})) {
    const projectId = id as ProjectId;
    const owner: ReplaceListOwner = { kind: "project", projectId };
    let lanes: ModelLanesOverride | undefined;
    let review: ProjectReplacement["adversarialReview"];
    for (const track of TRACKS) {
      const list =
        track === "review"
          ? overrides.adversarialReview?.reviewers
          : overrides.modelLanes?.[TRACK_LANES[track]];
      // A list the project does not store, or stores empty (the built-in order), follows elsewhere.
      if (list === undefined || list.length === 0) continue;
      const result = replaceList({ owner, track, list, from, to, providers });
      rows.push(...result.rows);
      skipped.push(...result.skipped);
      if (result.next === null) continue;
      if (track === "review")
        review = { ...overrides.adversarialReview, reviewers: [...result.next] };
      else
        lanes = {
          ...(lanes ?? overrides.modelLanes),
          [TRACK_LANES[track]]: [...result.next],
        };
    }
    if (lanes !== undefined || review !== undefined)
      projects.push({
        projectId,
        ...(lanes === undefined ? {} : { modelLanes: lanes }),
        ...(review === undefined ? {} : { adversarialReview: review }),
      });
  }
  return { rows, skipped, builtIn, machine, projects };
}

/** Whether a plan changes anything on its machine. */
export function planChangesSomething(plan: ModelReplacementPlan): boolean {
  return Object.keys(plan.machine).length > 0 || plan.projects.length > 0;
}

export interface NewerReleaseOffer {
  readonly from: Required<ReplaceModel>;
  readonly to: Required<ReplaceModel>;
  /** Saved rows on this machine (its lists and its projects') that Replace would change. */
  readonly rows: number;
}

/**
 * Saved track rows whose own source lists a newer release billed the same
 * way (`newerOfFamily`), one offer per old and new model. A release that
 * costs money or reports unknown billing is never offered.
 */
export function newerReleaseOffers(input: {
  readonly settings: Pick<
    ServerSettings,
    "modelLanes" | "adversarialReview" | "projectSettingsOverrides"
  >;
  readonly providers: Providers;
}): ReadonlyArray<NewerReleaseOffer> {
  const { settings, providers } = input;
  const lists: ReadonlyArray<ModelSelection>[] = [
    settings.modelLanes.routine,
    settings.modelLanes.complex,
    settings.adversarialReview.reviewers,
  ];
  for (const overrides of Object.values(settings.projectSettingsOverrides ?? {})) {
    if (overrides.modelLanes?.routine) lists.push(overrides.modelLanes.routine);
    if (overrides.modelLanes?.complex) lists.push(overrides.modelLanes.complex);
    if (overrides.adversarialReview?.reviewers) lists.push(overrides.adversarialReview.reviewers);
  }
  const offers = new Map<
    string,
    { from: Required<ReplaceModel>; to: Required<ReplaceModel>; rows: number }
  >();
  for (const list of lists)
    for (const entry of list) {
      const provider = providers.find((candidate) => candidate.instanceId === entry.instanceId);
      if (provider === undefined || !provider.models.some((model) => model.slug === entry.model))
        continue;
      const newer = newerOfFamily(provider, entry.model);
      if (newer === undefined || billingHold(provider, newer) !== null) continue;
      const key = `${entry.model}\n${newer}`;
      const known = offers.get(key);
      if (known !== undefined) {
        known.rows += 1;
        continue;
      }
      offers.set(key, {
        from: { slug: entry.model, name: describeModel(provider, entry.model).name ?? entry.model },
        to: { slug: newer, name: describeModel(provider, newer).name ?? newer },
        rows: 1,
      });
    }
  // Offered only where Replace would change a row: the planner's own rules
  // (a disabled source, Complex or Review taking a free model, an open-model
  // Review route) leave some rows as they are, and its count is what changes.
  return [...offers.values()].flatMap((offer) => {
    // Rows that name the old model; a later copy of the new one it drops is not one.
    const rows = planModelReplacement({
      settings,
      providers,
      from: offer.from,
      to: offer.to,
    }).rows.filter((row) => row.note !== "duplicate-removed").length;
    return rows === 0 ? [] : [{ ...offer, rows }];
  });
}
