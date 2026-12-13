import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryState = vi.hoisted(() => ({
  refresh: vi.fn(),
  isPending: false,
}));

vi.mock("../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: { messages: [] },
    isPending: queryState.isPending,
    refresh: queryState.refresh,
  }),
}));

import {
  COORDINATOR_MESSAGES_HIDDEN_REFRESH_MS,
  COORDINATOR_MESSAGES_REFRESH_MS,
  useCoordinatorMessages,
} from "./useCoordinatorMessages";

const envId = EnvironmentId.make("env-coord");
const projectId = ProjectId.make("project-coord");

function Harness(props: { readonly enabled: boolean; readonly background?: boolean }) {
  useCoordinatorMessages({
    environmentId: envId,
    projectId,
    enabled: props.enabled,
    ...(props.background !== undefined ? { background: props.background } : {}),
  });
  return null;
}

describe("useCoordinatorMessages", () => {
  let renderer: ReactTestRenderer | undefined;
  let visibilityState: DocumentVisibilityState = "visible";
  const listeners = new Map<string, Set<EventListener>>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryState.refresh.mockReset();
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

  it("skips overlapping refreshes while a query is still pending", async () => {
    await act(async () => {
      renderer = create(<Harness enabled background />);
    });

    queryState.isPending = true;
    await act(async () => {
      renderer!.update(<Harness enabled background />);
    });

    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS * 3);
    });
    expect(queryState.refresh).not.toHaveBeenCalled();

    queryState.isPending = false;
    await act(async () => {
      renderer!.update(<Harness enabled background />);
    });
    await act(async () => {
      vi.advanceTimersByTime(COORDINATOR_MESSAGES_REFRESH_MS);
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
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
