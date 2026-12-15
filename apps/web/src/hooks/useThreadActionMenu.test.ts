import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ContextMenuItem,
} from "@specweave-studio/contracts";
import { AsyncResult } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ThreadActionMenuId } from "../components/threadActionMenu.logic";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

const state = vi.hoisted(() => ({
  granted: new Set<string>(),
  missing: false,
  personal: false,
  continuePersonal: vi.fn((_ref: typeof target) => recordEffect("continue-personal")),
  pinnedAt: null as string | null,
  effects: [] as string[],
  completed: deferred<void>(),
  show: vi.fn<
    (
      items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
      position: { x: number; y: number },
    ) => Promise<ThreadActionMenuId | null>
  >(),
}));

function recordEffect(action: string) {
  state.effects.push(action);
  state.completed.resolve();
}

vi.mock("../components/chat/PersonalContinuationDialog", () => ({
  requestPersonalContinuation: state.continuePersonal,
}));
vi.mock("../components/CustomSnoozeDialog", () => ({ requestCustomSnooze: vi.fn() }));
vi.mock("../components/ThreadMoveDialog", () => ({ requestThreadMove: vi.fn() }));
vi.mock("../components/handoff/HandOffThreadDialog", () => ({
  requestHandOffThread: vi.fn(() => recordEffect("hand-off")),
  requestSwitchModel: vi.fn(() => recordEffect("switch-model")),
}));
vi.mock("../studio/handoffMode", () => ({
  readHandoffModeSnapshot: () => null,
  setThreadHandoffMode: vi.fn(),
  threadHandoffMenuState: () => undefined,
}));
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useMemo: (factory: () => unknown) => factory(),
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ navigate: async () => recordEffect("project-settings") }),
}));
vi.mock("../state/session", () => ({
  readEnvironmentScope: (environmentId: string, scope: string) =>
    scope === AuthOrchestrationOperateScope && state.granted.has(environmentId),
}));
vi.mock("../state/entities", () => ({
  readEnvironmentSupportsAutoSettleOptOut: () => true,
  readEnvironmentSupportsPinning: () => true,
  readEnvironmentSupportsProjectMove: () => true,
  readEnvironmentSupportsSettlement: () => true,
  readEnvironmentSupportsSnooze: () => true,
  readEnvironmentSupportsTitleRegeneration: () => true,
  readThreadShell: () =>
    state.missing
      ? null
      : {
          id: "thread",
          environmentId: "secondary",
          projectId: "project",
          title: "Thread",
          branch: "main",
          worktreePath: null,
          runtime: null,
          latestRun: null,
          pinnedAt: state.pinnedAt,
        },
  useProjects: () => [
    {
      id: "project",
      environmentId: "secondary",
      workspaceSettings: { kind: state.personal ? "personal" : "code" },
    },
  ],
  useServerConfigs: () => new Map(),
}));
vi.mock("../state/environments", () => ({ usePrimaryEnvironmentId: () => "primary" }));
vi.mock("../state/threads", () => ({ threadEnvironment: { updateMetadata: "metadata" } }));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: () => async () => {
    recordEffect("metadata");
    return AsyncResult.success(undefined);
  },
}));
vi.mock("../localApi", () => ({
  readLocalApi: () => ({
    contextMenu: { show: state.show, close: () => {} },
    dialogs: {
      confirm: async () => {
        recordEffect("confirm");
        return false;
      },
    },
  }),
}));
vi.mock("../logicalProject", () => ({
  deriveLogicalProjectKeyFromSettings: () => "project",
  derivePhysicalProjectKey: () => "project",
  selectProjectGroupingSettings: () => ({}),
}));
vi.mock("../sidebarProjectGrouping", () => ({
  buildPhysicalToLogicalProjectKeyMap: () => new Map(),
}));
vi.mock("../uiStateStore", () => ({
  useUiStateStore: (select: (store: unknown) => unknown) =>
    select({
      markThreadUnread: () => recordEffect("mark-unread"),
    }),
}));
vi.mock("../components/ui/toast", () => ({
  stackedThreadToast: (toast: unknown) => toast,
  toastManager: { add: () => state.completed.resolve() },
}));
vi.mock("../components/Sidebar.snooze", () => ({
  resolveSnoozePresets: () => [
    { id: "hour", label: "In 1 hour", whenLabel: "3 PM", snoozedUntil: "2099-01-01T00:00:00Z" },
  ],
  snoozeWakeDescription: () => "later",
}));
vi.mock("./useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ copyToClipboard: () => recordEffect("copy") }),
}));
vi.mock("./useStartAdversarialReview", () => ({
  useStartAdversarialReview: () => vi.fn(),
}));
vi.mock("./useHandleNewThread", () => ({
  useNewThreadHandler: () => async () => recordEffect("draft"),
}));
vi.mock("./useSettings", () => ({
  useClientSettings: (select: (settings: unknown) => unknown) =>
    select({
      confirmThreadDelete: true,
      confirmThreadArchive: true,
      timestampFormat: "12-hour",
    }),
}));
vi.mock("./useThreadActions", () => ({
  useThreadActions: () =>
    Object.fromEntries(
      [
        "markThreadUnread",
        "settleThread",
        "unsettleThread",
        "snoozeThread",
        "unsnoozeThread",
        "pinThread",
        "confirmAndUnpinThread",
        "archiveThread",
        "deleteThread",
      ].map((action) => [
        action,
        async () => {
          recordEffect(action === "markThreadUnread" ? "mark-unread" : action);
          return AsyncResult.success(undefined);
        },
      ]),
    ),
}));

