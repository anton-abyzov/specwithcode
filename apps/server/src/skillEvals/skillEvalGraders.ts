/**
 * Graders for skill evals (AC-07). Pure functions, no I/O.
 *
 * Two graders exist and no others: `exact` and `structured`. There is no
 * "contains", "includes", "regex" or other substring grader on purpose: a
 * substring check passes on answers that merely mention the expected text.
 *
 * Exact-match normalisation (`normaliseAnswer`), applied to both the answer
 * and the expected text:
 * 1. Unicode NFC, so composed and decomposed accents compare equal.
 * 2. Line endings become `\n`.
 * 3. Every run of whitespace (spaces, tabs, newlines) becomes one space.
 * 4. Leading and trailing whitespace is removed.
 * 5. Case is kept (case-sensitive) unless `caseSensitive: false` is passed,
 *    which lower-cases both sides with `toLocaleLowerCase("und")`.
 */
import type {
  SkillEvalCase,
  SkillEvalFieldCheck,
  SkillEvalScalar,
} from "@specweave-studio/contracts";

export interface SkillEvalExactOptions {
  /** Default true. */
  readonly caseSensitive?: boolean;
}

export interface SkillEvalGrade {
  readonly pass: boolean;
  /** A short reason, never the model's answer. At most 300 characters. */
  readonly detail: string;
}

const DETAIL_MAX = 300;

const clip = (text: string): string =>
  text.length <= DETAIL_MAX ? text : `${text.slice(0, DETAIL_MAX - 3)}...`;

export function normaliseAnswer(text: string, options: SkillEvalExactOptions = {}): string {
  const collapsed = text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\s+/gu, " ").trim();
  return options.caseSensitive === false ? collapsed.toLocaleLowerCase("und") : collapsed;
}

export function gradeExact(
  answer: string,
  expected: string,
  options: SkillEvalExactOptions = {},
): SkillEvalGrade {
  const pass = normaliseAnswer(answer, options) === normaliseAnswer(expected, options);
  return {
    pass,
    detail: pass
      ? "Exact match after normalising."
      : "The answer does not match the expected text.",
  };
}

// ---------------------------------------------------------------------------
// Structured grader
// ---------------------------------------------------------------------------

const FENCE = /```[ \t]*([A-Za-z0-9_-]*)[^\n]*\n([\s\S]*?)```/g;

const tryParse = (text: string): { readonly ok: true; readonly value: unknown } | undefined => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return undefined;
  }
};

