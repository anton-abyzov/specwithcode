/**
 * Which preview browser processes belong to which threads, and Pause and Resume for a
 * preview tab (increment 1904, AC-04 and AC-15).
 *
 * A server preview browser is a child of the server, not of an agent, so only the tab
 * registry knows its threads. A browser whose tabs all belong to one thread belongs to that
 * thread in full, GPU process included. With tabs of several threads it is shared: on
 * December 17, 2026, per-tab `Performance.getMetrics` put 67% of a SwiftShader GPU
 * process on the WebGL tab, under the 80% the spec requires, so no per-thread split is made.
 *
 * Pause uses `Debugger.pause` on the tab's own CDP session. `Page.setWebLifecycleState`
 * "frozen" did not stop a requestAnimationFrame WebGL loop or a JavaScript timer in the
 * headless shell; `Debugger.pause` stopped both within 2 s and they ran again after
 * `Debugger.resume`. A paused page answers no script, so every agent or viewer action resumes
 * the tab before it runs. Paused state lives here only: a closed tab is forgotten, and a
 * detached CDP session resumes the page by itself.
 *
 * Nothing here runs on a timer. `previewRoots` reads state when its caller asks.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** The parts of a server tab this module reads. `ServerTab` satisfies it. */
export interface PreviewTabSource<B extends object = object> {
  readonly threadId: string;
  readonly tabId: string;
  readonly cdp: {
    send(
      method: "Debugger.enable" | "Debugger.pause" | "Debugger.resume" | "Debugger.disable",
    ): Promise<unknown>;
  };
  readonly page: {
    url(): string;
    context(): { browser(): B | null };
  };
  readonly createdAt: number;
  /** The agent's latest request on this tab. */
  readonly usedAt: number;
  readonly viewers: { readonly size: number };
  readonly control: { readonly agentId: string | null };
  /** Set when the desktop app renders the tab; such a tab is not in a preview browser. */
  readonly desktop: object | null;
}

/** A browser the server launched, with its profile folder when it has one. */
export interface PreviewBrowserSource<B extends object = object> {
  readonly browser: B;
  /** A persistent profile's `--user-data-dir`; the shared browser's is a temporary folder. */
  readonly userDataDir?: string;
}

export interface PreviewRootTab {
  readonly threadId: string;
  readonly tabId: string;
  readonly title: string;
  readonly url: string;
  readonly paused: boolean;
  readonly lastUsedAt: number;
  readonly hasViewer: boolean;
}

/**
 * Who a preview browser's processes belong to: one thread, several threads (shared, no
 * split), or the app when no tab is open.
 */
export type PreviewRootOwner =
  | { readonly _tag: "thread"; readonly threadId: string }
  | { readonly _tag: "shared"; readonly threadIds: ReadonlyArray<string> }
  | { readonly _tag: "persi" };

export interface PreviewRoot {
  /** The browser's own process; its children are the renderer, GPU and utility processes. */
  readonly rootPid?: number;
  readonly userDataDir?: string;
  readonly owner: PreviewRootOwner;
  readonly threadIds: ReadonlyArray<string>;
  /** Each thread's part of the shared processes. One thread gets 1; a shared browser has none. */
  readonly shares: ReadonlyArray<{ readonly threadId: string; readonly share: number }>;
  readonly tabs: ReadonlyArray<PreviewRootTab>;
}

export interface PreviewPauseResult {
  /** Tabs whose state changed. Empty when none matched or all were already in that state. */
  readonly tabIds: ReadonlyArray<string>;
}

/** Owner and shares from the tabs one browser holds. */
const previewRootOwner = (
  tabs: ReadonlyArray<{ readonly threadId: string }>,
): Pick<PreviewRoot, "owner" | "threadIds" | "shares"> => {
  const threadIds = [...new Set(tabs.map((tab) => tab.threadId))].toSorted();
  const [only] = threadIds;
  if (only === undefined) return { owner: { _tag: "persi" }, threadIds, shares: [] };
  if (threadIds.length === 1)
    return {
      owner: { _tag: "thread", threadId: only },
      threadIds,
      shares: [{ threadId: only, share: 1 }],
    };
  return { owner: { _tag: "shared", threadIds }, threadIds, shares: [] };
};

