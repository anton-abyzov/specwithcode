import { describe, expect, it } from "vite-plus/test";

import {
  REPORT_BLOCKER_CARRY_SINCE,
  reportedBlockerState,
  storedBlockerVerdict,
} from "./reportedBlockerState.ts";

const decisions =
  "Both rounds are published.\n\n**Blockers:** two decisions are yours.\n\n1. Hero: Glass, Molten or Metal?\n2. App icon: refine D, or stay with A?";
const sideAnswer = 'It\'s settled: both are Persi. Your December decisions name the app "Persi".';
const questionBack = "All three are the same shape.\n\nGlass, Molten or Metal?";

const at = (minute: number) => `2026-12-10T17:${String(minute).padStart(2, "0")}:00.000Z`;
const report = (text: string, minute: number) => ({
  text,
  reportedAt: at(minute),
});

describe("reportedBlockerState", () => {
  it("holds a decision while its report is the last word", () => {
    expect(
      reportedBlockerState({
        latest: report(decisions, 3),
        verdictReport: report(decisions, 3),
        latestUserMessageAt: at(1),
        dismissedAt: null,
        carries: true,
      }),
    ).toContain("two decisions are yours");
  });

  it("keeps it after a coordinator's side question and the answer to it (run 49)", () => {
    expect(
      reportedBlockerState({
        latest: report(sideAnswer, 23),
        verdictReport: report(decisions, 3),
        latestUserMessageAt: at(22),
        dismissedAt: null,
        carries: true,
      }),
    ).toContain("Hero: Glass, Molten or Metal?");
  });

  it("keeps it after the person's own question back (run 50)", () => {
    expect(
      reportedBlockerState({
        latest: report(questionBack, 40),
        verdictReport: report(decisions, 3),
        latestUserMessageAt: at(39),
        dismissedAt: null,
        carries: true,
      }),
    ).toContain("App icon: refine D, or stay with A?");
  });

  it("takes a later report's Blockers part as the verdict", () => {
    const restated = "Glass it is.\n\n**Blockers:** App icon: refine D, or stay with A?";
    expect(
      reportedBlockerState({
        latest: report(restated, 45),
        verdictReport: report(restated, 45),
        latestUserMessageAt: at(44),
        dismissedAt: null,
        carries: true,
      }),
    ).toBe("App icon: refine D, or stay with A?");
    const settled = "Glass and icon D are in.\n\n**Blockers:** none";
    expect(
      reportedBlockerState({
        latest: report(settled, 50),
        verdictReport: report(settled, 50),
        latestUserMessageAt: at(49),
        dismissedAt: null,
        carries: true,
      }),
    ).toBeNull();
  });

  it("ends when the person dismisses it, and a later Blockers part opens a new one", () => {
    expect(
      reportedBlockerState({
        latest: report(sideAnswer, 23),
        verdictReport: report(decisions, 3),
        latestUserMessageAt: at(22),
        dismissedAt: at(30),
        carries: true,
      }),
    ).toBeNull();
    const next = "Done.\n\n**Blockers:** Ship today, or wait?";
    expect(
      reportedBlockerState({
        latest: report(next, 35),
        verdictReport: report(next, 35),
        latestUserMessageAt: at(34),
        dismissedAt: at(30),
        carries: true,
      }),
    ).toBe("Ship today, or wait?");
  });

  it("still ends a wait on something else at the next message", () => {
    const wait = "Pushed.\n\n**Blockers:** Waiting for CI on #1440.";
    const input = {
      latest: report(wait, 3),
      verdictReport: report(wait, 3),
      dismissedAt: null,
      carries: true,
    };
    expect(reportedBlockerState({ ...input, latestUserMessageAt: at(1) })).toContain(
      "Waiting for CI",
    );
    expect(reportedBlockerState({ ...input, latestUserMessageAt: at(4) })).toBeNull();
  });

  it("ends at the next message for a thread whose report an agent reads", () => {
    const input = {
      latest: report(decisions, 3),
      verdictReport: report(decisions, 3),
      dismissedAt: null,
      carries: false,
    };
    expect(reportedBlockerState({ ...input, latestUserMessageAt: at(1) })).toContain(
      "two decisions are yours",
    );
    expect(reportedBlockerState({ ...input, latestUserMessageAt: at(22) })).toBeNull();
  });

  it("ends a blocker that does not carry when the same turn's later report drops it", () => {
    const wait = "Pushed.\n\n**Blockers:** Waiting for CI on #1440.";
    // No message in between: the turn itself went on and finished without it.
    const later = {
      latest: report("CI is green and it is merged.", 9),
      latestUserMessageAt: at(1),
    };
    expect(
      reportedBlockerState({
        ...later,
        verdictReport: report(wait, 3),
        dismissedAt: null,
        carries: true,
      }),
    ).toBeNull();
    expect(
      reportedBlockerState({
        ...later,
        verdictReport: report(decisions, 3),
        dismissedAt: null,
        carries: false,
      }),
    ).toBeNull();
    // A decision the person owes is not dropped that way.
    expect(
      reportedBlockerState({
        ...later,
        verdictReport: report(decisions, 3),
        dismissedAt: null,
        carries: true,
      }),
    ).toContain("two decisions are yours");
  });

  it("reads a report from before the carry under the rule it was written under", () => {
    const old = { text: decisions, reportedAt: "2026-11-02T10:00:00.000Z" };
    expect(old.reportedAt < REPORT_BLOCKER_CARRY_SINCE).toBe(true);
    const input = { latest: old, verdictReport: null, dismissedAt: null, carries: true };
    expect(
      reportedBlockerState({ ...input, latestUserMessageAt: "2026-11-02T09:00:00.000Z" }),
    ).toContain("two decisions");
    expect(reportedBlockerState({ ...input, latestUserMessageAt: null })).toContain(
      "two decisions",
    );
    // Any later message ended it then, and it stays ended now.
    expect(
      reportedBlockerState({ ...input, latestUserMessageAt: "2026-11-02T10:00:00.000Z" }),
    ).toBeNull();
    expect(
      reportedBlockerState({
        ...input,
        latestUserMessageAt: null,
        dismissedAt: "2026-12-11T00:00:00.000Z",
      }),
    ).toBeNull();
  });

  it("reads a report this build stored no verdict for the same way", () => {
    // Written after the carry began, on a machine that had not updated yet.
    const input = {
      latest: report(decisions, 21),
      verdictReport: null,
      dismissedAt: null,
      carries: true,
    };
    expect(reportedBlockerState({ ...input, latestUserMessageAt: at(20) })).toContain(
      "two decisions",
    );
    expect(reportedBlockerState({ ...input, latestUserMessageAt: at(22) })).toBeNull();
  });

  it("reports nothing for a thread whose reports since the carry have no Blockers part", () => {
    expect(
      reportedBlockerState({
        latest: report(sideAnswer, 23),
        verdictReport: null,
        latestUserMessageAt: at(22),
        dismissedAt: null,
        carries: true,
      }),
    ).toBeNull();
    expect(
      reportedBlockerState({
        latest: null,
        verdictReport: null,
        latestUserMessageAt: null,
        dismissedAt: null,
        carries: true,
      }),
    ).toBeNull();
  });
});

describe("storedBlockerVerdict", () => {
  it("is the verdict of a finished assistant message only", () => {
    const base = { role: "assistant", streaming: false };
    expect(storedBlockerVerdict({ ...base, text: decisions })).toBe("open");
    expect(storedBlockerVerdict({ ...base, text: "Done.\n\n**Blockers:** none" })).toBe("none");
    expect(storedBlockerVerdict({ ...base, text: sideAnswer })).toBeNull();
    expect(storedBlockerVerdict({ ...base, streaming: true, text: decisions })).toBeNull();
    expect(storedBlockerVerdict({ role: "user", streaming: false, text: decisions })).toBeNull();
  });
});
