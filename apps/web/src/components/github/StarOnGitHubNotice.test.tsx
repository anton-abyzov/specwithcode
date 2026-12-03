// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  dismissed: false,
  openExternal: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
}));
vi.mock("../../i18n", () => ({ useTx: () => (text: string) => text }));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({ shell: { openExternal: mocks.openExternal } }),
}));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { starOnGitHubDismissed: boolean }) => unknown) =>
    select({ starOnGitHubDismissed: mocks.dismissed }),
  useUpdateClientSettings: () => mocks.update,
}));

import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { SPECWITHCODE_REPO_URL } from "./StarOnGitHub";
import {
  starNoticeApplies,
  useStarOnGitHubNotice,
  type StarNoticeInput,
} from "./StarOnGitHubNotice";

const base = {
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

  it.each(["failed", "interrupted", "cancelled", "rolled_back", "waiting", "queued"])(
    "stays away after a run that is %s",
    (status) => {
      expect(starNoticeApplies(input({ latestRun: { runId: "run-1", status } }))).toBe(false);
    },
  );
});

describe("useStarOnGitHubNotice", () => {
  let container: HTMLDivElement;
  let root: Root;
  let shown: ComposerBannerStackItem[] = [];

  function Probe({ items }: { readonly items: ComposerBannerStackItem[] }) {
    shown = useStarOnGitHubNotice(items, input());
    return <>{shown.map((item) => item.actions)}</>;
  }
  const render = (items: ComposerBannerStackItem[] = []) =>
    act(() => root.render(<Probe items={items} />));
  const click = (name: string) =>
    act(() =>
      [...container.querySelectorAll("button")].find((each) => each.textContent === name)!.click(),
    );

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.dismissed = false;
    mocks.openExternal.mockClear();
    mocks.update.mockClear();
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(() => act(() => root.unmount()));

  it("opens the repository and hides for good on Star on GitHub", () => {
    render();
    click("Star on GitHub");
    expect(mocks.openExternal).toHaveBeenCalledWith(SPECWITHCODE_REPO_URL);
    expect(mocks.update).toHaveBeenCalledWith({ starOnGitHubDismissed: true });
  });

  it("only hides for good on Not now and on dismiss", () => {
    render();
    click("Not now");
    shown[0]!.onDismiss!();
    expect(mocks.openExternal).not.toHaveBeenCalled();
    expect(mocks.update.mock.calls).toEqual([
      [{ starOnGitHubDismissed: true }],
      [{ starOnGitHubDismissed: true }],
    ]);
  });

  it("stays hidden once answered here or on the first-run screen", () => {
    mocks.dismissed = true;
    render();
    expect(shown).toEqual([]);
  });

  it("gives way to every other notice", () => {
    const other: ComposerBannerStackItem = {
      id: "other",
      variant: "info",
      icon: null,
      title: "Other",
    };
    render([other]);
    expect(shown).toEqual([other]);
  });
});
