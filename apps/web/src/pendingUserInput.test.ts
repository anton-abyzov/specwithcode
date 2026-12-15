import { describe, expect, it } from "vite-plus/test";

import {
  buildPendingUserInputAnswers,
  carryDisplacedCustomAnswerIntoPrompt,
  derivePendingUserInputProgress,
  findFirstUnansweredPendingUserInputQuestionIndex,
  openingSelectedOptionValues,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "./pendingUserInput";

const singleSelectQuestion = {
  id: "scope",
  header: "Scope",
  question: "What should the plan target first?",
  options: [
    {
      label: "Orchestration-first",
      description: "Focus on orchestration first",
    },
  ],
  multiSelect: false,
} as const;

const multiSelectQuestion = {
  id: "areas",
  header: "Areas",
  question: "Which areas should this change cover?",
  options: [
    {
      label: "Server",
      description: "Server",
    },
    {
      label: "Web",
      description: "Web",
    },
  ],
  multiSelect: true,
} as const;

const nativeChoiceQuestion = {
  id: "result",
  header: "Result",
  question: "Which result should be used?",
  options: [
    { value: " first\t", label: "Result", description: "First result" },
    { value: "second", label: "Result", description: "Second result" },
  ],
  allowCustomAnswer: false,
  multiSelect: false,
} as const;

describe("resolvePendingUserInputAnswer", () => {
  it("prefers a custom answer over selected options", () => {
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        selectedOptionValues: ["Orchestration-first"],
        customAnswer: "Keep the existing envelope for one release",
      }),
    ).toBe("Keep the existing envelope for one release");
  });

  it("falls back to the selected option for single-select questions", () => {
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        selectedOptionValues: ["Orchestration-first"],
      }),
    ).toBe("Orchestration-first");
  });

  it("returns all selected labels for multi-select questions", () => {
    expect(
      resolvePendingUserInputAnswer(multiSelectQuestion, {
        selectedOptionValues: ["Server", "Web"],
      }),
    ).toEqual(["Server", "Web"]);
  });

  it("clears the preset selection when a custom answer is entered", () => {
    expect(
      setPendingUserInputCustomAnswer(
        {
          selectedOptionValues: ["Server", "Web"],
        },
        "doesn't matter",
      ),
    ).toEqual({
      customAnswer: "doesn't matter",
    });
  });

  it("does not replace a required choice with a custom answer", () => {
    expect(
      resolvePendingUserInputAnswer(nativeChoiceQuestion, {
        selectedOptionValues: ["second"],
        customAnswer: "Use another result",
      }),
    ).toBe("second");
  });

  it("does not submit labels or unknown values when an option has a value", () => {
    expect(
      resolvePendingUserInputAnswer(nativeChoiceQuestion, {
        selectedOptionValues: ["Result", "unknown"],
      }),
    ).toBeNull();
  });
});

describe("togglePendingUserInputOptionSelection", () => {
  it("toggles options for multi-select questions", () => {
    expect(togglePendingUserInputOptionSelection(multiSelectQuestion, undefined, "Server")).toEqual(
      {
        customAnswer: "",
        selectedOptionValues: ["Server"],
      },
    );

    expect(
      togglePendingUserInputOptionSelection(
        multiSelectQuestion,
        {
          selectedOptionValues: ["Server", "Web"],
        },
        "Server",
      ),
    ).toEqual({
      customAnswer: "",
      selectedOptionValues: ["Web"],
    });
  });

  it("selects and removes options with the same label independently", () => {
    const question = { ...nativeChoiceQuestion, multiSelect: true };
    const firstSelected = togglePendingUserInputOptionSelection(question, undefined, " first\t");
    const bothSelected = togglePendingUserInputOptionSelection(question, firstSelected, "second");

    expect(buildPendingUserInputAnswers([question], { result: bothSelected })).toEqual({
      result: [" first\t", "second"],
    });

    const secondSelected = togglePendingUserInputOptionSelection(
      question,
      bothSelected,
      " first\t",
    );
    expect(buildPendingUserInputAnswers([question], { result: secondSelected })).toEqual({
      result: ["second"],
    });
  });
});

