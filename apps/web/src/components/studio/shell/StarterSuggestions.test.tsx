// @vitest-environment jsdom

import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryState = vi.hoisted(() => ({
  refresh: vi.fn(),
  data: null as null | { suggestions: ReadonlyArray<{ id: string }> },
}));

vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    data: atom === null ? null : queryState.data,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: true,
    refresh: queryState.refresh,
  }),
}));
vi.mock("../../../studio/projectWorkspace", () => ({
  projectWorkspace: { starterSuggestions: (target: unknown) => ({ target }) },
}));

import { useStarterSuggestions } from "./StarterSuggestions";

type Input = { enabled: boolean; goal: string; hasMemory: boolean };

function Probe(props: Input & { onResult: (ids: string[]) => void }) {
  const result = useStarterSuggestions({
    environmentId: EnvironmentId.make("env-1"),
    projectId: ProjectId.make("project-1"),
    kind: "code",
    enabled: props.enabled,
    goal: props.goal,
    hasMemory: props.hasMemory,
  });
  props.onResult(result.suggestions.map((s) => s.id));
  return null;
}

describe("useStarterSuggestions", () => {
  let root: ReturnType<typeof createRoot>;
  const render = (input: Input) =>
    act(() => root.render(<Probe {...input} onResult={() => undefined} />));

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    queryState.refresh.mockReset();
    queryState.data = { suggestions: [{ id: "explore" }] };
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
  });

  it("asks the host again when the goal is saved", () => {
    render({ enabled: true, goal: "", hasMemory: false });
    expect(queryState.refresh).not.toHaveBeenCalled();
    render({ enabled: true, goal: "Ship the beta", hasMemory: false });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
    // Same goal, re-rendered: no extra request.
    render({ enabled: true, goal: "Ship the beta", hasMemory: false });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
    render({ enabled: true, goal: "", hasMemory: false });
    expect(queryState.refresh).toHaveBeenCalledTimes(2);
  });

  it("asks the host again when project memory appears or goes", () => {
    render({ enabled: true, goal: "", hasMemory: false });
    render({ enabled: true, goal: "", hasMemory: true });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
    render({ enabled: true, goal: "", hasMemory: false });
    expect(queryState.refresh).toHaveBeenCalledTimes(2);
  });

  it("asks again when hidden cards are shown after a change", () => {
    render({ enabled: true, goal: "", hasMemory: false });
    render({ enabled: false, goal: "Ship", hasMemory: true });
    expect(queryState.refresh).not.toHaveBeenCalled();
    render({ enabled: true, goal: "Ship", hasMemory: true });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
  });
});

