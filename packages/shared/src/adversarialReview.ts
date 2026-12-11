/**
 * Cross-model adversarial review: which model reviews work another model did.
 * The reviewer order is walked by the fallback system (`describeFallbackOrder`),
 * so sign-in, usage, per-token billing and exclusions follow the same rules
 * as a limited thread's fallback. On top of that a reviewer must belong to a
 * different model family than the author: Claude through GitHub Copilot is
 * still Claude.
 *
 * @module adversarialReview
 */
import type {
  AdversarialReviewSettings,
  ModelSelection,
  ProviderInstanceId,
  ProviderModelTier,
  ProviderModelTiers,
  ServerProvider,
  ThreadReviewMode,
} from "@specweave-studio/contracts";
import {
  defaultTrackSelections,
  fitSavedTrackEntry,
  followsBuiltInFamily,
  providersForModel,
  trackAlternate,
  trackStartEffort,
  withRunnableTrackUltracode,
  withTrackEffort,
} from "./modelTracks.ts";
import { fitCodexSpeed } from "./codexSpeed.ts";
import { type ModelFamily, modelFamily } from "./fallbackOptions.ts";
import { isOpenModelRoute } from "./openModelPresets.ts";
import { describeModel, isSameModel, sameModelOn } from "./modelIdentity.ts";
import { fallbackSelectionKey, tierModelFor } from "./modelTiers.ts";
import {
  describeFallbackOrder,
  type ExcludedFallbackModel,
  type FallbackOrderUnavailable,
  isGeminiSpendProvider,
  isUnknownBillingAgent,
  usageUnknownReason,
} from "./providerFallback.ts";
import { windowAppliesToModel } from "./usageWindows.ts";

/** Families a default reviewer chain tries first; the author's own family is always skipped. */
const REVIEWER_FAMILY_ORDER: ReadonlyArray<ModelFamily> = [
  "google",
  "openai",
  "claude",
  "meta",
  "other",
  "xai",
];

/** Why a reviewer entry was passed over. */
export type ReviewerSkipReason = FallbackOrderUnavailable | "same-family" | "unknown-billing";

export interface ReviewerSkip {
  readonly selection: ModelSelection;
  readonly reason: ReviewerSkipReason;
}

export interface ReviewerResolution {
  /** The model that reviews, or null when no entry can. */
  readonly reviewer: ModelSelection | null;
  /** Entries passed over before the reviewer, in order, with why. */
  readonly skipped: ReadonlyArray<ReviewerSkip>;
  /** The author's model family, as the review prompt names it. */
  readonly authorFamily: ModelFamily;
}

/** The family of a selection, from the model as the serving provider names it. */
export function selectionFamily(
  providers: ReadonlyArray<ServerProvider>,
  selection: Pick<ModelSelection, "instanceId" | "model">,
): ModelFamily {
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  return modelFamily(describeModel(provider, selection.model));
}

/**
 * Start with the built-in Review track, then keep other tier models available
 * when the preferred choices cannot review the author's family.
 */
export function defaultReviewerChain(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly tier: ProviderModelTier;
  readonly tiers?: ProviderModelTiers | undefined;
  /** The saved Sources order (`defaultModelProviders`): which source of a model is tried first. */
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
}): ReadonlyArray<ModelSelection> {
  const preferred =
    input.tier === "regular"
      ? defaultTrackSelections("review", input.providers, input.sourceOrder)
      : [];
  // Review never runs an open-model route (D-08), even one serving a tier model's id.
  const picks = input.providers
    .filter((provider) => provider.enabled && !isOpenModelRoute(provider))
    .flatMap((provider) => {
      const model = tierModelFor(provider, input.tier, input.tiers);
      return model === undefined ? [] : [{ instanceId: provider.instanceId, model }];
    });
  const rank = (selection: ModelSelection) =>
    REVIEWER_FAMILY_ORDER.indexOf(selectionFamily(input.providers, selection));
  const byFamily = picks
    .map((selection, index) => ({ selection, index }))
    .sort((a, b) => rank(a.selection) - rank(b.selection) || a.index - b.index)
    .map((entry) => entry.selection);
  const seen = new Set<string>();
  return [...preferred, ...byFamily].filter((entry) => {
    const key = fallbackSelectionKey(entry);
    if (seen.has(key) || selectionFamily(input.providers, entry) === "xai") return false;
    seen.add(key);
    return true;
  });
}

