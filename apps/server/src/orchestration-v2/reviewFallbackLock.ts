/**
 * A marked review's limit fallback stays within its reviewer lock or outside
 * the author's family.
 *
 * The rule the worker resolves with excludes what the lock forbids, and every
 * step it then returns is checked again: the selection it would dispatch must
 * be a model the lock permits on a sign-in this machine has, else the review
 * waits. The same model through the same driver keeps the review's effort,
 * and its Ultracode and speed where that account offers them.
 */
import type {
  ModelSelection,
  ServerProvider,
  TaskRoutingDecision,
} from "@specweave-studio/contracts";
import { selectionFamily } from "@specweave-studio/shared/adversarialReview";
import { withRunnableTrackOptions } from "@specweave-studio/shared/modelTracks";
import type { ProviderFallbackRule } from "@specweave-studio/shared/providerFallback";
import {
  reviewConstrainedRule,
  reviewEffortOver,
  type ReviewerLock,
  reviewerLockPermits,
} from "@specweave-studio/shared/reviewPolicy";

type Routing =
  | Pick<TaskRoutingDecision, "reviewFamily" | "reviewModel" | "reviewAuthorFamily">
  | null
  | undefined;
type LockedThread = {
  readonly providerInstanceId: string;
  readonly modelSelection: ModelSelection;
  readonly routing?: Routing;
};

const lockOf = (routing: Routing): ReviewerLock | null =>
  routing?.reviewFamily === undefined
    ? null
    : {
        families: [routing.reviewFamily],
        ...(routing.reviewModel === undefined ? {} : { model: routing.reviewModel }),
      };

/**
 * The rule a review falls back under: the listed models its lock forbids are
 * excluded, and so is every model the rule itself names outside the lock,
 * listed by its sign-in or not.
 */
export function lockedRule<R extends ProviderFallbackRule>(
  rule: R,
  routing: Routing,
  providers: ReadonlyArray<ServerProvider>,
): R {
  const constrained = reviewConstrainedRule(rule, routing, providers);
  const lock = lockOf(routing);
  const authorFamily = lock === null ? routing?.reviewAuthorFamily : undefined;
  if (lock === null && authorFamily === undefined) return constrained;
  const authorModels =
    authorFamily === undefined
      ? []
      : providers.flatMap((provider) =>
          provider.models
            .map((model) => ({ instanceId: provider.instanceId, model: model.slug }))
            .filter((selection) => selectionFamily(providers, selection) === authorFamily),
        );
  const named = [
    rule.providerLimitFallbackModelSelection,
    rule.defaultModelSelection,
    ...(rule.providerLimitFallbackModels ?? []),
  ].flatMap((selection) =>
    selection === null ||
    (lock === null
      ? selectionFamily(providers, selection) !== authorFamily
      : reviewerLockPermits(lock, selection.model))
      ? []
      : [{ instanceId: selection.instanceId, model: selection.model }],
  );
  return {
    ...constrained,
    providerLimitExcludedModels: [
      ...(constrained.providerLimitExcludedModels ?? []),
      ...authorModels,
      ...named,
    ],
  };
}

/** The coordinator's working model as a fallback for this thread: only inside its lock. */
export function lockedProven(
  routing: Routing,
  providers: ReadonlyArray<ServerProvider>,
  proven: ModelSelection | null | undefined,
) {
  if (proven == null) return null;
  const lock = lockOf(routing);
  const permitted =
    lock === null
      ? selectionFamily(providers, proven) !== routing?.reviewAuthorFamily
      : reviewerLockPermits(lock, proven.model);
  return permitted ? proven : null;
}

/**
 * The selection a fallback may dispatch for this thread, or null when the
 * lock forbids it. The same model through the same driver takes the review's
 * effort, over any options the fallback order saved for it.
 */
export function lockedSelection(
  thread: LockedThread,
  providers: ReadonlyArray<ServerProvider>,
  target: ModelSelection,
): ModelSelection | null {
  const lock = lockOf(thread.routing);
  if (lock === null) return lockedProven(thread.routing, providers, target);
  const provider = providers.find((entry) => entry.instanceId === target.instanceId);
  if (provider === undefined || !reviewerLockPermits(lock, target.model)) return null;
  const effort = thread.modelSelection.options;
  const from = providers.find((entry) => entry.instanceId === thread.providerInstanceId)?.driver;
  return effort === undefined ||
    target.model !== thread.modelSelection.model ||
    from !== provider.driver
    ? target
    : // The review's own Ultracode and speed only where this account offers them (1807).
      withRunnableTrackOptions(
        { ...target, options: reviewEffortOver(target.options, effort) },
        providers,
      );
}

/**
 * A limit step as the lock lets it run: unchanged for a thread that is no
 * review, null (the review waits) when its command would leave the lock.
 */
export function lockedStep<S extends object>(
  thread: LockedThread,
  providers: ReadonlyArray<ServerProvider>,
  step: S | null,
): S | null {
  if (
    step === null ||
    (lockOf(thread.routing) === null && thread.routing?.reviewAuthorFamily === undefined)
  )
    return step;
  const key = "command" in step ? "command" : "continuation" in step ? "continuation" : null;
  if (key === null) return step;
  const command = (step as Record<string, unknown>)[key] as {
    readonly modelSelection?: ModelSelection | null;
  };
  if (command.modelSelection == null) return step;
  const selection = lockedSelection(thread, providers, command.modelSelection);
  return selection === null
    ? null
    : ({ ...step, [key]: { ...command, modelSelection: selection } } as S);
}