describe("buildPendingUserInputAnswers", () => {
  it("returns a canonical answer map for complete prompts", () => {
    expect(
      buildPendingUserInputAnswers(
        [
          singleSelectQuestion,
          {
            id: "compat",
            header: "Compat",
            question: "How strict should compatibility be?",
            options: [
              {
                label: "Keep current envelope",
                description: "Preserve current wire format",
              },
            ],
            multiSelect: false,
          },
        ],
        {
          scope: {
            selectedOptionValues: ["Orchestration-first"],
          },
          compat: {
            customAnswer: "Keep the current envelope for one release window",
          },
        },
      ),
    ).toEqual({
      scope: "Orchestration-first",
      compat: "Keep the current envelope for one release window",
    });
  });

  it("returns arrays for answered multi-select prompts", () => {
    expect(
      buildPendingUserInputAnswers([multiSelectQuestion], {
        areas: {
          selectedOptionValues: ["Server", "Web"],
        },
      }),
    ).toEqual({
      areas: ["Server", "Web"],
    });
  });

  it("returns null when any question is unanswered", () => {
    expect(buildPendingUserInputAnswers([singleSelectQuestion], {})).toBeNull();
  });

  it.each([" first\t", ""])("preserves the exact selected option value %j", (value) => {
    const question = {
      ...nativeChoiceQuestion,
      options: [{ ...nativeChoiceQuestion.options[0], value }, nativeChoiceQuestion.options[1]],
    };
    const draft = togglePendingUserInputOptionSelection(question, undefined, value);

    expect(buildPendingUserInputAnswers([question], { result: draft })).toEqual({ result: value });
    expect(derivePendingUserInputProgress([question], { result: draft }, 0)).toMatchObject({
      selectedOptionValues: [value],
      answeredQuestionCount: 1,
      canAdvance: true,
      isComplete: true,
    });
  });
});

describe("pending user input question progress", () => {
  const questions = [
    singleSelectQuestion,
    {
      id: "compat",
      header: "Compat",
      question: "How strict should compatibility be?",
      options: [
        {
          label: "Keep current envelope",
          description: "Preserve current wire format",
        },
      ],
      multiSelect: false,
    },
  ] as const;

  it("finds the first unanswered question", () => {
    expect(
      findFirstUnansweredPendingUserInputQuestionIndex(questions, {
        scope: {
          selectedOptionValues: ["Orchestration-first"],
        },
      }),
    ).toBe(1);
  });

  it("returns the last question index when all answers are complete", () => {
    expect(
      findFirstUnansweredPendingUserInputQuestionIndex(questions, {
        scope: {
          selectedOptionValues: ["Orchestration-first"],
        },
        compat: {
          customAnswer: "Keep it for one release window",
        },
      }),
    ).toBe(1);
  });

  it("derives the active question and advancement state", () => {
    expect(
      derivePendingUserInputProgress(
        questions,
        {
          scope: {
            selectedOptionValues: ["Orchestration-first"],
          },
        },
        0,
      ),
    ).toMatchObject({
      questionIndex: 0,
      activeQuestion: questions[0],
      selectedOptionValues: ["Orchestration-first"],
      customAnswer: "",
      resolvedAnswer: "Orchestration-first",
      answeredQuestionCount: 1,
      isLastQuestion: false,
      isComplete: false,
      canAdvance: true,
    });
  });

  it("requires an option when custom answers are disabled", () => {
    const drafts = { result: { customAnswer: "Use another result" } };

    expect(buildPendingUserInputAnswers([nativeChoiceQuestion], drafts)).toBeNull();
    expect(derivePendingUserInputProgress([nativeChoiceQuestion], drafts, 0)).toMatchObject({
      customAnswer: "",
      usingCustomAnswer: false,
      resolvedAnswer: null,
      answeredQuestionCount: 0,
      canAdvance: false,
      isComplete: false,
    });
  });
});

it("accepts attachment-only answers after every upload finishes", () => {
  const questions = [
    { id: "spec", header: "Spec", question: "Provide a spec", options: [], multiSelect: false },
  ];
  expect(buildPendingUserInputAnswers(questions, { spec: { attachmentCount: 1 } })).toEqual({
    spec: "",
  });
  expect(
    buildPendingUserInputAnswers(questions, {
      spec: { attachmentCount: 1, attachmentsBlocked: true },
    }),
  ).toBeNull();
  expect(
    buildPendingUserInputAnswers([{ ...questions[0]!, allowCustomAnswer: false }], {
      spec: { attachmentCount: 1 },
    }),
  ).toBeNull();
});

describe("carryDisplacedCustomAnswerIntoPrompt", () => {
  it("keeps the thread draft when nothing was typed into the answer", () => {
    expect(carryDisplacedCustomAnswerIntoPrompt("draft", undefined)).toBe("draft");
    expect(carryDisplacedCustomAnswerIntoPrompt("draft", "   ")).toBe("draft");
  });

  it("moves the typed answer into an empty thread draft", () => {
    expect(carryDisplacedCustomAnswerIntoPrompt("", "also rename the flag ")).toBe(
      "also rename the flag",
    );
  });

  it("appends the typed answer after an existing thread draft", () => {
    expect(carryDisplacedCustomAnswerIntoPrompt("first half\n", "second half")).toBe(
      "first half\n\nsecond half",
    );
  });
});

