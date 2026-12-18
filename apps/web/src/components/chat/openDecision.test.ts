import { describe, expect, it } from "vite-plus/test";

import { threadOpenDecision } from "./openDecision";

const ask = "two decisions are yours. Hero: Glass, Molten or Metal?";
const thread = (overrides: Record<string, unknown> = {}) =>
  ({
    reportedBlocker: ask,
    archivedAt: null,
    settledOverride: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "thread:a" },
    source: { creationSource: "web" },
    ...overrides,
  }) as unknown as Parameters<typeof threadOpenDecision>[0];

describe("threadOpenDecision", () => {
  it("is the decision the thread's report asked the person for", () => {
    expect(threadOpenDecision(thread())).toBe(ask);
    // A coordinator's worker asks the person too.
    expect(
      threadOpenDecision(
        thread({
          lineage: {
            parentThreadId: "project-coordinator:p1",
            relationshipToParent: "subagent",
            rootThreadId: "project-coordinator:p1",
          },
          source: { creationSource: "mcp" },
        }),
      ),
    ).toBe(ask);
  });

  it("is nothing without a blocker, for a wait, or once the thread is put away", () => {
    expect(threadOpenDecision(null)).toBeNull();
    expect(threadOpenDecision(thread({ reportedBlocker: null }))).toBeNull();
    expect(threadOpenDecision(thread({ reportedBlocker: "  " }))).toBeNull();
    expect(threadOpenDecision(thread({ reportedBlocker: "Waiting for CI on #1440." }))).toBeNull();
    expect(
      threadOpenDecision(thread({ reportedBlocker: "none requiring Anton’s action." })),
    ).toBeNull();
    expect(
      threadOpenDecision(
        thread({
          reportedBlocker:
            "No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported.",
        }),
      ),
    ).toBeNull();
    expect(
      threadOpenDecision(
        thread({ reportedBlocker: "None for now. On M5: approve the redirect URI." }),
      ),
    ).toBe("None for now. On M5: approve the redirect URI.");
    expect(threadOpenDecision(thread({ archivedAt: "2026-12-10T10:00:00.000Z" }))).toBeNull();
    expect(threadOpenDecision(thread({ settledOverride: "settled" }))).toBeNull();
  });

  it("is nothing for a report that goes to a parent agent", () => {
    expect(
      threadOpenDecision(
        thread({
          lineage: {
            parentThreadId: "thread:lead",
            relationshipToParent: "subagent",
            rootThreadId: "thread:lead",
          },
          source: { creationSource: "mcp" },
        }),
      ),
    ).toBeNull();
  });
});
