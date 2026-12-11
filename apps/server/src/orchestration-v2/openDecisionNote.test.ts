import { ThreadId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { reportBlockerVerdict } from "@specweave-studio/shared/reportDocument";
import { formatStudioThreadLink } from "@specweave-studio/shared/studioThreadLinks";

import {
  linkedTopicsOf,
  openDecisionOf,
  stripOpenDecisionNote,
  topicShowsNothingOpen,
  withOpenDecisionNote,
} from "./openDecisionNote.ts";

const ask =
  "two decisions are yours. Hero: Glass, Molten or Metal? App icon: refine D, or stay with A?";
const root = ThreadId.make("thread:root");
const lineage = (parentThreadId: string | null) => ({
  parentThreadId: parentThreadId === null ? null : ThreadId.make(parentThreadId),
  relationshipToParent: parentThreadId === null ? null : ("subagent" as const),
  rootThreadId: root,
});

describe("openDecisionOf", () => {
  it("is the blocker of a thread whose report the person reads", () => {
    expect(openDecisionOf({ reportedBlocker: ask, lineage: lineage(null) })).toBe(ask);
    expect(
      openDecisionOf({
        reportedBlocker: ask,
        lineage: lineage("project-coordinator:p1"),
        creationSource: "mcp",
      }),
    ).toBe(ask);
  });

  it("is nothing for a wait, an empty blocker or a report an agent reads", () => {
    expect(openDecisionOf(null)).toBeNull();
    expect(openDecisionOf({ reportedBlocker: null, lineage: lineage(null) })).toBeNull();
    expect(
      openDecisionOf({ reportedBlocker: "Waiting for CI on #1440.", lineage: lineage(null) }),
    ).toBeNull();
    expect(
      openDecisionOf({
        reportedBlocker: ask,
        lineage: lineage("thread:lead"),
        creationSource: "mcp",
      }),
    ).toBeNull();
    expect(
      openDecisionOf({
        reportedBlocker: ask,
        lineage: lineage("project-coordinator:p1"),
        creationSource: "provider",
      }),
    ).toBeNull();
  });
});

describe("withOpenDecisionNote", () => {
  it("never goes in front of a command or a skill", () => {
    for (const text of ["/compact", "  /review the diff", "$deploy now"]) {
      expect(withOpenDecisionNote({ text, openDecision: ask, sentByPerson: true })).toBe(text);
    }
  });
});

// A coordinator passed on a worker's card; the worker's card was answered and
// its report said "Blockers: none", yet each later turn restated it (1772).
const worker = "thread:delegated-task:command%3Amcp%3Aw1%3Adelegate-task%3Acpu-check";
const relay = `The question from ${formatStudioThreadLink(worker, "CPU check")} is still open: should it stop the helper process?`;

describe("linkedTopicsOf", () => {
  it("reads each topic the decision links on this machine, once", () => {
    const topics = linkedTopicsOf(`${relay} See ${formatStudioThreadLink(worker, "CPU check")}.`);
    expect(topics).toEqual([{ label: "CPU check", candidates: [worker, expect.any(String)] }]);
  });

  it("keeps a thread ID with underscores through the stored blocker", () => {
    const id = "thread:delegated-task:command%3Amcp%3Aw1%3Adelegate-task%3Acpu_check_2";
    const stored = reportBlockerVerdict(
      `Done.\n\n**Blockers:** Should ${formatStudioThreadLink(id, "CPU check")} stop the _helper_?`,
    );
    expect(stored?.kind).toBe("open");
    const text = stored?.kind === "open" ? stored.text : "";
    expect(text).toContain("stop the helper?");
    expect(linkedTopicsOf(text)[0]?.candidates[0]).toBe(id);
  });

  it("leaves out other machines' threads and other links", () => {
    expect(
      linkedTopicsOf(
        `Merge [#12](https://github.com/o/r/pull/12) and ${formatStudioThreadLink(worker, "CPU check", "env-2")}.`,
      ),
    ).toEqual([]);
  });
});

describe("topicShowsNothingOpen", () => {
  const quiet = { activeRunId: null, pendingRuntimeRequest: null, reportedBlocker: null };
  it("is true only for a readable topic with no card, no Blockers and no running turn", () => {
    expect(topicShowsNothingOpen(quiet)).toBe(true);
    expect(topicShowsNothingOpen(null)).toBe(false);
    expect(topicShowsNothingOpen({ ...quiet, reportedBlocker: "Stop the helper?" })).toBe(false);
    expect(topicShowsNothingOpen({ ...quiet, reportedBlocker: "Waiting for CI." })).toBe(false);
    expect(topicShowsNothingOpen({ ...quiet, activeRunId: "run:1" as never })).toBe(false);
    expect(
      topicShowsNothingOpen({ ...quiet, pendingRuntimeRequest: { id: "ask:1" } as never }),
    ).toBe(false);
    // A plan to review, or a copy whose live thread is elsewhere, is not settled here.
    expect(topicShowsNothingOpen({ ...quiet, hasActionableProposedPlan: true })).toBe(false);
    expect(topicShowsNothingOpen({ ...quiet, executionState: "fenced" })).toBe(false);
    expect(topicShowsNothingOpen({ ...quiet, movedTo: { projectId: "p2" } as never })).toBe(false);
  });
});

describe("withOpenDecisionNote settled topics", () => {
  it("tells the agent a passed-on question was settled in its topic", () => {
    const note = withOpenDecisionNote({
      text: "Retry once.",
      openDecision: relay,
      sentByPerson: true,
      settledTopics: ["CPU check"],
    });
    expect(note).toContain('nothing open in "CPU check" now');
    expect(note).toContain("do not ask it again");
    expect(note.endsWith("\n\nRetry once.")).toBe(true);
  });

  it("says nothing of topics when none is settled", () => {
    const note = withOpenDecisionNote({ text: "Hi", openDecision: relay, sentByPerson: true });
    expect(note).not.toContain("nothing open in");
    expect(note).toContain("End your reply with a **Blockers:** paragraph");
  });
});

describe("stripOpenDecisionNote", () => {
  // A blocker can quote anything, even the note's own closing words.
  const openDecision =
    'merge "specweave" ] now. End your reply with a **Blockers:** paragraph that restates whatever is still unanswered, or "**Blockers:** none" once the user\'s answer settles all of it.]';
  const typed = "Was there a fix in it?\n\nSecond paragraph.";

  it("gives back the typed words under every form of the note", () => {
    for (const sentByPerson of [true, false]) {
      for (const settledTopics of [[], ["A"]]) {
        const noted = withOpenDecisionNote({
          text: typed,
          openDecision,
          sentByPerson,
          settledTopics,
        });
        expect(noted).not.toBe(typed);
        expect(stripOpenDecisionNote(noted)).toBe(typed);
      }
    }
    expect(
      stripOpenDecisionNote(withOpenDecisionNote({ text: "", openDecision, sentByPerson: true })),
    ).toBe("");
  });

  it("leaves text with no note in front unchanged", () => {
    expect(stripOpenDecisionNote(typed)).toBe(typed);
  });
});
