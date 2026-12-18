import * as Schema from "effect/Schema";
import type { OrchestrationV2UserInputQuestion } from "./orchestrationV2.ts";

/**
 * Who answered a card, as the machine that holds the card saw it (1550).
 *
 * The answering machine derives it from its own session row, or from an
 * in-process argument for its own responders; no client field sets or raises
 * it. It is a snapshot kept on the event and the turn item, never a reference
 * to a session, and it never holds the answer itself.
 *
 * - `person`: this machine's own app, a window or phone paired on it, or a
 *   Connect device the owner approved here.
 * - `code`: anything else that holds a credential, including an agent and
 *   every credential another machine holds.
 * - `system`: the app's own responders (Full access, settle, timers).
 */
export const CardAnswerPresence = Schema.Literals(["person", "code", "system"]);
export type CardAnswerPresence = typeof CardAnswerPresence.Type;

/** How the answer reached this machine. */
export const CardAnswerRoute = Schema.Literals([
  "own-app",
  "paired-window",
  "connect-device",
  "phone",
  "fleet-window",
  "worker-grant",
  "management-key",
  "local-cli",
  "mcp-client",
  "server",
  "unknown",
]);
export type CardAnswerRoute = typeof CardAnswerRoute.Type;

/**
 * Everything but `presence` is optional, so readers on any version decode it
 * and older readers ignore it (1550 AC-08).
 */
export const CardAnswerProvenance = Schema.Struct({
  presence: CardAnswerPresence,
  route: Schema.optional(CardAnswerRoute),
  /**
   * The environment id of the machine the answer came from, when known: this
   * machine, or for another machine's credential that calling machine.
   */
  machineId: Schema.optional(Schema.String),
  /** That machine's name as this machine knows it. */
  machineLabel: Schema.optional(Schema.String),
  /** A Connect device or phone, by the name on this machine's approved list. */
  deviceLabel: Schema.optional(Schema.String),
  /** The four characters shown beside a device's name. */
  deviceShortId: Schema.optional(Schema.String),
  /** The thread whose agent answered. */
  threadId: Schema.optional(Schema.String),
});
export type CardAnswerProvenance = typeof CardAnswerProvenance.Type;

/** Only a person may accept this card (1550 AC-03). */
export const isPersonAnswer = (answeredBy: CardAnswerProvenance | undefined): boolean =>
  answeredBy?.presence === "person";

/**
 * What a refused accept on a person-only card says (1550 AC-03). `machine` is
 * the machine that holds the card, never the one the answer came from.
 */
export const personOnlyCardMessage = (machine: string | undefined): string =>
  `Only you can answer this card, from ${machine ?? "this machine"}'s own app or a device you approved there.`;

/** The prefix an update adds each time it reopens a card (`google/sendApproval.ts`). */
const REOPEN_PREFIX = "update-reopen:";
/** Gmail-send card ids, after the reopen prefixes (`google/sendApproval.ts`). */
const GMAIL_SEND_PREFIX = "gmail-send:";
/**
 * Slack-send card ids, after the reopen prefixes (1769). The server builds
 * `slack-send:v1:<threadId>:<digest>`; the prefix has no version, so a later
 * version stays person-only.
 */
export const SLACK_SEND_PREFIX = "slack-send:";
/** Project-action card ids (`project/projectActionRequestId.ts`). */
const PROJECT_ACTION_PREFIX = "project-action:";
/** Cloud-delete confirm card ids (`chrome/cloudDeleteApproval.ts`, 1679). */
const CLOUD_DELETE_PREFIX = "cloud-delete:";
export const PAYMENT_DECLINE = "Stop payment";
export const isPaymentCard = (id: string) => baseCardRequestId(id).startsWith("payment:");

/** Same person-only request and decline value, including when displaying an older card. */
export function blockedPreviewQuestion(action: string) {
  return {
    id: "allow",
    header: "Page unavailable",
    question: `Persi couldn’t read this page, so it blocked the action.\n\nRequested action: ${action}.`,
    options: [
      { label: "Stop this action", value: PAYMENT_DECLINE, description: "Keep this step blocked." },
      { label: "I'll take over", description: "Leave this step to me." },
    ],
    multiSelect: false,
    allowCustomAnswer: false,
  } as const;
}

