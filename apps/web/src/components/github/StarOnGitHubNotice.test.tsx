// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  // What this window knows, and what every window's saves left in the store.
  dismissed: false,
  stored: false,
  read: vi.fn<() => Promise<boolean>>(),
  listeners: new Set<() => void>(),
  openExternal: vi.fn(async () => undefined),
  update: vi.fn(),
}));
vi.mock("../../i18n", () => ({ useTx: () => (text: string) => text }));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({ shell: { openExternal: mocks.openExternal } }),
}));
vi.mock("../../hooks/useSettings", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useClientSettings: (select: (settings: { starOnGitHubDismissed: boolean }) => unknown) =>
      useSyncExternalStore(
        (listener) => {
          mocks.listeners.add(listener);
          return () => mocks.listeners.delete(listener);
        },
        () => select({ starOnGitHubDismissed: mocks.dismissed }),
      ),
    useUpdateClientSettings: () => mocks.update,
    readStoredClientSetting: mocks.read,
  };
});

import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { SPECWITHCODE_REPO_URL } from "./StarOnGitHub";
import {
  starNoticeApplies,
  useStarOnGitHubNotice,
  type StarNoticeInput,
} from "./StarOnGitHubNotice";

const base = {
  threadKey: "machine:thread-1",
  sending: false,
  covered: false,
  settingsReady: true,
  threadOpen: true,
  working: false,
  waitingForPerson: false,
  latestRun: { runId: "run-1", status: "completed" },
  latestRunSettled: true,
  runtime: { status: "ready", lastErrorClass: null },
  projection: {
    runs: [{ id: "run-1", userMessageId: "message-1" }],
    messages: [{ id: "message-1", createdBy: "user" }],
  },
  thread: { id: "thread-1", createdBy: "user", pendingBackgroundTasks: [] },
  project: { workspaceRoot: "/work/app", workspaceSettings: { kind: "code" } },
};
const input = (change: Record<string, unknown> = {}) =>
  ({ ...base, ...change }) as unknown as StarNoticeInput;
const withThread = (change: Record<string, unknown>) =>
  input({ thread: { ...base.thread, ...change } });
const withProject = (change: Record<string, unknown>) =>
  input({ project: { ...base.project, workspaceSettings: { kind: "code", ...change } } });
const withMessage = (change: Record<string, unknown>) =>
  input({
    projection: { ...base.projection, messages: [{ ...base.projection.messages[0], ...change }] },
  });

describe("starNoticeApplies", () => {
  it("applies after a finished task the person asked for", () => {
    expect(starNoticeApplies(input())).toBe(true);
  });

  it.each([
    ["settings are still loading", input({ settingsReady: false })],
    ["the view only shows the thread or still loads it", input({ threadOpen: false })],
    ["nothing has run yet", input({ latestRun: null })],
    ["a run is active", input({ working: true })],
    ["the run has not settled", input({ latestRunSettled: false })],
    ["an approval, question or plan waits", input({ waitingForPerson: true })],
    ["the report names a blocker", withThread({ reportedBlocker: "Which option?" })],
    ["background work goes on", withThread({ pendingBackgroundTasks: [{ kind: "command" }] })],
    ["the session failed", input({ runtime: { status: "failed" } })],
    ["a usage limit", input({ runtime: { status: "ready", lastErrorClass: "usage_limit" } })],
    ["the project's coordinator", withProject({ coordinatorThreadId: "thread-1" })],
    ["a coordinator by its id", withThread({ id: "project-coordinator:project-1" })],
    ["the personal assistant", withProject({ kind: "personal" })],
    ["an automated project", withProject({ origin: "automated" })],
    ["a thread an agent started", withThread({ createdBy: "agent" })],
    ["a subagent", withThread({ lineage: { relationshipToParent: "subagent" } })],
    ["a message from an agent", withMessage({ createdBy: "agent" })],
    ["a routine", withMessage({ scheduledTaskId: "routine-1" })],
    ["a run whose first message is not loaded", withMessage({ id: "other" })],
  ])("stays away: %s", (_reason, refused) => {
    expect(starNoticeApplies(refused)).toBe(false);
  });

  it.each(["failed"])("stays away after a run that is %s", (status) => {
    expect(starNoticeApplies(input({ latestRun: { runId: "run-1", status } }))).toBe(false);
  });
});

