/**
 * Cards a person's Stop closes. A card answered by message outlives its turn,
 * so without this a stopped thread stays in "Answer needed" with nothing left
 * to run:
 *
 * - the "go ahead?" card an update reopened for a closed approval asks about
 *   a step of the turn that was stopped, so any person's Stop declines it;
 * - a delegated task its coordinator cancelled (and every task under it) has
 *   no one left to read its result, so its questions are declined too.
 *
 * Only cards whose answer is just a message to the agent are closed here:
 * `ask_user` questions, questions an update asked again, and reopened
 * approvals. Cards with their own effect on
 * answer (a project action, a Gmail send) keep their own close path. A person
 * who stops a thread themselves can still answer its agent's questions.
 *
 * They are declined, not dismissed: a declined card counts as answered, so a
 * later update's reopen pass never asks it again.
 */
import {
  isPersonOnlyQuestionCard,
  type OrchestrationV2RuntimeRequest,
} from "@specweave-studio/contracts";

/** `REOPENED_APPROVAL_PREFIX` in serviceUpdate/ServiceUpdateClosedQuestions.ts. */
const REOPENED_APPROVAL = /^update-reopen-approval:/u;
/** An `ask_user` question, or any question an update asked again (native ones included). */
const AGENT_QUESTION = /^(?:update-reopen(?:-approval)?:|ask-user:)/u;

export function cardsClosedByStop(
  requests: ReadonlyArray<
    Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "status" | "responseCapability">
  >,
  stop: { readonly cancelledTask: boolean },
): ReadonlyArray<Pick<OrchestrationV2RuntimeRequest, "id">> {
  return requests.filter(
    (request) =>
      request.status === "pending" &&
      request.kind === "user_input" &&
      request.responseCapability.type === "message" &&
      (REOPENED_APPROVAL.test(request.id) ||
        (stop.cancelledTask &&
          AGENT_QUESTION.test(request.id) &&
          !isPersonOnlyQuestionCard(request.id))),
  );
}
