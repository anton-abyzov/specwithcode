import { __resetNotificationEpisodesForTests } from "../notificationEpisodes";
import type { ClientSettings } from "@specweave-studio/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  mode: "off" as ClientSettings["notificationMode"],
  inApp: true,
  inputAlerts: false,
  title: "Fix the login form",
  runId: "run-1",
  requestId: "request-1",
  requestTime: "2026-09-13T09:00:00.000Z",
  revision: "2026-09-13T09:00:00.000Z",
  signin: false,
  plan: false,
  held: 0,
  idle: false,
  settled: false,
  deleted: false,
  present: true,
  extraThreads: [] as unknown[],
  blocker: null as string | null,

  active: { environmentId: "env-1", threadId: "other-thread" },
  focused: true,
  visible: "visible",
  live: true,
  completedAt: null as string | null,
  archivedAt: null as string | null,
  input: false,
  approval: false,
  sessionError: false,
  turnError: false,
  limited: false,
  subagent: false,
  level: undefined as string | undefined,
  creationSource: "web" as "web" | "provider" | "mcp",
  createdBy: "user" as "user" | "agent",
  background: [] as Array<{ taskId: string; kind: "command" | "monitor" }>,
  add: vi.fn(
    (_toast: { title: string; description: string; actionProps: { onClick: () => void } }) =>
      "toast-1",
  ),
  close: vi.fn(),
  navigate: vi.fn(),
  groups: [] as unknown[],
  paneThread: null as string | null,
  paneEnvironment: null as string | null,
  checkout: null as string | null,
  sound: vi.fn(),
  notification: vi.fn(function (_title: string, options: NotificationOptions) {
    return Object.assign(new EventTarget(), { tag: options.tag, close: vi.fn() });
  }),
  environmentIds: ["env-1"],
  primary: null as string | null,
  clientId: "client-self",
  recentInput: false,
  targetReads: [] as string[],
  targetRead: (): Promise<unknown> =>
    Promise.resolve({ status: "unknown", ownerAppConnected: false }),
  executionState: undefined as "running" | "fenced" | undefined,
  executionMachineId: undefined as string | undefined,
  executionMachineLabel: undefined as string | undefined,
  environmentLabel: undefined as string | undefined,
  ownerMachineId: undefined as string | undefined,
}));

const SHELL_NOW = DateTime.makeUnsafe("2026-09-13T09:00:00.000Z");