const tabKey = (tab: { readonly threadId: string; readonly tabId: string }) =>
  `${tab.threadId}\u0000${tab.tabId}`;

interface RegistryOptions<B extends object> {
  readonly tabs: () => Iterable<PreviewTabSource<B>>;
  readonly browsers: () => ReadonlyArray<PreviewBrowserSource<B>>;
  /** The browser's root pid, read once per launch. */
  readonly rootPidOf: (browser: B) => Promise<number | undefined>;
}

/** Owned by `ServerBrowser`, which feeds it its tabs and calls its hooks. */
export class PreviewProcessRegistry<B extends object = object> {
  private readonly options: RegistryOptions<B>;
  /** Paused tabs by key, holding the tab object so a reopened tab with the same id is not paused. */
  private readonly paused = new Map<string, PreviewTabSource<B>>();
  private readonly titles = new Map<
    string,
    { readonly tab: PreviewTabSource<B>; readonly title: string }
  >();
  private readonly rootPids = new WeakMap<B, Promise<number | undefined>>();

  constructor(options: RegistryOptions<B>) {
    this.options = options;
  }

  isPaused(tab: PreviewTabSource<B>) {
    return this.paused.get(tabKey(tab)) === tab;
  }

  /** The page title from its last load; a paused page cannot be asked for it. */
  noteTitle(tab: PreviewTabSource<B>, title: string) {
    this.titles.set(tabKey(tab), { tab, title });
  }

  /** Drops a closed tab's state. */
  forget(tab: PreviewTabSource<B>) {
    const key = tabKey(tab);
    if (this.paused.get(key) === tab) this.paused.delete(key);
    if (this.titles.get(key)?.tab === tab) this.titles.delete(key);
  }

  private matching(threadId: string, tabId: string | undefined) {
    return [...this.options.tabs()].filter(
      (tab) =>
        tab.threadId === threadId &&
        (tabId === undefined || tab.tabId === tabId) &&
        tab.desktop === null,
    );
  }

  /** Pauses a thread's preview tabs, or one of them. */
  async pause(threadId: string, tabId?: string): Promise<PreviewPauseResult> {
    const changed: Array<string> = [];
    for (const tab of this.matching(threadId, tabId)) {
      if (this.isPaused(tab)) continue;
      // Marked first, so an action arriving during the commands resumes it.
      this.paused.set(tabKey(tab), tab);
      try {
        await tab.cdp.send("Debugger.enable");
        await tab.cdp.send("Debugger.pause");
        // An action resumed it while the commands ran; let the page run again.
        if (!this.isPaused(tab)) {
          this.paused.set(tabKey(tab), tab);
          await this.resumeTab(tab);
          continue;
        }
        changed.push(tab.tabId);
      } catch {
        // A closing tab or a gone session leaves nothing paused.
        if (this.paused.get(tabKey(tab)) === tab) this.paused.delete(tabKey(tab));
      }
    }
    return { tabIds: changed };
  }

  /** Resumes a thread's paused preview tabs, or one of them. */
  async resume(threadId: string, tabId?: string): Promise<PreviewPauseResult> {
    const changed: Array<string> = [];
    for (const tab of this.matching(threadId, tabId)) {
      if (!this.isPaused(tab)) continue;
      await this.resumeTab(tab);
      changed.push(tab.tabId);
    }
    return { tabIds: changed };
  }

  /** Resumes one tab if paused. Nothing to wait for when it is not. */
  resumeTab(tab: PreviewTabSource<B>): Promise<void> {
    const key = tabKey(tab);
    if (this.paused.get(key) !== tab) return Promise.resolve();
    this.paused.delete(key);
    return tab.cdp
      .send("Debugger.resume")
      .catch(() => undefined)
      .then(() => tab.cdp.send("Debugger.disable"))
      .then(
        () => undefined,
        () => undefined,
      );
  }

