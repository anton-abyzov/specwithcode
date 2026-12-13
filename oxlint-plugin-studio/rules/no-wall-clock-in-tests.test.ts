import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("studio/no-wall-clock-in-tests", {
  filename: "fixture.test.ts",
});

describe("studio/no-wall-clock-in-tests", () => {
  rule.invalid(
    "reports an elapsed-time assertion",
    `
      const started = performance.now();
      run();
      expect(performance.now() - started).toBeLessThan(500);
    `,
  );

  rule.invalid(
    "reports a wall-clock deadline",
    `
      const deadline = Date.now() + 5_000;
      if (Date.now() > deadline) throw new Error("late");
    `,
  );

  rule.invalid(
    "reports an ordering matcher between two clock readings",
    `
      const before = Date.now();
      expect(Date.now()).toBeGreaterThanOrEqual(before);
    `,
  );

  rule.valid(
    "allows a clock reading used as fixture data",
    `
      const now = Date.now();
      const row = { createdAt: now, expiresAt: now - 60_000 };
      expect(row.expiresAt).toBeLessThan(row.createdAt);
    `,
  );
});