/** The first balanced `{...}` or `[...]` span that parses, scanning left to right. */
const firstBalancedJson = (
  text: string,
): { readonly ok: true; readonly value: unknown } | undefined => {
  for (let start = 0; start < text.length; start += 1) {
    const open = text[start];
    if (open !== "{" && open !== "[") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "{" || char === "[") depth += 1;
      else if (char === "}" || char === "]") {
        depth -= 1;
        if (depth === 0) {
          const parsed = tryParse(text.slice(start, index + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }
  return undefined;
};

/**
 * Extracts one JSON value from a model answer. Order: a fenced block tagged
 * `json`, then any fenced block, then the whole answer, then the first
 * balanced object or array in the text. Returns undefined when none parses.
 */
export function extractJson(
  answer: string,
): { readonly ok: true; readonly value: unknown } | undefined {
  const fences = [...answer.matchAll(FENCE)];
  const tagged = fences.filter((match) => (match[1] ?? "").toLowerCase() === "json");
  for (const match of [...tagged, ...fences.filter((m) => !tagged.includes(m))]) {
    const parsed = tryParse(match[2] ?? "");
    if (parsed) return parsed;
  }
  return tryParse(answer) ?? firstBalancedJson(answer);
}

type PathSegment = string | number;

/** Parses `a.b[0].c` into `["a", "b", 0, "c"]`. Returns undefined for a malformed path. */
export function parseFieldPath(path: string): ReadonlyArray<PathSegment> | undefined {
  const segments: PathSegment[] = [];
  const pattern = /([^.[\]]+)|\[(\d+)\]/gy;
  let position = 0;
  let expectKey = true;
  while (position < path.length) {
    if (path[position] === "." && !expectKey) {
      position += 1;
      expectKey = true;
      continue;
    }
    pattern.lastIndex = position;
    const match = pattern.exec(path);
    if (!match) return undefined;
    if (match[2] !== undefined) segments.push(Number(match[2]));
    else segments.push(match[1] as string);
    position = pattern.lastIndex;
    expectKey = false;
  }
  return segments.length > 0 && !expectKey ? segments : undefined;
}

export function readFieldPath(
  value: unknown,
  path: string,
): { readonly found: true; readonly value: unknown } | { readonly found: false } {
  const segments = parseFieldPath(path);
  if (!segments) return { found: false };
  let current: unknown = value;
  for (const segment of segments) {
    if (typeof segment === "number") {
      if (!Array.isArray(current) || segment >= current.length) return { found: false };
      current = current[segment];
    } else {
      if (current === null || typeof current !== "object" || Array.isArray(current)) {
        return { found: false };
      }
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return { found: false };
      current = (current as Record<string, unknown>)[segment];
    }
  }
  return { found: true, value: current };
}

const scalarEquals = (actual: unknown, expected: SkillEvalScalar): boolean =>
  typeof expected === "string" && typeof actual === "string"
    ? actual.normalize("NFC") === expected.normalize("NFC")
    : actual === expected;

/** Every check must hold. Values compare strictly: `1` does not equal `"1"`. */
export function gradeStructured(
  answer: string,
  checks: ReadonlyArray<SkillEvalFieldCheck>,
): SkillEvalGrade {
  if (checks.length === 0) {
    return { pass: false, detail: "A structured grader needs at least one field check." };
  }
  const extracted = extractJson(answer);
  if (!extracted) return { pass: false, detail: "No JSON found in the answer." };
  const failed: string[] = [];
  for (const check of checks) {
    const read = readFieldPath(extracted.value, check.path);
    if (!read.found) failed.push(`${check.path} is missing`);
    else if (!scalarEquals(read.value, check.equals)) failed.push(`${check.path} differs`);
  }
  if (failed.length === 0) {
    return { pass: true, detail: `All ${checks.length} field checks hold.` };
  }
  return {
    pass: false,
    detail: clip(`${failed.length} of ${checks.length} field checks fail: ${failed.join(", ")}.`),
  };
}

export function gradeCase(
  evalCase: Pick<SkillEvalCase, "grader" | "expected" | "checks">,
  answer: string,
  options: SkillEvalExactOptions = {},
): SkillEvalGrade {
  return evalCase.grader === "structured"
    ? gradeStructured(answer, evalCase.checks)
    : gradeExact(answer, evalCase.expected, options);
}

// ---------------------------------------------------------------------------
// Grader validation
// ---------------------------------------------------------------------------

export type SkillEvalGraderProblemKind =
  | "substring_grader"
  | "unknown_grader"
  | "empty_expected"
  | "no_field_checks"
  | "bad_field_path";

export interface SkillEvalGraderProblem {
  readonly caseId: string;
  readonly kind: SkillEvalGraderProblemKind;
  readonly detail: string;
}

/** Grader names that would match on a substring. None of them exists; a case that asks for one is refused. */
const SUBSTRING_GRADERS = new Set([
  "contains",
  "includes",
  "substring",
  "regex",
  "regexp",
  "match",
  "matches",
  "fuzzy",
  "starts-with",
  "startswith",
  "ends-with",
  "endswith",
]);

export interface SkillEvalGraderInput {
  readonly id: string;
  /** Typed loosely: input may come from a hand-edited `evals.json`. */
  readonly grader: string;
  readonly expected: string;
  readonly checks: ReadonlyArray<{ readonly path: string }>;
}

/**
 * Refuses substring-style graders, an exact case whose expected answer has no
 * non-space character, and a structured case with no field check or a
 * malformed path. An empty list means the grader settings are acceptable.
 */
export function validateGraders(
  cases: ReadonlyArray<SkillEvalGraderInput>,
): ReadonlyArray<SkillEvalGraderProblem> {
  const problems: SkillEvalGraderProblem[] = [];
  for (const evalCase of cases) {
    const grader = evalCase.grader.trim().toLowerCase();
    if (SUBSTRING_GRADERS.has(grader)) {
      problems.push({
        caseId: evalCase.id,
        kind: "substring_grader",
        detail: `Case ${evalCase.id} asks for a "${grader}" check. Substring checks are not allowed. Use exact or structured.`,
      });
      continue;
    }
    if (grader !== "exact" && grader !== "structured") {
      problems.push({
        caseId: evalCase.id,
        kind: "unknown_grader",
        detail: clip(`Case ${evalCase.id} uses an unknown grader. Use exact or structured.`),
      });
      continue;
    }
    if (grader === "exact" && evalCase.expected.trim().length === 0) {
      problems.push({
        caseId: evalCase.id,
        kind: "empty_expected",
        detail: `Case ${evalCase.id} has an empty expected answer. An empty answer matches too easily.`,
      });
    }
    if (grader === "structured") {
      if (evalCase.checks.length === 0) {
        problems.push({
          caseId: evalCase.id,
          kind: "no_field_checks",
          detail: `Case ${evalCase.id} uses the structured grader with no field check.`,
        });
      }
      for (const check of evalCase.checks) {
        if (!parseFieldPath(check.path)) {
          problems.push({
            caseId: evalCase.id,
            kind: "bad_field_path",
            detail: clip(
              `Case ${evalCase.id} has a field check with a malformed path: ${check.path}`,
            ),
          });
        }
      }
    }
  }
  return problems;
}