// Old unanswered requests survive upgrades. Only group the two known forms of
// a blocked Preview or Chrome read, never an actual checkout or another tool's
// question. An unreadable page shows no checkout, so it never says "payment".
export function readBlockedPageQuestion(
  requestId: string,
  questions: readonly OrchestrationV2UserInputQuestion[],
) {
  const [q] = questions;
  if (
    !/^(?:update-reopen:)*payment:v1:[a-f0-9]{64}:[1-9]\d*$/.test(requestId) ||
    questions.length !== 1 ||
    q?.id !== "allow" ||
    q.header !== "Page unavailable" ||
    q.multiSelect ||
    q.allowCustomAnswer !== false ||
    q.options.length !== 2 ||
    (q.options[0]?.label !== PAYMENT_DECLINE && q.options[0]?.label !== "Stop this action") ||
    q.options[1]?.label !== "I'll take over" ||
    (q.options[0]?.value ?? q.options[0]?.label) !== PAYMENT_DECLINE ||
    (q.options[1]?.value ?? q.options[1]?.label) !== "I'll take over"
  )
    return null;
  const action = /Requested action: ((?:preview|chrome)_(?:click|type|press|evaluate))\./.exec(
    q.question,
  )?.[1];
  if (!action) return null;
  const current = blockedPreviewQuestion(action);
  const legacy = [
    "Persi could not read this page.",
    "Site: Unknown\nAmount: Unknown\nPayee: Unknown",
    `Requested action: ${action}. Only enter card details yourself, directly on the site.`,
    "The agent will not perform this step. Continue on the page yourself or stop here.",
  ].join("\n\n");
  return q.question === current.question || q.question === legacy ? current : null;
}

/** Only blocked Preview reads, the ones the composer groups and dismisses together. */
export function readBlockedPreviewQuestion(
  requestId: string,
  questions: readonly OrchestrationV2UserInputQuestion[],
) {
  const blocked = readBlockedPageQuestion(requestId, questions);
  return blocked?.question.includes("Requested action: preview_") ? blocked : null;
}

/**
 * Whether a payment-probe card only reports an unreadable page (`Page unavailable`,
 * with no `Allow once` approval option — e.g. blocked preview or unreadable Chrome
 * evaluate). Real `Payment review` checkout cards always return false.
 */
export function isUnreadablePagePaymentCard(
  requestId: string,
  questions: readonly Pick<
    OrchestrationV2UserInputQuestion,
    "id" | "header" | "question" | "options" | "multiSelect" | "allowCustomAnswer"
  >[],
): boolean {
  if (!isPaymentCard(requestId) || questions.length !== 1) return false;
  const [q] = questions;
  if (!q || q.id !== "allow" || q.header !== "Page unavailable") return false;
  if (q.options.length === 0) return false;
  return !q.options.some(
    (option) => option.label === "Allow once" || option.value === "Allow once",
  );
}

/** Route confirm card ids (`project/routeApproval.ts` in the server, 1687). */
const PROJECT_ROUTE_PREFIX = "project-route:";
/** The route confirm card's decline (`DECLINE_LABEL` in `project/routeApproval.ts`). */
export const PROJECT_ROUTE_DECLINE = "Don't send";
/** The cloud-delete card's decline (`DECLINE_LABEL` in `chrome/cloudDeleteApproval.ts`). */
export const CLOUD_DELETE_DECLINE = "Don't";
/** The Gmail-send card's decline (`SKIP_LABEL` in `google/sendApproval.ts`). */
export const GMAIL_SEND_DECLINE = "Don't send";
/** The Slack-send card's decline; its accept is "Send" (1769). */
export const SLACK_SEND_DECLINE = "Don't send";
/**
 * The project-action card's decline (`ProjectActionRequests.ts`). The card
 * resolves with "Decline. Nothing changed.", so the label is a prefix.
 */
export const PROJECT_ACTION_DECLINE = "Decline";

