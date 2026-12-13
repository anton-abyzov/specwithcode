import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import type { OrchestrationV2TurnItem } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { CheckIcon, ChevronDownIcon, CircleCheckIcon, PencilLineIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { cardAnswerLine } from "./cardAnswerLine";
import { deriveDecision } from "./questionCard.logic";

type AnsweredQuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }> & {
  readonly questionAnswer: NonNullable<
    Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>["questionAnswer"]
  >;
};

const weekdayFormatter = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const monthDayFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Today: the time. This week: the weekday. Older: the month and day. */
export function formatDecisionTime(date: Date, now: Date = new Date()): string {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDay) / 86_400_000);
  if (dayDiff <= 0) return timeFormatter.format(date);
  if (dayDiff < 7) return weekdayFormatter.format(date);
  return monthDayFormatter.format(date);
}

/**
 * The record of an answered question. It rests as one line, a check, how many
 * questions were answered and what was chosen, so a finished decision stops
 * taking space in the thread; a click shows each question and its choice.
 */
export function DecisionCard(props: {
  readonly item: AnsweredQuestionItem;
  readonly renderText?: ((text: string) => ReactNode) | undefined;
  readonly defaultExpanded?: boolean | undefined;
  /** Who asked: the coordinator, or the thread's title. */
  readonly askedBy?: string | undefined;
  /**
   * Who answered, from the card's `answeredBy` with this window's names
   * (1550 AC-09). Left out, it is read from the record alone; null shows none.
   */
  readonly answerLine?: string | null | undefined;
}) {
  const tx = useTx();
  const { item } = props;
  const decision = useMemo(
    () => deriveDecision(item.questions, item.questionAnswer),
    [item.questionAnswer, item.questions],
  );
  const answeredAt = item.completedAt ?? item.updatedAt;
  const answeredDate = new Date(DateTime.toEpochMillis(answeredAt));
  // The answer carries it, and since 1550 T-10 the item too (a dismissal has no answer).
  const answeredBy = item.questionAnswer.answeredBy ?? item.answeredBy;
  const answerLine =
    props.answerLine !== undefined
      ? props.answerLine
      : cardAnswerLine(tx, answeredBy, { accepted: true });
  // The machine's own record wins over the client-set thread marker (1550).
  const byAgent =
    answeredBy === undefined
      ? item.questionAnswer.answeredByThreadId !== undefined
      : answeredBy.presence === "code";
  const chooser = byAgent ? "An agent" : "You";
  const when = formatDecisionTime(answeredDate);
  const renderText = props.renderText ?? ((text: string) => text);
  const chosen = decision.flatMap((question) => question.choices.map((choice) => choice.label));
  // A choice that went against the asker's recommendation shows even when closed (1746).
  const differed = decision.some((question) => question.recommendation.status === "differed");

  return (
    <Collapsible defaultOpen={props.defaultExpanded ?? false}>
      <section
        data-decision-card={item.requestId}
        aria-label={props.askedBy ? `Decision on a question from ${props.askedBy}` : tx("Decision")}
        className="rounded-xl border border-border/80 bg-card/40"
      >
        <CollapsibleTrigger
          data-decision-toggle
          className="group/decision flex w-full min-w-0 items-center gap-2 rounded-xl px-4 py-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-primary/30"
        >
          <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
          {/* A narrow panel puts the choices on a second line under the status. */}
          <span className="@container min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-x-2 gap-y-0.5 @max-[26rem]:flex-wrap">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                {renderRich(tx("Decision{value}"), {
                  value:
                    decision.length > 1 ? (
                      <span className="@max-[26rem]:hidden">
                        {tx(" · {count} answered", { count: decision.length })}
                      </span>
                    ) : null,
                })}
              </span>
              {/* The choices and the mark move together to the second line when narrow. */}
              <span className="flex min-w-0 flex-1 items-baseline gap-2 group-data-panel-open/decision:invisible @max-[26rem]:order-last @max-[26rem]:basis-full @max-[26rem]:group-data-panel-open/decision:hidden">
                <span
                  data-decision-summary
                  className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
                >
                  {chosen.join(", ")}
                </span>
                {differed ? (
                  <span
                    data-decision-differs=""
                    className="shrink-0 rounded px-1.5 py-px text-3xs font-medium bg-info/12 text-info-foreground"
                  >
                    {tx("Not the recommended choice")}
                  </span>
                ) : null}
              </span>
              <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                {answerLine !== null ? (
                  <span data-card-answer-line="">{answerLine}</span>
                ) : byAgent ? (
                  tx("Answered by an agent")
                ) : item.questionAnswer.answeredInChat ? (
                  tx("Answered in chat")
                ) : (
                  tx("Sent to the agent")
                )}{" "}
                · <time dateTime={answeredDate.toISOString()}>{when}</time>
              </span>
            </span>
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open/decision:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="space-y-2.5 px-4 pb-3">
            {props.askedBy ? (
              <p data-decision-asker className="text-xs text-muted-foreground">
                {`${props.askedBy} asked`}
              </p>
            ) : null}
            {decision.map((question) => (
              <div key={question.id} className="min-w-0">
                {question.question ? (
                  <div className="text-sm text-foreground">{renderText(question.question)}</div>
                ) : null}
                <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  {question.choices.map((choice) => (
                    <span
                      key={`${choice.letter ?? "text"}:${choice.label}`}
                      className="flex min-w-0 items-center gap-2"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-xs font-medium",
                          choice.letter === null
                            ? "bg-muted text-muted-foreground"
                            : "bg-success/14 text-success-foreground",
                        )}
                      >
                        {choice.letter === null ? (
                          <PencilLineIcon className="size-3" />
                        ) : (
                          <>
                            <CheckIcon className="size-3" />
                            {choice.letter}
                          </>
                        )}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 text-sm text-foreground",
                          choice.letter === null ? "whitespace-pre-wrap" : "font-semibold",
                        )}
                      >
                        {choice.label}
                      </span>
                      {choice.recommended && question.recommendation.status === "followed" ? (
                        <span
                          data-decision-recommended=""
                          className="shrink-0 rounded px-1.5 py-px text-3xs font-medium bg-info/12 text-info-foreground"
                        >
                          {tx("Recommended")}
                        </span>
                      ) : null}
                    </span>
                  ))}
                  <span className="text-xs text-muted-foreground">
                    {chooser}{" "}
                    {question.choices.length > 0 &&
                    question.choices.every((choice) => choice.letter === null)
                      ? tx("replied")
                      : tx("chose")}
                  </span>
                </div>
                {question.recommendation.status === "differed" ||
                question.recommendation.status === "typed" ? (
                  <p
                    data-decision-recommendation=""
                    className="mt-1 min-w-0 text-xs text-muted-foreground"
                  >
                    {tx("Recommended: {value}", {
                      value: question.recommendation.recommended
                        .map((option) => `${option.letter}, ${option.label}`)
                        .join(" · "),
                    })}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </CollapsiblePanel>
      </section>
    </Collapsible>
  );
}

export type { AnsweredQuestionItem };
