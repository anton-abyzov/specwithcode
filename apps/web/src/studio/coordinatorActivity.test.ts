import { describe, expect, it } from "vite-plus/test";

import {
  checkedWakeReplies,
  coordinatorConversationView,
  groupCheckedWakes,
  isStatusOnlyReply,
  runActivity,
  summarizeRunItems,
  conciseActivityGroups,
  type ActivityItem,
  type ActivityMessage,
  type WakeReplyMessage,
} from "./coordinatorActivity";

let ordinal = 0;
const item = (fields: Partial<ActivityItem> & Pick<ActivityItem, "type">): ActivityItem => {
  ordinal += 1;
  return {
    id: `item-${ordinal}`,
    runId: "run-1",
    ordinal,
    status: "completed",
    ...fields,
  };
};
const message = (
  id: string,
  role: ActivityMessage["role"],
  runId: string | null,
  notice = false,
): ActivityMessage => ({ id, role, runId, notice });

describe("summarizeRunItems", () => {
  it("counts each kind of step in past tense", () => {
    expect(
      summarizeRunItems([
        item({ type: "subagent" }),
        // The wire keeps the started task's id.
        item({
          type: "dynamic_tool",
          toolName: "mcp__studio__delegate_task",
          output: { taskId: "node:worker" },
        }),
        item({ type: "command_execution", input: "npm test" }),
        item({ type: "command_execution", input: "npm run build" }),
        item({ type: "dynamic_tool", toolName: "Bash" }),
        item({ type: "file_search", pattern: "TODO" }),
        item({ type: "dynamic_tool", toolName: "Read", input: { file_path: "a.md" } }),
        item({ type: "dynamic_tool", toolName: "Read", input: { file_path: "b.md" } }),
        item({ type: "dynamic_tool", toolName: "Read", input: { file_path: "a.md" } }),
        item({ type: "dynamic_tool", toolName: "Grep" }),
        item({ type: "dynamic_tool", toolName: "Glob" }),
      ]),
    ).toBe("Started 2 workers, ran 3 commands, read 2 files and searched code 3 times");
  });

  it("leaves out a worker's own items", () => {
    expect(
      summarizeRunItems([
        item({ type: "command_execution", input: "ls" }),
        item({ type: "command_execution", input: "pwd", parentItemId: "item-x" }),
      ]),
    ).toBe("Ran 1 command");
  });
});

