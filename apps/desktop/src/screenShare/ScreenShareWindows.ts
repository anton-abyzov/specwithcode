// @effect-diagnostics globalTimers:off -- The banner readiness bound is a plain timer in the main process.
/**
 * The two windows the viewed machine shows for screen sharing (1490): the
 * prompt and the banner. Both belong to the main process: frameless, always
 * on top, on every desktop, with one small preload and no bridge to anything
 * else. An answer counts only when it comes from that window's own frame.
 *
 * A click here is not approval by itself: `ScreenShareSessions` asks the
 * system to authenticate a person before anything is allowed.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - one existence check of the app's own preload file.
import * as NodeFS from "node:fs";

import * as Electron from "electron";

import { createDesktopBrowserWindow } from "../electron/DesktopOffscreen.ts";
import { closeOnlyByOwner } from "../electron/ownerClosedWindows.ts";
import { SCREEN_SHARE_WINDOW_CHANNEL } from "../ipc/channels.ts";
import type { ScreenShareBannerView, ScreenSharePromptView } from "./screenShareSession.logic.ts";
import {
  bannerHtml,
  bannerPosition,
  parseWindowAction,
  promptHtml,
  promptSize,
  SCREEN_SHARE_BANNER_SIZE,
} from "./screenShareWindows.logic.ts";

export interface ScreenShareWindowHandlers {
  /** 1958: `unlock` is true only for Always allow with Can unlock ticked. */
  readonly answer: (sid: string, answer: "deny" | "once" | "always", unlock: boolean) => void;
  readonly stop: () => void;
  /** A banner went away without this code closing it. */
  readonly bannerLost: () => void;
}

/**
 * 1519 security review: how long a banner's page may take to say it is drawn with a working Stop.
 * Past it the banner counts as lost and the session ends; until then capture and control wait.
 */
export const BANNER_READY_MS = 5_000;

const dataUrl = (html: string) => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

const overEverything = (window: Electron.BrowserWindow) => {
  window.setAlwaysOnTop(true, "screen-saver");
  // Every desktop and over full-screen apps, without turning the app into an accessory.
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
};

export class ScreenShareWindows {
  private prompt: Electron.BrowserWindow | undefined;
  private banners: Array<Electron.BrowserWindow> = [];
  /** The banners being replaced: they stay up until every one in `banners` is ready. */
  private retiring: Array<Electron.BrowserWindow> = [];
  /** Banners whose own page said it is loaded with its Stop wired, and the wait for those that did not yet. */
  private readonly readiness = new Map<
    Electron.BrowserWindow,
    { ready: boolean; timer: ReturnType<typeof setTimeout> | undefined }
  >();
  private readyWaiters: Array<(ready: boolean) => void> = [];
  /** Which display each banner covers. */
  private readonly displayOf = new Map<Electron.BrowserWindow, number>();
  /** The session the banners up now belong to (its viewer and start); another's never retire into it. */
  private owner: string | undefined;
  /** The banner's page while banners are up, for a display that arrives later. */
  private bannerUrl: string | undefined;
  private readonly onMessage: (event: Electron.IpcMainEvent, message: unknown) => void;
  private readonly preload: string;
  private readonly handlers: ScreenShareWindowHandlers;

  constructor(preload: string, handlers: ScreenShareWindowHandlers) {
    this.preload = preload;
    this.handlers = handlers;
    this.onMessage = (event, message) => {
      const action = parseWindowAction(message);
      if (action === null) return;
      const from = (window: Electron.BrowserWindow | undefined) =>
        window !== undefined &&
        !window.isDestroyed() &&
        event.sender === window.webContents &&
        event.senderFrame === window.webContents.mainFrame;
      if (action.window === "prompt") {
        if (from(this.prompt))
          this.handlers.answer(action.sid, action.answer, action.unlock === true);
      } else if (action.action === "ready") {
        const window = this.banners.find(from);
        if (window !== undefined) this.markReady(window);
      } else if (this.banners.some(from) || this.retiring.some(from)) {
        this.handlers.stop();
      }
    };
    Electron.ipcMain.on(SCREEN_SHARE_WINDOW_CHANNEL, this.onMessage);
  }

  private webPreferences(): Electron.WebPreferences {
    return { preload: this.preload, sandbox: true, contextIsolation: true, nodeIntegration: false };
  }

  showPrompt(view: ScreenSharePromptView): void {
    let window = this.prompt;
    const size = promptSize(view.kind);
    if (window === undefined || window.isDestroyed()) {
      const area = Electron.screen.getPrimaryDisplay().workArea;
      window = createDesktopBrowserWindow({
        ...size,
        x: Math.round(area.x + (area.width - size.width) / 2),
        y: Math.round(area.y + area.height / 5),
        show: false,
        frame: false,
        transparent: true,
        backgroundColor: "#00000000",
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        title: "Screen sharing request",
        webPreferences: this.webPreferences(),
      });
      overEverything(window);
      // The code on it is for eyes at this machine: keep it out of screenshots and recordings.
      window.setContentProtection(true);
      const created = window;
      window.once("closed", () => {
        if (this.prompt === created) this.prompt = undefined;
      });
      this.prompt = window;
    } else {
      // 1958: one window shows both kinds, and the control prompt is taller.
      window.setSize(size.width, size.height);
    }
    const shown = window;
    void shown.loadURL(dataUrl(promptHtml(view))).then(
      () => {
        if (!shown.isDestroyed() && this.prompt === shown) shown.showInactive();
      },
      () => undefined,
    );
  }

