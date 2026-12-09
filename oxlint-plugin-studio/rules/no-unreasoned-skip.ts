import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import {
  TEST_FILE_PATTERN,
  TEST_FUNCTIONS,
  maxOccurrencesSchema,
  memberPath,
  occurrenceCounter,
} from "../testSignal.ts";
import { getPropertyName } from "../utils.ts";

const SKIPS = new Set(["skip", "todo", "only"]);
// `// quarantine: #1234 why`, `// quarantine: 1744 why` or `// quarantine: https://... why`.
const QUARANTINE_PATTERN = /^\s*quarantine:\s*(?:#\d+|\d{4,}|https?:\/\/\S+)\s+\S/u;
const TITLE_TYPES = new Set(["Literal", "TemplateLiteral"]);

/** The statement or declaration that holds the node, whose line the quarantine comment sits above. */
const statementOf = (node: ESTree.Node): ESTree.Node => {
  let current: ESTree.Node = node;
  while (
    current.parent &&
    !current.type.endsWith("Statement") &&
    current.type !== "VariableDeclaration"
  ) {
    current = current.parent;
  }
  return current;
};

/**
 * `it.skip`, `describe.todo` and friends need a `// quarantine: <issue> <why>` line
 * above them; `.only` is never committed. A skip that depends on a condition
 * (`it.skipIf(...)`, `cond ? it.skip : it`, Playwright's `test.skip(cond, why)` or
 * `ctx.skip()`) needs no comment.
 */
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require a quarantine line above skipped and todo tests, and disallow .only in tests.",
    },
    schema: maxOccurrencesSchema,
    defaultOptions: [{ maxOccurrences: 0 }],
  },
  create(context) {
    if (!TEST_FILE_PATTERN.test(context.filename)) return {};
    const { sourceCode } = context;
    const pastBaseline = occurrenceCounter(context.options);

    const quarantined = (node: ESTree.Node) => {
      const line = statementOf(node).loc.start.line;
      return sourceCode
        .getAllComments()
        .some(
          (comment) => comment.loc.end.line === line - 1 && QUARANTINE_PATTERN.test(comment.value),
        );
    };

    return {
      MemberExpression(node) {
        const name = Option.getOrUndefined(getPropertyName(node.property));
        if (name === undefined || !SKIPS.has(name) || node.computed) return;
        const root = memberPath(node.object)?.[0];
        if (root === undefined || !TEST_FUNCTIONS.has(root)) return;

        if (name !== "only") {
          if (node.parent?.type === "ConditionalExpression" && node.parent.test !== node) return;
          const call = node.parent?.type === "CallExpression" && node.parent.callee === node;
          if (call) {
            const first = node.parent.arguments[0];
            // Playwright's test.skip() / test.skip(condition, reason) inside a test body.
            if (first === undefined || !TITLE_TYPES.has(first.type)) return;
            if (first.type === "Literal" && typeof first.value !== "string") return;
          }
          if (quarantined(node)) return;
        }
        if (!pastBaseline()) return;
        context.report({
          node,
          message:
            name === "only"
              ? "Do not commit .only; it silently skips every other test in the file."
              : `Put \`// quarantine: <issue> <why>\` on the line above this .${name}, or delete or fix the test (docs/internals/testing.md).`,
        });
      },
    };
  },
});