describe("useStarOnGitHubNotice", () => {
  let container: HTMLDivElement;
  let root: Root;
  let shown: ComposerBannerStackItem[] = [];
  /** Every render's notices, to catch one that flashes away. */
  let history: number[] = [];
  let onScreen: boolean;
  let focused: boolean;
  let visibility: DocumentVisibilityState;

  function Probe({
    items = NONE,
    change,
  }: {
    readonly items?: ComposerBannerStackItem[];
    readonly change?: Record<string, unknown>;
  }) {
    shown = useStarOnGitHubNotice(items, input(change));
    history.push(shown.length);
    return (
      <>
        {shown.map((item) => (
          <div key={item.id}>{item.actions}</div>
        ))}
      </>
    );
  }
  const NONE: ComposerBannerStackItem[] = [];
  const render = (change?: Record<string, unknown>, items?: ComposerBannerStackItem[]) =>
    act(async () => {
      root.render(<Probe {...(change ? { change } : {})} {...(items ? { items } : {})} />);
    });
  const click = (name: string) =>
    act(async () =>
      [...container.querySelectorAll("button")].find((each) => each.textContent === name)!.click(),
    );
  const reload = async () => {
    await act(async () => root.unmount());
    mocks.dismissed = mocks.stored;
    root = createRoot(container);
    await render();
  };
  const isShown = () => shown.some((item) => item.id === "star-on-github");

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.dismissed = false;
    mocks.stored = false;
    mocks.read.mockReset().mockImplementation(async () => mocks.stored);
    mocks.openExternal.mockClear();
    mocks.update.mockReset();
    mocks.update.mockImplementation(async (patch: { starOnGitHubDismissed: boolean }) => {
      mocks.dismissed = patch.starOnGitHubDismissed;
      mocks.stored = patch.starOnGitHubDismissed;
      for (const listener of mocks.listeners) listener();
    });
    onScreen = true;
    focused = true;
    visibility = "visible";
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly report: (entries: unknown[]) => void) {}
        observe() {
          queueMicrotask(() => this.report([{ isIntersecting: onScreen }]));
        }
        disconnect() {}
      },
    );
    shown = [];
    history = [];
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens the repository and hides for good on Star on GitHub", async () => {
    await render();
    await click("Star on GitHub");
    expect(mocks.openExternal).toHaveBeenCalledWith(SPECWITHCODE_REPO_URL);
    expect(mocks.stored).toBe(true);
    expect(isShown()).toBe(false);
  });

  it("only hides for good on Not now", async () => {
    await render();
    await click("Not now");
    expect(mocks.openExternal).not.toHaveBeenCalled();
    expect(mocks.stored).toBe(true);
    expect(isShown()).toBe(false);
  });

  async function focusWithPendingRead() {
    let resolve!: (answered: boolean) => void;
    const pending = new Promise<boolean>((finish) => {
      resolve = finish;
    });
    mocks.read.mockReturnValueOnce(pending);
    focused = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(mocks.read.mock.results.at(-1)?.value).toBe(pending);
    return { resolve };
  }

  async function pendingVisibilityRead() {
    focused = false;
    await render();
    expect(isShown()).toBe(true);
    return focusWithPendingRead();
  }

  it("ignores a stale visibility read after Not now", async () => {
    const pending = await pendingVisibilityRead();
    await click("Not now");
    expect(isShown()).toBe(false);
    await act(async () => pending.resolve(false));
    expect(isShown()).toBe(false);
    expect(mocks.stored).toBe(true);
  });

  it("does not count a stale impression when the run changes", async () => {
    const pending = await pendingVisibilityRead();
    await render({ latestRun: { runId: "run-2", status: "running" } });
    await act(async () => pending.resolve(false));
    expect(mocks.stored).toBe(false);
  });

  it("lets a newer focus check see a dismissal from another window", async () => {
    const first = await pendingVisibilityRead();
    const second = await focusWithPendingRead();
    await act(async () => first.resolve(false));
    await act(async () => second.resolve(true));
    expect(isShown()).toBe(false);
  });

  it("ignores a late store answer after leaving the view", async () => {
    const pending = await pendingVisibilityRead();
    await act(async () => root.render(null));
    await act(async () => pending.resolve(true));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("hides for good on dismiss", async () => {
    await render();
    await act(async () => shown[0]!.onDismiss!());
    expect(mocks.stored).toBe(true);
    expect(isShown()).toBe(false);
  });

  it("stays where it first showed, without flashing away when it is saved as seen", async () => {
    await render();
    expect(mocks.stored).toBe(true);
    expect(isShown()).toBe(true);
    await render();
    expect(isShown()).toBe(true);
    expect(history.slice(history.indexOf(1))).not.toContain(0);
  });

  it("ends with the next message, and stays away after that run", async () => {
    await render();
    await render({ sending: true, working: true });
    expect(isShown()).toBe(false);
    await render({
      latestRun: { runId: "run-2", status: "completed" },
      projection: {
        runs: [{ id: "run-2", userMessageId: "message-2" }],
        messages: [{ id: "message-2", createdBy: "user" }],
      },
    });
    expect(isShown()).toBe(false);
  });

  it("ends with the next message even when sending fails", async () => {
    await render();
    await render({ sending: true, working: true });
    await render();
    expect(isShown()).toBe(false);
  });

  it("ends when another thread opens in the same view, and stays away on return", async () => {
    await render();
    await render({ threadKey: "machine:thread-2" });
    expect(isShown()).toBe(false);
    await render();
    expect(isShown()).toBe(false);
  });

  async function openBeside() {
    const beside = createRoot(document.createElement("div"));
    function Beside() {
      useStarOnGitHubNotice(NONE, input({ threadKey: "machine:thread-2" }));
      return null;
    }
    await act(async () => beside.render(<Beside />));
    return beside;
  }

  it("ends when another thread opens beside it", async () => {
    await render();
    const beside = await openBeside();
    expect(isShown()).toBe(false);
    await act(async () => beside.unmount());
  });

  it("rechecks an unseen notice on focus after a sibling pane opens", async () => {
    const pending = await pendingVisibilityRead();
    const beside = await openBeside();
    try {
      await act(async () => pending.resolve(false));
      expect(mocks.stored).toBe(false);
      mocks.stored = true;
      await act(async () => window.dispatchEvent(new Event("focus")));
      expect(isShown()).toBe(false);
    } finally {
      await act(async () => beside.unmount());
    }
  });

  it("stays away after a reload", async () => {
    await render();
    expect(isShown()).toBe(true);
    await reload();
    expect(isShown()).toBe(false);
  });

  it.each([
    ["another window has the focus", () => (focused = false)],
    ["the tab is hidden", () => (visibility = "hidden")],
    ["it is scrolled or folded out of sight", () => (onScreen = false)],
  ])("does not count while %s", async (_reason, hideIt) => {
    hideIt();
    await render();
    expect(mocks.stored).toBe(false);
    await reload();
    expect(isShown()).toBe(true);
  });

  it("does not count while something covers the thread", async () => {
    await render({ covered: true });
    expect(mocks.stored).toBe(false);
    await render();
    expect(mocks.stored).toBe(true);
  });

  it("counts once the person comes back to the window", async () => {
    focused = false;
    await render();
    focused = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(mocks.stored).toBe(true);
    expect(isShown()).toBe(true);
  });

  it("never shows in a tab with an older copy once another one saved it", async () => {
    mocks.stored = true;
    await render();
    expect(history).not.toContain(1);
    expect(mocks.dismissed).toBe(true);
  });

  it("leaves a background tab when another one was answered meanwhile", async () => {
    focused = false;
    await render();
    expect(isShown()).toBe(true);
    mocks.stored = true;
    focused = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(isShown()).toBe(false);
  });

  it("stays hidden once answered here or on the first-run screen", async () => {
    mocks.dismissed = true;
    await render();
    expect(history).not.toContain(1);
  });

  it("gives way to every other notice, and is not counted then", async () => {
    const other: ComposerBannerStackItem = {
      id: "other",
      variant: "info",
      icon: null,
      title: "Other",
    };
    await render(undefined, [other]);
    expect(shown).toEqual([other]);
    expect(mocks.stored).toBe(false);
  });
});