/** Naming a reviewer permits its fitted release only on the same source. */
export function namedReviewSourceKeys(
  reviewers: ReadonlyArray<ModelSelection>,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlySet<string> {
  return new Set(
    reviewers.flatMap((entry) => {
      const fitted = fitSavedTrackEntry("review", entry, providers);
      return fitted.instanceId === entry.instanceId
        ? [fallbackSelectionKey(entry), fallbackSelectionKey(fitted)]
        : [fallbackSelectionKey(entry)];
    }),
  );
}

/** One step of the reviewer order: a model, then the same model on other providers. */
export interface ReviewerOrderGroup {
  readonly primary: ModelSelection;
  /** The same model through other enabled providers, tried right after the primary. */
  readonly alternates: ReadonlyArray<ModelSelection>;
}

/**
 * The reviewer order as groups: each entry followed by the same model on every
 * other provider that serves it (Codex GPT-6.1 Sol, then Sol through GitHub
 * Copilot). A model the person listed keeps its own place: it is never taken
 * as an earlier entry's alternate. Duplicates keep their first place.
 */
export function reviewerOrderGroups(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly trackOnly?: boolean | undefined;
  readonly reviewers: ReadonlyArray<ModelSelection>;
  readonly tier: ProviderModelTier;
  readonly tiers?: ProviderModelTiers | undefined;
  /** The saved Sources order (`defaultModelProviders`): which source of a model is tried first. */
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
}): ReadonlyArray<ReviewerOrderGroup> {
  // A listed reviewer without an effort runs at Medium, as the Models page shows it.
  // One saved from a built-in row runs on the release of its family a source lists.
  const base: ReadonlyArray<{ readonly entry: ModelSelection; readonly family: boolean }> =
    input.reviewers.length > 0
      ? input.reviewers.map((saved) => ({
          entry: withTrackEffort(
            fitSavedTrackEntry("review", saved, input.providers, input.sourceOrder),
            input.providers,
            trackStartEffort("review", saved.model),
          ),
          family: followsBuiltInFamily("review", saved.model),
        }))
      : (input.trackOnly
          ? defaultTrackSelections("review", input.providers, input.sourceOrder)
          : defaultReviewerChain(input)
        ).map((entry) => ({ entry, family: true }));
  // Only a person's own list pins places; the default order groups freely.
  const listed = new Set(
    input.reviewers.length === 0 ? [] : base.map(({ entry }) => fallbackSelectionKey(entry)),
  );
  const seen = new Set<string>();
  const claim = (selection: ModelSelection) => {
    const key = fallbackSelectionKey(selection);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const groups: ReviewerOrderGroup[] = [];
  for (const { entry, family } of base) {
    const source = input.providers.find((provider) => provider.instanceId === entry.instanceId);
    // Review never runs an open-model route, even one saved as a reviewer (D-08).
    if (source !== undefined && isOpenModelRoute(source)) continue;
    if (!claim(entry)) continue;
    const names = describeModel(source, entry.model);
    const alternates: ModelSelection[] = [];
    // The same ranking the Models page shows: the saved Sources order, then the maker's harness.
    for (const { provider, slug } of providersForModel({
      providers: input.providers,
      model: names,
      order: input.sourceOrder,
      // The built-in order stands for each model's whole family; a listed reviewer for itself.
      family,
    })) {
      if (provider.instanceId === entry.instanceId) continue;
      // Nor as a same-model alternate (D-08).
      if (isOpenModelRoute(provider)) continue;
      // The entry's effort goes with it, matched to the levels that source offers.
      const alternate = trackAlternate(
        entry,
        { instanceId: provider.instanceId, model: slug },
        input.providers,
      );
      if (listed.has(fallbackSelectionKey(alternate))) continue;
      if (claim(alternate)) alternates.push(runnableReviewer(alternate, input.providers));
    }
    // The row's Ultracode and speed go only where the model that runs offers them (1807).
    // Alternates are taken from the saved entry, so another account keeps a speed it lists.
    groups.push({ primary: runnableReviewer(entry, input.providers), alternates });
  }
  return groups;
}

/**
 * A reviewer entry as it launches: Ultracode and Codex speed stay only where
 * the model and account that run offer them, as a moved Daily or Complex
 * launch fits them (`resolveLaneRouting`). A Review row refitted to a newer
 * release or another account never carries an option that model lacks, which
 * a launch would otherwise refuse.
 */
function runnableReviewer(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection {
  return withRunnableTrackUltracode(fitCodexSpeed(selection, providers), providers);
}

/** The reviewer order flattened: each group's primary, then its alternates. */
export function reviewerChain(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly trackOnly?: boolean | undefined;
  readonly reviewers: ReadonlyArray<ModelSelection>;
  readonly tier: ProviderModelTier;
  readonly tiers?: ProviderModelTiers | undefined;
  /** The saved Sources order (`defaultModelProviders`): which source of a model is tried first. */
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
}): ReadonlyArray<ModelSelection> {
  return reviewerOrderGroups(input).flatMap((group) => [group.primary, ...group.alternates]);
}

/** Whether a reviewer step could review now, before the author's family is known. */
export type ReviewerStepStatus = Exclude<ReviewerSkipReason, "same-family" | "current"> | "ready";

/**
 * The first entry of the reviewer order that can run now and is not in the
 * author's family. An entry whose usage was never read keeps its place: the
 * order is the person's ranking, and a later model with known room never jumps
 * ahead of it (Muse reports no percent, so it lost to GPT-6.1 Sol). So does an
 * entry whose last reading is stale but showed room (`staleUsageHadRoom`): a
 * reading a few minutes old with most of the allowance left is no reason to
 * pass over the first reviewer. Any other stale or denied reading
 * ("unverified") still yields to an entry with room.
 */
export function resolveReviewer(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly author: ModelSelection;
  readonly reviewers: ReadonlyArray<ModelSelection>;
  readonly tier: ProviderModelTier;
  readonly tiers?: ProviderModelTiers | undefined;
  /** The saved Sources order (`defaultModelProviders`): which source of a model is tried first. */
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
  readonly excludedModels?: ReadonlyArray<ExcludedFallbackModel> | undefined;
  readonly nowMs: number;
  readonly limitedInstanceIds?: ReadonlySet<string> | undefined;
  /**
   * The models a person chose, when `reviewers` is an order already expanded
   * from them (review delegation). Only these are consent to unknown billing
   * or Gemini spend; without it, `reviewers` is the person's own list.
   */
  readonly consented?: ReadonlyArray<ModelSelection> | undefined;
}): ReviewerResolution {
  const authorFamily = selectionFamily(input.providers, input.author);
  const chain = reviewerChain(input);
  const entries = describeFallbackOrder({
    providers: input.providers,
    currentInstanceId: input.author.instanceId,
    // Only the author's own model on its own source is "the model that did
    // the work"; another family on the same source (Sol through the Copilot
    // account Opus ran on) can still review.
    currentModel: input.author.model,
    rule: {
      providerLimitFallbackModels: chain,
      providerLimitFallbackModelSelection: null,
      providerLimitExcludedModels: input.excludedModels ?? [],
    },
    nowMs: input.nowMs,
    limitedInstanceIds: input.limitedInstanceIds,
  });
  const skipped: ReviewerSkip[] = [];
  let unverified: ModelSelection | null = null;
  const providerOf = (selection: ModelSelection) =>
    input.providers.find((provider) => provider.instanceId === selection.instanceId);
  const authorNames = describeModel(providerOf(input.author), input.author.model);
  // Only models a person put in the reviewer order count as consented to;
  // the default order and Copilot-style expansions never pick an agent whose
  // billing is unknown.
  const named = namedReviewSourceKeys(input.consented ?? input.reviewers, input.providers);
  for (const entry of entries) {
    const provider = providerOf(entry.selection);
    // The family check comes first: a same-family entry is never a reviewer,
    // whatever its availability. An author of no known family is matched by
    // model instead, so it never reviews its own work.
    const sameFamily =
      authorFamily === "other"
        ? isSameModel(authorNames, describeModel(provider, entry.selection.model))
        : selectionFamily(input.providers, entry.selection) === authorFamily;
    const unconsented =
      !named.has(fallbackSelectionKey(entry.selection)) &&
      isUnknownBillingAgent(provider, entry.selection.model);
    // Naming a Gemini or Vertex model is consent to its spend; the default
    // order, the built-in Review track included, never is.
    const unnamedSpend =
      !named.has(fallbackSelectionKey(entry.selection)) && isGeminiSpendProvider(provider);
    // A harder reason from the fallback walker stays; unknown billing only
    // replaces "has room" and "usage unknown".
    const reason: ReviewerSkipReason | null = sameFamily
      ? "same-family"
      : unnamedSpend
        ? "per-token"
        : unconsented && (entry.unavailable === null || entry.unavailable === "unverified")
          ? "unknown-billing"
          : entry.unavailable;
    // Usage never read here keeps the entry's place, and so does a stale
    // reading that showed room; a reading near full, an old one or one a later
    // denial overtook does not, since the account may be at its limit.
    if (
      reason === null ||
      (reason === "unverified" &&
        (usageNeverRead(provider) ||
          staleUsageHadRoom(provider, entry.selection.model, input.nowMs)))
    )
      return { reviewer: entry.selection, skipped, authorFamily };
    if (reason === "unverified" && unverified === null) unverified = entry.selection;
    skipped.push({ selection: entry.selection, reason });
  }
  if (unverified !== null) {
    const index = skipped.findIndex(
      (skip) => fallbackSelectionKey(skip.selection) === fallbackSelectionKey(unverified),
    );
    return { reviewer: unverified, skipped: skipped.slice(0, index), authorFamily };
  }
  return { reviewer: null, skipped, authorFamily };
}

