/**
 * What the Models page shows and accepts: the Sources order (harnesses and
 * subscriptions, in the order a model is tried on them), each track's rows
 * with the sources that can run them, and the moves that cannot work, each
 * with its reason. Pure, so the page and its tests read one answer.
 *
 * @module modelTrackRules
 */
import {
  DEFAULT_MODEL_TRACKS,
  isPaidModelBilling,
  MAX_LANE_MODELS,
  providerModelBilling,
  type ModelSelection,
  type ModelTrack,
  type ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { modelSelectionEffortValue } from "./effortLevel.ts";
import { describeModel, isSameModel } from "./modelIdentity.ts";
import { newerOfFamily } from "./modelTiers.ts";
import {
  builtInTrackSelection,
  followsBuiltInFamily,
  TRACK_DEFAULT_EFFORT,
  isFreePlanProvider,
  isFreeTrackModel,
  makerInstanceId,
  providerHomeFamily,
  providersForModel,
  trackStartEffort,
  withTrackEffort,
} from "./modelTracks.ts";
import { type ModelFamily, modelFamily } from "./modelVendor.ts";
import { isOpenModelRoute } from "./openModelPresets.ts";
import {
  canTakeTurn,
  isGeminiSpendProvider,
  isPaidModelOn,
  isPerTokenProvider,
  isUnknownBillingAgent,
  providerUsedPercent,
  type UsageUnknownReason,
  usageUnknownReason,
} from "./providerFallback.ts";
import { providerUsageReading } from "./providerUsageReading.ts";

export type SourceState = "ready" | "limited" | "sign-in" | "not-installed" | "not-ready";

export interface SourceStatus {
  readonly state: SourceState;
  /** When a limited source has room again, when the provider says. */
  readonly until: number | null;
  /**
   * A spent source that still runs its included models (Copilot's premium
   * requests used up). It stays limited: premium models are refused there.
   */
  readonly stillRuns: boolean;
}

/**
 * Whether `provider` can run `model` now, and what stands in the way when it
 * cannot. A spent limit and its reset come from the shared usage reading, so
 * this chip and the provider card never disagree. Only an account-wide or
 * model-matched spend, or every model group spent, counts: one spent model
 * group (one Antigravity quota) does not stop the whole source. A native
 * denial reads as spent only on a ready provider; any other provider that
 * cannot take a turn is `not-ready`, so its own error shows.
 */
export function sourceStatus(
  provider: ServerProvider,
  nowMs: number,
  model?: string | undefined,
): SourceStatus {
  if (!provider.installed) return { state: "not-installed", until: null, stillRuns: false };
  if (provider.auth.status === "unauthenticated")
    return { state: "sign-in", until: null, stillRuns: false };
  const reading = providerUsageReading(provider, nowMs, model);
  if (reading.kind === "spent")
    return { state: "limited", until: reading.resetsAt, stillRuns: reading.stillRuns };
  if (!canTakeTurn(provider, model)) return { state: "not-ready", until: null, stillRuns: false };
  return { state: "ready", until: null, stillRuns: false };
}

/** Why a source is never picked on its own, or null when it may be. */
export type SourceHold = "per-token" | "unknown-billing";

/** Gemini CLI's Google sign-ins: a licensed seat, not a Cloud project billed per token. */
const GOOGLE_LOGIN_AUTH_TYPES: ReadonlySet<string> = new Set(["oauth-personal", "oauth-business"]);

/**
 * A Gemini CLI signed in with Google is held by its name alone
 * (`isGeminiSpendProvider`), yet nothing says it bills per use. Read from the
 * sign-in the snapshot carries (`auth.type`), never from its label.
 */
function isGoogleLoginHeldByName(provider: ServerProvider, paidModel: boolean): boolean {
  return (
    !paidModel &&
    provider.auth.apiKeyBilling !== true &&
    GOOGLE_LOGIN_AUTH_TYPES.has(provider.auth.type ?? "") &&
    isGeminiSpendProvider(provider)
  );
}

export function sourceHold(
  provider: ServerProvider,
  /** The model as this source spells it: its own billing can hold a plan source. */
  slug?: string | undefined,
): SourceHold | null {
  const paidModel = isPaidModelBilling(providerModelBilling(provider, slug));
  // Still never picked on its own, but not called per use.
  if (isGoogleLoginHeldByName(provider, paidModel)) return "unknown-billing";
  if (isPerTokenProvider(provider) || isGeminiSpendProvider(provider) || paidModel)
    return "per-token";
  return isUnknownBillingAgent(provider, slug) ? "unknown-billing" : null;
}

/**
 * Why a source cannot take `slug` on a track by itself, or null when it can.
 * A source whose models report their billing one by one mixes billing kinds
 * (Pi lists subscription models beside OpenRouter ones), so a model there
 * that reports none, or one the person added, is not proven free of
 * per-token cost.
 */
export function unprovenBillingHold(provider: ServerProvider, slug: string): SourceHold | null {
  const hold = sourceHold(provider, slug);
  if (hold !== null) return hold;
  if (providerModelBilling(provider, slug) !== undefined) return null;
  // A model the person added (Pi's OpenRouter routes) proves nothing about its
  // cost, and Pi can list them before its catalog reports any billing.
  const custom = provider.models.find((model) => model.slug === slug)?.isCustom === true;
  const reportsBilling = provider.models.some((model) => model.billing !== undefined);
  return custom || reportsBilling || provider.driver === "pi" ? "unknown-billing" : null;
}

export interface SourceRow {
  readonly provider: ServerProvider;
  readonly status: SourceStatus;
  /** The vendor whose models this source is the own harness for; null for a reseller. */
  readonly home: ModelFamily | null;
  /** Set when the source is never picked automatically. */
  readonly hold: SourceHold | null;
  readonly free: boolean;
}

/**
 * The enabled sources in the order a model is tried on them: the saved order,
 * then harnesses, then other subscriptions. Sources that are never picked on
 * their own always come last, whatever was saved.
 */
export function describeSources(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly order?: ReadonlyArray<ProviderInstanceId> | null | undefined;
  readonly nowMs: number;
}): ReadonlyArray<SourceRow> {
  const saved = input.order ?? [];
  const rank = (provider: ServerProvider, listed: number) => {
    const at = saved.indexOf(provider.instanceId);
    return [
      sourceHold(provider) === null ? 0 : 1,
      at === -1 ? Number.MAX_SAFE_INTEGER : at,
      providerHomeFamily(provider) === null ? 1 : 0,
      listed,
    ];
  };
  return input.providers
    .map((provider, listed) => ({ provider, rank: rank(provider, listed) }))
    .filter((entry) => entry.provider.enabled)
    .sort((a, b) => {
      for (let i = 0; i < a.rank.length; i++) {
        const diff = a.rank[i]! - b.rank[i]!;
        if (diff !== 0) return diff;
      }
      return 0;
    })
    .map(({ provider }) => ({
      provider,
      status: sourceStatus(provider, input.nowMs),
      home: providerHomeFamily(provider),
      hold: sourceHold(provider),
      free: isFreePlanProvider(provider),
    }));
}

