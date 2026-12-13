import type { ThreadIncrementReview } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { reviewSummary } from "./ThreadPlanReview";

const policy = { family: "openai", model: "gpt-6.1-sol", depth: "deep", required: true };
const sol = {
  model: "gpt-6.1-sol",
  family: "openai",
  head: "3f9a2c1d00",
  verdict: "ship" as const,
  at: "2026-11-13T21:00:00Z",
  reportPath: "/inc/reports/reviews/review-gpt-6.1-sol-1.md",
};

describe("ThreadPlanReview", () => {
  it("flags a same-family review and the required family still missing", () => {
    const summary = reviewSummary({
      policy,
      latest: {
        ...sol,
        model: "claude-sonnet-5-5",
        family: "claude",
        head: "4444444",
        verdict: "ship",
      },
      authorFamily: "claude",
      policySatisfied: false,
    } as ThreadIncrementReview);
    expect(summary?.latest?.sameFamily).toBe(true);
    expect(summary?.missing).toBe("openai");
  });
});
