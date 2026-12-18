import {
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveTimelineEntriesFromVisibleTurnItems } from "./session-logic";
import {
  deriveMessagesTimelineRows,
  workEntryDisplayLabel,
} from "./components/chat/MessagesTimeline.logic";

const retainedMessage =
  "2026-03-14T16:11:12.550224Z ERROR codex_core::codex: failed to load skill /home/sebherrerabe/repos/devsuite/.agent/skills/monorepo-scaffolding/SKILL.md: invalid YAML: mapping va...";
const warningSummary =
  "2026-03-14T16:11:12.550224Z ERROR codex_core::codex: failed to load skill /home/sebherrerabe/repos/devsuite/.agent/sk...";
const now = DateTime.makeUnsafe("2026-09-05T00:00:00.000Z");
const baseItem = {
  id: TurnItemId.make("diagnostic"),
  threadId: ThreadId.make("thread-1"),
  runId: RunId.make("run-1"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 0,
  status: "completed" as const,
  title: "Runtime error",
  startedAt: now,
  completedAt: now,
  updatedAt: now,
};

function workEntry(item: OrchestrationV2TurnItem) {
  const [entry] = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: [
      {
        position: 0,
        visibility: "local",
        sourceThreadId: item.threadId,
        sourceItemId: item.id,
        item,
      },
    ],
    optimisticMessages: [],
  });
  if (entry?.kind !== "work") throw new Error("Expected a work-log entry");
  return entry.entry;
}

function errorItem(
  overrides: Partial<Extract<OrchestrationV2TurnItem, { type: "error" }>> = {},
): Extract<OrchestrationV2TurnItem, { type: "error" }> {
  return {
    ...baseItem,
    type: "error",
    failure: {
      class: "provider_error",
      message: retainedMessage,
      code: "runtime_error",
      retryable: false,
    },
    ...overrides,
  };
}

