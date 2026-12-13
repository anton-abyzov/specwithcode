import { describe, expect, it } from "vite-plus/test";

import {
  formatClaudeResumeCompactionQuestion,
  isClaudeResumeCompactionQuestion,
} from "./claudeCompaction.ts";

describe("claude resume compaction copy", () => {
  // The matcher must recognize every question the formatter can produce.
  // This is the drift guard: rewording one side fails here.
  it.each([
    { ageMinutes: 145, estimatedTokens: 275_123 },
    { ageMinutes: 59, estimatedTokens: 1_234_567 },
  ])("matches its own formatted question (%o)", (input) => {
    const question = formatClaudeResumeCompactionQuestion(input);
    expect(isClaudeResumeCompactionQuestion(question)).toBe(true);
  });

  it("does not match unrelated questions", () => {
    expect(
      isClaudeResumeCompactionQuestion("The build cache is large. Compact it before continuing?"),
    ).toBe(false);
  });
});
