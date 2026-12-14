import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryState = vi.hoisted(() => ({
  refresh: vi.fn(),
  isPending: false,
  legacy: false,
  peerRefresh: vi.fn(),
  atoms: new Map<string, { environmentId: string }>(),
}));

vi.mock("./projectWorkspace", () => ({
  projectWorkspace: {
    coordinatorMessages: (target: { environmentId: string }) => {
      const key = JSON.stringify(target);
      if (!queryState.atoms.has(key)) queryState.atoms.set(key, target);
      return queryState.atoms.get(key);
    },
  },
}));
vi.mock("../state/query", () => ({
  useEnvironmentQuery: (atom: { environmentId: string } | null) => ({
    data:
      atom?.environmentId === "peer" && queryState.isPending
        ? null
        : queryState.legacy
          ? { messages: [] }
          : {
              messages: [{ id: "first" }],
              otherSteps: [{ projectId: "second", messages: [{ id: "child" }] }],
            },
    isPending: atom?.environmentId === "peer" && queryState.isPending,
    refresh: atom?.environmentId === "peer" ? queryState.peerRefresh : queryState.refresh,
  }),
}));

import {
  COORDINATOR_MESSAGES_HIDDEN_REFRESH_MS,
  COORDINATOR_MESSAGES_REFRESH_MS,
  useCoordinatorMessages,
} from "./useCoordinatorMessages";

const envId = EnvironmentId.make("env-coord");
const projectId = ProjectId.make("project-coord");

function Harness(props: {
  readonly enabled: boolean;
  readonly background?: boolean;
  readonly peer?: boolean;
  readonly single?: boolean;
}) {
  const { needsIndividualReads } = useCoordinatorMessages({
    environmentId: props.peer ? EnvironmentId.make("peer") : envId,
    ...(props.single ? {} : { otherStepProjectIds: [ProjectId.make("second")] }),
    projectId,
    enabled: props.enabled,
    ...(props.background !== undefined ? { background: props.background } : {}),
  });
  return needsIndividualReads ? "legacy" : null;
}

describe("useCoordinatorMessages", () => {
  let renderer: ReactTestRenderer | undefined;
  let visibilityState: DocumentVisibilityState = "visible";
  const listeners = new Map<string, Set<EventListener>>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryState.atoms.clear();
    queryState.refresh.mockReset();
    queryState.peerRefresh.mockReset();
    queryState.legacy = false;
    queryState.isPending = false;
    visibilityState = "visible";
    listeners.clear();

    vi.stubGlobal("window", {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (type: string, listener: EventListener) => {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      },
    });
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setVisibility(next: DocumentVisibilityState) {
    visibilityState = next;
    for (const listener of listeners.get("visibilitychange") ?? []) {
      listener(new Event("visibilitychange"));
    }
  }

  it("lets a batch follower read only its own steps without installing a second timer", async () => {
    function Follower() {
      const { list, needsIndividualReads } = useCoordinatorMessages({
        environmentId: envId,
        projectId,
        otherStepProjectIds: [ProjectId.make("second")],
        observeStepsFor: ProjectId.make("second"),
        enabled: true,
        background: true,
      });
      return needsIndividualReads ? "legacy" : list.map((message) => message.id).join(",");
    }
    await act(async () => {
      renderer = create(<Follower />);
    });
    expect(renderer!.toJSON()).toBe("child");
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(queryState.refresh).not.toHaveBeenCalled();
    queryState.legacy = true;
    await act(async () => {
      renderer!.update(<Follower />);
    });
    expect(renderer!.toJSON()).toBe("legacy");
  });

  it("keeps the machine and leader in the key when a follower list is reused", async () => {
    const otherStepProjectIds = [ProjectId.make("second")];
    const peer = EnvironmentId.make("peer");
    const other = ProjectId.make("other");
    function Readers() {
      const batch = { otherStepProjectIds, enabled: true, background: true };
      useCoordinatorMessages({ ...batch, environmentId: envId, projectId });
      useCoordinatorMessages({ ...batch, environmentId: peer, projectId });
      useCoordinatorMessages({ ...batch, environmentId: peer, projectId: other });
      return null;
    }
    await act(async () => {
      renderer = create(<Readers />);
    });
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
    expect(queryState.peerRefresh).toHaveBeenCalledTimes(2);
  });

  it("coalesces staggered readers of one request and leaves other batches independent", async () => {
    const notifier = <Harness key="alerts" enabled background single />;
    await act(async () => {
      renderer = create(<>{notifier}</>);
    });
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    await act(async () => {
      renderer!.update(
        <>
          {notifier}
          <Harness key="conversation" enabled single />
          <Harness key="batch" enabled background />
        </>,
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    // Three shared conversation reads and three genuinely different batch reads.
    expect(queryState.refresh).toHaveBeenCalledTimes(6);
    await act(async () => {
      renderer!.update(<Harness key="conversation" enabled single />);
    });
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(7);
  });

  it("keeps local polling independent and falls back only after a legacy response", async () => {
    const both = (
      <>
        <Harness enabled background />
        <Harness enabled background peer />
      </>
    );
    queryState.isPending = true;
    await act(async () => {
      renderer = create(both);
    });
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS * 3);
    });
    expect(queryState.peerRefresh).not.toHaveBeenCalled();
    expect(queryState.refresh).toHaveBeenCalledTimes(3);
    expect(renderer!.toJSON()).toBeNull();

    queryState.isPending = false;
    await act(async () => {
      renderer!.update(<Harness enabled background peer />);
    });
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS);
    });
    expect(queryState.peerRefresh).toHaveBeenCalledTimes(1);
    expect(renderer!.toJSON()).toBeNull();
    queryState.legacy = true;
    await act(async () => {
      renderer!.update(<Harness enabled background peer />);
    });
    expect(renderer!.toJSON()).toBe("legacy");
  });

  it("backs off background polling to 60s when hidden and resumes 10s when visible", async () => {
    await act(async () => {
      renderer = create(<Harness enabled background />);
    });

    // Visible: refreshes every 10s.
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);

    // Hidden: backs off to 60s (still polls for 1427 AC-18 step notifications).
    await act(async () => {
      setVisibility("hidden");
    });
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS * 5);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(2);

    // Returning to visible after >=10s triggers a catch-up refresh and restores 10s cadence.
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS * 2);
      setVisibility("visible");
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(3);

    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(4);
    expect(COORDINATOR_MESSAGES_HIDDEN_REFRESH_MS).toBe(60_000);
  });
});
