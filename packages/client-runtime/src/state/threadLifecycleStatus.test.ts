import type {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  buildDependencyTimeline,
  buildThreadDependencyGraph,
  classifyCanonicalThreadStatus,
  evaluateLifecycleSummary,
} from "./threadStatusEngine.ts";

const ENV = "env-local" as EnvironmentId;
const PROJ = "proj-1" as ProjectId;
const NOW = Date.parse("2026-12-18T17:00:00.000Z");

function makeThread(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  const id = (overrides.id ?? "thread-1") as ThreadId;
  const base = {
    environmentId: ENV,
    id,
    projectId: PROJ,
    title: "Worker thread",
    providerInstanceId: "claudeAgent" as ProviderInstanceId,
    model: "claude-sonnet",
    modelSelection: { instanceId: "claudeAgent" as ProviderInstanceId, model: "claude-sonnet" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: id,
    },
    runtime: {
      status: "completed",
      activeRunId: null,
      providerInstanceId: "claudeAgent" as ProviderInstanceId,
      providerName: "Claude",
      lastError: null,
      lastErrorClass: null,
      updatedAt: "2026-12-18T16:50:00.000Z",
    },
    latestRun: {
      runId: "run-1" as RunId,
      status: "completed",
      requestedAt: "2026-12-18T16:40:00.000Z",
      startedAt: "2026-12-18T16:40:00.000Z",
      completedAt: "2026-12-18T16:50:00.000Z",
      assistantMessageId: null,
    },
    pendingRuntimeRequest: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingApprovalCount: 0,
    pendingUserInputCount: 0,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    hasActiveDelegatedWork: false,
    activeWork: null,
    pullRequests: [],
    reportedWait: null,
    reportedBlocker: null,
    heldQueuedCount: 0,
    queuedMessageCount: 0,
    hasDraft: false,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    deletedAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    autoSettle: null,
    goal: null,
    lifecycleSummary: null,
    createdAt: "2026-12-18T16:00:00.000Z",
    updatedAt: "2026-12-18T16:50:00.000Z",
    source: { pendingRuntimeRequest: null, creationSource: "user", activeWork: null },
  } as unknown as EnvironmentThreadShell;
  return { ...base, ...overrides };
}

function makeCurrentSummary(
  overrides: Partial<NonNullable<EnvironmentThreadShell["lifecycleSummary"]>> = {},
): NonNullable<EnvironmentThreadShell["lifecycleSummary"]> {
  return {
    runId: "run-1",
    acceptanceRevision: "run-1",
    requestedAt: "2026-12-18T16:40:00.000Z",
    recordedAt: "2026-12-18T16:55:00.000Z",
    validUntil: "2026-12-18T20:00:00.000Z",
    kind: "code",
    scope: "Rollout",
    reportedBy: "worker",
    gates: {
      push: "verified",
      merge: "verified",
      deployment: "pending",
      deliverable: "verified",
      verification: "verified",
    },
    pendingGates: [],
    obligations: [],
    obligationCount: 0,
    goalObligations: [],
    goalObligationCount: 0,
    ...overrides,
  };
}

