import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import { EnvironmentId } from "@specweave-studio/contracts";

type Access = "granted" | "denied" | "signed-out" | "unknown";
interface FakeMachine {
  environmentId: EnvironmentId;
  label: string;
  entry: { thisMachine: boolean };
  connection: { phase: EnvironmentConnectionPhase; error: string | null };
  serverConfig: { scratchWorkspaceRoot?: string } | null;
}

const fixture = vi.hoisted(() => ({
  machines: [] as FakeMachine[],
  access: new Map<string, Access>(),
  awaitScope: vi.fn(),
  openScratch: vi.fn(),
  newThread: vi.fn(),
  toast: vi.fn(),
  router: { state: { location: { href: "/" } } },
}));

// The hook runs outside React here; everything it reads from the app is the fixture.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useCallback: <T>(callback: T) => callback,
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => fixture.router }));
vi.mock("../state/environments", () => ({
  useEnvironments: () => ({ environments: fixture.machines }),
  readEnvironments: () => fixture.machines,
}));
vi.mock("../state/session", () => ({
  readEnvironmentScope: (id: string) => fixture.access.get(id) === "granted",
  readEnvironmentScopeAccess: (id: string) => fixture.access.get(id) ?? "unknown",
  awaitEnvironmentScope: fixture.awaitScope,
}));
vi.mock("../connection/desktopLocal", () => ({
  isThisMachineTarget: (entry: { thisMachine: boolean } | undefined) => entry?.thisMachine === true,
}));
vi.mock("../studio/machineNickname", () => ({
  machineNickname: (_id: string, label: string) => label,
}));
vi.mock("../state/projects", () => ({ projectEnvironment: { openScratch: "open-scratch" } }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => fixture.openScratch }));
vi.mock("./useHandleNewThread", () => ({ useNewThreadHandler: () => fixture.newThread }));
vi.mock("../components/ui/toast", () => ({
  toastManager: { add: fixture.toast },
  stackedThreadToast: (value: unknown) => value,
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: (failure: { error: unknown }) => failure.error,
}));

import { NEW_CHAT_WAIT_MS, useScratchProject } from "./useScratchProject";

const here = EnvironmentId.make("this-machine");
const worker = EnvironmentId.make("worker");

function fakeMachine(overrides: Partial<FakeMachine> = {}): FakeMachine {
  return {
    environmentId: here,
    label: "Laptop",
    entry: { thisMachine: true },
    connection: { phase: "connected", error: null },
    serverConfig: { scratchWorkspaceRoot: "/data/scratch" },
    ...overrides,
  };
}
const setPhase = (machine: FakeMachine, phase: EnvironmentConnectionPhase) => {
  // The app replaces the list when a machine changes; the hook must read the new one.
  fixture.machines = fixture.machines.map((entry) =>
    entry === machine ? { ...entry, connection: { phase, error: null } } : entry,
  );
};
const toasts = () => fixture.toast.mock.calls.map(([toast]) => toast as { title: string });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  fixture.router.state.location = { href: "/" };
  fixture.access = new Map([[here, "granted"]]);
  fixture.machines = [fakeMachine()];
  fixture.awaitScope.mockResolvedValue(false);
  fixture.openScratch.mockImplementation(async ({ environmentId }) => ({
    _tag: "Success",
    value: { environmentId, id: "scratch-project" },
  }));
  fixture.newThread.mockResolvedValue({ draftId: "draft-1" });
});
afterEach(() => vi.useRealTimers());