/**
 * Whether this account's usage has never been read: its only reading is a
 * failed or unsupported probe, with no windows and no limit denial seen.
 * Muse reports this way; it says nothing about the account being full.
 */
export function usageNeverRead(provider: ServerProvider | undefined): boolean {
  const limits = provider?.usageLimits;
  return (
    limits !== undefined &&
    limits.unavailable !== undefined &&
    limits.windows.length === 0 &&
    limits.nativeDenialObservedAt === undefined
  );
}

/** A stale reading still vouches for room this long after it was taken. */
export const REVIEW_STALE_USAGE_MAX_AGE_MS = 60 * 60_000;
/** Below this used percent a stale reading counts as room for one review. */
export const REVIEW_STALE_USAGE_ROOM_PERCENT = 80;

/**
 * Whether an account's last usage reading, though too old to count as known
 * (or followed by a failed check that kept its bars), showed room for a
 * review: every bar of this model under REVIEW_STALE_USAGE_ROOM_PERCENT, taken
 * within REVIEW_STALE_USAGE_MAX_AGE_MS, and no turn refused since. One review
 * does not use a fifth of an allowance within the hour.
 */
export function staleUsageHadRoom(
  provider: ServerProvider | undefined,
  model: string,
  nowMs: number,
): boolean {
  const limits = provider?.usageLimits;
  if (provider === undefined || limits === undefined || limits.windows.length === 0) return false;
  const reason = usageUnknownReason(provider, nowMs, model);
  if (reason?.kind !== "stale" && reason?.kind !== "check-failed") return false;
  const readAt = Date.parse(limits.nativeAllowanceObservedAt ?? limits.checkedAt);
  if (!Number.isFinite(readAt) || readAt > nowMs || nowMs - readAt > REVIEW_STALE_USAGE_MAX_AGE_MS)
    return false;
  const deniedAt = Date.parse(limits.nativeDenialObservedAt ?? "");
  if (Number.isFinite(deniedAt) && deniedAt >= readAt) return false;
  // Every bar of this model, a window whose reset has passed included: a
  // spent window nobody read since may still be spent.
  const bars = limits.windows.filter((window) => windowAppliesToModel(window, model));
  return (
    bars.length > 0 &&
    bars.every(
      (window) =>
        Number.isFinite(window.usedPercent) &&
        window.usedPercent >= 0 &&
        window.usedPercent < REVIEW_STALE_USAGE_ROOM_PERCENT,
    )
  );
}