export type SourceMoveRefusal = "held-source" | "into-held";

/**
 * Moving the source at `from` to `to` in `rows`, or the reason it cannot
 * move: a source billed per token (or with unknown billing) stays below the
 * automatic ones, and an automatic one never goes below them.
 */
export function moveSource(
  rows: ReadonlyArray<SourceRow>,
  from: number,
  to: number,
  /** The order saved before the move: ids not shown now (a disabled source) keep a place. */
  saved: ReadonlyArray<ProviderInstanceId> = [],
): { readonly order: ReadonlyArray<ProviderInstanceId> } | { readonly refused: SourceMoveRefusal } {
  const moving = rows[from];
  const target = rows[to];
  if (moving === undefined || target === undefined || from === to)
    return { order: fullOrder(rows, saved) };
  if (moving.hold !== null) return { refused: "held-source" };
  if (target.hold !== null) return { refused: "into-held" };
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return { order: fullOrder(next, saved) };
}

/**
 * The order to save: the rows as shown (held ones are already last), then
 * every id saved before that has no row now. A held source the person named
 * keeps its name in the list, which is what lets the same model continue on it.
 */
function fullOrder(
  rows: ReadonlyArray<SourceRow>,
  saved: ReadonlyArray<ProviderInstanceId>,
): ReadonlyArray<ProviderInstanceId> {
  const shown = rows.map((row) => row.provider.instanceId);
  const named = new Set(saved);
  const kept = shown.filter((id, at) => rows[at]!.hold === null || named.has(id));
  return [...kept, ...saved.filter((id) => !shown.includes(id))];
}

export interface TrackSource {
  readonly provider: ServerProvider;
  /** The model as this source spells it. */
  readonly slug: string;
  readonly status: SourceStatus;
  /** Set when this source is billed per token or its billing is unknown. */
  readonly hold: SourceHold | null;
  /**
   * Whether the app starts work here by itself. False for a held source nobody
   * named. Review also excludes per-use sources other than explicitly named Gemini.
   */
  readonly used: boolean;
  /**
   * Review only: why a ready source's usage is unknown. A review prefers a
   * source with a fresh reading, so such a row can lose to a lower one, unless
   * its usage was never read, which keeps its place.
   */
  readonly usage: UsageUnknownReason | null;
}

