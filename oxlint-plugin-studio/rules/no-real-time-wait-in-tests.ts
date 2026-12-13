import { defineRule } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  maxOccurrencesSchema,
  newWaitScan,
  occurrenceCounter,
  realTimeWait,
  recordTimerImport,
} from "../testSignal.ts";

/**
 * Reports a test that waits for real time to pass. A test waits for the event,
 * `Deferred` or drained worker that marks the milestone, or moves a fake clock.
 */
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow sleeps in tests; await the event or Deferred, drain the worker, or move a TestClock.",
    },
    schema: maxOccurrencesSchema,
    defaultOptions: [{ maxOccurrences: 0 }],
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) return {};
    const scan = newWaitScan(context.sourceCode.text);
    const pastBaseline = occurrenceCounter(context.options);

    return {
      ImportDeclaration(node) {
        recordTimerImport(scan, node);
      },
      CallExpression(node) {
        const wait = realTimeWait(scan, node);
        if (wait === undefined || !pastBaseline()) return;
        context.report({
          node: node.callee,
          message: `Do not wait on ${wait} in a test. Await the event or Deferred, drain the effect worker, or move a TestClock or fake timers (docs/internals/testing.md).`,
        });
      },
    };
  },
});
