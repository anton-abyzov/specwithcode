import { MessageId } from "@specweave-studio/contracts";
import { act, createElement } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vite-plus/test";
import { deriveMessagesTimelineRows, type MessagesTimelineRow } from "./MessagesTimeline.logic";
import {
  useWorkerHistory,
  VisibleHistoryBatch,
  visibleWorkerRows,
  workerUnread,
  type MessagesTimelineHistoryControls,
} from "./conciseHistory";
import type { WorkLogEntry, TimelineEntry } from "../../session-logic";

const createdAt = "2026-12-19T00:00:01Z";
const since = "2026-12-19T00:00:00Z";
const cancellation = "The request was cancelled by the client.";
function message(id: string, role: "assistant" | "user" | "system", text: string): TimelineEntry {
  return {
    id,
    createdAt,
    kind: "message",
    message: {
      id: MessageId.make(id),
      createdAt,
      updatedAt: createdAt,
      streaming: false,
      runId: null,
      role,
      text,
    },
  };
}
function work(
  id: string,
  label: string,
  itemType: NonNullable<WorkLogEntry["itemType"]> = "notification",
): TimelineEntry {
  return {
    id,
    createdAt,
    kind: "work",
    entry: { id, createdAt, label, tone: "info", itemType },
  };
}
function project(entries: TimelineEntry[], isWorking = false) {
  return deriveMessagesTimelineRows({
    timelineEntries: entries,
    timelineDetail: "concise",
    isWorking,
    runlessWorkActive: isWorking,
    supportsConversationRollback: false,
    turnDiffSummaries: [],
  });
}
const page = (prefix: string, count = 12) =>
  project(Array.from({ length: count }, (_, i) => message(prefix + i, "assistant", "Answer " + i)));

describe("worker conversation in Results only", () => {
  it("removes cancellation echoes, stale queue notices and non-actionable task details while preserving conversation", () => {
    const raw = project([
      message("human", "user", cancellation),
      message("cancel", "assistant", cancellation),
      work("cancel2", cancellation, "error"),
      work("cancel3", cancellation, "system_notice"),
      work("pr", "#1884: checks passed"),
      work("ci", "CI queue: checks pending"),
      work("release", "Release update: queued"),
      work("peer", "From m1's coordinator: Refresh complete"),
      message("coordinator-message:12", "user", "Internal status"),
      message("legacy", "user", "From m1's coordinator: Refresh complete"),
      work("cmd", "git status", "command_execution"),
      work("question", "Can I continue?", "user_input_request"),
      work("approval", "Allow this command?", "approval_request"),
      work("failure", "Checks failed. Inspect the build."),
      message("warning", "system", "Device access required"),
      message(
        "reply",
        "assistant",
        "The request was cancelled by the client. Your files are safe.",
      ),
    ]);
    const ids = visibleWorkerRows(raw).map((row) => row.id);
    expect(ids).toEqual(["human", "legacy", "question", "approval", "failure", "warning", "reply"]);
    expect(raw.some((row) => row.id === "cancel")).toBe(true);
  });

  it("shows old worker requests without their internal instructions", () => {
    const link = "[Board](studio://thread/m4/t)";
    const rows = visibleWorkerRows(
      project([
        message(
          "remote-worker-wake:1",
          "user",
          "Remote worker " +
            link +
            " on m4 finished: completed. Read it with studio_thread_read internal",
        ),
        message(
          "remote-worker-waiting:2",
          "user",
          "Remote worker " +
            link +
            " on m4 is waiting on the user: its run asked for an answer. Do not show internal text.",
        ),
        message(
          "remote-worker-lost:3",
          "user",
          "Lost contact with remote worker " +
            link +
            " on m4 for 24 hours. Check it with studio_thread_read internal",
        ),
      ]),
    );
    expect(rows.flatMap((row) => (row.kind === "message" ? [row.message.text] : []))).toEqual([
      link + " on m4 needs you.",
      "Lost contact with remote worker " + link + " on m4 for 24 hours.",
    ]);
  });

  it("keeps device requests and waiting workers without completed advisor or review cards", () => {
    const event = (id: string, type: string, status: string): MessagesTimelineRow => ({
      id,
      kind: "event",
      createdAt,
      projectedItem: { item: { id, type, status } } as never,
    });
    expect(
      visibleWorkerRows([
        event("advisor", "subagent", "completed"),
        event("review", "subagent", "running"),
        event("access", "access_request", "pending"),
        event("waiting", "subagent", "waiting"),
        event("failure", "subagent", "failed"),
        event("secret", "secret_request", "waiting"),
      ]).map((row) => row.id),
    ).toEqual(["access", "waiting", "failure", "secret"]);
  });

  it("keeps actionable failures without raw running commands or retry counts", () => {
    const live = project(
      [
        {
          kind: "work",
          id: "cmd",
          createdAt,
          entry: {
            id: "cmd",
            createdAt,
            label: "Running command",
            tone: "tool",
            itemType: "command_execution",
            command: "git status",
            toolLifecycleStatus: "inProgress",
          },
        },
      ],
      true,
    );
    expect(live.some((row) => row.kind === "work-live")).toBe(true);
    expect(JSON.stringify(visibleWorkerRows(live))).not.toContain("git status");
    const result = visibleWorkerRows([
      {
        kind: "work",
        id: "mixed",
        createdAt,
        isExpandedToolGroup: true,
        displayLabel: "git status",
        groupedEntries: [
          { id: "cmd", createdAt, tone: "tool", label: "git status", command: "git status" },
          { id: "failed", createdAt, tone: "error", label: "Disk full" },
        ],
      },
    ]);
    expect(JSON.stringify(result)).toContain("Disk full");
    expect(JSON.stringify(result)).not.toContain("git status");
  });

  it("does not mark an internal message or previously answered conversation as new", () => {
    const rows = page("a", 1);
    expect(workerUnread(rows, since, true)).toBe("a0");
    expect(
      workerUnread([...rows, ...project([message("human", "user", "Thanks")])], since, true),
    ).toBeNull();
    expect(
      workerUnread(
        visibleWorkerRows(project([message("a", "assistant", cancellation)])),
        since,
        true,
      ),
    ).toBeNull();
  });
});

