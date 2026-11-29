/**
 * Who may accept each card (1550 AC-03), judged from the `answeredBy` this
 * machine derived itself (AC-01), never from a field the client sent.
 *
 * - Decline, Cancel and Deny stay open to every route, so Stop, settle, the
 *   timers and dismiss keep closing cards.
 * - An accept is any answer that is not the card's decline: `accept`,
 *   `acceptForSession`, `acceptAlways`, a submitted form, a link's done
 *   answer, or any card answer other than the card's decline value.
 *
 * | Card | Accept needs |
 * |---|---|
 * | Every `mcp-elicitation` | person; or `system` (Full access) when it only asks for a yes |
 * | Tool approval | person, or `system` (Full access) |
 * | Project-action card | person |
 * | Gmail-send card | person |
 * | Other `user_input` question, ask_user | anyone |
 *
 * A command that reaches the gate without provenance counts as code (D-08).
 * Kept free of orchestration imports: the orchestrator, the Claude form rules
 * and the project-action service all call it.
 */
import {
  type CardAnswerProvenance,
  isPersonOnlyQuestionCard,
  isPersonOnlyQuestionDecline,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { UNKNOWN_ANSWER_PROVENANCE } from "../auth/answerProvenance.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { thisMachineLabel } from "../environment/thisMachineLabel.ts";
import * as ServerSettings from "../serverSettings.ts";

/** What a refused accept answers; the card stays open. */
export const cardAnswerRefusal = (machineLabel?: string | undefined): string =>
  `Only you can answer this card, from ${
    machineLabel === undefined || machineLabel.trim().length === 0
      ? "this machine"
      : machineLabel.trim()
  }'s own app or a device you approved there.`;

/** Who may accept a card. */
export type CardAcceptRule = "person" | "person-or-full-access" | "anyone";

/** The card being answered: its request, and its card when it has landed. */
export interface AnsweredCard {
  readonly request: Pick<OrchestrationV2RuntimeRequest, "id" | "kind">;
  readonly item?: OrchestrationV2TurnItem | undefined;
}

/** The answer given. */
export interface CardAnswer {
  readonly decision?: ProviderApprovalDecision | undefined;
  readonly answers?: ProviderUserInputAnswers | undefined;
}

type ApprovalItem = Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;

/**
 * An MCP elicitation the person could only say yes or no to. The Codex adapter
 * shows a form whose required fields have no default, and every link, on the
 * form or link card (1520). It keeps an approval only for a form whose every
 * field is a yes, no or how-long choice, a how-long switch, or an empty
 * optional field, and Approve picks that form's yes (1520 D-05). So a Codex
 * elicitation approval that offers Approve asks for nothing but a yes (0936
 * AC-03, kept by the owner on November 28). A card (one that carries
 * `elicitation`, from Claude or Codex) always needs the person, even with no
 * fields (1481), and offers no Approve.
 */
export function isConfirmOnlyElicitation(item: ApprovalItem | undefined): boolean {
  return (
    item !== undefined &&
    item.requestKind === "mcp-elicitation" &&
    item.elicitation === undefined &&
    (item.options ?? []).some((option) => option.decision === "accept")
  );
}

/** Tool approvals Full access may accept. */
const TOOL_APPROVAL_KINDS: ReadonlySet<string> = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
  // An ACP tool call of a kind the adapter does not name; still a tool approval.
  "dynamic_tool_call",
]);

export {
  GMAIL_SEND_DECLINE,
  isGmailSendCard,
  isProjectActionCard,
  PROJECT_ACTION_DECLINE,
} from "@specweave-studio/contracts";

