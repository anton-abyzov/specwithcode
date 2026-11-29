/**
 * Full access answers as the app only while it still may (1550 AC-03, AC-10,
 * review round 5).
 *
 * The Full access sweep reads the thread's mode and raise, then dispatches its
 * accept. Between the two, the person may lower the thread and a later raise
 * by code may list the card as waiting. The orchestrator applies commands in
 * order, so the same question asked again here, while it applies the accept,
 * is judged on the thread as it is at that moment.
 *
 * @module FullAccessCommit
 */
import {
  type CardAnswerProvenance,
  isProviderNativeSubagentThread,
  type OrchestrationV2RuntimeRequest,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { acceptRuleOf, type AnsweredCard, type CardAnswer, isAccept } from "./CardAnswerGate.ts";
import { fullAccessMayAccept } from "./FullAccessRaise.ts";
import type { ProjectionStoreV2Error, ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/** Why an accept by Full access was refused when it was applied. */
export const FULL_ACCESS_NO_LONGER_COVERS =
  "Full access no longer covers this card, so it waits for you.";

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
