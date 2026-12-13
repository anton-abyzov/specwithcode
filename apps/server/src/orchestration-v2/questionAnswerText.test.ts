import { describe, expect, it } from "vite-plus/test";

import {
  questionAnswerLabels,
  questionAnswerMessageText,
  questionAnswerProviderText,
  questionAnswerRecommendationLines,
  questionAnswerRequestId,
} from "./questionAnswerText.ts";

describe("question answer text", () => {
  it("numbers headers two questions share", () => {
    expect(
      questionAnswerLabels([{ header: "Question" }, { header: "Scope" }, { header: "Question" }]),
    ).toEqual(["Question 1", "Scope", "Question 3"]);
    expect(questionAnswerLabels([{ header: "  " }])).toEqual(["Question"]);
  });

  it("keeps a single answer as written and labels a card's several answers", () => {
    expect(questionAnswerMessageText([{ label: "Layout", answer: "Tall", files: [] }], 1)).toBe(
      "Tall",
    );
    // An optional second question left unanswered still labels the first.
    expect(questionAnswerMessageText([{ label: "Layout", answer: "Tall", files: [] }], 2)).toBe(
      "Layout: Tall",
    );
    expect(
      questionAnswerMessageText(
        [
          { label: "Layout", answer: "", files: [{ name: "a.png" }, { name: "b.png" }] },
          { label: "Notes", answer: "line one\nline two", files: [] },
        ],
        2,
      ),
    ).toBe("Layout: a.png, b.png\n\nNotes:\nline one\nline two");
  });

  it("puts the agent's questions before the answer only for the provider", () => {
    expect(
      questionAnswerProviderText([{ header: "Binding", question: "Which repository?" }], ""),
    ).toBe(
      "The user answered the question you asked with ask_user.\nYou asked: Binding: Which repository?\nTheir answer:\n(The answer is in the attached files.)",
    );
  });

  it("tells the agent whether the answer followed its recommendation", () => {
    const binding = {
      id: "q1",
      header: "Binding",
      options: [
        { label: "Umbrella", description: "x", recommended: true },
        { label: "App", description: "y" },
      ],
    };
    expect(questionAnswerRecommendationLines([binding], { q1: "Umbrella" })).toEqual([
      "You recommended: A, Umbrella. They chose your recommendation.",
    ]);
    expect(questionAnswerRecommendationLines([binding], { q1: "App" })).toEqual([
      "You recommended: A, Umbrella. Their answer differs from your recommendation.",
    ]);
    const plain = {
      id: "q2",
      header: "Scope",
      options: [
        { label: "All (Recommended)", description: "z" },
        { label: "Some", description: "w" },
      ],
    };
    expect(
      questionAnswerRecommendationLines([binding, plain], { q1: "App", q2: "All (Recommended)" }),
    ).toEqual([
      "Binding: You recommended: A, Umbrella. Their answer differs from your recommendation.",
      "Scope: You recommended: A, All. They chose your recommendation.",
    ]);
    expect(
      questionAnswerRecommendationLines(
        [{ ...binding, options: [{ label: "Umbrella", description: "x" }] }],
        { q1: "Umbrella" },
      ),
    ).toEqual([]);
    expect(questionAnswerRecommendationLines([binding], undefined)).toEqual([]);
    // Typed words may accept or qualify it, so they are never called a disagreement.
    expect(
      questionAnswerRecommendationLines([binding], { q1: "Umbrella, but only for docs" }),
    ).toEqual([
      "You recommended: A, Umbrella. They answered in their own words; read them against it.",
    ]);
    expect(
      questionAnswerProviderText([{ header: "Binding", question: "Which repository?" }], "App", [
        "You recommended: A, Umbrella. Their answer differs from your recommendation.",
      ]),
    ).toBe(
      "The user answered the question you asked with ask_user.\nYou asked: Binding: Which repository?\nTheir answer:\nApp\n\nYou recommended: A, Umbrella. Their answer differs from your recommendation.",
    );
  });

  it("reads the request id only from an answer's message id", () => {
    expect(questionAnswerRequestId("async-answer:ask-user:t:k")).toBe("ask-user:t:k");
    expect(questionAnswerRequestId("async-answer:")).toBeNull();
    expect(questionAnswerRequestId("message:1")).toBeNull();
  });
});