/** The rule for a card. Every kind the table does not name needs the person. */
export function acceptRuleOf(card: AnsweredCard): CardAcceptRule {
  const { id, kind } = card.request;
  if (isPersonOnlyQuestionCard(id)) return "person";
  if (kind === "user_input") return "anyone";
  if (TOOL_APPROVAL_KINDS.has(kind)) return "person-or-full-access";
  if (kind === "mcp-elicitation")
    return isConfirmOnlyElicitation(card.item?.type === "approval_request" ? card.item : undefined)
      ? "person-or-full-access"
      : "person";
  // `auth_refresh` and any kind added later: fail closed.
  return "person";
}

const isDeclineDecision = (decision: ProviderApprovalDecision | undefined) =>
  decision === "decline" || decision === "cancel";

/** Each answer value, flattened: a choice is a string or a one-element list. */
const answerValues = (answers: ProviderUserInputAnswers | undefined): ReadonlyArray<unknown> =>
  Object.values(answers ?? {}).flatMap((value) => (Array.isArray(value) ? value : [value]));

/**
 * Whether an answer accepts the card. On a question card the answers decide:
 * the card records them whatever the decision says, so a `cancel` that
 * carries "Send" or "Approve" is still an accept.
 */
export function isAccept(card: AnsweredCard, answer: CardAnswer): boolean {
  const { id } = card.request;
  if (isPersonOnlyQuestionCard(id)) {
    const values = answerValues(answer.answers);
    if (values.some((value) => !isPersonOnlyQuestionDecline(id, value))) return true;
    return answer.decision !== undefined && !isDeclineDecision(answer.decision);
  }
  return !isDeclineDecision(answer.decision);
}

/**
 * Whether `answeredBy` may give this answer to this card. Missing provenance
 * counts as code.
 */
export function cardAnswerAllowed(
  card: AnsweredCard,
  answer: CardAnswer,
  answeredBy: CardAnswerProvenance | undefined,
): boolean {
  if (!isAccept(card, answer)) return true;
  const presence = (answeredBy ?? UNKNOWN_ANSWER_PROVENANCE).presence;
  switch (acceptRuleOf(card)) {
    case "anyone":
      return true;
    case "person-or-full-access":
      return presence === "person" || presence === "system";
    case "person":
      return presence === "person";
  }
}

/** The provenance a command carries, or code when it carries none (D-08). */
export const provenanceOf = (command: {
  readonly answeredBy?: CardAnswerProvenance | undefined;
}): CardAnswerProvenance => command.answeredBy ?? UNKNOWN_ANSWER_PROVENANCE;

/**
 * The refusal, naming this machine as the person knows it, for a service
 * built where `ServerEnvironment` may be in context. The services are taken
 * when the caller is built; the name is read only when an accept is refused,
 * and never fails: without one the refusal says "this machine".
 */
export const makeCardAnswerRefusalText = Effect.gen(function* () {
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(environment)) return Effect.succeed(cardAnswerRefusal());
  const label = thisMachineLabel.pipe(
    Effect.provideService(ServerEnvironment.ServerEnvironment, environment.value),
  );
  return (
    Option.isSome(settings)
      ? label.pipe(Effect.provideService(ServerSettings.ServerSettingsService, settings.value))
      : label
  ).pipe(
    Effect.map(cardAnswerRefusal),
    Effect.catchCause(() => Effect.succeed(cardAnswerRefusal())),
  );
});

/**
 * An answer given through the app's MCP tools: code, with the calling agent's
 * thread when there is one; else another machine's worker grant, named by
 * the machine its coordinator principal holds (AC-01); else an outside MCP
 * client.
 */
export const mcpCallerProvenance = (
  threadId: string | undefined,
  client?: { readonly principal?: { readonly kind: string; readonly environmentId?: string } },
): CardAnswerProvenance => {
  if (threadId !== undefined) return { presence: "code", route: "worker-grant", threadId };
  const principal = client?.principal;
  if (principal?.kind === "coordinator")
    return {
      presence: "code",
      route: "worker-grant",
      ...(principal.environmentId === undefined ? {} : { machineId: principal.environmentId }),
    };
  return { presence: "code", route: "mcp-client" };
};
