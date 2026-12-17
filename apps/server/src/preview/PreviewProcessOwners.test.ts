import { describe, expect, it } from "vite-plus/test";

import {
  PreviewProcessRegistry,
  type PreviewBrowserSource,
  type PreviewTabSource,
} from "./PreviewProcessOwners.ts";

interface FakeBrowser {
  readonly name: string;
}

const fakeTab = (
  browser: FakeBrowser,
  threadId: string,
  tabId: string,
  options: {
    readonly agentId?: string | null;
    readonly fail?: boolean;
    readonly desktop?: boolean;
    readonly createdAt?: number;
  } = {},
) => {
  const sent: Array<string> = [];
  const tab: PreviewTabSource<FakeBrowser> = {
    threadId,
    tabId,
    cdp: {
      send: async (method) => {
        if (options.fail) throw new Error("Target closed");
        sent.push(method);
      },
    },
    page: { url: () => `http://localhost/${tabId}`, context: () => ({ browser: () => browser }) },
    createdAt: options.createdAt ?? 1000,
    usedAt: 1000,
    viewers: { size: 0 },
    control: { agentId: options.agentId === undefined ? "agent-1" : options.agentId },
    desktop: options.desktop ? {} : null,
  };
  return { tab, sent };
};

const registry = (
  tabs: Array<PreviewTabSource<FakeBrowser>>,
  browsers: Array<PreviewBrowserSource<FakeBrowser>>,
  rootPids: Map<FakeBrowser, number> = new Map(),
) => {
  const pidReads: Array<string> = [];
  const owners = new PreviewProcessRegistry<FakeBrowser>({
    tabs: () => tabs,
    browsers: () => browsers,
    rootPidOf: async (browser) => {
      pidReads.push(browser.name);
      return rootPids.get(browser);
    },
  });
  return { owners, pidReads };
};

describe("PreviewProcessOwners", () => {
  it("AC-04: gives a browser to its only thread in full, shares none across threads, and gives an empty one to the app", async () => {
    const single = { name: "profile" };
    const shared = { name: "shared" };
    const idle = { name: "idle" };
    const tabs = [
      fakeTab(single, "thread-a", "tab-1").tab,
      fakeTab(single, "thread-a", "tab-2").tab,
      fakeTab(shared, "thread-b", "tab-3").tab,
      fakeTab(shared, "thread-c", "tab-4").tab,
      // The desktop renders this one in the app window, not in a preview browser.
      fakeTab(single, "thread-d", "tab-5", { desktop: true }).tab,
    ];
    const { owners, pidReads } = registry(
      tabs,
      [{ browser: single, userDataDir: "/profiles/work" }, { browser: shared }, { browser: idle }],
      new Map([
        [single, 101],
        [shared, 202],
        [idle, 303],
      ]),
    );

    const roots = await owners.previewRoots();
    expect(
      roots.map(({ rootPid, userDataDir, owner, shares }) => ({
        rootPid,
        userDataDir,
        owner,
        shares,
      })),
    ).toEqual([
      {
        rootPid: 101,
        userDataDir: "/profiles/work",
        owner: { _tag: "thread", threadId: "thread-a" },
        shares: [{ threadId: "thread-a", share: 1 }],
      },
      {
        rootPid: 202,
        userDataDir: undefined,
        owner: { _tag: "shared", threadIds: ["thread-b", "thread-c"] },
        shares: [],
      },
      { rootPid: 303, userDataDir: undefined, owner: { _tag: "persi" }, shares: [] },
    ]);
    expect(roots[0]?.tabs.map((tab) => tab.tabId)).toEqual(["tab-1", "tab-2"]);

    // The root pid is read once per launch, not on every sample.
    await owners.previewRoots();
    expect(pidReads).toEqual(["profile", "shared", "idle"]);
  });

  it("AC-15: pauses through the debugger, reports the tab paused, and resumes it", async () => {
    const browser = { name: "shared" };
    const { tab, sent } = fakeTab(browser, "thread-a", "tab-1");
    const other = fakeTab(browser, "thread-a", "tab-2");
    const { owners } = registry([tab, other.tab], [{ browser }]);

    await expect(owners.pause("thread-a", "tab-1")).resolves.toEqual({ tabIds: ["tab-1"] });
    expect(sent).toEqual(["Debugger.enable", "Debugger.pause"]);
    expect(other.sent).toEqual([]);
    const paused = await owners.previewRoots();
    expect(paused[0]?.tabs.map((entry) => [entry.tabId, entry.paused])).toEqual([
      ["tab-1", true],
      ["tab-2", false],
    ]);

    await expect(owners.resume("thread-a")).resolves.toEqual({ tabIds: ["tab-1"] });
    expect(sent).toEqual([
      "Debugger.enable",
      "Debugger.pause",
      "Debugger.resume",
      "Debugger.disable",
    ]);
    expect(owners.isPaused(tab)).toBe(false);
  });

  it("AC-15: an agent action resumes only the tab it acts on before running", async () => {
    const browser = { name: "shared" };
    const older = fakeTab(browser, "thread-a", "tab-1", { agentId: "agent-1", createdAt: 1 });
    const newest = fakeTab(browser, "thread-a", "tab-2", { agentId: "agent-1", createdAt: 2 });
    const theirs = fakeTab(browser, "thread-a", "tab-3", { agentId: "agent-2", createdAt: 3 });
    const { owners } = registry([older.tab, newest.tab, theirs.tab], [{ browser }]);
    await owners.pause("thread-a");

    // No tab named: the request acts on that agent session's newest tab.
    await owners.resumeForAgent({ threadId: "thread-a", agentSessionId: "agent-1" });
    expect(owners.isPaused(newest.tab)).toBe(false);
    expect(newest.sent.slice(-2)).toEqual(["Debugger.resume", "Debugger.disable"]);
    expect(owners.isPaused(older.tab)).toBe(true);
    expect(owners.isPaused(theirs.tab)).toBe(true);

    // A named tab of another agent session is refused by the request, so it stays paused.
    await owners.resumeForAgent({
      threadId: "thread-a",
      agentSessionId: "agent-1",
      tabId: "tab-3",
    });
    expect(owners.isPaused(theirs.tab)).toBe(true);
    await owners.resumeForAgent({
      threadId: "thread-a",
      agentSessionId: "agent-1",
      tabId: "tab-1",
    });
    expect(owners.isPaused(older.tab)).toBe(false);
  });

  it("AC-15: a closed tab leaves nothing paused, and a tab reopened with its id starts running", async () => {
    const browser = { name: "shared" };
    const first = fakeTab(browser, "thread-a", "tab-1");
    const tabs = [first.tab];
    const { owners } = registry(tabs, [{ browser }]);
    await owners.pause("thread-a", "tab-1");

    owners.forget(first.tab);
    const reopened = fakeTab(browser, "thread-a", "tab-1");
    tabs.splice(0, 1, reopened.tab);

    expect(owners.isPaused(reopened.tab)).toBe(false);
    expect((await owners.previewRoots())[0]?.tabs[0]?.paused).toBe(false);
  });

  it("AC-15: a tab whose session is gone is not recorded as paused", async () => {
    const browser = { name: "shared" };
    const { tab } = fakeTab(browser, "thread-a", "tab-1", { fail: true });
    const { owners } = registry([tab], [{ browser }]);

    await expect(owners.pause("thread-a")).resolves.toEqual({ tabIds: [] });
    expect(owners.isPaused(tab)).toBe(false);
  });
});
