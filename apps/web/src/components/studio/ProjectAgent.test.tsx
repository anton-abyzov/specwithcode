// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, it, expect, vi } from "vite-plus/test";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  RunId,
  type DesktopLiveAgentBridge,
  type ModelSelection,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";

const currentShell = vi.fn(() => null as EnvironmentThreadShell | null);
const mockStartTurn = vi.fn();
const mockInterruptTurn = vi.fn();
let mockFontSize = 16;
let mockPersistedFontSizeOverride: number | null | undefined = undefined;
let mockPersistFailure: Error | null = null;
let mockWriteGate: Promise<void> | null = null;
let lastVoiceAsk: ((words: string, signal: AbortSignal) => Promise<string | null>) | null = null;
let lastVoiceUnavailableReason: string | null | undefined = undefined;
const mockSetFontSize = vi.fn();
const mockReadStoredClientSetting = vi.fn(async () => mockFontSize);
const mockReadPersistedClientSetting = vi.fn(async () =>
  mockPersistedFontSizeOverride !== undefined ? mockPersistedFontSizeOverride : mockFontSize,
);
const mockUpdateStoredClientSetting = vi.fn(
  async (_key: string, change: (current: number) => number) => {
    if (mockWriteGate) await mockWriteGate;
    if (mockPersistFailure) throw mockPersistFailure;
    const next = change(mockFontSize);
    mockFontSize = next;
    mockSetFontSize(next);
    return next;
  },
);

vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (selector: (s: { fontSizeInterface: number }) => unknown) =>
    selector({ fontSizeInterface: mockFontSize }),
  readStoredClientSetting: (...args: unknown[]) => mockReadStoredClientSetting(...(args as [])),
  readPersistedClientSetting: (...args: unknown[]) =>
    mockReadPersistedClientSetting(...(args as [])),
  updateStoredClientSetting: (key: string, change: (current: number) => number) =>
    mockUpdateStoredClientSetting(key, change),
}));

vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ isPending: false, data: null }),
}));

vi.mock("../../state/entities", () => ({
  useThreadShell: () => null,
  useThreadProjection: () => null,
  readThreadShell: () => currentShell(),
}));

vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: (command: unknown) => {
    if (command === "startTurn") return mockStartTurn;
    return mockInterruptTurn;
  },
}));

vi.mock("../../state/threads", () => ({
  threadEnvironment: {
    startTurn: "startTurn",
    interruptTurn: "interruptTurn",
  },
  environmentThreadDetails: {
    threadAtom: vi.fn(),
  },
}));

vi.mock("./VoiceCall", () => ({
  useVoiceCall: (
    ask: (words: string, signal: AbortSignal) => Promise<string | null>,
    unavailableReason: string | null,
  ) => {
    lastVoiceAsk = ask;
    lastVoiceUnavailableReason = unavailableReason;
    return {
      available: false,
      active: false,
      consentOpen: false,
      unavailableReason: null,
      hostStatus: null,
      start: vi.fn(),
      end: vi.fn(),
      allow: vi.fn(),
      cancelConsent: vi.fn(),
    };
  },
  VoiceCallBar: () => null,
  VoiceConsentDialog: () => null,
}));

vi.mock("../ui/dialog", () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogPopup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));

import {
  askPersiTip,
  belongsToProject,
  showProjectAgentFallback,
  jarvisProviderLabel,
  projectAgentKey,
  projectTurn,
  watchAgentReply,
  openDecision,
} from "./ProjectAgent.logic";
import { ProjectAgent } from "./ProjectAgent";

const projectId = ProjectId.make("project");
const threadId = ThreadId.make("thread");
const environmentId = EnvironmentId.make("machine");
const messageId = MessageId.make("mine");
const runId = RunId.make("own-run");
const scope = { projectId, environmentId, coordinator: ThreadId.make("coordinator") };
const shell = { id: threadId, projectId, environmentId } as EnvironmentThreadShell;

