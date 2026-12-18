import type {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  ThreadPullRequestLink,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  buildDependencyTimeline,
  buildThreadDependencyGraph,
  CANONICAL_THREAD_GROUPS,
  classifyCanonicalThreadStatus,
  detectOomFailure,
  formatRunFailureReason,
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
  it("classifies runtime.status === idle with no dependencies as Idle (not Waiting)", () => {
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
    const result = classifyCanonicalThreadStatus({ thread: idleRuntime });
    expect(result.group).toBe("Idle");
    expect(result.waitingOnDependencies).toBe(false);
    expect(result.ownWorking).toBe(false);
  });

  it("exposes all 6 canonical groups in priority order", () => {
    expect(CANONICAL_THREAD_GROUPS).toEqual([
      "Needs you",
      "Working",
      "Waiting",
      "Offline",
      "Idle",
      "Resolved",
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
    const failedStatus = classifyCanonicalThreadStatus({ thread: failed });
    expect(failedStatus.group).toBe("Idle");
    expect(failedStatus.idleReason?.kind).toBe("failed");
    expect(failedStatus.idleReason?.label).toBe("Out of memory");
    expect(failedStatus.idleReason?.isOom).toBe(true);

    const held = makeThread({ heldQueuedCount: 2 });
    const heldStatus = classifyCanonicalThreadStatus({ thread: held });
    expect(heldStatus.group).toBe("Idle");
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

  it("honors Stop semantics: stopped/interrupted runs stay Idle (stopped), not Waiting on stale reportedWait", () => {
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
    const result = classifyCanonicalThreadStatus({ thread: stopped });
    expect(result.group).toBe("Idle");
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
    const mergedStatus = classifyCanonicalThreadStatus({ thread: merged });
    expect(mergedStatus.group).toBe("Idle");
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
    expect(detectOomFailure("Network timeout")).toBe(false);
    expect(formatRunFailureReason("401 Unauthorized: token_expired")).toContain("sign-in expired");
    expect(formatRunFailureReason("killed by signal 9")).toContain("Out of memory");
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

    const status = classifyCanonicalThreadStatus({ thread: parent, dependencies: dep });
    expect(status.group).toBe("Idle");
  });

  it("keeps held threads in Idle (Queue held) even with background tasks, reportedWait, or watched PRs", () => {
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

    const status = classifyCanonicalThreadStatus({ thread: heldWithDeps, dependencies: dep });
    expect(status.group).toBe("Idle");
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
});
