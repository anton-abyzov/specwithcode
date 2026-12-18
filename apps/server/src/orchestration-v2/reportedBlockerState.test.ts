import { describe, expect, it } from "vite-plus/test";

import {
  REPORT_BLOCKER_CARRY_SINCE,
  blockerPointsAtThread,
  reportedBlockerState,
  storedBlockerVerdict,
} from "./reportedBlockerState.ts";

const decisions =
  "Both rounds are published.\n\n**Blockers:** two decisions are yours.\n\n1. Hero: Glass, Molten or Metal?\n2. App icon: refine D, or stay with A?";
const sideAnswer = 'It\'s settled: both are Persi. Your December decisions name the app "Persi".';

const at = (minute: number) => `2026-12-10T17:${String(minute).padStart(2, "0")}:00.000Z`;
const report = (text: string, minute: number) => ({
  text,
  reportedAt: at(minute),
});

describe("reportedBlockerState", () => {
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

  it("closes on a report whose Blockers part is none with a note about a later decision", () => {
    const noted =
      "I started the docs worker.\n\n**Blockers:** none for now. You'll be asked to approve the report-sharing design when it's ready.";
    expect(
      reportedBlockerState({
        latest: report(noted, 50),
        verdictReport: report(noted, 50),
        latestUserMessageAt: at(49),
        dismissedAt: null,
        carries: true,
      }),
    ).toBeNull();
    expect(storedBlockerVerdict({ role: "assistant", streaming: false, text: noted })).toBe("none");
  });

  it("replays the M5 viral-video incident: none requiring Anton’s action clears and stays clear across review wakes", () => {
    const nineThirtyFour =
      "Increment 1924 remains open pending review. No PR or deployment is needed.\n\n**Blockers:** none requiring Anton’s action.";
    expect(
      storedBlockerVerdict({ role: "assistant", streaming: false, text: nineThirtyFour }),
    ).toBe("none");
    expect(
      reportedBlockerState({
        latest: report("The reviewer checked the revised cut and returned ship.", 38),
        verdictReport: report(nineThirtyFour, 34),
        latestUserMessageAt: at(37),
        dismissedAt: null,
        carries: true,
      }),
    ).toBeNull();
  });

  it("replays Increment 1925 PR #1782: No user action needed with pending merge/verification clears", () => {
    const report1925 = [
      "[Review Jarvis display and speech safeguards](studio://thread/t1) with zero findings. PR #1782 is awaiting CI.",
      "",
      "**Blockers:** No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported.",
    ].join("\n");
    expect(storedBlockerVerdict({ role: "assistant", streaming: false, text: report1925 })).toBe(
      "none",
    );
    expect(
      reportedBlockerState({
        latest: report(report1925, 40),
        verdictReport: report(report1925, 40),
        latestUserMessageAt: null,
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

describe("a coordinator's blocker that links a thread (1863)", () => {
  const relayed =
    "**Blockers:** On M4, open [KINGSTON backup check](studio://thread/env-m4/thread%3Aworker) and approve the command request.";
  const own = "**Blockers:** Hero: Glass, Molten or Metal?";
  const state = (text: string, coordinator: boolean, minute = 3) =>
    reportedBlockerState({
      latest: report(text, minute),
      verdictReport: report(text, minute),
      latestUserMessageAt: at(1),
      dismissedAt: null,
      carries: true,
      coordinator,
    });

  it("is a pointer on a coordinator: nothing is open there", () => {
    expect(state(relayed, true)).toBeNull();
  });

  it("stays closed through a later turn that says nothing of it", () => {
    expect(
      reportedBlockerState({
        latest: report("Still waiting.", 20),
        verdictReport: report(relayed, 3),
        latestUserMessageAt: at(19),
        dismissedAt: null,
        carries: true,
        coordinator: true,
      }),
    ).toBeNull();
  });

  it("is still a worker's own decision when a worker links a thread", () => {
    expect(state(relayed, false)).toContain("approve the command request");
  });

  it("keeps a coordinator's own decision, which links no thread", () => {
    expect(state(own, true)).toBe("Hero: Glass, Molten or Metal?");
  });

  it("reads a report from before verdicts were stored the same way", () => {
    const input = {
      latest: report(relayed, 3),
      verdictReport: null,
      latestUserMessageAt: at(1),
      dismissedAt: null,
      carries: true,
    };
    expect(reportedBlockerState({ ...input, coordinator: true })).toBeNull();
    expect(reportedBlockerState({ ...input, coordinator: false })).not.toBeNull();
  });

  it("reads the link from the Blockers part as written, and from nothing else", () => {
    expect(blockerPointsAtThread(relayed)).toBe(true);
    // Past the 400 characters the verdict text keeps, under another label.
    expect(
      blockerPointsAtThread(
        `**Decision needed:** ${"Approve the command there. ".repeat(20)}[Worker](studio://thread/thread%3Aw)`,
      ),
    ).toBe(true);
    for (const ownDecision of [
      `Started [Docs](studio://thread/thread%3Adocs).\n\n${own}`,
      `${own}\n\n**Workers:** [Design](studio://thread/thread%3Adesign)`,
      `---\nblockers: Hero: Glass, Molten or Metal?\n---\n\nStarted [Docs](studio://thread/thread%3Adocs).`,
      `**Outcome:** Fixed **Blockers** in [Worker](studio://thread/thread%3Aw1).\n\n**Blockers:** Ship tonight?`,
    ])
      expect(blockerPointsAtThread(ownDecision), ownDecision).toBe(false);
  });

  it("stores no verdict for a coordinator's pointer, so it never replaces an own decision", () => {
    const message = { role: "assistant", streaming: false, text: relayed };
    expect(storedBlockerVerdict({ ...message, threadId: "project-coordinator:p" })).toBeNull();
    expect(storedBlockerVerdict({ ...message, threadId: "thread:worker" })).toBe("open");
    expect(storedBlockerVerdict({ ...message, text: own, threadId: "project-coordinator:p" })).toBe(
      "open",
    );
  });
});