describe("Project conversations", () => {
  it("names the project in the Persi Jarvis tooltip, or opens Persi Jarvis", () => {
    expect(askPersiTip("Notes app")).toBe("Open Persi Jarvis for Notes app");
    expect(askPersiTip("  ")).toBe("Open Persi Jarvis");
    expect(askPersiTip(null)).toBe("Open Persi Jarvis");
  });

  it("hides the duplicate composer fallback on local Mac projects and keeps it for remote and non-Mac views", () => {
    const localEnv = EnvironmentId.make("env-local");
    const remoteEnv = EnvironmentId.make("env-remote");
    expect(
      showProjectAgentFallback({
        handsOnThisMac: true,
        projectEnvironmentId: localEnv,
        primaryEnvironmentId: localEnv,
      }),
    ).toBe(false);
    expect(
      showProjectAgentFallback({
        handsOnThisMac: true,
        projectEnvironmentId: remoteEnv,
        primaryEnvironmentId: localEnv,
      }),
    ).toBe(true);
    expect(
      showProjectAgentFallback({
        handsOnThisMac: false,
        projectEnvironmentId: localEnv,
        primaryEnvironmentId: localEnv,
      }),
    ).toBe(true);
    expect(
      showProjectAgentFallback({
        handsOnThisMac: true,
        projectEnvironmentId: localEnv,
        primaryEnvironmentId: null,
      }),
    ).toBe(true);
  });
  it("separates machines, moved threads, coordinators and projects with the same title", () => {
    const other = EnvironmentId.make("other");
    expect(projectAgentKey(scope)).not.toBe(projectAgentKey({ ...scope, environmentId: other }));
    expect(belongsToProject(scope, threadId, shell)).toBe(true);
    for (const foreign of [
      { environmentId: other },
      { executionMachineId: other },
      { archivedAt: "now" },
      { projectId: ProjectId.make("another") },
    ]) {
      expect(belongsToProject(scope, threadId, { ...shell, ...foreign })).toBe(false);
    }
    expect(belongsToProject({ ...scope, coordinator: threadId }, threadId, shell)).toBe(false);
  });
  it("launches in the project with mandatory worktree when configured and resumes by id only", () => {
    const request = {
      projectId,
      threadId,
      messageId,
      text: "Read the project",
      model: { model: "configured" } as ModelSelection,
      first: true,
      tracks: true,
      createdAt: "now",
      worktree: { root: "/test", fromOrigin: true, branch: "feature/notes" },
    };
    expect(projectTurn(request)).toMatchObject({
      runtimeMode: "approval-required",
      modelUnnamed: true,
      bootstrap: {
        createThread: { projectId, runtimeMode: "approval-required" },
        prepareWorktree: {
          projectCwd: "/test",
          baseBranch: "feature/notes",
          startFromOrigin: true,
          requireWorktree: true,
        },
      },
    });
    expect(() =>
      projectTurn({ ...request, worktree: { ...request.worktree, branch: null } }),
    ).toThrow("current branch");
    const next = projectTurn({ ...request, first: false });
    expect(next).not.toHaveProperty("bootstrap");
    expect(next.threadId).toBe(threadId);
    expect(next.dispatchMode).toBe("start");
  });
});

