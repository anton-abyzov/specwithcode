// @effect-diagnostics globalTimers:off -- Poll TCC only while the native permission helper is open.
import * as Electron from "electron";
import { createDesktopBrowserWindow } from "../electron/DesktopOffscreen.ts";
import { MAC_PERMISSION_HELPER_CHANNEL } from "../ipc/channels.ts";

import {
  settingsHelperBounds,
  watchMacSettingsWindow,
  type SettingsWindow,
} from "./MacSettingsWindow.ts";

import {
  MAC_PERMISSION_ACCEPTS_DRAG,
  MAC_PERMISSION_TITLES,
  type MacPermission,
} from "./MacPermission.ts";

/** What the helper offers to drag: the app itself, or the agents' launchd executable. */
export interface MacPermissionDragItem {
  readonly path: string;
  readonly name: string;
}

/** How long the card confirms a grant before setup returns. */
const GRANTED_MS = 1_200;
// The page has no script. Both states are drawn and this rule swaps them.
const GRANTED_CSS = "#panel > :not(#done) { display: none } #done { display: flex }";

const permissionGranted = (permission: MacPermission) => {
  if (permission === "screen-recording")
    return Electron.systemPreferences.getMediaAccessStatus("screen") === "granted";
  if (permission === "accessibility")
    return Electron.systemPreferences.isTrustedAccessibilityClient(false);
  return false;
};

/** Resolve the outer app bundle, never the executable or the ASAR inside it. */
export function macAppBundlePath(executable: string): string | undefined {
  return /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable)?.[1];
}

/**
 * The name System Settings lists the running app under: its bundle's file name.
 * An app updated in place may still sit at SpecWithCode.app until it renames itself.
 */
export function macAppBundleName(bundlePath: string): string {
  return bundlePath.slice(bundlePath.lastIndexOf("/") + 1).replace(/\.app$/u, "") || "Persi";
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });

export function helperHtml(permission: MacPermission, icon: string, itemName = "Persi") {
  const title = MAC_PERMISSION_TITLES[permission];
  const name = escapeHtml(itemName);
  const body = MAC_PERMISSION_ACCEPTS_DRAG[permission]
    ? `<header><span aria-hidden="true">↑</span> Drag ${name} into the list above</header>
<button id="app" draggable="true" aria-label="Drag ${name} to System Settings, or click to reveal in Finder"><img src="${escapeHtml(icon)}" alt="" draggable="false">${name}<small>Drag to allow</small></button>`
    : `<header>Turn on ${name} in the list above</header>
<p id="hint">It appears there after macOS asks once. Turn its switch on, then come back.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Set up ${title}</title><style>
:root { color-scheme: light dark; --base: #fff; --row: #e7e7e7; --text: #292929; --line: #e3e3e3; }
@media (prefers-color-scheme: dark) { :root { --base: #242424; --row: #383838; --text: #f5f5f5; --line: #484848; } }
* { box-sizing: border-box; }
html { background: transparent; }
body { margin: 0; background: transparent; color: var(--text); font: 15px/22px -apple-system, BlinkMacSystemFont, sans-serif; user-select: none; }
#panel { position: relative; margin: 2px; padding: 20px; height: 136px; border: 1px solid var(--line); border-radius: 24px; background: var(--base); }
header { display:flex; align-items:center; gap:8px; font-weight: 600; white-space: nowrap; }
header span { color: #8871f3; font-size: 24px; }
small { margin-left:auto; font-weight:500; font-size:13px; opacity:.75; }
@media(prefers-reduced-motion:no-preference) {
  header span { animation: lift 1.5s ease-in-out 3; }
  @keyframes lift { 50% { transform:translateY(-4px) } }
  #app { transition: transform .16s; }
  #app:hover { transform:translateY(-2px) }
}
button { font: inherit; color: inherit; }
button:focus-visible { outline: 2px solid #007aff; outline-offset: 3px; }
#close { position: absolute; right: 8px; top: 6px; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: var(--base); font-size: 18px; cursor: pointer; opacity: 0; }
#panel:hover #close, #close:focus-visible { opacity: 1; }
#app { display: flex; align-items: center; gap: 12px; width: 100%; height: 52px; margin-top: 20px; padding: 8px 12px; border: 0; border-radius: 10px; background: var(--row); cursor: grab; text-align: left; font-size: 16px; font-weight: 600; }
#app:active { cursor: grabbing; }
img { width: 32px; height: 32px; pointer-events: none; }
#hint { margin: 16px 0 0; font-size: 14px; opacity: .8; }
#done { display: none; align-items: center; gap: 14px; height: 100%; font-size: 16px; font-weight: 600; }
#done b { display: grid; place-items: center; width: 24px; height: 24px; margin-left: auto; border-radius: 50%; background: #25a55f; color: #fff; font-size: 15px; }
@media(prefers-reduced-motion:no-preference) {
  #done b { animation: allowed .35s cubic-bezier(.2,1.5,.4,1); }
  @keyframes allowed { from { transform: scale(0) } }
}
</style></head><body><main id="panel">
<button id="close" aria-label="Close permission helper">×</button>
${body}
<div id="done" role="status"><img src="${escapeHtml(icon)}" alt="">${name} is allowed<b aria-hidden="true">✓</b></div>
</main></body></html>`;
}

/** Owns one temporary panel and its IPC listener. Closing it releases all resources. */
export class MacPermissionHelper {
  private generation = 0;
  private window: Electron.BrowserWindow | undefined;

