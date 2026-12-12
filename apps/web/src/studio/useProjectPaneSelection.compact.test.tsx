// @vitest-environment jsdom
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mockState = vi.hoisted(() => ({
  navigate: vi.fn(),
  envLive: true,
  projection: null as {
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
  } | null,
  status: "empty" as "empty" | "cached" | "synchronizing" | "live" | "deleted",
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockState.navigate,
}));

vi.mock("../state/entities", () => ({
  readThreadShells: () => [],
  useEnvironmentShellLive: (environmentId: string | null) =>
    environmentId !== null && mockState.envLive,
  useThreadProjection: (ref: { threadId: string } | null) =>
    ref !== null && mockState.projection?.projection.thread.id === ref.threadId
      ? mockState.projection
      : null,
  useThreadStatus: (ref: { threadId: string } | null) =>
    ref === null ? "empty" : mockState.status,
}));

import { toastManager } from "../components/ui/toast";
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

describe("useProjectPaneSelection compact-shell direct-link hydration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockState.navigate.mockReset();
    mockState.envLive = true;
    mockState.projection = null;
    mockState.status = "empty";
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  function Harness(props: {
    shells: readonly EnvironmentThreadShell[];
    selected: ThreadId | null;
    threadsLoaded: boolean;
    setSelected: ReturnType<typeof vi.fn>;
    onPeekSubagent: ReturnType<typeof vi.fn>;
  }) {
    useProjectPaneSelection({
      shells: props.shells,
      scope: {
        environmentId: "env-local",
        projectId: "proj-1",
        coordinatorThreadId: "project-coordinator:proj-1",
      },
      selected: props.selected,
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
    mockState.envLive = true;
    mockState.status = "live";
    mockState.projection = {
      environmentId: "env-local" as EnvironmentId,
      projection: {
        thread: {
          id: subId,
          projectId: "proj-1" as ProjectId,
          deletedAt: null,
          lineage: {
            parentThreadId: host.id,
            relationshipToParent: "subagent",
            rootThreadId: "project-coordinator:proj-1" as ThreadId,
          },
        },
      },
    };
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

  it("waits without toasting while an omitted target is synchronizing, then closes on 404", async () => {
    const toastSpy = vi.spyOn(toastManager, "add");
    const setSelected = vi.fn();
    const onPeekSubagent = vi.fn();
    const missingId = "missing-thread" as ThreadId;

    mockState.status = "synchronizing";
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

    mockState.status = "deleted";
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
