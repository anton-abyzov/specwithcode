/**
 * Before a reviewer is picked, usage is read again for the reviewer-order
 * entries whose reading is stale or failed, so the first entry is not passed
 * over as "usage unknown" only because nothing looked for five minutes. The
 * wait is bounded: a slower read keeps running for the next pick and never
 * fails or holds a review.
 *
 * @module reviewerUsageRefresh
 */
import type {
  ModelSelection,
  ProviderInstanceId,
  ServerProvider,
} from "@specweave-studio/contracts";
import { selectionFamily, usageNeverRead } from "@specweave-studio/shared/adversarialReview";
import {
  fallbackSelectionKey,
  hasUsableFallbackCapacity,
  usageUnknownReason,
} from "@specweave-studio/shared/providerFallback";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { heldInstances, heldLimitSources } from "../orchestration-v2/UnopenableHolds.ts";
import type * as ProviderRegistry from "../provider/ProviderRegistry.ts";

/** How long a reviewer pick waits for fresh usage. */
export const REVIEWER_USAGE_REFRESH_LIMIT = Duration.seconds(4);
/** Accounts read again for one pick; the order's first entries matter most. */
export const MAX_REVIEWER_USAGE_REFRESHES = 4;

/**
 * The accounts of `candidates`, in order, whose usage reading is stale or
 * failed and could change the pick. Left out: an account of the author's
 * family (never a reviewer), one whose usage was never read (it keeps its
 * place as it is, and reading it again changes nothing), and every entry
 * after the first that already has known room, since the pick stops there.
 */
export function staleReviewerInstances(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly candidates: ReadonlyArray<Pick<ModelSelection, "instanceId" | "model">>;
  /** The model whose work is reviewed. */
  readonly author?: Pick<ModelSelection, "instanceId" | "model"> | undefined;
  readonly nowMs: number;
  readonly heldSelections?: ReadonlySet<string>;
  readonly limitedInstanceIds?: ReadonlySet<string>;
}): ReadonlyArray<ProviderInstanceId> {
  const authorFamily =
    input.author === undefined ? "other" : selectionFamily(input.providers, input.author);
  const stale: ProviderInstanceId[] = [];
  for (const candidate of input.candidates) {
    if (stale.length >= MAX_REVIEWER_USAGE_REFRESHES) break;
    const provider = input.providers.find((entry) => entry.instanceId === candidate.instanceId);
    if (provider === undefined) continue;
    if (authorFamily !== "other" && selectionFamily(input.providers, candidate) === authorFamily)
      continue;
    // A healthy account reading cannot end the search on a refused model.
    if (
      input.limitedInstanceIds?.has(candidate.instanceId) ||
      input.heldSelections?.has(fallbackSelectionKey(candidate))
    )
      continue;
    if (usageNeverRead(provider)) continue;
    // The pick ends at the first reviewer with known room.
    if (hasUsableFallbackCapacity(provider, input.nowMs, candidate.model)) break;
    if (stale.includes(candidate.instanceId)) continue;
    const reason = usageUnknownReason(provider, input.nowMs, candidate.model);
    if (reason?.kind === "stale" || reason?.kind === "check-failed")
      stale.push(candidate.instanceId);
  }
  return stale;
}

/**
 * The provider list after reading stale reviewer usage again, waiting at most
 * `limit`. With nothing stale it is `providers` as given. The caller reads the
 * time again afterwards: a new reading is later than `nowMs`, and a reading
 * from the future counts as unknown.
 */
export const refreshReviewerUsage = (input: {
  readonly registry: Pick<
    ProviderRegistry.ProviderRegistry["Service"],
    "getProviders" | "refreshInstance"
  >;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly candidates: ReadonlyArray<Pick<ModelSelection, "instanceId" | "model">>;
  readonly author?: Pick<ModelSelection, "instanceId" | "model"> | undefined;
  readonly nowMs: number;
  readonly limit?: Duration.Input | undefined;
}): Effect.Effect<ReadonlyArray<ServerProvider>> =>
  Effect.gen(function* () {
    const stale = staleReviewerInstances({
      ...input,
      heldSelections: yield* heldLimitSources(input.nowMs),
      limitedInstanceIds: yield* heldInstances(input.nowMs),
    });
    if (stale.length === 0) return input.providers;
    // Detached: the bound ends the wait, not the read.
    const reads = yield* Effect.forEach(stale, (instanceId) =>
      input.registry.refreshInstance(instanceId).pipe(Effect.ignore, Effect.forkDetach),
    );
    yield* Fiber.joinAll(reads).pipe(
      Effect.timeoutOption(input.limit ?? REVIEWER_USAGE_REFRESH_LIMIT),
      Effect.ignore,
    );
    yield* Effect.logInfo("review.reviewer-usage.refreshed", { instances: stale });
    return yield* input.registry.getProviders;
  });