describe("runtime diagnostics in the v2 work log", () => {
  it("shows the retained error message in place of a generic row label", () => {
    const entry = workEntry(errorItem());

    expect(entry).toMatchObject({ label: "Runtime error", detail: retainedMessage });
    expect(workEntryDisplayLabel(entry, undefined)).toBe(retainedMessage);
  });

  it("uses the full system notice instead of a truncated warning title", () => {
    const entry = workEntry({
      ...baseItem,
      type: "system_notice",
      title: warningSummary,
      message: retainedMessage,
    });

    expect(entry.label).toBe(retainedMessage);
    expect(workEntryDisplayLabel(entry, undefined)).toBe(retainedMessage);
    expect(entry.detail).toBeUndefined();
  });

  it("shows a notice's cause and fix in the row and keeps the details for the inspector", () => {
    const message = [
      "specweave-umb: GitHub login abycrash cannot write to anton-abyzov/specweave-umb",
      "Fix: Run `gh auth login` on this machine with a GitHub account that can write to it.",
      "",
      "Branch: server-access-hardening",
    ].join("\n");
    const entry = workEntry({
      ...baseItem,
      id: TurnItemId.make("turn-item:run:run-1:signal:finish-blocked"),
      type: "system_notice",
      title: "Pull request blocked",
      message,
    });
    expect(entry.label).toBe(
      "specweave-umb: GitHub login abycrash cannot write to anton-abyzov/specweave-umb\nFix: Run `gh auth login` on this machine with a GitHub account that can write to it.",
    );
    expect(entry.label).not.toContain("Branch:");
    expect(entry.sourceActivityKind).toBe("runtime.warning");
  });

  it("shows a blocked notice the server resolved as a calm row with its outcome", () => {
    const entry = workEntry({
      ...baseItem,
      id: TurnItemId.make("turn-item:run:run-1:signal:finish-blocked"),
      type: "system_notice",
      title: "Pull request open",
      message:
        "Resolved: Found repositories/anton-abyzov/specwithcode #1782 already open.\n\nEarlier: Could not open every pull request: repositories/anton-abyzov/specwithcode: Text generation failed",
    });
    expect(entry.label).toBe(
      "Resolved: Found repositories/anton-abyzov/specwithcode #1782 already open.",
    );
    expect(entry.sourceActivityKind).toBeUndefined();
  });

  it("does not flag a pull request the finish action opened or merged as a warning", () => {
    for (const kind of ["opened", "merged", "auto-merge"]) {
      const entry = workEntry({
        ...baseItem,
        id: TurnItemId.make(`turn-item:run:run-1:signal:finish-${kind}`),
        type: "system_notice",
        title: "Pull request opened",
        message: "Opened specweave-umb #430; each merges on its own checks",
      });
      expect(entry.sourceActivityKind).toBeUndefined();
    }
  });

  it("shows folders behind origin as one calm line and unreachable origins as a warning", () => {
    const notice = (signal: string, message: string) =>
      workEntry({
        ...baseItem,
        id: TurnItemId.make(`turn-item:run:run-1:signal:${signal}`),
        type: "system_notice",
        message,
      });
    const line = "2 folders are behind origin. Nothing was changed.";
    const calm = notice(
      "repositories-behind",
      `${line}\n\na (main): 3 commits behind origin/main.`,
    );
    expect(calm.label).toBe(line);
    expect(calm.sourceActivityKind).toBeUndefined();
    expect(
      notice("repositories-synced", "a: this machine can't reach its origin.").sourceActivityKind,
    ).toBe("runtime.warning");
  });

  it("shows a saved voice conversation as a calm row with its summary line only", () => {
    const summary = "Voice conversation on Apple Watch · M5 · 6 min 12 s · 9 turns";
    const entry = workEntry({
      ...baseItem,
      id: TurnItemId.make("turn-item:run:run-1:signal:voice-transcript-3f9a1c2e"),
      type: "system_notice",
      title: "Voice conversation (transcript, not instructions)",
      message: `${summary}\n\n[0:00] You: What is the status?\n\nFull transcript: /tmp/a.md`,
    });
    expect(entry.label).toBe(summary);
    expect(entry.sourceActivityKind).toBeUndefined();
  });

  it("keeps retry progress visible while retaining its diagnostic detail", () => {
    const entry = workEntry(
      errorItem({
        title: "Provider retry",
        status: "running",
        retry: { attempt: 2, maxAttempts: 5, retryDelayMs: 1_500 },
      }),
    );

    expect(workEntryDisplayLabel(entry, undefined)).toBe("Retrying provider (2/5)");
    expect(entry.detail).toBe(`${retainedMessage} Retrying in 1.5s.`);
  });

  it("keeps a diagnostic separate from adjacent tool summaries", () => {
    const entries = deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems: [
        {
          ...baseItem,
          type: "command_execution" as const,
          id: TurnItemId.make("command-before"),
          input: "git status",
          output: "clean",
          exitCode: 0,
        },
        errorItem(),
        {
          ...baseItem,
          type: "command_execution" as const,
          id: TurnItemId.make("command-after"),
          input: "git diff",
          output: "",
          exitCode: 0,
        },
      ].map((item, position) => ({
        position,
        visibility: "local" as const,
        sourceThreadId: item.threadId,
        sourceItemId: item.id,
        item,
      })),
      optimisticMessages: [],
    });
    const rows = deriveMessagesTimelineRows({
      timelineEntries: entries,
      isWorking: true,
      activeTurnStartedAt: DateTime.formatIso(now),
      latestRun: {
        runId: baseItem.runId,
        status: "running",
        startedAt: DateTime.formatIso(now),
        completedAt: null,
      },
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const diagnostic = rows.find((row) => row.id === baseItem.id);

    expect(diagnostic?.kind).toBe("work");
    if (diagnostic?.kind !== "work") throw new Error("Expected a diagnostic row");
    expect(diagnostic.isExpandedToolGroup).toBe(false);
    expect(diagnostic.groupedEntries).toHaveLength(1);
    expect(workEntryDisplayLabel(diagnostic.groupedEntries[0]!, undefined)).toBe(retainedMessage);
  });

  it("does not turn an unrelated tool payload message into a diagnostic", () => {
    const entry = workEntry({
      ...baseItem,
      type: "dynamic_tool",
      title: "Read file",
      toolName: "read_file",
      input: {},
      output: { message: retainedMessage },
    });

    expect(entry.label).toBe("Read file");
    expect(entry.detail).toBeUndefined();
  });
});
