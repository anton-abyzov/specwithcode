import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import {
  TEST_FILE_PATTERN,
  isClockCall,
  maxOccurrencesSchema,
  occurrenceCounter,
} from "../testSignal.ts";
import { getPropertyName, unwrapExpression } from "../utils.ts";

const COMPARISONS = new Set(["<", ">", "<=", ">="]);
const ORDER_MATCHERS = new Set([
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "isBelow",
  "isAbove",
  "isAtMost",
  "isAtLeast",
]);

/**
 * Reports a test that measures elapsed wall-clock time: one clock reading
 * subtracted from or compared with another. Timing varies with machine load, so
 * such a test fails at random. Assert on events and counts instead.
 */
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow wall-clock deltas and comparisons in tests; assert on events and counts.",
    },
    schema: maxOccurrencesSchema,
    defaultOptions: [{ maxOccurrences: 0 }],
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) return {};
    const pastBaseline = occurrenceCounter(context.options);
    // Variables that hold a clock reading, or a reading plus or minus an offset.
    const clockNames = new Set<string>();

    const isClockValue = (node: unknown): boolean => {
      const expression = Option.getOrUndefined(unwrapExpression(node));
      if (!expression) return false;
      if (isClockCall(expression)) return true;
      if (expression.type === "Identifier") return clockNames.has(expression.name);
      if (
        expression.type === "CallExpression" &&
        expression.callee.type === "Identifier" &&
        (expression.callee.name === "Number" || expression.callee.name === "BigInt")
      ) {
        return isClockValue(expression.arguments[0]);
      }
      if (
        expression.type === "BinaryExpression" &&
        (expression.operator === "+" || expression.operator === "-")
      ) {
        return isClockValue(expression.left) || isClockValue(expression.right);
      }
      return false;
    };

    const remember = (id: unknown, value: unknown) => {
      const target = Option.getOrUndefined(unwrapExpression(id));
      if (target?.type === "Identifier" && isClockValue(value)) clockNames.add(target.name);
    };

    const report = (node: ESTree.Node) => {
      if (!pastBaseline()) return;
      context.report({
        node,
        message:
          "Do not measure wall-clock time in a test. Assert on events and counts, or move a TestClock (docs/internals/testing.md).",
      });
    };

    return {
      VariableDeclarator(node) {
        remember(node.id, node.init);
      },
      AssignmentExpression(node) {
        if (node.operator === "=") remember(node.left, node.right);
      },
      BinaryExpression(node) {
        const measures = node.operator === "-" || COMPARISONS.has(node.operator);
        if (measures && isClockValue(node.left) && isClockValue(node.right)) report(node);
      },
      CallExpression(node) {
        // expect(Date.now()).toBeGreaterThanOrEqual(start) and assert.isAtLeast(...)
        const callee = Option.getOrUndefined(unwrapExpression(node.callee));
        if (callee?.type !== "MemberExpression") return;
        const matcher = Option.getOrUndefined(getPropertyName(callee.property));
        if (matcher === undefined || !ORDER_MATCHERS.has(matcher)) return;
        let subject: unknown;
        let other: unknown;
        const object = Option.getOrUndefined(unwrapExpression(callee.object));
        if (object?.type === "CallExpression" && node.arguments.length === 1) {
          subject = object.arguments[0];
          other = node.arguments[0];
        } else {
          [subject, other] = node.arguments;
        }
        if (isClockValue(subject) && isClockValue(other)) report(node);
      },
    };
  },
});