describe("New chat", () => {
  it("starts at once on a connected machine that offers a chat folder", async () => {
    await expect(useScratchProject().startNewChat(here)).resolves.toEqual({ draftId: "draft-1" });
    expect(fixture.openScratch).toHaveBeenCalledExactlyOnceWith({
      environmentId: here,
      input: {},
    });
    expect(fixture.awaitScope).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("loads a permission record that is not in memory instead of reading it as a refusal", async () => {
    // Dropped after five idle minutes, or never fetched since the app started.
    fixture.access = new Map();
    fixture.awaitScope.mockResolvedValue(true);
    await expect(useScratchProject().startNewChat(here)).resolves.toEqual({ draftId: "draft-1" });
    expect(fixture.awaitScope).toHaveBeenCalledExactlyOnceWith(here, "orchestration:operate");
    expect(fixture.openScratch).toHaveBeenCalledTimes(1);
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("asks for the permission once and then says the machine did not confirm it", async () => {
    fixture.machines = [
      fakeMachine({ environmentId: worker, label: "Worker", entry: { thisMachine: false } }),
    ];
    fixture.access = new Map();
    await expect(useScratchProject().startNewChat(worker)).resolves.toBeNull();
    expect(fixture.awaitScope).toHaveBeenCalledTimes(1);
    expect(fixture.openScratch).not.toHaveBeenCalled();
    expect(toasts()).toEqual([
      expect.objectContaining({
        type: "error",
        title: "Worker did not confirm this window's access",
      }),
    ]);
  });

  it("says this machine is busy when its service does not answer in time", async () => {
    fixture.machines = [
      fakeMachine({ connection: { phase: "reconnecting", error: "socket closed" } }),
      // Another machine is connected and could start a chat: it is never picked silently.
      fakeMachine({ environmentId: worker, label: "Worker", entry: { thisMachine: false } }),
    ];
    fixture.access.set(worker, "granted");
    const pending = useScratchProject().startNewChat(here);
    await vi.advanceTimersByTimeAsync(NEW_CHAT_WAIT_MS - 500);
    expect(fixture.toast).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toBeNull();
    expect(fixture.openScratch).not.toHaveBeenCalled();
    expect(toasts()).toEqual([
      {
        type: "error",
        title: "SpecWithCode on this machine is busy",
        description: "The new chat was not started. Try again once it catches up.",
      },
    ]);
  });

  it("starts the chat when the machine connects during the wait", async () => {
    const machine = fakeMachine({ connection: { phase: "connecting", error: null } });
    fixture.machines = [machine];
    const pending = useScratchProject().startNewChat(here);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fixture.openScratch).not.toHaveBeenCalled();
    setPhase(machine, "connected");
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toEqual({ draftId: "draft-1" });
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("starts nothing and says nothing when the person leaves the page during the wait", async () => {
    const machine = fakeMachine({ connection: { phase: "reconnecting", error: null } });
    fixture.machines = [machine];
    const pending = useScratchProject().startNewChat(here);
    await vi.advanceTimersByTimeAsync(500);
    fixture.router.state.location = { href: "/settings" };
    setPhase(machine, "connected");
    await vi.advanceTimersByTimeAsync(NEW_CHAT_WAIT_MS);
    await expect(pending).resolves.toBeNull();
    expect(fixture.openScratch).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("lets a second press replace the first, so one chat opens", async () => {
    const machine = fakeMachine({ connection: { phase: "connecting", error: null } });
    fixture.machines = [machine];
    const { startNewChat } = useScratchProject();
    const first = startNewChat(here);
    await vi.advanceTimersByTimeAsync(300);
    const second = startNewChat(here);
    setPhase(machine, "connected");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual({ draftId: "draft-1" });
    expect(fixture.openScratch).toHaveBeenCalledTimes(1);
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("keeps the first press's clock when the control is pressed again and again", async () => {
    fixture.machines = [fakeMachine({ connection: { phase: "reconnecting", error: null } })];
    const { startNewChat } = useScratchProject();
    const presses = [startNewChat(here)];
    for (let press = 0; press < 3; press += 1) {
      await vi.advanceTimersByTimeAsync(1_800);
      presses.push(startNewChat(here));
    }
    // 5.4 s after the first press: the reason is due at 6 s, not 6 s after the last press.
    expect(fixture.toast).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(Promise.all(presses)).resolves.toEqual([null, null, null, null]);
    expect(toasts().map((toast) => toast.title)).toEqual(["SpecWithCode on this machine is busy"]);
    // The next press starts a wait of its own.
    const again = startNewChat(here);
    await vi.advanceTimersByTimeAsync(NEW_CHAT_WAIT_MS - 500);
    expect(fixture.toast).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(again).resolves.toBeNull();
    expect(fixture.toast).toHaveBeenCalledTimes(2);
  });

  it("gives a later press its own wait after another way of starting a chat replaced the first", async () => {
    const machine = fakeMachine({ connection: { phase: "reconnecting", error: null } });
    fixture.machines = [machine];
    fixture.openScratch.mockResolvedValue({
      _tag: "Failure",
      error: new Error("The chat folder is read-only."),
    });
    const { startNewChat, startScratchThread } = useScratchProject();
    const first = startNewChat(here);
    await vi.advanceTimersByTimeAsync(1_000);
    // The command palette's "start without a project", say: it fails and the page stays.
    await expect(startScratchThread(here)).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    await expect(first).resolves.toBeNull();
    fixture.toast.mockClear();
    // Much later, on the same page: the first press's clock must be gone.
    await vi.advanceTimersByTimeAsync(60_000);
    const later = startNewChat(here);
    await vi.advanceTimersByTimeAsync(NEW_CHAT_WAIT_MS - 500);
    expect(fixture.toast).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(later).resolves.toBeNull();
    expect(toasts().map((toast) => toast.title)).toEqual(["SpecWithCode on this machine is busy"]);
  });

  it("never waits longer than the one wait, even when the permission is asked for late", async () => {
    const machine = fakeMachine({ connection: { phase: "connecting", error: null } });
    fixture.machines = [machine];
    fixture.access = new Map();
    // The machine connects late and then never answers the permission request.
    fixture.awaitScope.mockReturnValue(new Promise(() => {}));
    const pending = useScratchProject().startNewChat(here);
    await vi.advanceTimersByTimeAsync(5_500);
    setPhase(machine, "connected");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toBeNull();
    expect(fixture.awaitScope).toHaveBeenCalledTimes(1);
    expect(toasts().map((toast) => toast.title)).toEqual(["SpecWithCode on this machine is busy"]);
  });

  it("with no current machine, asks every connected machine at once and does not wait for one that is connecting", async () => {
    const third = EnvironmentId.make("third");
    fixture.machines = [
      fakeMachine({
        environmentId: third,
        label: "Third",
        entry: { thisMachine: false },
        connection: { phase: "connecting", error: null },
      }),
      // Never answers: it must not hold up the machine listed after it.
      fakeMachine({ environmentId: here, label: "Silent", entry: { thisMachine: false } }),
      fakeMachine({ environmentId: worker, label: "Worker", entry: { thisMachine: false } }),
    ];
    fixture.access = new Map();
    fixture.awaitScope.mockImplementation((id: string) =>
      id === worker ? Promise.resolve(true) : new Promise(() => {}),
    );
    const pending = useScratchProject().startNewChat(null);
    await vi.advanceTimersByTimeAsync(NEW_CHAT_WAIT_MS + 100);
    await expect(pending).resolves.toEqual({ draftId: "draft-1" });
    expect(fixture.awaitScope.mock.calls.map(([id]) => id)).toEqual([here, worker]);
    expect(fixture.openScratch).toHaveBeenCalledExactlyOnceWith({
      environmentId: worker,
      input: {},
    });
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("starts nothing when the person leaves and comes back to the same address during the wait", async () => {
    const machine = fakeMachine({ connection: { phase: "reconnecting", error: null } });
    fixture.machines = [machine];
    const pending = useScratchProject().startNewChat(here);
    await vi.advanceTimersByTimeAsync(500);
    // Away and back: a new location with the same address.
    fixture.router.state.location = { href: "/" };
    setPhase(machine, "connected");
    await vi.advanceTimersByTimeAsync(NEW_CHAT_WAIT_MS);
    await expect(pending).resolves.toBeNull();
    expect(fixture.openScratch).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("says nothing about a request the person left before the machine failed it", async () => {
    let fail: (value: unknown) => void = () => {};
    fixture.openScratch.mockReturnValue(new Promise((resolve) => (fail = resolve)));
    const pending = useScratchProject().startNewChat(here);
    await vi.advanceTimersByTimeAsync(100);
    fixture.router.state.location = { href: "/settings" };
    fail({ _tag: "Failure", error: new Error("SocketReadError: An error occurred during Read") });
    await expect(pending).resolves.toBeNull();
    expect(fixture.toast).not.toHaveBeenCalled();
  });

  it("shows one reason when the control was pressed twice and the machine fails both requests", async () => {
    const answers: Array<(value: unknown) => void> = [];
    fixture.openScratch.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { startNewChat } = useScratchProject();
    const first = startNewChat(here);
    await vi.advanceTimersByTimeAsync(100);
    const second = startNewChat(here);
    await vi.advanceTimersByTimeAsync(100);
    for (const answer of answers)
      answer({
        _tag: "Failure",
        error: new Error("SocketReadError: An error occurred during Read"),
      });
    await expect(Promise.all([first, second])).resolves.toEqual([null, null]);
    expect(toasts().map((toast) => toast.title)).toEqual(["SpecWithCode on this machine is busy"]);
  });

  it("says nothing when a replaced request fails after its chat folder was opened", async () => {
    const drafts: Array<(error: Error) => void> = [];
    fixture.newThread.mockImplementation(
      () => new Promise((_resolve, reject) => drafts.push(reject)),
    );
    const { startNewChat } = useScratchProject();
    const first = startNewChat(here);
    await vi.advanceTimersByTimeAsync(100);
    const second = startNewChat(here);
    await vi.advanceTimersByTimeAsync(100);
    expect(drafts).toHaveLength(2);
    for (const fail of drafts) fail(new Error("SocketReadError: An error occurred during Read"));
    await expect(Promise.all([first, second])).resolves.toEqual([null, null]);
    expect(toasts().map((toast) => toast.title)).toEqual(["SpecWithCode on this machine is busy"]);
  });

  it("reads a request the machine never answered as the machine being busy", async () => {
    // The socket still read as connected when the chat was asked for, then dropped.
    fixture.openScratch.mockResolvedValue({
      _tag: "Failure",
      error: new Error("SocketReadError: An error occurred during Read"),
    });
    await expect(useScratchProject().startNewChat(here)).resolves.toBeNull();
    expect(toasts()).toEqual([
      {
        type: "error",
        title: "SpecWithCode on this machine is busy",
        description: "The new chat was not started. Try again once it catches up.",
      },
    ]);
  });

  it("shows a real failure's own message under a title that blames no project", async () => {
    fixture.openScratch.mockResolvedValue({
      _tag: "Failure",
      error: new Error("The chat folder is read-only."),
    });
    await expect(useScratchProject().startNewChat(here)).resolves.toBeNull();
    expect(toasts()).toEqual([
      {
        type: "error",
        title: "Could not start a chat",
        description: "The chat folder is read-only.",
      },
    ]);
  });

  it("keeps a machine switch's own title when that machine does not answer", async () => {
    fixture.machines = [
      fakeMachine({ environmentId: worker, label: "Worker", entry: { thisMachine: false } }),
    ];
    fixture.openScratch.mockResolvedValue({
      _tag: "Failure",
      error: new Error("Worker stopped responding."),
    });
    await expect(
      useScratchProject().openScratchProject(worker, "Could not switch machine"),
    ).resolves.toBeNull();
    expect(toasts()).toEqual([
      {
        type: "error",
        title: "Could not switch machine",
        description: "Worker did not answer. Try again once it is back.",
      },
    ]);
  });
});