import { useThreadActionMenu } from "./useThreadActionMenu";

const target = {
  environmentId: EnvironmentId.make("secondary"),
  threadId: ThreadId.make("thread"),
};
const position = { x: 10, y: 20 };
const createMenu = () =>
  useThreadActionMenu({
    threadRef: target,
    projectCwd: "/project",
    onStartRename: () => recordEffect("rename"),
  });

beforeEach(() => {
  state.granted = new Set(["primary"]);
  state.missing = false;
  state.personal = false;
  state.continuePersonal.mockClear();
  state.pinnedAt = null;
  state.effects = [];
  state.completed = deferred<void>();
  state.show.mockReset().mockResolvedValue(null);
});

describe("thread menu permissions", () => {
  it("disables mutations for a denied secondary environment", () => {
    createMenu().openMenu(position);
    const items = state.show.mock.calls[0]![0];
    expect(items.find((item) => item.id === "rename")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "delete")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "copy")?.disabled).not.toBe(true);
  });

  it("allows the target grant even when the primary environment is denied", () => {
    state.granted = new Set(["secondary"]);
    createMenu().openMenu(position);
    expect(state.show.mock.calls[0]![0].find((item) => item.id === "rename")?.disabled).not.toBe(
      true,
    );
  });

  it("refreshes availability when a retained menu opener gains permission", () => {
    const menu = createMenu();
    menu.openMenu(position);
    expect(state.show.mock.calls[0]![0].find((item) => item.id === "rename")?.disabled).toBe(true);
    state.granted.add("secondary");
    menu.openMenu(position);
    expect(state.show.mock.calls[1]![0].find((item) => item.id === "rename")?.disabled).not.toBe(
      true,
    );
  });

  it.each(["rename", "regenerate-title", "delete", "pin", "settle", "archive"] as const)(
    "%s rechecks after the native menu closes",
    async (action) => {
      state.granted.add("secondary");
      const choice = deferred<ThreadActionMenuId | null>();
      state.show.mockReturnValue(choice.promise);
      createMenu().openMenu(position);
      state.granted.delete("secondary");
      choice.resolve(action);
      await state.completed.promise;
      expect(state.effects).toEqual([]);
    },
  );

  it.each([
    ["new-thread-on-branch", "draft"],
    ["copy-thread-id", "copy"],
    ["mark-unread", "mark-unread"],
    ["project-settings", "project-settings"],
  ] as const)("keeps %s available without task permission", async (action, effect) => {
    state.show.mockResolvedValue(action);
    createMenu().openMenu(position);
    await state.completed.promise;
    expect(state.effects).toEqual([effect]);
  });
});