  hidePrompt(): void {
    const window = this.prompt;
    this.prompt = undefined;
    if (window !== undefined && !window.isDestroyed()) window.destroy();
  }

  /** A display plugged in while the screen is viewed gets its banner too. */
  private readonly onDisplayAdded = (_event: unknown, display: Electron.Display): void => {
    const html = this.bannerUrl;
    if (html === undefined) return;
    try {
      this.addBanner(display, html);
    } catch {
      this.handlers.bannerLost();
    }
  };

  /**
   * One banner per display. False when none could be put up, or when the file
   * that carries its Stop button is missing: a banner that cannot stop is not one.
   */
  showBanner(view: ScreenShareBannerView): boolean {
    if (!NodeFS.existsSync(this.preload)) {
      this.hideBanner();
      return false;
    }
    // The banners up now stay until the new ones are ready (1519 security review): a change of
    // wording never leaves the screen without a working Stop. One that never got ready goes now,
    // and so does every banner of another session: they never stand in for this one's.
    const owner = `${view.shortId}:${view.startedAt}`;
    const same = this.owner === owner;
    this.owner = owner;
    const up = [...this.retiring, ...this.banners];
    this.retiring = same ? up.filter((window) => this.isReady(window)) : [];
    this.banners = [];
    this.destroy(up.filter((window) => !this.retiring.includes(window)));
    const html = dataUrl(bannerHtml(view));
    try {
      for (const display of Electron.screen.getAllDisplays()) this.addBanner(display, html);
    } catch {
      this.hideBanner();
      return false;
    }
    if (this.banners.length === 0 || !this.banners.every((window) => window.isVisible())) {
      this.hideBanner();
      return false;
    }
    this.bannerUrl = html;
    Electron.screen.removeListener("display-added", this.onDisplayAdded);
    Electron.screen.on("display-added", this.onDisplayAdded);
    return true;
  }

  /**
   * A banner is up whose page said it is ready: every current one, or, while they load, every
   * one they replace.
   */
  ready(): boolean {
    // Every display of the current set is covered: by its own ready banner, or, while that one
    // loads, by a ready one of this same session on that display. A display added since has none.
    return (
      this.banners.length > 0 &&
      this.banners.every(
        (window) =>
          this.isReady(window) ||
          this.retiring.some(
            (old) => this.isReady(old) && this.displayOf.get(old) === this.displayOf.get(window),
          ),
      )
    );
  }

  /** True once every banner last shown is ready; false when one is lost or they are taken down. */
  whenReady(): Promise<boolean> {
    if (this.banners.length === 0) return Promise.resolve(false);
    if (this.banners.every((window) => this.isReady(window))) return Promise.resolve(true);
    return new Promise((resolve) => this.readyWaiters.push(resolve));
  }

  private isReady(window: Electron.BrowserWindow): boolean {
    return this.readiness.get(window)?.ready === true && !window.isDestroyed();
  }

  private markReady(window: Electron.BrowserWindow): void {
    const state = this.readiness.get(window);
    if (state === undefined || state.ready) return;
    state.ready = true;
    clearTimeout(state.timer);
    if (!this.banners.every((each) => this.isReady(each))) return;
    // The new set is up and working: the one it replaces goes.
    const retiring = this.retiring;
    this.retiring = [];
    this.destroy(retiring);
    this.settleWaiters(true);
  }

  private settleWaiters(ready: boolean): void {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const waiter of waiters) waiter(ready);
  }

  /** Takes windows down that are no longer in any list, so their closing is not a lost banner. */
  private destroy(windows: ReadonlyArray<Electron.BrowserWindow>): void {
    for (const window of windows) {
      const state = this.readiness.get(window);
      if (state !== undefined) clearTimeout(state.timer);
      this.readiness.delete(window);
      this.displayOf.delete(window);
      if (!window.isDestroyed()) window.destroy();
    }
  }

  private addBanner(display: Electron.Display, html: string): void {
    const window = createDesktopBrowserWindow({
      ...SCREEN_SHARE_BANNER_SIZE,
      ...bannerPosition(display.workArea, SCREEN_SHARE_BANNER_SIZE),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      closable: false,
      focusable: false,
      skipTaskbar: true,
      title: "Screen sharing",
      webPreferences: this.webPreferences(),
    });
    overEverything(window);
    // The quit's `destroyAll` leaves it: `dispose` takes it down once control has ended.
    closeOnlyByOwner(window);
    this.banners.push(window);
    this.displayOf.set(window, display.id);
    const lost = () => {
      if (!this.banners.includes(window) && !this.retiring.includes(window)) return;
      this.settleWaiters(false);
      this.handlers.bannerLost();
    };
    // A page that never says it is ready is a banner that does not work.
    const timer = setTimeout(() => {
      if (!this.isReady(window)) lost();
    }, BANNER_READY_MS);
    this.readiness.set(window, { ready: false, timer });
    window.once("closed", lost);
    window.on("hide", lost);
    window.webContents.once("render-process-gone", lost);
    void window.loadURL(html).catch(lost);
    window.showInactive();
  }

  hideBanner(): void {
    this.bannerUrl = undefined;
    this.owner = undefined;
    Electron.screen.removeListener("display-added", this.onDisplayAdded);
    const windows = [...this.banners, ...this.retiring];
    // Emptied first, so their closing is not taken for a lost banner.
    this.banners = [];
    this.retiring = [];
    this.destroy(windows);
    this.settleWaiters(false);
  }

  dispose(): void {
    Electron.ipcMain.removeListener(SCREEN_SHARE_WINDOW_CHANNEL, this.onMessage);
    this.hidePrompt();
    this.hideBanner();
  }
}