/** Who reviews the work of one model family now, as the settings page shows it. */
export interface ReviewRuleLine {
  readonly family: ModelFamily;
  /** The models of that family that do work here, by name, in order. */
  readonly authors: ReadonlyArray<string>;
  /** The model that would review now, or null when none can. */
  readonly reviewer: ModelSelection | null;
  /** Entries above the reviewer passed over because they are the author's family. */
  readonly sameFamily: ReadonlyArray<ModelSelection>;
  /** Every entry passed over, in order, with why (all of them when no reviewer). */
  readonly skipped: ReadonlyArray<ReviewerSkip>;
}

/**
 * For each family among `authors` (the models that do work here: the Daily
 * and Complex tracks), the reviewer `resolveReviewer` would pick now. Authors
 * of no known family are matched by model, so each gets its own line.
 */
export function describeReviewRule(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly authors: ReadonlyArray<ModelSelection>;
  readonly reviewers: ReadonlyArray<ModelSelection>;
  readonly tier: ProviderModelTier;
  readonly tiers?: ProviderModelTiers | undefined;
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
  readonly excludedModels?: ReadonlyArray<ExcludedFallbackModel> | undefined;
  readonly nowMs: number;
}): ReadonlyArray<ReviewRuleLine> {
  const groups = new Map<string, { family: ModelFamily; first: ModelSelection; names: string[] }>();
  for (const author of input.authors) {
    const provider = input.providers.find((entry) => entry.instanceId === author.instanceId);
    const names = describeModel(provider, author.model);
    const family = modelFamily(names);
    const key = family === "other" ? `other:${names.slug}` : family;
    const name = names.name ?? author.model;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { family, first: author, names: [name] });
    else if (!group.names.includes(name)) group.names.push(name);
  }
  return [...groups.values()].map((group) => {
    const resolution = resolveReviewer({
      providers: input.providers,
      author: group.first,
      reviewers: input.reviewers,
      tier: input.tier,
      tiers: input.tiers,
      sourceOrder: input.sourceOrder,
      excludedModels: input.excludedModels,
      nowMs: input.nowMs,
    });
    return {
      family: group.family,
      authors: group.names,
      reviewer: resolution.reviewer,
      sameFamily: resolution.skipped
        .filter((skip) => skip.reason === "same-family")
        .map((skip) => skip.selection),
      skipped: resolution.skipped,
    };
  });
}