describe("thread menu machine moves", () => {
  it("opens Continue on… for the selected Persi topic on its own machine", async () => {
    state.personal = true;
    state.granted.add("secondary");
    state.show.mockResolvedValue("continue-personal");
    createMenu().openMenu(position);
    const actions = state.show.mock.calls[0]![0].map((item) => item.id);
    expect(actions).toContain("continue-personal");
    expect(actions).not.toContain("hand-off");
    await state.completed.promise;
    expect(state.continuePersonal).toHaveBeenCalledExactlyOnceWith(target);
    expect(state.effects).toEqual(["continue-personal"]);
  });

  it("rechecks access when the personal topic menu closes", async () => {
    state.personal = true;
    state.granted.add("secondary");
    const choice = deferred<ThreadActionMenuId | null>();
    state.show.mockReturnValue(choice.promise);
    createMenu().openMenu(position);
    state.granted.delete("secondary");
    choice.resolve("continue-personal");
    await state.completed.promise;
    expect(state.continuePersonal).not.toHaveBeenCalled();
    expect(state.effects).toEqual([]);
  });

  it.each([
    ["hand-off", "hand-off"],
    ["switch-model", "switch-model"],
  ] as const)("%s opens its dialog for the thread", async (action, effect) => {
    state.granted.add("secondary");
    state.show.mockResolvedValue(action);
    createMenu().openMenu(position);
    await state.completed.promise;
    expect(state.effects).toEqual([effect]);
  });

  it("does not open the model switch without task permission", async () => {
    const choice = deferred<ThreadActionMenuId | null>();
    state.show.mockReturnValue(choice.promise);
    createMenu().openMenu(position);
    choice.resolve("switch-model");
    await choice.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.effects).toEqual([]);
  });
});

describe("thread menu project window", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is not offered where the shell cannot open project windows", () => {
    createMenu().openMenu(position);
    expect(state.show.mock.calls[0]![0].map((item) => item.id)).not.toContain(
      "open-project-window",
    );
  });

  it("opens the thread's project in its own window without task permission", async () => {
    const open = vi.fn(async () => recordEffect("open-project-window"));
    vi.stubGlobal("window", { desktopBridge: { openProjectWindow: open } });
    state.show.mockResolvedValue("open-project-window");
    createMenu().openMenu(position);
    await state.completed.promise;
    const items = state.show.mock.calls[0]![0];
    const index = items.findIndex((item) => item.id === "open-project-window");
    expect(items[index]?.disabled).not.toBe(true);
    expect(items[index + 1]?.id).toBe("project-settings");
    expect(open).toHaveBeenCalledExactlyOnceWith({ projectKey: "project" });
    // The current window stays where it is.
    expect(state.effects).toEqual(["open-project-window"]);
  });
});

describe("a list row's menu", () => {
  const row = {
    environmentId: EnvironmentId.make("secondary"),
    threadId: ThreadId.make("thread"),
  };
  // The pane's one menu: bound to no thread, and with no title editor to rename in.
  const createListMenu = () =>
    useThreadActionMenu({ threadRef: null, projectCwd: "/project", onStartRename: () => {} });
  const shownIds = () => state.show.mock.calls[0]![0].map((item) => item.id);

  it("opens for the row's thread, at the pointer, without Rename", () => {
    expect(createListMenu().openMenuFor(row, position)).toBe(true);
    expect(state.show.mock.calls[0]![1]).toEqual(position);
    expect(shownIds()).toContain("pin");
    expect(shownIds()).not.toContain("rename");
  });

  it("offers Unpin on a pinned thread and unpins that thread", async () => {
    state.granted.add("secondary");
    state.pinnedAt = "2026-12-01T00:00:00Z";
    state.show.mockResolvedValue("unpin");
    createListMenu().openMenuFor(row, position);
    expect(shownIds()).toContain("unpin");
    expect(shownIds()).not.toContain("pin");
    await state.completed.promise;
    expect(state.effects).toEqual(["confirmAndUnpinThread"]);
  });

  it("opens nothing for a thread the live list does not hold", () => {
    state.missing = true;
    expect(createListMenu().openMenuFor(row, position)).toBe(false);
    expect(state.show).not.toHaveBeenCalled();
  });

  it("lets a row unpin only where the thread's own machine grants changes", () => {
    expect(createListMenu().canUnpin(row)).toBe(false);
    state.granted.add("secondary");
    expect(createListMenu().canUnpin(row)).toBe(true);
  });

  it("opens nothing from the heading's opener while it is bound to no thread", () => {
    createListMenu().openMenu(position);
    expect(state.show).not.toHaveBeenCalled();
  });
});
