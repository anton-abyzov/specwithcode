import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("studio/no-real-time-wait-in-tests", {
  filename: "fixture.test.ts",
});

describe("studio/no-real-time-wait-in-tests", () => {
  rule.invalid(
    "reports a setTimeout promise",
    `await new Promise((resolve) => setTimeout(resolve, 50));`,
  );

  rule.invalid(
    "reports setTimeout from node:timers/promises under another name",
    `
      import { setTimeout as wait } from "node:timers/promises";
      await wait(20);
    `,
  );

  rule.invalid(
    "reports Effect.sleep in a file that never moves a TestClock",
    `
      import * as Effect from "effect/Effect";
      export const settle = Effect.sleep("10 millis");
    `,
  );

  rule.invalid("reports waitForTimeout", `await page.waitForTimeout(500);`);

  rule.valid(
    "allows Effect.sleep where the file moves a TestClock",
    `
      import * as Effect from "effect/Effect";
      import * as TestClock from "effect/testing/TestClock";
      export const run = Effect.gen(function* () {
        yield* Effect.forkChild(Effect.sleep("1 minute"));
        yield* TestClock.adjust("1 minute");
      });
    `,
  );

  rule.valid(
    "allows a timer that only rejects, as a watchdog around an awaited event",
    `
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no exit")), 5000);
        child.once("exit", () => { clearTimeout(timer); resolve(undefined); });
      });
    `,
  );

  rule.valid(
    "allows timers under fake timers",
    `
      vi.useFakeTimers();
      const done = new Promise((resolve) => setTimeout(resolve, 50));
      await vi.advanceTimersByTimeAsync(50);
      await done;
    `,
  );
});

const baseline = createOxlintRuleHarness("studio/no-real-time-wait-in-tests", {
  filename: "fixture.test.ts",
  ruleOptions: [{ maxOccurrences: 1 }],
});

describe("studio/no-real-time-wait-in-tests baseline", () => {
  baseline.valid("allows hits up to the file's baseline", `await sleep(5);`);
  baseline.invalid("reports a hit beyond the file's baseline", `await sleep(5);\nawait sleep(5);`);
});