const baseCardRequestId = (id: string): string => {
  let base = id;
  while (base.startsWith(REOPEN_PREFIX)) base = base.slice(REOPEN_PREFIX.length);
  return base;
};

/** A Gmail-send card, also as an update reopened it. */
export const isGmailSendCard = (requestId: string): boolean =>
  baseCardRequestId(requestId).startsWith(GMAIL_SEND_PREFIX);

/** A Slack-send card (1769), also as an update reopened it. */
export const isSlackSendCard = (requestId: string): boolean =>
  baseCardRequestId(requestId).startsWith(SLACK_SEND_PREFIX);

/** A project-action card, also as an update reopened it. */
export const isProjectActionCard = (requestId: string): boolean =>
  baseCardRequestId(requestId).startsWith(PROJECT_ACTION_PREFIX);

/** A cloud-delete confirm card (1679), also as an update reopened it. */
export const isCloudDeleteCard = (requestId: string): boolean =>
  baseCardRequestId(requestId).startsWith(CLOUD_DELETE_PREFIX);

/** A personal assistant's route confirm card (1687), also as an update reopened it. */
export const isProjectRouteCard = (requestId: string): boolean =>
  baseCardRequestId(requestId).startsWith(PROJECT_ROUTE_PREFIX);

/**
 * A question card only a person may accept (1550 AC-03): any answer other
 * than its decline needs the person. The server's gate and the web card use
 * this same rule.
 */
export const isPersonOnlyQuestionCard = (requestId: string): boolean =>
  isProjectActionCard(requestId) ||
  isGmailSendCard(requestId) ||
  isSlackSendCard(requestId) ||
  isPaymentCard(requestId) ||
  isCloudDeleteCard(requestId) ||
  isProjectRouteCard(requestId);

/** Secret-request cards stand in as `user_input` pending requests on thread shells. */
export const isSecretRequestCard = (requestId: string): boolean =>
  baseCardRequestId(requestId).startsWith("turn-item:secret-request:");

/**
 * Whether a pending `user_input` request is strictly person-only (never delegated
 * to a parent agent on a nested subagent): secret requests and real person-only
 * confirmation cards, excluding `Page unavailable` unreadable-page cards.
 */
export const isPersonOnlyPendingUserInput = (pending: {
  readonly id: string;
  readonly unreadablePage?: boolean | undefined;
  readonly secretRequest?: boolean | undefined;
}): boolean =>
  pending.unreadablePage !== true &&
  (pending.secretRequest === true ||
    isSecretRequestCard(pending.id) ||
    isPersonOnlyQuestionCard(pending.id));

/** Whether one answer value is a person-only question card's decline. */
export const isPersonOnlyQuestionDecline = (requestId: string, value: unknown): boolean =>
  isPaymentCard(requestId)
    ? value === PAYMENT_DECLINE
    : isGmailSendCard(requestId)
      ? value === GMAIL_SEND_DECLINE
      : isSlackSendCard(requestId)
        ? value === SLACK_SEND_DECLINE
        : isCloudDeleteCard(requestId)
          ? value === CLOUD_DELETE_DECLINE
          : isProjectRouteCard(requestId)
            ? value === PROJECT_ROUTE_DECLINE
            : typeof value === "string" && value.startsWith(PROJECT_ACTION_DECLINE);

/** The project-action card's deciding question (`QUESTION_ID` in `ProjectActionRequests.ts`). */
export const PROJECT_ACTION_QUESTION_ID = "approval";

/**
 * Whether a person-only card's answers accept it: any decision value other
 * than the card's decline. On a project-action card only the approval
 * question decides; its other questions (the reach card's project
 * multi-select, 1687) carry choices that travel with a decline, never the
 * decision itself.
 */
export const personOnlyAnswersAccept = (
  requestId: string,
  answers: Readonly<Record<string, unknown>> | undefined,
): boolean =>
  Object.entries(answers ?? {})
    .filter(([key]) => !isProjectActionCard(requestId) || key === PROJECT_ACTION_QUESTION_ID)
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .some((value) => !isPersonOnlyQuestionDecline(requestId, value));
