/**
 * What the usage-limit card offers when nothing continues the thread by
 * itself (1579). The menu lists the thread's own track; a Complex thread on a
 * Tracks project also lists the Daily track, so a regular model is one tap
 * away. The first entry that can run now, or whose usage is merely unread,
 * is the recommended pick and gets the card's main button. Nothing billed per
 * token or already full is recommended: those stay in the menu with the
 * reason.
 */
import type { ModelLane, ModelSelection, ServerProvider } from "@specweave-studio/contracts";
import { resolveProviderInstanceDisplayName } from "@specweave-studio/client-runtime/state/provider-instance-display";
import { crossesToDaily } from "@specweave-studio/shared/dailyContinuation";
import {
  describeFallbackOrder,
  fallbackSelectionKey,
  type FallbackOrderEntry,
  isPaidModelOn,
} from "@specweave-studio/shared/providerFallback";

type OrderInput = Parameters<typeof describeFallbackOrder>[0];

/** The card's order: the thread's own track, then Daily for a Complex thread on Tracks. */
export function limitCardOrder(
  input: OrderInput & { readonly review?: boolean | undefined },
): ReadonlyArray<FallbackOrderEntry> {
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
    return own;
  const seen = new Set(own.map((entry) => fallbackSelectionKey(entry.selection)));
  const daily = describeFallbackOrder({ ...input, lane: "routine" satisfies ModelLane }).filter(
    (entry) => !seen.has(fallbackSelectionKey(entry.selection)),
  );
  return [...own, ...daily];
}

/**
 * The pick the card recommends when no automatic fallback exists, or null.
 * Review work gets none: its menu lists its own track's order, which is not
 * the Review track, so a person picks a reviewer themselves. A model billed
 * per token is never the main button, even when the person named it in the
 * fallback list; it stays in the menu.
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
  const free = (entry: FallbackOrderEntry) =>
    choosable(entry) &&
    !isPaidModelOn(
      context.providers.find((provider) => provider.instanceId === entry.selection.instanceId),
      entry.selection.model,
    );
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
