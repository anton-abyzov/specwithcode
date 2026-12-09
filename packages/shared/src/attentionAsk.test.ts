import { describe, expect, it } from "vite-plus/test";
import { blockerAsk, pendingQuestionPrompt } from "./attentionAsk.ts";

// Shapes of the Blockers parts and cards that sat under Needs you on November 18, 2026.
describe("blockerAsk", () => {
  it("keeps the question and drops the option list", () => {
    expect(
      blockerAsk(
        "Do you accept this plan? The options are:\n\n1. **Accept as proposed (recommended).** Both phases go ahead.\n2. **Review first.**",
      ),
    ).toBe("Do you accept this plan?");
  });
});

describe("pendingQuestionPrompt", () => {
  it("names the header and its options", () => {
    expect(
      pendingQuestionPrompt([
        {
          header: "Release",
          question: "The checks passed. Ship now, or wait for the review?",
          options: [{ label: "Ship now" }, { label: "Wait for review" }],
        },
      ]),
    ).toBe("Release: Ship now or Wait for review");
  });
});