describe("runActivity", () => {
  // As the client receives it: the Studio tool call with its compact result, then
  // the worker the host recorded for that call.
  const delegated = (taskId: string) => [
    item({
      type: "dynamic_tool",
      toolName: "mcp__studio-code__delegate_task",
      input: { title: "Smoke check", task: "Reply with the word OK." },
      output: { taskId },
    }),
    item({
      type: "subagent",
      subagentId: taskId,
      childThreadId: `thread:${taskId}`,
      prompt: "Reply with the word OK.",
    }),
  ];

  it("counts a worker started through a Studio tool once", () => {
    const activity = runActivity("run-1", [
      ...delegated("node:smoke"),
      item({ type: "dynamic_tool", toolName: "mcp__studio-code__task_status", input: {} }),
    ]);
    expect(activity?.summary).toBe("Started 1 worker and checked threads");
    expect(activity?.steps.map(({ label, detail }) => [label, detail])).toEqual([
      ["Started a worker", "Smoke check"],
      ["Checked the project's threads", undefined],
    ]);
  });

  it("does not count a launch that needed SpecWeave as a started worker", () => {
    const needs = (output: unknown) =>
      item({ type: "dynamic_tool", toolName: "mcp__studio-code__delegate_task", output });
    // The compact wire result keeps only ids, so the refusal arrives with no
    // output at all; a full result in tests may still be empty.
    expect(
      summarizeRunItems([
        item({ type: "dynamic_tool", toolName: "mcp__studio-code__delegate_task" }),
      ]),
    ).toBe("Used 1 other tool");
    expect(summarizeRunItems([needs({})])).toBe("Used 1 other tool");
    // Still running: no answer yet, so it may still start one.
    expect(
      summarizeRunItems([
        item({
          type: "dynamic_tool",
          toolName: "mcp__studio-code__delegate_task",
          status: "running",
        }),
      ]),
    ).toBe("Started 1 worker");
    expect(
      summarizeRunItems([
        needs({ launched: false, needs: "specweave", message: "SpecWeave is not set up" }),
        needs({ structuredContent: { launched: false, needs: "specweave" } }),
      ]),
    ).toBe("Used 2 other tools");
    expect(summarizeRunItems([...delegated("node:a").slice(0, 1), needs({})])).toBe(
      "Started 1 worker and used 1 other tool",
    );
  });

  it("keeps a worker the tool call did not start", () => {
    const activity = runActivity("run-1", [
      ...delegated("node:smoke").slice(0, 1),
      item({ type: "subagent", subagentId: "node:other", prompt: "Review the docs" }),
      item({ type: "subagent", prompt: "Native subagent" }),
    ]);
    expect(activity?.summary).toBe("Started 3 workers");
  });

  it("lists steps in order with a short detail and failures marked", () => {
    const long = "x".repeat(400);
    const activity = runActivity("run-1", [
      item({ type: "reasoning", text: "Look   at\nthe repo", ordinal: 1 }),
      item({
        type: "command_execution",
        input: "npm test\n--watch=false",
        ordinal: 2,
        exitCode: 1,
      }),
      item({ type: "file_change", fileName: "src/a.ts", ordinal: 3 }),
      item({ type: "command_execution", input: long, ordinal: 4 }),
      item({ type: "command_execution", input: "ls", runId: "run-2", ordinal: 5 }),
      item({ type: "assistant_message", ordinal: 6 }),
    ]);
    expect(activity?.summary).toBe("Ran 2 commands and changed 1 file");
    expect(activity?.steps.map(({ label, detail, failed }) => ({ label, detail, failed }))).toEqual(
      [
        { label: "Thought", detail: "Look at the repo", failed: false },
        { label: "Ran a command", detail: "npm test", failed: true },
        { label: "Edited a file", detail: "src/a.ts", failed: false },
        { label: "Ran a command", detail: `${"x".repeat(199)}…`, failed: false },
      ],
    );
  });
});

describe("coordinatorConversationView", () => {
  const messages = [
    message("user-1", "user", "run-1"),
    message("note-1", "assistant", "run-1"),
    message("report", "assistant", "run-1", true),
    message("answer-1", "assistant", "run-1"),
    message("user-2", "user", "run-2"),
    message("note-2", "assistant", "run-2"),
    message("latest-2", "assistant", "run-2"),
    message("old", "assistant", null),
  ];
  const turnItems = [
    item({ type: "command_execution", input: "npm test", runId: "run-1" }),
    item({ type: "dynamic_tool", toolName: "Read", runId: "run-2" }),
  ];
  const finished = [
    { id: "run-1", status: "completed" },
    { id: "run-2", status: "completed" },
  ];

  it("changes nothing in normal", () => {
    const view = coordinatorConversationView({
      messages,
      turnItems,
      runs: finished,
      detail: "normal",
    });
    expect(view.activityByMessageId.size).toBe(0);
    expect(view.liveActivity).toBeNull();
  });

  it("attaches a finished run's steps to its last reply in verbose", () => {
    const view = coordinatorConversationView({
      messages,
      turnItems,
      runs: finished,
      detail: "verbose",
    });
    expect(view.activityByMessageId.get("answer-1")?.summary).toBe("Ran 1 command");
    expect(view.activityByMessageId.get("latest-2")?.summary).toBe("Read 1 file");
    expect(view.liveActivity).toBeNull();
  });

  it("shows the running turn's steps as live activity in verbose", () => {
    const view = coordinatorConversationView({
      messages,
      turnItems,
      runs: [finished[0]!, { id: "run-2", status: "running" }],
      detail: "verbose",
    });
    expect(view.liveActivity?.runId).toBe("run-2");
    expect(view.activityByMessageId.has("latest-2")).toBe(false);
    expect(view.activityByMessageId.has("answer-1")).toBe(true);
  });
});

