import { ThreadId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { openDecisionOf, withOpenDecisionNote } from "./openDecisionNote.ts";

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
  it("leaves the text alone when nothing is open", () => {
    expect(withOpenDecisionNote({ text: "Hello", openDecision: null, sentByPerson: true })).toBe(
      "Hello",
    );
  });

  it("names the open decision and asks for a verdict", () => {
    const noted = withOpenDecisionNote({
      text: "Persi or Persi Studio?",
      openDecision: ask,
      sentByPerson: false,
    });
    expect(noted.endsWith("\n\nPersi or Persi Studio?")).toBe(true);
    expect(noted).toContain(JSON.stringify(ask));
    expect(noted).toContain("not from the user");
    expect(noted).toContain("**Blockers:** none");
  });

  it("does not call the person's own message someone else's", () => {
    const noted = withOpenDecisionNote({
      text: "What do you mean by Glass?",
      openDecision: ask,
      sentByPerson: true,
    });
    expect(noted).not.toContain("not from the user");
    expect(noted).toContain("may answer it, part of it, or something else");
  });

  it("never goes in front of a command or a skill", () => {
    for (const text of ["/compact", "  /review the diff", "$deploy now"]) {
      expect(withOpenDecisionNote({ text, openDecision: ask, sentByPerson: true })).toBe(text);
    }
  });

  it("stands alone for a message without text", () => {
    expect(
      withOpenDecisionNote({ text: "", openDecision: ask, sentByPerson: true }).startsWith(
        "[SpecWithCode:",
      ),
    ).toBe(true);
  });
});
