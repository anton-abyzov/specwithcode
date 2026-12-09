import { RuntimeRequestId, ThreadId, TurnItemId } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { DecisionCard, formatDecisionTime, type AnsweredQuestionItem } from "./DecisionCard";

const at = DateTime.makeUnsafe("2026-10-10T18:35:00.000Z");

function item(answer: Partial<AnsweredQuestionItem["questionAnswer"]>): AnsweredQuestionItem {
  return {
    id: TurnItemId.make("turn-item:ask"),
    threadId: ThreadId.make("thread-1"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    type: "user_input_request",
    requestId: RuntimeRequestId.make("ask-user:1"),
    responseMode: "message",
    questions: [
      {
        id: "q1",
        header: "Disk",
        question: "Clear regenerable caches on the M4 to free disk space?",
        options: [
          { label: "Clear caches", description: "Frees space", recommended: true },
          { label: "Leave as is", description: "Nothing changes" },
        ],
      },
    ],
    questionAnswer: {
      requestId: "ask-user:1",
      answers: { q1: "Clear caches" },
      attachmentsByQuestionId: {},
      ...answer,
    },
  } as AnsweredQuestionItem;
}

describe("DecisionCard", () => {
  it("rests as one line: a check, the choice and that the agent has it", () => {
    const markup = renderToStaticMarkup(<DecisionCard item={item({})} />);
    expect(markup).toContain("Decision");
    expect(markup).toMatch(/data-decision-summary[^>]*>Clear caches</);
    expect(markup).toContain("Sent to the agent");
    expect(markup).toContain('dateTime="2026-10-10T18:35:00.000Z"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain("Clear regenerable caches on the M4 to free disk space?");
  });

  it("says a reply typed in chat was answered there", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard item={item({ answers: { q1: "Use this layout" }, answeredInChat: true })} />,
    );
    expect(markup).toContain("Answered in chat");
    expect(markup).not.toContain("Sent to the agent");
  });

  it("counts several answered questions and lists every choice", () => {
    const two = item({ answers: { q1: "Clear caches", q2: "Weekly" } });
    const markup = renderToStaticMarkup(
      <DecisionCard
        item={{
          ...two,
          questions: [
            ...two.questions,
            {
              id: "q2",
              header: "Schedule",
              question: "How often?",
              options: [
                { label: "Daily", description: "" },
                { label: "Weekly", description: "" },
              ],
            },
          ],
        }}
      />,
    );
    expect(markup).toContain(" · 2 answered");
    expect(markup).toMatch(/data-decision-summary[^>]*>Clear caches, Weekly</);
  });

  it("shows the question, the lettered choice and who chose when expanded", () => {
    const markup = renderToStaticMarkup(<DecisionCard item={item({})} defaultExpanded />);
    expect(markup).toContain("Clear regenerable caches on the M4 to free disk space?");
    expect(markup).toMatch(/>A<\/span>/);
    expect(markup).toContain("You chose");
  });

  it("names an agent answer and a typed reply", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard
        item={item({ answers: { q1: "Only Xcode caches" }, answeredByThreadId: "thread-2" })}
        defaultExpanded
      />,
    );
    expect(markup).toContain("Only Xcode caches");
    expect(markup).toContain("An agent replied");
    expect(markup).toContain("Answered by an agent");
  });
});

describe("DecisionCard recommendation", () => {
  it("marks a choice that followed the recommendation", () => {
    const markup = renderToStaticMarkup(<DecisionCard item={item({})} defaultExpanded />);
    expect(markup).toMatch(/data-decision-recommended[^>]*>Recommended</);
    expect(markup).not.toContain("data-decision-recommendation");
    expect(markup).not.toContain("data-decision-differs");
  });

  it("names the recommended option under a choice that went against it", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard item={item({ answers: { q1: "Leave as is" } })} defaultExpanded />,
    );
    expect(markup).toMatch(/data-decision-recommendation[^>]*>Recommended: A, Clear caches</);
    expect(markup).not.toContain("data-decision-recommended=");
  });

  it("shows another option against the recommendation even when closed", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard item={item({ answers: { q1: "Leave as is" } })} />,
    );
    expect(markup).toMatch(/data-decision-differs[^>]*>Not the recommended choice</);
  });

  it("names the recommendation beside a typed reply without calling it a disagreement", () => {
    const typed = item({ answers: { q1: "Clear caches, but keep Xcode" } });
    expect(renderToStaticMarkup(<DecisionCard item={typed} />)).not.toContain(
      "data-decision-differs",
    );
    expect(renderToStaticMarkup(<DecisionCard item={typed} defaultExpanded />)).toMatch(
      /data-decision-recommendation[^>]*>Recommended: A, Clear caches</,
    );
  });

  it("adds nothing when the question had no recommendation", () => {
    const plain = item({ answers: { q1: "Leave as is" } });
    const markup = renderToStaticMarkup(
      <DecisionCard
        item={{
          ...plain,
          questions: plain.questions.map((question) => ({
            ...question,
            options: question.options.map(({ recommended: _recommended, ...option }) => option),
          })),
        }}
        defaultExpanded
      />,
    );
    expect(markup).not.toContain("data-decision-recommend");
    expect(markup).not.toContain("data-decision-differs");
  });
});

describe("DecisionCard asker", () => {
  it("names who asked, so the question never reads as the person's", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard item={item({})} askedBy="Coordinator" defaultExpanded />,
    );
    expect(markup).toContain('aria-label="Decision on a question from Coordinator"');
    expect(markup).toMatch(/data-decision-asker[^>]*>Coordinator asked</);
    expect(markup).toContain("You chose");
  });

  it("stays plain when the asker is not known", () => {
    const markup = renderToStaticMarkup(<DecisionCard item={item({})} defaultExpanded />);
    expect(markup).toContain('aria-label="Decision"');
    expect(markup).not.toContain("data-decision-asker");
  });
});

describe("formatDecisionTime", () => {
  const now = new Date(2026, 9, 15, 12, 0);
  it("uses the time today, the weekday this week and the date before", () => {
    expect(formatDecisionTime(new Date(2026, 9, 15, 9, 5), now)).toMatch(/9:05/);
    expect(formatDecisionTime(new Date(2026, 9, 10, 9, 5), now)).toMatch(/Sat/);
    expect(formatDecisionTime(new Date(2026, 9, 1, 9, 5), now)).toMatch(/Oct/);
  });
});
