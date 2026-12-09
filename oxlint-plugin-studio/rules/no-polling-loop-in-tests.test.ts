import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("studio/no-polling-loop-in-tests", {
  filename: "fixture.test.ts",
});

describe("studio/no-polling-loop-in-tests", () => {
  rule.invalid(
    "reports a loop that sleeps between checks",
    `
      while (!ready()) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    `,
  );

  rule.invalid(
    "reports an Effect loop that yields until a projection changes",
    `
      import * as Effect from "effect/Effect";
      export const wait = Effect.gen(function* () {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          if (yield* done) return;
          yield* Effect.yieldNow;
          yield* Effect.yieldNow();
        }
      });
    `,
  );

  rule.invalid(
    "reports a loop bounded by a wall-clock deadline",
    `
      const deadline = Date.now() + 1_000;
      while (Date.now() < deadline) check();
    `,
  );

  rule.valid(
    "allows a fixed-count loop that lets queued work run between steps",
    `
      for (let index = 0; index < 3; index += 1) {
        client.write(request(index));
        await new Promise((resolve) => setImmediate(resolve));
      }
    `,
  );

  rule.valid(
    "allows a loop that awaits events",
    `
      for (const event of expected) {
        expect(await queue.take()).toEqual(event);
      }
    `,
  );
});
