import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import {
  FUNCTION_TYPES,
  TEST_FILE_PATTERN,
  TEST_FUNCTIONS,
  maxOccurrencesSchema,
  memberPath,
  occurrenceCounter,
} from "../testSignal.ts";
import { getPropertyName, unwrapExpression } from "../utils.ts";

const OPTION_KEYS = new Set(["timeout", "retry"]);
const CONFIG_KEYS = new Set(["testTimeout", "hookTimeout", "retry"]);

const objectKeys = (node: unknown): ReadonlyArray<string> => {
  const expression = Option.getOrUndefined(unwrapExpression(node));
  if (expression?.type !== "ObjectExpression") return [];
  return expression.properties.flatMap((property) =>
    property.type === "Property" ? Option.toArray(getPropertyName(property.key)) : [],
  );
};

const isFunction = (node: unknown) => {
  const expression = Option.getOrUndefined(unwrapExpression(node));
  return expression !== undefined && FUNCTION_TYPES.has(expression.type);
};

/**
 * Reports a test that sets its own timeout or retries. The project timeout is the
 * ceiling, and a flaky test is fixed or deleted, not retried.
 */
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow per-test timeouts and retries; fix the wait or delete the test instead.",
    },
    schema: maxOccurrencesSchema,
    defaultOptions: [{ maxOccurrences: 0 }],
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) return {};
    const pastBaseline = occurrenceCounter(context.options);

    const report = (node: ESTree.Node, what: string) => {
      if (!pastBaseline()) return;
      context.report({
        node,
        message: `Do not give a test ${what}. The project timeout is the ceiling; fix the wait or delete the test (docs/internals/testing.md).`,
      });
    };

    return {
      CallExpression(node) {
        const path = memberPath(node.callee);
        if (!path) return;
        if (path.join(".") === "vi.setConfig") {
          if (objectKeys(node.arguments[0]).some((key) => CONFIG_KEYS.has(key))) {
            report(node, "a timeout or retry through vi.setConfig");
          }
          return;
        }
        if (!TEST_FUNCTIONS.has(path[0] ?? "")) return;
        const fnIndex = node.arguments.findIndex(isFunction);
        if (fnIndex <= 0) return;

        const options = node.arguments.flatMap(objectKeys).filter((key) => OPTION_KEYS.has(key));
        if (options.length > 0) {
          report(node, `a ${options.join(" or ")} option`);
          return;
        }
        const trailing = node.arguments[fnIndex + 1];
        if (trailing !== undefined && trailing.type !== "ObjectExpression") {
          report(node, "a timeout argument");
        }
      },
    };
  },
});
