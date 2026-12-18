import type { UsageMachineReport } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { keptMayStandIn, settleReadRound, startReadRound } from "./machineReadRound";

const report = { readAt: 1 } as unknown as UsageMachineReport;

describe("machine read rounds", () => {
  it("drops a late answer from a round that a refresh replaced", () => {
    const first = startReadRound(null, { rangeKey: "r", round: 1, ids: ["a", "b"] });
    const second = startReadRound(first, { rangeKey: "r", round: 2, ids: ["a", "b"] });
    const late = settleReadRound(second, {
      round: 1,
      machineId: "a",
      answer: { kind: "report", report },
    });
    expect(late).toBe(second);
    expect(late?.reading.has("a")).toBe(true);
    expect(late?.answers.has("a")).toBe(false);
  });

  it("keeps answers shown while a refresh of the same range reads, and only for asked machines", () => {
    let state = startReadRound(null, { rangeKey: "r", round: 1, ids: ["a", "b"] });
    state = settleReadRound(state, {
      round: 1,
      machineId: "a",
      answer: { kind: "report", report },
    })!;
    state = settleReadRound(state, {
      round: 1,
      machineId: "b",
      answer: { kind: "report", report },
    })!;
    expect(state.reading.size).toBe(0);
    const refresh = startReadRound(state, { rangeKey: "r", round: 2, ids: ["a"] });
    expect(refresh.answers.get("a")).toEqual({ kind: "report", report });
    expect(refresh.answers.has("b")).toBe(false);
    expect([...refresh.reading]).toEqual(["a"]);
    // A new range never shows the old range's answers.
    expect(startReadRound(state, { rangeKey: "other", round: 3, ids: ["a"] }).answers.size).toBe(0);
  });

  it("replaces a kept answer with a failure, and lets the kept report stand in after it", () => {
    let state = startReadRound(null, { rangeKey: "r", round: 1, ids: ["a"] });
    state = settleReadRound(state, {
      round: 1,
      machineId: "a",
      answer: { kind: "report", report },
    })!;
    state = startReadRound(state, { rangeKey: "r", round: 2, ids: ["a"] });
    state = settleReadRound(state, { round: 2, machineId: "a", answer: { kind: "failed" } })!;
    expect(state.answers.get("a")).toEqual({ kind: "failed" });
    expect(keptMayStandIn(state.answers.get("a"), true)).toBe(true);
    // While a first read is under way, nothing kept stands in.
    expect(keptMayStandIn(undefined, true)).toBe(false);
    expect(keptMayStandIn(undefined, false)).toBe(true);
  });
});