it("keeps failed steps and changes separate from routine checks", () => {
  const rows = ["read", "edit", "failure", "last"].map((id) => ({ id, runId: id, empty: true }));
  const groups = conciseActivityGroups(
    rows,
    rows.map(({ id }) =>
      item({
        runId: id,
        type: id === "edit" ? "file_change" : "command_execution",
        exitCode: id === "failure" ? 1 : 0,
      }),
    ),
    new Set(),
  );
  expect(groups.get("read")?.activities).toHaveLength(1);
  expect(groups.get("edit")?.activities[0]?.summary).toBe("Changed 1 file");
  expect(groups.get("failure")?.activities[0]?.summary).toContain("Step failed");
  expect(groups.get("last")?.activities).toHaveLength(1);
});

describe("coordinatorConversationView cost", () => {
  it("reads turn items a bounded number of times however many runs there are", () => {
    const runs = Array.from({ length: 300 }, (_, index) => ({
      id: `run-${index}`,
      status: "completed",
    }));
    const messages = runs.map((run) => message(`answer-${run.id}`, "assistant", run.id));
    let reads = 0;
    const turnItems = runs.flatMap((run) =>
      Array.from({ length: 40 }, (_, index) => {
        const value = item({ type: "command_execution", input: "ls", runId: run.id });
        return new Proxy(value, {
          get(target, key, receiver) {
            if (key === "runId" && index === 0) reads += 1;
            return Reflect.get(target, key, receiver);
          },
        });
      }),
    );
    const view = coordinatorConversationView({ messages, turnItems, runs, detail: "verbose" });
    expect(view.activityByMessageId.size).toBe(300);
    // Grouping reads each item's run a few times; filtering per run would read it
    // 300 times each, 90,000 in all.
    expect(reads).toBeLessThan(300 * 10);
  });
});

describe("checkedWakeReplies", () => {
  const worker = "[1209 skill authoring (app worktree)](studio://thread/mcp%3A6742c6aa)";
  const wake = (id: string, runId: string): WakeReplyMessage => ({
    id,
    role: "user",
    runId,
    text: `Worker ${worker} finished: completed. Read it with studio_thread_read.`,
    createdBy: "agent",
    wake: true,
    notification: { summary: `${worker} reported back.` },
  });
  const reply = (id: string, runId: string, text: string): WakeReplyMessage => ({
    id,
    role: "assistant",
    runId,
    text,
    createdBy: "agent",
    wake: false,
  });

  // The coordinator's replies to the 1209 worker's wakes on November 6.
  const statusOnly = [
    `${worker} is still running: the skill-authoring fixes (PR #1430) pass their tests and builds, and the review and CI are still going. The skill panel redesign starts after it merges.`,
    `No change: PR #1430's checks are still running, and the three cancelled checks were from an older run. ${worker} is watching the rerun.`,
    "PR #1430's web build passed; the remaining checks and the review are still running.",
  ];

  it("folds the status-only replies of November 6 into one checked line each", () => {
    const messages = statusOnly.flatMap((text, index) => [
      wake(`wake-${index}`, `run-${index}`),
      reply(`reply-${index}`, `run-${index}`, text),
    ]);
    const checked = checkedWakeReplies(messages);
    expect([...checked.keys()]).toEqual(["reply-0", "reply-1", "reply-2"]);
    expect(checked.get("reply-1")).toEqual({
      threadId: "mcp:6742c6aa",
      title: "1209 skill authoring (app worktree)",
    });
  });

  it("keeps news, questions and replies to a person", () => {
    for (const text of [
      "PR #1430 merged and the release is next.",
      "PR #1430's server shard failed: `ProjectWorkspace.test.tsx` times out.",
      "Checks are still running. Should I merge once they pass?",
      "The review is still running and is blocked on your approval.",
      "Still waiting on the decision about the migration.",
      "Checks are green; still waiting for someone to merge.",
      "The worker is still waiting: its usage limit resets at 3 PM.",
      "Still running, but the sign in expired.",
    ])
      expect(isStatusOnlyReply(text)).toBe(false);
    expect(isStatusOnlyReply("")).toBe(false);

    const person: WakeReplyMessage = { ...wake("ask", "run-1"), wake: false, createdBy: "user" };
    const checked = checkedWakeReplies([
      wake("wake", "run-1"),
      person,
      reply("answer", "run-1", statusOnly[2]!),
    ]);
    expect(checked.size).toBe(0);
  });

  it("keeps a run whose earlier reply had news, or whose reply carries files", () => {
    const earlier = checkedWakeReplies([
      wake("wake", "run-1"),
      reply("first", "run-1", "PR #1430 checks failed; I asked the worker to fix them."),
      reply("last", "run-1", "Sent it; the worker is still running."),
    ]);
    expect(earlier.size).toBe(0);
    const files = checkedWakeReplies([
      wake("wake", "run-1"),
      { ...reply("last", "run-1", statusOnly[2]!), attachmentCount: 1 },
    ]);
    expect(files.size).toBe(0);
  });

  it("checks every status reply and ignores an empty tail", () => {
    const checked = checkedWakeReplies([
      wake("w", "r"),
      reply("a", "r", statusOnly[0]!),
      reply("b", "r", statusOnly[1]!),
      reply("c", "r", " "),
    ]);
    expect([...checked.keys()]).toEqual(["a", "b"]);
  });

  it("keeps the run open when the last reply reports failure", () => {
    const checked = checkedWakeReplies([
      wake("wake", "run-1"),
      reply("first", "run-1", statusOnly[2]!),
      reply("last", "run-1", "PR #1430 failed its Windows check."),
    ]);
    expect(checked.size).toBe(0);
  });
});

