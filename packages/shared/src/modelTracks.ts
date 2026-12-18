/**
 * Model tracks: Daily, Complex and Review, the three ordered model lists.
 * A track names models; this module decides where each one runs. A model's
 * maker comes first (Claude models on a Claude subscription, GPT on Codex),
 * then every other provider that lists it, the one with the most room first.
 * A track the person never saved takes the built-in order
 * (`DEFAULT_MODEL_TRACKS`), fitted to the providers this machine has.
 *
 * @module modelTracks
 */
import { fitCodexSpeed, withTrackEntryCodexSpeed } from "./codexSpeed.ts";
import {
  findEffortDescriptor,
  isEffortSelection,
  modelSelectionEffortValue,
  resolveEffort,
  withEffortSelection,
} from "./effortLevel.ts";
import {
  complexFallsBackToDaily,
  DEFAULT_MODEL_TRACKS,
  isComplexTrackEmpty,
  isPaidModelBilling,
  type ModelLane,
  type ModelLanes,
  type ModelSelection,
  type ModelTrack,
  type ProviderInstanceId,
  providerModelBilling,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { isSameModel, sameModelOn } from "./modelIdentity.ts";
import { newestOfFamily } from "./modelTiers.ts";
import { isOpenModelRoute } from "./openModelPresets.ts";
import {
  isGeminiSpendProvider,
  isPerTokenProvider,
  isUnknownBillingAgent,
  providerUsedPercent,
} from "./providerFallback.ts";
import { type ModelFamily, modelFamily } from "./modelVendor.ts";

type TrackProvider = Pick<ServerProvider, "instanceId" | "driver" | "enabled" | "models"> &
  Partial<Pick<ServerProvider, "auth">>;
type ModelNames = { readonly slug: string; readonly name?: string };

/** The lane a track is stored in; Review lives in the adversarial review settings. */
export const TRACK_LANES: Readonly<Record<Exclude<ModelTrack, "review">, ModelLane>> = {
  daily: "routine",
  complex: "complex",
};
const TRACK_OF_LANE: Readonly<Record<ModelLane, Exclude<ModelTrack, "review">>> = {
  routine: "daily",
  complex: "complex",
};

/** Drivers that are a vendor's own way to run its models. */
const DRIVER_HOME_FAMILY: Readonly<Record<string, ModelFamily>> = {
  claudeAgent: "claude",
  codex: "openai",
  muse: "meta",
  grok: "xai",
  antigravity: "google",
};

/**
 * The vendor whose models `provider` is the maker's own route to, or null for
 * a provider that resells other vendors' models (GitHub Copilot, Cursor,
 * Devin). An agent behind the shared ACP driver is read from its instance id.
 */
export function providerHomeFamily(
  provider: Pick<ServerProvider, "instanceId" | "driver">,
): ModelFamily | null {
  const byDriver = DRIVER_HOME_FAMILY[provider.driver];
  if (byDriver !== undefined) return byDriver;
  const id = provider.instanceId.toLowerCase();
  if (/gemini/.test(id)) return "google";
  if (/grok/.test(id)) return "xai";
  return null;
}

/**
 * The source id a built-in entry is saved under when no source here lists it:
 * its maker's own harness (`codex` for GPT, `muse` for Muse). Null for a model
 * of no known maker.
 */
export function makerInstanceId(model: ModelNames): ProviderInstanceId | null {
  const family = modelFamily(model);
  const driver = Object.keys(DRIVER_HOME_FAMILY).find((key) => DRIVER_HOME_FAMILY[key] === family);
  return driver === undefined ? null : (driver as ProviderInstanceId);
}

/** Whether `provider` is the maker's own route to `model`. */
export function isMakerOf(
  provider: Pick<ServerProvider, "instanceId" | "driver">,
  model: ModelNames,
): boolean {
  return providerHomeFamily(provider) === modelFamily(model);
}

/** Whether `provider` is signed in to a plan that costs nothing (ChatGPT Free, Copilot Free). */
export function isFreePlanProvider(provider: Partial<Pick<ServerProvider, "auth">>): boolean {
  return /\bfree\b/i.test(provider.auth?.label ?? "");
}

export interface ModelProviderChoice<P extends TrackProvider = TrackProvider> {
  readonly provider: P;
  /** The model as this provider spells it. */
  readonly slug: string;
}

/**
 * The enabled providers that list `model`, best first: the person's own
 * provider order, a free plan for a free entry, then the model's maker, then providers billed by plan
 * before ones billed per token, then the most room, then listed order.
 * `usedPercent` is the room reading; a provider it returns null for sorts
 * after every provider with a reading.
 */
export function providersForModel<P extends TrackProvider>(input: {
  readonly providers: ReadonlyArray<P>;
  readonly model: ModelNames;
  /** "Also served by": providers the person ranked for the same model. */
  readonly order?: ReadonlyArray<ProviderInstanceId> | undefined;
  readonly usedPercent?: ((provider: P, slug: string) => number | null) | undefined;
  /** A free-tail entry: an account on a free plan comes before the maker's paid one. */
  readonly preferFree?: boolean | undefined;
  /**
   * A built-in entry: a provider that lists another release of the model's
   * family serves its newest one (GPT-6.1 Sol for a GPT-6.2 Sol entry).
   */
  readonly family?: boolean | undefined;
}): ReadonlyArray<ModelProviderChoice<P>> {
  const personRank = (instanceId: ProviderInstanceId) => {
    const index = input.order?.indexOf(instanceId) ?? -1;
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return input.providers
    .flatMap((provider, listed) => {
      if (!provider.enabled) return [];
      const slug =
        sameModelOn(provider, input.model) ??
        (input.family === true ? newestOfFamily(provider, input.model.slug) : undefined);
      if (slug === undefined) return [];
      const used = input.usedPercent?.(provider, slug) ?? null;
      return [
        {
          choice: { provider, slug },
          rank: [
            personRank(provider.instanceId),
            input.preferFree === true && !isFreePlanProvider(provider) ? 1 : 0,
            isMakerOf(provider, input.model) ? 0 : 1,
            isPaidModelBilling(providerModelBilling(provider, slug)) ? 1 : 0,
            used ?? 101,
            listed,
          ] as const,
        },
      ];
    })
    .sort((a, b) => {
      for (let i = 0; i < a.rank.length; i++) {
        const diff = a.rank[i]! - b.rank[i]!;
        if (diff !== 0) return diff;
      }
      return 0;
    })
    .map((entry) => entry.choice);
}

/**
 * A source the app never starts work on by itself: billed per token, billing
 * unknown, or an open-model route (1513), which runs only where the person
 * put it, whatever it bills. Callers keep a source the person named first.
 */
export function isHeldSource(provider: ServerProvider, slug?: string | undefined): boolean {
  if (isOpenModelRoute(provider)) return true;
  // The model's own billing counts too: a plan source can list one model it bills per use.
  const billing = providerModelBilling(provider, slug);
  if (billing === "unknown" || isPaidModelBilling(billing)) return true;
  // A provider described without its sign-in (a bare list of models) says nothing about billing.
  if ((provider as Partial<ServerProvider>).auth === undefined) return false;
  return (
    isPerTokenProvider(provider) ||
    isGeminiSpendProvider(provider) ||
    isUnknownBillingAgent(provider)
  );
}

/** Whether `model` is a built-in free entry: it closes Daily and never serves Complex or Review. */
export function isFreeTrackModel(model: ModelNames): boolean {
  return DEFAULT_MODEL_TRACKS.daily.some(
    (entry) => entry.free === true && isSameModel({ slug: entry.model }, model),
  );
}

/**
 * A built-in track fitted to this machine: each model on the best provider
 * that lists it (see `providersForModel`). A model nothing here lists is left
 * out, so the order never names something that cannot run.
 */
export function defaultTrackSelections(
  track: ModelTrack,
  providers: ReadonlyArray<TrackProvider>,
  /** The saved Sources order: a source the person ranked first wins over the maker's harness. */
  order?: ReadonlyArray<ProviderInstanceId> | null,
): ReadonlyArray<ModelSelection> {
  return DEFAULT_MODEL_TRACKS[track].flatMap((entry) => {
    // Never a source billed per token or with unknown billing: a built-in
    // entry is nobody's spending choice, whatever a saved Sources order ranks first.
    const best = providersForModel({
      providers,
      model: { slug: entry.model },
      order: order ?? undefined,
      preferFree: entry.free,
      family: true,
    }).find(
      ({ provider, slug }) =>
        !isHeldSource(provider as Partial<ServerProvider> as ServerProvider, slug),
    );
    return best === undefined
      ? []
      : [
          builtInTrackSelection(
            { effort: entry.effort ?? TRACK_DEFAULT_EFFORT },
            best.provider,
            best.slug,
          ),
        ];
  });
}

/**
 * A built-in entry on one source: its effort at the nearest level that source
 * offers, none when the model has no effort setting. The Models page and the
 * resolvers build rows with this, so saving a built-in list keeps the effort.
 */
export function builtInTrackSelection(
  entry: { readonly effort?: string | undefined },
  provider: Pick<TrackProvider, "instanceId" | "models">,
  slug: string,
): ModelSelection {
  const selection = { instanceId: provider.instanceId, model: slug };
  const descriptors = provider.models.find((model) => model.slug === slug)?.capabilities
    ?.optionDescriptors;
  const effort = entry.effort === undefined ? null : resolveEffort(entry.effort, descriptors);
  return effort === null || !effort.ok
    ? selection
    : { ...selection, options: withEffortSelection(undefined, effort) };
}

/**
 * Whether an entry saved in `track` names one of that track's built-in models
 * by its maker's spelling (`gpt-6.2-sol`), as a built-in list saved from the
 * Models page does. Such an entry runs on whichever release of its family a
 * source lists, like the built-in row it came from. A model saved in a track
 * whose built-in order does not name it (Muse Wonder Full on Daily) runs as itself.
 */
export function followsBuiltInFamily(track: ModelTrack, model: string): boolean {
  return DEFAULT_MODEL_TRACKS[track].some((entry) => entry.model === model);
}

/**
 * A saved entry as it runs here: an entry that follows its built-in family
 * (`followsBuiltInFamily`) on the release its own source lists, else on the
 * best other source that lists one, its effort matched there. An entry no
 * source here lists stays as saved, like any saved entry, so the Models page
 * and the runtime read the same list. Any other entry is returned as it is.
 */
export function fitSavedTrackEntry(
  track: ModelTrack,
  entry: ModelSelection,
  providers: ReadonlyArray<TrackProvider>,
  order?: ReadonlyArray<ProviderInstanceId> | null,
): ModelSelection {
  if (!followsBuiltInFamily(track, entry.model)) return entry;
  const own = providers.find((provider) => provider.instanceId === entry.instanceId);
  const served =
    own === undefined || !own.enabled
      ? undefined
      : (sameModelOn(own, { slug: entry.model }) ?? newestOfFamily(own, entry.model));
  if (served !== undefined) return served === entry.model ? entry : { ...entry, model: served };
  const best = providersForModel({
    providers,
    model: { slug: entry.model },
    order: order ?? undefined,
    preferFree: isFreeTrackModel({ slug: entry.model }),
    family: true,
  }).find(
    ({ provider, slug }) =>
      !isHeldSource(provider as Partial<ServerProvider> as ServerProvider, slug),
  );
  return best === undefined
    ? entry
    : trackAlternate(entry, { instanceId: best.provider.instanceId, model: best.slug }, providers);
}

/** The effort a track entry starts at when nobody picked one. */
export const TRACK_DEFAULT_EFFORT = "medium";

/**
 * The level a model starts at in `track` when nobody picked one: the level
 * the built-in order gives the same model there, else Medium. Matched to the
 * model's own levels at use.
 */
export function trackStartEffort(track: ModelTrack, model: string): string {
  return (
    DEFAULT_MODEL_TRACKS[track].find((entry) => isSameModel({ slug: entry.model }, { slug: model }))
      ?.effort ?? TRACK_DEFAULT_EFFORT
  );
}

/**
 * The effort `selection` runs at as a track entry: its saved level, else
 * `fallback` (Medium) matched to the nearest level its model offers. Null for
 * a model its source lists with no effort setting, or a source that no longer
 * lists it. The Models page shows this level and every launch uses it.
 */
export function trackEntryEffort(
  selection: Pick<ModelSelection, "instanceId" | "model" | "options">,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
  fallback: string = TRACK_DEFAULT_EFFORT,
): { readonly optionId: string; readonly value: string; readonly saved: boolean } | null {
  const descriptors = providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((model) => model.slug === selection.model)?.capabilities?.optionDescriptors;
  const descriptor = findEffortDescriptor(descriptors);
  if (descriptor === undefined) return null;
  // A level saved under another harness's option id, or one this model lacks,
  // runs at the nearest level the model offers.
  const own = selection.options?.find((option) => option.id === descriptor.id)?.value;
  const saved = typeof own === "string" ? own : modelSelectionEffortValue(selection);
  if (typeof saved === "string") {
    const kept = resolveEffort(saved, descriptors);
    if (kept.ok) return { optionId: kept.optionId, value: kept.value, saved: true };
  }
  const resolved = resolveEffort(fallback, descriptors);
  return resolved.ok ? { optionId: resolved.optionId, value: resolved.value, saved: false } : null;
}

/** A track entry with the effort it runs at written into its options (see `trackEntryEffort`). */
export function withTrackEffort<S extends ModelSelection>(
  selection: S,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
  fallback?: string,
): S {
  const effort = trackEntryEffort(selection, providers, fallback);
  if (effort === null) return selection;
  const written = selection.options?.some(
    (option) => option.id === effort.optionId && option.value === effort.value,
  );
  if (written) return selection;
  // One effort option, under the id this model reads.
  const others = (selection.options ?? []).filter(
    (option) => !isEffortSelection(option) && option.id !== effort.optionId,
  );
  return { ...selection, options: [...others, { id: effort.optionId, value: effort.value }] };
}

/**
 * The same model on another source: the options go along when the source
 * runs the same harness, else the entry's effort is matched to the nearest
 * level that source offers. An entry with no effort sends none.
 */
export function trackAlternate(
  entry: ModelSelection,
  alternate: { readonly instanceId: ProviderInstanceId; readonly model: string },
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models" | "driver">>,
): ModelSelection {
  const driverOf = (instanceId: ProviderInstanceId) =>
    providers.find((source) => source.instanceId === instanceId)?.driver;
  if (entry.options === undefined) return { ...alternate };
  if (driverOf(entry.instanceId) === driverOf(alternate.instanceId))
    return { ...alternate, options: entry.options };
  const effort = modelSelectionEffortValue(entry);
  return effort === undefined
    ? { ...alternate }
    : withTrackEffort({ ...alternate }, providers, effort);
}

/** The model option that turns Ultracode on for a Claude Code thread. */
const ULTRACODE_OPTION = "ultracode";

/**
 * Whether the entry's own source lists its model with an Ultracode switch.
 * Only then does a track row show one, and only then is an entry's Ultracode
 * applied: the same model on another harness (Opus through Copilot) has none.
 */
export function trackEntryOffersUltracode(
  selection: Pick<ModelSelection, "instanceId" | "model">,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
): boolean {
  return (
    providers
      .find((provider) => provider.instanceId === selection.instanceId)
      ?.models.find((model) => model.slug === selection.model)
      ?.capabilities?.optionDescriptors?.some(
        (descriptor) => descriptor.type === "boolean" && descriptor.id === ULTRACODE_OPTION,
      ) === true
  );
}

/** Whether a track entry is saved with Ultracode on. */
export function trackEntryUltracode(selection: Pick<ModelSelection, "options">): boolean {
  return (
    selection.options?.some((option) => option.id === ULTRACODE_OPTION && option.value === true) ===
    true
  );
}

/**
 * A track entry with Ultracode on, or with the option removed. Off is never
 * saved as `false`: a thread from such a row follows the Claude workflow mode,
 * as it did before rows had the switch.
 */
export function withTrackUltracode<S extends ModelSelection>(selection: S, on: boolean): S {
  const others = (selection.options ?? []).filter((option) => option.id !== ULTRACODE_OPTION);
  if (on) return { ...selection, options: [...others, { id: ULTRACODE_OPTION, value: true }] };
  if (others.length === (selection.options ?? []).length) return selection;
  const { options: _options, ...rest } = selection;
  return (others.length === 0 ? rest : { ...rest, options: others }) as S;
}

/**
 * The selection a thread starts on with the Ultracode of the track `entry` it
 * was started from. The row only fills an option nobody set: a selection that
 * names `ultracode` either way keeps it, and a model that does not offer the
 * option never gets it. Returns the same object when nothing is added.
 */
export function withTrackEntryUltracode<S extends ModelSelection>(
  selection: S,
  entry: Pick<ModelSelection, "options">,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
): S {
  // A resolved routing decision can carry an explicit off, even though a
  // saved row represents off by omitting the option.
  const option = entry.options?.find((item) => item.id === ULTRACODE_OPTION);
  if (typeof option?.value !== "boolean") return selection;
  if (selection.options?.some((option) => option.id === ULTRACODE_OPTION)) return selection;
  if (!trackEntryOffersUltracode(selection, providers)) return selection;
  return { ...selection, options: [...(selection.options ?? []), option] };
}

/** A fallback model chosen by the app is a routing seed, not a caller preference. */
export function trackLaunchBaseline(selection: ModelSelection, appPicked: boolean): ModelSelection {
  return appPicked ? withTrackUltracode(selection, false) : selection;
}

/** A model move takes the destination row's options except for a launch's own switch. */
export function movedTrackUltracode(
  destination: ModelSelection,
  baseline: ModelSelection,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
): ModelSelection {
  if (!trackEntryOffersUltracode(destination, providers))
    return withTrackUltracode(destination, false);
  const choice = baseline.options?.find((item) => item.id === ULTRACODE_OPTION);
  if (typeof choice?.value !== "boolean") return destination;
  const others = (destination.options ?? []).filter((item) => item.id !== ULTRACODE_OPTION);
  return { ...destination, options: [...others, choice] };
}

/**
 * A selection that matches a Daily or Complex row, with that row's Ultracode:
 * a launch that named its model, or a thread moving onto a row, runs as the
 * row says unless it names `ultracode` itself. `lanes` are the tracks as a
 * launch reads them (`launchTrackLanes`), so the same model on another
 * account of its source counts too. Returns the same object otherwise.
 */
export function withMatchingTrackRowUltracode<S extends ModelSelection>(
  selection: S,
  lanes: Pick<ModelLanes, "routine" | "complex">,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
): S {
  const row = [...lanes.routine, ...lanes.complex].find(
    (entry) =>
      entry.instanceId === selection.instanceId &&
      entry.model === selection.model &&
      trackEntryUltracode(entry),
  );
  return row === undefined ? selection : withTrackEntryUltracode(selection, row, providers);
}

/** Options from the matching saved row, fitted as a launch reads them. */
export function withTrackRowOptions<S extends ModelSelection>(
  selection: S,
  lanes: ModelLanes | null | undefined,
  providers: ReadonlyArray<ServerProvider>,
  order?: ReadonlyArray<ProviderInstanceId> | null,
): S {
  const fitted = launchTrackLanes(lanes, providers, order);
  const withUltracode = withMatchingTrackRowUltracode(selection, fitted, providers);
  const row = [...fitted.routine, ...fitted.complex].find(
    (entry) => entry.instanceId === selection.instanceId && entry.model === selection.model,
  );
  return row === undefined
    ? withUltracode
    : withTrackEntryCodexSpeed(withUltracode, row, providers);
}

/**
 * A track entry as it launches: its Ultracode stays only where the model it
 * runs on offers the switch. An entry fitted to another release or source
 * (`fitSavedTrackEntry`, `trackAlternate`, a newer release) may not.
 */
export function withRunnableTrackUltracode<S extends ModelSelection>(
  selection: S,
  providers: ReadonlyArray<Pick<TrackProvider, "instanceId" | "models">>,
): S {
  return trackEntryOffersUltracode(selection, providers)
    ? selection
    : withoutTrackUltracode(selection);
}

/**
 * A selection as it runs on its own model and account: Ultracode and Codex
 * speed stay only where that model offers them. A reviewer picked from the
 * Review order, a review continued after a limit, and a fallback onto another
 * account of the same harness all carry options chosen for another account
 * (1807); the other options are left as they are.
 */
export function withRunnableTrackOptions<S extends ModelSelection>(
  selection: S,
  providers: ReadonlyArray<ServerProvider>,
): S {
  return withRunnableTrackUltracode(fitCodexSpeed(selection, providers), providers);
}

/**
 * A launch selection without an Ultracode it took from a track row: an entry's
 * option on a model that cannot run it, or a launch the rows do not apply to
 * (a routine's own thread). An explicit `false` is kept.
 */
export function withoutTrackUltracode<S extends ModelSelection>(selection: S): S {
  return trackEntryUltracode(selection) ? withTrackUltracode(selection, false) : selection;
}

/**
 * The empty-track state and Daily fallback switch of `lanes`, only when they
 * differ from the defaults, to spread into lanes rebuilt from it.
 */
export function complexTrackFlags(
  lanes: ModelLanes | null | undefined,
): Pick<ModelLanes, "complexEmpty" | "complexFallsBackToDaily"> {
  return {
    ...(isComplexTrackEmpty(lanes) ? { complexEmpty: true } : {}),
    ...(complexFallsBackToDaily(lanes) ? {} : { complexFallsBackToDaily: false }),
  };
}

export interface EffectiveModelLanes {
  /** The fitted lists, with the flags of the saved lanes (`complexTrackFlags`). */
  readonly lanes: ModelLanes;
  /**
   * Lanes whose order is the built-in one: the person saved nothing for them.
   * A Complex track emptied by choice is not built-in: it fits to no models.
   */
  readonly builtIn: Readonly<Record<ModelLane, boolean>>;
  /** Per entry of `lanes`: whether it runs on any release of its family (built-in, or saved from a built-in row). */
  readonly family: Readonly<Record<ModelLane, ReadonlyArray<boolean>>>;
}

/**
 * The Daily and Complex tracks as lanes: the saved list, else the built-in
 * order fitted to `providers`. Without providers a lane the person never
 * saved stays empty, as it reads on disk.
 */
export function effectiveModelLanes(
  lanes: ModelLanes | null | undefined,
  providers: ReadonlyArray<TrackProvider>,
  order?: ReadonlyArray<ProviderInstanceId> | null,
): EffectiveModelLanes {
  // A saved entry without an effort runs at its start level, as the Models page shows it;
  // one saved from a built-in row runs on the release of its family a source lists.
  const saved = (lane: ModelLane) =>
    (lanes?.[lane] ?? []).map((entry) => ({
      entry: withTrackEffort(
        fitSavedTrackEntry(TRACK_OF_LANE[lane], entry, providers, order),
        providers,
        trackStartEffort(TRACK_OF_LANE[lane], entry.model),
      ),
      family: followsBuiltInFamily(TRACK_OF_LANE[lane], entry.model),
    }));
  const builtIn = {
    routine: (lanes?.routine ?? []).length === 0,
    complex: (lanes?.complex ?? []).length === 0 && !isComplexTrackEmpty(lanes),
  };
  const fit = (lane: ModelLane) => {
    if (builtIn[lane]) {
      const entries = defaultTrackSelections(TRACK_OF_LANE[lane], providers, order);
      return { entries, family: entries.map(() => true) };
    }
    const list = saved(lane);
    return { entries: list.map((item) => item.entry), family: list.map((item) => item.family) };
  };
  const routine = fit("routine");
  const complex = fit("complex");
  return {
    lanes: { routine: routine.entries, complex: complex.entries, ...complexTrackFlags(lanes) },
    builtIn,
    family: { routine: routine.family, complex: complex.family },
  };
}

/** The lane the built-in tracks put `model` in, hardest first; null when neither names it. */
export function defaultLaneOfModel(
  model: ModelNames,
  covers: (entry: string, model: string) => boolean = (entry, slug) =>
    isSameModel({ slug: entry }, { slug }),
): ModelLane | null {
  for (const [lane, track] of [
    ["complex", "complex"],
    ["routine", "daily"],
  ] as const) {
    if (DEFAULT_MODEL_TRACKS[track].some((entry) => covers(entry.model, model.slug))) return lane;
  }
  return null;
}

/**
 * The tracks a new thread or worker walks: every entry followed by the other
 * accounts that run the same model, in the saved Sources order, so a model is
 * passed over only when no account can run it. An added account is never one
 * billed per token or with unknown billing; an entry the person saved keeps
 * its own account first, whatever it bills.
 */
export function launchTrackLanes(
  lanes: ModelLanes | null | undefined,
  providers: ReadonlyArray<ServerProvider>,
  order?: ReadonlyArray<ProviderInstanceId> | null,
  /** With a time, accounts nobody ranked go by room, as the Models page lists them. */
  nowMs?: number,
): ModelLanes {
  const { lanes: fitted, family: follows } = effectiveModelLanes(lanes, providers, order);
  // A built-in entry runs on any release of its family; a saved one on its own
  // model, unless it was saved from a built-in row (`followsBuiltInFamily`).
  const expand = (
    entries: ReadonlyArray<ModelSelection>,
    families: ReadonlyArray<boolean>,
  ): ReadonlyArray<ModelSelection> => {
    const seen = new Set<string>();
    const out: ModelSelection[] = [];
    const push = (selection: ModelSelection) => {
      const key = `${selection.instanceId}\u0000${selection.model}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(selection);
    };
    for (const [at, entry] of entries.entries()) {
      push(fitCodexSpeed(entry, providers));
      for (const { provider, slug } of providersForModel({
        providers,
        model: { slug: entry.model },
        order: order ?? undefined,
        preferFree: isFreeTrackModel({ slug: entry.model }),
        family: families[at] === true,
        ...(nowMs === undefined
          ? {}
          : {
              usedPercent: (source: TrackProvider, served: string) =>
                providerUsedPercent(source as ServerProvider, nowMs, served),
            }),
      })) {
        if (provider.instanceId === entry.instanceId) continue;
        if (isHeldSource(provider as ServerProvider, slug)) continue;
        push(
          fitCodexSpeed(
            trackAlternate(entry, { instanceId: provider.instanceId, model: slug }, providers),
            providers,
          ),
        );
      }
    }
    return out;
  };
  return {
    routine: expand(fitted.routine, follows.routine),
    complex: expand(fitted.complex, follows.complex),
    ...complexTrackFlags(fitted),
  };
}

/**
 * The first Daily entry a source on this machine lists, where a regular
 * thread of a Tracks project starts; null when none is listed. A saved entry
 * can name a source this machine lacks (a built-in list saved where its maker
 * is not set up).
 */
export function firstDailyTrackEntry(
  settings: {
    readonly modelLanes?: ModelLanes | null | undefined;
    readonly defaultModelProviders?: ReadonlyArray<ProviderInstanceId> | null | undefined;
  },
  providers: ReadonlyArray<TrackProvider>,
): ModelSelection | null {
  const listed = (entry: ModelSelection) =>
    providers.some(
      (provider) =>
        provider.instanceId === entry.instanceId &&
        provider.models.some((model) => model.slug === entry.model),
    );
  const entry = effectiveModelLanes(
    settings.modelLanes,
    providers,
    settings.defaultModelProviders,
  ).lanes.routine.find(listed);
  return entry === undefined ? null : fitCodexSpeed(entry, providers);
}

/**
 * The model a new draft shows before anyone picks one: in a project on Tracks
 * the first Daily entry this machine can name, else the project's one model.
 * Sending the draft unpicked lets the server choose from the tracks.
 */
export function projectDraftModelSelection(
  settings: {
    readonly threadModelMode?: "tracks" | "model" | undefined;
    readonly defaultModelSelection: ModelSelection | null;
    readonly modelLanes?: ModelLanes | null | undefined;
    readonly defaultModelProviders?: ReadonlyArray<ProviderInstanceId> | null | undefined;
  },
  providers: ReadonlyArray<TrackProvider>,
): ModelSelection | null {
  if (settings.threadModelMode !== "tracks") return settings.defaultModelSelection;
  return firstDailyTrackEntry(settings, providers) ?? settings.defaultModelSelection;
}