describe("evaluateLifecycleSummary obligation prioritization", () => {
  it("prioritizes a current needsUserOutput receipt obligation over a pending operational goal while preserving both", () => {
    const goalObligation = {
      kind: "deployment" as const,
      reason: "Wait for scheduled rollout check",
      owner: "release-train",
      nextEvent: "Rollout health check completes",
      needsUserOutput: false,
    };
    const userActionObligation = {
      kind: "user_action" as const,
      reason: "Approve DNS cutover before release",
      owner: "owner",
      nextEvent: "Owner approves DNS cutover",
      needsUserOutput: true,
    };
    const thread = makeThread({
      id: "thread:goal-and-action" as ThreadId,
      lifecycleSummary: makeCurrentSummary({
        goalObligations: [goalObligation],
        goalObligationCount: 1,
        obligations: [userActionObligation],
        obligationCount: 1,
      }),
    });

    const evaluated = evaluateLifecycleSummary(thread, NOW);
    expect(evaluated).toMatchObject({
      kind: "needs_you",
      obligation: userActionObligation,
      isGoal: false,
      count: 2,
    });
    expect(evaluated && "obligations" in evaluated ? evaluated.obligations : []).toEqual([
      goalObligation,
      userActionObligation,
    ]);

    const status = classifyCanonicalThreadStatus({ thread, nowMs: NOW });
    expect(status).toMatchObject({
      state: "needs_you",
      group: "Needs you",
      owner: "owner",
      rootCause: "Approve DNS cutover before release",
    });

    const graph = buildThreadDependencyGraph({
      roots: [thread],
      shells: [thread],
      nowMs: NOW,
    });
    const dep = graph.get(`${ENV}:thread:goal-and-action`);
    expect(dep?.activeCount).toBe(1);
    expect(dep?.nodes).toContainEqual(
      expect.objectContaining({
        kind: "external_wait",
        status: "waiting",
        label: "release-train: Wait for scheduled rollout check",
      }),
    );

    // When the receipt expires, the stale turn obligation is no longer promoted
    // into Needs you while the unresolved operational goal stays visible.
    const expiredThread = makeThread({
      id: "thread:goal-and-expired-action" as ThreadId,
      lifecycleSummary: makeCurrentSummary({
        validUntil: "2026-12-18T16:59:00.000Z",
        goalObligations: [goalObligation],
        goalObligationCount: 1,
        obligations: [userActionObligation],
        obligationCount: 1,
      }),
    });
    const expiredEval = evaluateLifecycleSummary(expiredThread, NOW);
    expect(expiredEval).toMatchObject({
      kind: "waiting_obligation",
      obligation: goalObligation,
      obligations: [goalObligation],
      isGoal: true,
      count: 1,
    });
    expect(classifyCanonicalThreadStatus({ thread: expiredThread, nowMs: NOW })).toMatchObject({
      state: "waiting",
      group: "Waiting",
    });
  });

  it("prioritizes a stopped obligation ahead of operational goals and user actions", () => {
    const goalObligation = {
      kind: "deployment" as const,
      reason: "Wait for rollout",
      owner: "release-train",
      nextEvent: "Rollout finishes",
      needsUserOutput: false,
    };
    const stoppedObligation = {
      kind: "stopped" as const,
      reason: "Held by operator Stop",
      owner: "owner",
      nextEvent: "Explicit resume",
      needsUserOutput: false,
    };
    const thread = makeThread({
      id: "thread:goal-and-stop" as ThreadId,
      lifecycleSummary: makeCurrentSummary({
        goalObligations: [goalObligation],
        goalObligationCount: 1,
        obligations: [stoppedObligation],
        obligationCount: 1,
      }),
    });

    expect(evaluateLifecycleSummary(thread, NOW)).toMatchObject({
      kind: "stopped",
      obligation: stoppedObligation,
      count: 2,
    });
    expect(classifyCanonicalThreadStatus({ thread, nowMs: NOW })).toMatchObject({
      state: "stopped",
      group: "Stopped",
      rootCause: "Held by operator Stop",
    });
  });
});

