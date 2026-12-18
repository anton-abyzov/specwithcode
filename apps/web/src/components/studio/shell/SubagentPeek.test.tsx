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
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { chatViewPropsSpy, projectionState, composerHarness } = vi.hoisted(() => ({
  chatViewPropsSpy: vi.fn(),
  projectionState: { current: null as OrchestrationV2ThreadProjection | null },
  // Renders ChatView's composer overlay around the real access card, when a test sets it.
  composerHarness: { current: null as null | ((props: Record<string, unknown>) => ReactNode) },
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
      >
        {composerHarness.current?.(props) ?? null}
      </div>
    );
  },
}));

import type { AccessRequestItem } from "@specweave-studio/client-runtime/access-request";
import type { SubagentEntry } from "../../../studio/threadSubagents";
import { AccessRequestPrompt, type AccessRequestAnswerHandler } from "../../chat/AccessRequestCard";
import { composerOverlayState, isPendingPersonCardOnLiveRun } from "../../ChatView.composerOverlay";
import { SubagentPeek } from "./SubagentPeek";

const envId = EnvironmentId.make("env-1");
const projId = ProjectId.make("proj-1");
const subId = ThreadId.make("sub-1");

function makeShell(
  pendingRuntimeRequest: NonNullable<EnvironmentThreadShell["source"]>["pendingRuntimeRequest"],
  creationSource: "mcp" | "provider" = "provider",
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
      creationSource,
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
    composerHarness.current = null;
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

  const renderPeek = async (
    thread: EnvironmentThreadShell | null,
    entry: SubagentEntry | null = null,
  ) => {
    await act(async () => {
      root.render(
        <SubagentPeek
          thread={thread}
          environmentId={envId}
          threadId={subId}
          projectId={projId}
          entry={entry}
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
      "Answer the access card above. To redirect this subagent, reply in",
    );
  });

  const accessCard = {
    id: "item:access-1",
    threadId: subId,
    runId: "run-1",
    nodeId: "node-1",
    ordinal: 1,
    status: "waiting",
    type: "access_request",
    accessTitle: "Use Visual Studio Code",
    reason: "To run the tests in the editor.",
    subjects: [{ kind: "app", key: "app:code", label: "Visual Studio Code", detail: "" }],
    accessStatus: "pending",
  } as unknown as AccessRequestItem;
  const withAccessCard = (runStatus: string) => {
    projectionState.current = {
      thread: {
        id: subId,
        projectId: projId,
        title: "Persi Jarvis runs tests in VS Code",
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      },
      turnItems: [accessCard],
      runtimeRequests: [],
      runs: [{ id: "run-1", status: runStatus }],
      nodes: [],
      subagents: [],
      providerThreads: [],
    } as unknown as OrchestrationV2ThreadProjection;
  };
  const entryOf = (origin: SubagentEntry["origin"]) =>
    ({
      key: "sub-1",
      childThreadId: subId,
      title: "Persi Jarvis runs tests in VS Code",
      status: "running",
      origin,
      providerInstanceId: null,
      model: null,
      prompt: null,
      result: null,
      startedAt: null,
      completedAt: null,
      depth: 1,
    }) as SubagentEntry;

  it("points the footer at the access card above and names a delegated task", async () => {
    withAccessCard("running");
    await renderPeek(makeShell(null), entryOf("app_owned"));
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: true }),
    );
    const footer = container.querySelector("footer")?.textContent ?? "";
    expect(footer).toContain("Answer the access card above.");
    expect(footer).toContain("To redirect this delegated task, reply in Persi Jarvis for Mac.");

    await renderPeek(makeShell(null), entryOf("provider_native"));
    expect(container.querySelector("footer")?.textContent).toContain(
      "To redirect this subagent, reply in Persi Jarvis for Mac.",
    );
  });

  it("names a delegated task by how it was created when its entry has no origin", async () => {
    withAccessCard("running");
    await renderPeek(makeShell(null, "mcp"), entryOf(null));
    expect(container.querySelector("footer")?.textContent).toContain(
      "To redirect this delegated task, reply in Persi Jarvis for Mac.",
    );
  });

  it("offers no answers and no approval wording for a card whose run ended", async () => {
    withAccessCard("completed");
    await renderPeek(makeShell(null), entryOf("app_owned"));
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: false }),
    );
    const footer = container.querySelector("footer")?.textContent ?? "";
    expect(footer).toContain("Read-only.");
    expect(footer).not.toContain("card above");
    expect(footer).not.toContain("Approval needed");
  });

  it("lets the projection's run decide a shell's pending access ask", async () => {
    const shell = makeShell({
      id: RuntimeRequestId.make("item:access-1"),
      kind: "permission",
      createdAt: DateTime.makeUnsafe("2026-12-17T10:00:00.000Z"),
      access: { accessTitle: "Use Visual Studio Code", reason: "Run tests.", subjects: [] },
    });
    withAccessCard("completed");
    await renderPeek(shell);
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptOnly: true, allowPendingRequestActions: false }),
    );
    expect(container.querySelector("footer")?.textContent).toContain("Read-only.");

    withAccessCard("running");
    await renderPeek(shell);
    expect(chatViewPropsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ allowPendingRequestActions: true }),
    );
    expect(container.querySelector("footer")?.textContent).toContain(
      "Answer the access card above.",
    );
  });

  it("names a delegated task from the thread when no subagent entry is listed", async () => {
    withAccessCard("running");
    await renderPeek(makeShell(null, "mcp"));
    expect(container.querySelector("footer")?.textContent).toContain(
      "To redirect this delegated task, reply in",
    );
    expect(container.querySelector(".sws-subagent-kind")?.textContent).toContain(
      "Delegated task of",
    );

    await renderPeek(makeShell(null, "provider"));
    expect(container.querySelector("footer")?.textContent).toContain(
      "To redirect this subagent, reply in",
    );
  });

  it("renders the real access card visible and clickable in the pending-only overlay", async () => {
    const onAnswer = vi.fn<AccessRequestAnswerHandler>(async () => null);
    // ChatView's overlay wiring: the card counts only on a live run, and the
    // overlay takes its hidden and inert flags from composerOverlayState.
    composerHarness.current = (props) => {
      const runs = projectionState.current?.runs ?? [];
      const card = isPendingPersonCardOnLiveRun(accessCard, runs) ? accessCard : null;
      const overlay = composerOverlayState({
        transcriptOnly: Boolean(props.transcriptOnly),
        allowPendingRequestActions: Boolean(props.allowPendingRequestActions),
        hasPendingRequestControls: card !== null,
        isProviderSubagent: false,
        isRevertingCheckpoint: false,
      });
      return (
        <div data-chat-composer-overlay="true" hidden={overlay.hidden} inert={overlay.inert}>
          {overlay.composerMounted && card !== null ? (
            <div data-chat-composer-access-request="true">
              <AccessRequestPrompt item={card} agentLabel="Claude" onAnswer={onAnswer} />
            </div>
          ) : null}
        </div>
      );
    };

    withAccessCard("running");
    await renderPeek(makeShell(null), entryOf("app_owned"));
    const allow = container.querySelector<HTMLButtonElement>(
      "[data-chat-composer-access-request] [data-access-request-card] [data-access-decision=allow]",
    );
    expect(allow).not.toBeNull();
    expect(allow?.closest("[inert],[hidden]")).toBeNull();
    expect(allow?.disabled).toBe(false);
    await act(async () => {
      allow?.click();
    });
    expect(onAnswer).toHaveBeenCalledWith({ type: "allow", scope: "thread" });

    withAccessCard("completed");
    await renderPeek(makeShell(null), entryOf("app_owned"));
    expect(container.querySelector("[data-access-decision]")).toBeNull();
    expect(
      container.querySelector("[data-chat-composer-overlay]")?.closest("[inert],[hidden]"),
    ).not.toBeNull();
  });
});