describe("worker history", () => {
  it("bounds scans, rejects cursor cycles and ignores appended live replies", () => {
    const batch = new VisibleHistoryBatch("first");
    for (let i = 0; i < 64; i++) expect(batch.next("c" + i, ["first", "live-" + i])).toBe(true);
    expect(batch.next("c64", ["first"])).toBe(false);
    const cycle = new VisibleHistoryBatch(null);
    expect(cycle.next("a", [])).toBe(true);
    expect(cycle.next("b", [])).toBe(true);
    expect(cycle.next("a", [])).toBe(false);
    expect(new VisibleHistoryBatch("missing").next("c", ["different-thread"])).toBe(false);
  });

  it("fills on open and one earlier click, stopping at errors, mode changes, replacement snapshots and true start", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const load = vi.fn();
    let earlier: (() => void) | undefined;
    function Probe(props: {
      rows: MessagesTimelineRow[];
      concise: boolean;
      history: MessagesTimelineHistoryControls;
    }) {
      earlier = useWorkerHistory("thread", props.concise, props.rows, props.history)?.onLoadEarlier;
      return null;
    }
    let renderer: ReactTestRenderer | undefined;
    async function update(
      historyCursor: string,
      rows: MessagesTimelineRow[],
      override: Partial<MessagesTimelineHistoryControls> = {},
      concise = true,
    ) {
      const view = createElement(Probe, {
        rows,
        concise,
        history: {
          hasMoreHistory: true,
          historyCursor,
          expanded: true,
          loading: false,
          error: null,
          onLoadEarlier: load,
          ...override,
        },
      });
      await act(() => {
        if (renderer) renderer.update(view);
        else renderer = create(view);
      });
    }
    try {
      const latest = page("new");
      await update("0", [], { expanded: false });
      await update("0", [], { expanded: false, loading: true });
      for (let i = 1; i <= 18; i++) await update(String(i), []);
      expect(load).toHaveBeenCalledTimes(19);
      await update("19", latest);
      expect(load).toHaveBeenCalledTimes(19);
      await act(() => earlier?.());
      await update("20", [...latest, ...page("live")]);
      await update("21", [...page("old"), ...latest]);
      expect(load).toHaveBeenCalledTimes(21);
      await update("22", [], { expanded: false });
      expect(load).toHaveBeenCalledTimes(22);
      await update("22", [], { error: "Offline" });
      await update("23", []);
      expect(load).toHaveBeenCalledTimes(22);
      await update("24", [], {}, false);
      expect(load).toHaveBeenCalledTimes(22);
      await update("24", []);
      await update("25", [], { hasMoreHistory: false });
      expect(load).toHaveBeenCalledTimes(23);

      // Work-only pages can fill a screen. Anchor the click on the first
      // visible warning and ignore replies arriving after that boundary.
      const warnings = visibleWorkerRows(
        project(
          Array.from({ length: 12 }, (_, i) =>
            message("warning-" + i, "system", "Disk capacity exceeded on volume " + i),
          ),
        ),
      );
      expect(warnings.filter((row) => row.kind === "work")).toHaveLength(12);
      await update("c1", warnings, { expanded: false, generation: 1 });
      expect(load).toHaveBeenCalledTimes(23);
      await act(() => earlier?.());
      await update("c2", [...warnings, ...page("live")], { generation: 1 });
      expect(load).toHaveBeenCalledTimes(25);
      await update("c3", [...page("old"), ...warnings], { generation: 1 });
      expect(load).toHaveBeenCalledTimes(25);

      // A replacement can reuse the cursor before the first page arrives.
      await update("c1", warnings, { expanded: false, generation: 2 });
      await update("c1", [], { expanded: false, generation: 3 });
      await update("c1", [], { expanded: false, generation: 3, loading: true });
      await update("c1", [], { expanded: false, generation: 4 });
      await update("c1", [], { expanded: false, generation: 4 });
      expect(load).toHaveBeenCalledTimes(27);
    } finally {
      await act(() => renderer?.unmount());
      vi.unstubAllGlobals();
    }
  });
});