export interface TrackRow {
  /** The stored entry, or null for a built-in row no source here lists. */
  readonly selection: ModelSelection | null;
  /** The model as its maker spells it. */
  readonly model: string;
  readonly name: string;
  readonly builtIn: boolean;
  /** Free tail: tried last, on a free plan first. */
  readonly free: boolean;
  /** A free model saved in Complex or Review, where it does not belong. */
  readonly misplaced: boolean;
  /** The newer release this entry runs on, when its source lists one. */
  readonly follows: string | null;
  /** Where the model runs, first tried first. Empty when nothing here lists it. */
  readonly sources: ReadonlyArray<TrackSource>;
  /**
   * The effort the entry starts at before a source lists its levels: a built-in
   * entry's own level (Medium unless it names one), a saved entry's saved one.
   */
  readonly effort: string | null;
}

/**
 * A track's rows: the saved list, else the built-in order. A built-in model
 * that nothing here lists still shows, with no sources, so the page can say
 * what to install; a saved entry on a held source keeps that source first,
 * because the person named it.
 */
export function describeTrack(input: {
  readonly track: ModelTrack;
  readonly saved: ReadonlyArray<ModelSelection>;
  /**
   * The track was emptied by choice (`isComplexTrackEmpty`): with nothing
   * saved it has no rows, not the built-in order. Only Complex can be.
   */
  readonly empty?: boolean | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | null | undefined;
  readonly nowMs: number;
}): ReadonlyArray<TrackRow> {
  // The order the resolvers walk: the entry's own source (for a built-in row,
  // the best one before room is read), then the others by the Sources order,
  // the maker's harness and, outside Review, the most room. Held sources come
  // last and are never started on unless the person named one. An open-model
  // route is held whatever it bills (1513), with no hold label of its own.
  const held = (provider: ServerProvider, slug: string) =>
    sourceHold(provider, slug) !== null || isOpenModelRoute(provider);
  const sourcesOf = (
    slug: string,
    free: boolean,
    named?: ProviderInstanceId,
    family = named === undefined,
  ) => {
    const ranked = (withRoom: boolean) =>
      providersForModel({
        providers: input.providers,
        model: { slug },
        order: input.sourceOrder ?? undefined,
        preferFree: free,
        // A built-in row runs on whichever release of its family a source lists.
        family,
        ...(withRoom && input.track !== "review"
          ? {
              usedPercent: (provider: ServerProvider, served: string) =>
                providerUsedPercent(provider, input.nowMs, served),
            }
          : {}),
      });
    const open = (list: ReturnType<typeof ranked>) =>
      list.filter((choice) => !held(choice.provider, choice.slug));
    const first =
      named ?? open(ranked(false))[0]?.provider.instanceId ?? ranked(false)[0]?.provider.instanceId;
    const all = ranked(true);
    return [
      ...all.filter(({ provider }) => provider.instanceId === first),
      ...open(all).filter(({ provider }) => provider.instanceId !== first),
      ...all.filter(
        (choice) => choice.provider.instanceId !== first && held(choice.provider, choice.slug),
      ),
    ].map(({ provider, slug: served }) => {
      const hold = sourceHold(provider, served);
      return {
        provider,
        slug: served,
        status: sourceStatus(provider, input.nowMs, served),
        hold,
        used:
          !held(provider, served) ||
          (provider.instanceId === named &&
            // Review never runs an open-model route, even one saved there by hand (D-08).
            !(input.track === "review" && isOpenModelRoute(provider)) &&
            (input.track !== "review" ||
              !isPaidModelOn(provider, served) ||
              isGeminiSpendProvider(provider))),
        usage: input.track === "review" ? usageUnknownReason(provider, input.nowMs, served) : null,
      };
    });
  };
  if (input.saved.length === 0 && input.empty === true && input.track === "complex") return [];
  if (input.saved.length > 0) {
    return input.saved.map((selection) => {
      const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
      const names = describeModel(provider, selection.model);
      const freeModel = isFreeTrackModel(names);
      const free = input.track === "daily" && freeModel;
      // Saved from a built-in row: it runs and reads like that row (`followsBuiltInFamily`).
      const family = followsBuiltInFamily(input.track, selection.model);
      const sources = sourcesOf(selection.model, free, selection.instanceId, family);
      const first = family ? sources.find((source) => source.used) : undefined;
      const listedName =
        first === undefined ? undefined : describeModel(first.provider, first.slug).name;
      const builtInName = family
        ? DEFAULT_MODEL_TRACKS[input.track].find((entry) => entry.model === selection.model)?.name
        : undefined;
      const newer =
        first !== undefined
          ? newerOfFamily(first.provider, first.slug)
          : provider !== undefined &&
              provider.models.some((model) => model.slug === selection.model)
            ? newerOfFamily(provider, selection.model)
            : undefined;
      return {
        selection,
        model: selection.model,
        name:
          listedName !== undefined && listedName !== first?.slug
            ? listedName
            : (builtInName ?? names.name ?? selection.model),
        builtIn: false,
        free,
        misplaced: freeModel && input.track !== "daily",
        follows: newer ?? null,
        sources,
        effort:
          modelSelectionEffortValue(selection) ?? trackStartEffort(input.track, selection.model),
      };
    });
  }
  return DEFAULT_MODEL_TRACKS[input.track].map((entry) => {
    const free = entry.free === true;
    const sources = sourcesOf(entry.model, free);
    // A built-in row starts only on a source the app picks by itself.
    const first = sources.find((source) => source.used);
    const effort = entry.effort ?? TRACK_DEFAULT_EFFORT;
    // A source that names the model by its bare id reads worse than the built-in name.
    const listedName =
      first === undefined ? undefined : describeModel(first.provider, first.slug).name;
    return {
      selection:
        first === undefined ? null : builtInTrackSelection({ effort }, first.provider, first.slug),
      model: entry.model,
      name: listedName === undefined || listedName === first?.slug ? entry.name : listedName,
      builtIn: true,
      free,
      misplaced: false,
      follows: first === undefined ? null : (newerOfFamily(first.provider, first.slug) ?? null),
      sources,
      effort,
    };
  });
}

