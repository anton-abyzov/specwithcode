/**
 * @vitest-environment jsdom
 */
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { chatViewPropsSpy, projectionState } = vi.hoisted(() => ({
  chatViewPropsSpy: vi.fn(),
  projectionState: { current: null as OrchestrationV2ThreadProjection | null },
}));

vi.mock("../../../state/entities", () => ({
  useThreadProjection: () =>
    projectionState.current ? { projection: projectionState.current } : undefined,
}));

vi.mock("./ModelBadge", () => ({
  ModelBadge: () => null,
  useProviderEntriesByEnvironment: () => new Map(),
}));

vi.mock("./RoutingDecisionChip", () => ({
  RoutingDecisionChip: () => null,
}));

vi.mock("./SubagentsChip", () => ({
  SubagentsChip: () => null,
}));

vi.mock("./Tip", () => ({
  Tip: ({ children }: { children: unknown }) => children,
}));

vi.mock("../../chat/AgentElapsed", () => ({
  AgentElapsed: () => null,
}));

vi.mock("../../ChatView", () => ({
  default: (props: Record<string, unknown>) => {
    chatViewPropsSpy(props);
    return (
      <div
        data-testid="mock-chat-view"
        data-transcript-only={String(Boolean(props.transcriptOnly))}
        data-allow-pending={String(Boolean(props.allowPendingRequestActions))}
      />
    );
  },
}));

import { SubagentPeek } from "./SubagentPeek";

const envId = EnvironmentId.make("env-1");
const projId = ProjectId.make("proj-1");
const subId = ThreadId.make("sub-1");

function makeShell(
  pendingRuntimeRequest: NonNullable<EnvironmentThreadShell["source"]>["pendingRuntimeRequest"],
): EnvironmentThreadShell {
  return {
    id: subId,
    environmentId: envId,
    projectId: projId,
    title: "Jarvis website and search accuracy",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    lineage: {
      rootThreadId: ThreadId.make("parent-1"),
      parentThreadId: ThreadId.make("parent-1"),
      relationshipToParent: "subagent",
    },
    source: {
      id: subId,
      projectId: projId,
      title: "Jarvis website and search accuracy",
      pendingRuntimeRequest,
    },
  } as unknown as EnvironmentThreadShell;
}

describe("SubagentPeek", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    chatViewPropsSpy.mockClear();
    projectionState.current = null;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  const renderPeek = async (thread: EnvironmentThreadShell | null) => {
    await act(async () => {
      root.render(
        <SubagentPeek
          thread={thread}
          environmentId={envId}
          threadId={subId}
          projectId={projId}
          entry={null}
          parentTitle="Persi Jarvis for Mac"
          onClose={() => undefined}
        />,
      );
    });
  };

  it("stays read-only with pending actions off for ordinary subagents and lead-handled questions", async () => {
    await renderPeek(makeShell(null));
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: false }),
    );
    expect(container.querySelector("footer")?.textContent).toContain("Read-only.");

    await renderPeek(
      makeShell({
        id: RuntimeRequestId.make("ask-user:1"),
        kind: "user_input",
        createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      }),
    );
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: false }),
    );
    expect(container.querySelector("footer")?.textContent).toContain("Read-only.");

    await renderPeek(
      makeShell({
        id: RuntimeRequestId.make(`payment:v1:${"a".repeat(64)}:1`),
        kind: "user_input",
        unreadablePage: true,
        createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      }),
    );
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: false }),
    );
    expect(container.querySelector("footer")?.textContent).toContain("Read-only.");

    await renderPeek(
      makeShell({
        id: RuntimeRequestId.make("tool-call:1"),
        kind: "dynamic_tool_call",
        createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      }),
    );
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: false }),
    );
    expect(container.querySelector("footer")?.textContent).toContain("Read-only.");
  });

  it("enables pending request actions inside SubagentPeek for genuine person-only approvals", async () => {
    for (const pending of [
      {
        id: RuntimeRequestId.make("cmd-1"),
        kind: "command" as const,
        createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      },
      {
        id: RuntimeRequestId.make(`payment:v1:${"b".repeat(64)}:1`),
        kind: "user_input" as const,
        createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      },
      {
        id: RuntimeRequestId.make("item:worker-secret"),
        kind: "user_input" as const,
        secretRequest: true,
        createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      },
    ]) {
      await renderPeek(makeShell(pending));
      expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: true }),
      );
      expect(container.querySelector("footer")?.textContent).toContain(
        "Approval needed for this subagent.",
      );
    }
  });

  it("enables pending request actions when projection holds a pending access_request", async () => {
    projectionState.current = {
      thread: {
        id: subId,
        projectId: projId,
        title: "Subagent",
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      },
      turnItems: [
        {
          id: "item:access-1",
          type: "access_request",
          accessStatus: "pending",
        },
      ],
      runtimeRequests: [],
      runs: [],
      nodes: [],
      subagents: [],
      providerThreads: [],
    } as unknown as OrchestrationV2ThreadProjection;

    await renderPeek(makeShell(null));
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: true }),
    );
    expect(container.querySelector("footer")?.textContent).toContain(
      "Approval needed for this subagent.",
    );
  });
});
