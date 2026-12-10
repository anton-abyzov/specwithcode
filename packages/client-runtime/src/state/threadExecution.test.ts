import {
  TurnItemId,
  NodeId,
  MessageId,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderSessionId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2RunStatus,
  type OrchestrationV2Subagent,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { usageLimitBlockedRun } from "@specweave-studio/shared/orchestrationV2ThreadError";
import { describe, expect, it } from "vite-plus/test";

import { v2Projection } from "./orchestrationV2TestFixtures.ts";
import {
  presentPendingBackgroundWork,
  presentProviderGoal,
  deriveReportedModelSelection,
  deriveLatestThreadRun,
  deriveProviderSubagentStatus,
  formatModelSelectionEffort,
  formatProviderSubagentStatus,
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadRuntime,
  threadRuntimeHasInterruptibleRun,
} from "./threadExecution.ts";
import { threadRuntimeCanArchive, type ThreadRuntimeSummary } from "./models.ts";

const now = DateTime.makeUnsafe("2026-07-28T10:00:00.000Z");

function run(id: string, ordinal: number, status: OrchestrationV2RunStatus) {
  return {
    id: RunId.make(id),
    threadId: v2Projection.thread.id,
    ordinal,
    providerInstanceId: v2Projection.thread.providerInstanceId,
    modelSelection: v2Projection.thread.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message-${id}`),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: now,
    startedAt: status === "queued" ? null : now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
}

describe("thread execution presentation", () => {
  it("derives the current root failure without inheriting errors from children or previous runs", () => {
    const failed = { ...run("limited", 1, "failed"), rootNodeId: NodeId.make("root") };
    const item = {
      id: TurnItemId.make("limit-error"),
      threadId: v2Projection.thread.id,
      runId: failed.id,
      nodeId: failed.rootNodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      type: "error" as const,
      status: "failed" as const,
      title: "Usage limit reached",
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      failure: {
        class: "usage_limit" as const,
        message: "Plan limit reached",
        code: "usageLimitExceeded",
        retryable: null,
      },
    };
    const projection = { ...v2Projection, runs: [failed], turnItems: [item] };
    expect(deriveThreadRuntime(projection)).toMatchObject({
      lastError: "Plan limit reached",
      lastErrorClass: "usage_limit",
    });
    expect(
      deriveThreadRuntime({
        ...projection,
        turnItems: [{ ...item, nodeId: NodeId.make("child") }],
      }),
    ).toMatchObject({ lastError: null, lastErrorClass: null });
    expect(
      deriveThreadRuntime({
        ...projection,
        runs: [{ ...failed, rootNodeId: NodeId.make("new-root") }],
      }),
    ).toMatchObject({ lastError: null, lastErrorClass: null });
    expect(
      deriveThreadRuntime({ ...projection, runs: [failed, run("new", 2, "running")] }),
    ).toMatchObject({ status: "running", lastError: null, lastErrorClass: null });
  });

  it("dates a failure by its run's end and drops a session error a later run outlived", () => {
    const completedAt = DateTime.makeUnsafe("2026-07-28T09:30:00.000Z");
    const failed = {
      ...run("failed", 1, "failed"),
      rootNodeId: NodeId.make("root"),
      completedAt,
    };
    const item = {
      id: TurnItemId.make("transport-error"),
      threadId: v2Projection.thread.id,
      runId: failed.id,
      nodeId: failed.rootNodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      type: "error" as const,
      status: "failed" as const,
      title: "Provider error",
      startedAt: now,
      completedAt,
      updatedAt: completedAt,
      failure: {
        class: "transport_error" as const,
        message: "The response stream disconnected.",
        code: null,
        retryable: null,
      },
    };
    expect(
      deriveThreadRuntime({ ...v2Projection, runs: [failed], turnItems: [item] }),
    ).toMatchObject({
      lastError: "The response stream disconnected.",
      lastErrorAt: "2026-07-28T09:30:00.000Z",
    });
    const session = {
      id: ProviderSessionId.make("session-1"),
      driver: ProviderDriverKind.make("claudeAgent"),
      providerInstanceId: v2Projection.thread.providerInstanceId,
      status: "error" as const,
      cwd: "/tmp/project",
      model: null,
      capabilities: {} as never,
      createdAt: now,
      updatedAt: now,
      lastError: "Provider runtime failed.",
    };
    expect(
      deriveThreadRuntime({
        ...v2Projection,
        runs: [{ ...run("done", 1, "completed"), completedAt: now }],
        providerSessions: [session],
      }),
    ).toMatchObject({ lastError: null, lastErrorAt: null });
  });

  it("counts a wake run's activity from the start of the work it continues", () => {
    const workStartedAt = DateTime.makeUnsafe("2026-07-28T09:20:00.000Z");
    const wake = { ...run("wake", 2, "running"), workStartedAt };
    expect(
      deriveThreadRuntime({ ...v2Projection, runs: [run("prompt", 1, "completed"), wake] })
        ?.activityStartedAt,
    ).toBe("2026-07-28T09:20:00.000Z");
    expect(
      deriveThreadRuntime({ ...v2Projection, runs: [run("prompt", 1, "running")] })
        ?.activityStartedAt,
    ).toBe("2026-07-28T10:00:00.000Z");
  });

  it("keeps a subscription limit visible while later messages stay queued", () => {
    const failed = {
      ...run("limited", 1, "failed"),
      rootNodeId: NodeId.make("root"),
      completedAt: now,
    };
    const queued = run("queued", 2, "queued");
    const item = {
      id: TurnItemId.make("limit-error"),
      threadId: v2Projection.thread.id,
      runId: failed.id,
      nodeId: failed.rootNodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      type: "error" as const,
      status: "failed" as const,
      title: "Usage limit reached",
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      failure: {
        class: "usage_limit" as const,
        message: "Plan limit reached",
        code: "usageLimitExceeded",
        retryable: null,
      },
    };
    const projection = { ...v2Projection, runs: [failed, queued], turnItems: [item] };

    expect(deriveLatestThreadRun(projection)?.runId).toBe(failed.id);
    expect(deriveThreadActivityRun(projection)?.runId).toBe(failed.id);
    expect(deriveThreadRuntime(projection)).toMatchObject({
      status: "failed",
      lastError: "Plan limit reached",
      lastErrorClass: "usage_limit",
    });
    const cancelledQueued = {
      ...run("cancelled-queued", 3, "cancelled"),
      startedAt: null,
      completedAt: now,
    };
    expect(
      usageLimitBlockedRun([failed, queued, cancelledQueued], projection.turnItems, null)?.id,
    ).toBe(failed.id);
    expect(
      deriveThreadRuntime({ ...projection, runs: [failed, queued, cancelledQueued] }),
    ).toMatchObject({ status: "failed", lastErrorClass: "usage_limit" });
    expect(
      deriveThreadRuntime({
        ...projection,
        turnItems: [{ ...item, failure: { ...item.failure, class: "provider_error" as const } }],
      }),
    ).toMatchObject({ status: "queued", lastErrorClass: null });
  });

  it("keeps live activity attached to an executing run when a newer run is queued", () => {
    const runningRun = run("run-running", 1, "running");
    const queuedRun = run("run-queued", 2, "queued");
    const projection = { ...v2Projection, runs: [queuedRun, runningRun], updatedAt: now };

    expect(deriveLatestThreadRun(projection)?.runId).toBe(queuedRun.id);
    expect(deriveThreadActivityRun(projection)).toMatchObject({
      runId: runningRun.id,
      status: "running",
    });

    const runtime = deriveThreadRuntime(projection);
    expect(runtime).toMatchObject({
      status: "running",
      activeRunId: runningRun.id,
    });
    expect(threadRuntimeHasInterruptibleRun(runtime)).toBe(true);
  });

  it("presents a held queue as the stopped run instead of queued work", () => {
    const interrupted = { ...run("run-interrupted", 1, "interrupted"), completedAt: now };
    const held = { ...run("run-held", 2, "queued"), queueHeld: true };
    const projection = { ...v2Projection, runs: [interrupted, held], updatedAt: now };

    expect(deriveLatestThreadRun(projection)?.runId).toBe(interrupted.id);
    expect(deriveThreadActivityRun(projection)?.runId).toBe(interrupted.id);
    expect(deriveThreadRuntime(projection)).toMatchObject({
      status: "interrupted",
      activeRunId: null,
    });

    // Resuming clears the hold, and the run reads as queued until it starts.
    const resumed = { ...projection, runs: [interrupted, { ...held, queueHeld: false }] };
    expect(deriveThreadRuntime(resumed)).toMatchObject({ status: "queued" });

    // Recovery can hold a first message before any run executed; it is not work.
    const onlyHeld = {
      ...projection,
      runs: [held],
      thread: { ...projection.thread, activeProviderThreadId: null },
    };
    expect(deriveLatestThreadRun(onlyHeld)).toBeNull();
    expect(deriveThreadRuntime(onlyHeld)).toBeNull();
  });

  it("does not expose a queued-only run as interruptible", () => {
    const queuedRun = run("run-queued", 1, "queued");
    const projection = { ...v2Projection, runs: [queuedRun], updatedAt: now };

    expect(deriveThreadActivityRun(projection)).toMatchObject({
      runId: queuedRun.id,
      status: "queued",
    });

    const runtime = deriveThreadRuntime(projection);
    expect(runtime).toMatchObject({
      status: "queued",
      activeRunId: null,
    });
    expect(threadRuntimeHasInterruptibleRun(runtime)).toBe(false);
  });

  it("keeps checkpoint-wait activity visible without exposing a non-functional interrupt", () => {
    const waitingRun = run("run-waiting", 1, "waiting");
    const projection = { ...v2Projection, runs: [waitingRun], updatedAt: now };

    expect(deriveThreadActivityRun(projection)).toMatchObject({
      runId: waitingRun.id,
      status: "waiting",
    });

    const runtime = deriveThreadRuntime(projection);
    expect(runtime).toMatchObject({
      status: "waiting",
      activeRunId: null,
    });
    expect(threadRuntimeHasInterruptibleRun(runtime)).toBe(false);
  });

  it("does not expose a stale active run after the runtime parks at idle", () => {
    const runtime = {
      status: "idle" as const,
      activeRunId: RunId.make("run-stale"),
      providerInstanceId: v2Projection.thread.providerInstanceId,
      providerName: null,
      lastError: null,
      updatedAt: DateTime.formatIso(now),
    };

    expect(threadRuntimeHasInterruptibleRun(runtime)).toBe(false);
  });

  it.each(["preparing", "starting"] as const)("keeps an active %s run interruptible", (status) => {
    const runtime = {
      status,
      activeRunId: RunId.make(`run-${status}`),
      providerInstanceId: v2Projection.thread.providerInstanceId,
      providerName: null,
      lastError: null,
      updatedAt: DateTime.formatIso(now),
    };

    expect(threadRuntimeHasInterruptibleRun(runtime)).toBe(true);
  });
});

describe("deriveRunlessWorkStartedAt", () => {
  const later = DateTime.makeUnsafe("2026-07-28T10:05:00.000Z");
  const rootTurn = (
    status: OrchestrationV2ExecutionNode["status"],
    startedAt = now,
  ): OrchestrationV2ExecutionNode => ({
    id: NodeId.make("child-root"),
    threadId: v2Projection.thread.id,
    runId: null,
    parentNodeId: null,
    rootNodeId: NodeId.make("child-root"),
    kind: "root_turn",
    status,
    countsForRun: false,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt,
    completedAt: null,
  });

  const nativeChild = {
    ...v2Projection,
    thread: {
      ...v2Projection.thread,
      creationSource: "provider" as const,
      lineage: {
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent" as const,
        rootThreadId: ThreadId.make("parent"),
      },
    },
  };

  it("times a provider-native subagent from its runless root turn while it works", () => {
    const projection = { ...nativeChild, nodes: [rootTurn("running", later)] };
    expect(deriveRunlessWorkStartedAt(projection)).toBe("2026-07-28T10:05:00.000Z");
    // The subagent has no run, so it stays unstoppable and unqueueable.
    expect(deriveThreadRuntime(projection)).toBeNull();
  });

  it.each(["completed", "cancelled", "failed", "interrupted", "idle"] as const)(
    "is idle once the subagent is %s",
    (status) => {
      expect(deriveRunlessWorkStartedAt({ ...nativeChild, nodes: [rootTurn(status)] })).toBe(null);
    },
  );

  it("ignores root turns that belong to a run, and threads the provider does not run", () => {
    const owned = { ...rootTurn("running"), runId: RunId.make("run-1") };
    expect(deriveRunlessWorkStartedAt({ ...nativeChild, nodes: [owned] })).toBeNull();
    expect(
      deriveRunlessWorkStartedAt({ ...v2Projection, nodes: [rootTurn("running")] }),
    ).toBeNull();
  });
});

describe("deriveProviderSubagentStatus", () => {
  const root = {
    id: NodeId.make("child-root"),
    threadId: v2Projection.thread.id,
    runId: null,
    parentNodeId: null,
    rootNodeId: NodeId.make("child-root"),
    kind: "root_turn" as const,
    status: "completed" as const,
    countsForRun: false,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: now,
    completedAt: now,
  };
  const child = (creationSource: "provider" | "mcp") => ({
    ...v2Projection,
    thread: {
      ...v2Projection.thread,
      creationSource,
      lineage: {
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent" as const,
        rootThreadId: ThreadId.make("parent"),
      },
    },
    nodes: [root],
  });

  it("reports the provider's own subagent from its runless root turn", () => {
    expect(deriveProviderSubagentStatus(child("provider"))).toEqual({
      status: "completed",
      startedAt: "2026-07-28T10:00:00.000Z",
      completedAt: "2026-07-28T10:00:00.000Z",
    });
  });

  it("says how long the subagent has worked, or took", () => {
    const startedAt = "2026-07-28T10:00:00.000Z";
    const at = (iso: string) => Date.parse(iso);
    expect(
      formatProviderSubagentStatus(
        { status: "running", startedAt, completedAt: null },
        at("2026-07-28T10:01:05.400Z"),
      ),
    ).toBe("Working 1m 5s");
    expect(
      formatProviderSubagentStatus(
        { status: "completed", startedAt, completedAt: "2026-07-28T10:00:34.000Z" },
        at("2026-07-28T11:00:00.000Z"),
      ),
    ).toBe("Completed in 34s");
    expect(
      formatProviderSubagentStatus(
        { status: "cancelled", startedAt, completedAt: "2026-07-28T10:00:34.000Z" },
        0,
      ),
    ).toBe("Stopped");
    expect(
      formatProviderSubagentStatus({ status: "interrupted", startedAt, completedAt: null }, 0),
    ).toBe("Interrupted, rerun pending");
    expect(formatProviderSubagentStatus(null, 0)).toBe("Starting");
  });

  it("lets the parent's completed record outrank a root turn left running (CMS)", () => {
    const stale = {
      ...child("provider"),
      nodes: [{ ...root, status: "running" as const, completedAt: null }],
    };
    const record = {
      childThreadId: stale.thread.id,
      status: "completed",
      startedAt: now,
      completedAt: DateTime.makeUnsafe("2026-07-28T10:00:34.000Z"),
    } as unknown as OrchestrationV2Subagent;
    expect(deriveProviderSubagentStatus(stale)?.status).toBe("running");
    expect(deriveProviderSubagentStatus(stale, [record])).toEqual({
      status: "completed",
      startedAt: "2026-07-28T10:00:00.000Z",
      completedAt: "2026-07-28T10:00:34.000Z",
    });
    expect(deriveRunlessWorkStartedAt(stale, [record])).toBeNull();
    // A record that still runs is no receipt: the live root decides.
    const open = { ...record, status: "running" } as OrchestrationV2Subagent;
    expect(deriveProviderSubagentStatus(stale, [open])?.status).toBe("running");
  });

  it("says Unknown, with no Working clock, for a remote child whose host does not answer", () => {
    const stale = {
      ...child("provider"),
      nodes: [{ ...root, status: "running" as const, completedAt: null }],
    };
    const running = {
      childThreadId: stale.thread.id,
      status: "running",
      startedAt: now,
      completedAt: null,
    } as unknown as OrchestrationV2Subagent;
    // The cached child shell still has its running root; its machine is remote.
    const thread = {
      id: stale.thread.id,
      environmentId: "m4",
      executionMachineId: "m3",
      runtime: { status: "running" },
      latestRun: null,
      source: { creationSource: "provider" },
    } as never;
    const execution = { thread, unreachable: new Set(["m3"]) };
    const status = deriveProviderSubagentStatus(stale, [running], execution);
    expect(status).toEqual({
      status: "unknown",
      startedAt: "2026-07-28T10:00:00.000Z",
      completedAt: null,
    });
    expect(formatProviderSubagentStatus(status, Date.parse("2026-07-28T10:05:00.000Z"))).toBe(
      "Unknown (machine unreachable)",
    );
    expect(deriveRunlessWorkStartedAt(stale, [running], execution)).toBeNull();
    // A terminal receipt still outranks the unreachable host, as in the list.
    const done = { ...running, status: "completed" } as OrchestrationV2Subagent;
    expect(deriveProviderSubagentStatus(stale, [done], execution)?.status).toBe("completed");
    // Negative control: the host answers, so the live root is Working.
    expect(
      deriveProviderSubagentStatus(stale, [running], { thread, unreachable: new Set() })?.status,
    ).toBe("running");
  });

  it("stops the clock on a root its parent no longer runs, and keeps it while the parent works", () => {
    const stale = {
      ...child("provider"),
      nodes: [{ ...root, status: "running" as const, completedAt: null }],
    };
    const thread = {
      id: stale.thread.id,
      environmentId: "m4",
      runtime: { status: "running" },
      latestRun: null,
      source: { creationSource: "provider" },
    } as never;
    const idleParent = { runtime: null, pendingBackgroundTasks: [] } as never;
    expect(deriveProviderSubagentStatus(stale, [], { thread, parent: idleParent })?.status).toBe(
      "completed",
    );
    expect(deriveRunlessWorkStartedAt(stale, [], { thread, parent: idleParent })).toBeNull();
    const liveParent = { runtime: { status: "running" }, pendingBackgroundTasks: [] } as never;
    expect(deriveProviderSubagentStatus(stale, [], { thread, parent: liveParent })?.status).toBe(
      "running",
    );
    const background = {
      runtime: { status: "idle" },
      pendingBackgroundTasks: [{ kind: "subagent", taskId: "t", childThreadId: stale.thread.id }],
    } as never;
    expect(deriveProviderSubagentStatus(stale, [], { thread, parent: background })?.status).toBe(
      "running",
    );
  });

  it("leaves Studio delegated tasks and ordinary threads alone", () => {
    expect(deriveProviderSubagentStatus(child("mcp"))).toBeNull();
    expect(deriveProviderSubagentStatus({ ...v2Projection, nodes: [root] })).toBeNull();
  });
});

describe("formatModelSelectionEffort", () => {
  const instanceId = ProviderInstanceId.make("claudeAgent");
  const selection = (options?: ReadonlyArray<{ id: string; value: string }>) => ({
    instanceId,
    model: "claude-sonnet-5",
    ...(options === undefined ? {} : { options }),
  });
  const catalog = (descriptor: { currentValue?: string }) => [
    {
      slug: "claude-sonnet-5",
      name: "Claude Sonnet 5",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Reasoning",
            type: "select" as const,
            options: [
              { id: "medium", label: "Medium" },
              { id: "high", label: "High", isDefault: true },
              { id: "xhigh", label: "Extra High" },
            ],
            ...descriptor,
          },
        ],
      },
    },
  ];

  it("shows the model's default effort when the user never picked one", () => {
    expect(formatModelSelectionEffort(selection(), catalog({}))).toBe("High");
  });

  it("names a stored effort the way the catalog does", () => {
    expect(
      formatModelSelectionEffort(selection([{ id: "effort", value: "xhigh" }]), catalog({})),
    ).toBe("Extra High");
  });

  it("uses the descriptor's current value over the default", () => {
    expect(formatModelSelectionEffort(selection(), catalog({ currentValue: "medium" }))).toBe(
      "Medium",
    );
  });

  it("shows nothing for a model the catalog does not describe", () => {
    expect(formatModelSelectionEffort(selection([{ id: "effort", value: "high" }]))).toBeNull();
    expect(
      formatModelSelectionEffort(
        { ...selection(), model: "claude-haiku-4-5" },
        catalog({ currentValue: "medium" }),
      ),
    ).toBeNull();
  });
});

describe("threadRuntimeCanArchive", () => {
  const runtime = (
    status: ThreadRuntimeSummary["status"],
    activeRunId: ThreadRuntimeSummary["activeRunId"],
  ): ThreadRuntimeSummary => ({
    status,
    activeRunId,
    providerInstanceId: v2Projection.thread.providerInstanceId,
    providerName: null,
    lastError: null,
    updatedAt: DateTime.formatIso(now),
  });

  it.each(["preparing", "starting", "running"] as const)(
    "blocks archive while a provider is %s",
    (status) => {
      expect(threadRuntimeCanArchive(runtime(status, RunId.make(`run-${status}`)))).toBe(false);
    },
  );

  it("only blocks a queued runtime when a provider run remains attached", () => {
    expect(threadRuntimeCanArchive(runtime("queued", RunId.make("run-queued")))).toBe(false);
    expect(threadRuntimeCanArchive(runtime("queued", null))).toBe(true);
  });

  it("allows waiting and idle threads", () => {
    expect(threadRuntimeCanArchive(runtime("waiting", RunId.make("run-finished")))).toBe(true);
    expect(threadRuntimeCanArchive(runtime("idle", null))).toBe(true);
  });
});

describe("presentPendingBackgroundWork", () => {
  it("keeps a native workflow waiting and identifies named or unnamed work", () => {
    expect(presentPendingBackgroundWork([{ taskId: "workflow", kind: "workflow" }])).toMatchObject({
      title: "Waiting on a workflow",
      waiting: true,
    });
    expect(
      presentPendingBackgroundWork([
        { taskId: "workflow", kind: "workflow", description: "Context verification" },
      ]),
    ).toEqual({
      title: "Waiting on workflow Context verification",
      waiting: true,
      kind: "workflow",
      named: true,
      shortLabel: "Context verification",
      fullLabel: "Context verification",
      countSummary: null,
      items: [
        {
          taskId: "workflow",
          kind: "workflow",
          label: "Context verification",
          named: true,
          childThreadId: undefined,
        },
      ],
    });
  });

  it("shows a native workflow's current phase beside its name", () => {
    expect(
      presentPendingBackgroundWork([
        {
          taskId: "workflow",
          kind: "workflow",
          description: "Context audit",
          progress: "Verify: worker one",
        },
      ]),
    ).toMatchObject({
      title: "Waiting on workflow Context audit · Verify: worker one",
      items: [{ label: "Context audit · Verify: worker one" }],
    });
    expect(
      presentPendingBackgroundWork([
        { taskId: "workflow", kind: "workflow", progress: "Plan: phase two" },
      ])?.items[0]?.label,
    ).toBe("workflow · Plan: phase two");
  });

  it("groups native workflows after agents and before commands in a mixed roster", () => {
    const presentation = presentPendingBackgroundWork([
      { taskId: "cmd", kind: "command", description: "npm test" },
      { taskId: "workflow-b", kind: "workflow", description: "Review changes" },
      { taskId: "loose", kind: "background_task" },
      { taskId: "agent", kind: "subagent", description: "Read project" },
      { taskId: "workflow-a", kind: "workflow", description: "Verify context" },
    ]);
    expect(presentation?.title).toBe(
      "Waiting on 1 subagent, 2 workflows, 1 command and 1 background task",
    );
    expect(presentation?.waiting).toBe(true);
    expect(presentation?.items.map((item) => [item.kind, item.label])).toEqual([
      ["subagent", "Read project"],
      ["workflow", "Review changes"],
      ["workflow", "Verify context"],
      ["command", "npm test"],
      ["background_task", "background task"],
    ]);
  });

  it.each(["Subagent:", "Subagent:   "])(
    "falls back to the subagent noun when %s has no display name",
    (description) => {
      const presentation = presentPendingBackgroundWork([
        { taskId: "unnamed", kind: "subagent", description },
      ]);

      expect(presentation?.title).toBe("Waiting on a subagent");
      expect(presentation?.items[0]?.label).toBe("subagent");
    },
  );

  it.each([
    "/root/luna_window_properties",
    "Subagent: /root/luna_window_properties",
    "/root/parent/luna_window_properties",
  ])("uses the subagent display name for %s", (description) => {
    const childThreadId = ThreadId.make("thread:luna");
    const presentation = presentPendingBackgroundWork([
      { taskId: "luna", kind: "subagent", description, childThreadId },
    ]);

    expect(presentation).toEqual({
      title: "Waiting on subagent Luna Window Properties",
      items: [
        {
          taskId: "luna",
          kind: "subagent",
          label: "Luna Window Properties",
          named: true,
          childThreadId,
        },
      ],
      waiting: true,
      kind: "subagent",
      named: true,
      shortLabel: "Luna Window Properties",
      fullLabel: "Luna Window Properties",
      countSummary: null,
    });
  });

  it("formats subagent names in a mixed roster and preserves command descriptions", () => {
    const presentation = presentPendingBackgroundWork([
      { taskId: "cmd", kind: "command", description: "/root/run_tests" },
      { taskId: "luna", kind: "subagent", description: "/root/luna_window_properties" },
      { taskId: "review", kind: "subagent", description: "Review src/math.ts" },
    ]);

    expect(presentation?.title).toBe("Waiting on 2 subagents and 1 command");
    expect(presentation?.items.map((item) => item.label)).toEqual([
      "Luna Window Properties",
      "Review src/math.ts",
      "/root/run_tests",
    ]);
  });

  it("names a single piece of work by kind", () => {
    expect(
      presentPendingBackgroundWork([
        { taskId: "a", kind: "subagent", description: "Review src/math.ts" },
      ])?.title,
    ).toBe("Waiting on subagent Review src/math.ts");
    expect(presentPendingBackgroundWork([{ taskId: "a", kind: "monitor" }])?.title).toBe(
      "Waiting on a monitor",
    );
    expect(presentPendingBackgroundWork([])).toBeNull();
  });

  // A command left running, such as a dev server, does not wake the agent.
  it("says only commands are running, not waited on", () => {
    expect(
      presentPendingBackgroundWork([
        { taskId: "dev", kind: "command", description: "Start the shared dev server" },
      ]),
    ).toMatchObject({ title: "Running: Start the shared dev server", waiting: false });
    expect(presentPendingBackgroundWork([{ taskId: "a", kind: "command" }])).toMatchObject({
      title: "Running a command",
      waiting: false,
    });
    expect(
      presentPendingBackgroundWork([
        { taskId: "a", kind: "command", description: "vp run dev" },
        { taskId: "b", kind: "command", description: "tailscale serve" },
      ]),
    ).toMatchObject({ title: "Running 2 commands", waiting: false });
    expect(
      presentPendingBackgroundWork([
        { taskId: "a", kind: "command", description: "vp run dev" },
        { taskId: "b", kind: "monitor", description: "Watch PR checks" },
      ]),
    ).toMatchObject({ title: "Waiting on 1 command and 1 monitor", waiting: true });
  });

  it("groups work by kind, subagents first, and keeps each name", () => {
    const presentation = presentPendingBackgroundWork([
      { taskId: "cmd", kind: "command", description: "npm test" },
      {
        taskId: "b",
        kind: "subagent",
        description: "Write tests",
        childThreadId: ThreadId.make("thread:b"),
      },
      { taskId: "a", kind: "subagent", description: "Review src/math.ts" },
    ]);
    expect(presentation?.title).toBe("Waiting on 2 subagents and 1 command");
    expect(presentation?.items.map((item) => [item.kind, item.label, item.childThreadId])).toEqual([
      ["subagent", "Write tests", "thread:b"],
      ["subagent", "Review src/math.ts", undefined],
      ["command", "npm test", undefined],
    ]);
  });

  it("gives a strip a short command, its full text and the kind that leads", () => {
    const command =
      "ID=$(gh run list -R octo-org/example-api --branch feat/1234-example -L 1 --json databaseId)";
    expect(
      presentPendingBackgroundWork([{ taskId: "watch", kind: "command", description: command }]),
    ).toMatchObject({
      title: `Running: ${command}`,
      kind: "command",
      shortLabel:
        "gh run list -R octo-org/example-api --branch feat/1234-example -L 1 --json databaseId",
      fullLabel: command,
      countSummary: null,
      waiting: false,
    });
    // Only shell commands are cut down; a subagent's name stays whole.
    expect(
      presentPendingBackgroundWork([{ taskId: "a", kind: "subagent", description: "A=1 review" }])
        ?.shortLabel,
    ).toBe("A=1 review");
    expect(
      presentPendingBackgroundWork([
        { taskId: "watch", kind: "command", description: `${command}; gh run watch $ID` },
      ])?.shortLabel,
    ).toBe("gh run watch $ID");
  });

  it("reads unnamed work as a phrase, not as a command called by its noun", () => {
    expect(presentPendingBackgroundWork([{ taskId: "a", kind: "command" }])).toMatchObject({
      kind: "command",
      named: false,
      shortLabel: "Running a command",
      fullLabel: "Running a command",
      items: [{ label: "command", named: false }],
    });
    expect(presentPendingBackgroundWork([{ taskId: "a", kind: "subagent" }])).toMatchObject({
      named: false,
      shortLabel: "Waiting on a subagent",
    });
    expect(
      presentPendingBackgroundWork([{ taskId: "a", kind: "command", description: "vp run dev" }]),
    ).toMatchObject({ named: true, items: [{ named: true }] });
    expect(
      presentPendingBackgroundWork([
        { taskId: "a", kind: "command" },
        { taskId: "b", kind: "command", description: "vp run dev" },
      ]),
    ).toMatchObject({
      named: true,
      items: [{ named: false }, { named: true }],
    });
  });

  it("counts several pieces of work compactly and lists every label in full", () => {
    expect(
      presentPendingBackgroundWork([
        { taskId: "a", kind: "command", description: "vp run dev" },
        { taskId: "b", kind: "command", description: "PORT=1 tailscale serve" },
        { taskId: "c", kind: "subagent", description: "Review src/math.ts" },
      ]),
    ).toMatchObject({
      title: "Waiting on 1 subagent and 2 commands",
      kind: "subagent",
      shortLabel: "1 subagent · 2 commands",
      countSummary: "1 subagent · 2 commands",
      fullLabel: "Review src/math.ts, vp run dev, PORT=1 tailscale serve",
    });
  });

  it("names generic work, including rosters from servers that predate kinds", () => {
    expect(
      presentPendingBackgroundWork([
        { taskId: "bash", kind: "command", description: "Background sleep" },
        { taskId: "watch", kind: "monitor" },
        { taskId: "other", kind: "background_task" },
      ])?.title,
    ).toBe("Waiting on 1 command, 1 monitor and 1 background task");
    expect(presentPendingBackgroundWork([{ taskId: "old", kind: "background_task" }])?.title).toBe(
      "Waiting on a background task",
    );
  });
});

describe("provider-reported model selection", () => {
  const selected = v2Projection.thread.modelSelection;
  const reported = { ...selected, options: [{ id: "reasoningEffort", value: "default" }] };
  const providerThread = {
    id: ProviderThreadId.make("active"),
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: selected.instanceId,
    providerSessionId: ProviderSessionId.make("session"),
    appThreadId: v2Projection.thread.id,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "idle" as const,
    firstRunOrdinal: null,
    lastRunOrdinal: null,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    nativeMetadata: { modelSelection: reported },
  };
  const projection = {
    ...v2Projection,
    thread: { ...v2Projection.thread, activeProviderThreadId: providerThread.id },
    providerThreads: [providerThread],
  };

  it("reads only the active provider thread's reported selection", () => {
    expect(deriveReportedModelSelection(projection)).toBe(reported);
    expect(
      deriveReportedModelSelection({
        ...projection,
        thread: { ...projection.thread, activeProviderThreadId: null },
      }),
    ).toBeNull();
    expect(
      deriveReportedModelSelection({
        ...projection,
        providerThreads: [
          { ...providerThread, providerInstanceId: ProviderInstanceId.make("other") },
        ],
      }),
    ).toBeNull();
  });

  it("shows the reported default in a subagent's effort label", () => {
    const models = [
      {
        slug: selected.model,
        name: selected.model,
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select" as const,
              options: [{ id: "high", label: "High" }],
            },
          ],
        },
      },
    ];
    const variantReport = { ...selected, options: [{ id: "variant", value: "default" }] };
    expect(formatModelSelectionEffort(selected, models, variantReport)).toBe("Default");
    expect(formatModelSelectionEffort(selected, models)).toBe("Unknown");
  });
});

describe("presentProviderGoal", () => {
  it("summarizes Codex accounting and offers resume once the goal stops short", () => {
    expect(
      presentProviderGoal(
        {
          objective: "Ship the feature",
          status: "paused",
          tokensUsed: 12_400,
          tokenBudget: 50_000,
          timeUsedSeconds: 245,
        },
        false,
      ),
    ).toEqual({
      title: "Goal paused",
      objective: "Ship the feature",
      usage: "12k / 50k tokens · 4m 5s",
      lastCheck: null,
      canResume: true,
    });
  });

  it("counts Claude evaluator checks and never offers resume", () => {
    expect(
      presentProviderGoal({ objective: "All tests pass", status: "active", checks: 1 }, true),
    ).toEqual({
      title: "Pursuing goal",
      objective: "All tests pass",
      usage: "1 check",
      lastCheck: null,
      canResume: false,
    });
    expect(
      presentProviderGoal({ objective: "All tests pass", status: "complete", checks: 0 }, false)
        .usage,
    ).toBeNull();
    expect(
      presentProviderGoal({ objective: "All tests pass", status: "active" }, false).title,
    ).toBe("Goal set");
  });

  it("carries the last reason an active goal is not met, with the check count", () => {
    const presentation = presentProviderGoal(
      {
        objective: "Label every star",
        status: "active",
        checks: 3,
        lastCheck: "  Orion and Taurus have no label yet\n",
      },
      true,
    );
    expect(presentation.lastCheck).toBe(
      "3 checks · last check: Orion and Taurus have no label yet",
    );
    expect(presentation.usage).toBeNull();
    expect(presentation.title).toBe("Pursuing goal");
  });

  it("caps a long reason at 500 characters", () => {
    const lastCheck = presentProviderGoal(
      { objective: "Label every star", status: "active", checks: 1, lastCheck: "x".repeat(2_000) },
      true,
    ).lastCheck;
    expect(lastCheck).toBe(`1 check · last check: ${"x".repeat(499)}…`);
  });

  it("shows no reason before the first check, without a reason or once the goal is met", () => {
    expect(
      presentProviderGoal(
        { objective: "Label every star", status: "active", checks: 0, lastCheck: "stale" },
        true,
      ).lastCheck,
    ).toBeNull();
    expect(
      presentProviderGoal(
        { objective: "Label every star", status: "active", checks: 2, lastCheck: "   " },
        true,
      ),
    ).toMatchObject({ lastCheck: null, usage: "2 checks" });
    expect(
      presentProviderGoal(
        { objective: "Label every star", status: "complete", checks: 2, lastCheck: "Orion" },
        false,
      ),
    ).toMatchObject({ lastCheck: null, usage: "2 checks", title: "Goal complete" });
  });
});
