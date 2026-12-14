import { describe, expect, it } from "vite-plus/test";

import { summaryFigures } from "./ThreadsPaneSummary";

describe("summaryFigures", () => {
  it("cuts the line where the working figures start, not at an earlier separator", () => {
    expect(summaryFigures("1 needs you · 2 working.")).toEqual({
      lead: "1 needs you",
      moving: "2 working.",
    });
    expect(summaryFigures("1 needs you · m4 not fully read · 3 working.")).toEqual({
      lead: "1 needs you · m4 not fully read",
      moving: "3 working.",
    });
    expect(summaryFigures("2 need you · partial · 1 waiting on threads.")).toEqual({
      lead: "2 need you · partial",
      moving: "1 waiting on threads.",
    });
    expect(summaryFigures("Nothing needs you.")).toEqual({
      lead: "Nothing needs you.",
      moving: "",
    });
  });
});