  /**
   * Resumes the one tab an agent request acts on, before it runs: the tab it names, or that
   * agent session's newest tab on the thread, as the request itself resolves it. A paused page
   * would never answer. Other paused tabs stay paused.
   */
  resumeForAgent(request: {
    readonly threadId: string;
    readonly agentSessionId?: string | undefined;
    readonly tabId?: string | undefined;
  }): Promise<void> {
    if (this.paused.size === 0) return Promise.resolve();
    const own = [...this.options.tabs()].filter(
      (tab) =>
        tab.threadId === request.threadId &&
        tab.control.agentId === (request.agentSessionId ?? null) &&
        (request.tabId === undefined || tab.tabId === request.tabId),
    );
    const target =
      request.tabId === undefined
        ? own.toSorted((left, right) => right.createdAt - left.createdAt)[0]
        : own[0];
    return target === undefined ? Promise.resolve() : this.resumeTab(target);
  }

  private rootPid(browser: B) {
    const cached = this.rootPids.get(browser);
    if (cached) return cached;
    const pid = this.options.rootPidOf(browser).catch(() => undefined);
    this.rootPids.set(browser, pid);
    // Only a pid is kept; a failed read is tried again on the next sample.
    void pid.then((value) => {
      if (value === undefined && this.rootPids.get(browser) === pid) this.rootPids.delete(browser);
    });
    return pid;
  }

  /** Every preview browser the server launched, with its tabs and owner. Read on demand. */
  async previewRoots(): Promise<ReadonlyArray<PreviewRoot>> {
    const tabs = [...this.options.tabs()].filter((tab) => tab.desktop === null);
    return Promise.all(
      this.options.browsers().map(async ({ browser, userDataDir }) => {
        const own = tabs.filter((tab) => tab.page.context().browser() === browser);
        const rootPid = await this.rootPid(browser);
        return {
          ...(rootPid === undefined ? {} : { rootPid }),
          ...(userDataDir === undefined ? {} : { userDataDir }),
          ...previewRootOwner(own),
          tabs: own.map((tab) => {
            const url = tab.page.url();
            const title = this.titles.get(tabKey(tab));
            return {
              threadId: tab.threadId,
              tabId: tab.tabId,
              title: title?.tab === tab ? title.title : "",
              url: url === "about:blank" ? "" : url.slice(0, 2048),
              paused: this.isPaused(tab),
              lastUsedAt: tab.usedAt,
              hasViewer: tab.viewers.size > 0,
            };
          }),
        };
      }),
    );
  }
}

/**
 * Reads a Playwright browser's root pid from Chromium's process list. Works for the shared
 * browser and for persistent profile browsers alike.
 */
export const playwrightRootPid = async (browser: {
  newBrowserCDPSession(): Promise<{
    send(method: "SystemInfo.getProcessInfo"): Promise<{
      readonly processInfo: ReadonlyArray<{ readonly type: string; readonly id: number }>;
    }>;
    detach(): Promise<void>;
  }>;
}) => {
  const session = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    return processInfo.find((process) => process.type === "browser")?.id;
  } finally {
    await session.detach().catch(() => undefined);
  }
};

/** The preview browsers' owners and the tab Pause, for the machine resource leaderboard. */
export class PreviewProcessOwners extends Context.Service<
  PreviewProcessOwners,
  {
    readonly previewRoots: Effect.Effect<ReadonlyArray<PreviewRoot>>;
    readonly pause: (input: {
      readonly threadId: string;
      readonly tabId?: string;
    }) => Effect.Effect<PreviewPauseResult>;
    readonly resume: (input: {
      readonly threadId: string;
      readonly tabId?: string;
    }) => Effect.Effect<PreviewPauseResult>;
  }
>()("specweave-studio/preview/PreviewProcessOwners") {}

/** The service over a registry `ServerBrowser` owns. */
export const fromRegistry = <B extends object>(registry: PreviewProcessRegistry<B>) =>
  PreviewProcessOwners.of({
    previewRoots: Effect.promise(() => registry.previewRoots()),
    pause: (input) => Effect.promise(() => registry.pause(input.threadId, input.tabId)),
    resume: (input) => Effect.promise(() => registry.resume(input.threadId, input.tabId)),
  });
