/**
 * MCP forms and links in a Codex thread on the shipped cards (1520).
 *
 * Codex sends each `mcpServer/elicitation/request` to the adapter. A request
 * the generic approval can answer with a yes (no required field without a
 * default) keeps that approval, and Full access may still accept it (0936
 * AC-03, kept by the owner on November 28). The rest used to be declined
 * before anyone saw them. Now they follow the Claude rules (1481, 1498):
 *
 * - A form with a required field and no default shows the form card. The
 *   person's Submit goes back as `accept` with the checked content.
 * - A link passes `checkMcpElicitationUrl` and shows the link card. "I'm done,
 *   continue" goes back as a bare `accept`. A link that fails the check, or one
 *   asked in a turn without a person, is declined with a notice.
 * - A form the card cannot show is cancelled with a notice, and one that asks
 *   for a secret is declined with a notice.
 * - Cards offer only Decline and Cancel. Their requests carry
 *   {@link CODEX_CARD_NATIVE_PREFIX}, so the orchestrator takes only the
 *   person's own answer (`ClaudeFormResponses.ts`) and sweeps the card at the
 *   end of its turn.
 * - In a thread nobody watches (a worker, a routine) a form card is cancelled
 *   after 5 minutes with a notice, unless the app already recorded an answer.
 *
 * @module CodexMcpElicitationCard
 */
import type {
  OrchestrationV2ExecutionNode,
  OrchestrationV2McpElicitation,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  RuntimeRequestId,
} from "@specweave-studio/contracts";
import { ProviderDriverKind } from "@specweave-studio/contracts";
import type * as EffectCodexSchema from "@specweave-studio/effect-codex-app-server/schema";
import {
  findMcpElicitationSecretField,
  parseMcpElicitationSchema,
} from "@specweave-studio/shared/mcpElicitationForm";
import { checkMcpElicitationUrl } from "@specweave-studio/shared/mcpElicitationUrl";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import {
  beginClosingClaudeForm,
  CODEX_CARD_NATIVE_PREFIX,
  dropClaudeFormAnswers,
  REDACTED_FORM_ANSWER,
  takeClaudeFormAnswers,
} from "../orchestration-v2/ClaudeFormResponses.ts";
import type * as ProviderAdapter from "../orchestration-v2/ProviderAdapter.ts";
import {
  ANSWER_IN_FLIGHT_GRACE_MS,
  ELICITATION_CARD_OPTIONS,
  elicitationResultForDecision,
  invalidAnswerNotice,
  secretFieldNotice,
  UNATTENDED_MCP_ELICITATION_TIMEOUT_MS,
  unattendedTimeoutNotice,
  undeliveredAnswerNotice,
  unreadableFormNotice,
} from "./ClaudeMcpElicitation.ts";
import {
  urlElicitationResult,
  urlRefusedNotice,
  urlUnattendedNotice,
} from "./ClaudeMcpUrlElicitation.ts";
import { toMcpElicitationResponse } from "./CodexMcpElicitation.ts";

type CodexElicitation = EffectCodexSchema.McpServerElicitationRequestParams;
type CodexElicitationResponse = EffectCodexSchema.McpServerElicitationRequestResponse;

const DRIVER = ProviderDriverKind.make("codex");
const DECLINE: CodexElicitationResponse = { action: "decline" };
const CANCEL: CodexElicitationResponse = { action: "cancel" };

/** The native id of a card's request: unique per request, never chosen by the server. */
export const codexCardNativeRequestId = (serverName: string, uniqueId: string) =>
  `${CODEX_CARD_NATIVE_PREFIX}${serverName}:${uniqueId}`;

/** The person's answer to a card, as the adapter's respond passes it on. */
export interface CodexCardAnswer {
  readonly decision: ProviderApprovalDecision;
  readonly answers?: ProviderUserInputAnswers;
  /** Only the redacted summary arrived; the answer itself is gone. */
  readonly lost?: true;
}

