import {
  type CardAnswerPresence,
  type CardAnswerProvenance,
  isPersonOnlyQuestionCard,
  isPersonOnlyQuestionDecline,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import {
  connectionRouteId,
  connectionRouteKind,
  connectionRoutes,
  type ConnectionCatalogEntry,
  type ConnectionTarget,
} from "@specweave-studio/client-runtime/connection";
import { hasQuestionAnswer } from "@specweave-studio/client-runtime/work-log/user-input";

import type { TranslatePhrase } from "../../i18n";

/**
 * What a resolved card says about who answered it (1550 AC-09), and the note a
 * person-only card shows before the press on a fleet-paired tailnet window
 * (AC-06). Pure: the caller passes the names it knows and its `tx`.
 */

/** Every phrase this module shows, so each catalog can be checked for them. */
export const CARD_ANSWER_LINE_PHRASES = [
  "Answered by you on {machine}",
  "Answered by you",
  "Answered from {device}",
  "Answered from your phone",
  "Answered from a device you approved",
  "Accepted automatically (Full access)",
  "Answered by {thread} on {machine}",
  "Answered by {thread}",
  "Answered by an agent on {machine}",
  "Answered by an agent",
  "Answered by code on {machine}",
  "Answered by code on another machine",
  "Answered by code",
  "Answer this over SpecWithCode Connect or in {machine}'s own app.",
] as const;

/** Routes that only another machine's credential takes (AC-02): never this machine. */
const OTHER_MACHINE_ROUTES: ReadonlySet<NonNullable<CardAnswerProvenance["route"]>> = new Set([
  "fleet-window",
  "management-key",
  "worker-grant",
]);

export interface CardAnswerLineContext {
  /**
   * Whether the answer accepted the card. Only an accept by the app's own
   * responders reads "Accepted automatically"; settle, timers and update
   * closures are `system` with a cancel and show no line.
   */
  readonly accepted: boolean;
  /** The card's machine, as this window names it; used when the record names none. */
  readonly machineName?: string | null | undefined;
  /** The answering thread's title, when this window knows it. */
  readonly threadTitle?: string | null | undefined;
}

const nonEmpty = (value: string | null | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
};

/**
 * The machine an answer came from. The record's own name wins; a credential
 * of another machine without one is "another machine", never the card's.
 */
function answeringMachine(
  answeredBy: CardAnswerProvenance,
  context: CardAnswerLineContext,
): { readonly name: string } | "another" | undefined {
  const recorded = nonEmpty(answeredBy.machineLabel);
  if (recorded !== undefined) return { name: recorded };
  if (answeredBy.route !== undefined && OTHER_MACHINE_ROUTES.has(answeredBy.route))
    return "another";
  const card = nonEmpty(context.machineName);
  return card === undefined ? undefined : { name: card };
}

function deviceName(answeredBy: CardAnswerProvenance): string | undefined {
  const label = nonEmpty(answeredBy.deviceLabel);
  const shortId = nonEmpty(answeredBy.deviceShortId);
  if (label !== undefined && shortId !== undefined) return `${label} (${shortId})`;
  return label ?? shortId;
}

function codeLine(
  tx: TranslatePhrase,
  answeredBy: CardAnswerProvenance,
  context: CardAnswerLineContext,
): string {
  const machine = answeringMachine(answeredBy, context);
  if (answeredBy.threadId !== undefined) {
    const thread = nonEmpty(context.threadTitle);
    if (thread !== undefined)
      return typeof machine === "object"
        ? tx("Answered by {thread} on {machine}", { thread, machine: machine.name })
        : tx("Answered by {thread}", { thread });
    return typeof machine === "object"
      ? tx("Answered by an agent on {machine}", { machine: machine.name })
      : tx("Answered by an agent");
  }
  if (machine === "another") return tx("Answered by code on another machine");
  return machine === undefined
    ? tx("Answered by code")
    : tx("Answered by code on {machine}", { machine: machine.name });
}

/**
 * The one line a resolved card shows, or null when it shows none: a card with
 * no `answeredBy` (closed by a provider or an update, or from before 1550),
 * and a card the app itself closed without accepting it.
 */
export function cardAnswerLine(
  tx: TranslatePhrase,
  answeredBy: CardAnswerProvenance | undefined,
  context: CardAnswerLineContext,
): string | null {
  if (answeredBy === undefined) return null;
  switch (answeredBy.presence) {
    case "system":
      return context.accepted ? tx("Accepted automatically (Full access)") : null;
    case "code":
      return codeLine(tx, answeredBy, context);
    case "person": {
      if (answeredBy.route === "connect-device" || answeredBy.route === "phone") {
        const device = deviceName(answeredBy);
        if (device !== undefined) return tx("Answered from {device}", { device });
        return answeredBy.route === "phone"
          ? tx("Answered from your phone")
          : tx("Answered from a device you approved");
      }
      const machine = answeringMachine(answeredBy, context);
      return typeof machine === "object"
        ? tx("Answered by you on {machine}", { machine: machine.name })
        : tx("Answered by you");
    }
  }
}

type ApprovalItem = Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;

/**
 * A resolved approval, form or link card's `answeredBy` and whether it was
 * accepted (the orchestrator closes an accept as completed, a decline or
 * cancel as cancelled). Null for any other item and for a card still open.
 */
export function resolvedApprovalAnswer(
  item: OrchestrationV2TurnItem | undefined,
): { readonly answeredBy: CardAnswerProvenance; readonly accepted: boolean } | null {
  if (item?.type !== "approval_request") return null;
  const approval: ApprovalItem = item;
  if (approval.answeredBy === undefined) return null;
  if (approval.status !== "completed" && approval.status !== "cancelled") return null;
  return { answeredBy: approval.answeredBy, accepted: approval.status === "completed" };
}

type QuestionItem = Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>;

/**
 * A closed question that left no answer (dismissed, or a decision with no
 * answers): it stays in the work log, so its row shows the line from the
 * item's own `answeredBy` (1550 AC-09). An answered question shows its line
 * on its decision card instead, and gets null here.
 */
export function resolvedQuestionAnswer(
  item: OrchestrationV2TurnItem | undefined,
): { readonly answeredBy: CardAnswerProvenance; readonly accepted: boolean } | null {
  if (item?.type !== "user_input_request") return null;
  const question: QuestionItem = item;
  if (question.answeredBy === undefined) return null;
  if (question.status !== "completed" && question.status !== "cancelled") return null;
  if (question.questionAnswer !== undefined && hasQuestionAnswer(question.questionAnswer))
    return null;
  return { answeredBy: question.answeredBy, accepted: question.status === "completed" };
}

/** The line a resolved card's work-log row shows: an approval, form, link or closed question. */
export function resolvedCardAnswer(
  item: OrchestrationV2TurnItem | undefined,
): { readonly answeredBy: CardAnswerProvenance; readonly accepted: boolean } | null {
  return resolvedApprovalAnswer(item) ?? resolvedQuestionAnswer(item);
}

/**
 * Whether the window reaches the thread's machine over a fleet-paired tailnet
 * route (AC-06): a stored bearer on a tailnet address, which fleet pairing
 * makes and which the machine classifies as another machine's code. Connect,
 * SSH, LAN, loopback, the window's own server, and a tailnet route that signs
 * in with the Connect credential are not.
 */
export function isFleetTailnetRoute(input: {
  readonly activeTarget: ConnectionTarget | null | undefined;
  readonly entry: ConnectionCatalogEntry | null | undefined;
}): boolean {
  const { activeTarget, entry } = input;
  if (activeTarget == null || entry == null) return false;
  if (activeTarget._tag !== "BearerConnectionTarget") return false;
  const activeId = connectionRouteId(activeTarget);
  const route = connectionRoutes(entry).find(
    (candidate) => connectionRouteId(candidate.target) === activeId,
  );
  if (route === undefined || route.target._tag !== "BearerConnectionTarget") return false;
  if (
    route.profile._tag === "Some" &&
    route.profile.value._tag === "BearerConnectionProfile" &&
    route.profile.value.authorization === "studio-connect"
  )
    return false;
  return connectionRouteKind(route) === "tailnet";
}

/**
 * Whether a person-only card's accept is unavailable from this window (AC-06):
 * the window is on a tailnet bearer route AND the card's machine says this
 * session is not a person there (`cardAnswerPresence` on its session state).
 * The route alone cannot tell a fleet-paired window from one the owner paired
 * by hand at a tailnet address, which the machine accepts as a person. A
 * machine that does not report the class (an older version) accepts as before,
 * so nothing is blocked.
 */
export function personOnlyAcceptBlocked(input: {
  readonly activeTarget: ConnectionTarget | null | undefined;
  readonly entry: ConnectionCatalogEntry | null | undefined;
  readonly sessionPresence: CardAnswerPresence | null | undefined;
}): boolean {
  if (input.sessionPresence == null || input.sessionPresence === "person") return false;
  return isFleetTailnetRoute(input);
}

/** The decisions that accept a card; decline and cancel stay open to every route (AC-03). */
export function isAcceptDecision(decision: string): boolean {
  return decision !== "decline" && decision !== "cancel";
}

/** What a person-only card says before the press on a fleet-paired tailnet window (AC-06). */
export function personOnlyTailnetNote(tx: TranslatePhrase, machine: string): string {
  return tx("Answer this over SpecWithCode Connect or in {machine}'s own app.", { machine });
}

/**
 * What the composer says instead of sending an answer to a project-action or
 * Gmail-send card that this window cannot accept (AC-06), or null to send it.
 * Every way an answer leaves the composer passes here: a typed reply, the
 * answer box and a picked option. As the machine's gate judges it, any value
 * but the card's decline accepts the card, so a typed reply on a Gmail-send
 * card is a send; a decline always goes through.
 */
export function personOnlyAnswerRefusal(input: {
  readonly tx: TranslatePhrase;
  /** The card's machine when this window cannot accept there, else null. */
  readonly blockedOn: string | null;
  readonly requestId: string;
  readonly answers: Readonly<Record<string, unknown>>;
}): string | null {
  if (input.blockedOn === null || !isPersonOnlyQuestionCard(input.requestId)) return null;
  const values = Object.values(input.answers).flatMap((value) =>
    Array.isArray(value) ? value : [value],
  );
  const accepts = values.some((value) => !isPersonOnlyQuestionDecline(input.requestId, value));
  return accepts ? personOnlyTailnetNote(input.tx, input.blockedOn) : null;
}
