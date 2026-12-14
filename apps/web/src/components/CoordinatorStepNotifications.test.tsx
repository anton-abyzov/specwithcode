import type { CoordinatorMessageView } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  second: [] as unknown[],
  reads: [] as Array<[string, readonly string[] | undefined]>,
  padding: 0,
  omitFirst: false,
  legacy: false,
  online: true,
  owner: true,
  connected: true,
  delivery: "post" as "post" | "badge" | "skip",
  focused: false,
  settings: {
    notificationMode: "desktop",
    inAppNotificationsEnabled: true,
    inputNeededAlertsEnabled: false,
  } as Record<string, unknown>,
  shown: [] as boolean[],
  toasts: [] as unknown[],
  sounds: 0,
  allowedHere: true,
  scopeChecks: [] as Array<[string, string]>,
  read: (): Promise<unknown> => Promise.resolve(null),
}));

vi.mock("../studio/useCoordinatorMessages", () => ({
  useCoordinatorMessages: (input: {
    enabled: boolean;
    projectId: string;
    otherStepProjectIds?: readonly string[];
    observeStepsFor?: string;
  }) => {
    if (input.enabled && !input.observeStepsFor)
      state.reads.push([input.projectId, input.otherStepProjectIds]);
    return {
      list:
        !input.enabled || (input.observeStepsFor && state.legacy)
          ? []
          : (input.observeStepsFor ?? input.projectId) === "p-2"
            ? state.second
            : state.list,
      needsIndividualReads: state.legacy,
    };
  },
}));
vi.mock("../state/entities", () => ({
  useProjects: () =>
    [
      ...Array.from({ length: state.padding }, (_, i) => ({
        id: `a-${i}`,
        environmentId: "env-local",
        title: "Padding",
        workspaceSettings: { logicalProject: { id: `pad-${i}` } },
      })),
      {
        id: "p-2",
        environmentId: "env-local",
        title: "Second",
        workspaceSettings: { logicalProject: { id: "second" }, coordinatorThreadId: "coord-2" },
      },
      {
        id: "elsewhere",
        environmentId: "env-peer",
        title: "Other",
        workspaceSettings: { logicalProject: { id: "lp" } },
      },
      {
        id: "p-1",
        environmentId: "env-local",
        title: "Umbrella",
        workspaceSettings: { logicalProject: { id: "lp" }, coordinatorThreadId: "coord-m4" },
      },
    ].filter((project) => !state.omitFirst || project.id !== "p-1"),
}));
vi.mock("../state/environments", () => ({
  useConnectedEnvironmentIds: () => (state.online ? ["env-local", "env-peer"] : ["env-peer"]),
  useEnvironmentIds: () => ["env-local", "env-peer"],
  usePrimaryEnvironmentId: () => "env-local",
  useUnreachableEnvironmentIds: () => [],
}));
vi.mock("../hooks/useOpenChat", () => ({ useOpenChat: () => vi.fn() }));
vi.mock("../hooks/useSettings", () => ({ getClientSettings: () => state.settings }));
vi.mock("../i18n", () => ({
  useTx: () => (text: string, values: Record<string, string>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? ""),
}));
vi.mock("../lib/backgroundActivityReporter", () => ({ backgroundActivityClientId: () => "c-1" }));
vi.mock("../notificationConnection", () => ({ notificationsConnected: () => state.connected }));
vi.mock("../notificationHistory", () => ({
  deliverNotificationOnce: async (_key: string, deliver: () => Promise<boolean>) => {
    await deliver();
  },
}));
vi.mock("../notificationProjectScope", () => ({
  projectAlertsAllowedHere: (environmentId: string, projectId: string) => {
    state.scopeChecks.push([environmentId, projectId]);
    return state.allowedHere;
  },
}));
vi.mock("../notificationTarget", () => ({
  readNotificationTarget: () => state.read(),
  decideNotificationDelivery: () => state.delivery,
  ownerMachineReachable: () => true,
}));
vi.mock("../studio/machineIdentity", () => ({
  useMachineIdentities: () => (environmentId: string) => ({ name: environmentId.slice(4) }),
}));
vi.mock("../threadNotifications", () => ({
  hasDesktopNotifications: (mode: string) => mode === "desktop",
  hasNotificationSound: () => true,
  isNotificationOwner: () => state.owner,
  playNotificationSound: () => {
    state.sounds += 1;
    return Promise.resolve();
  },
}));
vi.mock("./ui/toast", () => ({
  toastManager: {
    add: (toast: unknown) => {
      state.toasts.push(toast);
      return "toast-1";
    },
    close: () => undefined,
  },
}));

