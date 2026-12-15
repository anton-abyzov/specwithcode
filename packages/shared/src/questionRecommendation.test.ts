import { describe, expect, it } from "vite-plus/test";

import {
  isRecommendedOption,
  openingSelectedOptionValues,
  questionAnswerLabels,
  questionAnswerValues,
  repeatedOptionValue,
  questionRecommendation,
  stripRecommendedSuffix,
} from "./questionRecommendation.ts";

const flagged = {
  options: [
    { label: "Clear caches", recommended: true },
    { label: "Leave as is" },
    { label: "Ask later", value: "later" },
  ],
};

describe("questionRecommendation", () => {
  it("reads the flag or a (Recommended) label suffix", () => {
    expect(isRecommendedOption({ label: "A", recommended: true })).toBe(true);
    expect(isRecommendedOption({ label: "Strict schemas (Recommended)" })).toBe(true);
    expect(isRecommendedOption({ label: "Loose" })).toBe(false);
    expect(stripRecommendedSuffix("Strict schemas (Recommended)")).toBe("Strict schemas");
    expect(stripRecommendedSuffix("(Recommended)")).toBe("(Recommended)");
  });

  it("follows when the chosen option is the recommended one", () => {
    expect(questionRecommendation(flagged, "Clear caches")).toEqual({
      status: "followed",
      recommended: [{ index: 0, letter: "A", label: "Clear caches" }],
    });
  });

  it("differs when another option or typed text is chosen", () => {
    expect(questionRecommendation(flagged, "Leave as is").status).toBe("differed");
    expect(questionRecommendation(flagged, "later").status).toBe("differed");
  });

  it("never calls a typed answer a disagreement", () => {
    expect(questionRecommendation(flagged, "Only Xcode caches").status).toBe("typed");
    expect(questionRecommendation(flagged, "Go with A, and add a border").status).toBe("typed");
  });

  it("matches a suffixed provider label as answered", () => {
    const native = { options: [{ label: "Loose" }, { label: "Strict (Recommended)" }] };
    expect(questionRecommendation(native, "Strict (Recommended)")).toEqual({
      status: "followed",
      recommended: [{ index: 1, letter: "B", label: "Strict" }],
    });
    expect(questionRecommendation(native, "Loose").status).toBe("differed");
  });

  it("compares a multi-select answer with the recommended set", () => {
    const multi = {
      multiSelect: true,
      options: [
        { label: "Web", recommended: true },
        { label: "Server", recommended: true },
        { label: "Mobile" },
      ],
    };
    expect(questionRecommendation(multi, ["Web", "Server"]).status).toBe("followed");
    expect(questionRecommendation(multi, ["Web"]).status).toBe("differed");
    expect(questionRecommendation(multi, ["Web", "Mobile"]).status).toBe("differed");
    expect(questionRecommendation(multi, { answers: ["Server", "Web"] }).status).toBe("followed");
    // Unticking every pre-ticked recommendation is a choice against it.
    expect(questionRecommendation(multi, []).status).toBe("differed");
  });

  it("is none when nothing was recommended or answered", () => {
    expect(questionRecommendation({ options: [{ label: "A" }] }, "A")).toEqual({
      status: "none",
      recommended: [],
    });
    expect(questionRecommendation(flagged, "").status).toBe("none");
    expect(questionRecommendation(flagged, []).status).toBe("none");
    expect(questionRecommendation({ ...flagged, multiSelect: true }, undefined).status).toBe(
      "none",
    );
    expect(questionRecommendation(undefined, "A").status).toBe("none");
    expect(questionAnswerValues([" a ", "", 3])).toEqual(["a"]);
  });
});

describe("what a card opens with and shows afterwards (1883)", () => {
  const options = [
    { label: "Alpha", value: "a", recommended: true },
    { label: "Beta (Recommended)", value: "b", recommended: true },
    { label: "Gamma" },
  ];

  it("opens only an optional multi-select with its recommended options ticked", () => {
    expect(openingSelectedOptionValues({ options, multiSelect: true, required: false })).toEqual([
      "a",
      "b",
    ]);
    expect(openingSelectedOptionValues({ options, multiSelect: true })).toEqual([]);
    expect(openingSelectedOptionValues({ options, multiSelect: true, required: true })).toEqual([]);
    expect(openingSelectedOptionValues({ options, multiSelect: false, required: false })).toEqual(
      [],
    );
  });

  it("shows an answer by the labels that were pressed, and typed words as typed", () => {
    expect(questionAnswerLabels({ options }, ["b", "Gamma", "my own words"])).toEqual([
      "Beta",
      "Gamma",
      "my own words",
    ]);
    expect(questionAnswerLabels(undefined, "a")).toEqual(["a"]);
    expect(questionAnswerLabels({ options }, { answers: ["a"] })).toEqual(["Alpha"]);
  });

  it("finds two options that would be stored as the same answer", () => {
    expect(repeatedOptionValue(options)).toBeNull();
    expect(repeatedOptionValue([{ label: "Keep" }, { label: "Drop" }, { label: "Keep" }])).toEqual({
      first: 0,
      second: 2,
      value: "Keep",
    });
    expect(
      repeatedOptionValue([{ label: "Postgres" }, { label: "Other", value: "Postgres" }]),
    ).toEqual({
      first: 0,
      second: 1,
      value: "Postgres",
    });
    // Same label, different values: each row keeps its own answer.
    expect(
      repeatedOptionValue([
        { label: "Result", value: "first" },
        { label: "Result", value: "second" },
      ]),
    ).toBeNull();
  });
});
