// @vitest-environment jsdom
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  buildThreadDependencyGraph,
  classifyCanonicalThreadStatus,
  type CanonicalThreadStatus,
} from "@specweave-studio/client-runtime/state/thread-status-engine";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ThreadDependencyTimeline } from "./ThreadDependencyTimeline";
import { displayedDependencyNodes } from "./ThreadsPane";

const NOW = Date.parse("2026-12-18T12:00:00Z");

const makeThread = (
  id: string,
  title: string,
  overrides: Record<string, unknown> = {},
): EnvironmentThreadShell =>
  ({
    id: id as ThreadId,
    environmentId: "host" as EnvironmentId,
    projectId: "proj-1",
    title,
    settledOverride: null,
    archivedAt: null,
    pinnedAt: null,
    pullRequests: [],
    createdBy: "agent",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    runtime: null,
    latestRun: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    deletedAt: null,
    createdAt: "2026-12-18T11:30:00Z",
    updatedAt: "2026-12-18T11:55:00Z",
    modelSelection: { instanceId: "claude", model: "model" },
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ThreadDependencyTimeline", () => {
  it("renders a clean empty state when no threads are provided", () => {
    act(() => {
      root.render(
        <ThreadDependencyTimeline
          threads={[]}
          statuses={new Map()}
          dependencies={new Map()}
          nowMs={NOW}
          onOpen={vi.fn()}
        />,
      );
    });
    expect(container.querySelector("[data-dependency-timeline-empty]")).not.toBeNull();
  });

  it("renders multi-hop thread and workflow dependencies with clickable thread rows", () => {
    const onOpen = vi.fn();
    const rootA = makeThread("root-a", "Release Orchestrator", {
      createdAt: "2026-12-18T11:30:00Z",
      runtime: { status: "waiting", activeRunId: "r-a" },
      source: { activeWork: { waitThreadId: "worker-b" } },
    });
    const workerB = makeThread("worker-b", "Build Pipeline", {
      createdAt: "2026-12-18T11:35:00Z",
      runtime: { status: "completed", activeRunId: null },
      pendingBackgroundTasks: [
        { taskId: "wf-1", description: "Deploy workflow", kind: "workflow" },
      ],
    });
    const subC = makeThread("sub-c", "Lint Subagent", {
      createdAt: "2026-12-18T11:45:00Z",
      lineage: {
        parentThreadId: "worker-b",
        relationshipToParent: "subagent",
        rootThreadId: "worker-b",
      },
      runtime: { status: "running", activeRunId: "r-c" },
    });

    const roots = [rootA];
    const shells = [rootA, workerB, subC];
    const dependencies = buildThreadDependencyGraph({ roots, shells, nowMs: NOW });
    const statuses = new Map<string, CanonicalThreadStatus>([
      [
        "host:root-a",
        classifyCanonicalThreadStatus({
          thread: rootA,
          dependencies: dependencies.get("host:root-a"),
        }),
      ],
    ]);

    act(() => {
      root.render(
        <ThreadDependencyTimeline
          threads={roots}
          statuses={statuses}
          dependencies={dependencies}
          nowMs={NOW}
          onOpen={onOpen}
        />,
      );
    });

    const rows = [...container.querySelectorAll("[data-timeline-row]")];
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(container.querySelectorAll(".sws-gantt-connector").length).toBeGreaterThan(0);
    expect(container.textContent).toContain("Release Orchestrator");
    expect(container.textContent).toContain("Build Pipeline");
    expect(container.textContent).toContain("Lint Subagent");
    expect(container.textContent).toContain("Deploy workflow");

    const subButton = [...container.querySelectorAll("button.sws-gantt-link")].find((btn) =>
      btn.textContent?.includes("Lint Subagent"),
    ) as HTMLButtonElement | undefined;
    expect(subButton).toBeDefined();
    act(() => {
      subButton!.click();
    });
    expect(onOpen).toHaveBeenCalledWith("sub-c", "host");
  });

  it("shows an overflow notice when more than 40 root threads exist", () => {
    const many = Array.from({ length: 45 }, (_, index) =>
      makeThread(`root-${index}`, `Thread ${index}`),
    );
    const statuses = new Map<string, CanonicalThreadStatus>(
      many.map((t) => [`host:${t.id}`, classifyCanonicalThreadStatus({ thread: t })]),
    );
    act(() => {
      root.render(
        <ThreadDependencyTimeline
          threads={many}
          statuses={statuses}
          dependencies={new Map()}
          nowMs={NOW}
          onOpen={vi.fn()}
        />,
      );
    });
    const overflow = container.querySelector("[data-dependency-timeline-overflow]");
    expect(overflow).not.toBeNull();
    expect(overflow?.textContent).toContain("Showing 40 of 45 threads");
  });
});