describe("groupCheckedWakes", () => {
  const skills = { threadId: "skills", title: "1209 skill authoring" };
  const docs = { threadId: "docs", title: "Docs site" };
  it("shows checked lines in a row about one worker as one line", () => {
    const checked = new Map([
      ["r2", skills],
      ["r3", skills],
      ["r4", skills],
      ["r5", docs],
      ["r7", skills],
    ]);
    const groups = groupCheckedWakes(["r1", "r2", "r3", "r4", "r5", "r6", "r7"], checked);
    expect(groups.get("r1")).toBeUndefined();
    expect(groups.get("r3")).toEqual({ leaderId: "r2", worker: skills, count: 3 });
    expect(groups.get("r5")).toEqual({ leaderId: "r5", worker: docs, count: 1 });
    // A reply in between starts a new line.
    expect(groups.get("r7")).toEqual({ leaderId: "r7", worker: skills, count: 1 });
  });
  it("never merges workers it knows only as a worker", () => {
    const unknown = { threadId: null, title: "a worker" };
    const groups = groupCheckedWakes(
      ["r1", "r2"],
      new Map([
        ["r1", unknown],
        ["r2", unknown],
      ]),
    );
    expect(groups.get("r2")).toEqual({ leaderId: "r2", worker: unknown, count: 1 });
  });
});

it("never replays answered work and keeps requests out of routine groups", () => {
  const ids = ["answered", "first", "next", "approval", "question", "last"];
  const rows = ids.map((id) => ({ id, runId: id, empty: true }));
  const groups = conciseActivityGroups(
    [{ id: "result", runId: "answered", empty: false, answered: true }, ...rows],
    [
      ...ids
        .filter((id) => id !== "approval")
        .map((runId) => item({ runId, type: "command_execution" })),
      item({ type: "file_change", parentItemId: "child", runId: "first" }),
      item({ type: "approval_request", runId: "approval" }),
      item({ type: "user_input_request", runId: "question" }),
    ],
    new Set(),
  );
  expect(groups.get("answered")).toBeNull();
  expect(groups.get("first")?.activities.map((x) => x.runId)).toEqual(["first", "next"]);
  expect(groups.get("approval")?.activities[0]?.summary).toBe("Requested approval");
  expect(groups.get("question")?.activities[0]?.summary).toContain("Asked a question");
  expect(groups.get("last")?.activities).toHaveLength(1);
});
