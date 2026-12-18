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
