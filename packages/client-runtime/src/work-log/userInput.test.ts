import { describe, expect, it } from "vite-plus/test";
import {
  ApprovalRequestId,
  type UserInputAttachmentAnswerPayload,
} from "@specweave-studio/contracts";
import { getQuestionAnswerPreview, getQuestionTextPreview } from "./userInput.ts";

function answer(
  overrides: Partial<UserInputAttachmentAnswerPayload> = {},
): UserInputAttachmentAnswerPayload {
  return {
    requestId: ApprovalRequestId.make("request-1"),
    questionTextById: { scope: "Which repository?" },
    answers: { scope: "Use the private repository" },
    attachmentsByQuestionId: {},
    ...overrides,
  };
}

describe("getQuestionTextPreview", () => {
  it("joins the question texts", () => {
    expect(
      getQuestionTextPreview(
        answer({ questionTextById: { scope: "Which repository?", name: "What name?" } }),
      ),
    ).toBe("Which repository? · What name?");
  });

  it("normalizes whitespace and skips blank texts", () => {
    expect(
      getQuestionTextPreview(
        answer({ questionTextById: { scope: "Which\nrepository?", x: "  " } }),
      ),
    ).toBe("Which repository?");
  });
});

describe("getQuestionAnswerPreview", () => {
  it("names chosen options by the labels pressed when the questions are known (1883)", () => {
    const chosen = answer({ answers: { projects: ["p-1", "p-2"], note: "my own words" } });
    expect(getQuestionAnswerPreview(chosen)).toBe("p-1, p-2 · my own words");
    expect(
      getQuestionAnswerPreview(chosen, [
        {
          id: "projects",
          multiSelect: true,
          options: [
            { label: "Alpha", value: "p-1" },
            { label: "Beta (Recommended)", value: "p-2" },
          ],
        },
      ]),
    ).toBe("Alpha, Beta · my own words");
  });
});
