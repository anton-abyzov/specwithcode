import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("studio/no-test-timeout-or-retry", {
  filename: "fixture.test.ts",
});

describe("studio/no-test-timeout-or-retry", () => {
  rule.invalid("reports a timeout argument", `it("copies", async () => {}, 30_000);`);

  rule.invalid(
    "reports a timeout after an it.each body",
    `it.each([1, 2])("copies %s", async () => {}, 30_000);`,
  );

  rule.invalid(
    "reports a retry option before the body",
    `it.effect("copies", { retry: 2 }, () => undefined);`,
  );

  rule.invalid(
    "reports a timeout option on a describe",
    `describe("copies", { timeout: 60_000 }, () => {});`,
  );

  rule.invalid("reports a timeout set through vi.setConfig", `vi.setConfig({ testTimeout: 1 });`);

  rule.valid(
    "allows tests without timeouts and other options",
    `
      it("copies", async () => {});
      it("copies", async () => {}, { fails: true });
      await vi.waitFor(() => expect(done).toBe(true), { timeout: 1_000 });
    `,
  );
});