/** What to do with a Codex elicitation. */
export type CodexElicitationPlan =
  /** Today's yes/no approval. */
  | { readonly type: "approval" }
  /** Answer it now, and tell the person why. */
  | {
      readonly type: "answer";
      readonly response: CodexElicitationResponse;
      readonly notice: string;
    }
  /** Show the form or link card. */
  | {
      readonly type: "card";
      readonly elicitation: OrchestrationV2McpElicitation;
      /** What Codex gets for the person's answer; null when it does not fit. */
      readonly resultFor: (answer: CodexCardAnswer) => CodexElicitationResponse | null;
    };

/**
 * The checks above, in order. `withoutPerson`: the turn's thread is a worker's
 * or a routine's, or an agent sent its message (`isClaudeTurnWithoutPerson`).
 */
export function planCodexMcpElicitation(
  payload: CodexElicitation,
  options: { readonly withoutPerson: boolean },
): CodexElicitationPlan {
  if (toMcpElicitationResponse(payload, "accept").action === "accept") return { type: "approval" };
  const { serverName, message } = payload;
  if (payload.mode === "url") {
    const checked = checkMcpElicitationUrl(payload.url);
    if (!checked.ok)
      return {
        type: "answer",
        response: DECLINE,
        notice: urlRefusedNotice(serverName, checked.reason),
      };
    if (options.withoutPerson)
      return { type: "answer", response: DECLINE, notice: urlUnattendedNotice(serverName) };
    return {
      type: "card",
      elicitation: { serverName, mode: "url", message, url: checked.link.url },
      resultFor: ({ decision }) => ({ action: urlElicitationResult(decision).action }),
    };
  }
  const requestedSchema: unknown = payload.requestedSchema;
  const form = parseMcpElicitationSchema(requestedSchema);
  if (!form.ok)
    return { type: "answer", response: CANCEL, notice: unreadableFormNotice(serverName) };
  const secret = findMcpElicitationSecretField(form.fields);
  if (secret !== undefined)
    return {
      type: "answer",
      response: DECLINE,
      notice: secretFieldNotice(serverName, secret.title),
    };
  return {
    type: "card",
    elicitation: {
      serverName,
      mode: "form",
      message,
      // A schema the parser read is an object.
      requestedSchema: requestedSchema as Record<string, unknown>,
    },
    resultFor: ({ decision, answers, lost }) => {
      if (lost === true && decision !== "decline" && decision !== "cancel") return null;
      const result = elicitationResultForDecision(form.fields, decision, answers);
      if (result === null) return null;
      return result.content === undefined
        ? { action: result.action }
        : {
            action: result.action,
            content: result.content as NonNullable<CodexElicitationResponse["content"]>,
          };
    },
  };
}

/**
 * The answer `respondToRuntimeRequest` passes to a card: the person's raw
 * answers from the in-process hand-off. Without the hand-off, a redacted
 * summary is never sent on as if it were the answer.
 */
export function codexCardAnswer(
  input: Pick<
    ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput,
    "requestId" | "decision" | "answers"
  >,
): CodexCardAnswer {
  const handedOff = takeClaudeFormAnswers(input.requestId);
  const answers = handedOff ?? input.answers;
  const lost =
    handedOff === undefined && Object.values(input.answers ?? {}).includes(REDACTED_FORM_ANSWER);
  return {
    decision: input.decision ?? (answers === undefined ? "cancel" : "accept"),
    ...(answers === undefined ? {} : { answers }),
    ...(lost ? { lost } : {}),
  };
}

export interface CodexCardArtifacts {
  readonly node: OrchestrationV2ExecutionNode;
  readonly request: OrchestrationV2RuntimeRequest;
  readonly turnItem: OrchestrationV2TurnItem;
}

export interface CodexMcpCardDeps<E> {
  /** The card's node, request and item, from the adapter's approval builder. */
  readonly build: Effect.Effect<CodexCardArtifacts, E>;
  readonly emit: (event: ProviderAdapter.ProviderAdapterV2Event) => Effect.Effect<void>;
  /** Shows a `system_notice` in the turn. */
  readonly notice: (nativeItemId: string, message: string) => Effect.Effect<void>;
  /** Registers the card with the adapter's respond; `untrack` removes it. */
  readonly track: (
    requestId: RuntimeRequestId,
    answer: Deferred.Deferred<CodexCardAnswer>,
  ) => Effect.Effect<void>;
  readonly untrack: (requestId: RuntimeRequestId) => Effect.Effect<void>;
  /** Waits out the unattended timeout; tests pass their own. */
  readonly unattendedTimer?: Effect.Effect<void>;
  /** Waits for an answer the app recorded but has not delivered yet; tests pass their own. */
  readonly answerInFlightGrace?: Effect.Effect<void>;
}