function mockThreadShell() {
  return {
    id: "thread-1",
    projectId: "project-1",
    title: state.title,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: "thread-1",
      parentThreadId: state.subagent ? "parent" : null,
      relationshipToParent: state.subagent ? "subagent" : null,
    },
    forkedFrom: null,
    createdBy: state.createdBy,
    creationSource: state.creationSource,
    latestRunId: state.runId,
    activeRunId: null,
    status: state.idle
      ? "idle"
      : state.completedAt
        ? "completed"
        : state.sessionError || state.turnError || state.limited
          ? "failed"
          : "running",
    lastErrorClass: state.limited ? "usage_limit" : null,
    pendingRuntimeRequest: state.input
      ? {
          id: state.requestId,
          kind: "user_input",
          createdAt: DateTime.makeUnsafe(state.requestTime),
        }
      : state.approval
        ? {
            id: state.requestId,
            kind: "command",
            createdAt: DateTime.makeUnsafe(state.requestTime),
          }
        : state.signin
          ? {
              id: state.requestId,
              kind: "auth_refresh",
              createdAt: DateTime.makeUnsafe(state.requestTime),
            }
          : null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    reportedBlocker: state.blocker,
    hasActionableProposedPlan: state.plan,
    heldQueuedCount: state.held,
    pendingBackgroundTasks: state.background,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: SHELL_NOW,
    updatedAt: DateTime.makeUnsafe(state.revision),
    latestRunRequestedAt: SHELL_NOW,
    latestRunStartedAt: SHELL_NOW,
    latestRunCompletedAt: state.completedAt ? DateTime.makeUnsafe(state.completedAt) : undefined,
    archivedAt: state.archivedAt ? DateTime.makeUnsafe(state.archivedAt) : null,
    settledOverride: state.settled ? "settled" : null,
    settledAt: state.settled ? SHELL_NOW : null,
    lastVisitedAt: null,
    deletedAt: state.deleted ? SHELL_NOW : null,
    ...(state.executionState === undefined ? {} : { executionState: state.executionState }),
    ...(state.executionMachineId === undefined
      ? {}
      : { executionMachineId: state.executionMachineId }),
    ...(state.ownerMachineId === undefined ? {} : { ownerMachineId: state.ownerMachineId }),
    ...(state.executionMachineLabel === undefined
      ? {}
      : { executionMachineLabel: state.executionMachineLabel }),
  };
}

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({
    status: state.live ? "live" : "disconnected",
    snapshot: Option.some({
      threads: state.present ? [...state.extraThreads, mockThreadShell()] : [],
    }),
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => state.navigate,
  useParams: () => state.active,
  useSearch: (options: { select: (search: Record<string, unknown>) => unknown }) =>
    options.select({
      thread: state.paneThread,
      threadEnvironment: state.paneEnvironment,
      checkout: state.checkout,
    }),
}));
vi.mock("./settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => state.groups,
}));
vi.mock("../state/entities", () => ({
  useProjects: () => [
    {
      environmentId: "env-1",
      id: "project-1",
      title: "Persi",
      workspaceSettings: state.level === undefined ? undefined : { notifications: state.level },
    },
  ],
  readThreadShell: ({ environmentId, threadId }: { environmentId: string; threadId: string }) =>
    environmentId === "env-1" && threadId === "thread-1"
      ? { ...mockThreadShell(), environmentId }
      : null,
}));
vi.mock("../hooks/useSettings", () => ({
  useClientSettings: (
    select: (
      settings: Pick<
        ClientSettings,
        "notificationMode" | "inAppNotificationsEnabled" | "inputNeededAlertsEnabled"
      >,
    ) => unknown,
  ) =>
    select({
      notificationMode: state.mode,
      inAppNotificationsEnabled: state.inApp,
      inputNeededAlertsEnabled: state.inputAlerts,
    }),
  getClientSettings: () => ({ notificationMode: state.mode }),
}));
// Its machine names resolve through the connection runtime, which these tests do not start.
vi.mock("../studio/machineIdentity", () => ({
  useMachineIdentities: () => (environmentId: string, fallbackLabel?: string | null) => ({
    environmentId,
    name: fallbackLabel ?? environmentId,
    color: "teal",
  }),
  machineColorProps: (identity: { color: string } | null | undefined) =>
    identity ? { "data-machine-color": identity.color } : {},
}));
vi.mock("../state/environments", () => ({
  useEnvironmentIds: () => state.environmentIds,
  usePrimaryEnvironmentId: () => state.primary,
  useUnreachableEnvironmentIds: () => new Set<string>(),
  useEnvironments: () => ({ environments: [] }),
  useEnvironment: () =>
    state.environmentLabel === undefined ? null : { label: state.environmentLabel },
}));
vi.mock("../notificationTarget", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../notificationTarget")>()),
  readNotificationTarget: (environmentId: string) => {
    state.targetReads.push(environmentId);
    return state.targetRead();
  },
}));
vi.mock("./CoordinatorStepNotifications", () => ({ CoordinatorStepNotifications: () => null }));
vi.mock("../lib/backgroundActivityReporter", () => ({
  backgroundActivityClientId: () => state.clientId,
  interactedRecentlyHere: () => state.recentInput,
  appClientId: (clientId: string) => clientId.split(":")[0],
}));
vi.mock("../state/shell", () => ({
  environmentShell: { stateValueAtom: vi.fn() },
}));
vi.mock("../threadNotifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../threadNotifications")>()),
  playNotificationSound: state.sound,
  setNotificationBadge: vi.fn(),
}));
vi.mock("./ui/toast", () => ({
  toastManager: { add: state.add, close: state.close },
}));

import { __resetNotificationOwnerForTests } from "../threadNotifications";
import { setNotificationsConnected } from "../notificationConnection";
import { __resetNotificationHistoryForTests } from "../notificationHistory";
import { setOpenSubagentPeek } from "../studio/subagentPeekStore";
import { ThreadNotificationCoordinator } from "./ThreadNotificationCoordinator";

let renderer: ReactTestRenderer | undefined;

async function render() {
  await act(() => {
    if (renderer) renderer.update(<ThreadNotificationCoordinator />);
    else renderer = create(<ThreadNotificationCoordinator />);
  });
}

