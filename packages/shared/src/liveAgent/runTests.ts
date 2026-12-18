/**
 * Plain requests to run tests in the editor in front, with no model call: "run the test", "run
 * the tests in this file", "run all tests". The scope says which of the editor's own test
 * commands runs: the test at the cursor, the tests of the current file, or every test. "Run the
 * tests" names no scope, so the routine asks.
 *
 * The whole request must match. A named test, a tool, a mode or anything after the request ("run
 * the tests and lint", "run the login test", "run npm test", "run the test in debug") is not
 * matched and goes where it went before.
 */
import { speedInstruction, withoutFillers } from "./instantCommands.ts";

/** Editors whose test commands the routine drives, lower case. */
export const TEST_HOST_BUNDLE_IDS: ReadonlySet<string> = new Set([
  "com.microsoft.vscode",
  "com.microsoft.vscodeinsiders",
  "com.vscodium",
]);

export function isTestHost(bundleId: string): boolean {
  return typeof bundleId === "string" && TEST_HOST_BUNDLE_IDS.has(bundleId.toLowerCase());
}

export type RunTestsScope = "cursor" | "file" | "all";

export interface RunTestsRequest {
  /** Null: the words name no scope, so the routine asks. */
  readonly scope: RunTestsScope | null;
}

const VERB = "(?:run|rerun|re-run|execute|start|launch|kick off)";
const TEST = "(?:unit )?test";
const TESTS = "(?:unit )?tests";

const SCOPES: ReadonlyArray<readonly [RegExp, RunTestsScope | null]> = [
  [
    new RegExp(
      `^${VERB} (?:(?:the|this|that) )?(?:current )?${TEST}(?: (?:at|under) (?:the|my) cursor| here)?$`,
    ),
    "cursor",
  ],
  [
    new RegExp(
      `^${VERB} (?:all (?:of )?)?(?:the )?${TESTS} (?:in|of) (?:this|the|the current) file$`,
    ),
    "file",
  ],
  [new RegExp(`^${VERB} (?:this|the) file's ${TESTS}$`), "file"],
  [new RegExp(`^${VERB} (?:this|the) ${TEST} file$`), "file"],
  [
    new RegExp(
      `^${VERB} (?:all (?:of )?(?:the )?${TESTS}|every ${TEST})(?: in (?:the|this) (?:project|workspace))?$`,
    ),
    "all",
  ],
  [new RegExp(`^${VERB} the (?:(?:whole|full|entire) (?:test )?suite|test suite)$`), "all"],
  [new RegExp(`^${VERB} (?:(?:the|my) )?${TESTS}$`), null],
];

/** "In VS Code" and the like name the app in front; "again" asks for the same run. */
const ENDING = / (?:again|in (?:vs ?code|visual studio code|code|the editor))$/;

/**
 * The request with fillers, courtesy and spoken endings off, lower case, or null when it cannot
 * be plain. The same cleanup as `plain()` in openRequests.ts, with this file's verbs.
 */
function plain(text: string): string | null {
  if (typeof text !== "string" || text.length > 300 || /[\r\n"“”;]/.test(text)) return null;
  const spoken = text
    .replace(/\s*(?:\.{2,}|…)\s*/g, " ")
    .replace(/(^|[\s,])(?:um+|uh+|erm|er|hmm+)(?=[\s,.!?]|$)[,.]?/gi, "$1")
    .replace(/[,.!?]?\s*\b(?:thanks|thank you)[.!]*\s*$/i, "")
    .replace(/,\s*(please|now|for me)\b/gi, " $1")
    .replace(/\b(the|my|our)\s*,\s*/gi, "$1 ")
    .replace(/(?<=^|[\s.])(\p{L})\.(?=\p{L}\.|\s|$)/gu, "$1")
    .replace(new RegExp(`[.!?]\\s+(?=${VERB}\\s)`, "gi"), " and ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,]+/, "")
    .replace(/^(?:(?:ok|okay|so|alright|all right|right|well|hey)[,]?\s+)+(?=\S)/i, "");
  const opened = withoutFillers(spoken);
  let s = (speedInstruction(spoken) ?? opened.text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(new RegExp(`^(${VERB}),\\s*`, "i"), "$1 ");
  if (s.includes(",")) return null;
  if (opened.text.includes("?") && !(opened.asked && /^[^?]*\?+[.!]*$/.test(opened.text)))
    return null;
  for (;;) {
    const next = s
      .replace(/[.!?]+$/, "")
      .replace(/^please\s+/i, "")
      .replace(/\s+(?:please|for me|now|thanks|thank you|right now|real quick)$/i, "")
      .trim();
    if (next === s) break;
    s = next;
  }
  return s ? s.toLowerCase().replace(/’/g, "'") : null;
}

/** The scope a plain request to run tests names, or null when the words are not one. */
export function parseRunTests(text: string): RunTestsRequest | null {
  let s = plain(text);
  if (!s) return null;
  for (let next = s.replace(ENDING, ""); next !== s; next = s.replace(ENDING, "")) s = next;
  for (const [pattern, scope] of SCOPES) if (pattern.test(s)) return { scope };
  return null;
}

const ANSWERS: ReadonlyArray<readonly [RegExp, RunTestsScope | "yes" | "no"]> = [
  [
    /^(?:(?:just|only) )?(?:(?:the )?tests )?(?:in )?(?:this|the|the current) file(?:'s tests)?(?: only)?$/,
    "file",
  ],
  [
    /^(?:all|all of them|all (?:of )?(?:the )?tests|every test|everything|the (?:whole|entire|full) (?:test )?(?:suite|project))$/,
    "all",
  ],
  [
    /^(?:(?:just|only) )?(?:(?:this|the|that) (?:test|one)|the one under (?:the|my) cursor)(?: only)?$/,
    "cursor",
  ],
  [/^(?:yes|yeah|yep|yes please|do it|go ahead|ok|okay|sure)$/, "yes"],
  [/^(?:no|nope|cancel|never mind|nevermind|don't|do not|no thanks)$/, "no"],
];

/**
 * The short answer to a scope question: a scope among `options`, "no", or null when the words
 * are not an answer. "Yes" picks the only option; with two options it says nothing. A new
 * request ("run all tests") is not an answer: the caller tries `parseRunTests` first.
 */
export function answerRunTests(
  text: string,
  options: readonly RunTestsScope[],
): RunTestsScope | "no" | null {
  if (typeof text !== "string" || text.length > 120 || /[\r\n]/.test(text)) return null;
  let s = withoutFillers(text.replace(/\s+/g, " ").trim()).text.toLowerCase().replace(/’/g, "'");
  for (;;) {
    const next = s
      .replace(/[.!?]+$/, "")
      .replace(/^(?:um+|uh+|er|hmm+|well|oh|please)[,]?\s+/, "")
      .replace(/,?\s+(?:please|thanks|thank you)$/, "")
      .trim();
    if (next === s) break;
    s = next;
  }
  // "Yes, the file" answers with the scope.
  const scoped = /^(?:yes|yeah|yep|ok|okay|sure)[,]?\s+(.+)$/.exec(s);
  const words = scoped && !/^please$/.test(scoped[1]!) ? scoped[1]! : s;
  for (const [pattern, answer] of ANSWERS) {
    if (!pattern.test(words)) continue;
    if (answer === "no") return "no";
    if (answer === "yes") return options.length === 1 ? options[0]! : null;
    return options.includes(answer) ? answer : null;
  }
  return null;
}