describe("recommended multi-select seeding (1687)", () => {
  const seededQuestion = {
    id: "projects",
    header: "Projects",
    question: "Which projects may Persi reach?",
    options: [
      { value: "a", label: "Alpha", description: "Reachable.", recommended: true },
      { value: "b", label: "Beta", description: "Stays off." },
    ],
    allowCustomAnswer: false,
    required: false,
    multiSelect: true,
  } as const;

  it("opens with the recommended options ticked and resolvable", () => {
    expect(resolvePendingUserInputAnswer(seededQuestion, undefined)).toEqual(["a"]);
    const progress = derivePendingUserInputProgress([seededQuestion], {}, 0);
    expect(progress.selectedOptionValues).toEqual(["a"]);
    expect(progress.canAdvance).toBe(true);
  });

  it("unticks a seeded option on its first toggle", () => {
    expect(togglePendingUserInputOptionSelection(seededQuestion, undefined, "a")).toEqual({
      customAnswer: "",
    });
    expect(togglePendingUserInputOptionSelection(seededQuestion, undefined, "b")).toEqual({
      customAnswer: "",
      selectedOptionValues: ["a", "b"],
    });
  });

  it("lets an optional multi-select be answered with nothing ticked, and does not resurrect the seed", () => {
    const untickedAll = togglePendingUserInputOptionSelection(seededQuestion, undefined, "a");
    expect(resolvePendingUserInputAnswer(seededQuestion, untickedAll)).toEqual([]);
    expect(buildPendingUserInputAnswers([seededQuestion], { projects: untickedAll })).toEqual({
      projects: [],
    });
  });

  it("still requires an answer when the multi-select is not optional", () => {
    expect(resolvePendingUserInputAnswer(multiSelectQuestion, { customAnswer: "" })).toBeNull();
  });
});

describe("a click selects the option that was clicked (1883)", () => {
  // The card from the report: two recommended options on an ordinary
  // multi-select. Nothing shows ticked, so the first click must tick A.
  const nudges = {
    id: "nudges",
    header: "Nudges",
    question: "Which nudges should go out?",
    options: [
      { label: "Akhilesh and Dario", description: "Post the Datadog draft", recommended: true },
      { label: "Fabijan", description: "Post the Core Ops Daily draft", recommended: true },
      { label: "Send nothing", description: "No messages today" },
    ],
    multiSelect: true,
  } as const;
  // What a host shows for a question nobody touched: attachment state only.
  const shownUntouched = { attachmentCount: 0, attachmentsBlocked: false };

  it("opens an ordinary multi-select with nothing ticked, whatever is recommended", () => {
    expect(openingSelectedOptionValues(nudges)).toEqual([]);
    for (const draft of [undefined, {}, shownUntouched]) {
      const progress = derivePendingUserInputProgress([nudges], { nudges: draft as never }, 0);
      expect(progress.selectedOptionValues).toEqual([]);
      expect(progress.canAdvance).toBe(false);
      expect(resolvePendingUserInputAnswer(nudges, draft)).toBeNull();
    }
  });

  it("ticks A, and only A, on the first click of A", () => {
    for (const draft of [undefined, {}, shownUntouched]) {
      expect(togglePendingUserInputOptionSelection(nudges, draft, "Akhilesh and Dario")).toEqual({
        customAnswer: "",
        selectedOptionValues: ["Akhilesh and Dario"],
      });
    }
  });

  it("changes exactly the clicked option from what the card showed, for every option and draft", () => {
    const optional = { ...nudges, required: false } as const;
    const drafts = [
      undefined,
      {},
      shownUntouched,
      { attachmentCount: 1 },
      { customAnswer: "" },
      { customAnswer: "", selectedOptionValues: ["Fabijan"] },
      { customAnswer: "", selectedOptionValues: ["Fabijan", "Send nothing"] },
    ];
    for (const question of [nudges, optional]) {
      for (const draft of drafts) {
        const shown = derivePendingUserInputProgress(
          [question],
          { nudges: draft as never },
          0,
        ).selectedOptionValues;
        for (const option of question.options) {
          const after =
            togglePendingUserInputOptionSelection(question, draft, option.label)
              .selectedOptionValues ?? [];
          const expected = shown.includes(option.label)
            ? shown.filter((value) => value !== option.label)
            : [...shown, option.label];
          expect(after).toEqual(expected);
        }
      }
    }
  });

  it("shows an optional multi-select's opening ticks through a host's wrapper too", () => {
    const optional = { ...nudges, required: false } as const;
    expect(openingSelectedOptionValues(optional)).toEqual(["Akhilesh and Dario", "Fabijan"]);
    const progress = derivePendingUserInputProgress([optional], { nudges: shownUntouched }, 0);
    expect(progress.selectedOptionValues).toEqual(["Akhilesh and Dario", "Fabijan"]);
    // An attached file is an answer in progress: the opening ticks stand down.
    expect(
      derivePendingUserInputProgress([optional], { nudges: { attachmentCount: 1 } }, 0)
        .selectedOptionValues,
    ).toEqual([]);
  });

  it("never pre-selects a single-select's recommended option", () => {
    const single = { ...nudges, multiSelect: false, required: false } as const;
    expect(openingSelectedOptionValues(single)).toEqual([]);
    expect(resolvePendingUserInputAnswer(single, undefined)).toBeNull();
  });
});