  close() {
    this.generation++;
    this.window?.destroy();
    this.window = undefined;
  }

  async show(
    permission: MacPermission,
    preload: string,
    owner: Electron.BrowserWindow | null,
    iconPaths: readonly string[],
    isGranted: () => boolean | Promise<boolean> = () => permissionGranted(permission),
    dragItem?: MacPermissionDragItem,
  ) {
    this.close();
    const generation = this.generation;
    const ready = await isGranted();
    if (generation !== this.generation || owner?.isDestroyed()) return;
    if (ready) {
      if (owner && !dragItem) {
        owner.show();
        owner.focus();
      }
      return;
    }
    const appBundle = macAppBundlePath(Electron.app.getPath("exe"));
    if (!appBundle) return;
    const bundle = dragItem?.path ?? appBundle;
    if (owner?.isDestroyed()) return;
    // Finder's bundle-icon lookup can return the generic app icon for mounted artifacts.
    // Use the same PNG that packaging uses to generate the app's macOS icon.
    const appIcon = iconPaths
      .map((iconPath) => Electron.nativeImage.createFromPath(iconPath))
      .find((image) => !image.isEmpty());
    if (!appIcon) throw new Error("The packaged Persi icon is missing.");
    // A bare executable shows Finder's own icon for it, so the row matches System Settings.
    const itemIcon =
      dragItem === undefined
        ? undefined
        : await Electron.app.getFileIcon(dragItem.path, { size: "large" }).catch(() => undefined);
    const icon = (itemIcon && !itemIcon.isEmpty() ? itemIcon : appIcon).resize({
      width: 64,
      height: 64,
    });
    if (generation !== this.generation) return;
    const window = createDesktopBrowserWindow({
      width: 560,
      height: 140,
      show: false,
      frame: false,
      transparent: true,
      roundedCorners: false,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      title: `Set up ${MAC_PERMISSION_TITLES[permission]}`,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    this.window = window;
    const finish = () => {
      window.close();
      if (owner && !owner.isDestroyed()) {
        owner.show();
        owner.focus();
      }
    };
    let checking = false;
    let granted: NodeJS.Timeout | undefined;
    const confirmGrant = async () => {
      granted ??= setTimeout(() => {
        if (!window.isDestroyed()) finish();
      }, GRANTED_MS);
      // The timer alone brings setup back if the card cannot redraw.
      await window.webContents.insertCSS(GRANTED_CSS).catch(() => undefined);
    };
    const check = async () => {
      if (
        !trackingAvailable ||
        checking ||
        granted ||
        window.isDestroyed() ||
        generation !== this.generation
      )
        return;
      if (foundSettings && !settingsWindow?.frontmost && !window.isFocused()) return;
      checking = true;
      try {
        if ((await isGranted()) && generation === this.generation && !window.isDestroyed())
          await confirmGrant();
      } catch {
        // An unavailable probe is not evidence of a grant; the wizard can retry.
      } finally {
        checking = false;
      }
    };
    const onMessage = (event: Electron.IpcMainEvent, action: unknown) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        return;
      if (action === "drag") {
        try {
          window.webContents.startDrag({ file: bundle, icon });
          void check();
        } catch {
          Electron.shell.showItemInFolder(bundle);
        }
      } else if (action === "finder") {
        Electron.shell.showItemInFolder(bundle);
      } else if (action === "close") {
        finish();
      }
    };
    let settingsWindow: SettingsWindow = null;
    let foundSettings = false;
    let trackingAvailable = true;
    const syncPosition = () => {
      if (window.isDestroyed()) return;
      if (!trackingAvailable) {
        window.hide();
        return;
      }
      if (!settingsWindow && foundSettings) {
        finish();
        return;
      }
      if (!settingsWindow || (!settingsWindow.frontmost && !window.isFocused())) {
        window.hide();
        return;
      }
      const bounds = settingsHelperBounds(settingsWindow);
      const current = window.getBounds();
      if (
        current.x !== bounds.x ||
        current.y !== bounds.y ||
        current.width !== bounds.width ||
        current.height !== bounds.height
      ) {
        window.setBounds(bounds, false);
      }
      if (!window.isVisible()) window.showInactive();
    };
    let stopTracking = () => {};
    window.on("blur", syncPosition);
    const onOwnerClosed = () => window.destroy();
    Electron.ipcMain.on(MAC_PERMISSION_HELPER_CHANNEL, onMessage);
    const timer = setInterval(check, 1_000);
    owner?.once("closed", onOwnerClosed);
    const onReturn = () => {
      if (!window.isDestroyed() && !window.isFocused()) window.close();
    };
    owner?.once("focus", onReturn);
    window.once("closed", () => {
      clearInterval(timer);
      clearTimeout(granted);
      stopTracking();
      Electron.ipcMain.removeListener(MAC_PERMISSION_HELPER_CHANNEL, onMessage);
      owner?.removeListener("closed", onOwnerClosed);
      owner?.removeListener("focus", onReturn);
      if (this.window === window) this.window = undefined;
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    try {
      await window.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(helperHtml(permission, icon.toDataURL(), dragItem?.name ?? macAppBundleName(appBundle)))}`,
      );
      if (!window.isDestroyed()) {
        stopTracking = watchMacSettingsWindow(
          (current) => {
            trackingAvailable = true;
            settingsWindow = current;
            if (current) foundSettings = true;
            syncPosition();
          },
          () => {
            trackingAvailable = false;
            syncPosition();
          },
        );
      }
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
  }
}
