import { defineRule, type ESTree } from "@oxlint/plugins";

import {
  TEST_FILE_PATTERN,
  enclosingLoop,
  isClockCall,
  maxOccurrencesSchema,
  memberPath,
  newWaitScan,
  occurrenceCounter,
  realTimeWait,
  recordTimerImport,
  waitsOnCondition,
} from "../testSignal.ts";

const YIELD_CALLS = new Set(["Effect.yieldNow", "setImmediate", "process.nextTick"]);

/** True when the expression reads the wall clock anywhere (`Date.now() < deadline`). */
const readsClock = (node: unknown): boolean => {
  if (typeof node !== "object" || node === null) return false;
  if (isClockCall(node)) return true;
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value) ? value.some(readsClock) : readsClock(value)) return true;
  }
  return false;
};

/**
 * Reports a loop that polls: it sleeps or yields between checks, or runs until a
 * wall-clock deadline. Await the event, `Deferred` or `Queue` instead.
 */
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow polling loops in tests; await the event, Deferred or Queue, or drain the worker.",
    },
    schema: maxOccurrencesSchema,
    defaultOptions: [{ maxOccurrences: 0 }],
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) return {};
    const scan = newWaitScan(context.sourceCode.text);
    const pastBaseline = occurrenceCounter(context.options);
    const reported = new Set<ESTree.Node>();

    const report = (loop: ESTree.Node, why: string) => {
      if (reported.has(loop)) return;
      reported.add(loop);
      if (!pastBaseline()) return;
      context.report({
        node: loop,
        message: `Do not poll in a test (${why}). Await the event, Deferred or Queue, or drain the effect worker (docs/internals/testing.md).`,
      });
    };

    const checkCondition = (loop: ESTree.Node, test: unknown) => {
      if (test && readsClock(test)) report(loop, "the loop runs until a wall-clock deadline");
    };

    return {
      ImportDeclaration(node) {
        recordTimerImport(scan, node);
      },
      WhileStatement(node) {
        checkCondition(node, node.test);
      },
      DoWhileStatement(node) {
        checkCondition(node, node.test);
      },
      ForStatement(node) {
        checkCondition(node, node.test);
      },
      CallExpression(node) {
        const path = memberPath(node.callee)?.join(".");
        const sleeps = realTimeWait(scan, node) !== undefined;
        const yields = path !== undefined && YIELD_CALLS.has(path);
        if (!sleeps && !yields) return;
        const loop = enclosingLoop(node);
        // A sleep in any loop is a wait; a bare tick only when the loop waits on a condition.
        if (loop && (sleeps || waitsOnCondition(loop))) {
          report(loop, "the loop sleeps or yields between checks");
        }
      },
    };
  },
});
