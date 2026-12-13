// @effect-diagnostics-next-line nodeBuiltinImport:off - a pure, synchronous id hash; Effect Crypto would make the id builder effectful.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  isPersonAnswer,
  NodeId,
  OrchestratorMcpFailure,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2UserInputQuestion,
  PROJECT_ROUTE_DECLINE,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

/**
 * The confirm card for a personal assistant's route (1687). The assistant
 * reads mail, pages and other agents' reports, so a route that the person's
 * latest message did not spell out (an earlier message, a project it did not
 * name, a note the assistant wrote, a turn that already read outside content)
 * is shown first: the project, the exact text and the note. It runs only
 * after a person answered Send on the card that showed that same project, text
 * and note. A question card like the Gmail reply card: every client shows it,
 * and `isPersonOnlyQuestionCard` keeps agents, Full access and Stop from
 * answering it.
 */

export const SEND_LABEL = "Send";
export const DECLINE_LABEL = PROJECT_ROUTE_DECLINE;
export const QUESTION_ID = "send";
const REOPEN_PREFIX = "update-reopen:";
const CARD_PREFIX = "project-route:";

const part = (value: string) => encodeURIComponent(value);

const baseRequestId = (id: string) => {
  let base = id;
  while (base.startsWith(REOPEN_PREFIX)) base = base.slice(REOPEN_PREFIX.length);
  return base;
};

/** A route confirm card, also as an update reopened it. Only the person answers one. */
export const isProjectRouteRequestId = (id: string) => baseRequestId(id).startsWith(CARD_PREFIX);

export interface RouteCardContent {
  readonly threadId: string;
  /** `routeKey` of the assistant thread, the forwarded message and the project. */
  readonly routeKey: string;
  readonly projectId: string;
  readonly projectTitle: string;
  /** The text that is delivered, exactly. */
  readonly words: string;
  readonly note: string | undefined;
  readonly attachmentNames: ReadonlyArray<string>;
}

/**
 * The one card for this route with this content. The project, text, note and
 * files are hashed into the id, so an answer covers only what the card showed.
 */
export function routeCardId(content: RouteCardContent): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        content.routeKey,
        content.projectId,
        content.words,
        content.note ?? null,
        content.attachmentNames,
      ]),
    )
    .digest("hex")
    .slice(0, 32);
  return `${CARD_PREFIX}v1:${part(content.threadId)}:${digest}`;
}

const answeredSend = (answer: unknown) =>
  answer === SEND_LABEL ||
  (Array.isArray(answer) && answer.length === 1 && answer[0] === SEND_LABEL);

type RequestSlice = Pick<
  OrchestrationV2RuntimeRequest,
  "id" | "kind" | "status" | "answers" | "answeredBy"
>;

export type RouteApproval = "approved" | "pending" | "declined" | "none";

/**
 * Where the thread stands on one route. Approved needs a resolved card, the
 * Send answer and a person as the answerer: an answer with no recorded
 * answerer, or one from code, never counts. A card closed any other way is a
 * refusal, and it is final for this message, project and note.
 */
export function routeApproval(
  cardId: string,
  requests: ReadonlyArray<RequestSlice>,
): RouteApproval {
  const cards = requests.filter(
    (request) => request.kind === "user_input" && baseRequestId(request.id) === cardId,
  );
  if (
    cards.some(
      (card) =>
        card.status === "resolved" &&
        answeredSend(card.answers?.[QUESTION_ID]) &&
        isPersonAnswer(card.answeredBy),
    )
  )
    return "approved";
  if (cards.some((card) => card.status === "pending")) return "pending";
  return cards.length > 0 ? "declined" : "none";
}

