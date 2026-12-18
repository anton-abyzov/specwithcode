// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ChatAttachment } from "@specweave-studio/contracts";
import type { SubagentEntry } from "../../studio/threadSubagents";
import { ProjectWorkerPane } from "./ProjectWorkerPane";

const state = vi.hoisted(() => ({
  send: vi.fn(),
  routing: null as import("../../studio/projectMessageRouting").ProjectMessageRouting | null,
  clear: vi.fn(),
  reportError: vi.fn(),
  draft: "Continue this work",
  attachments: [] as ChatAttachment[],
}));
vi.mock("./shell/ProjectThreadHeader", () => ({
  ProjectThreadHeader: () => <header>Worker</header>,
}));
vi.mock("./shell/SubagentPeek", () => ({
  SubagentPeek: ({ threadId }: { threadId: string }) => <aside data-peek={threadId} />,
}));
vi.mock("./ProjectRoutedReplies", () => ({
  useRoutedThreadMessages: () => [{ id: "routed" }],
}));
vi.mock("../ChatView", async () => {
  const { useProjectMessageRouting, routeProjectComposerSend } =
    await import("../../studio/projectMessageRouting");
  return {
    default: ({ environmentId, threadId }: { environmentId: string; threadId: string }) => {
      const routing = useProjectMessageRouting();
      state.routing = routing;
      return (
        <section data-chat-environment={environmentId} data-chat-thread={threadId}>
          {routing?.routedMessages?.length ? <div data-routed-replies /> : null}
          <button
            onClick={() =>
              void routeProjectComposerSend(routing, {
                prompt: state.draft,
                hasOtherContent: false,
                nativeInput: false,
                prepareAttachments: async () => state.attachments,
                clear: () => {
                  state.draft = "";
                  state.clear();
                },
                reportError: state.reportError,
              })
            }
          >
            Send reply
          </button>
        </section>
      );
    },
  };
});
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.draft = "Continue this work";
  state.attachments = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = (
  environmentId = "m1",
  header: Partial<ComponentProps<typeof ProjectWorkerPane>["header"]> = {},
  peek: ComponentProps<typeof ProjectWorkerPane>["peek"] = null,
) =>
  act(async () =>
    root.render(
      <ProjectWorkerPane
        project={{ environmentId: "m4", id: "project" } as never}
        thread={{ environmentId, id: "shared-thread-id", title: "Investigate the build" } as never}
        coordinatorId={"coordinator" as never}
        header={header as never}
        peek={peek}
        openCoordinator={() => {}}
        openThread={() => false}
        send={state.send}
        suspendShortcuts={false}
        toolsSlot={null}
      />,
    ),
  );
const send = () =>
  act(async () => container.querySelector<HTMLButtonElement>("[data-chat-thread] button")!.click());

it.each([
  ["on another machine", "m1"],
  ["on this machine", "m4"],
])(
  "lets a worker %s take its message and files itself, with no coordinator turn",
  async (_, environmentId) => {
    state.attachments = [{ id: "pending-file" } as ChatAttachment];
    await render(environmentId);
    await send();
    expect(
      container.querySelector(
        `[data-chat-environment="${environmentId}"][data-chat-thread="shared-thread-id"]`,
      ),
    ).not.toBeNull();
    // Earlier messages that went elsewhere still show where they went.
    expect(container.querySelector("[data-routed-replies]")).not.toBeNull();
    expect(state.reportError).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
    // The composer's own send runs instead, so the draft is not cleared here.
    expect(state.clear).not.toHaveBeenCalled();
    expect(state.draft).toBe("Continue this work");
    expect(state.attachments).toHaveLength(1);
  },
);

it("never sends a message typed in a thread on another machine to the coordinator here", async () => {
  await render("m1");
  await expect(state.routing!.send("Keep going")).rejects.toThrow("on its own machine");
  expect(state.send).not.toHaveBeenCalled();
});

