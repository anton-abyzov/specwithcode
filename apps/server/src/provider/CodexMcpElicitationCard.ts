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
 * - The end of the turn that asked (its result, a Stop, an error) closes its
 *   open cards, a native subagent's included, so no call waits on a card the
 *   thread no longer shows.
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
import type * as CodexClient from "@specweave-studio/effect-codex-app-server/client";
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
  closeClaudeFormToLateAnswers,
  claudeFormCommitOutcome,
  type ClaudeFormCommitOutcome,
  CODEX_CARD_NATIVE_PREFIX,
  dropClaudeFormAnswers,
  onClaudeFormCommitOutcome,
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
import {
  followsOnlyReadMcpElicitationRules,
  isYesNoMcpElicitationForm,
  toMcpElicitationResponse,
} from "./CodexMcpElicitation.ts";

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
  const requestedSchema = withoutNullKeys(payload.requestedSchema);
  // Read first: the approval's own reading skips a form it cannot read and
  // would accept it empty (1520 review).
  const form = parseMcpElicitationSchema(requestedSchema);
  // A rule the card would not enforce (`allOf`, `pattern`, `$ref`) means the
  // card can't show this form faithfully (1520 review).
  if (!form.ok || !followsOnlyReadMcpElicitationRules(requestedSchema))
    return { type: "answer", response: CANCEL, notice: unreadableFormNotice(serverName) };
  if (
    isYesNoMcpElicitationForm(payload) &&
    toMcpElicitationResponse(payload, "accept").action === "accept"
  )
    return { type: "approval" };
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The form with each `null` key dropped, at the top and in each field: Codex
 * sends unset optional keys (`"format": null`) that the shared parser would
 * read as values (1520 review).
 */
