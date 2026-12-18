/**
 * What the usage-limit card offers when nothing continues the thread by
 * itself (1579). The menu lists the thread's own track; a Complex thread on a
 * Tracks project also lists the Daily track, so a regular model is one tap
 * away. The first entry that can run now, or whose usage is merely unread,
 * is the recommended pick and gets the card's main button. Nothing billed per
 * token or already full is recommended: those stay in the menu with the
 * reason.
 */
import type {
  ModelLane,
  ModelSelection,
  ProviderInstanceId,
  ServerProvider,
} from "@specweave-studio/contracts";
import { resolveProviderInstanceDisplayName } from "@specweave-studio/client-runtime/state/provider-instance-display";
import {
  crossesToDaily,
  dailyEntryTakesComplexWork,
} from "@specweave-studio/shared/dailyContinuation";
import { describeModel, isSameModel } from "@specweave-studio/shared/modelIdentity";
import {
  canTakeTurn,
  describeFallbackOrder,
  fallbackSelectionKey,
  type FallbackOrderEntry,
  hasUsableFallbackCapacity,
  isExcludedFallbackModel,
  isPaidModelOn,
  isUnknownBillingAgent,
  providerUsedPercent,
  usageDeniesTurn,
} from "@specweave-studio/shared/providerFallback";

type OrderInput = Parameters<typeof describeFallbackOrder>[0];

/** How many other models of the stopped thread's own account the card lists. */
export const SAME_ACCOUNT_CHOICES = 3;

type Excluded = Parameters<typeof isExcludedFallbackModel>[0];

/**
 * Whether `slug` on `provider` may be offered: it can take a turn, is not
 * billed per token or of unknown billing, is not excluded from fallback, and
 * is not full.
 */
function offerable(
  provider: ServerProvider,
  slug: string,
  nowMs: number,
  excluded: Excluded,
): boolean {
  if (
    isPaidModelOn(provider, slug) ||
    isUnknownBillingAgent(provider, slug) ||
    isExcludedFallbackModel(excluded, provider.instanceId as ProviderInstanceId, slug) ||
    !canTakeTurn(provider, slug)
  )
    return false;
  const used = providerUsedPercent(provider, nowMs, slug);
  return used === null || used < 100;
}

/**
 * Models the card offers beyond the project's order (owner, December 5,
 * 2026): when one model's limit stops a thread, other models of the same
 * account that still have room come first (Opus or Sonnet when only the Fable
 * weekly is spent), and every other ready provider on this machine offers its
 * first model with room after the project's order. Works the same whether the
 * project runs One model or Tracks; nothing billed per token is added.
 */
export function limitCardExtras(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly currentInstanceId: string;
  readonly currentModel?: string | undefined;
  readonly nowMs: number;
  readonly excluded?: Excluded;
}): {
  readonly sameAccount: ReadonlyArray<FallbackOrderEntry>;
  readonly otherProviders: ReadonlyArray<FallbackOrderEntry>;
} {
  const current = input.providers.find(
    (provider) => provider.instanceId === input.currentInstanceId,
  );
  const currentNames =
    current && input.currentModel ? describeModel(current, input.currentModel) : null;
  // Room is verified only by a recent read, as for the project's own order;
  // otherwise the entry says its usage is unread and never outranks one that is.
  const entry = (provider: ServerProvider, model: string): FallbackOrderEntry => ({
    selection: { instanceId: provider.instanceId, model },
    provider,
    unavailable: hasUsableFallbackCapacity(provider, input.nowMs, model) ? null : "unverified",
    resetAt: null,
  });
  // Only when a recent read of the account shows the thread's own model spent
  // (or refused) while the other model has room: a limit on one model, not on
  // the account. An unread or account-wide limit offers nothing here.
  const ownModelSpent =
    current !== undefined &&
    input.currentModel !== undefined &&
    (usageDeniesTurn(current, input.currentModel) ||
      (providerUsedPercent(current, input.nowMs, input.currentModel) ?? 0) >= 100);
  const sameAccount =
    current === undefined || !ownModelSpent
      ? []
      : current.models
          .filter(
            (model) =>
              !model.isCustom &&
              (currentNames === null || !isSameModel({ slug: model.slug }, currentNames)) &&
              offerable(current, model.slug, input.nowMs, input.excluded) &&
              hasUsableFallbackCapacity(current, input.nowMs, model.slug) &&
              (providerUsedPercent(current, input.nowMs, model.slug) ?? 100) < 100,
          )
          .slice(0, SAME_ACCOUNT_CHOICES)
          .map((model) => entry(current, model.slug));
  const otherProviders = input.providers.flatMap((provider) => {
    if (provider.instanceId === input.currentInstanceId || provider.enabled === false) return [];
    const model = provider.models.find(
      (candidate) =>
        !candidate.isCustom && offerable(provider, candidate.slug, input.nowMs, input.excluded),
    );
    return model ? [entry(provider, model.slug)] : [];
  });
  return { sameAccount, otherProviders };
}

