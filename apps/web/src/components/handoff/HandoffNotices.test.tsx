import * as Option from "effect/Option";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  focused: false,
  allowedHere: true,
  delivery: "post" as "post" | "badge" | "skip",
  read: (): Promise<unknown> => Promise.resolve(null),
  toasts: [] as unknown[],
  posts: [] as unknown[],
  notices: [] as unknown[],
}));

const thread = {
  id: "thread-1",
  projectId: "project-1",
  title: "Move the docs",
  lineage: { rootThreadId: "thread-1", parentThreadId: null, relationshipToParent: null },
  archivedAt: null,
  deletedAt: null,
};

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({ status: "live", snapshot: Option.some({ threads: [thread] }) }),
}));
vi.mock("./handoffNotice.logic", () => ({
  observeHandoffNotices: () => ({ seen: new Map(), notices: state.notices }),
}));
vi.mock("../../state/shell", () => ({ environmentShell: { stateValueAtom: () => "shell" } }));
vi.mock("../../hooks/useOpenChat", () => ({ useOpenChat: () => vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: Record<string, unknown>) => unknown) =>
    select({ notificationMode: "notifications", inAppNotificationsEnabled: true }),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "env-1", id: "project-1" }],
}));
vi.mock("../../state/environments", () => ({
  useEnvironmentIds: () => ["env-1"],
  usePrimaryEnvironmentId: () => "env-2",
  useUnreachableEnvironmentIds: () => new Set(),
}));
vi.mock("../../lib/backgroundActivityReporter", () => ({
  backgroundActivityClientId: () => "client-self",
}));
vi.mock("../../notificationConnection", () => ({
  notificationsConnected: () => true,
  useNotificationsConnected: () => true,
}));
vi.mock("../../notificationHistory", () => ({
  deliverNotificationOnce: async (_key: string, deliver: () => Promise<boolean>) => {
    await deliver();
  },
}));
vi.mock("../../notificationTarget", () => ({
  readNotificationTarget: () => state.read(),
  decideNotificationDelivery: () => state.delivery,
  ownerMachineReachable: () => true,
}));
vi.mock("../../notificationProjectScope", () => ({
  projectAlertsAllowedHere: () => state.allowedHere,
}));
vi.mock("../../studio/remoteWorkerLaunchers", () => ({
  currentRemoteWorkerLaunchers: () => new Map(),
}));
vi.mock("../../threadNotifications", () => ({
  hasDesktopNotifications: () => true,
  isNotificationOwner: () => true,
}));
vi.mock("../ui/toast", () => ({
  toastManager: {
    add: (toast: unknown) => {
      state.toasts.push(toast);
      return "toast-1";
    },
    close: () => undefined,
  },
}));

import { HandoffNotices } from "./HandoffNotices";

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  Object.assign(state, {
    focused: false,
    allowedHere: true,
    delivery: "post",
    read: () => Promise.resolve(null),
    toasts: [],
    posts: [],
    notices: [
      { thread, notice: { identity: "handoff-1", title: "Handed off", body: "Continues on M4" } },
    ],
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("document", {
    visibilityState: "visible",
    hasFocus: () => state.focused,
  });
  vi.stubGlobal("window", {
    focus: () => undefined,
    desktopBridge: {
      showThreadNotification: async (input: unknown) => {
        state.posts.push(input);
        return true;
      },
    },
  });
});

afterEach(async () => {
  await act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => {
    renderer = create(<HandoffNotices environmentId={"env-1" as never} />);
  });
}

describe("handoff notices on this device (1701)", () => {
  it.each([true, false])("delivers by default with focus=%s", async (focused) => {
    state.focused = focused;
    await render();
    expect(focused ? state.toasts : state.posts).toHaveLength(1);
  });

  it.each([true, false])(
    "stays quiet for a project this device takes no alerts from, focus=%s",
    async (focused) => {
      state.focused = focused;
      state.allowedHere = false;
      await render();
      expect(state.toasts).toHaveLength(0);
      expect(state.posts).toHaveLength(0);
    },
  );

  it("reads the device's choice again after the serving machine answers", async () => {
    let answer: (value: unknown) => void = () => undefined;
    state.read = () => new Promise((resolve) => (answer = resolve));
    await render();
    state.allowedHere = false;
    await act(async () => answer(null));
    expect(state.posts).toHaveLength(0);
  });
});
