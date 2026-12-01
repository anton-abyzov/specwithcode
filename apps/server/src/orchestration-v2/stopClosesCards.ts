/**
 * Cards a person's Stop closes. A card answered by message outlives its turn,
 * so without this a stopped thread stays in "Answer needed" with nothing left
 * to run:
 *
 * - the "go ahead?" card an update reopened for a closed approval asks about
 *   a step of the turn that was stopped;
 * - a delegated task (a subagent thread) that is stopped or cancelled, alone
 *   or with its parent, has no one left to read its result, so none of its
 *   questions can still matter.
 *
 * Other cards stay: a person who stops their own thread can still answer a
 * question its agent asked, including one an update asked again.
 *
 * They are declined, not dismissed: a declined card counts as answered, so a
 * later update's reopen pass never asks it again.
 */
import type { OrchestrationV2RuntimeRequest } from "@specweave-studio/contracts";

/** `REOPENED_APPROVAL_PREFIX` in serviceUpdate/ServiceUpdateClosedQuestions.ts. */
const REOPENED_APPROVAL_PREFIX = "update-reopen-approval:";

export function cardsClosedByStop(
  requests: ReadonlyArray<
    Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "status" | "responseCapability">
  >,
  thread: { readonly subagent: boolean },
): ReadonlyArray<Pick<OrchestrationV2RuntimeRequest, "id">> {
  return requests.filter(
    (request) =>
      request.status === "pending" &&
      request.kind === "user_input" &&
      request.responseCapability.type === "message" &&
      (thread.subagent || request.id.startsWith(REOPENED_APPROVAL_PREFIX)),
  );
}