/**
 * A built-in track saved as the person's own list with one row changed, such
 * as its effort: every built-in entry as it is, by its maker's name
 * (`gpt-6.2-sol`, so it keeps following its newest release), at the level its
 * row shows; a model no source here lists is kept under its maker's own
 * harness. Only the row at `at` takes `selection`'s options.
 */
export function savedBuiltInTrack(input: {
  readonly rows: ReadonlyArray<TrackRow>;
  readonly at: number;
  readonly selection: ModelSelection;
  /** The row at `at` moves to `selection`'s source and model, not only its options. */
  readonly replaceSource?: boolean;
}): ReadonlyArray<ModelSelection> {
  return input.rows.flatMap((row, index) => {
    if (index === input.at && input.replaceSource === true) return [input.selection];
    const instanceId =
      row.selection?.instanceId ?? makerInstanceId({ slug: row.model, name: row.name });
    if (instanceId === null) return [];
    const options = index === input.at ? input.selection.options : row.selection?.options;
    return [{ instanceId, model: row.model, ...(options === undefined ? {} : { options }) }];
  });
}

export type TrackEntryRefusal =
  | "duplicate"
  | "full"
  | "free-in-hard-track"
  | "free-not-last"
  | "open-model-review"
  | SourceHold;

/**
 * The entry a track saves for a picked model. The picker hands over one
 * source per model, and it may be one a track never starts on (billed per
 * use, or billing unknown) while a subscription here lists the same model:
 * the entry then goes on the first such source in the Sources order, and the
 * held ones stay in its row as never automatic. Null when only held sources
 * list the model. An open-model route is the person's own pick and is kept.
 */
export function trackEntrySource(input: {
  readonly entry: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | null | undefined;
}): ModelSelection | null {
  const picked = input.providers.find((entry) => entry.instanceId === input.entry.instanceId);
  if (picked === undefined || isOpenModelRoute(picked)) return input.entry;
  if (sourceHold(picked, input.entry.model) === null) return input.entry;
  const automatic = otherSources(input, picked).find(
    // Nobody named this source, so its billing must be proven, as for a replaced model.
    ({ provider, slug }) =>
      unprovenBillingHold(provider, slug) === null && !isOpenModelRoute(provider),
  );
  // Options are saved under the picked harness's own ids, so they do not move.
  return automatic === undefined
    ? null
    : { instanceId: automatic.provider.instanceId, model: automatic.slug };
}

/**
 * The other sources that list the picked model. A spelling without a digit
 * ("auto") names a different selector on each source, so it has none.
 */
function otherSources(
  input: {
    readonly entry: ModelSelection;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | null | undefined;
  },
  picked: ServerProvider,
) {
  const names = describeModel(picked, input.entry.model);
  return providersForModel({
    providers: input.providers,
    model: names,
    order: input.sourceOrder ?? undefined,
    // A free model only joins Daily, where a free plan is tried before a paid one.
    preferFree: isFreeTrackModel(names),
  }).filter(
    ({ provider, slug }) =>
      provider.instanceId !== picked.instanceId &&
      isSameModel(describeModel(provider, slug), names),
  );
}

