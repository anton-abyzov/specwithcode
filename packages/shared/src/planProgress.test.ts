import { describe, expect, it } from "vite-plus/test";

import { summarizePlanSteps } from "./planProgress.ts";

describe("summarizePlanSteps", () => {
  it("counts placeholder steps but never names them", () => {
    expect(
      summarizePlanSteps([
        { text: "Read", state: "done" },
        { text: "[Second task]", state: "open" },
        { text: "Write", state: "open" },
      ]),
    ).toEqual({ completed: 1, total: 3, current: null, next: "Write" });
  });
});