const TIMED_OUT = { timedOut: true } as const;

/** A card, open until the person answers, or in an unattended thread until the timer. */
export function showCodexMcpCard<E>(
  deps: CodexMcpCardDeps<E>,
  plan: Extract<CodexElicitationPlan, { readonly type: "card" }>,
  options: { readonly nativeRequestId: string; readonly unattended: boolean },
): Effect.Effect<CodexElicitationResponse, E> {
  const { serverName } = plan.elicitation;
  const { nativeRequestId } = options;
  const timer =
    deps.unattendedTimer ?? Effect.sleep(Duration.millis(UNATTENDED_MCP_ELICITATION_TIMEOUT_MS));
  const grace =
    deps.answerInFlightGrace ?? Effect.sleep(Duration.millis(ANSWER_IN_FLIGHT_GRACE_MS));
  return Effect.gen(function* () {
    const built = yield* deps.build;
    // Submit lives on the card and Approve nowhere, whatever the builder gave.
    const turnItem: OrchestrationV2TurnItem =
      built.turnItem.type === "approval_request"
        ? {
            ...built.turnItem,
            options: [...ELICITATION_CARD_OPTIONS],
            elicitation: plan.elicitation,
          }
        : built.turnItem;
    const { node, request } = built;
    const answer = yield* Deferred.make<CodexCardAnswer>();
    yield* deps.track(request.id, answer);
    return yield* Effect.gen(function* () {
      yield* deps.emit({ type: "node.updated", driver: DRIVER, node });
      yield* deps.emit({
        type: "runtime_request.updated",
        driver: DRIVER,
        runtimeRequest: request,
      });
      yield* deps.emit({ type: "turn_item.updated", driver: DRIVER, turnItem });

      const first = options.unattended
        ? yield* Effect.raceFirst(Deferred.await(answer), timer.pipe(Effect.as(TIMED_OUT)))
        : yield* Deferred.await(answer);
      let settled: CodexCardAnswer;
      if ("timedOut" in first) {
        // Nothing recorded: the card closes, and a late answer is refused (1493).
        if (beginClosingClaudeForm(request.id)) {
          const now = yield* DateTime.now;
          yield* deps.emit({
            type: "runtime_request.updated",
            driver: DRIVER,
            runtimeRequest: {
              ...request,
              status: "cancelled",
              resolvedAt: now,
              decision: "cancel",
            },
          });
          yield* deps.emit({
            type: "node.updated",
            driver: DRIVER,
            node: { ...node, status: "cancelled", completedAt: now },
          });
          yield* deps.emit({
            type: "turn_item.updated",
            driver: DRIVER,
            turnItem: { ...turnItem, status: "cancelled", completedAt: now, updatedAt: now },
          });
          yield* deps.notice(`${nativeRequestId}:timeout`, unattendedTimeoutNotice(serverName));
          return CANCEL;
        }
        // The app recorded an answer that is still on its way: wait a little for it.
        const late = yield* Effect.raceFirst(
          Deferred.await(answer),
          grace.pipe(Effect.as(TIMED_OUT)),
        );
        if ("timedOut" in late) {
          yield* deps.notice(`${nativeRequestId}:undelivered`, undeliveredAnswerNotice(serverName));
          return CANCEL;
        }
        settled = late;
      } else settled = first;
      const response = plan.resultFor(settled);
      if (response !== null) return response;
      yield* deps.notice(`${nativeRequestId}:invalid`, invalidAnswerNotice(serverName));
      return CANCEL;
    }).pipe(
      Effect.ensuring(
        deps
          .untrack(request.id)
          .pipe(Effect.andThen(Effect.sync(() => dropClaudeFormAnswers(request.id)))),
      ),
    );
  });
}
