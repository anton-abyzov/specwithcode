import { describe, expect, it } from "vite-plus/test";

import {
  extractJson,
  gradeCase,
  gradeExact,
  gradeStructured,
  normaliseAnswer,
  parseFieldPath,
  validateGraders,
} from "./skillEvalGraders.ts";

describe("normaliseAnswer and gradeExact", () => {
  it("trims, collapses whitespace and applies NFC, keeping case by default", () => {
    expect(normaliseAnswer("  Caf\u0065\u0301 \r\n\t latte  ")).toBe("Caf\u00e9 latte");
    expect(gradeExact("Yes", "yes").pass).toBe(false);
    expect(gradeExact("Yes", "yes", { caseSensitive: false }).pass).toBe(true);
    expect(gradeExact(" 42\n", "42").pass).toBe(true);
  });

  it("never passes on a substring", () => {
    expect(gradeExact("The answer is 42", "42").pass).toBe(false);
  });
});

describe("structured grader", () => {
  it("reads JSON from a fenced block, preferring one tagged json", () => {
    const answer = 'Here:\n```text\nnot json\n```\n```json\n{"a": {"b": [1, 2]}}\n```';
    expect(extractJson(answer)).toEqual({ ok: true, value: { a: { b: [1, 2] } } });
  });

  it("reads bare JSON and JSON inside prose", () => {
    expect(extractJson('{"x": 1}')).toEqual({ ok: true, value: { x: 1 } });
    expect(extractJson('The result is {"x": "a}b"} as asked.')).toEqual({
      ok: true,
      value: { x: "a}b" },
    });
    expect(extractJson("no json here")).toBeUndefined();
  });

  it("parses dot and index paths and rejects malformed ones", () => {
    expect(parseFieldPath("a.b[0].c")).toEqual(["a", "b", 0, "c"]);
    expect(parseFieldPath("[1]")).toEqual([1]);
    expect(parseFieldPath("a..b")).toBeUndefined();
    expect(parseFieldPath("a.")).toBeUndefined();
  });

  it("passes only when every field check holds, with strict types", () => {
    const answer =
      '```json\n{"verdict": "ship", "findings": [{"severity": "low"}], "count": 1}\n```';
    expect(
      gradeStructured(answer, [
        { path: "verdict", equals: "ship" },
        { path: "findings[0].severity", equals: "low" },
        { path: "count", equals: 1 },
      ]).pass,
    ).toBe(true);
    const strict = gradeStructured(answer, [{ path: "count", equals: "1" }]);
    expect(strict.pass).toBe(false);
    expect(strict.detail).toContain("count differs");
    expect(gradeStructured(answer, [{ path: "missing", equals: null }]).detail).toContain(
      "missing",
    );
    expect(gradeStructured("plain text", [{ path: "a", equals: 1 }]).pass).toBe(false);
    expect(gradeStructured(answer, []).pass).toBe(false);
  });

  it("dispatches by grader", () => {
    expect(gradeCase({ grader: "exact", expected: "ok", checks: [] }, " ok ").pass).toBe(true);
    expect(
      gradeCase(
        { grader: "structured", expected: "", checks: [{ path: "a", equals: true }] },
        '{"a":true}',
      ).pass,
    ).toBe(true);
  });
});

describe("validateGraders", () => {
  it("refuses substring-style graders", () => {
    for (const grader of ["contains", "includes", "Regex", "substring"]) {
      const problems = validateGraders([{ id: "c1", grader, expected: "x", checks: [] }]);
      expect(problems.map((p) => p.kind)).toEqual(["substring_grader"]);
    }
  });

  it("refuses an empty expected answer, an unknown grader and a structured grader with no checks", () => {
    expect(
      validateGraders([{ id: "a", grader: "exact", expected: "  \n", checks: [] }])[0]?.kind,
    ).toBe("empty_expected");
    expect(
      validateGraders([{ id: "b", grader: "judge", expected: "x", checks: [] }])[0]?.kind,
    ).toBe("unknown_grader");
    expect(
      validateGraders([{ id: "c", grader: "structured", expected: "", checks: [] }])[0]?.kind,
    ).toBe("no_field_checks");
    expect(
      validateGraders([
        { id: "d", grader: "structured", expected: "", checks: [{ path: "a..b" }] },
      ])[0]?.kind,
    ).toBe("bad_field_path");
  });

  it("accepts valid exact and structured cases", () => {
    expect(
      validateGraders([
        { id: "a", grader: "exact", expected: "x", checks: [] },
        { id: "b", grader: "structured", expected: "", checks: [{ path: "a.b" }] },
      ]),
    ).toEqual([]);
  });
});
