// @vitest-environment jsdom
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface MockProjection {
  environmentId: EnvironmentId;
  projection: {
    thread: {
      id: ThreadId;
      projectId: ProjectId;
      deletedAt: null | string;
      purpose?: string;
      lineage: {
        parentThreadId: ThreadId | null;
        relationshipToParent: "subagent" | "fork" | null;
        rootThreadId: ThreadId;
      };
    };
  };
}

type MockStatus = "empty" | "cached" | "synchronizing" | "live" | "deleted";

const mockState = vi.hoisted(() => ({
  navigate: vi.fn(),
  liveEnvironments: new Set<string>(["env-local"]),
  projections: new Map<string, MockProjection>(),
  statuses: new Map<string, MockStatus>(),
  defaultStatus: "empty" as MockStatus,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockState.navigate,
}));

vi.mock("../state/entities", () => ({
  readThreadShells: () => [],
  useEnvironmentShellLive: (environmentId: string | null) =>
    environmentId !== null && mockState.liveEnvironments.has(environmentId),
  useThreadProjection: (ref: { environmentId: string; threadId: string } | null) =>
    ref === null
      ? null
      : (mockState.projections.get(`${ref.environmentId}:${ref.threadId}`) ?? null),
  useThreadStatus: (ref: { environmentId: string; threadId: string } | null) =>
    ref === null
      ? "empty"
      : (mockState.statuses.get(`${ref.environmentId}:${ref.threadId}`) ?? mockState.defaultStatus),
}));

import { toastManager } from "../components/ui/toast";
import type { ProjectPaneScope } from "./projectPaneThreads";
import { useProjectPaneSelection } from "./useProjectPaneSelection";

function makeShell(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: "env-local" as EnvironmentId,
    id: id as ThreadId,
    projectId: "proj-1" as ProjectId,
    title: id,
    archivedAt: null,
    deletedAt: null,
    lineage: {
      parentThreadId: "project-coordinator:proj-1" as ThreadId,
      relationshipToParent: "subagent",
      rootThreadId: "project-coordinator:proj-1" as ThreadId,
    },
    ...overrides,
  } as unknown as EnvironmentThreadShell;
}

function setProjection(
  environmentId: string,
  thread: MockProjection["projection"]["thread"],
  status: MockStatus = "live",
) {
  const key = `${environmentId}:${thread.id}`;
  mockState.projections.set(key, {
    environmentId: environmentId as EnvironmentId,
    projection: { thread },
  });
  mockState.statuses.set(key, status);
}

