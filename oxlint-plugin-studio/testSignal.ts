import type { ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, unwrapExpression } from "./utils.ts";

/** Shared pieces of the rules that keep tests waiting on events, not on time. */

export const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

/** Identifiers that declare a test or a group of tests. */
export const TEST_FUNCTIONS = new Set(["describe", "it", "suite", "test"]);

export const FUNCTION_TYPES = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
]);

export const LOOP_TYPES = new Set([
  "WhileStatement",
  "DoWhileStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
]);

type Node = ESTree.Node;

/**
 * Files that broke a rule before it existed carry their count as `maxOccurrences`
 * (generated into the lint config from `test-signal-baseline.json`). Hits up to
 * that count stay quiet; every hit beyond it is reported.
 */
export const maxOccurrencesSchema = [
  {
    type: "object",
    properties: {
      maxOccurrences: {
        type: "integer",
        minimum: 0,
        description: "Baseline for this file: occurrences beyond this count are reported.",
      },
    },
    additionalProperties: false,
  },
] as const;

export const readMaxOccurrences = (options: ReadonlyArray<unknown>): number => {
  const [first] = options;
  return typeof first === "object" &&
    first !== null &&
    "maxOccurrences" in first &&
    typeof first.maxOccurrences === "number"
    ? first.maxOccurrences
    : 0;
};

/** Counts hits and says whether this one is past the file's baseline. */
export const occurrenceCounter = (options: ReadonlyArray<unknown>) => {
  const allowed = readMaxOccurrences(options);
  let seen = 0;
  return () => {
    seen++;
    return seen > allowed;
  };
};

const unwrap = (node: unknown): Node | undefined => Option.getOrUndefined(unwrapExpression(node));

/** `a.b.c` as ["a", "b", "c"]; calls in the chain (`it.each(x).skip`) are stepped through. */
export const memberPath = (node: unknown): ReadonlyArray<string> | undefined => {
  const expression = unwrap(node);
  if (!expression) return undefined;
  if (expression.type === "Identifier") return [expression.name];
  if (expression.type === "CallExpression") return memberPath(expression.callee);
  if (expression.type !== "MemberExpression" || expression.computed) return undefined;
  const object = memberPath(expression.object);
  const property = Option.getOrUndefined(getPropertyName(expression.property));
  return object && property !== undefined ? [...object, property] : undefined;
};

const pathIs = (node: unknown, ...names: ReadonlyArray<string>) => {
  const path = memberPath(node);
  return path !== undefined && path.length === names.length && path.every((p, i) => p === names[i]);
};

/** `Date.now()`, `performance.now()`, `process.hrtime()` and `process.hrtime.bigint()`. */
export const isClockCall = (node: unknown): boolean => {
  const expression = unwrap(node);
  if (!expression || expression.type !== "CallExpression") return false;
  return (
    pathIs(expression.callee, "Date", "now") ||
    pathIs(expression.callee, "performance", "now") ||
    pathIs(expression.callee, "globalThis", "performance", "now") ||
    pathIs(expression.callee, "process", "hrtime") ||
    pathIs(expression.callee, "process", "hrtime", "bigint")
  );
};

/** True when the function is the executor of `new Promise(...)`. */
const isPromiseExecutor = (fn: Node): boolean => {
  const parent = fn.parent;
  return (
    parent?.type === "NewExpression" &&
    parent.callee.type === "Identifier" &&
    parent.callee.name === "Promise" &&
    parent.arguments[0] === fn
  );
};

const nearestFunction = (node: Node): Node | undefined => {
  let current = node.parent;
  while (current && !FUNCTION_TYPES.has(current.type)) current = current.parent;
  return current;
};

export interface WaitScan {
  /** Local names bound to `setTimeout` from `node:timers/promises`. */
  readonly promiseTimers: Set<string>;
  /** Whether the file uses fake timers or the Effect `TestClock`. */
  fakeTimers: boolean;
  testClock: boolean;
}

export const newWaitScan = (sourceText: string): WaitScan => ({
  promiseTimers: new Set(),
  fakeTimers: /\buseFakeTimers\b/u.test(sourceText),
  testClock: /\bTestClock\b/u.test(sourceText),
});

/** Records `import { setTimeout as sleep } from "node:timers/promises"` and friends. */
export const recordTimerImport = (scan: WaitScan, node: ESTree.ImportDeclaration) => {
  const source = node.source.value;
  if (source !== "node:timers/promises" && source !== "timers/promises") return;
  for (const specifier of node.specifiers) {
    if (specifier.type === "ImportSpecifier") {
      const imported = Option.getOrUndefined(getPropertyName(specifier.imported));
      if (imported === "setTimeout") scan.promiseTimers.add(specifier.local.name);
    } else {
      // Namespace or default import: `Timers.setTimeout(ms)`.
      scan.promiseTimers.add(`${specifier.local.name}.setTimeout`);
    }
  }
};

/**
 * Names the real-time wait a call makes, if it makes one: a timer wrapped in a promise,
 * `node:timers/promises`, a `sleep`/`delay` helper, Playwright's `waitForTimeout`, or
 * `Effect.sleep` in a file that never moves a `TestClock`.
 */
export const realTimeWait = (scan: WaitScan, node: ESTree.CallExpression): string | undefined => {
  const path = memberPath(node.callee);
  if (!path) return undefined;
  const name = path.join(".");
  const last = path[path.length - 1];

  if (scan.promiseTimers.has(name)) return `${name}() from node:timers/promises`;
  if (last === "waitForTimeout") return "waitForTimeout()";
  if ((name === "sleep" || name === "delay") && node.arguments.length > 0) return `${name}()`;
  if ((name === "Effect.sleep" || name === "Effect.delay") && !scan.testClock) {
    return `${name}() on the real clock`;
  }
  if (
    (name === "setTimeout" || name === "globalThis.setTimeout" || name === "window.setTimeout") &&
    !scan.fakeTimers
  ) {
    const fn = nearestFunction(node);
    if (fn && isPromiseExecutor(fn)) return "a setTimeout() promise";
  }
  return undefined;
};

/** Walks up from a node to the loop it runs in, crossing only promise executors and timer callbacks. */
export const enclosingLoop = (node: Node): Node | undefined => {
  let current = node.parent;
  while (current) {
    if (LOOP_TYPES.has(current.type)) return current;
    if (FUNCTION_TYPES.has(current.type)) {
      const parent = current.parent;
      const crossesInline =
        isPromiseExecutor(current) ||
        (parent?.type === "CallExpression" &&
          parent.callee.type === "Identifier" &&
          parent.callee.name === "setTimeout");
      if (!crossesInline) return undefined;
    }
    current = current.parent;
  }
  return undefined;
};
