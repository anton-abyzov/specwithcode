import { describe, expect, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { shellStreamItemFromThreadShell } from "./ShellStream.ts";
import {
  compactActiveThreadShells,
  compactActiveThreadShellsWithAncestors,
  compactArchivedThreadShells,
  compactArchivedThreadShellsWithAncestors,
  compactThreadShellForWire,
  indexProjectsById,
  resolveCompactArchivedBatchThreadShells,
  resolveCompactBatchThreadShells,
} from "./ShellCompaction.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const PROJECT_ID = ProjectId.make("project-1");
const COORDINATOR_ID = ThreadId.make("project-coordinator:project-1");
const CUSTOM_COORDINATOR_ID = ThreadId.make("custom-coord-1");

function projectFixture(
  overrides: Partial<OrchestrationProjectShell> = {},
): OrchestrationProjectShell {
  return {
    id: PROJECT_ID,
    title: "Atlas",
    workspaceRoot: "/tmp/atlas",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    workspaceSettings: {
      coordinatorThreadId: CUSTOM_COORDINATOR_ID,
      revision: 1,
      autoResume: true,
      kind: "project",
    },
    createdAt: at("2026-10-01T00:00:00.000Z"),
    updatedAt: at("2026-10-01T00:00:00.000Z"),
    ...overrides,
  } as unknown as OrchestrationProjectShell;
}

function routingFixture(overrides: Record<string, unknown> = {}) {
  return {
    taskClass: "coding",
    confidence: 0.9,
    moved: false,
    tier: "standard",
    lane: "daily",
    selection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    baseline: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    escalation: null,
    billing: "subscription",
    reason: "default",
    signals: [],
    decidedAt: "2026-10-01T00:00:00.000Z",
    ...overrides,
  } as unknown as NonNullable<OrchestrationV2ThreadShell["routing"]>;
}

function shellFixture(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: PROJECT_ID,
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 1,
    visibleItemCount: 1,
    branch: null,
    status: "completed",
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    latestRunId: RunId.make(`${id}:run:1`),
    latestRunCompletedAt: at("2026-10-01T01:00:00.000Z"),
    latestUserMessageAt: null,
    createdAt: at("2026-10-01T00:00:00.000Z"),
    updatedAt: at("2026-10-01T01:00:00.000Z"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function subagentShell(
  id: string,
  parentId: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return shellFixture(id, {
    lineage: {
      rootThreadId: COORDINATOR_ID,
      parentThreadId: ThreadId.make(parentId),
      relationshipToParent: "subagent",
    },
    ...overrides,
  });
}

describe("compactThreadShellForWire", () => {
  it("strips stale limitRecovery and non-essential routing while preserving active/review payloads", () => {
    const stale = shellFixture("stale", {
      status: "completed",
      latestRunId: RunId.make("run-2"),
      limitRecovery: {
        runId: RunId.make("run-1"),
        resetAt: "2026-10-01T02:00:00.000Z",
        autoResume: true,
      },
      routing: routingFixture(),
    });
    const compactedStale = compactThreadShellForWire(stale);
    expect(compactedStale.limitRecovery).toBeNull();
    expect(compactedStale.routing).toBeNull();

    const activeFailed = shellFixture("active-failed", {
      status: "failed",
      latestRunId: RunId.make("run-2"),
      limitRecovery: {
        runId: RunId.make("run-2"),
        resetAt: "2026-10-01T02:00:00.000Z",
        autoResume: true,
      },
      routing: routingFixture({ lane: "complex" }),
    });
    const compactedFailed = compactThreadShellForWire(activeFailed);
    expect(compactedFailed.limitRecovery).toEqual(activeFailed.limitRecovery);
    expect(compactedFailed.routing).toEqual(activeFailed.routing);

    const reviewThread = shellFixture("review", {
      status: "completed",
      routing: routingFixture({ taskClass: "review", reviewFamily: "claude" }),
    });
    expect(compactThreadShellForWire(reviewThread).routing).toEqual(reviewThread.routing);

    const archivedFailed = shellFixture("archived-failed", {
      status: "failed",
      archivedAt: at("2026-10-01T03:00:00.000Z"),
      latestRunId: RunId.make("run-2"),
      limitRecovery: {
        runId: RunId.make("run-2"),
        resetAt: "2026-10-01T02:00:00.000Z",
        autoResume: true,
      },
      routing: routingFixture(),
    });
    const compactedArchived = compactThreadShellForWire(archivedFailed);
    expect(compactedArchived.limitRecovery).toBeNull();
    expect(compactedArchived.routing).toBeNull();
  });
});

describe("compactActiveThreadShells", () => {
  const projects = [projectFixture()];

  it("keeps listed threads and coordinator workers while omitting historical idle nested subagents", () => {
    const coord = shellFixture(COORDINATOR_ID);
    const worker = subagentShell("worker-1", COORDINATOR_ID);
    const customWorker = subagentShell("worker-2", CUSTOM_COORDINATOR_ID);
    const idleNested = subagentShell("nested-idle", "worker-1");
    const idleAdvisor = subagentShell("advisor-idle", COORDINATOR_ID, { purpose: "advisor" });
    const pinnedNested = subagentShell("nested-pinned", "worker-1", {
      pinnedAt: at("2026-10-01T01:30:00.000Z"),
    });

    const result = compactActiveThreadShells({
      projects,
      threads: [coord, worker, customWorker, idleNested, idleAdvisor, pinnedNested],
    });
    expect(result.map((thread) => thread.id)).toEqual([
      COORDINATOR_ID,
      "worker-1",
      "worker-2",
      "nested-pinned",
    ]);
  });

  it("retains nested subagents with live execution, attention, unread results, or active parent records, plus ancestors", () => {
    const worker = subagentShell("worker", COORDINATOR_ID, {
      latestRunCompletedAt: at("2026-10-01T01:00:00.000Z"),
    });
    const midIdle = subagentShell("mid-idle", "worker");
    const deepRunning = subagentShell("deep-running", "mid-idle", {
      status: "running",
      activeRunId: RunId.make("run-active"),
    });
    const pendingAsk = subagentShell("pending-ask", "worker", {
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("req-1"),
        kind: "user_input",
        createdAt: at("2026-10-01T01:10:00.000Z"),
      },
    });
    const withPlan = subagentShell("with-plan", "worker", { hasActionableProposedPlan: true });
    const withHeldQueue = subagentShell("held-queue", "worker", { heldQueuedCount: 1 });
    const withBlocker = subagentShell("with-blocker", "worker", { reportedBlocker: "Needs token" });
    const withWait = subagentShell("with-wait", "worker", { reportedWait: "Waiting on CI" });
    const withLostWork = subagentShell("lost-work", "worker", { lostBackgroundWork: ["build"] });
    const withNativeRunning = subagentShell("native-running", "worker", {
      nativeSubagentStatus: "running",
    });
    const withActiveParentRecord = subagentShell("parent-record-running", "worker");
    const unreadFinished = subagentShell("unread-finished", "worker", {
      status: "completed",
      latestRunCompletedAt: at("2026-10-01T01:05:00.000Z"),
    });
    const readFinished = subagentShell("read-finished", "worker", {
      status: "completed",
      latestRunCompletedAt: at("2026-10-01T00:55:00.000Z"),
    });

    const result = compactActiveThreadShells({
      projects,
      activeSubagentChildIds: new Set(["parent-record-running"]),
      threads: [
        worker,
        midIdle,
        deepRunning,
        pendingAsk,
        withPlan,
        withHeldQueue,
        withBlocker,
        withWait,
        withLostWork,
        withNativeRunning,
        withActiveParentRecord,
        unreadFinished,
        readFinished,
      ],
    });

    expect(result.map((thread) => thread.id)).toEqual([
      "worker",
      "mid-idle",
      "deep-running",
      "pending-ask",
      "with-plan",
      "held-queue",
      "with-blocker",
      "with-wait",
      "lost-work",
      "native-running",
      "parent-record-running",
      "unread-finished",
    ]);
  });

  it("retains the full ancestor chain for a pinned running grandchild below an idle middle subagent", () => {
    const worker = subagentShell("worker-host", COORDINATOR_ID);
    const idleMiddle = subagentShell("idle-middle", "worker-host");
    const pinnedLeaf = subagentShell("pinned-leaf", "idle-middle", {
      pinnedAt: at("2026-10-01T01:30:00.000Z"),
      status: "running",
      activeRunId: RunId.make("run-pinned"),
    });

    const result = compactActiveThreadShells({
      projects,
      threads: [worker, idleMiddle, pinnedLeaf],
    });
    expect(result.map((thread) => thread.id)).toEqual([
      "worker-host",
      "idle-middle",
      "pinned-leaf",
    ]);
  });

  it("handles malformed lineage cycles without looping", () => {
    const a = subagentShell("cycle-a", "cycle-b", { status: "running" });
    const b = subagentShell("cycle-b", "cycle-a");
    const result = compactActiveThreadShells({ projects, threads: [a, b] });
    expect(result.map((thread) => thread.id)).toEqual(["cycle-a", "cycle-b"]);
  });
});

describe("compactArchivedThreadShells", () => {
  const projects = [projectFixture()];

  it("omits archived nested subagents and strips stale payloads from listed archived threads", () => {
    const archivedAt = at("2026-10-01T02:00:00.000Z");
    const archivedWorker = subagentShell("archived-worker", COORDINATOR_ID, {
      archivedAt,
      routing: routingFixture(),
      limitRecovery: {
        runId: RunId.make("archived-worker:run:1"),
        resetAt: "2026-10-01T03:00:00.000Z",
        autoResume: true,
      },
    });
    const archivedNested = subagentShell("archived-nested", "archived-worker", { archivedAt });
    const archivedReview = shellFixture("archived-review", {
      archivedAt,
      routing: routingFixture({ taskClass: "review", reviewFamily: "codex" }),
    });

    const result = compactArchivedThreadShells({
      projects,
      threads: [archivedWorker, archivedNested, archivedReview],
    });
    expect(result.map((thread) => thread.id)).toEqual(["archived-worker", "archived-review"]);
    expect(result[0]?.routing).toBeNull();
    expect(result[0]?.limitRecovery).toBeNull();
    expect(result[1]?.routing).toEqual(archivedReview.routing);
  });
});

describe("resolveCompactBatchThreadShells", () => {
  const projectsById = indexProjectsById([projectFixture()]);

  it.effect(
    "attaches omitted ancestors in delivery order even when an earlier sibling finishes reading slower",
    () =>
      Effect.gen(function* () {
        const worker = subagentShell("worker-host", COORDINATOR_ID);
        const omittedMiddle = subagentShell("omitted-middle", "worker-host");
        const siblingFirst = subagentShell("sibling-11", "omitted-middle", { status: "running" });
        const siblingSecond = subagentShell("sibling-12", "omitted-middle", { status: "running" });
        const secondDone = yield* Deferred.make<void>();

        // Simulate concurrent shell reads where sibling-11 resolves after sibling-12.
        const fetched = yield* Effect.forEach(
          [siblingFirst, siblingSecond],
          (shell) =>
            Effect.gen(function* () {
              if (shell.id === siblingFirst.id) {
                yield* Deferred.await(secondDone);
              } else {
                yield* Deferred.succeed(secondDone, undefined);
              }
              return { threadId: shell.id, shell };
            }),
          { concurrency: 2 },
        );

        const knownThreadIds = new Set<ThreadId>([worker.id]);
        const resolved = yield* resolveCompactBatchThreadShells({
          entries: fetched,
          knownThreadIds,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: (id) =>
            Effect.succeed(
              id === omittedMiddle.id ? omittedMiddle : id === worker.id ? worker : null,
            ),
        });

        expect(resolved).toHaveLength(2);
        expect(resolved[0]?.shell?.id).toBe(siblingFirst.id);
        expect(resolved[0]?.ancestors?.map((a) => a.id)).toEqual([omittedMiddle.id]);
        expect(resolved[1]?.shell?.id).toBe(siblingSecond.id);
        expect(resolved[1]?.ancestors).toBeUndefined();
      }),
  );

  it.effect("attaches omitted ancestors for a pinned grandchild live update", () =>
    Effect.gen(function* () {
      const worker = subagentShell("worker-host", COORDINATOR_ID);
      const omittedMiddle = subagentShell("omitted-middle", "worker-host");
      const pinnedLeaf = subagentShell("pinned-leaf", "omitted-middle", {
        pinnedAt: at("2026-10-01T01:30:00.000Z"),
        status: "running",
      });

      const knownThreadIds = new Set<ThreadId>([worker.id]);
      const resolved = yield* resolveCompactBatchThreadShells({
        entries: [{ threadId: pinnedLeaf.id, shell: pinnedLeaf }],
        knownThreadIds,
        getProjectsById: () => Effect.succeed(projectsById),
        loadThreadShell: (id) =>
          Effect.succeed(
            id === omittedMiddle.id ? omittedMiddle : id === worker.id ? worker : null,
          ),
      });

      expect(resolved[0]?.ancestors?.map((a) => a.id)).toEqual([omittedMiddle.id]);
    }),
  );
});

describe("cross-archive ancestor chain retention", () => {
  const projects = [projectFixture()];
  const projectsById = indexProjectsById(projects);

  it.effect(
    "retains an archived unpinned middle parent for an active running pinned grandchild",
    () =>
      Effect.gen(function* () {
        const archivedAt = at("2026-10-01T02:00:00.000Z");
        const host = subagentShell("worker-host", COORDINATOR_ID);
        const archivedMiddle = subagentShell("archived-middle", "worker-host", { archivedAt });
        const runningPinnedLeaf = subagentShell("running-pinned-leaf", "archived-middle", {
          pinnedAt: at("2026-10-01T01:30:00.000Z"),
          status: "running",
        });

        const activeResult = yield* compactActiveThreadShellsWithAncestors({
          projects,
          threads: [host, runningPinnedLeaf],
          loadThreadShell: (id) => Effect.succeed(id === archivedMiddle.id ? archivedMiddle : null),
        });

        expect(activeResult.map((t) => t.id)).toEqual([
          "worker-host",
          "running-pinned-leaf",
          "archived-middle",
        ]);
      }),
  );

  it("retains an archived unpinned middle parent for an archived pinned grandchild", () => {
    const archivedAt = at("2026-10-01T02:00:00.000Z");
    const archivedMiddle = subagentShell("archived-middle", "worker-host", { archivedAt });
    const archivedPinnedLeaf = subagentShell("archived-pinned-leaf", "archived-middle", {
      archivedAt,
      pinnedAt: at("2026-10-01T01:30:00.000Z"),
    });
    const unrelatedArchivedNested = subagentShell("archived-unrelated", "worker-host", {
      archivedAt,
    });

    const result = compactArchivedThreadShells({
      projects,
      threads: [archivedMiddle, archivedPinnedLeaf, unrelatedArchivedNested],
    });

    expect(result.map((t) => t.id)).toEqual(["archived-middle", "archived-pinned-leaf"]);
  });

  it.effect(
    "keeps an archived middle as a live bridge when archived while an active descendant is subscribed, and attaches archived ancestors on live child updates",
    () =>
      Effect.gen(function* () {
        const archivedAt = at("2026-10-01T02:00:00.000Z");
        const host = subagentShell("worker-host", COORDINATOR_ID);
        const archivedMiddle = subagentShell("archived-middle", "worker-host", { archivedAt });
        const runningLeaf = subagentShell("running-leaf", "archived-middle", { status: "running" });

        // Case 1: middle is archived while leaf is already known active on the stream.
        const knownIds = new Set<ThreadId>([host.id, archivedMiddle.id, runningLeaf.id]);
        const knownParents = new Map<ThreadId, ThreadId | null>([
          [host.id, COORDINATOR_ID],
          [archivedMiddle.id, host.id],
          [runningLeaf.id, archivedMiddle.id],
        ]);
        const archivedTransition = yield* resolveCompactBatchThreadShells({
          entries: [{ threadId: archivedMiddle.id, shell: archivedMiddle }],
          knownThreadIds: knownIds,
          knownParents,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: () => Effect.succeed(null),
        });
        expect(archivedTransition[0]?.keepArchivedBridge).toBe(true);
        expect(archivedTransition[0]?.shell?.id).toBe(archivedMiddle.id);
        expect(knownIds.has(archivedMiddle.id)).toBe(true);

        // Case 2: leaf updates when archived middle was not previously known.
        const freshKnownIds = new Set<ThreadId>([host.id]);
        const freshKnownParents = new Map<ThreadId, ThreadId | null>([[host.id, COORDINATOR_ID]]);
        const childUpdate = yield* resolveCompactBatchThreadShells({
          entries: [{ threadId: runningLeaf.id, shell: runningLeaf }],
          knownThreadIds: freshKnownIds,
          knownParents: freshKnownParents,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: (id) => Effect.succeed(id === archivedMiddle.id ? archivedMiddle : null),
        });
        expect(childUpdate[0]?.ancestors?.map((a) => a.id)).toEqual([archivedMiddle.id]);

        // Case 3: archived stream emits omitted archived middle when a pinned grandchild arrives.
        const archivedPinnedLeaf = subagentShell("archived-pinned-leaf", "archived-middle", {
          archivedAt,
          pinnedAt: at("2026-10-01T01:30:00.000Z"),
        });
        const knownArchivedParents = new Map<ThreadId, ThreadId | null>();
        const archivedStreamResult = yield* resolveCompactArchivedBatchThreadShells({
          entries: [{ threadId: archivedPinnedLeaf.id, shell: archivedPinnedLeaf }],
          projectsById,
          knownArchivedParents,
          loadThreadShell: (id) => Effect.succeed(id === archivedMiddle.id ? archivedMiddle : null),
        });
        expect(archivedStreamResult[0]?.omit).toBeUndefined();
        expect(archivedStreamResult[0]?.ancestors?.map((a) => a.id)).toEqual([archivedMiddle.id]);
      }),
  );

  it.effect(
    "preserves an archived bridge on a resumed stream via hasRetainedDescendant and same-batch active children",
    () =>
      Effect.gen(function* () {
        const archivedAt = at("2026-10-01T02:00:00.000Z");
        const archivedMiddle = subagentShell("archived-middle", "worker-host", { archivedAt });
        const unrelatedArchived = subagentShell("archived-leaf", "worker-host", { archivedAt });
        const runningGrandchild = subagentShell("running-grandchild", "archived-middle", {
          status: "running",
        });

        // Resumed stream (empty knownParents): fallback verifies retained active descendant.
        const resumeKnownIds = new Set<ThreadId>();
        const resumeKnownParents = new Map<ThreadId, ThreadId | null>();
        const fallbackCalls: Array<ThreadId> = [];
        const resumeResult = yield* resolveCompactBatchThreadShells({
          entries: [
            { threadId: archivedMiddle.id, shell: archivedMiddle },
            { threadId: unrelatedArchived.id, shell: unrelatedArchived },
          ],
          knownThreadIds: resumeKnownIds,
          knownParents: resumeKnownParents,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: () => Effect.succeed(null),
          hasRetainedDescendant: (id) =>
            Effect.sync(() => {
              fallbackCalls.push(id);
              return id === archivedMiddle.id;
            }),
        });
        expect(resumeResult[0]?.keepArchivedBridge).toBe(true);
        expect(resumeResult[1]?.keepArchivedBridge).toBeUndefined();
        expect(resumeKnownIds.has(archivedMiddle.id)).toBe(true);
        expect(resumeKnownIds.has(unrelatedArchived.id)).toBe(false);
        expect(fallbackCalls).toEqual([archivedMiddle.id, unrelatedArchived.id]);

        // Same-batch race: middle archived just before its active child in the same coalesced batch.
        const batchKnownIds = new Set<ThreadId>();
        const batchKnownParents = new Map<ThreadId, ThreadId | null>();
        const batchResult = yield* resolveCompactBatchThreadShells({
          entries: [
            { threadId: archivedMiddle.id, shell: archivedMiddle },
            { threadId: runningGrandchild.id, shell: runningGrandchild },
          ],
          knownThreadIds: batchKnownIds,
          knownParents: batchKnownParents,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: () => Effect.succeed(null),
        });
        expect(batchResult[0]?.keepArchivedBridge).toBe(true);
        expect(batchResult[1]?.ancestors).toBeUndefined();
      }),
  );

  it.effect(
    "resolves omitted idle active parents for archived pinned leaves across snapshots and live archive streams",
    () =>
      Effect.gen(function* () {
        const archivedAt = at("2026-10-01T02:00:00.000Z");
        const host = subagentShell("worker-host", COORDINATOR_ID);
        const idleActiveMiddle = subagentShell("idle-active-middle", "worker-host", {
          status: "completed",
        });
        const archivedPinnedLeaf = subagentShell("archived-pinned-leaf", "idle-active-middle", {
          archivedAt,
          pinnedAt: at("2026-10-01T01:30:00.000Z"),
        });

        const activeCompacted = compactActiveThreadShells({
          projects,
          threads: [host, idleActiveMiddle],
        });
        expect(activeCompacted.map((t) => t.id)).toEqual(["worker-host"]);

        const archivedCompacted = yield* compactArchivedThreadShellsWithAncestors({
          projects,
          threads: [archivedPinnedLeaf],
          loadThreadShell: (id) => {
            if (id === idleActiveMiddle.id) return Effect.succeed(idleActiveMiddle);
            if (id === host.id) return Effect.succeed(host);
            return Effect.succeed(null);
          },
        });
        // Active host stays out of archived snapshot, while omitted active nested middle rides as bridge.
        expect(archivedCompacted.map((t) => t.id)).toEqual([
          "archived-pinned-leaf",
          "idle-active-middle",
        ]);

        // Zero extra loads when archived chains stay inside the archive.
        let loadCount = 0;
        const selfContained = yield* compactArchivedThreadShellsWithAncestors({
          projects,
          threads: [
            subagentShell("archived-host", COORDINATOR_ID, { archivedAt }),
            subagentShell("archived-child", "archived-host", {
              archivedAt,
              pinnedAt: at("2026-10-01T01:30:00.000Z"),
            }),
          ],
          loadThreadShell: () => {
            loadCount += 1;
            return Effect.succeed(null);
          },
        });
        expect(loadCount).toBe(0);
        expect(selfContained.map((t) => t.id)).toEqual(["archived-host", "archived-child"]);

        // Live archive stream attaches idle active parent before newly pinned archived leaf,
        // and keeps active bridge if the parent is unarchived while the leaf stays pinned.
        const knownArchivedParents = new Map<ThreadId, ThreadId | null>();
        const livePinned = yield* resolveCompactArchivedBatchThreadShells({
          entries: [{ threadId: archivedPinnedLeaf.id, shell: archivedPinnedLeaf }],
          projectsById,
          knownArchivedParents,
          loadThreadShell: (id) => {
            if (id === idleActiveMiddle.id) return Effect.succeed(idleActiveMiddle);
            if (id === host.id) return Effect.succeed(host);
            return Effect.succeed(null);
          },
        });
        expect(livePinned[0]?.ancestors?.map((a) => a.id)).toEqual([idleActiveMiddle.id]);

        const liveUnarchivedParent = yield* resolveCompactArchivedBatchThreadShells({
          entries: [{ threadId: idleActiveMiddle.id, shell: idleActiveMiddle }],
          projectsById,
          knownArchivedParents,
          loadThreadShell: () => Effect.succeed(null),
        });
        expect(liveUnarchivedParent[0]?.keepActiveBridge).toBe(true);
        expect(liveUnarchivedParent[0]?.shell?.id).toBe(idleActiveMiddle.id);
      }),
  );

  it.effect(
    "restores omitted upper ancestors when an archived bridge and running leaf arrive in the same batch",
    () =>
      Effect.gen(function* () {
        const archivedAt = at("2026-10-01T02:00:00.000Z");
        const host = subagentShell("worker-host", COORDINATOR_ID);
        const upper = subagentShell("upper-sub", "worker-host", { status: "completed" });
        const midArchived = subagentShell("mid-sub", "upper-sub", {
          status: "completed",
          archivedAt,
        });
        const runningLeaf = subagentShell("leaf-sub", "mid-sub", { status: "running" });

        // Compact snapshot before the batch contains only host (upper/mid/leaf were idle).
        const knownThreadIds = new Set<ThreadId>([host.id]);
        const knownParents = new Map<ThreadId, ThreadId | null>([[host.id, COORDINATOR_ID]]);
        const allShells = new Map<ThreadId, OrchestrationV2ThreadShell>([
          [host.id, host],
          [upper.id, upper],
          [midArchived.id, midArchived],
          [runningLeaf.id, runningLeaf],
        ]);

        const resolved = yield* resolveCompactBatchThreadShells({
          entries: [
            { threadId: midArchived.id, shell: midArchived },
            { threadId: runningLeaf.id, shell: runningLeaf },
          ],
          knownThreadIds,
          knownParents,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: (id) => Effect.succeed(allShells.get(id) ?? null),
        });

        expect(resolved[0]?.keepArchivedBridge).toBe(true);
        expect(resolved[0]?.ancestors?.map((a) => a.id)).toEqual([upper.id]);
        expect(resolved[1]?.ancestors).toBeUndefined();

        // Convert to stream items and apply in order, then compare against a fresh snapshot.
        const streamItems = [
          shellStreamItemFromThreadShell({
            stored: { sequence: 11, event: { threadId: midArchived.id } },
            shell: resolved[0]!.shell,
            ...(resolved[0]!.ancestors === undefined ? {} : { ancestors: resolved[0]!.ancestors }),
            ...(resolved[0]!.keepArchivedBridge === true ? { keepArchivedBridge: true } : {}),
          }),
          shellStreamItemFromThreadShell({
            stored: { sequence: 12, event: { threadId: runningLeaf.id } },
            shell: resolved[1]!.shell,
            ...(resolved[1]!.ancestors === undefined ? {} : { ancestors: resolved[1]!.ancestors }),
            ...(resolved[1]!.keepArchivedBridge === true ? { keepArchivedBridge: true } : {}),
          }),
        ];
        const clientById = new Map<ThreadId, OrchestrationV2ThreadShell>([[host.id, host]]);
        for (const item of streamItems) {
          if (item.kind === "thread.updated") {
            for (const ancestor of item.ancestors ?? []) {
              clientById.set(ancestor.id, ancestor);
            }
            clientById.set(item.thread.id, item.thread);
          } else if (item.kind === "thread.removed") {
            clientById.delete(item.threadId);
          }
        }

        const freshSnapshot = yield* compactActiveThreadShellsWithAncestors({
          projects,
          threads: [host, upper, runningLeaf],
          loadThreadShell: (id) => Effect.succeed(allShells.get(id) ?? null),
        });
        expect([...clientById.keys()].toSorted()).toEqual(
          freshSnapshot.map((t) => t.id).toSorted(),
        );
        // Verify full parent chain from leaf reaches host with all 3 descendants connected.
        const chain: Array<ThreadId> = [];
        let cursor: OrchestrationV2ThreadShell | undefined = clientById.get(runningLeaf.id);
        while (cursor !== undefined) {
          chain.push(cursor.id);
          cursor =
            cursor.lineage.parentThreadId === null
              ? undefined
              : clientById.get(cursor.lineage.parentThreadId);
        }
        expect(chain).toEqual([runningLeaf.id, midArchived.id, upper.id, host.id]);

        // Also verify 2-level same-batch archive (upper archived 11, mid archived 12, leaf running 13).
        const upperArchived = subagentShell("upper-sub", "worker-host", {
          status: "completed",
          archivedAt,
        });
        const twoLevelShells = new Map<ThreadId, OrchestrationV2ThreadShell>([
          [host.id, host],
          [upperArchived.id, upperArchived],
          [midArchived.id, midArchived],
          [runningLeaf.id, runningLeaf],
        ]);
        const twoLevelResolved = yield* resolveCompactBatchThreadShells({
          entries: [
            { threadId: upperArchived.id, shell: upperArchived },
            { threadId: midArchived.id, shell: midArchived },
            { threadId: runningLeaf.id, shell: runningLeaf },
          ],
          knownThreadIds: new Set<ThreadId>([host.id]),
          knownParents: new Map<ThreadId, ThreadId | null>([[host.id, COORDINATOR_ID]]),
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: (id) => Effect.succeed(twoLevelShells.get(id) ?? null),
        });
        expect(twoLevelResolved[1]?.keepArchivedBridge).toBe(true);
        expect(twoLevelResolved[1]?.ancestors?.map((a) => a.id)).toEqual([upperArchived.id]);

        // Archived stream: active bridge unarchive also restores omitted upper ancestor.
        const archivedPinnedLeaf = subagentShell("archived-leaf", "mid-sub", {
          archivedAt,
          pinnedAt: at("2026-10-01T01:30:00.000Z"),
        });
        const midActive = subagentShell("mid-sub", "upper-sub", { status: "completed" });
        const archivedKnown = new Map<ThreadId, ThreadId | null>([
          [archivedPinnedLeaf.id, midActive.id],
        ]);
        const activeBridgeResolved = yield* resolveCompactArchivedBatchThreadShells({
          entries: [{ threadId: midActive.id, shell: midActive }],
          projectsById,
          knownArchivedParents: archivedKnown,
          loadThreadShell: (id) =>
            Effect.succeed(id === upper.id ? upper : id === host.id ? host : null),
        });
        expect(activeBridgeResolved[0]?.keepActiveBridge).toBe(true);
        expect(activeBridgeResolved[0]?.ancestors?.map((a) => a.id)).toEqual([upper.id]);
      }),
  );

  it.effect(
    "preserves an archived host thread bridging a retained nested descendant without keeping ordinary or fork-only archived hosts",
    () =>
      Effect.gen(function* () {
        const archivedAt = at("2026-10-01T02:00:00.000Z");
        const pinnedAt = at("2026-10-01T01:30:00.000Z");
        const host = subagentShell("worker-host", COORDINATOR_ID);
        const archivedHost = subagentShell("worker-host", COORDINATOR_ID, { archivedAt });
        const mid = subagentShell("mid-sub", "worker-host", { status: "completed" });
        const pinnedLeaf = subagentShell("pinned-leaf", "mid-sub", { pinnedAt });

        // Seeded compact stream knows [host, mid, pinnedLeaf] (knownParents stores nested children only).
        const knownThreadIds = new Set<ThreadId>([host.id, mid.id, pinnedLeaf.id]);
        const knownParents = new Map<ThreadId, ThreadId | null>([
          [mid.id, host.id],
          [pinnedLeaf.id, mid.id],
        ]);
        const allShells = new Map<ThreadId, OrchestrationV2ThreadShell>([
          [archivedHost.id, archivedHost],
          [mid.id, mid],
          [pinnedLeaf.id, pinnedLeaf],
        ]);

        const resolved = yield* resolveCompactBatchThreadShells({
          entries: [{ threadId: archivedHost.id, shell: archivedHost }],
          knownThreadIds,
          knownParents,
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: (id) => Effect.succeed(allShells.get(id) ?? null),
        });

        expect(resolved[0]?.keepArchivedBridge).toBe(true);
        expect(resolved[0]?.ancestors).toBeUndefined();
        expect(knownThreadIds.has(archivedHost.id)).toBe(true);
        expect(knownParents.has(archivedHost.id)).toBe(false);

        const streamItem = shellStreamItemFromThreadShell({
          stored: { sequence: 20, event: { threadId: archivedHost.id } },
          shell: resolved[0]!.shell,
          ...(resolved[0]!.keepArchivedBridge === true ? { keepArchivedBridge: true } : {}),
        });
        expect(streamItem.kind).toBe("thread.updated");

        // Compare reduced client state against a fresh compact snapshot after host archival.
        const clientById = new Map<ThreadId, OrchestrationV2ThreadShell>([
          [host.id, host],
          [mid.id, mid],
          [pinnedLeaf.id, pinnedLeaf],
        ]);
        if (streamItem.kind === "thread.updated") {
          clientById.set(streamItem.thread.id, streamItem.thread);
        }
        const freshSnapshot = yield* compactActiveThreadShellsWithAncestors({
          projects,
          threads: [mid, pinnedLeaf],
          loadThreadShell: (id) => Effect.succeed(allShells.get(id) ?? null),
        });
        expect([...clientById.keys()].toSorted()).toEqual(
          freshSnapshot.map((t) => t.id).toSorted(),
        );
        expect(clientById.get(archivedHost.id)?.archivedAt).toEqual(archivedAt);

        // Same-batch: host archived alongside active nested child stays as bridge,
        // while a host archived alongside only a fork child or no children is removed.
        const sameBatchHost = subagentShell("batch-host", COORDINATOR_ID, { archivedAt });
        const sameBatchChild = subagentShell("batch-child", "batch-host", { status: "running" });
        const forkParent = subagentShell("fork-parent", COORDINATOR_ID, { archivedAt });
        const forkChild = shellFixture("fork-child", {
          lineage: {
            rootThreadId: forkParent.id,
            parentThreadId: forkParent.id,
            relationshipToParent: "fork",
          },
        });
        const ordinaryHost = subagentShell("ordinary-host", COORDINATOR_ID, { archivedAt });
        const batchResolved = yield* resolveCompactBatchThreadShells({
          entries: [
            { threadId: sameBatchHost.id, shell: sameBatchHost },
            { threadId: sameBatchChild.id, shell: sameBatchChild },
            { threadId: forkParent.id, shell: forkParent },
            { threadId: forkChild.id, shell: forkChild },
            { threadId: ordinaryHost.id, shell: ordinaryHost },
          ],
          knownThreadIds: new Set<ThreadId>([sameBatchHost.id, forkParent.id, ordinaryHost.id]),
          knownParents: new Map<ThreadId, ThreadId | null>(),
          getProjectsById: () => Effect.succeed(projectsById),
          loadThreadShell: () => Effect.succeed(null),
        });
        expect(batchResolved[0]?.keepArchivedBridge).toBe(true);
        expect(batchResolved[2]?.keepArchivedBridge).toBeUndefined();
        expect(batchResolved[4]?.keepArchivedBridge).toBeUndefined();
      }),
  );
});