/**
 * The card's order: other models of the same account with room, the thread's
 * own track (then Daily for a Complex thread on Tracks), then the first model
 * with room of every other ready provider here. Each selection appears once,
 * in its first place.
 */
export function limitCardOrder(
  input: OrderInput & { readonly review?: boolean | undefined },
): ReadonlyArray<FallbackOrderEntry> {
  const extras = limitCardExtras({
    providers: input.providers,
    currentInstanceId: input.currentInstanceId,
    currentModel: input.currentModel,
    nowMs: input.nowMs,
    excluded: input.rule.providerLimitExcludedModels,
  });
  const configured = limitTrackOrder(input);
  const seen = new Set<string>();
  const order = [...extras.sameAccount, ...configured.order, ...extras.otherProviders].filter(
    (entry) => {
      const key = fallbackSelectionKey(entry.selection);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
  if (configured.crossed.size > 0) CROSSED_DAILY.set(order, configured.crossed);
  return order;
}

/**
 * The Daily entries a card's order lists for a Complex thread, by selection
 * key: `recommendedLimitChoice` never makes one that may not take complex
 * work (free, open route or held) the main button. The menu still lists it.
 */
const CROSSED_DAILY = new WeakMap<ReadonlyArray<FallbackOrderEntry>, ReadonlySet<string>>();

/** The project's own order: the thread's track, then Daily for a Complex thread on Tracks. */
function limitTrackOrder(input: OrderInput & { readonly review?: boolean | undefined }): {
  readonly order: ReadonlyArray<FallbackOrderEntry>;
  /** Keys of the Daily entries listed after a Complex thread's own track. */
  readonly crossed: ReadonlySet<string>;
} {
  const own = describeFallbackOrder(input);
  if (
    !crossesToDaily({
      threadModelMode: input.rule.threadModelMode,
      modelLanes: input.rule.modelLanes,
      review: input.review,
      lane: input.lane,
      currentModel: input.currentModel,
    })
  )
    return { order: own, crossed: new Set() };
  const seen = new Set(own.map((entry) => fallbackSelectionKey(entry.selection)));
  const daily = describeFallbackOrder({ ...input, lane: "routine" satisfies ModelLane }).filter(
    (entry) => !seen.has(fallbackSelectionKey(entry.selection)),
  );
  return {
    order: [...own, ...daily],
    crossed: new Set(daily.map((entry) => fallbackSelectionKey(entry.selection))),
  };
}

/**
 * The pick the card recommends when no automatic fallback exists, or null.
 * Review work gets none: its menu lists its own track's order, which is not
 * the Review track, so a person picks a reviewer themselves. A model billed
 * per token is never the main button, even when the person named it in the
 * fallback list; nor, for a Complex thread, a Daily entry that may not take
 * complex work (`dailyEntryTakesComplexWork`). Both stay in the menu.
 */
export function recommendedLimitChoice(
  order: ReadonlyArray<FallbackOrderEntry>,
  choosable: (entry: FallbackOrderEntry) => boolean,
  context: {
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly review?: boolean | undefined;
  },
): FallbackOrderEntry | null {
  if (context.review === true) return null;
  const crossed = CROSSED_DAILY.get(order);
  const free = (entry: FallbackOrderEntry) =>
    choosable(entry) &&
    !isPaidModelOn(
      context.providers.find((provider) => provider.instanceId === entry.selection.instanceId),
      entry.selection.model,
    ) &&
    // A Complex thread's Daily entry is the main button only when it may take complex work.
    (crossed?.has(fallbackSelectionKey(entry.selection)) !== true ||
      dailyEntryTakesComplexWork(entry.selection, context.providers));
  return (
    order.find((entry) => entry.unavailable === null && free(entry)) ??
    order.find((entry) => entry.unavailable === "unverified" && free(entry)) ??
    null
  );
}

/** The card's main button for a recommended pick: a choice, never the rule's own move. */
export function limitRecommendedChoice(
  selection: ModelSelection | null,
  providers: ReadonlyArray<ServerProvider>,
  onContinue: (selection: ModelSelection) => Promise<void>,
): { label: string; model: string; automatic: false; onContinue: () => Promise<void> } | null {
  if (selection === null) return null;
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  if (provider === undefined) return null;
  return {
    label: resolveProviderInstanceDisplayName(provider),
    model: provider.models.find((model) => model.slug === selection.model)?.name ?? selection.model,
    automatic: false,
    onContinue: () => onContinue(selection),
  };
}
