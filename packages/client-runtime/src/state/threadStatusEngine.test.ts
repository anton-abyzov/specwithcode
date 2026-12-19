import type {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  ThreadPullRequestLink,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { presentThreadShell, type EnvironmentThreadShell } from "./models.ts";
import {
  activeDelegatedParentKeys,
  buildDependencyTimeline,
  buildThreadDependencyGraph,
  CANONICAL_THREAD_GROUPS,
  CANONICAL_THREAD_STATES,
  canonicalStateToGroup,
  extractLifecycleThreadRefs,
  classifyCanonicalThreadStatus,
  detectOomFailure,
  formatRunFailureReason,
  hasReportedDependencyWait,
  isThreadWaitingOnPeerTool,
  resolveIdleReason,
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
    modelSelection: { instanceId: "claudeAgent" as ProviderInstanceId, model: "claude-opus-4-6" },
    runtimeMode: "full-access" as const,
    interactionMode: "default" as const,
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: id,
      parentThreadId: null,
      relationshipToParent: "root" as const,
      depth: 0,
    },
    forkedFrom: null,
    movedTo: null,
    movedFrom: null,
    activeProviderThreadId: null,
    latestRun: {
      runId: "run-1" as RunId,
      status: "completed" as const,
      requestedAt: "2026-12-18T16:30:00.000Z",
      startedAt: "2026-12-18T16:30:05.000Z",
      completedAt: "2026-12-18T16:35:00.000Z",
      assistantMessageId: null,
    },
    runtime: null,
    latestUserMessageAt: "2026-12-18T16:30:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: ["claudeAgent" as ProviderInstanceId],
    goal: null,
    itemCount: 4,
    visibleItemCount: 4,
    createdAt: "2026-12-18T16:25:00.000Z",
    updatedAt: "2026-12-18T16:35:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {
      pendingRuntimeRequest: null,
      creationSource: "user",
      activeWork: null,
    },
  } as unknown as EnvironmentThreadShell;

  return {
    ...base,
    ...overrides,
    source: {
      ...base.source,
      ...(overrides.source ?? {}),
    },
  } as EnvironmentThreadShell;
}