const fenceFor = (text: string) =>
  "`".repeat(Math.max(3, ...[...text.matchAll(/`+/gu)].map((match) => match[0].length + 1)));

export function routeCardQuestions(
  content: RouteCardContent,
  assistantTitle: string,
): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  const fence = fenceFor(content.words);
  const text =
    content.words === "" ? "(no text, files only)" : `${fence}text\n${content.words}\n${fence}`;
  const files =
    content.attachmentNames.length === 0 ? "" : `\n\nFiles: ${content.attachmentNames.join(", ")}`;
  const note =
    content.note === undefined
      ? ""
      : `\n\n${assistantTitle}'s own note, sent ahead of your words:\n\n${fenceFor(content.note)}text\n${content.note}\n${fenceFor(content.note)}`;
  return [
    {
      id: QUESTION_ID,
      header: `Send to ${content.projectTitle}?`.slice(0, 120),
      question: `${assistantTitle} wants to send this message of yours to the project ${content.projectTitle}:\n\n${text}${files}${note}\n\nIts coordinator starts work on it under that project's own permissions.`,
      options: [
        {
          label: SEND_LABEL,
          description: `Deliver exactly this to ${content.projectTitle}'s coordinator.`,
        },
        {
          label: DECLINE_LABEL,
          description: "Nothing is sent. Send the request again to change your mind.",
        },
      ],
      allowCustomAnswer: false,
    },
  ];
}

const refusal = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const ROUTE_PENDING_MESSAGE = (content: RouteCardContent, forwardMessageId: string) =>
  `Nothing was sent yet. The user was asked on a card in this thread whether to send this to ${content.projectTitle}, and only they can answer it. End your turn now and do nothing else for this request; their answer arrives as a message. If they answer Send, call studio_project_route again with projectId ${content.projectId}, forwardMessageId ${forwardMessageId} and ${
    content.note === undefined ? "no note" : "the same note, word for word"
  }.`;

export const ROUTE_DECLINED_MESSAGE = (content: RouteCardContent) =>
  `The user did not confirm sending this to ${content.projectTitle}, so nothing was sent. Do not send it another way or with other wording. Tell them it was not sent; they can ask again.`;

const NO_TURN_MESSAGE = (content: RouteCardContent) =>
  `Nothing was sent. Sending this to ${content.projectTitle} needs the user's confirmation on a card, and a card needs a live turn of this thread. Ask them in your reply to send the request again.`;

/**
 * `approved` when a person confirmed this exact route on its card; otherwise
 * the refusal the assistant gets, after showing the card when there is none.
 */
export const settleRouteCard = Effect.fn("project.settleRouteCard")(function* (
  scope: McpInvocationScope,
  content: RouteCardContent,
  input: { readonly assistantTitle: string; readonly forwardMessageId: string },
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const threadId = content.threadId as ThreadId;
  const records = yield* threads
    .getThreadRecords(threadId, ["runs", "runtimeRequests"])
    .pipe(Effect.mapError(() => refusal(NO_TURN_MESSAGE(content))));
  const cardId = routeCardId(content);
  const approval = routeApproval(cardId, records.runtimeRequests);
  if (approval === "approved") return "approved" as const;
  if (approval === "pending")
    return yield* refusal(ROUTE_PENDING_MESSAGE(content, input.forwardMessageId));
  if (approval === "declined") return yield* refusal(ROUTE_DECLINED_MESSAGE(content));
  const run = ThreadManagement.latestActiveRun(records);
  if (
    run === undefined ||
    run.rootNodeId === null ||
    scope.thread === undefined ||
    run.providerInstanceId !== scope.thread.providerInstanceId
  )
    return yield* refusal(NO_TURN_MESSAGE(content));
  const suffix = cardId.slice(CARD_PREFIX.length);
  yield* threads
    .dispatch({
      type: "user_input_request.record",
      commandId: CommandId.make(
        `command:mcp:${part(scope.requestNamespace)}:project-route:${part(suffix)}`,
      ),
      threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      requestNodeId: NodeId.make(`node:project-route:${suffix}`),
      requestId: RuntimeRequestId.make(cardId),
      turnItemId: TurnItemId.make(`turn-item:project-route:${suffix}`),
      questions: routeCardQuestions(content, input.assistantTitle),
    })
    .pipe(Effect.mapError(() => refusal(NO_TURN_MESSAGE(content))));
  return yield* refusal(ROUTE_PENDING_MESSAGE(content, input.forwardMessageId));
});
