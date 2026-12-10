import { RuntimeRequestId } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import type { PendingUserInput } from "../../session-logic";

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("request-1"),
  responseCapability: "live" as const,
  createdAt: "2026-08-15T00:00:00.000Z",
  questions: [
    {
      id: "question-1",
      header: "Approach",
      question: "Which approach should the migration take?",
      options: [
        { label: "Incremental", description: "Move one module at a time" },
        { label: "Big bang", description: "Move everything in one release" },
      ],
      multiSelect: false,
    },
  ],
  dismissible: true,
};

function renderPanel(pendingUserInput: PendingUserInput = prompt) {
  return renderToStaticMarkup(
    <ComposerPendingUserInputPanel
      pendingUserInputs={[pendingUserInput]}
      respondingRequestIds={[]}
      answers={{}}
      questionIndex={0}
      onToggleOption={() => {}}
      onAdvance={() => {}}
      onDismiss={() => {}}
    />,
  );
}

describe("ComposerPendingUserInputPanel", () => {
  it("shows an approval's consequences and reason below its question, and how many wait", () => {
    const approval = (id: string): PendingUserInput => ({
      ...prompt,
      requestId: RuntimeRequestId.make(id),
      dismissible: false,
      questions: [
        {
          id: "approval",
          header: "Approval",
          question:
            'Delete the project "140 provider verification grok" and its 1 thread?\n\nThis cannot be undone.\n\nReason: Leftover test project.',
          options: [{ label: "Approve", description: "SpecWithCode makes the change." }],
          multiSelect: false,
          allowCustomAnswer: false,
        },
      ],
    });
    const markup = renderToStaticMarkup(
      <ComposerPendingUserInputPanel
        pendingUserInputs={[approval("a"), approval("b"), approval("c")]}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={() => {}}
        onAdvance={() => {}}
        onDismiss={() => {}}
      />,
    );
    expect(markup).toContain('data-pending-user-input-waiting="2"');
    expect(markup).toContain("2 more requests are waiting");
    const details = markup.match(/<div[^>]*data-question-details[^>]*>([\s\S]*?)<\/div>/)?.[1];
    expect(details).toContain("This cannot be undone.");
    expect(details).toContain("Reason: Leftover test project.");
    expect(markup).toContain(
      'aria-label="Delete the project &quot;140 provider verification grok&quot; and its 1 thread?"',
    );
  });

  it("offers dismiss only for async questions", () => {
    expect(renderPanel()).toContain("data-pending-user-input-dismiss");
    expect(renderPanel({ ...prompt, dismissible: false })).not.toContain(
      "data-pending-user-input-dismiss",
    );
  });
});

describe("ComposerPendingUserInputPanel multi-select step", () => {
  const multi: PendingUserInput = {
    ...prompt,
    questions: [
      { ...prompt.questions[0]!, id: "q1", multiSelect: true },
      { ...prompt.questions[0]!, id: "q2", header: "Rollout", multiSelect: true },
    ],
  };
  const render = (props: {
    pendingUserInput?: PendingUserInput;
    answers?: Record<string, { selectedOptionValues?: string[] }>;
    questionIndex?: number;
    withPrevious?: boolean;
  }) =>
    renderToStaticMarkup(
      <ComposerPendingUserInputPanel
        pendingUserInputs={[props.pendingUserInput ?? multi]}
        respondingRequestIds={[]}
        answers={props.answers ?? {}}
        questionIndex={props.questionIndex ?? 0}
        onToggleOption={() => {}}
        onAdvance={() => {}}
        onPrevious={props.withPrevious === false ? undefined : () => {}}
        onDismiss={() => {}}
        onReplyInChat={() => {}}
      />,
    );
  const nextButton = (markup: string) =>
    markup.match(/<button[^>]*data-question-step-next="[^"]*"[^>]*>/)?.[0];

  it("puts a disabled Next beside the choices until one is picked", () => {
    const markup = render({});
    expect(markup).toContain("data-question-step");
    expect(markup).toContain("None selected yet");
    expect(nextButton(markup)).toContain('data-question-step-next="next"');
    expect(nextButton(markup)).toContain(`disabled=""`);
    expect(markup).not.toContain("data-question-step-back");
    // Reply in chat moves into the footer instead of a second line.
    expect(markup.match(/data-question-reply-in-chat/g)).toHaveLength(1);
  });

  it("offers Back and Submit answers on the last question", () => {
    const markup = render({
      questionIndex: 1,
      answers: {
        q1: { selectedOptionValues: ["Incremental"] },
        q2: { selectedOptionValues: ["Big bang"] },
      },
    });
    expect(markup).toContain("data-question-step-back");
    expect(nextButton(markup)).toContain('data-question-step-next="submit"');
    expect(nextButton(markup)).not.toContain(`disabled=""`);
    expect(markup).toContain("Submit answers");
  });
});

describe("ComposerPendingUserInputPanel machine (1427 AC-07)", () => {
  it("names another machine beside the asker, in its colour", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingUserInputPanel
        pendingUserInputs={[prompt]}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={() => {}}
        onAdvance={() => {}}
        onDismiss={() => {}}
        askedBy="Release notes"
        machine={{ name: "M5", color: "teal" } as const}
      />,
    );
    expect(markup).toContain("Release notes asks");
    expect(markup).toMatch(
      /data-action-machine-tag[^>]*>on <span[^>]*data-machine-color="teal"[^>]*>M5</,
    );
  });
});