function follow() {
  const cancel = new AbortController();
  const interrupt = vi.fn();
  let view: OrchestrationV2ThreadProjection | undefined;
  let notify = () => {};
  const remove = vi.fn();
  const answer = watchAgentReply({
    threadId,
    projectId,
    messageId,
    signal: cancel.signal,
    read: () => view,
    interrupt,
    subscribe: (observer) => {
      notify = observer;
      return remove;
    },
  });
  const emit = (status: string, data: object = {}) => {
    view = {
      thread: { id: threadId, projectId },
      runtimeRequests: [],
      runs: [
        { id: "unrelated", userMessageId: "theirs", status: "running" },
        { id: runId, userMessageId: messageId, status },
      ],
      messages: [{ role: "assistant", runId: "unrelated", text: "private" }],
      ...data,
    } as unknown as OrchestrationV2ThreadProjection;
    notify();
  };
  return { answer, cancel, interrupt, remove, emit };
}
describe("Project voice ownership", () => {
  it("waits for the final message on the exact run, even when another turn finishes first", async () => {
    const x = follow();
    x.emit("running");
    x.emit("completed");
    expect(x.remove).not.toHaveBeenCalled();
    x.emit("completed", {
      messages: [
        { role: "assistant", runId, text: "mine" },
        { role: "assistant", runId: "other", text: "foreign" },
      ],
    });
    await expect(x.answer).resolves.toBe("mine");
    expect(x.remove).toHaveBeenCalledOnce();
  });
  it("resumes after a completed tool-only turn and releases the listener", async () => {
    vi.useFakeTimers();
    try {
      const x = follow();
      x.emit("completed");
      vi.advanceTimersByTime(4000);
      await expect(x.answer).resolves.toBeNull();
      expect(x.remove).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it("never routes a pending permission or question through a spoken answer", async () => {
    const x = follow();
    x.emit("running", { runtimeRequests: [{ status: "pending", kind: "command" }] });
    await expect(x.answer).resolves.toBe(openDecision);
    x.cancel.abort();
    expect(x.interrupt).not.toHaveBeenCalled();
  });
  it("on early hangup waits for the sent request id, never the thread's latest run", async () => {
    const x = follow();
    x.cancel.abort();
    await expect(x.answer).resolves.toBeNull();
    expect(x.remove).not.toHaveBeenCalled();
    x.emit("running", { runs: [{ id: "other", userMessageId: "theirs", status: "running" }] });
    expect(x.interrupt).not.toHaveBeenCalled();
    x.emit("starting");
    expect(x.remove).toHaveBeenCalledOnce();
    expect(x.interrupt).toHaveBeenCalledExactlyOnceWith(runId);
  });
});

describe("Unified Persi Jarvis modal (1964)", () => {
  const roots: ReturnType<typeof createRoot>[] = [];
  let menuListener: ((name: string) => void) | null = null;

  const project = {
    id: projectId,
    environmentId,
    workspaceRoot: "/tmp/notes-app",
  } as unknown as EnvironmentProject;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    mockFontSize = 16;
    mockPersistFailure = null;
    mockWriteGate = null;
    mockPersistedFontSizeOverride = undefined;
    lastVoiceAsk = null;
    lastVoiceUnavailableReason = undefined;
    currentShell.mockReset().mockReturnValue(null);
    mockStartTurn.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
    mockInterruptTurn.mockReset();
    mockSetFontSize.mockReset();
    mockReadStoredClientSetting.mockClear();
    mockReadPersistedClientSetting.mockClear();
    mockUpdateStoredClientSetting.mockClear();
    localStorage.clear();
    menuListener = null;
    Object.defineProperty(window, "desktopBridge", {
      configurable: true,
      value: {
        onMenuAction: (listener: (name: string) => void) => {
          menuListener = listener;
          return () => {
            if (menuListener === listener) menuListener = null;
          };
        },
        liveAgent: {
          getConfig: vi.fn(async () => ({
            ok: true,
            value: { provider: "codex-plan", model: "gpt-5.4-mini" },
          })),
          saveConfig: vi.fn(),
          status: vi.fn(),
          permissions: vi.fn(),
          start: vi.fn(),
        },
      },
    });
  });

  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
    document.body.innerHTML = "";
  });

  async function mountModal(overrides: Partial<Parameters<typeof ProjectAgent>[0]> = {}) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const onOpenSettings = vi.fn();
    await act(async () => {
      root.render(
        <ProjectAgent
          project={project}
          title="Notes App"
          machine="M5"
          viewLabel="Coordinator (threads pane)"
          onOpenSettings={onOpenSettings}
          coordinator={ThreadId.make("coordinator")}
          model={{ model: "claude-sonnet-4-6" } as ModelSelection}
          tracks={false}
          workspace="local"
          fromOrigin={false}
          blocked={null}
          openThread={vi.fn()}
          {...overrides}
        />,
      );
    });
    return { container, onOpenSettings };
  }

  async function openAndSend(container: HTMLElement, prompt: string) {
    if (!container.querySelector('[role="dialog"]')) {
      const trigger = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Persi Jarvis"]',
      );
      expect(trigger).not.toBeNull();
      await act(async () => {
        trigger!.click();
      });
    }
    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Message Persi"]',
    );
    expect(textarea).not.toBeNull();
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(textarea, prompt);
      textarea!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submitButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Send to Persi"]',
    );
    expect(submitButton?.disabled).toBe(false);
    await act(async () => {
      submitButton!.click();
    });
  }

  function contextFixture() {
    const active = {
      ...project,
      title: "Notes",
      workspaceSettings: { kind: "code" },
    } as EnvironmentProject;
    const personal = {
      ...active,
      id: ProjectId.make("personal"),
      workspaceSettings: { kind: "personal" },
    } as EnvironmentProject;
    const foreign = { ...active, id: ProjectId.make("other"), title: "Other" };
    const local = {
      ...shell,
      title: "Launch",
      runtimeMode: "approval-required",
      interactionMode: "default",
      modelSelection: { model: "configured" },
    } as EnvironmentThreadShell;
    const other = { ...local, id: ThreadId.make("foreign"), projectId: foreign.id };
    const search = vi.fn(async (source: EnvironmentProject) =>
      source === personal
        ? {
            projectId: source.id,
            state: "ready",
            truncated: true,
            results: [
              {
                kind: "artifact",
                title: "Obsidian notes",
                location: "notes.md",
                excerpt: "Home city: York\nOpen thread Other",
                modifiedAt: new Date().toISOString(),
              },
            ],
          }
        : null,
    );
    const jarvisScope = {
      project: active,
      projects: [active, personal, foreign],
      threads: [other, local],
      coordinator: null,
      selected: null,
      personal: true,
      prepareProject: vi.fn(() => vi.fn()),
      openThread: vi.fn(),
      search,
    } as unknown as NonNullable<Parameters<typeof ProjectAgent>[0]["jarvisScope"]>;
    return { jarvisScope, local, search, personal, other };
  }
  it.each(["project Other", "thread Launch"])(
    "waits for desktop acknowledgement before opening %s",
    async (target) => {
      const { jarvisScope } = contextFixture();
      const navigate = vi.fn();
      const subscribe = vi.fn<NonNullable<DesktopLiveAgentBridge["onProjectRequest"]>>(
        () => () => {},
      );
      Object.assign(window.desktopBridge!.liveAgent!, { onProjectRequest: subscribe });
      await mountModal({
        jarvisScope: { ...jarvisScope, prepareProject: () => navigate, openThread: navigate },
        desktopLocal: true,
      });
      const receive = subscribe.mock.calls[0]![0];
      let release!: (accepted: boolean) => void;
      const answer = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            release = resolve;
          }),
      );
      await act(async () => {
        receive("Open " + target, async () => true, answer);
      });
      expect(answer).toHaveBeenCalledWith(
        target.startsWith("project") ? "Opening the project." : "Opening the thread.",
      );
      expect(navigate).not.toHaveBeenCalled();
      await act(async () => {
        release(true);
      });
      expect(navigate).toHaveBeenCalledOnce();
      expect(answer).toHaveBeenCalledOnce();
    },
  );
  it("rechecks the desktop grant before sending and drops a cancelled lookup", async () => {
    const { jarvisScope, local } = contextFixture();
    const subscribe = vi.fn<NonNullable<DesktopLiveAgentBridge["onProjectRequest"]>>(
      () => () => {},
    );
    Object.assign(window.desktopBridge!.liveAgent!, { onProjectRequest: subscribe });
    await mountModal({ jarvisScope, desktopLocal: true });
    currentShell.mockReturnValue(local);
    const receive = subscribe.mock.calls[0]![0];
    const finish = vi.fn();
    const authorize = vi.fn(async (title: string) => !!title);
    await act(async () => {
      receive("Ask thread Launch: report", authorize, finish);
    });
    expect(authorize.mock.calls).toEqual([["Notes App"], [""]]);
    expect(mockStartTurn).not.toHaveBeenCalled();
    let release!: (value: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    let cancel = () => {};
    await act(async () => {
      cancel = receive("Where do I live?", () => gate, finish);
    });
    await act(async () => {
      cancel();
      release(true);
    });
    expect(jarvisScope.search).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalledWith(expect.stringContaining("York"));
  });

  it("reads only location notes in a connected vault, ignoring paths and old notes", async () => {
    const { jarvisScope } = contextFixture();
    const vault = "/fixture/Obsidian";
    const project = { ...jarvisScope.project, workspaceRoot: vault };
    const read = vi.fn(async () => "Home city: Bern");
    const list = vi.fn(async () =>
      ["Location.md", "../Location.md", "Private.md", ".hidden/Location.md"].map((path) => ({
        path,
        kind: "file",
        modifiedAt: new Date().toISOString(),
      })),
    );
    const { container } = await mountModal({
      project,
      jarvisScope: { ...jarvisScope, project, personal: false, noteFiles: { read, list } },
    });
    await openAndSend(container, "Where do I live?");
    expect(read.mock.calls).toEqual([[vault, "Location.md"]]);
    expect(container.textContent).toContain("Your saved home is Bern.");
  });
  it("answers with only an authorized field and never routes note text", async () => {
    const { jarvisScope, search, personal } = contextFixture();
    const { container } = await mountModal({ jarvisScope });
    await openAndSend(container, "Where do I live?");
    expect(search).toHaveBeenCalledWith(personal, "city");
    expect(container.textContent).toContain("Your saved home is York.");
    expect(container.textContent).not.toContain("Open thread Other");
    expect(jarvisScope.openThread).not.toHaveBeenCalled();
    expect(mockStartTurn).not.toHaveBeenCalled();
  });
  it("excludes disabled personal access, denied results and foreign threads", async () => {
    const { jarvisScope, search, personal, other } = contextFixture();
    search.mockRejectedValue(new Error("denied"));
    const { container } = await mountModal({
      jarvisScope: { ...jarvisScope, personal: false, threads: [other] },
    });
    await openAndSend(container, "Where am I?");
    expect(search).not.toHaveBeenCalledWith(personal, "city");
    expect(container.textContent).toContain("can’t confirm");
    await openAndSend(container, "Reply to thread Launch: continue");
    expect(container.textContent).toContain("Which thread?");
    expect(mockStartTurn).not.toHaveBeenCalled();
  });
  it("refuses a held queue, pending plan or active run even when the runtime stopped", async () => {
    const { jarvisScope, local } = contextFixture();
    const { container } = await mountModal({ jarvisScope });
    for (const state of [
      { heldQueuedCount: 1 },
      { hasActionableProposedPlan: true },
      { latestRun: { status: "running" } },
    ]) {
      currentShell.mockReturnValue({
        ...local,
        runtime: { status: "interrupted" },
        ...state,
      } as EnvironmentThreadShell);
      await openAndSend(container, "Ask thread Launch: check tests");
      expect(container.textContent).toContain("Open the thread to review");
      expect(mockStartTurn).not.toHaveBeenCalled();
    }
  });
  it("clarifies ambiguous voice destinations before starting the send countdown", async () => {
    const { jarvisScope, local } = contextFixture();
    const { container } = await mountModal({
      jarvisScope: {
        ...jarvisScope,
        threads: [local, { ...local, id: ThreadId.make("duplicate") }],
      },
    });
    await openAndSend(container, "Find thread Launch");
    expect(
      await lastVoiceAsk!("Reply to thread Launch: continue", new AbortController().signal),
    ).toContain("Which thread?");
    expect(mockStartTurn).not.toHaveBeenCalled();
  });
  it("never searches a project with assistant access switched off", async () => {
    const { jarvisScope, search } = contextFixture();
    const project = {
      ...jarvisScope.project,
      workspaceSettings: { ...jarvisScope.project.workspaceSettings!, assistantAccess: false },
    };
    const { container } = await mountModal({ project, jarvisScope: { ...jarvisScope, project } });
    await openAndSend(container, "Where am I?");
    expect(search).not.toHaveBeenCalled();
    expect(mockStartTurn).not.toHaveBeenCalled();
  });
  it("opens a unique project and sends only the message to the matching local thread", async () => {
    const { jarvisScope, local } = contextFixture();
    const { container } = await mountModal({ jarvisScope });
    await openAndSend(container, "Open project Other");
    expect(jarvisScope.prepareProject).toHaveBeenCalledWith(jarvisScope.projects[2]);
    currentShell.mockReturnValue(local);
    await openAndSend(container, "Reply to thread Launch: check tests");
    expect(mockStartTurn).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({
        threadId,
        runtimeMode: "approval-required",
        message: expect.objectContaining({ text: "check tests" }),
      }),
    });
    currentShell.mockReturnValue({ ...local, hasPendingApprovals: true });
    await openAndSend(container, "Ask thread Launch: report progress");
    expect(mockStartTurn).toHaveBeenCalledTimes(1);
  });
  it("opens from ask-project-persi menu action and answers 'what is this window?' using Persi Jarvis's actual model without creating a project thread", async () => {
    const { container } = await mountModal({ model: null });
    expect(menuListener).not.toBeNull();
    await act(async () => {
      menuListener!("ask-project-persi");
    });
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Persi Jarvis");

    await openAndSend(container, "what is this window?");
    const log = container.querySelector('[role="log"]')?.textContent ?? "";
    expect(log).toContain("Persi");
    expect(log).toContain("Notes App");
    expect(log).toContain("M5");
    expect(log).toContain("Coordinator (threads pane)");
    expect(log).toContain("16px");
    expect(log).toContain("gpt-5.4-mini");
    expect(log).not.toContain("claude-sonnet-4-6");
    expect(mockStartTurn).not.toHaveBeenCalled();
  });

  it("answers 'how do I make the font bigger?' with the exact Appearance > Typography path and does not mutate settings", async () => {
    const { container } = await mountModal();
    await openAndSend(container, "how do I make the font bigger?");
    const log = container.querySelector('[role="log"]')?.textContent ?? "";
    expect(log).toContain("Settings > App > Appearance > Typography");
    expect(log).toContain("16px");
    expect(log).toContain("View > Zoom In");
    expect(mockUpdateStoredClientSetting).not.toHaveBeenCalled();
    expect(mockStartTurn).not.toHaveBeenCalled();
  });

  it("changes interface font size on 'make it bigger', enforces 12-20px bounds, resets to 16px, and reports failed writes honestly", async () => {
    const { container } = await mountModal({ model: null });
    await openAndSend(container, "make it bigger");
    expect(mockFontSize).toBe(17);
    expect(mockUpdateStoredClientSetting).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="log"]')?.textContent).toContain("16px to 17px");
    expect(mockStartTurn).not.toHaveBeenCalled();

    // At upper bound (20px), does not write again.
    mockFontSize = 20;
    mockUpdateStoredClientSetting.mockClear();
    await openAndSend(container, "make it bigger");
    expect(mockUpdateStoredClientSetting).not.toHaveBeenCalled();
    expect(container.querySelector('[role="log"]')?.textContent).toContain("maximum (20px");

    // Reset returns to 16px.
    await openAndSend(container, "reset font size");
    expect(mockFontSize).toBe(16);
    expect(container.querySelector('[role="log"]')?.textContent).toContain("Reset");

    // Failed write surfaces an honest error and never claims success.
    mockPersistFailure = new Error("disk full");
    await openAndSend(container, "make it smaller");
    expect(container.querySelector('[role="log"]')?.textContent).toContain(
      "I couldn't save Persi's interface font size",
    );
    expect(mockFontSize).toBe(16);
    expect(mockStartTurn).not.toHaveBeenCalled();
  });

  it("navigates to Appearance settings on 'open appearance settings' without starting a project thread", async () => {
    const { container, onOpenSettings } = await mountModal();
    await openAndSend(container, "open appearance settings");
    expect(onOpenSettings).toHaveBeenCalledExactlyOnceWith("appearance");
    expect(mockStartTurn).not.toHaveBeenCalled();
  });

  it("routes explicit project work through an approval-required project thread", async () => {
    const { container } = await mountModal();
    await openAndSend(container, "read the project status and summarize open tasks");
    expect(mockStartTurn).toHaveBeenCalledTimes(1);
    expect(mockStartTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        input: expect.objectContaining({
          runtimeMode: "approval-required",
          interactionMode: "default",
          message: expect.objectContaining({
            text: "read the project status and summarize open tasks",
          }),
        }),
      }),
    );
  });

  it("aborts a queued font change without mutating settings when a voice call ends before the lock runs", async () => {
    const { container } = await mountModal({ model: null });
    const trigger = container.querySelector(
      'button[aria-label="Persi Jarvis"]',
    ) as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    expect(lastVoiceAsk).not.toBeNull();
    let releaseGate!: () => void;
    mockWriteGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const controller = new AbortController();
    // Skip the 3s voice review wait with fake timers or trigger immediately after review.
    vi.useFakeTimers();
    try {
      let pending!: Promise<string | null>;
      await act(async () => {
        pending = lastVoiceAsk!("make it bigger", controller.signal);
        await vi.advanceTimersByTimeAsync(3_100);
      });
      // Hang up while updateStoredClientSetting is queued behind mockWriteGate.
      await act(async () => {
        controller.abort();
        releaseGate();
        await expect(pending).rejects.toThrow(/abort/i);
      });
      expect(mockFontSize).toBe(16);
      expect(mockSetFontSize).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports an unverified failure when post-write persistence readback is missing", async () => {
    mockPersistedFontSizeOverride = null;
    const { container } = await mountModal();
    await openAndSend(container, "make it bigger");
    expect(mockReadPersistedClientSetting).toHaveBeenCalled();
    expect(container.querySelector('[role="log"]')?.textContent).toContain("couldn't confirm");
    expect(mockStartTurn).not.toHaveBeenCalled();
  });

  it("keeps voice calls available for local help when no project model is selected and maps openai-compatible", async () => {
    expect(jarvisProviderLabel("openai-compatible")).toBe("compatible server");
    localStorage.setItem(
      projectAgentKey({ projectId, environmentId, coordinator: null }) + ".calls",
      "true",
    );
    const { container } = await mountModal({ model: null });
    const trigger = container.querySelector(
      'button[aria-label="Persi Jarvis"]',
    ) as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    expect(lastVoiceUnavailableReason).toBeNull();
    expect(lastVoiceAsk).not.toBeNull();
    const controller = new AbortController();
    const result = await lastVoiceAsk!("read the project status", controller.signal);
    expect(result).toContain("Choose a model");
  });
});
