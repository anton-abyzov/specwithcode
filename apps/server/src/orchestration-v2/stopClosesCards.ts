/**
 * Cards a person's Stop closes. A card answered by message outlives its turn,
 * so without this a stopped thread stays in "Answer needed" with nothing left
 * to run: the "go ahead?" card an update reopened still asks about a step of
 * the turn that was stopped, and a cancelled delegated task's questions have
 * no one left to read the answer (its result is no longer delivered).
 *
 * Other cards stay: a person who stops a running turn can still answer a
 * question the agent asked them earlier.
 */
import type { OrchestrationV2RuntimeRequest } from "@specweave-studio/contracts";

const REOPENED_BY_UPDATE = /^update-reopen/u;

export function cardsClosedByStop(
  requests: ReadonlyArray<
    Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "status" | "responseCapability">
  >,
  cause: string | undefined,
): ReadonlyArray<Pick<OrchestrationV2RuntimeRequest, "id">> {
  return requests.filter(
    (request) =>
      request.status === "pending" &&
      request.kind === "user_input" &&
      request.responseCapability.type === "message" &&
      (cause === "delegated_cancel" || REOPENED_BY_UPDATE.test(request.id)),
  );
}