async function complete() {
  state.completedAt = "2026-09-13T10:00:00.000Z";
  await render();
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetNotificationOwnerForTests();
  __resetNotificationHistoryForTests();
  __resetNotificationEpisodesForTests();
  Object.assign(state, {
    paneThread: null,
    paneEnvironment: null,
    checkout: null,
    groups: [],
    mode: "off",
    inApp: true,
    inputAlerts: false,
    title: "Fix the login form",
    runId: "run-1",
    requestId: "request-1",
    requestTime: "2026-09-13T09:00:00.000Z",
    revision: "2026-09-13T09:00:00.000Z",
    signin: false,
    plan: false,
    held: 0,
    idle: false,
    settled: false,
    deleted: false,
    present: true,
    extraThreads: [],
    blocker: null,
    active: { environmentId: "env-1", threadId: "other-thread" },
    focused: true,
    visible: "visible",
    live: true,
    completedAt: null,
    archivedAt: null,
    input: false,
    approval: false,
    sessionError: false,
    turnError: false,
    limited: false,
    subagent: false,
    level: undefined,
    creationSource: "web",
    createdBy: "user",
    background: [],
    environmentIds: ["env-1"],
    primary: null,
    clientId: "client-self",
    recentInput: false,
    targetReads: [],
    targetRead: () => Promise.resolve({ status: "unknown", ownerAppConnected: false }),
    executionState: undefined,
    executionMachineId: undefined,
    executionMachineLabel: undefined,
    environmentLabel: undefined,
    ownerMachineId: undefined,
  });
  setOpenSubagentPeek(null);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", new EventTarget());
  setNotificationsConnected(true);
  vi.stubGlobal("document", {
    get visibilityState() {
      return state.visible;
    },
    hasFocus: () => state.focused,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("Notification", Object.assign(state.notification, { permission: "granted" }));
});

afterEach(async () => {
  await act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

// 1552: a question's card stays in the window the person is using.
describe("needs-you toasts stay until answered or opened (1552)", () => {
  const showThreadNotification = vi.fn(async (_input: unknown) => true);

  beforeEach(() => {
    // M5's settings on November 28: sounds and in-app news off, input-needed alerts on.
    state.mode = "off";
    state.inApp = false;
    state.inputAlerts = true;
    // M5's window, focused, viewing m1's coordinator; the thread belongs to m1.
    state.focused = true;
    state.primary = "env-m5";
    state.active = { environmentId: "env-1", threadId: "project-coordinator" };
    Object.assign(window, { desktopBridge: { showThreadNotification } });
  });

  it("keeps an m1 worker's question on M5's focused window with no timeout", async () => {
    await render();
    state.input = true;
    await render();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add).toHaveBeenLastCalledWith(expect.objectContaining({ timeout: 0 }));
    expect(showThreadNotification).not.toHaveBeenCalled();
    expect(state.sound).not.toHaveBeenCalled();
    // Ten seconds of focus pass, and the window takes focus again: the card stays.
    window.dispatchEvent(new Event("focus"));
    await render();
    expect(state.close).not.toHaveBeenCalled();
  });

  it("closes the card once the question is answered", async () => {
    await render();
    state.input = true;
    await render();
    state.input = false;
    await render();
    expect(state.close).toHaveBeenCalledWith("toast-1");
  });

  it("closes the card when the person opens that thread", async () => {
    await render();
    state.input = true;
    await render();
    expect(state.close).not.toHaveBeenCalled();
    state.active = { environmentId: "env-1", threadId: "thread-1" };
    await render();
    expect(state.close).toHaveBeenCalledWith("toast-1");
  });

  it("closes a nested subagent approval toast when its host thread opens", async () => {
    state.subagent = true;
    state.creationSource = "mcp";
    state.approval = true;
    const host = {
      ...mockThreadShell(),
      id: "parent",
      lineage: { rootThreadId: "parent", parentThreadId: null, relationshipToParent: null },
      pendingRuntimeRequest: null,
      status: "running",
    };
    state.extraThreads = [host];
    await render();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.close).not.toHaveBeenCalled();
    state.active = { environmentId: "env-1", threadId: "parent" };
    await render();
    expect(state.close).toHaveBeenCalledWith("toast-1");
  });

  it("keeps the usual 10 s for a finished thread", async () => {
    state.inApp = true;
    await render();
    await complete();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add.mock.calls[0]?.[0]).not.toHaveProperty("timeout");
  });
});

