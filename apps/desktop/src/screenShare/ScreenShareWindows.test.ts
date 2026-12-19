// @effect-diagnostics nodeBuiltinImport:off -- A fake window is a plain event emitter.
/**
 * 1519 security review (major 3): a banner counts only once its own page said it is loaded with
 * its Stop wired, a replaced banner stays until its replacement is ready, and a page that never
 * says so is a lost banner.
 */
import * as NodeEvents from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  listeners: [] as Array<(event: unknown, message: unknown) => void>,
  windows: [] as Array<unknown>,
  displayAdded: null as ((event: unknown, display: unknown) => void) | null,
}));

vi.mock("node:fs", () => ({ existsSync: () => true }));
vi.mock("electron", () => ({
  ipcMain: {
    on: (_channel: string, listener: (event: unknown, message: unknown) => void) =>
      mocks.listeners.push(listener),
    removeListener: () => {},
  },
  screen: {
    getAllDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1512, height: 944 } }],
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1512, height: 944 } }),
    on: (_name: string, listener: (event: unknown, display: unknown) => void) => {
      mocks.displayAdded = listener;
    },
    removeListener: () => {},
  },
}));
vi.mock("../electron/DesktopOffscreen.ts", () => ({
  createDesktopBrowserWindow: (options: Record<string, unknown>) => {
    const window = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter &
      Record<string, unknown>;
    let visible = false;
    let destroyed = false;
    const contents = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter &
      Record<string, unknown>;
    contents.mainFrame = { name: "main" };
    contents.setWindowOpenHandler = () => {};
    Object.assign(window, {
      webContents: contents,
      setAlwaysOnTop: () => {},
      setVisibleOnAllWorkspaces: () => {},
      setContentProtection: () => {},
      loadURL: () => Promise.resolve(),
      sizes: [] as Array<[number, number]>,
      setSize(width: number, height: number) {
        (this.sizes as Array<[number, number]>).push([width, height]);
      },
      showInactive: () => {
        visible = true;
      },
      isVisible: () => visible,
      isDestroyed: () => destroyed,
      destroy: () => {
        destroyed = true;
        visible = false;
      },
    });
    window.options = options;
    mocks.windows.push(window);
    return window;
  },
}));

import { BANNER_READY_MS, ScreenShareWindows } from "./ScreenShareWindows.ts";
import {
  SCREEN_SHARE_CONTROL_PROMPT_SIZE,
  SCREEN_SHARE_PROMPT_SIZE,
} from "./screenShareWindows.logic.ts";

type FakeWindow = NodeEvents.EventEmitter & {
  webContents: { mainFrame: unknown };
  isDestroyed: () => boolean;
};

const view = { label: "Work laptop", shortId: "Q4MX", startedAt: 0 };
const say = (window: FakeWindow, action: "ready" | "stop", frame?: unknown) => {
  for (const listener of mocks.listeners)
    listener(
      { sender: window.webContents, senderFrame: frame ?? window.webContents.mainFrame },
      { window: "banner", action },
    );
};

