import { describe, expect, it } from "vite-plus/test";

import { movingSummarySegments, summaryFigures } from "./ThreadsPaneSummary";

describe("summaryFigures", () => {
  it("cuts the line where the working or waiting figures start, not at an earlier separator", () => {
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
    expect(summaryFigures("Nothing needs you · 2 waiting.")).toEqual({
      lead: "Nothing needs you",
      moving: "2 waiting.",
    });
    expect(summaryFigures("Nothing needs you · 1 working · 2 waiting.")).toEqual({
      lead: "Nothing needs you",
      moving: "1 working · 2 waiting.",
    });
    expect(summaryFigures("Nothing needs you.")).toEqual({
      lead: "Nothing needs you.",
      moving: "",
    });
  });

  it("splits combined working and waiting tails into separate jump targets", () => {
    expect(movingSummarySegments("1 working · 2 waiting · 1 last observed.")).toEqual([
      { text: "1 working", target: "working" },
      { text: "2 waiting", target: "waiting" },
      { text: "1 last observed.", target: null },
    ]);
  });
});