describe("buildThreadDependencyGraph inactive recorded peer dependencies", () => {
  it("keeps the source obligation open while preserving stopped, failed, and resolved peer statuses and root causes", () => {
    const stoppedPeer = makeThread({
      id: "thread:peer-stopped" as ThreadId,
      title: "Stopped Migration Peer",
      runtime: {
        status: "cancelled",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:45:00.000Z",
      },
      latestRun: {
        runId: "run-stop" as RunId,
        status: "cancelled",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:00.000Z",
        completedAt: "2026-12-18T16:45:00.000Z",
        assistantMessageId: null,
      },
    });
    const failedPeer = makeThread({
      id: "thread:peer-failed" as ThreadId,
      title: "Failed Build Peer",
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: "Provider quota exceeded",
        lastErrorClass: "usage_limit",
        updatedAt: "2026-12-18T16:46:00.000Z",
      },
      latestRun: {
        runId: "run-fail" as RunId,
        status: "failed",
        requestedAt: "2026-12-18T16:41:00.000Z",
        startedAt: "2026-12-18T16:41:00.000Z",
        completedAt: "2026-12-18T16:46:00.000Z",
        assistantMessageId: null,
      },
    });
    const resolvedPeer = makeThread({
      id: "thread:peer-resolved" as ThreadId,
      title: "Resolved Helper Peer",
      settledOverride: "settled",
      settledAt: "2026-12-18T16:47:00.000Z",
    });

    const makeWaitingSource = (id: string, peerId: string, reason: string) =>
      makeThread({
        id: id as ThreadId,
        title: `Source ${id}`,
        lifecycleSummary: makeCurrentSummary({
          obligations: [
            {
              kind: "dependency",
              reason,
              owner: peerId,
              nextEvent: `Confirm output from ${peerId}`,
              needsUserOutput: false,
            },
          ],
          obligationCount: 1,
        }),
      });

    const sourceStopped = makeWaitingSource(
      "thread:src-stopped",
      "thread:peer-stopped",
      "Awaiting migration peer completion",
    );
    const sourceFailed = makeWaitingSource(
      "thread:src-failed",
      "thread:peer-failed",
      "Awaiting build peer artifact",
    );
    const sourceResolved = makeWaitingSource(
      "thread:src-resolved",
      "thread:peer-resolved",
      "Awaiting helper peer verification",
    );

    const graph = buildThreadDependencyGraph({
      roots: [sourceStopped, sourceFailed, sourceResolved],
      shells: [sourceStopped, sourceFailed, sourceResolved, stoppedPeer, failedPeer, resolvedPeer],
      nowMs: NOW,
    });

    // 1. Stopped peer: source obligation stays open, peer node stays "stopped" with root cause.
    const depStopped = graph.get(`${ENV}:thread:src-stopped`);
    expect(depStopped?.activeCount).toBe(1);
    expect(depStopped?.activeNodes[0]).toMatchObject({
      kind: "external_wait",
      status: "waiting",
      label: "thread:peer-stopped: Awaiting migration peer completion",
    });
    const stoppedNode = depStopped?.nodes.find((n) => n.threadId === "thread:peer-stopped");
    expect(stoppedNode).toMatchObject({
      kind: "thread_wait",
      label: "Stopped Migration Peer",
      status: "stopped",
      parentKey: depStopped?.activeNodes[0]?.key,
      completedAt: "2026-12-18T16:45:00.000Z",
    });
    expect(stoppedNode?.detail).toContain("stopped before completion");
    expect(
      classifyCanonicalThreadStatus({
        thread: sourceStopped,
        dependencies: depStopped,
        nowMs: NOW,
      }),
    ).toMatchObject({ state: "waiting", group: "Waiting" });

    // 2. Failed peer: source obligation stays open, peer node stays "failed" with lastError root cause.
    const depFailed = graph.get(`${ENV}:thread:src-failed`);
    expect(depFailed?.activeCount).toBe(1);
    expect(depFailed?.activeNodes[0]).toMatchObject({
      kind: "external_wait",
      status: "waiting",
    });
    const failedNode = depFailed?.nodes.find((n) => n.threadId === "thread:peer-failed");
    expect(failedNode).toMatchObject({
      kind: "thread_wait",
      label: "Failed Build Peer",
      status: "failed",
      parentKey: depFailed?.activeNodes[0]?.key,
      completedAt: "2026-12-18T16:46:00.000Z",
    });
    expect(failedNode?.detail).toContain("Provider quota exceeded");
    expect(
      classifyCanonicalThreadStatus({
        thread: sourceFailed,
        dependencies: depFailed,
        nowMs: NOW,
      }),
    ).toMatchObject({ state: "waiting", group: "Waiting" });

    // 3. Resolved peer: source obligation stays open (never auto-resolved), peer stays "completed" / "Resolved.".
    const depResolved = graph.get(`${ENV}:thread:src-resolved`);
    expect(depResolved?.activeCount).toBe(1);
    expect(depResolved?.activeNodes[0]).toMatchObject({
      kind: "external_wait",
      status: "waiting",
    });
    const resolvedNode = depResolved?.nodes.find((n) => n.threadId === "thread:peer-resolved");
    expect(resolvedNode).toMatchObject({
      kind: "thread_wait",
      label: "Resolved Helper Peer",
      status: "completed",
      parentKey: depResolved?.activeNodes[0]?.key,
      detail: "Resolved.",
    });
    expect(
      classifyCanonicalThreadStatus({
        thread: sourceResolved,
        dependencies: depResolved,
        nowMs: NOW,
      }),
    ).toMatchObject({ state: "waiting", group: "Waiting" });

    // 4. Resolved peer with a still-running child: peer stays "completed" with its
    // completion time and out of activeNodes, while traversal preserves the running child.
    const runningChildUnderResolved = makeThread({
      id: "thread:peer-resolved-child" as ThreadId,
      title: "Running Child Under Resolved Peer",
      lineage: {
        parentThreadId: "thread:peer-resolved" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:peer-resolved" as ThreadId,
      },
      runtime: {
        status: "running",
        activeRunId: "run-child" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-child" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:55:00.000Z",
        startedAt: "2026-12-18T16:55:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });
    const graphWithChild = buildThreadDependencyGraph({
      roots: [sourceResolved],
      shells: [sourceResolved, resolvedPeer, runningChildUnderResolved],
      nowMs: NOW,
    });
    const depResolvedWithChild = graphWithChild.get(`${ENV}:thread:src-resolved`);
    const peerWithChildNode = depResolvedWithChild?.nodes.find(
      (n) => n.threadId === "thread:peer-resolved",
    );
    const childNode = depResolvedWithChild?.nodes.find(
      (n) => n.threadId === "thread:peer-resolved-child",
    );
    expect(peerWithChildNode).toMatchObject({
      kind: "thread_wait",
      status: "completed",
      completedAt: "2026-12-18T16:50:00.000Z",
      detail: "Resolved.",
    });
    expect(childNode).toMatchObject({
      kind: "subagent",
      status: "working",
      parentKey: peerWithChildNode?.key,
    });
    expect(depResolvedWithChild?.activeCount).toBe(2);
    expect(depResolvedWithChild?.activeNodes.map((n) => n.key)).not.toContain(
      peerWithChildNode?.key,
    );
  });

  it("preserves planned, paused/snoozed, and held-queue peer statuses and timeline labels", () => {
    const plannedPeer = makeThread({
      id: "thread:peer-planned" as ThreadId,
      title: "Never Started Peer",
      runtime: null,
      latestRun: null,
    });
    const idleRuntimePlannedPeer = makeThread({
      id: "thread:peer-planned-idle" as ThreadId,
      title: "Idle Runtime Planned Peer",
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:40:00.000Z",
      },
      latestRun: null,
    });
    const pausedPeer = makeThread({
      id: "thread:peer-paused" as ThreadId,
      title: "Snoozed Peer",
      snoozedUntil: "2026-12-18T18:00:00.000Z",
    });
    const heldPeer = makeThread({
      id: "thread:peer-held" as ThreadId,
      title: "Held Queue Peer",
      heldQueuedCount: 2,
    });

    const makeSource = (id: string, peerId: string, reason: string) =>
      makeThread({
        id: id as ThreadId,
        title: `Source ${id}`,
        lifecycleSummary: makeCurrentSummary({
          obligations: [
            {
              kind: "dependency",
              reason,
              owner: peerId,
              nextEvent: `Receive handoff from ${peerId}`,
              needsUserOutput: false,
            },
          ],
          obligationCount: 1,
        }),
      });

    const srcPlanned = makeSource("thread:src-planned", "thread:peer-planned", "Awaiting draft");
    const srcPlannedIdle = makeSource(
      "thread:src-planned-idle",
      "thread:peer-planned-idle",
      "Awaiting idle draft",
    );
    const srcPaused = makeSource(
      "thread:src-paused",
      "thread:peer-paused",
      "Awaiting snoozed peer",
    );
    const srcHeld = makeSource("thread:src-held", "thread:peer-held", "Awaiting held peer");

    const roots = [srcPlanned, srcPlannedIdle, srcPaused, srcHeld];
    const shells = [...roots, plannedPeer, idleRuntimePlannedPeer, pausedPeer, heldPeer];
    const graph = buildThreadDependencyGraph({ roots, shells, nowMs: NOW });

    // Never-started peers (both runtime: null and runtime.status: "idle") -> "planned"
    const depPlanned = graph.get(`${ENV}:thread:src-planned`);
    expect(depPlanned?.activeCount).toBe(1);
    expect(depPlanned?.nodes.find((n) => n.threadId === "thread:peer-planned")).toMatchObject({
      kind: "thread_wait",
      status: "planned",
      detail: "Thread has not run yet.",
    });

    const depPlannedIdle = graph.get(`${ENV}:thread:src-planned-idle`);
    expect(depPlannedIdle?.activeCount).toBe(1);
    expect(
      depPlannedIdle?.nodes.find((n) => n.threadId === "thread:peer-planned-idle"),
    ).toMatchObject({
      kind: "thread_wait",
      status: "planned",
      detail: "Thread has not run yet.",
    });

    // Snoozed / paused peer -> "paused"
    const depPaused = graph.get(`${ENV}:thread:src-paused`);
    expect(depPaused?.activeCount).toBe(1);
    const pausedNode = depPaused?.nodes.find((n) => n.threadId === "thread:peer-paused");
    expect(pausedNode).toMatchObject({
      kind: "thread_wait",
      status: "paused",
    });
    expect(pausedNode?.detail).toContain("snoozed");

    // Held-queue peer -> "stopped" with held queue detail
    const depHeld = graph.get(`${ENV}:thread:src-held`);
    expect(depHeld?.activeCount).toBe(1);
    const heldNode = depHeld?.nodes.find((n) => n.threadId === "thread:peer-held");
    expect(heldNode).toMatchObject({
      kind: "thread_wait",
      status: "stopped",
    });
    expect(heldNode?.detail).toContain("2 queued messages held");

    // Timeline labels and groups match canonical taxonomy
    const statuses = new Map(
      roots.map((t) => [
        `${ENV}:${t.id}`,
        classifyCanonicalThreadStatus({
          thread: t,
          dependencies: graph.get(`${ENV}:${t.id}`),
          nowMs: NOW,
        }),
      ]),
    );
    const timeline = buildDependencyTimeline({
      threads: roots,
      statuses,
      dependencies: graph,
      nowMs: NOW,
    });
    expect(timeline.rows.find((r) => r.threadId === "thread:peer-planned")).toMatchObject({
      statusLabel: "Planned",
      group: "Planned",
    });
    expect(timeline.rows.find((r) => r.threadId === "thread:peer-paused")).toMatchObject({
      statusLabel: "Paused",
      group: "Planned",
    });
    expect(classifyCanonicalThreadStatus({ thread: pausedPeer, nowMs: NOW }).group).toBe("Planned");
    expect(timeline.rows.find((r) => r.threadId === "thread:peer-held")).toMatchObject({
      statusLabel: "Stopped",
      group: "Stopped",
    });
  });

  it("protects a resolved recorded-obligation peer when a second route visits it first, while keeping ordinary completed intermediates promotable", () => {
    const resolvedPeer = makeThread({
      id: "thread:peer-two-route" as ThreadId,
      title: "Resolved Shared Peer",
      settledOverride: "settled",
      settledAt: "2026-12-18T16:52:00.000Z",
      latestRun: {
        runId: "run-peer" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:00.000Z",
        completedAt: "2026-12-18T16:50:00.000Z",
        assistantMessageId: null,
      },
    });
    const runningChild = makeThread({
      id: "thread:peer-two-route-child" as ThreadId,
      title: "Running Child Under Shared Peer",
      lineage: {
        parentThreadId: "thread:peer-two-route" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:peer-two-route" as ThreadId,
      },
      runtime: {
        status: "running",
        activeRunId: "run-child" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-child" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:42:00.000Z",
        startedAt: "2026-12-18T16:42:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });
    const source = makeThread({
      id: "thread:src-two-route" as ThreadId,
      title: "Source Two-Route Coordinator",
      lifecycleSummary: makeCurrentSummary({
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting peer verification",
            owner: "thread:peer-two-route",
            nextEvent: "Confirm peer verification",
            needsUserOutput: false,
          },
        ],
        obligationCount: 1,
      }),
    });
    const waitingWorker = makeThread({
      id: "thread:worker-waiting-on-peer" as ThreadId,
      title: "Worker Waiting On Shared Peer",
      lineage: {
        parentThreadId: "thread:src-two-route" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-two-route" as ThreadId,
      },
      runtime: {
        status: "running",
        activeRunId: "run-worker" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-worker" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:45:00.000Z",
        startedAt: "2026-12-18T16:45:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      activeWork: {
        kind: "thread",
        label: "Waiting on Resolved Shared Peer",
        startedAt: "2026-12-18T16:45:00.000Z",
        waitThreadId: "thread:peer-two-route",
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });

    // Two-route via live wait subagent + recorded obligation
    const graph = buildThreadDependencyGraph({
      roots: [source],
      shells: [source, waitingWorker, resolvedPeer, runningChild],
      nowMs: NOW,
    });
    const dep = graph.get(`${ENV}:thread:src-two-route`);
    const peerNodes = dep?.nodes.filter((n) => n.threadId === "thread:peer-two-route") ?? [];
    expect(peerNodes).toHaveLength(1);
    expect(peerNodes[0]).toMatchObject({
      kind: "thread_wait",
      status: "completed",
      completedAt: "2026-12-18T16:50:00.000Z",
    });
    expect(dep?.nodes.find((n) => n.threadId === "thread:peer-two-route-child")).toMatchObject({
      kind: "subagent",
      status: "working",
    });
    expect(dep?.nodes.find((n) => n.kind === "external_wait")).toMatchObject({
      status: "waiting",
    });
    expect(dep?.activeCount).toBe(3);
    expect(dep?.activeNodes.map((n) => n.key)).not.toContain(peerNodes[0]?.key);

    // Direct-subagent two-route: source directly owns the resolved peer as a subagent
    const directSubPeer = makeThread({
      ...resolvedPeer,
      id: "thread:peer-direct-sub" as ThreadId,
      lineage: {
        parentThreadId: "thread:src-direct-sub" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-direct-sub" as ThreadId,
      },
    });
    const directSubChild = makeThread({
      ...runningChild,
      id: "thread:peer-direct-sub-child" as ThreadId,
      lineage: {
        parentThreadId: "thread:peer-direct-sub" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-direct-sub" as ThreadId,
      },
    });
    const directSource = makeThread({
      id: "thread:src-direct-sub" as ThreadId,
      title: "Direct Subagent Source",
      lifecycleSummary: makeCurrentSummary({
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting direct subagent confirmation",
            owner: "thread:peer-direct-sub",
            nextEvent: "Confirm subagent output",
            needsUserOutput: false,
          },
        ],
        obligationCount: 1,
      }),
    });
    const directGraph = buildThreadDependencyGraph({
      roots: [directSource],
      shells: [directSource, directSubPeer, directSubChild],
      nowMs: NOW,
    });
    const directDep = directGraph.get(`${ENV}:thread:src-direct-sub`);
    const directPeerNodes =
      directDep?.nodes.filter((n) => n.threadId === "thread:peer-direct-sub") ?? [];
    expect(directPeerNodes).toHaveLength(1);
    expect(directPeerNodes[0]).toMatchObject({
      kind: "subagent",
      status: "completed",
      completedAt: "2026-12-18T16:50:00.000Z",
    });
    expect(directDep?.activeCount).toBe(2);

    // Control: ordinary completed intermediate (no recorded obligation) IS still promoted
    const ordinarySource = makeThread({
      id: "thread:src-ordinary" as ThreadId,
      title: "Ordinary Root",
    });
    const ordinaryMid = makeThread({
      id: "thread:mid-ordinary" as ThreadId,
      title: "Ordinary Completed Subagent",
      lineage: {
        parentThreadId: "thread:src-ordinary" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-ordinary" as ThreadId,
      },
    });
    const ordinaryLeaf = makeThread({
      ...runningChild,
      id: "thread:leaf-ordinary" as ThreadId,
      lineage: {
        parentThreadId: "thread:mid-ordinary" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-ordinary" as ThreadId,
      },
    });
    const ordinaryGraph = buildThreadDependencyGraph({
      roots: [ordinarySource],
      shells: [ordinarySource, ordinaryMid, ordinaryLeaf],
      nowMs: NOW,
    });
    const ordinaryDep = ordinaryGraph.get(`${ENV}:thread:src-ordinary`);
    expect(ordinaryDep?.nodes.find((n) => n.threadId === "thread:mid-ordinary")).toMatchObject({
      status: "waiting",
      completedAt: null,
    });
    expect(ordinaryDep?.activeCount).toBe(2);
  });

  it("classifies a held waiting peer as stopped while keeping a genuinely running turn with held messages working", () => {
    const heldWaitingPeer = makeThread({
      id: "thread:peer-held-waiting" as ThreadId,
      title: "Held Waiting Peer",
      heldQueuedCount: 2,
      runtime: {
        status: "waiting",
        activeRunId: "run-wait" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-wait" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:55:00.000Z",
        startedAt: "2026-12-18T16:55:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });
    const heldRunningPeer = makeThread({
      id: "thread:peer-held-running" as ThreadId,
      title: "Held Running Peer",
      heldQueuedCount: 2,
      runtime: {
        status: "running",
        activeRunId: "run-active" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-active" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:55:00.000Z",
        startedAt: "2026-12-18T16:55:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });

    expect(classifyCanonicalThreadStatus({ thread: heldWaitingPeer, nowMs: NOW })).toMatchObject({
      state: "stopped",
      group: "Stopped",
      label: "Queue held",
    });
    expect(classifyCanonicalThreadStatus({ thread: heldRunningPeer, nowMs: NOW })).toMatchObject({
      state: "working",
      group: "Working",
    });

    const srcWaiting = makeThread({
      id: "thread:src-held-waiting" as ThreadId,
      lifecycleSummary: makeCurrentSummary({
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting held waiting peer",
            owner: "thread:peer-held-waiting",
            nextEvent: "Resume held peer",
            needsUserOutput: false,
          },
        ],
        obligationCount: 1,
      }),
    });
    const srcRunning = makeThread({
      id: "thread:src-held-running" as ThreadId,
      lifecycleSummary: makeCurrentSummary({
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting held running peer",
            owner: "thread:peer-held-running",
            nextEvent: "Wait for running peer",
            needsUserOutput: false,
          },
        ],
        obligationCount: 1,
      }),
    });

    const graph = buildThreadDependencyGraph({
      roots: [srcWaiting, srcRunning],
      shells: [srcWaiting, srcRunning, heldWaitingPeer, heldRunningPeer],
      nowMs: NOW,
    });

    const depWaiting = graph.get(`${ENV}:thread:src-held-waiting`);
    expect(depWaiting?.activeCount).toBe(1);
    const heldWaitNode = depWaiting?.nodes.find((n) => n.threadId === "thread:peer-held-waiting");
    expect(heldWaitNode).toMatchObject({
      kind: "thread_wait",
      status: "stopped",
    });
    expect(heldWaitNode?.detail).toContain("2 queued messages held");

    const depRunning = graph.get(`${ENV}:thread:src-held-running`);
    expect(depRunning?.activeCount).toBe(1);
    expect(depRunning?.nodes.find((n) => n.threadId === "thread:peer-held-running")).toMatchObject({
      kind: "thread_wait",
      status: "working",
    });
  });

  it("explains a goal-paused thread without claiming a scheduled snooze wake time", () => {
    const goalPausedPeer = makeThread({
      id: "thread:peer-goal-paused" as ThreadId,
      title: "Goal Paused Peer",
      snoozedUntil: null,
      goal: {
        objective: "Hold until release window",
        status: "paused",
      },
    });
    const rootStatus = classifyCanonicalThreadStatus({ thread: goalPausedPeer, nowMs: NOW });
    expect(rootStatus).toMatchObject({
      state: "paused",
      group: "Planned",
      label: "Paused",
      detail: "Thread goal is paused until resumed.",
    });

    const source = makeThread({
      id: "thread:src-goal-paused" as ThreadId,
      lifecycleSummary: makeCurrentSummary({
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting goal-paused peer",
            owner: "thread:peer-goal-paused",
            nextEvent: "Resume peer goal",
            needsUserOutput: false,
          },
        ],
        obligationCount: 1,
      }),
    });
    const graph = buildThreadDependencyGraph({
      roots: [source],
      shells: [source, goalPausedPeer],
      nowMs: NOW,
    });
    const pausedNode = graph
      .get(`${ENV}:thread:src-goal-paused`)
      ?.nodes.find((n) => n.threadId === "thread:peer-goal-paused");
    expect(pausedNode).toMatchObject({
      kind: "thread_wait",
      status: "paused",
      detail: "Thread goal is paused until resumed.",
    });
    expect(pausedNode?.detail).not.toContain("snoozed");
  });

  it("deduplicates a linked pending subagent task in both child orders while keeping unmatched tasks visible", () => {
    const resolvedPeer = makeThread({
      id: "thread:peer-linked-task" as ThreadId,
      title: "Resolved Linked Peer",
      lineage: {
        parentThreadId: "thread:src-linked-task" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-linked-task" as ThreadId,
      },
      settledOverride: "settled",
      settledAt: "2026-12-18T16:52:00.000Z",
      latestRun: {
        runId: "run-peer" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:00.000Z",
        completedAt: "2026-12-18T16:50:00.000Z",
        assistantMessageId: null,
      },
    });
    const runningChild = makeThread({
      id: "thread:peer-linked-task-child" as ThreadId,
      title: "Running Child Under Linked Peer",
      lineage: {
        parentThreadId: "thread:peer-linked-task" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-linked-task" as ThreadId,
      },
      runtime: {
        status: "running",
        activeRunId: "run-child" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-child" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:42:00.000Z",
        startedAt: "2026-12-18T16:42:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });
    const waitingWorker = makeThread({
      id: "thread:worker-linked-task" as ThreadId,
      title: "Worker Waiting On Linked Peer",
      lineage: {
        parentThreadId: "thread:src-linked-task" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "thread:src-linked-task" as ThreadId,
      },
      runtime: {
        status: "running",
        activeRunId: "run-worker" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-worker" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:45:00.000Z",
        startedAt: "2026-12-18T16:45:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      activeWork: {
        kind: "thread",
        label: "Waiting on Resolved Linked Peer",
        startedAt: "2026-12-18T16:45:00.000Z",
        waitThreadId: "thread:peer-linked-task",
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });
    const source = makeThread({
      id: "thread:src-linked-task" as ThreadId,
      title: "Source Linked Task Coordinator",
      pendingBackgroundTasks: [
        {
          taskId: "t-linked",
          kind: "subagent",
          description: "Resolved Linked Peer",
          childThreadId: "thread:peer-linked-task" as ThreadId,
        },
      ],
      lifecycleSummary: makeCurrentSummary({
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting peer verification",
            owner: "thread:peer-linked-task",
            nextEvent: "Confirm peer verification",
            needsUserOutput: false,
          },
        ],
        obligationCount: 1,
      }),
    });

    for (const shells of [
      [source, waitingWorker, resolvedPeer, runningChild],
      [source, resolvedPeer, waitingWorker, runningChild],
    ]) {
      const graph = buildThreadDependencyGraph({
        roots: [source],
        shells,
        nowMs: NOW,
      });
      const dep = graph.get(`${ENV}:thread:src-linked-task`);
      const peerNodes = dep?.nodes.filter((n) => n.threadId === "thread:peer-linked-task") ?? [];
      expect(peerNodes).toHaveLength(1);
      expect(peerNodes[0]).toMatchObject({
        status: "completed",
        completedAt: "2026-12-18T16:50:00.000Z",
        detail: "Resolved.",
      });
      expect(dep?.activeCount).toBe(3);
      expect(dep?.activeNodes.filter((n) => n.threadId === "thread:peer-linked-task")).toEqual([]);
    }

    // Unmatched pending subagent task stays visible
    const sourceWithUnmatched = makeThread({
      ...source,
      pendingBackgroundTasks: [
        ...source.pendingBackgroundTasks,
        {
          taskId: "t-unmatched",
          kind: "subagent",
          description: "Unmatched Subagent Task",
          childThreadId: "thread:unmatched-child" as ThreadId,
        },
      ],
    });
    const unmatchedGraph = buildThreadDependencyGraph({
      roots: [sourceWithUnmatched],
      shells: [sourceWithUnmatched, waitingWorker, resolvedPeer, runningChild],
      nowMs: NOW,
    });
    const unmatchedDep = unmatchedGraph.get(`${ENV}:thread:src-linked-task`);
    expect(unmatchedDep?.activeCount).toBe(4);
    expect(unmatchedDep?.nodes.find((n) => n.threadId === "thread:unmatched-child")).toMatchObject({
      kind: "subagent",
      status: "working",
      label: "Unmatched Subagent Task",
    });

    // Running peer with linked task in worker-first order also emits only one row
    const runningPeer = makeThread({
      ...resolvedPeer,
      settledOverride: null,
      settledAt: null,
      runtime: {
        status: "running",
        activeRunId: "run-peer-live" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-peer-live" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    const runningGraph = buildThreadDependencyGraph({
      roots: [source],
      shells: [source, waitingWorker, runningPeer, runningChild],
      nowMs: NOW,
    });
    expect(
      runningGraph
        .get(`${ENV}:thread:src-linked-task`)
        ?.nodes.filter((n) => n.threadId === "thread:peer-linked-task"),
    ).toHaveLength(1);
  });

  it("preserves held-queue and paused-goal explanations on live-wait and direct-subagent routes with a running descendant", () => {
    const heldPeerBase = makeThread({
      id: "thread:peer-held-multi" as ThreadId,
      title: "Held Multi-Route Peer",
      heldQueuedCount: 2,
      runtime: {
        status: "waiting",
        activeRunId: "run-held" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-held" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:55:00.000Z",
        startedAt: "2026-12-18T16:55:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      updatedAt: "2026-12-18T16:59:30.000Z",
    });
    const pausedPeerBase = makeThread({
      id: "thread:peer-paused-multi" as ThreadId,
      title: "Paused Multi-Route Peer",
      snoozedUntil: null,
      goal: {
        objective: "Hold until release window",
        status: "paused",
      },
    });

    const cases = [
      {
        peer: heldPeerBase,
        expectedStatus: "stopped" as const,
        expectedDetailFragment: "2 queued messages held",
      },
      {
        peer: pausedPeerBase,
        expectedStatus: "paused" as const,
        expectedDetailFragment: "Thread goal is paused until resumed.",
      },
    ];

    for (const { peer, expectedStatus, expectedDetailFragment } of cases) {
      const child = makeThread({
        id: `${peer.id}:child` as ThreadId,
        title: `Running Child of ${peer.title}`,
        lineage: {
          parentThreadId: peer.id,
          relationshipToParent: "subagent",
          rootThreadId: peer.id,
        },
        runtime: {
          status: "running",
          activeRunId: "run-desc" as RunId,
          providerInstanceId: "claudeAgent" as ProviderInstanceId,
          providerName: "Claude",
          lastError: null,
          lastErrorClass: null,
          updatedAt: "2026-12-18T16:59:00.000Z",
        },
        latestRun: {
          runId: "run-desc" as RunId,
          status: "running",
          requestedAt: "2026-12-18T16:56:00.000Z",
          startedAt: "2026-12-18T16:56:00.000Z",
          completedAt: null,
          assistantMessageId: null,
        },
        updatedAt: "2026-12-18T16:59:30.000Z",
      });

      // Route 1: sibling waiting worker visits peer via live wait + recorded obligation on source
      const srcWait = makeThread({
        id: `src-wait:${peer.id}` as ThreadId,
        title: "Wait Route Source",
        lifecycleSummary: makeCurrentSummary({
          obligations: [
            {
              kind: "dependency",
              reason: "Awaiting peer",
              owner: peer.id,
              nextEvent: "Peer resumes",
              needsUserOutput: false,
            },
          ],
          obligationCount: 1,
        }),
      });
      const workerWait = makeThread({
        id: `worker-wait:${peer.id}` as ThreadId,
        title: "Waiting Sibling Worker",
        lineage: {
          parentThreadId: srcWait.id,
          relationshipToParent: "subagent",
          rootThreadId: srcWait.id,
        },
        runtime: {
          status: "running",
          activeRunId: "run-ww" as RunId,
          providerInstanceId: "claudeAgent" as ProviderInstanceId,
          providerName: "Claude",
          lastError: null,
          lastErrorClass: null,
          updatedAt: "2026-12-18T16:59:00.000Z",
        },
        latestRun: {
          runId: "run-ww" as RunId,
          status: "running",
          requestedAt: "2026-12-18T16:55:00.000Z",
          startedAt: "2026-12-18T16:55:00.000Z",
          completedAt: null,
          assistantMessageId: null,
        },
        activeWork: {
          kind: "thread",
          label: `Waiting on ${peer.title}`,
          startedAt: "2026-12-18T16:55:00.000Z",
          waitThreadId: peer.id,
        },
        updatedAt: "2026-12-18T16:59:30.000Z",
      });
      const waitGraph = buildThreadDependencyGraph({
        roots: [srcWait],
        shells: [srcWait, workerWait, peer, child],
        nowMs: NOW,
      });
      const waitDep = waitGraph.get(`${ENV}:${srcWait.id}`);
      const waitPeerNode = waitDep?.primaryChain.find((n) => n.threadId === peer.id);
      expect(waitPeerNode).toMatchObject({
        kind: "thread_wait",
        status: expectedStatus,
      });
      expect(waitPeerNode?.detail).toContain(expectedDetailFragment);

      // Route 2: direct subagent lineage + recorded obligation on source
      const srcDirect = makeThread({
        id: `src-direct:${peer.id}` as ThreadId,
        title: "Direct Lineage Source",
        lifecycleSummary: makeCurrentSummary({
          obligations: [
            {
              kind: "dependency",
              reason: "Awaiting subagent",
              owner: peer.id,
              nextEvent: "Subagent resumes",
              needsUserOutput: false,
            },
          ],
          obligationCount: 1,
        }),
      });
      const directPeer = makeThread({
        ...peer,
        lineage: {
          parentThreadId: srcDirect.id,
          relationshipToParent: "subagent",
          rootThreadId: srcDirect.id,
        },
      });
      const directGraph = buildThreadDependencyGraph({
        roots: [srcDirect],
        shells: [srcDirect, directPeer, child],
        nowMs: NOW,
      });
      const directDep = directGraph.get(`${ENV}:${srcDirect.id}`);
      const directPeerNode = directDep?.primaryChain.find((n) => n.threadId === peer.id);
      expect(directPeerNode).toMatchObject({
        kind: "subagent",
        status: expectedStatus,
      });
      expect(directPeerNode?.detail).toContain(expectedDetailFragment);
    }
  });
});