describe("a subagent waiting on the person", () => {
  const subagent = (key: string, overrides: Partial<SubagentEntry> = {}): SubagentEntry => ({
    key,
    childThreadId: key as SubagentEntry["childThreadId"],
    title: `Run ${key}`,
    status: "waiting",
    origin: "app_owned",
    providerInstanceId: null,
    model: null,
    prompt: null,
    result: null,
    startedAt: null,
    completedAt: null,
    depth: 0,
    ...overrides,
  });
  const notice = () => container.querySelector<HTMLElement>("[data-subagent-needs-you]");

  it("is named above the thread, and Open shows its card", async () => {
    const onPeekSubagent = vi.fn();
    await render("m4", {
      subagents: [
        subagent("tests", { awaitingPerson: "approval" }),
        subagent("sign-in", { awaitingPerson: "sign-in", depth: 1 }),
        subagent("busy", { status: "running" }),
        subagent("unstarted", { awaitingPerson: "answer", childThreadId: null }),
      ],
      onPeekSubagent,
    });
    const rows = [...notice()!.querySelectorAll<HTMLElement>("li")];
    expect(rows.map((row) => row.dataset.subagentNeedsYou)).toEqual(["tests", "sign-in"]);
    expect(rows[0]!.textContent).toContain("Run tests needs your approval");
    expect(rows[1]!.textContent).toContain("Run sign-in needs your sign-in");
    // Between the header and the thread.
    expect(
      notice()!.compareDocumentPosition(container.querySelector("[data-chat-thread]")!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await act(async () => rows[0]!.querySelector<HTMLButtonElement>("button")!.click());
    expect(onPeekSubagent).toHaveBeenCalledWith("tests");
  });

  it("leaves out a subagent whose question goes to the agent that started it", async () => {
    await render("m4", {
      subagents: [
        subagent("asks-lead", { awaitingPerson: "answer", leadHandles: true }),
        subagent("tests", { awaitingPerson: "approval" }),
      ],
      onPeekSubagent: vi.fn(),
    });
    const rows = [...notice()!.querySelectorAll<HTMLElement>("li")];
    expect(rows.map((row) => row.dataset.subagentNeedsYou)).toEqual(["tests"]);
  });

  it("names a waiting subagent with no title as a subagent", async () => {
    await render("m4", {
      subagents: [subagent("untitled", { awaitingPerson: "approval", title: "  " })],
      onPeekSubagent: vi.fn(),
    });
    expect(notice()!.querySelector("li")!.textContent).toContain("A subagent needs your approval");
    expect(notice()!.querySelector("button")!.getAttribute("aria-label")).toBe(
      "Open subagent A subagent",
    );
  });

  it("hides only the open subagent's row, and none when none waits on the person", async () => {
    const subagents = [
      subagent("tests", { awaitingPerson: "approval" }),
      subagent("deploy", { awaitingPerson: "answer" }),
    ];
    await render(
      "m4",
      { subagents, onPeekSubagent: vi.fn() },
      {
        thread: null,
        environmentId: "m4" as never,
        threadId: "tests" as never,
        projectId: "project" as never,
        entry: subagents[0]!,
        onClose: vi.fn(),
      },
    );
    expect(container.querySelector("[data-peek='tests']")).not.toBeNull();
    const rows = [...notice()!.querySelectorAll<HTMLElement>("li")];
    expect(rows.map((row) => row.dataset.subagentNeedsYou)).toEqual(["deploy"]);
    await render(
      "m4",
      { subagents: [subagents[0]!], onPeekSubagent: vi.fn() },
      {
        thread: null,
        environmentId: "m4" as never,
        threadId: "tests" as never,
        projectId: "project" as never,
        entry: subagents[0]!,
        onClose: vi.fn(),
      },
    );
    expect(notice()).toBeNull();
    await render("m4", {
      subagents: [subagent("busy", { status: "running" })],
      onPeekSubagent: vi.fn(),
    });
    expect(notice()).toBeNull();
    await render("m4");
    expect(notice()).toBeNull();
  });
});