/** Short words for a skip reason, for notices. */
export const REVIEWER_SKIP_NOTES: Record<ReviewerSkipReason, string> = {
  "same-family": "same model family as the work",
  current: "the model that did the work",
  missing: "not offered by that provider",
  limited: "at its usage limit",
  "signed-out": "signed out",
  "per-token": "billed per token",
  full: "usage full",
  "too-small": "context too small",
  unverified: "usage unknown",
  "not-ready": "not ready on this machine",
  excluded: "kept out of automatic use",
  "unknown-billing": "billing unknown; add it to the reviewer order to use it",
};

// ── Is review on for this thread ─────────────────────────────────────

/**
 * Every review thread's title starts with this. It is how a review thread is
 * told apart later (the thread record has no kind): the reactor never reviews
 * a review, and a review thread has no review choice of its own.
 */
export const ADVERSARIAL_REVIEW_TITLE_PREFIX = "Adversarial review:";

/** Whether a thread is an adversarial review thread, by its title. */
export function isAdversarialReviewThreadTitle(title: string): boolean {
  return title.startsWith(ADVERSARIAL_REVIEW_TITLE_PREFIX);
}

/**
 * Whether a thread is a review of other work. The stored marks come first and
 * a rename changes none of them: `reviewOf` on a review the app started, the
 * reviewer lock on a review handed out with `delegate_task`, and the review
 * task class on such a child whose reviewer has no known family. The title
 * prefix is read for review threads made before the marks existed.
 */
export function isReviewThread(thread: {
  readonly title: string;
  readonly reviewOf?: unknown;
  readonly routing?:
    | {
        readonly taskClass?: string | null | undefined;
        readonly reviewFamily?: unknown;
        readonly reviewAuthorFamily?: unknown;
      }
    | null
    | undefined;
  readonly lineage?: { readonly relationshipToParent?: string | null | undefined } | undefined;
}): boolean {
  return (
    thread.reviewOf !== undefined ||
    thread.routing?.reviewFamily !== undefined ||
    thread.routing?.reviewAuthorFamily !== undefined ||
    // An Auto-routed thread a person started may be classed "review" too; only a child counts.
    (thread.lineage?.relationshipToParent === "subagent" &&
      thread.routing?.taskClass === "review") ||
    isAdversarialReviewThreadTitle(thread.title)
  );
}

export interface ThreadReviewState {
  readonly enabled: boolean;
  /** Whose choice it is: the thread's own, or the project and machine setting. */
  readonly source: "thread" | "settings";
}

/**
 * Whether a finished feature on this thread gets an automatic review: the
 * thread's own choice when it made one, else the project's setting (already
 * merged over the machine's). The same rule as `threadAdvisorState`.
 */
export function threadReviewState(
  mode: ThreadReviewMode | null | undefined,
  settings: Pick<AdversarialReviewSettings, "autoOnFeatureComplete">,
): ThreadReviewState {
  if (mode === "on" || mode === "off") return { enabled: mode === "on", source: "thread" };
  return { enabled: settings.autoOnFeatureComplete, source: "settings" };
}