describe("banner readiness", () => {
  let lost = 0;
  let stops = 0;
  let windows: ScreenShareWindows;
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.listeners.length = 0;
    mocks.windows.length = 0;
    lost = 0;
    stops = 0;
    windows = new ScreenShareWindows("/preload.js", {
      answer: () => {},
      stop: () => {
        stops += 1;
      },
      bannerLost: () => {
        lost += 1;
      },
    });
  });
  afterEach(() => {
    windows.dispose();
    vi.useRealTimers();
  });

  it("a visible banner is not ready until its own main frame says so", async () => {
    expect(windows.showBanner(view)).toBe(true);
    const banner = mocks.windows[0] as FakeWindow;
    expect(windows.ready()).toBe(false);
    let ready: boolean | undefined;
    void windows.whenReady().then((value) => {
      ready = value;
    });
    // A frame inside the page is not the page.
    say(banner, "ready", { name: "child" });
    await vi.advanceTimersByTimeAsync(0);
    expect(windows.ready()).toBe(false);
    expect(ready).toBeUndefined();
    say(banner, "ready");
    await vi.advanceTimersByTimeAsync(0);
    expect(windows.ready()).toBe(true);
    expect(ready).toBe(true);
  });

  it("a replaced banner stays up, and its Stop works, until its replacement is ready", async () => {
    windows.showBanner(view);
    const viewing = mocks.windows[0] as FakeWindow;
    say(viewing, "ready");
    expect(windows.showBanner({ ...view, controlling: true })).toBe(true);
    const controlling = mocks.windows[1] as FakeWindow;
    expect(viewing.isDestroyed()).toBe(false);
    // The old banner is still a working one; the new one is not yet.
    expect(windows.ready()).toBe(true);
    say(viewing, "stop");
    expect(stops).toBe(1);
    let ready: boolean | undefined;
    void windows.whenReady().then((value) => {
      ready = value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBeUndefined();
    say(controlling, "ready");
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(true);
    expect(viewing.isDestroyed()).toBe(true);
    expect(lost).toBe(0);
  });

  it("a page that never says it is ready is a lost banner", async () => {
    windows.showBanner(view);
    let ready: boolean | undefined;
    void windows.whenReady().then((value) => {
      ready = value;
    });
    await vi.advanceTimersByTimeAsync(BANNER_READY_MS - 1);
    expect(lost).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(lost).toBe(1);
    expect(ready).toBe(false);
    expect(windows.ready()).toBe(false);
  });

  it("taking the banner down settles a wait as not ready", async () => {
    windows.showBanner(view);
    const waiting = windows.whenReady();
    windows.hideBanner();
    await expect(waiting).resolves.toBe(false);
    expect(lost).toBe(0);
  });

  it("another session's banner never stands in while this one's loads (round 2)", () => {
    windows.showBanner(view);
    const first = mocks.windows[0] as FakeWindow;
    say(first, "ready");
    expect(windows.showBanner({ ...view, shortId: "Z9ZZ", startedAt: 1 })).toBe(true);
    expect(first.isDestroyed()).toBe(true);
    expect(windows.ready()).toBe(false);
  });

  it("a display added while a replacement loads is not covered by the old banner (round 2)", () => {
    windows.showBanner(view);
    say(mocks.windows[0] as FakeWindow, "ready");
    windows.showBanner({ ...view, controlling: true });
    // The same session's old banner covers its display meanwhile.
    expect(windows.ready()).toBe(true);
    mocks.displayAdded?.({}, { id: 2, workArea: { x: 1512, y: 0, width: 2560, height: 1440 } });
    expect(windows.ready()).toBe(false);
    say(mocks.windows[1] as FakeWindow, "ready");
    expect(windows.ready()).toBe(false);
    say(mocks.windows[2] as FakeWindow, "ready");
    expect(windows.ready()).toBe(true);
  });
});

describe("the prompt window (1958)", () => {
  const SID = "0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9";
  const prompt = {
    sid: SID,
    label: "Work laptop",
    shortId: "7F3A",
    stage: "ask" as const,
    expiresAt: 1,
  };
  type PromptWindow = FakeWindow & {
    options: { width: number; height: number };
    sizes: Array<[number, number]>;
  };
  let answers: Array<[string, string, boolean]>;
  let windows: ScreenShareWindows;
  beforeEach(() => {
    mocks.listeners.length = 0;
    mocks.windows.length = 0;
    answers = [];
    windows = new ScreenShareWindows("/preload.js", {
      answer: (sid, answer, unlock) => answers.push([sid, answer, unlock]),
      stop: () => {},
      bannerLost: () => {},
    });
  });
  afterEach(() => windows.dispose());

  const send = (window: FakeWindow, message: unknown, frame?: unknown) => {
    for (const listener of mocks.listeners)
      listener(
        { sender: window.webContents, senderFrame: frame ?? window.webContents.mainFrame },
        message,
      );
  };

  it("opens at the size of the kind it shows, and resizes when reused for the other kind", () => {
    windows.showPrompt({ ...prompt, kind: "control" });
    const window = mocks.windows[0] as PromptWindow;
    expect(window.options).toMatchObject(SCREEN_SHARE_CONTROL_PROMPT_SIZE);
    windows.showPrompt(prompt);
    expect(mocks.windows).toHaveLength(1);
    expect(window.sizes.at(-1)).toEqual([
      SCREEN_SHARE_PROMPT_SIZE.width,
      SCREEN_SHARE_PROMPT_SIZE.height,
    ]);
    windows.showPrompt({ ...prompt, kind: "control" });
    expect(window.sizes.at(-1)).toEqual([
      SCREEN_SHARE_CONTROL_PROMPT_SIZE.width,
      SCREEN_SHARE_CONTROL_PROMPT_SIZE.height,
    ]);
  });

  it("passes Can unlock on with Always allow only, and only from the prompt's own frame", () => {
    windows.showPrompt({ ...prompt, kind: "control" });
    const window = mocks.windows[0] as PromptWindow;
    send(window, { window: "prompt", sid: SID, answer: "always", unlock: true });
    send(window, { window: "prompt", sid: SID, answer: "always" });
    send(window, { window: "prompt", sid: SID, answer: "deny", unlock: true });
    send(window, { window: "prompt", sid: SID, answer: "always", unlock: true }, { name: "child" });
    expect(answers).toEqual([
      [SID, "always", true],
      [SID, "always", false],
      [SID, "deny", false],
    ]);
  });
});