describe("threadStatusEngine", () => {
  it("classifies runtime.status === idle with completed run and no receipt as Finished (not Waiting)", () => {
    const idleRuntime = makeThread({
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
    });
    const result = classifyCanonicalThreadStatus({ thread: idleRuntime, nowMs: NOW });
    expect(result.state).toBe("finished");
    expect(result.group).toBe("Finished");
    expect(result.label).toBe("Finished, not resolved");
    expect(result.waitingOnDependencies).toBe(false);
    expect(result.ownWorking).toBe(false);
  });

  it("exposes all 9 canonical groups and maps every CanonicalThreadState via canonicalStateToGroup", () => {
    expect(CANONICAL_THREAD_GROUPS).toEqual([
      "Needs you",
      "Working",
      "Waiting",
      "Failed",
      "Stopped",
      "Planned",
      "Unknown",
      "Finished",
      "Resolved",
    ]);
    expect(CANONICAL_THREAD_STATES.map((state) => [state, canonicalStateToGroup(state)])).toEqual([
      ["needs_you", "Needs you"],
      ["working", "Working"],
      ["waiting", "Waiting"],
      ["failed", "Failed"],
      ["stopped", "Stopped"],
      ["planned", "Planned"],
      ["paused", "Planned"],
      ["unknown", "Unknown"],
      ["finished", "Finished"],
      ["resolved", "Resolved"],
    ]);
  });

  it("keeps Needs you strictly owner-only (never failed runs, never held queues, never waits)", () => {
    const failed = makeThread({
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: "Provider crashed: exit code 137 (SIGKILL)",
        lastErrorClass: "provider_error",
        updatedAt: "2026-12-18T16:40:00.000Z",
      },
    });
    const failedStatus = classifyCanonicalThreadStatus({ thread: failed, nowMs: NOW });
    expect(failedStatus.state).toBe("failed");
    expect(failedStatus.group).toBe("Failed");
    expect(failedStatus.idleReason?.kind).toBe("failed");
    expect(failedStatus.idleReason?.label).toBe("Out of memory");
    expect(failedStatus.idleReason?.isOom).toBe(true);

    const held = makeThread({ heldQueuedCount: 2 });
    const heldStatus = classifyCanonicalThreadStatus({ thread: held, nowMs: NOW });
    expect(heldStatus.state).toBe("stopped");
    expect(heldStatus.group).toBe("Stopped");
    expect(heldStatus.idleReason?.kind).toBe("held");
    expect(heldStatus.idleReason?.label).toBe("Queue held");

    const usageLimit = makeThread({
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: "Rate limit exceeded",
        lastErrorClass: "usage_limit",
        updatedAt: "2026-12-18T16:40:00.000Z",
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: usageLimit }).group).toBe("Needs you");
  });

  it("splits active own execution (Working) from dependency waits (Waiting)", () => {
    const activeOwn = makeThread({
      runtime: {
        status: "running",
        activeRunId: "run-2" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: activeOwn })).toMatchObject({
      group: "Working",
      ownWorking: true,
    });

    const waitingOnPeer = makeThread({
      runtime: {
        status: "waiting",
        activeRunId: "run-2" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      activeWork: {
        label: "Waiting for Reviewer",
        startedAt: "2026-12-18T16:55:00.000Z",
        waitThreadId: "thread-2",
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: waitingOnPeer })).toMatchObject({
      group: "Waiting",
      ownWorking: false,
      waitingOnDependencies: true,
    });

    const waitingOnDelegated = makeThread();
    expect(
      classifyCanonicalThreadStatus({
        thread: waitingOnDelegated,
        delegation: {
          working: [{ threadId: "sub-1", title: "Audit worker" }],
          stalled: [],
          unread: [],
        },
      }),
    ).toMatchObject({
      group: "Waiting",
      waitLabel: "Waiting on Audit worker",
    });

    const waitingOnWorkflow = makeThread({
      pendingBackgroundTasks: [
        {
          taskId: "wf-1",
          kind: "workflow",
          description: "Release verification",
        },
      ],
    });
    expect(classifyCanonicalThreadStatus({ thread: waitingOnWorkflow }).group).toBe("Waiting");

    const waitingOnPrWatch = makeThread({
      pullRequests: [
        {
          provider: "github",
          owner: "org",
          repo: "repo",
          number: 1837,
          url: "https://github.com/org/repo/pull/1837",
          source: "linked",
          linkedAt: "2026-12-18T16:30:00.000Z",
          snapshot: {
            title: "Thread status",
            state: "open",
            isDraft: false,
            updatedAt: "2026-12-18T16:30:00.000Z",
            headBranch: "feat/status",
            baseBranch: "main",
            checks: null,
            reviewDecision: null,
          },
          stack: null,
          watch: {
            startedAt: "2026-12-18T16:35:00.000Z",
            headSha: "abc123",
            failedChecks: [],
            passed: false,
            passedChecks: [],
            remarksThrough: "2026-12-18T16:35:00.000Z",
            remarkIds: [],
            conflicting: false,
            wakes: 0,
          },
        } as unknown as ThreadPullRequestLink,
      ],
    });
    expect(classifyCanonicalThreadStatus({ thread: waitingOnPrWatch })).toMatchObject({
      group: "Waiting",
      waitLabel: "Waiting on PR #1837",
    });
  });

  it("honors Stop semantics: stopped/interrupted runs stay Stopped, not Waiting on stale reportedWait", () => {
    const stopped = makeThread({
      latestRun: {
        runId: "run-2" as RunId,
        status: "cancelled",
        requestedAt: "2026-12-18T16:30:00.000Z",
        startedAt: "2026-12-18T16:30:05.000Z",
        completedAt: "2026-12-18T16:35:00.000Z",
        assistantMessageId: null,
      },
      reportedWait: "Waiting for CI",
    });
    const result = classifyCanonicalThreadStatus({ thread: stopped, nowMs: NOW });
    expect(result.state).toBe("stopped");
    expect(result.group).toBe("Stopped");
    expect(result.idleReason?.kind).toBe("stopped");
    expect(result.idleReason?.label).toBe("Stopped");
  });

  it("surfaces ready_to_resolve cues for merged PRs and 5/5 plan completion without auto-resolving", () => {
    const merged = makeThread({
      pullRequests: [
        {
          provider: "github",
          owner: "org",
          repo: "repo",
          number: 1532,
          url: "https://github.com/org/repo/pull/1532",
          source: "linked",
          linkedAt: "2026-12-18T16:00:00.000Z",
          snapshot: {
            title: "Shipped fix",
            state: "merged",
            isDraft: false,
            updatedAt: "2026-12-18T16:20:00.000Z",
            headBranch: "fix/a",
            baseBranch: "main",
            checks: null,
            reviewDecision: null,
          },
          stack: null,
        } as unknown as ThreadPullRequestLink,
      ],
    });
    const mergedStatus = classifyCanonicalThreadStatus({ thread: merged, nowMs: NOW });
    expect(mergedStatus.state).toBe("finished");
    expect(mergedStatus.group).toBe("Finished");
    expect(mergedStatus.readyToResolve).toBe(true);
    expect(mergedStatus.idleReason).toMatchObject({
      kind: "ready_to_resolve",
      label: "PR #1532 merged",
    });

    const allTasksDone = makeThread({
      planProgress: { completed: 5, total: 5, current: null, next: null },
    });
    expect(resolveIdleReason(allTasksDone)).toMatchObject({
      kind: "ready_to_resolve",
      label: "5/5 done",
    });
  });

  it("detects OOM / RAM failures and preserves expired token formatting", () => {
    expect(detectOomFailure("FATAL ERROR: JavaScript heap out of memory")).toBe(true);
    expect(detectOomFailure("Container OOMKilled by kernel")).toBe(true);
    expect(detectOomFailure("Process exited with code 137")).toBe(true);
    expect(detectOomFailure("spawn ENOMEM")).toBe(true);
    expect(detectOomFailure("Command timed out and received SIGKILL")).toBe(false);
    expect(detectOomFailure("Port allocation failed")).toBe(false);
    expect(detectOomFailure("Process killed by SIGKILL")).toBe(false);
    expect(detectOomFailure("OOMKilled (SIGKILL)")).toBe(true);
    expect(detectOomFailure("Network timeout")).toBe(false);
    expect(formatRunFailureReason("401 Unauthorized: token_expired")).toContain("sign-in expired");
    expect(formatRunFailureReason("Container killed by signal 9 (OOMKilled)")).toContain(
      "Out of memory",
    );
  });

  it("builds cycle-safe multi-hop dependency chains (thread A -> peer B -> subagent C) and Gantt timeline", () => {
    const threadA = makeThread({
      id: "thread-a" as ThreadId,
      title: "Coordinator Feature",
      runtime: {
        status: "waiting",
        activeRunId: "run-a" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      activeWork: {
        label: "Waiting on Worker B",
        startedAt: "2026-12-18T16:45:00.000Z",
        waitThreadId: "thread-b",
      },
    });
    const threadB = makeThread({
      id: "thread-b" as ThreadId,
      title: "Worker B",
      runtime: {
        status: "waiting",
        activeRunId: "run-b" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      // Introduce a cycle back to thread-a to verify cycle safety!
      activeWork: {
        label: "Checking back",
        startedAt: "2026-12-18T16:50:00.000Z",
        waitThreadId: "thread-a",
      },
    });
    const subagentC = makeThread({
      id: "sub-c" as ThreadId,
      title: "Review Subagent C",
      lineage: {
        rootThreadId: "thread-b" as ThreadId,
        parentThreadId: "thread-b" as ThreadId,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: "run-c" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:30.000Z",
      },
    });

    const graph = buildThreadDependencyGraph({
      roots: [threadA, threadB],
      shells: [threadA, threadB, subagentC],
      nowMs: NOW,
    });

    const depA = graph.get(`${ENV}:thread-a`)!;
    expect(depA.activeCount).toBe(2);
    expect(depA.primaryChain.map((n) => n.label)).toEqual(["Worker B", "Review Subagent C"]);
    expect(depA.summaryLabel).toBe("Waiting on Worker B → Review Subagent C");

    const statuses = new Map([
      [`${ENV}:thread-a`, classifyCanonicalThreadStatus({ thread: threadA, dependencies: depA })],
      [
        `${ENV}:thread-b`,
        classifyCanonicalThreadStatus({
          thread: threadB,
          dependencies: graph.get(`${ENV}:thread-b`),
        }),
      ],
    ]);

    const timeline = buildDependencyTimeline({
      threads: [threadA, threadB],
      statuses,
      dependencies: graph,
      nowMs: NOW,
    });

    expect(timeline.rows.length).toBeGreaterThanOrEqual(4);
    expect(timeline.edges.some((edge) => edge.kind === "thread_wait")).toBe(true);
    expect(timeline.edges.some((edge) => edge.kind === "subagent")).toBe(true);
    expect(timeline.ticks).toHaveLength(5);
    expect(timeline.ticks.at(-1)?.label).toBe("Now");
  });

  it("ignores leftover reportedWait on a completed subagent so it never holds its parent in Waiting", () => {
    const parent = makeThread({
      id: "parent-1" as ThreadId,
      title: "Parent Feature",
    });
    const finishedSub = makeThread({
      id: "sub-finished" as ThreadId,
      title: "Completed Reviewer",
      lineage: {
        rootThreadId: "parent-1" as ThreadId,
        parentThreadId: "parent-1" as ThreadId,
        relationshipToParent: "subagent",
      },
      latestRun: {
        runId: "run-sub" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:10:00.000Z",
        startedAt: "2026-12-18T16:10:05.000Z",
        completedAt: "2026-12-18T16:20:00.000Z",
        assistantMessageId: null,
      },
      reportedWait: "Waiting for CI checks",
    });

    const graph = buildThreadDependencyGraph({
      roots: [parent],
      shells: [parent, finishedSub],
      nowMs: NOW,
    });
    const dep = graph.get(`${ENV}:parent-1`)!;
    expect(dep.activeCount).toBe(0);
    expect(dep.nodes.find((n) => n.threadId === "sub-finished")?.status).toBe("completed");
    expect(dep.nodes.some((n) => n.kind === "external_wait")).toBe(false);

    const status = classifyCanonicalThreadStatus({ thread: parent, dependencies: dep, nowMs: NOW });
    expect(status.state).toBe("finished");
    expect(status.group).toBe("Finished");
  });

  it("keeps held threads in Stopped (Queue held) even with background tasks, reportedWait, or watched PRs", () => {
    const heldWithDeps = makeThread({
      id: "held-1" as ThreadId,
      heldQueuedCount: 2,
      reportedWait: "Waiting for CI",
      pendingBackgroundTasks: [
        {
          taskId: "bg-1",
          kind: "command",
          description: "Dev server",
          status: "running",
        } as unknown as NonNullable<EnvironmentThreadShell["pendingBackgroundTasks"]>[number],
      ],
      pullRequests: [
        {
          host: "github.com",
          repository: "org/repo",
          number: 99,
          url: "https://github.com/org/repo/pull/99",
          source: "agent",
          linkedAt: "2026-12-18T16:00:00.000Z",
          snapshot: { state: "open", isDraft: false },
          stack: null,
          watch: {
            startedAt: "2026-12-18T16:00:00.000Z",
            failedChecks: [],
            passed: false,
            conflicting: false,
          },
        } as unknown as ThreadPullRequestLink,
      ],
    });

    const graph = buildThreadDependencyGraph({
      roots: [heldWithDeps],
      shells: [heldWithDeps],
      nowMs: NOW,
    });
    const dep = graph.get(`${ENV}:held-1`)!;
    expect(dep.activeCount).toBe(0);

    const status = classifyCanonicalThreadStatus({
      thread: heldWithDeps,
      dependencies: dep,
      nowMs: NOW,
    });
    expect(status.state).toBe("stopped");
    expect(status.group).toBe("Stopped");
    expect(status.idleReason?.kind).toBe("held");
    expect(status.idleReason?.label).toBe("Queue held");
  });

  it("anchors Dependency Timeline minMs to active chains when 30-day-old Idle threads exist", () => {
    const active = makeThread({
      id: "active-now" as ThreadId,
      title: "Active Now",
      runtime: {
        status: "running",
        activeRunId: "run-now" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:58:00.000Z",
      },
      latestRun: {
        runId: "run-now" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    const oldIdle = makeThread({
      id: "old-idle" as ThreadId,
      title: "30-day-old Idle",
      createdAt: "2026-11-18T12:00:00.000Z",
      updatedAt: "2026-11-18T13:00:00.000Z",
      latestRun: {
        runId: "run-old" as RunId,
        status: "completed",
        requestedAt: "2026-11-18T12:00:00.000Z",
        startedAt: "2026-11-18T12:00:00.000Z",
        completedAt: "2026-11-18T12:30:00.000Z",
        assistantMessageId: null,
      },
    });
    const statuses = new Map([
      [`${ENV}:active-now`, classifyCanonicalThreadStatus({ thread: active })],
      [`${ENV}:old-idle`, classifyCanonicalThreadStatus({ thread: oldIdle })],
    ]);
    const timeline = buildDependencyTimeline({
      threads: [active, oldIdle],
      statuses,
      dependencies: new Map(),
      nowMs: NOW,
    });
    expect(timeline.minMs).toBe(Date.parse("2026-12-18T16:40:00.000Z"));
    expect(timeline.maxMs).toBe(NOW);
  });

  it("distinguishes watched PR dependency keys across repositories with the same PR number", () => {
    const multiRepo = makeThread({
      id: "multi-pr" as ThreadId,
      pullRequests: [
        {
          host: "github.com",
          repository: "org/repo-a",
          number: 42,
          url: "https://github.com/org/repo-a/pull/42",
          source: "agent",
          linkedAt: "2026-12-18T16:00:00.000Z",
          snapshot: { state: "open", isDraft: false },
          stack: null,
          watch: {
            startedAt: "2026-12-18T16:00:00.000Z",
            failedChecks: [],
            passed: false,
            conflicting: false,
          },
        } as unknown as ThreadPullRequestLink,
        {
          host: "github.com",
          repository: "org/repo-b",
          number: 42,
          url: "https://github.com/org/repo-b/pull/42",
          source: "agent",
          linkedAt: "2026-12-18T16:00:00.000Z",
          snapshot: { state: "open", isDraft: false },
          stack: null,
          watch: {
            startedAt: "2026-12-18T16:00:00.000Z",
            failedChecks: [],
            passed: false,
            conflicting: false,
          },
        } as unknown as ThreadPullRequestLink,
      ],
    });
    const graph = buildThreadDependencyGraph({
      roots: [multiRepo],
      shells: [multiRepo],
      nowMs: NOW,
    });
    const keys = graph.get(`${ENV}:multi-pr`)!.nodes.map((n) => n.key);
    expect(new Set(keys).size).toBe(2);
  });

  it("classifies a running turn blocked in studio_thread_wait (activeWork.waitThreadId) as Waiting", () => {
    const blockingPeer = makeThread({
      id: "peer-run" as ThreadId,
      title: "Peer Runner",
      runtime: {
        status: "running",
        activeRunId: "run-peer" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
    });
    const waiter = makeThread({
      id: "waiter-running" as ThreadId,
      title: "Lead Thread",
      runtime: {
        status: "running",
        activeRunId: "run-lead" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      activeWork: {
        kind: "thread",
        label: "Waiting on Peer Runner",
        startedAt: "2026-12-18T16:55:00.000Z",
        waitThreadId: "peer-run",
      },
    });
    expect(isThreadWaitingOnPeerTool(waiter)).toBe(true);
    const graph = buildThreadDependencyGraph({
      roots: [waiter],
      shells: [waiter, blockingPeer],
      nowMs: NOW,
    });
    const status = classifyCanonicalThreadStatus({
      thread: waiter,
      dependencies: graph.get(`${ENV}:waiter-running`),
    });
    expect(status.group).toBe("Waiting");
    expect(status.ownWorking).toBe(false);
    expect(status.waitingOnDependencies).toBe(true);
    expect(status.waitLabel).toBe("Waiting on Peer Runner");
  });

  it("does not let a settled subagent question pin its lead in Waiting", () => {
    const lead = makeThread({
      id: "lead-settled" as ThreadId,
      title: "Lead Thread",
      latestRun: {
        runId: "run-lead-2" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:05.000Z",
        completedAt: "2026-12-18T16:45:00.000Z",
        assistantMessageId: null,
      },
    });
    const childWithStaleQuestion = makeThread({
      id: "child-stale-q" as ThreadId,
      title: "Answered Helper",
      lineage: {
        rootThreadId: "lead-settled" as ThreadId,
        parentThreadId: "lead-settled" as ThreadId,
        relationshipToParent: "subagent",
      },
      hasPendingUserInput: true,
      latestRun: {
        runId: "run-child-1" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:20:00.000Z",
        startedAt: "2026-12-18T16:20:05.000Z",
        completedAt: "2026-12-18T16:30:00.000Z",
        assistantMessageId: null,
      },
      source: {
        pendingRuntimeRequest: {
          kind: "user_input",
          id: "req-1",
          prompt: "Which file?",
          createdAt: "2026-12-18T16:25:00.000Z",
        },
      } as unknown as EnvironmentThreadShell["source"],
    });
    const graph = buildThreadDependencyGraph({
      roots: [lead],
      shells: [lead, childWithStaleQuestion],
      nowMs: NOW,
    });
    const dep = graph.get(`${ENV}:lead-settled`)!;
    expect(dep.activeCount).toBe(0);
    expect(dep.nodes.find((n) => n.threadId === "child-stale-q")?.status).toBe("completed");
    expect(
      classifyCanonicalThreadStatus({ thread: lead, dependencies: dep, nowMs: NOW }).group,
    ).toBe("Finished");
  });

  it("computes multi-hop activeDelegatedParentKeys and suppresses stale subagent reportedWait", () => {
    const rootThread = makeThread({ id: "root-del" as ThreadId, title: "Root" });
    const midSub = makeThread({
      id: "mid-sub" as ThreadId,
      title: "Mid",
      lineage: {
        rootThreadId: "root-del" as ThreadId,
        parentThreadId: "root-del" as ThreadId,
        relationshipToParent: "subagent",
      },
    });
    const leafSub = makeThread({
      id: "leaf-sub" as ThreadId,
      title: "Leaf",
      lineage: {
        rootThreadId: "root-del" as ThreadId,
        parentThreadId: "mid-sub" as ThreadId,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: "run-leaf" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
    });
    const parents = activeDelegatedParentKeys([rootThread, midSub, leafSub], { nowMs: NOW });
    expect(parents.has(`${ENV}:mid-sub`)).toBe(true);
    expect(parents.has(`${ENV}:root-del`)).toBe(true);

    expect(
      hasReportedDependencyWait({
        reportedWait: "Waiting for CI",
        lineage: midSub.lineage,
        latestRun: { status: "completed" },
      }),
    ).toBe(false);
  });

  it("keeps non-owner usage_limit as Idle reason kind limited rather than failed", () => {
    const remoteLimited = makeThread({
      id: "remote-limit" as ThreadId,
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: "Usage limit reached",
        lastErrorClass: "usage_limit",
        updatedAt: "2026-12-18T16:50:00.000Z",
      } as unknown as EnvironmentThreadShell["runtime"],
    });
    expect(resolveIdleReason(remoteLimited)).toMatchObject({
      kind: "limited",
      label: "Usage limit reached",
    });
  });

  it("classifies a failed native subagent without app runtime as failed (not completed)", () => {
    const parent = makeThread({ id: "native-parent" as ThreadId, title: "Parent" });
    const failedNative = makeThread({
      id: "native-fail" as ThreadId,
      title: "Native Worker",
      lineage: {
        rootThreadId: "native-parent" as ThreadId,
        parentThreadId: "native-parent" as ThreadId,
        relationshipToParent: "subagent",
      },
      runtime: null,
      source: {
        nativeSubagentStatus: "failed",
      } as unknown as EnvironmentThreadShell["source"],
    });
    const graph = buildThreadDependencyGraph({
      roots: [parent],
      shells: [parent, failedNative],
      nowMs: NOW,
    });
    expect(
      graph.get(`${ENV}:native-parent`)!.nodes.find((n) => n.threadId === "native-fail")?.status,
    ).toBe("failed");
  });

  it("keeps live timeline window focused when an old PR-watch root exists and reports hiddenRoots", () => {
    const live = makeThread({
      id: "live-1" as ThreadId,
      title: "Live Worker",
      runtime: {
        status: "running",
        activeRunId: "run-live" as RunId,
        providerInstanceId: "claudeAgent" as ProviderInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-18T16:58:00.000Z",
      },
      latestRun: {
        runId: "run-live" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:50:00.000Z",
        startedAt: "2026-12-18T16:50:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    const oldPrWatch = makeThread({
      id: "old-pr" as ThreadId,
      title: "Old PR Watch",
      createdAt: "2026-12-10T10:00:00.000Z",
      latestRun: {
        runId: "run-old-pr" as RunId,
        status: "completed",
        requestedAt: "2026-12-10T10:00:00.000Z",
        startedAt: "2026-12-10T10:00:00.000Z",
        completedAt: "2026-12-10T10:20:00.000Z",
        assistantMessageId: null,
      },
      pullRequests: [
        {
          host: "github.com",
          repository: "org/repo",
          number: 77,
          url: "https://github.com/org/repo/pull/77",
          source: "agent",
          linkedAt: "2026-12-10T10:15:00.000Z",
          snapshot: { state: "open", isDraft: false },
          stack: null,
          watch: {
            startedAt: "2026-12-10T10:15:00.000Z",
            failedChecks: [],
            passed: false,
            conflicting: false,
          },
        } as unknown as ThreadPullRequestLink,
      ],
    });
    const graph = buildThreadDependencyGraph({
      roots: [live, oldPrWatch],
      shells: [live, oldPrWatch],
      nowMs: NOW,
    });
    const statuses = new Map([
      [
        `${ENV}:live-1`,
        classifyCanonicalThreadStatus({ thread: live, dependencies: graph.get(`${ENV}:live-1`) }),
      ],
      [
        `${ENV}:old-pr`,
        classifyCanonicalThreadStatus({
          thread: oldPrWatch,
          dependencies: graph.get(`${ENV}:old-pr`),
        }),
      ],
    ]);
    const timeline = buildDependencyTimeline({
      threads: [live, oldPrWatch],
      statuses,
      dependencies: graph,
      nowMs: NOW,
      maxRoots: 1,
    });
    expect(timeline.minMs).toBe(Date.parse("2026-12-18T16:50:00.000Z"));
    expect(timeline.totalRoots).toBe(2);
    expect(timeline.hiddenRoots).toBe(1);
  });

  it("projects lifecycleSummary through presentThreadShell and classifies recorded obligations, gates, expiry, and scoped completion", () => {
    const baseSummary = {
      runId: "run-1",
      acceptanceRevision: "run-1",
      requestedAt: "2026-12-18T16:00:00.000Z",
      recordedAt: "2026-12-18T16:30:00.000Z",
      validUntil: "2026-12-19T16:30:00.000Z",
      kind: "code" as const,
      scope: "Align thread and board status",
      reportedBy: "thread:worker-1",
      gates: {
        push: "verified" as const,
        merge: "verified" as const,
        deployment: "pending" as const,
        deliverable: "verified" as const,
        verification: "verified" as const,
      },
      pendingGates: [{ gate: "deployment" as const, reason: "Waiting for 6-hour release train" }],
      obligations: [
        {
          kind: "deployment" as const,
          reason: "Waiting for scheduled release verification",
          owner: "thread:release-train",
          nextEvent: "Release receipt from thread:release-train",
          needsUserOutput: false,
        },
      ],
      obligationCount: 1,
      goalObligations: [],
      goalObligationCount: 0,
    };

    // presentThreadShell forwards lifecycleSummary onto EnvironmentThreadShell
    const utcNow = DateTime.makeUnsafe("2026-12-18T16:30:00.000Z");
    const rawShell = {
      createdBy: "user" as const,
      creationSource: "web" as const,
      id: "thread:raw-1" as ThreadId,
      projectId: PROJ,
      title: "Raw Shell",
      providerInstanceId: "codex" as ProviderInstanceId,
      modelSelection: { instanceId: "codex" as ProviderInstanceId, model: "gpt-5.4" },
      runtimeMode: "full-access" as const,
      interactionMode: "default" as const,
      branch: null,
      worktreePath: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: "thread:raw-1" as ThreadId,
      },
      forkedFrom: null,
      activeProviderThreadId: null,
      latestRunId: "run-1" as RunId,
      activeRunId: null,
      status: "completed" as const,
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: null,
      hasActionableProposedPlan: false,
      itemCount: 2,
      visibleItemCount: 2,
      createdAt: utcNow,
      updatedAt: utcNow,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      deletedAt: null,
      lifecycleSummary: baseSummary,
    };
    const presented = presentThreadShell(ENV, rawShell);
    expect(presented.lifecycleSummary).toEqual(baseSummary);

    // 1. Recorded operational obligation connects to peer thread in dependency graph
    const releasePeer = makeThread({
      id: "thread:release-train" as ThreadId,
      title: "Release Train Coordinator",
      runtime: {
        status: "running",
        activeRunId: "run-rel" as RunId,
        providerInstanceId: "codex" as ProviderInstanceId,
        providerName: "Codex",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:55:00.000Z",
      },
    });
    const waitingOwner = makeThread({
      id: "thread:feature-a" as ThreadId,
      title: "Feature A",
      lifecycleSummary: baseSummary,
    });
    expect(extractLifecycleThreadRefs("Owner: thread:release-train, next mcp:peer-99.")).toEqual([
      "thread:release-train",
      "mcp:peer-99",
    ]);
    const graph = buildThreadDependencyGraph({
      roots: [waitingOwner],
      shells: [waitingOwner, releasePeer],
      nowMs: NOW,
    });
    const dep = graph.get(`${ENV}:thread:feature-a`);
    expect(dep?.activeCount).toBe(1);
    expect(dep?.primaryChain[0]).toMatchObject({
      kind: "thread_wait",
      label: "Release Train Coordinator",
      threadId: "thread:release-train",
    });
    const waitingStatus = classifyCanonicalThreadStatus({
      thread: waitingOwner,
      dependencies: dep,
      nowMs: NOW,
    });
    expect(waitingStatus).toMatchObject({
      state: "waiting",
      group: "Waiting",
      owner: "thread:release-train",
      rootCause: "Waiting for scheduled release verification",
      waitLabel: "Waiting on Release Train Coordinator",
    });

    // 2. Strict Needs you: user_action with needsUserOutput: false stays Waiting; needsUserOutput: true -> Needs you
    const nonOutputUserAction = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        obligations: [
          {
            kind: "user_action",
            reason: "External approval queued",
            owner: "ops-review",
            nextEvent: "Approval posted",
            needsUserOutput: false,
          },
        ],
      },
    });
    expect(
      classifyCanonicalThreadStatus({ thread: nonOutputUserAction, nowMs: NOW }),
    ).toMatchObject({
      state: "waiting",
      group: "Waiting",
    });

    const strictNeedsYou = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        obligations: [
          {
            kind: "user_action",
            reason: "Confirm billing project change",
            owner: "owner",
            nextEvent: "User decision",
            needsUserOutput: true,
          },
        ],
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: strictNeedsYou, nowMs: NOW })).toMatchObject({
      state: "needs_you",
      group: "Needs you",
      owner: "owner",
      rootCause: "Confirm billing project change",
    });

    // 3. Stopped and unknown obligations
    const stoppedObligation = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        obligations: [
          {
            kind: "stopped",
            reason: "Paused by owner Stop request",
            owner: "owner",
            nextEvent: "Explicit resume",
            needsUserOutput: true,
          },
        ],
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: stoppedObligation, nowMs: NOW })).toMatchObject({
      state: "stopped",
      group: "Stopped",
    });

    const unknownObligation = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        obligations: [
          {
            kind: "unknown",
            reason: "Remote state could not be verified",
            owner: "remote-host",
            nextEvent: "Reconnect",
            needsUserOutput: false,
          },
        ],
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: unknownObligation, nowMs: NOW })).toMatchObject({
      state: "unknown",
      group: "Unknown",
    });

    // 4. Stop run ALWAYS beats a recorded receipt (never overridden)
    const stoppedRunWithReceipt = makeThread({
      latestRun: {
        runId: "run-1" as RunId,
        status: "cancelled",
        requestedAt: "2026-12-18T16:00:00.000Z",
        startedAt: "2026-12-18T16:01:00.000Z",
        completedAt: "2026-12-18T16:10:00.000Z",
        assistantMessageId: null,
      },
      lifecycleSummary: baseSummary,
    });
    expect(
      classifyCanonicalThreadStatus({ thread: stoppedRunWithReceipt, nowMs: NOW }),
    ).toMatchObject({
      state: "stopped",
      group: "Stopped",
    });

    // 5. Pending delivery gate without obligations -> Waiting
    const pendingGateOnly = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        obligations: [],
        obligationCount: 0,
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: pendingGateOnly, nowMs: NOW })).toMatchObject({
      state: "waiting",
      group: "Waiting",
      rootCause: "Waiting for 6-hour release train",
    });

    // 6. Expired & superseded receipts -> Unknown (evaluated client-side against nowMs)
    const expiredReceipt = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        validUntil: "2026-12-18T16:45:00.000Z",
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: expiredReceipt, nowMs: NOW })).toMatchObject({
      state: "unknown",
      group: "Unknown",
      label: "Receipt expired",
    });

    const supersededRun = makeThread({
      latestRun: {
        runId: "run-2" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:05.000Z",
        completedAt: "2026-12-18T16:50:00.000Z",
        assistantMessageId: null,
      },
      lifecycleSummary: baseSummary,
    });
    expect(classifyCanonicalThreadStatus({ thread: supersededRun, nowMs: NOW })).toMatchObject({
      state: "unknown",
      group: "Unknown",
      label: "Receipt superseded",
    });

    // 7. Pending goal obligations persist across runs and past validUntil
    const openGoal = makeThread({
      latestRun: {
        runId: "run-2" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T16:40:00.000Z",
        startedAt: "2026-12-18T16:40:05.000Z",
        completedAt: "2026-12-18T16:50:00.000Z",
        assistantMessageId: null,
      },
      lifecycleSummary: {
        ...baseSummary,
        validUntil: "2026-12-18T16:45:00.000Z",
        goalScope: "Full fleet cleanup",
        goalObligations: [
          {
            kind: "dependency",
            reason: "Cleanup job still running on worker node",
            owner: "cleanup-worker",
            nextEvent: "Cleanup completion receipt",
            needsUserOutput: false,
          },
        ],
        goalObligationCount: 1,
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: openGoal, nowMs: NOW })).toMatchObject({
      state: "waiting",
      group: "Waiting",
      owner: "cleanup-worker",
      rootCause: "Cleanup job still running on worker node",
    });

    // 8. Scoped deployment N/A -> display-only Ready to resolve (never auto-settled)
    const scopedWorker = makeThread({
      lifecycleSummary: {
        ...baseSummary,
        gates: {
          push: "verified",
          merge: "verified",
          deployment: "not_applicable",
          deliverable: "verified",
          verification: "verified",
        },
        pendingGates: [],
        obligations: [],
        obligationCount: 0,
        scopedDeploymentExempt: true,
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: scopedWorker, nowMs: NOW })).toMatchObject({
      state: "finished",
      group: "Finished",
      readyToResolve: true,
      label: "Ready to resolve · deployment N/A",
    });
  });

  it("distinguishes Planned (never started) and Paused (snoozed) from Finished, and fixes r4 engine defects", () => {
    const planned = makeThread({
      latestRun: null,
      itemCount: 0,
      visibleItemCount: 0,
    });
    expect(classifyCanonicalThreadStatus({ thread: planned, nowMs: NOW })).toMatchObject({
      state: "planned",
      group: "Planned",
      label: "Planned",
    });

    const paused = makeThread({
      snoozedUntil: "2026-12-18T18:00:00.000Z",
      snoozedAt: "2026-12-18T16:50:00.000Z",
    });
    expect(classifyCanonicalThreadStatus({ thread: paused, nowMs: NOW })).toMatchObject({
      state: "paused",
      group: "Planned",
      label: "Paused",
    });

    // Peer-tool fallback without activeWork.label returns "Waiting on another thread"
    const peerWaitNoLabel = makeThread({
      runtime: {
        status: "running",
        activeRunId: "run-1" as RunId,
        providerInstanceId: "codex" as ProviderInstanceId,
        providerName: "Codex",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      activeWork: {
        label: undefined as unknown as string,
        startedAt: "2026-12-18T16:58:00.000Z",
        kind: "thread",
      },
    });
    expect(classifyCanonicalThreadStatus({ thread: peerWaitNoLabel, nowMs: NOW })).toMatchObject({
      state: "waiting",
      waitLabel: "Waiting on another thread",
    });

    // Tightened OOM regex rejects unrelated RAM status + SIGKILL
    expect(detectOomFailure("RAM 2GB free; SIGKILL")).toBe(false);
    expect(detectOomFailure("Process killed by signal 9 (memory pressure)")).toBe(true);
    expect(detectOomFailure("cgroup memory exhausted; SIGKILL")).toBe(true);

    // Timeline liveMinMs excludes stale Needs you roots when an active Working thread exists
    const liveWorking = makeThread({
      id: "thread:live-work" as ThreadId,
      runtime: {
        status: "running",
        activeRunId: "run-live" as RunId,
        providerInstanceId: "codex" as ProviderInstanceId,
        providerName: "Codex",
        lastError: null,
        lastErrorClass: null,
        updatedAt: "2026-12-18T16:59:00.000Z",
      },
      latestRun: {
        runId: "run-live" as RunId,
        status: "running",
        requestedAt: "2026-12-18T16:50:00.000Z",
        startedAt: "2026-12-18T16:50:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    const staleNeedsYou = makeThread({
      id: "thread:old-needs-you" as ThreadId,
      hasPendingApprovals: true,
      latestRun: {
        runId: "run-old" as RunId,
        status: "completed",
        requestedAt: "2026-12-12T10:00:00.000Z",
        startedAt: "2026-12-12T10:00:00.000Z",
        completedAt: "2026-12-12T10:05:00.000Z",
        assistantMessageId: null,
      },
    });
    const statuses = new Map([
      [
        `${ENV}:thread:live-work`,
        classifyCanonicalThreadStatus({ thread: liveWorking, nowMs: NOW }),
      ],
      [
        `${ENV}:thread:old-needs-you`,
        classifyCanonicalThreadStatus({ thread: staleNeedsYou, nowMs: NOW }),
      ],
    ]);
    const timeline = buildDependencyTimeline({
      threads: [liveWorking, staleNeedsYou],
      statuses,
      dependencies: new Map(),
      nowMs: NOW,
    });
    expect(timeline.minMs).toBe(Date.parse("2026-12-18T16:50:00.000Z"));
  });

  it("keeps expired and superseded goal obligations visible in Waiting without summoning Needs you", () => {
    const goalObligation = {
      kind: "user_action" as const,
      reason: "Approve production cutover window",
      owner: "owner",
      nextEvent: "Owner replies with window",
      needsUserOutput: true,
    };
    const baseSummary = {
      runId: "run-1",
      acceptanceRevision: "run-1",
      requestedAt: "2026-12-18T10:00:00.000Z",
      recordedAt: "2026-12-18T10:05:00.000Z",
      validUntil: "2026-12-18T20:00:00.000Z",
      kind: "code" as const,
      scope: "Rollout",
      reportedBy: "worker",
      gates: {
        push: "verified" as const,
        merge: "verified" as const,
        deployment: "pending" as const,
        deliverable: "verified" as const,
        verification: "verified" as const,
      },
      pendingGates: [],
      obligations: [],
      obligationCount: 0,
      goalObligations: [goalObligation],
      goalObligationCount: 1,
    };

    // Current receipt -> Needs you
    const currentThread = makeThread({
      id: "thread:goal-current" as ThreadId,
      latestRun: {
        runId: "run-1" as RunId,
        status: "completed",
        requestedAt: "2026-12-18T10:00:00.000Z",
        startedAt: "2026-12-18T10:00:00.000Z",
        completedAt: "2026-12-18T10:04:00.000Z",
        assistantMessageId: null,
      },
      lifecycleSummary: baseSummary,
    });
    expect(classifyCanonicalThreadStatus({ thread: currentThread, nowMs: NOW }).state).toBe(
      "needs_you",
    );

    // Expired receipt -> Waiting (still visible, does NOT summon Needs you)
    const expiredThread = makeThread({
      id: "thread:goal-expired" as ThreadId,
      latestRun: currentThread.latestRun,
      lifecycleSummary: { ...baseSummary, validUntil: "2026-12-18T11:00:00.000Z" },
    });
    const expiredResult = classifyCanonicalThreadStatus({ thread: expiredThread, nowMs: NOW });
    expect(expiredResult.state).toBe("waiting");
    expect(expiredResult.group).toBe("Waiting");

    // Superseded receipt (different completed run) -> Waiting (does NOT summon Needs you)
    const supersededThread = makeThread({
      id: "thread:goal-superseded" as ThreadId,
      latestRun: {
        ...currentThread.latestRun!,
        runId: "run-2" as RunId,
      },
      lifecycleSummary: baseSummary,
    });
    const supersededResult = classifyCanonicalThreadStatus({
      thread: supersededThread,
      nowMs: NOW,
    });
    expect(supersededResult.state).toBe("waiting");
    expect(supersededResult.group).toBe("Waiting");
  });
});