describe("displayedDependencyNodes", () => {
  it("surfaces a clickable inactive failed or stopped peer chip with its cause behind an open obligation", () => {
    const failedPeer = makeThread("peer-fail", "Failed Build Peer", {
      runtime: { status: "failed", activeRunId: null, lastError: "Provider quota exceeded" },
      latestRun: {
        runId: "r-fail",
        status: "failed",
        requestedAt: "2026-12-18T11:40:00Z",
        startedAt: "2026-12-18T11:40:00Z",
        completedAt: "2026-12-18T11:45:00Z",
        assistantMessageId: null,
      },
    });
    const stoppedPeer = makeThread("peer-stop", "Held Release Peer", {
      heldQueuedCount: 2,
      runtime: { status: "completed", activeRunId: null },
      latestRun: {
        runId: "r-stop",
        status: "completed",
        requestedAt: "2026-12-18T11:40:00Z",
        startedAt: "2026-12-18T11:40:00Z",
        completedAt: "2026-12-18T11:46:00Z",
        assistantMessageId: null,
      },
    });

    const makeSource = (id: string, peerId: string) =>
      makeThread(id, `Source ${id}`, {
        runtime: { status: "completed", activeRunId: null },
        latestRun: {
          runId: "r-src",
          status: "completed",
          requestedAt: "2026-12-18T11:40:00Z",
          startedAt: "2026-12-18T11:40:00Z",
          completedAt: "2026-12-18T11:48:00Z",
          assistantMessageId: null,
        },
        lifecycleSummary: {
          runId: "r-src",
          acceptanceRevision: "r-src",
          requestedAt: "2026-12-18T11:40:00Z",
          recordedAt: "2026-12-18T11:50:00Z",
          validUntil: "2026-12-18T14:00:00Z",
          kind: "code",
          scope: "Build",
          reportedBy: "worker",
          gates: {
            push: "verified",
            merge: "verified",
            deployment: "pending",
            deliverable: "verified",
            verification: "verified",
          },
          pendingGates: [],
          obligations: [
            {
              kind: "dependency",
              reason: "Awaiting peer output",
              owner: peerId,
              nextEvent: `Receive artifact from ${peerId}`,
              needsUserOutput: false,
            },
          ],
          obligationCount: 1,
          goalObligations: [],
          goalObligationCount: 0,
        },
      });

    const srcFail = makeSource("src-fail", "peer-fail");
    const srcStop = makeSource("src-stop", "peer-stop");

    const graph = buildThreadDependencyGraph({
      roots: [srcFail, srcStop],
      shells: [srcFail, srcStop, failedPeer, stoppedPeer],
      nowMs: NOW,
    });

    const failDisplayed = displayedDependencyNodes(graph.get("host:src-fail"));
    expect(failDisplayed.chain).toBe(true);
    expect(failDisplayed.nodes).toHaveLength(2);
    expect(failDisplayed.nodes[0]).toMatchObject({ kind: "external_wait", status: "waiting" });
    expect(failDisplayed.nodes[1]).toMatchObject({
      kind: "thread_wait",
      status: "failed",
      threadId: "peer-fail",
      environmentId: "host",
      label: "Failed Build Peer",
    });
    expect(failDisplayed.nodes[1]?.detail).toContain("Provider quota exceeded");

    const stopDisplayed = displayedDependencyNodes(graph.get("host:src-stop"));
    expect(stopDisplayed.chain).toBe(true);
    expect(stopDisplayed.nodes).toHaveLength(2);
    expect(stopDisplayed.nodes[1]).toMatchObject({
      kind: "thread_wait",
      status: "stopped",
      threadId: "peer-stop",
      environmentId: "host",
      label: "Held Release Peer",
    });
    expect(stopDisplayed.nodes[1]?.detail).toContain("2 queued messages held");
  });

  it("counts active obligations outside the primary chain even when the chain includes an inactive peer link", () => {
    const resolvedPeer = makeThread("peer-resolved", "Resolved Peer", {
      settledOverride: "settled",
      settledAt: "2026-12-18T11:47:00Z",
      runtime: { status: "completed", activeRunId: null },
      latestRun: {
        runId: "r-peer",
        status: "completed",
        requestedAt: "2026-12-18T11:40:00Z",
        startedAt: "2026-12-18T11:40:00Z",
        completedAt: "2026-12-18T11:45:00Z",
        assistantMessageId: null,
      },
    });
    const runningChild = makeThread("peer-resolved-child", "Running Child", {
      lineage: {
        parentThreadId: "peer-resolved",
        relationshipToParent: "subagent",
        rootThreadId: "peer-resolved",
      },
      runtime: { status: "running", activeRunId: "r-child", updatedAt: "2026-12-18T11:59:00Z" },
      latestRun: {
        runId: "r-child",
        status: "running",
        requestedAt: "2026-12-18T11:46:00Z",
        startedAt: "2026-12-18T11:46:00Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    const source = makeThread("src-two-obligations", "Source Two Obligations", {
      runtime: { status: "completed", activeRunId: null },
      latestRun: {
        runId: "r-src",
        status: "completed",
        requestedAt: "2026-12-18T11:40:00Z",
        startedAt: "2026-12-18T11:40:00Z",
        completedAt: "2026-12-18T11:48:00Z",
        assistantMessageId: null,
      },
      lifecycleSummary: {
        runId: "r-src",
        acceptanceRevision: "r-src",
        requestedAt: "2026-12-18T11:40:00Z",
        recordedAt: "2026-12-18T11:50:00Z",
        validUntil: "2026-12-18T14:00:00Z",
        kind: "code",
        scope: "Build",
        reportedBy: "worker",
        gates: {
          push: "verified",
          merge: "verified",
          deployment: "pending",
          deliverable: "verified",
          verification: "verified",
        },
        pendingGates: [],
        obligations: [
          {
            kind: "dependency",
            reason: "Awaiting peer verification",
            owner: "peer-resolved",
            nextEvent: "Confirm peer verification",
            needsUserOutput: false,
          },
          {
            kind: "deployment",
            reason: "Wait for scheduled rollout train",
            owner: "release-train",
            nextEvent: "Release train publishes",
            needsUserOutput: false,
          },
        ],
        obligationCount: 2,
        goalObligations: [],
        goalObligationCount: 0,
      },
    });

    const graph = buildThreadDependencyGraph({
      roots: [source],
      shells: [source, resolvedPeer, runningChild],
      nowMs: NOW,
    });
    const dep = graph.get("host:src-two-obligations");
    expect(dep?.activeCount).toBe(3);
    expect(dep?.primaryChain).toHaveLength(3);
    const displayed = displayedDependencyNodes(dep);
    expect(displayed.chain).toBe(true);
    expect(displayed.nodes).toHaveLength(3);
    expect(displayed.overflow).toBe(1);
  });
});