describe("an input-needed card says which thread asks what (1772)", () => {
  const relay = "Should [CPU check](studio://thread/t2) stop the **helper** process?";

  beforeEach(() => {
    state.inputAlerts = true;
    state.idle = true;
  });

  const description = () => {
    const shown = state.add.mock.calls.at(-1)?.[0] as { description: unknown } | undefined;
    return JSON.stringify(shown?.description);
  };

  it("names the project and quotes the report's open Blockers", async () => {
    await render();
    state.blocker = relay;
    await render();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(description()).toContain("Persi · Fix the login form");
    expect(description()).toContain("Should CPU check stop the helper process?");
  });

  it("leaves the project out while its page is on screen", async () => {
    state.active = { projectKey: "persi" } as never;
    state.groups = [
      { projectKey: "persi", memberProjects: [{ environmentId: "env-1", id: "project-1" }] },
    ];
    await render();
    state.blocker = relay;
    await render();
    expect(description()).toContain('"Fix the login form"');
    expect(description()).not.toContain("Persi ·");
  });

  it("closes the card once the next report says Blockers: none", async () => {
    await render();
    state.blocker = relay;
    await render();
    expect(state.close).not.toHaveBeenCalled();
    state.blocker = null;
    await render();
    expect(state.close).toHaveBeenCalledWith("toast-1");
  });
});

// 1936: a toast says where it comes from and stays off the subagent on screen.
describe("toasts for a subagent and other threads (1936)", () => {
  const description = () => {
    const shown = state.add.mock.calls.at(-1)?.[0] as { description: unknown } | undefined;
    return JSON.stringify(shown?.description);
  };

  const host = (overrides: Record<string, unknown> = {}) => ({
    ...mockThreadShell(),
    id: "parent",
    title: "Ship the release",
    lineage: { rootThreadId: "parent", parentThreadId: null, relationshipToParent: null },
    pendingRuntimeRequest: null,
    status: "running",
    ...overrides,
  });

  beforeEach(() => {
    state.inApp = false;
    state.inputAlerts = true;
    state.subagent = true;
    state.creationSource = "mcp";
  });

  it("raises no toast for a subagent whose peek is open", async () => {
    state.extraThreads = [host()];
    state.active = { environmentId: "env-1", threadId: "parent" };
    await act(() =>
      setOpenSubagentPeek({
        environmentId: "env-1",
        hostThreadId: "parent",
        subagentThreadId: "thread-1",
      }),
    );
    await render();
    state.approval = true;
    await render();
    expect(state.add).not.toHaveBeenCalled();
  });

  it("names a subagent's host while the host is on screen", async () => {
    state.extraThreads = [host()];
    state.active = { environmentId: "env-1", threadId: "parent" };
    await render();
    state.approval = true;
    await render();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(description()).toContain("Subagent of Ship the release: Fix the login form");
  });

  it("withdraws the subagent's toast when its peek opens", async () => {
    state.extraThreads = [host()];
    state.active = { environmentId: "env-1", threadId: "parent" };
    await render();
    state.approval = true;
    await render();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.close).not.toHaveBeenCalled();
    await act(() =>
      setOpenSubagentPeek({
        environmentId: "env-1",
        hostThreadId: "parent",
        subagentThreadId: "thread-1",
      }),
    );
    await render();
    expect(state.close).toHaveBeenCalledWith("toast-1");
  });

  it("marks a toast from a thread that is not on screen", async () => {
    state.subagent = false;
    state.creationSource = "web";
    await render();
    state.input = true;
    await render();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(description()).toContain("Another thread: Persi · Fix the login form");
  });

  it("keeps the parent's toast when its subagent asks for access", async () => {
    let next = 0;
    state.add.mockImplementation(() => `toast-${++next}`);
    state.extraThreads = [
      host({
        pendingRuntimeRequest: {
          id: "request-parent",
          kind: "user_input",
          createdAt: DateTime.makeUnsafe(state.requestTime),
        },
      }),
    ];
    await render();
    state.approval = true;
    await render();
    expect(state.add).toHaveBeenCalledTimes(2);
    expect(state.close).not.toHaveBeenCalled();
  });
});
