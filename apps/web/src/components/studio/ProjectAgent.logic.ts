import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  OrchestrationV2ThreadProjection,
  ProjectId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";

type Scope = { environmentId: EnvironmentId; projectId: ProjectId; coordinator: ThreadId | null };
export function projectAgentKey(scope: Scope) {
  return (
    "persi.project-agent.v1." +
    encodeURIComponent(JSON.stringify([scope.environmentId, scope.projectId]))
  );
}

export function belongsToProject(scope: Scope, id: ThreadId, shell: EnvironmentThreadShell | null) {
  return (
    shell !== null &&
    shell.id === id &&
    id !== scope.coordinator &&
    shell.projectId === scope.projectId &&
    shell.environmentId === scope.environmentId &&
    !shell.archivedAt &&
    !shell.movedTo &&
    shell.createdBy !== "agent" &&
    (!shell.executionMachineId || shell.executionMachineId === scope.environmentId)
  );
}

export function needsDecision(
  shell: EnvironmentThreadShell | null,
  view?: OrchestrationV2ThreadProjection,
) {
  return !!(
    shell?.hasPendingApprovals ||
    shell?.hasPendingUserInput ||
    view?.runtimeRequests.some(
      (item) => item.status === "pending" && item.kind !== "dynamic_tool_call",
    )
  );
}

export const openDecision = "Persi needs your input. Open the thread to review it.";
export const running = new Set(["starting", "preparing", "queued", "running", "waiting"]);

export function projectTurn(input: {
  projectId: ProjectId;
  threadId: ThreadId;
  messageId: MessageId;
  text: string;
  model: ModelSelection;
  first: boolean;
  tracks: boolean;
  createdAt: string;
  worktree: { root: string; fromOrigin: boolean } | null;
}) {
  const { projectId, threadId, messageId, text, model, first, createdAt, worktree } = input;
  const common = {
    runtimeMode: "approval-required" as const,
    interactionMode: "default" as const,
    createdAt,
    modelSelection: model,
  };
  return {
    ...common,
    threadId,
    dispatchMode: "start" as const,
    message: { messageId, role: "user" as const, text, attachments: [] },
    ...(first
      ? {
          modelUnnamed: input.tracks,
          bootstrap: {
            createThread: {
              ...common,
              projectId,
              title: "Ask Persi",
              branch: null,
              worktreePath: null,
            },
            ...(worktree
              ? {
                  prepareWorktree: {
                    projectCwd: worktree.root,
                    baseBranch: "HEAD",
                    requireWorktree: true,
                    startFromOrigin: worktree.fromOrigin,
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}

// The visible thread can receive notifications, other users' messages and retries.
// Never speak a nearby turn, infer its owner from text, or interrupt the latest run.
export function watchAgentReply(input: {
  threadId: ThreadId;
  projectId: ProjectId;
  messageId: MessageId;
  signal: AbortSignal;
  read: () => OrchestrationV2ThreadProjection | undefined;
  subscribe: (observe: () => void) => () => void;
  interrupt: (runId: RunId) => void;
}) {
  const { signal, threadId, projectId, messageId } = input;
  return new Promise<string | null>((resolve, reject) => {
    let stopped = false;
    let owned: RunId | undefined;
    let unsubscribe: (() => void) | undefined;
    let deadline: ReturnType<typeof setTimeout>;
    const finish = (reply: string | null, error?: string) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(deadline);
      signal.removeEventListener("abort", observe);
      unsubscribe?.();
      if (error) reject(new Error(error));
      else resolve(reply);
    };
    function observe() {
      if (stopped) return;
      const view = input.read();
      if (!view) return;
      if (view.thread.id !== threadId || view.thread.projectId !== projectId) {
        finish(null, "The project changed. Open the original thread.");
        return;
      }
      const run = view.runs.find(
        (r) => r.userMessageId === messageId && (!owned || r.id === owned),
      );
      if (!run) return;
      owned = run.id;
      if (signal.aborted) {
        finish(null);
        if (running.has(run.status)) input.interrupt(run.id);
        return;
      }
      if (needsDecision(null, view) || run.status === "waiting") {
        finish(openDecision);
        return;
      }
      if (running.has(run.status)) return;
      if (run.status !== "completed") {
        finish(null, "The request stopped. Open the thread for details.");
        return;
      }
      const reply = view.messages.findLast(
        (m) => m.runId === run.id && m.role === "assistant" && !m.streaming,
      );
      if (reply) finish(reply.text);
    }
    // Keep observing a just-dispatched request after hangup until its exact run id arrives.
    deadline = setTimeout(() => finish(null, "Check the thread for the result."), 300_000);
    signal.addEventListener("abort", observe, { once: true });
    unsubscribe = input.subscribe(observe);
    if (stopped) unsubscribe();
    else observe();
  });
}
