/**
 * Full access answers as the app only while it still may (1550 AC-03, AC-10,
 * review round 5).
 *
 * The Full access sweep reads the thread's mode and raise, then dispatches its
 * accept. Between the two, the person may lower the thread and a later raise
 * by code may list the card as waiting. So the question is asked again when
 * the orchestrator plans the accept, and once more inside the transaction that
 * writes it: a provider's own subagent asks under its parent's mode, which
 * changes under the parent's lock, not the subagent's (review round 6).
 *
 * @module FullAccessCommit
 */
import {
  type CardAnswerProvenance,
  isProviderNativeSubagentThread,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ServerCommand,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { acceptRuleOf, type AnsweredCard, type CardAnswer, isAccept } from "./CardAnswerGate.ts";
import { fullAccessMayAccept } from "./FullAccessRaise.ts";
import type { ProjectionStoreV2Error, ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/** Why an accept by Full access was refused when it was applied. */
export const FULL_ACCESS_NO_LONGER_COVERS =
  "Full access no longer covers this card, so it waits for you.";
/** Why an answer by the app was refused: the card was settled meanwhile. */
export const CARD_NO_LONGER_WAITING = "This card was already answered or closed.";

/**
 * Whether an accept by the app may still be applied: the thread whose mode
 * the card's prompts run under (a provider's own subagent asks under its
 * parent's) is in Full access, and its raise lets the app accept this card.
 * Every other answer is the card gate's to judge and passes here.
 */
export const systemAcceptStillAllowed = (
  store: Pick<ProjectionStoreV2Shape, "getThreadRecords">,
  threadId: ThreadId,
  card: AnsweredCard & {
    readonly request: Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "createdAt">;
  },
  answer: CardAnswer,
  answeredBy: CardAnswerProvenance,
): Effect.Effect<boolean, ProjectionStoreV2Error> =>
  Effect.gen(function* () {
    if (answeredBy.presence !== "system") return true;
    if (!isAccept(card, answer) || acceptRuleOf(card) !== "person-or-full-access") return true;
    const thread = (yield* store.getThreadRecords(threadId, [])).thread;
    const parentId = thread.lineage.parentThreadId;
    const owner =
      isProviderNativeSubagentThread(thread) && parentId !== null
        ? (yield* store.getThreadRecords(parentId, [])).thread
        : thread;
    if (owner.runtimeMode !== "full-access") return false;
    return fullAccessMayAccept(card.request, {
      raise: owner.fullAccessRaise,
      unrecordedSince: owner.createdAt,
    });
  });

/**
 * The check the event sink runs inside the transaction that writes an answer
 * by the app, or nothing for any other command. The card must still be
 * waiting, and an accept must still be the app's to give. A card that cannot
 * be read there is refused: the accept is retried, or the card waits.
 */
export const commitPreconditionOf = (
  store: Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getRuntimeResponseContext">,
  command: OrchestrationV2ServerCommand,
): { readonly precondition?: Effect.Effect<string | null> } => {
  if (command.type !== "runtime-request.respond" || command.answeredBy?.presence !== "system")
    return {};
  const answeredBy = command.answeredBy;
  const check = Effect.gen(function* () {
    const context = yield* store.getRuntimeResponseContext(command.threadId, command.requestId);
    // Answered, cancelled by its provider or gone since the answer was
    // planned: the app writes nothing over it (review round 7).
    if (context.request?.status !== "pending") return CARD_NO_LONGER_WAITING;
    const allowed = yield* systemAcceptStillAllowed(
      store,
      command.threadId,
      { request: context.request, item: context.item },
      command,
      answeredBy,
    );
    return allowed ? null : FULL_ACCESS_NO_LONGER_COVERS;
  });
  return {
    precondition: check.pipe(Effect.orElseSucceed(() => FULL_ACCESS_NO_LONGER_COVERS)),
  };
};
