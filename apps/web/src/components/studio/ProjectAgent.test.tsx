import { describe, it, expect, vi } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  RunId,
  type ModelSelection,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import {
  askPersiTip,
  belongsToProject,
  projectAgentKey,
  projectTurn,
  watchAgentReply,
  openDecision,
} from "./ProjectAgent.logic";

const projectId = ProjectId.make("project");
const threadId = ThreadId.make("thread");
const environmentId = EnvironmentId.make("machine");
const messageId = MessageId.make("mine");
const runId = RunId.make("own-run");
const scope = { projectId, environmentId, coordinator: ThreadId.make("coordinator") };
const shell = { id: threadId, projectId, environmentId } as EnvironmentThreadShell;

describe("Project conversations", () => {
  it("names the project in the Ask Persi tooltip, or says this project", () => {
    expect(askPersiTip("Notes app")).toBe("Ask Persi about Notes app");
    expect(askPersiTip("  ")).toBe("Ask Persi about this project");
    expect(askPersiTip(null)).toBe("Ask Persi about this project");
  });
  it("separates machines, moved threads, coordinators and projects with the same title", () => {
    const other = EnvironmentId.make("other");
    expect(projectAgentKey(scope)).not.toBe(projectAgentKey({ ...scope, environmentId: other }));
    expect(belongsToProject(scope, threadId, shell)).toBe(true);
    for (const foreign of [
      { environmentId: other },
      { executionMachineId: other },
      { archivedAt: "now" },
      { projectId: ProjectId.make("another") },
    ]) {
      expect(belongsToProject(scope, threadId, { ...shell, ...foreign })).toBe(false);
    }
    expect(belongsToProject({ ...scope, coordinator: threadId }, threadId, shell)).toBe(false);
  });
  it("launches in the project with mandatory worktree when configured and resumes by id only", () => {
    const request = {
      projectId,
      threadId,
      messageId,
      text: "Read the project",
      model: { model: "configured" } as ModelSelection,
      first: true,
      tracks: true,
      createdAt: "now",
      worktree: { root: "/test", fromOrigin: true, branch: "feature/notes" },
    };
    expect(projectTurn(request)).toMatchObject({
      runtimeMode: "approval-required",
      modelUnnamed: true,
      bootstrap: {
        createThread: { projectId, runtimeMode: "approval-required" },
        prepareWorktree: {
          projectCwd: "/test",
          baseBranch: "feature/notes",
          startFromOrigin: true,
          requireWorktree: true,
        },
      },
    });
    expect(() =>
      projectTurn({ ...request, worktree: { ...request.worktree, branch: null } }),
    ).toThrow("current branch");
    const next = projectTurn({ ...request, first: false });
    expect(next).not.toHaveProperty("bootstrap");
    expect(next.threadId).toBe(threadId);
    expect(next.dispatchMode).toBe("start");
  });
});

function follow() {
  const cancel = new AbortController();
  const interrupt = vi.fn();
  let view: OrchestrationV2ThreadProjection | undefined;
  let notify = () => {};
  const remove = vi.fn();
  const answer = watchAgentReply({
    threadId,
    projectId,
    messageId,
    signal: cancel.signal,
    read: () => view,
    interrupt,
    subscribe: (observer) => {
      notify = observer;
      return remove;
    },
  });
  const emit = (status: string, data: object = {}) => {
    view = {
      thread: { id: threadId, projectId },
      runtimeRequests: [],
      runs: [
        { id: "unrelated", userMessageId: "theirs", status: "running" },
        { id: runId, userMessageId: messageId, status },
      ],
      messages: [{ role: "assistant", runId: "unrelated", text: "private" }],
      ...data,
    } as unknown as OrchestrationV2ThreadProjection;
    notify();
  };
  return { answer, cancel, interrupt, remove, emit };
}
describe("Project voice ownership", () => {
  it("waits for the final message on the exact run, even when another turn finishes first", async () => {
    const x = follow();
    x.emit("running");
    x.emit("completed");
    expect(x.remove).not.toHaveBeenCalled();
    x.emit("completed", {
      messages: [
        { role: "assistant", runId, text: "mine" },
        { role: "assistant", runId: "other", text: "foreign" },
      ],
    });
    await expect(x.answer).resolves.toBe("mine");
    expect(x.remove).toHaveBeenCalledOnce();
  });
  it("resumes after a completed tool-only turn and releases the listener", async () => {
    vi.useFakeTimers();
    try {
      const x = follow();
      x.emit("completed");
      vi.advanceTimersByTime(4000);
      await expect(x.answer).resolves.toBeNull();
      expect(x.remove).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it("never routes a pending permission or question through a spoken answer", async () => {
    const x = follow();
    x.emit("running", { runtimeRequests: [{ status: "pending", kind: "command" }] });
    await expect(x.answer).resolves.toBe(openDecision);
    x.cancel.abort();
    expect(x.interrupt).not.toHaveBeenCalled();
  });
  it("on early hangup waits for the sent request id, never the thread's latest run", async () => {
    const x = follow();
    x.cancel.abort();
    await expect(x.answer).resolves.toBeNull();
    expect(x.remove).not.toHaveBeenCalled();
    x.emit("running", { runs: [{ id: "other", userMessageId: "theirs", status: "running" }] });
    expect(x.interrupt).not.toHaveBeenCalled();
    x.emit("starting");
    expect(x.remove).toHaveBeenCalledOnce();
    expect(x.interrupt).toHaveBeenCalledExactlyOnceWith(runId);
  });
});
