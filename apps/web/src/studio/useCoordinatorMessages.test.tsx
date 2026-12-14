import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryState = vi.hoisted(() => ({
  refresh: vi.fn(),
  isPending: false,
  legacy: false,
  peerRefresh: vi.fn(),
}));

vi.mock("./projectWorkspace", () => ({
  projectWorkspace: {
    coordinatorMessages: (target: { environmentId: string }) => target.environmentId,
  },
}));
vi.mock("../state/query", () => ({
  useEnvironmentQuery: (environmentId: string) => ({
    data:
      environmentId === "peer" && queryState.isPending
        ? null
        : queryState.legacy
          ? { messages: [] }
          : { messages: [], otherSteps: [] },
    isPending: environmentId === "peer" && queryState.isPending,
    refresh: environmentId === "peer" ? queryState.peerRefresh : queryState.refresh,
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
}) {
  const { needsIndividualReads } = useCoordinatorMessages({
    environmentId: props.peer ? EnvironmentId.make("peer") : envId,
    otherStepProjectIds: [ProjectId.make("second")],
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