/** Why `model` cannot join `track`, or null when it can. */
export function trackEntryRefusal(input: {
  readonly track: ModelTrack;
  readonly model: { readonly slug: string; readonly name?: string };
  readonly existing: ReadonlyArray<ModelSelection>;
  readonly providers: ReadonlyArray<ServerProvider>;
  /**
   * The source picked for the new entry. One billed per token, or with
   * unknown billing, refuses the entry only when no other source here lists
   * the model (`trackEntrySource`). An open-model route (1513) is added by
   * hand to Daily or Complex and runs only where the person put it; Review
   * refuses every open-model route, keyed or local (D-08).
   */
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | null | undefined;
}): TrackEntryRefusal | null {
  const names = (selection: ModelSelection) =>
    describeModel(
      input.providers.find((entry) => entry.instanceId === selection.instanceId),
      selection.model,
    );
  if (input.existing.some((entry) => isSameModel(names(entry), input.model))) return "duplicate";
  if (input.existing.length >= MAX_LANE_MODELS) return "full";
  if (input.track !== "daily" && isFreeTrackModel(input.model)) return "free-in-hard-track";
  const source = input.providers.find((entry) => entry.instanceId === input.instanceId);
  if (source === undefined) return null;
  if (isOpenModelRoute(source)) return input.track === "review" ? "open-model-review" : null;
  const hold = sourceHold(source, input.model.slug);
  if (hold === null) return null;
  const pick = {
    entry: { instanceId: source.instanceId, model: input.model.slug },
    providers: input.providers,
    sourceOrder: input.sourceOrder,
  };
  if (trackEntrySource(pick) !== null) return null;
  // "Billed per use" only when that is true of every source that lists the model.
  return otherSources(pick, source).every(
    ({ provider, slug }) => unprovenBillingHold(provider, slug) === "per-token",
  )
    ? hold
    : "unknown-billing";
}

/**
 * The track after moving the entry at `from` to `to`, or why it cannot move:
 * on Daily a free entry stays after every other one, so it is only used last.
 */
export function moveTrackEntry(input: {
  readonly track: ModelTrack;
  readonly entries: ReadonlyArray<ModelSelection>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly from: number;
  readonly to: number;
}):
  | { readonly entries: ReadonlyArray<ModelSelection> }
  | { readonly refused: Extract<TrackEntryRefusal, "free-not-last"> } {
  const next = [...input.entries];
  if (next[input.from] === undefined || next[input.to] === undefined) return { entries: next };
  next.splice(input.to, 0, ...next.splice(input.from, 1));
  if (input.track !== "daily") return { entries: next };
  const free = next.map((entry) =>
    isFreeTrackModel(
      describeModel(
        input.providers.find((provider) => provider.instanceId === entry.instanceId),
        entry.model,
      ),
    ),
  );
  const firstFree = free.indexOf(true);
  return firstFree !== -1 && free.slice(firstFree).includes(false)
    ? { refused: "free-not-last" }
    : { entries: next };
}

/**
 * An entry appended to a track in the place the rules give it: on Daily a
 * paid entry goes before the free tail.
 */
export function addTrackEntry(input: {
  readonly track: ModelTrack;
  readonly entries: ReadonlyArray<ModelSelection>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly entry: ModelSelection;
}): ReadonlyArray<ModelSelection> {
  // A new entry carries the level it starts at, so the list saves what it shows.
  const entry = withTrackEffort(
    input.entry,
    input.providers,
    trackStartEffort(input.track, input.entry.model),
  );
  if (input.track !== "daily") return [...input.entries, entry];
  const isFree = (entry: ModelSelection) =>
    isFreeTrackModel(
      describeModel(
        input.providers.find((provider) => provider.instanceId === entry.instanceId),
        entry.model,
      ),
    );
  if (isFree(entry)) return [...input.entries, entry];
  const tail = input.entries.findIndex(isFree);
  return tail === -1
    ? [...input.entries, entry]
    : [...input.entries.slice(0, tail), entry, ...input.entries.slice(tail)];
}

/** The single family every Review row belongs to, when a review could not cross families. */
export function singleReviewFamily(rows: ReadonlyArray<TrackRow>): ModelFamily | null {
  const families = new Set(rows.map((row) => modelFamily({ slug: row.model, name: row.name })));
  const [only] = [...families];
  return families.size === 1 && only !== undefined && only !== "other" ? only : null;
}