import { CoordinatorStepNotifications } from "./CoordinatorStepNotifications";

function step(over: Partial<CoordinatorMessageView> = {}): CoordinatorMessageView {
  return {
    id: `cm-${"a".repeat(40)}`,
    externalId: "ext-1",
    direction: "incoming",
    peerEnvironmentId: "env-peer",
    kind: "request",
    subject: "Sign in",
    text: "",
    userStep: { text: "sign in to GitHub", environmentId: "env-peer" },
    refs: [],
    count: 1,
    state: "delivered",
    receivedAt: Date.now(),
    updatedAt: Date.now(),
    ...over,
  } as CoordinatorMessageView;
}

let renderer: ReactTestRenderer | undefined;
async function render() {
  await act(async () => {
    renderer = create(<CoordinatorStepNotifications environmentId={"env-local" as never} />);
  });
}
async function rerender() {
  await act(async () => {
    renderer!.update(<CoordinatorStepNotifications environmentId={"env-local" as never} />);
  });
}

beforeEach(() => {
  Object.assign(state, {
    list: [],
    second: [],
    reads: [],
    padding: 0,
    omitFirst: false,
    legacy: false,
    online: true,
    owner: true,
    connected: true,
    delivery: "post",
    focused: false,
    shown: [],
    toasts: [],
    sounds: 0,
    allowedHere: true,
    scopeChecks: [],
    read: () => Promise.resolve(null),
  });
  state.settings = {
    notificationMode: "desktop",
    inAppNotificationsEnabled: true,
    inputNeededAlertsEnabled: false,
  };
  vi.stubGlobal("document", {
    visibilityState: "visible",
    hasFocus: () => state.focused,
  });
  vi.stubGlobal("window", {
    focus: () => undefined,
    desktopBridge: {
      showThreadNotification: async () => {
        const result = state.shown.shift() ?? true;
        return result;
      },
    },
  });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

describe("CoordinatorStepNotifications (1427 AC-19)", () => {
  it("delivers once when removing an earlier project moves a pending alert across slots", async () => {
    state.padding = 63;
    state.focused = true;
    state.second = [step()];
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const read = vi.fn(() => pending);
    state.read = read;
    await render();
    expect(state.reads).toHaveLength(2);
    expect(state.reads[1]).toEqual(["p-2", undefined]);
    expect(read).toHaveBeenCalledOnce();
    state.omitFirst = true;
    state.reads = [];
    await rerender();
    expect(state.reads).toHaveLength(1);
    expect(state.reads[0]?.[1]?.at(-1)).toBe("p-2");
    await act(async () => {
      finish();
      await pending;
    });
    expect(read).toHaveBeenCalledOnce();
    expect(state.toasts).toHaveLength(1);
    state.omitFirst = false;
    await rerender();
    expect(read).toHaveBeenCalledOnce();
  });

  it("keeps the pending delivery when the first project leaves the batch", async () => {
    state.focused = true;
    state.second = [step()];
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const read = vi.fn(() => pending);
    state.read = read;
    await render();
    state.omitFirst = true;
    state.reads = [];
    await rerender();
    expect(read).toHaveBeenCalledOnce();
    expect(state.reads).toEqual([["p-2", undefined]]);
    await act(async () => {
      finish();
      await pending;
    });
    expect(state.toasts).toHaveLength(1);
  });

  it("polls once for this machine, routes the second project's step and skips offline reads", async () => {
    state.second = [step()];
    await render();
    expect(state.reads).toEqual([["p-1", ["p-2"]]]);
    expect(state.scopeChecks).toEqual([["env-local", "p-2"]]);
    state.online = false;
    state.reads = [];
    await rerender();
    expect(state.reads).toHaveLength(0);
    state.online = true;
    state.legacy = true;
    await rerender();
    expect(state.reads).toEqual([
      ["p-1", ["p-2"]],
      ["p-2", undefined],
    ]);
    expect(state.scopeChecks).toHaveLength(1);
  });

  it("retries a step whose delivery failed on the next read, then raises it once", async () => {
    const bridge = vi.fn(async () => false);
    (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
      showThreadNotification: bridge,
    };
    state.list = [step()];
    await render();
    expect(bridge).toHaveBeenCalledTimes(1);
    bridge.mockResolvedValue(true);
    state.list = [step()];
    await rerender();
    expect(bridge).toHaveBeenCalledTimes(2);
    state.list = [step()];
    await rerender();
    expect(bridge).toHaveBeenCalledTimes(2);
  });

  it("retries a step held back while the window was not the notification owner", async () => {
    const bridge = vi.fn(async () => true);
    (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
      showThreadNotification: bridge,
    };
    state.owner = false;
    state.list = [step()];
    await render();
    expect(bridge).not.toHaveBeenCalled();
    state.owner = true;
    state.list = [step()];
    await rerender();
    expect(bridge).toHaveBeenCalledTimes(1);
  });

  it("shows a toast naming the machine in a focused window", async () => {
    state.focused = true;
    state.list = [step()];
    await render();
    expect(state.toasts).toHaveLength(1);
    expect(JSON.stringify(state.toasts[0])).toContain("On peer: sign in to GitHub");
    expect(state.sounds).toBe(1);
  });

  it("toasts without a sound in a focused window the serving machine did not pick", async () => {
    state.focused = true;
    state.delivery = "skip";
    state.list = [step()];
    await render();
    expect(state.toasts).toHaveLength(1);
    expect(state.sounds).toBe(0);
  });

  it("toasts in a focused window under default settings", async () => {
    state.focused = true;
    state.settings = {
      notificationMode: "off",
      inAppNotificationsEnabled: false,
      inputNeededAlertsEnabled: true,
    };
    state.list = [step()];
    await render();
    expect(state.toasts).toHaveLength(1);
  });

  it("treats toasts turned off in a focused window as handled, never retried", async () => {
    const bridge = vi.fn(async () => true);
    (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
      showThreadNotification: bridge,
    };
    state.focused = true;
    state.settings = {
      notificationMode: "sound",
      inAppNotificationsEnabled: false,
      inputNeededAlertsEnabled: false,
    };
    state.list = [step()];
    await render();
    expect(state.sounds).toBe(1);
    state.focused = false;
    state.list = [step()];
    await rerender();
    expect(state.toasts).toHaveLength(0);
    expect(bridge).not.toHaveBeenCalled();
  });

  it("lets 'Alert when input is needed' raise a step when desktop alerts are off", async () => {
    const bridge = vi.fn(async () => true);
    (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
      showThreadNotification: bridge,
    };
    state.settings = { notificationMode: "sound", inputNeededAlertsEnabled: true };
    state.list = [step()];
    await render();
    expect(bridge).toHaveBeenCalledTimes(1);
  });

  it("raises nothing for a message without a step", async () => {
    const bridge = vi.fn(async () => true);
    (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
      showThreadNotification: bridge,
    };
    state.list = [step({ userStep: undefined })];
    await render();
    expect(bridge).not.toHaveBeenCalled();
    expect(state.toasts).toHaveLength(0);
  });

  it.each([true, false])(
    "keeps a step quiet for a project this device takes no alerts from, focus=%s (1701)",
    async (focused) => {
      const bridge = vi.fn(async () => true);
      (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
        showThreadNotification: bridge,
      };
      state.focused = focused;
      state.allowedHere = false;
      state.list = [step()];
      await render();
      expect(state.scopeChecks).toEqual([["env-local", "p-1"]]);
      expect(state.toasts).toHaveLength(0);
      expect(state.sounds).toBe(0);
      expect(bridge).not.toHaveBeenCalled();
      // Deliberately skipped, like a project set to nothing: never replayed later.
      state.allowedHere = true;
      state.list = [step()];
      await rerender();
      expect(bridge).not.toHaveBeenCalled();
      expect(state.toasts).toHaveLength(0);
    },
  );

  it("reads the device's choice after the serving machine answers (1701)", async () => {
    const bridge = vi.fn(async () => true);
    (globalThis.window as { desktopBridge: unknown }).desktopBridge = {
      showThreadNotification: bridge,
    };
    let answer: (value: unknown) => void = () => undefined;
    state.read = () => new Promise((resolve) => (answer = resolve));
    state.list = [step()];
    await render();
    expect(state.scopeChecks).toEqual([]);
    state.allowedHere = false;
    await act(async () => answer(null));
    expect(bridge).not.toHaveBeenCalled();
    expect(state.sounds).toBe(0);
  });
});