function withoutNullKeys(schema: unknown): unknown {
  if (!isObject(schema)) return schema;
  const dropNulls = (value: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(value).filter(([, nested]) => nested !== null));
  const top = dropNulls(schema);
  const properties = top["properties"];
  if (!isObject(properties)) return top;
  return {
    ...top,
    properties: Object.fromEntries(
      Object.entries(properties).map(([key, field]) => [
        key,
        isObject(field) ? dropNulls(field) : field,
      ]),
    ),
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
  /** Completes when the turn that asked ends (its result, a Stop or an error). */
  readonly turnEnded: Effect.Effect<void>;
  /** Waits out the unattended timeout; tests pass their own. */
  readonly unattendedTimer?: Effect.Effect<void>;
  /** Waits for an answer the app recorded but has not delivered yet; tests pass their own. */
  readonly answerInFlightGrace?: Effect.Effect<void>;
  /** Bounds the wait for a commit still running after the grace; tests pass their own. */
  readonly commitOutcomeLimit?: Effect.Effect<void>;
}

const TIMED_OUT = { timedOut: true } as const;

/** Where the answer the app recorded stands, once it is no longer "pending" (1493). */
const commitOutcome = (requestId: RuntimeRequestId) =>
  Effect.callback<ClaudeFormCommitOutcome>((resume) => {
    const now = claudeFormCommitOutcome(requestId);
    if (now !== "pending") {
      resume(Effect.succeed(now));
      return Effect.void;
    }
    const stop = onClaudeFormCommitOutcome(requestId, (outcome) => resume(Effect.succeed(outcome)));
    return Effect.sync(stop);
  });

/**
 * A card, open until the person answers, the turn that asked ends, or in an
 * unattended thread the timer runs out. Exactly one settles it (1493): without
 * a recorded answer the card is marked closing, so a late answer is refused,
 * and closed; with one, the call waits a little for it and otherwise leaves
 * the card as the record says, unless that commit failed.
 */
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
  const outcomeLimit =
    deps.commitOutcomeLimit ?? Effect.sleep(Duration.millis(ANSWER_IN_FLIGHT_GRACE_MS));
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
    const closeCard = Effect.gen(function* () {
      const now = yield* DateTime.now;
      yield* deps.emit({
        type: "runtime_request.updated",
        driver: DRIVER,
        runtimeRequest: { ...request, status: "cancelled", resolvedAt: now, decision: "cancel" },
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
    });
    const answered = (settled: CodexCardAnswer) =>
      Effect.gen(function* () {
        const response = plan.resultFor(settled);
        if (response !== null) return response;
        yield* deps.notice(`${nativeRequestId}:invalid`, invalidAnswerNotice(serverName));
        return CANCEL;
      });
    yield* deps.track(request.id, answer);
    return yield* Effect.gen(function* () {
      yield* deps.emit({ type: "node.updated", driver: DRIVER, node });
      yield* deps.emit({
        type: "runtime_request.updated",
        driver: DRIVER,
        runtimeRequest: request,
      });
      yield* deps.emit({ type: "turn_item.updated", driver: DRIVER, turnItem });

      const first = yield* Effect.raceFirst(
        Deferred.await(answer),
        Effect.raceFirst(
          deps.turnEnded.pipe(Effect.as({ by: "turn-end" } as const)),
          options.unattended ? timer.pipe(Effect.as({ by: "timeout" } as const)) : Effect.never,
        ),
      );
      if (!("by" in first)) return yield* answered(first);
      // Nothing recorded: the card closes, and a late answer is refused (1493).
      if (beginClosingClaudeForm(request.id)) {
        yield* closeCard;
        if (first.by === "timeout")
          yield* deps.notice(`${nativeRequestId}:timeout`, unattendedTimeoutNotice(serverName));
        return CANCEL;
      }
      // The app recorded an answer that is still on its way: wait a little for
      // it, but not past a commit that failed.
      const commitFailed = commitOutcome(request.id).pipe(
        Effect.flatMap((outcome) => (outcome === "failed" ? Effect.void : Effect.never)),
      );
      const late = yield* Effect.raceFirst(
        Deferred.await(answer),
        Effect.raceFirst(grace, commitFailed).pipe(Effect.as(TIMED_OUT)),
      );
      if (!("timedOut" in late)) return yield* answered(late);
      // A commit still running may yet deliver the answer: keep listening for
      // it while waiting for the commit's outcome (1520 review).
      const stillCommitting = claudeFormCommitOutcome(request.id) === "pending";
      const settled = yield* Effect.raceFirst(
        Deferred.await(answer),
        Effect.raceFirst(
          commitOutcome(request.id),
          outcomeLimit.pipe(Effect.as("pending" as const)),
        ).pipe(Effect.map((outcome) => ({ outcome }))),
      );
      if (!("outcome" in settled)) return yield* answered(settled);
      const { outcome } = settled;
      if (stillCommitting && outcome === "committed") {
        // It committed during this wait; its delivery follows at once.
        const delivered = yield* Effect.raceFirst(
          Deferred.await(answer),
          grace.pipe(Effect.as(TIMED_OUT)),
        );
        if (!("timedOut" in delivered)) return yield* answered(delivered);
      }
      // The answer never arrived. A failed commit recorded nothing: close the
      // card so no later answer goes through; a recorded one stays.
      if (outcome === "failed" && beginClosingClaudeForm(request.id)) yield* closeCard;
      // Codex is told cancel; unless the answer is on record, no later Submit
      // may resolve the card, and the turn-end sweep closes it (1520 review).
      else if (outcome !== "committed") closeClaudeFormToLateAnswers(request.id);
      yield* deps.notice(`${nativeRequestId}:undelivered`, undeliveredAnswerNotice(serverName));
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

type CodexProtocolLogEvent = Parameters<
  NonNullable<CodexClient.CodexAppServerClientOptions["logger"]>
>[0];

const ELICITATION_IDS_KEPT = 200;

/**
 * Notes each decoded `mcpServer/elicitation/request`, and in the response to
 * one replaces each answer with `[REDACTED]`, keeping which fields were answered.
 */
export function redactElicitationAnswer(
  event: CodexProtocolLogEvent,
  elicitationIds: Set<string>,
): CodexProtocolLogEvent {
  const payload: unknown = event.payload;
  if (event.stage !== "decoded" || typeof payload !== "object" || payload === null) return event;
  const message = payload as Record<string, unknown>;
  const id = message["id"];
  if (typeof id !== "string" && typeof id !== "number") return event;
  // `1` and `"1"` are different requests.
  const key = `${typeof id}:${id}`;
  if (event.direction === "incoming") {
    if (message["method"] === "mcpServer/elicitation/request") {
      elicitationIds.add(key);
      if (elicitationIds.size > ELICITATION_IDS_KEPT)
        elicitationIds.delete(elicitationIds.values().next().value as string);
    }
    return event;
  }
  // Only a response answers it: an outgoing request may reuse the number.
  if ("method" in message || !elicitationIds.has(key)) return event;
  elicitationIds.delete(key);
  const result = message["result"];
  if (typeof result !== "object" || result === null || !("content" in result)) return event;
  const content: unknown = (result as Record<string, unknown>)["content"];
  const redacted =
    typeof content === "object" && content !== null && !Array.isArray(content)
      ? Object.fromEntries(Object.keys(content).map((field) => [field, "[REDACTED]"]))
      : "[REDACTED]";
  return { ...event, payload: { ...message, result: { ...result, content: redacted } } };
}