describe("useProjectPaneSelection compact-shell direct-link hydration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockState.navigate.mockReset();
    mockState.liveEnvironments = new Set(["env-local"]);
    mockState.projections.clear();
    mockState.statuses.clear();
    mockState.defaultStatus = "empty";
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  function Harness(props: {
    shells: readonly EnvironmentThreadShell[];
    scope?: ProjectPaneScope;
    selected: ThreadId | null;
    selectedEnvironmentId?: string | null;
    threadsLoaded: boolean;
    setSelected: ReturnType<typeof vi.fn>;
    onPeekSubagent: ReturnType<typeof vi.fn>;
  }) {
    useProjectPaneSelection({
      shells: props.shells,
      scope: props.scope ?? {
        environmentId: "env-local",
        projectId: "proj-1",
        coordinatorThreadId: "project-coordinator:proj-1",
      },
      selected: props.selected,
      selectedEnvironmentId: props.selectedEnvironmentId ?? null,
      setSelected: props.setSelected as never,
      setOverviewOpen: vi.fn(),
      lastOpened: { current: null },
      threadsLoaded: props.threadsLoaded,
      onShowCoordinator: vi.fn(),
      onPeekSubagent: props.onPeekSubagent as never,
    });
    return null;
  }

  it("hydrates an omitted historical nested subagent and peeks it on its host even when another machine is offline", async () => {
    const host = makeShell("worker-1");
    const subId = "subagent-1" as ThreadId;
    setProjection("env-local", {
      id: subId,
      projectId: "proj-1" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: host.id,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-1" as ThreadId,
      },
    });
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();

    await act(async () =>
      root.render(
        <Harness
          shells={[host]}
          selected={subId}
          threadsLoaded={false}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );

    expect(setSelected).toHaveBeenCalledWith(host.id, {
      replace: true,
      environmentId: "env-local",
    });
    expect(onPeekSubagent).toHaveBeenCalledWith(host.id, subId);
    expect(mockState.navigate).not.toHaveBeenCalled();
  });

  it("resolves two omitted ancestor levels (host -> idle middle -> idle leaf) even when another peer is offline", async () => {
    const host = makeShell("worker-1");
    const middleId = "subagent-middle" as ThreadId;
    const leafId = "subagent-leaf" as ThreadId;
    setProjection("env-local", {
      id: leafId,
      projectId: "proj-1" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: middleId,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-1" as ThreadId,
      },
    });
    setProjection("env-local", {
      id: middleId,
      projectId: "proj-1" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: host.id,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-1" as ThreadId,
      },
    });
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();

    await act(async () =>
      root.render(
        <Harness
          shells={[host]}
          selected={leafId}
          threadsLoaded={false}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );

    expect(setSelected).toHaveBeenCalledWith(host.id, {
      replace: true,
      environmentId: "env-local",
    });
    expect(onPeekSubagent).toHaveBeenCalledWith(host.id, leafId);
    expect(mockState.navigate).not.toHaveBeenCalled();
  });

  it("hydrates an omitted nested subagent on a remote member checkout after remote discovery completes", async () => {
    const remoteHost = makeShell("peer-worker", {
      environmentId: "env-peer" as EnvironmentId,
      projectId: "proj-peer" as ProjectId,
      lineage: {
        parentThreadId: "project-coordinator:proj-peer" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-peer" as ThreadId,
      },
    });
    const remoteMiddleId = "peer-middle" as ThreadId;
    const remoteLeafId = "peer-leaf" as ThreadId;
    const memberScope: ProjectPaneScope = {
      environmentId: "env-local",
      projectId: "proj-1",
      coordinatorThreadId: "project-coordinator:proj-1",
      remoteThreadsPending: false,
      members: [
        {
          environmentId: "env-peer",
          projectId: "proj-peer",
          coordinatorThreadId: "project-coordinator:proj-peer",
        },
      ],
    };
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();

    // Peer is not live yet: must defer redirect instead of navigating full page immediately.
    await act(async () =>
      root.render(
        <Harness
          shells={[remoteHost]}
          scope={memberScope}
          selected={remoteLeafId}
          selectedEnvironmentId="env-peer"
          threadsLoaded={false}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );
    expect(mockState.navigate).not.toHaveBeenCalled();
    expect(setSelected).not.toHaveBeenCalled();

    // Peer connects and projections hydrate leaf -> middle -> host.
    mockState.liveEnvironments.add("env-peer");
    setProjection("env-peer", {
      id: remoteLeafId,
      projectId: "proj-peer" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: remoteMiddleId,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-peer" as ThreadId,
      },
    });
    setProjection("env-peer", {
      id: remoteMiddleId,
      projectId: "proj-peer" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: remoteHost.id,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-peer" as ThreadId,
      },
    });

    await act(async () =>
      root.render(
        <Harness
          shells={[remoteHost]}
          scope={memberScope}
          selected={remoteLeafId}
          selectedEnvironmentId="env-peer"
          threadsLoaded={false}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );

    expect(setSelected).toHaveBeenCalledWith(remoteHost.id, {
      replace: true,
      environmentId: "env-peer",
    });
    expect(onPeekSubagent).toHaveBeenCalledWith(remoteHost.id, remoteLeafId);
    expect(mockState.navigate).not.toHaveBeenCalled();
  });

  it("redirects a remote member link full page when its hydrated host belongs to another project", async () => {
    mockState.liveEnvironments.add("env-peer");
    const foreignHost = makeShell("foreign-worker", {
      environmentId: "env-peer" as EnvironmentId,
      projectId: "proj-other" as ProjectId,
      lineage: {
        parentThreadId: "project-coordinator:proj-other" as ThreadId,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-other" as ThreadId,
      },
    });
    const foreignLeafId = "foreign-leaf" as ThreadId;
    setProjection("env-peer", {
      id: foreignLeafId,
      projectId: "proj-other" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: foreignHost.id,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-other" as ThreadId,
      },
    });
    const memberScope: ProjectPaneScope = {
      environmentId: "env-local",
      projectId: "proj-1",
      coordinatorThreadId: "project-coordinator:proj-1",
      remoteThreadsPending: false,
      members: [
        {
          environmentId: "env-peer",
          projectId: "proj-peer",
          coordinatorThreadId: "project-coordinator:proj-peer",
        },
      ],
    };
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();

    await act(async () =>
      root.render(
        <Harness
          shells={[foreignHost]}
          scope={memberScope}
          selected={foreignLeafId}
          selectedEnvironmentId="env-peer"
          threadsLoaded={false}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );

    expect(onPeekSubagent).not.toHaveBeenCalled();
    expect(setSelected).not.toHaveBeenCalled();
    expect(mockState.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/$environmentId/$threadId",
        replace: true,
      }),
    );
  });

  it("hydrates a missing intermediate ancestor when the nested leaf shell itself is already loaded (active or archived pinned)", async () => {
    const host = makeShell("worker-1");
    const middleId = "archived-middle" as ThreadId;
    const loadedLeaf = makeShell("pinned-leaf", {
      archivedAt: "2026-10-01T02:00:00.000Z" as never,
      lineage: {
        parentThreadId: middleId,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-1" as ThreadId,
      },
    });
    setProjection("env-local", {
      id: middleId,
      projectId: "proj-1" as ProjectId,
      deletedAt: null,
      lineage: {
        parentThreadId: host.id,
        relationshipToParent: "subagent",
        rootThreadId: "project-coordinator:proj-1" as ThreadId,
      },
    });
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();

    await act(async () =>
      root.render(
        <Harness
          shells={[host, loadedLeaf]}
          selected={loadedLeaf.id}
          threadsLoaded={false}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );

    expect(setSelected).toHaveBeenCalledWith(host.id, {
      replace: true,
      environmentId: "env-local",
    });
    expect(onPeekSubagent).toHaveBeenCalledWith(host.id, loadedLeaf.id);
    expect(mockState.navigate).not.toHaveBeenCalled();
  });

  it("waits without toasting while an omitted target is synchronizing, then closes on 404", async () => {
    const toastSpy = vi.spyOn(toastManager, "add");
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();
    const missingId = "missing-thread" as ThreadId;

    mockState.defaultStatus = "synchronizing";
    await act(async () =>
      root.render(
        <Harness
          shells={[]}
          selected={missingId}
          threadsLoaded={true}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );
    expect(setSelected).not.toHaveBeenCalled();
    expect(toastSpy).not.toHaveBeenCalled();

    mockState.defaultStatus = "deleted";
    await act(async () =>
      root.render(
        <Harness
          shells={[]}
          selected={missingId}
          threadsLoaded={true}
          setSelected={setSelected}
          onPeekSubagent={onPeekSubagent}
        />,
      ),
    );
    expect(setSelected).toHaveBeenCalledWith(null, { replace: true });
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        description: expect.stringContaining("No connected machine has it"),
      }),
    );
    toastSpy.mockRestore();
  });
});
