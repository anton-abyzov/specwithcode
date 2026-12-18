import type { ShareMachineInput, ShareReport } from "@specweave-studio/shared/usageMachineShare";
import { describe, expect, it } from "vite-plus/test";

import { machineReadState } from "./machineReadState";

const report = { readAt: "2026-12-11T10:00:00.000Z" } as ShareReport;
const input = (over: Partial<ShareMachineInput>): ShareMachineInput => ({
  machineId: "m",
  name: "M",
  state: "missing",
  report: null,
  heldAccountKeys: [],
  ...over,
});

describe("machineReadState", () => {
  it("names every state in words, and only a report counts as known use", () => {
    const cases: Array<
      [ShareMachineInput, { connected: boolean; reading: boolean }, string, boolean]
    > = [
      [input({ state: "live", report }), { connected: true, reading: false }, "reporting", true],
      [input({ state: "live", report }), { connected: true, reading: true }, "updating", true],
      [input({ note: "reading" }), { connected: true, reading: true }, "reading", false],
      // The frame before a range's first read starts is a read, not a machine needing an update.
      [input({ note: "reading" }), { connected: true, reading: false }, "reading", false],
      [input({ note: "could not report" }), { connected: true, reading: false }, "failed", false],
      [input({ state: "cached", report }), { connected: true, reading: false }, "failed", true],
      [
        input({ state: "cached", report }),
        { connected: false, reading: false },
        "outOfReach",
        true,
      ],
      [input({ note: "out of reach" }), { connected: false, reading: false }, "outOfReach", false],
      [input({ state: "summary", report }), { connected: true, reading: false }, "summary", true],
      [
        input({ note: "needs an update to report" }),
        { connected: true, reading: false },
        "needsUpdate",
        false,
      ],
      [
        input({ note: "this device may not read its usage" }),
        { connected: true, reading: false },
        "notPermitted",
        false,
      ],
    ];
    for (const [machine, options, kind, hasReport] of cases) {
      const state = machineReadState(machine, options);
      expect([state.kind, state.hasReport]).toEqual([kind, hasReport]);
      expect(state.words.length).toBeGreaterThan(0);
    }
  });

  it("says a failed machine shows its kept report, never that it is out of reach", () => {
    const state = machineReadState(input({ state: "cached", report }), {
      connected: true,
      reading: false,
    });
    expect(state.words).toMatch(/^Could not report, showing its last report /);
    expect(
      machineReadState(input({ state: "cached", report }), { connected: false, reading: false })
        .words,
    ).toMatch(/^Out of reach, showing its last report /);
  });

  it("is pending only while an answer may still change the view", () => {
    expect(
      machineReadState(input({ note: "reading" }), { connected: true, reading: true }).pending,
    ).toBe(true);
    expect(
      machineReadState(input({ state: "live", report }), { connected: true, reading: false })
        .pending,
    ).toBe(false);
  });
});
