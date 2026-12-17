import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as Electron from "electron";
import {
  MacPermissionHelper,
  helperHtml,
  macAppBundleName,
  macAppBundlePath,
} from "./MacPermissionHelper.ts";
import type { SettingsWindow } from "./MacSettingsWindow.ts";
import { MAC_PERMISSION_HELPER_CHANNEL } from "../ipc/channels.ts";

const mocks = vi.hoisted(() => ({
  granted: false,
  createFromPath: vi.fn(),
  startDrag: vi.fn(),
  showItemInFolder: vi.fn(),
  send: vi.fn(),
  loadURL: vi.fn(),
  stopTracking: vi.fn(),
  insertCSS: vi.fn(async () => ""),
  trackingFailed: undefined as (() => void) | undefined,
  settingsChanged: undefined as ((state: SettingsWindow) => void) | undefined,
}));
const windows = vi.hoisted(
  () =>
    [] as Array<{
      destroyed: boolean;
      webContents: { mainFrame: object };
      setBounds: ReturnType<typeof vi.fn>;
      hide: ReturnType<typeof vi.fn>;
      showInactive: ReturnType<typeof vi.fn>;
    }>,
);
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  class MockWindow extends EventEmitter {
    destroyed = false;
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      startDrag: mocks.startDrag,
      send: mocks.send,
      insertCSS: mocks.insertCSS,
      setWindowOpenHandler: vi.fn(),
    });
    constructor(_options: unknown) {
      super();
      windows.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
    close() {
      this.destroy();
    }
    loadURL = mocks.loadURL;
    showInactive = vi.fn();
    hide = vi.fn();
    setBounds = vi.fn();
    isVisible = () => false;
    isFocused = () => false;
    show = vi.fn();
    focus = vi.fn();
    getBounds = () => ({ x: 0, y: 0, width: 800, height: 600 });
  }
  return {
    app: {
      getPath: () => "/Applications/SpecWeave Studio (Nightly).app/Contents/MacOS/SpecWeave Studio",
    },
    nativeImage: { createFromPath: mocks.createFromPath },
    BrowserWindow: class extends MockWindow {},
    ipcMain: new EventEmitter(),
    screen: {
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 900 } }),
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
      getDisplayNearestPoint: () => ({ workArea: { x: -1200, y: 0, width: 1200, height: 900 } }),
    },
    systemPreferences: {
      getMediaAccessStatus: () => (mocks.granted ? "granted" : "denied"),
      isTrustedAccessibilityClient: () => mocks.granted,
    },
    shell: { showItemInFolder: mocks.showItemInFolder },
  };
});
vi.mock("./MacSettingsWindow.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./MacSettingsWindow.ts")>();
  return {
    ...actual,
    watchMacSettingsWindow: (
      onChange: (state: SettingsWindow) => void,
      onUnavailable: () => void,
    ) => {
      mocks.settingsChanged = onChange;
      mocks.trackingFailed = onUnavailable;
      return mocks.stopTracking;
    },
  };
});
let helper: MacPermissionHelper;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.granted = false;
  const icon = { toDataURL: () => "data:image/png;base64,abc" };
  mocks.createFromPath.mockReturnValue({ isEmpty: () => false, resize: () => icon });
  mocks.loadURL.mockResolvedValue(undefined);
  windows.length = 0;
  helper = new MacPermissionHelper();
});
afterEach(() => {
  helper.close();
  vi.useRealTimers();
});
const iconPaths = ["/bundle/prod-resources/icon.png"];
const open = () =>
  helper.show("accessibility", "/bundle/mac-permission-preload.cjs", null, iconPaths);
function send(action: string, trusted = true) {
  const window = windows.at(-1)!;
  Electron.ipcMain.emit(
    MAC_PERMISSION_HELPER_CHANNEL,
    {
      sender: trusted ? window.webContents : {},
      senderFrame: window.webContents.mainFrame,
    },
    action,
  );
}

describe("macAppBundlePath", () => {
  it("offers the exact development copy outside Applications", () => {
    const bundle = "/preview/.electron-runtime/Persi (Dev).app";
    const host = macAppBundlePath(bundle + "/Contents/MacOS/Electron");
    expect(host).toBe(bundle);
    expect(macAppBundleName(host!)).toBe("Persi (Dev)");
    expect(helperHtml("screen-recording", "", macAppBundleName(host!))).toContain(
      "Drag Persi (Dev)",
    );
  });
  it("resolves bundles with spaces and refuses non-bundle executables", () => {
    expect(
      macAppBundlePath("/Applications/SpecWeave Studio.app/Contents/MacOS/SpecWeave Studio"),
    ).toBe("/Applications/SpecWeave Studio.app");
    expect(macAppBundlePath("/usr/local/bin/electron")).toBeUndefined();
    expect(
      macAppBundlePath("/Applications/SpecWeave Studio.app/other/MacOS/SpecWeave Studio"),
    ).toBeUndefined();
  });
});
it("drags the running app bundle only for the helper's own renderer", async () => {
  await open();
  send("drag", false);
  expect(mocks.startDrag).not.toHaveBeenCalled();
  send("drag");
  expect(mocks.createFromPath).toHaveBeenCalledWith("/bundle/prod-resources/icon.png");
  expect(mocks.startDrag).toHaveBeenCalledWith({
    file: "/Applications/SpecWeave Studio (Nightly).app",
    icon: mocks.createFromPath.mock.results[0]!.value.resize(),
  });
  send("finder");
  expect(mocks.showItemInFolder).toHaveBeenCalledWith(
    "/Applications/SpecWeave Studio (Nightly).app",
  );
});
it("rechecks permissions and releases resources when granted", async () => {
  await open();
  mocks.granted = true;
  await vi.advanceTimersByTimeAsync(1000);
  // The card says the app is allowed before it goes.
  expect(mocks.insertCSS).toHaveBeenCalledOnce();
  expect(windows[0]!.destroyed).toBe(false);
  await vi.advanceTimersByTimeAsync(2200);
  expect(windows[0]!.destroyed).toBe(true);
  expect(Electron.ipcMain.listenerCount(MAC_PERMISSION_HELPER_CHANNEL)).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
it("checks the effective grant before drawing and returns to its owner after a verified drop", async () => {
  const owner = new Electron.BrowserWindow();
  const grant = vi.fn(async () => false);
  mocks.granted = true;
  await helper.show("accessibility", "/preload.cjs", owner, iconPaths, grant);
  const panel = windows.at(-1)!;
  send("drag");
  await vi.advanceTimersByTimeAsync(1000);
  expect(panel.destroyed).toBe(false);
  expect(owner.focus).not.toHaveBeenCalled();
  grant.mockResolvedValue(true);
  await vi.advanceTimersByTimeAsync(2200);
  expect(panel.destroyed).toBe(true);
  expect(owner.focus).toHaveBeenCalledOnce();
  await helper.show("accessibility", "/preload.cjs", owner, iconPaths, grant);
  expect(windows).toHaveLength(2);
  expect(owner.focus).toHaveBeenCalledTimes(2);
});
it("keeps only one helper and cleans up on dismissal", async () => {
  await open();
  await helper.show("screen-recording", "/preload.cjs", null, iconPaths);
  expect(windows[0]!.destroyed).toBe(true);
  expect(Electron.ipcMain.listenerCount(MAC_PERMISSION_HELPER_CHANNEL)).toBe(1);
  send("close");
  expect(windows[1]!.destroyed).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
it("does not open for a permission already granted", async () => {
  mocks.granted = true;
  await open();
  expect(windows).toHaveLength(0);
});
it("does not show a helper with a missing packaged icon", async () => {
  mocks.createFromPath.mockReturnValueOnce({ isEmpty: () => true });
  await expect(open()).rejects.toThrow("packaged Persi icon is missing");
  expect(windows).toHaveLength(0);
});
it("cleans up when the helper page fails to load", async () => {
  mocks.loadURL.mockRejectedValueOnce(new Error("load failed"));
  await expect(open()).rejects.toThrow("load failed");
  expect(Electron.ipcMain.listenerCount(MAC_PERMISSION_HELPER_CHANNEL)).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("offers the Finder fallback when native dragging fails", async () => {
  await open();
  mocks.startDrag.mockImplementationOnce(() => {
    throw new Error("drag failed");
  });
  send("drag");
  expect(mocks.showItemInFolder).toHaveBeenCalledWith(
    "/Applications/SpecWeave Studio (Nightly).app",
  );
  expect(windows[0]!.destroyed).toBe(false);
});

it("returns focus to onboarding when the permission is granted", async () => {
  const owner = new Electron.BrowserWindow({});
  await helper.show("screen-recording", "/preload.cjs", owner, iconPaths);
  mocks.granted = true;
  await vi.advanceTimersByTimeAsync(2200);
  expect(owner.show).toHaveBeenCalledOnce();
  expect(owner.focus).toHaveBeenCalledOnce();
  expect(windows[1]!.destroyed).toBe(true);
  expect(owner.listenerCount("closed")).toBe(0);
});
it("closes the helper and stops checking when onboarding's window closes", async () => {
  const owner = new Electron.BrowserWindow({});
  await helper.show("accessibility", "/preload.cjs", owner, iconPaths);
  owner.destroy();
  expect(windows[1]!.destroyed).toBe(true);
  expect(Electron.ipcMain.listenerCount(MAC_PERMISSION_HELPER_CHANNEL)).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("uses the packaged PNG when an earlier resource candidate is absent", async () => {
  mocks.createFromPath.mockReturnValueOnce({ isEmpty: () => true });
  await helper.show("accessibility", "/preload.cjs", null, ["/missing/icon.png", ...iconPaths]);
  send("drag");
  expect(mocks.startDrag).toHaveBeenCalled();
  expect(mocks.createFromPath).toHaveBeenLastCalledWith(iconPaths[0]);
});

it("docks inside Settings and hides when it is covered or closed", async () => {
  await open();
  const window = windows[0]!;
  const settings = { x: 367, y: 100, width: 723, height: 719, frontmost: true };
  mocks.settingsChanged!(settings);
  expect(window.setBounds).toHaveBeenLastCalledWith(
    { x: 599, y: 663, width: 475, height: 140 },
    false,
  );
  expect(window.showInactive).toHaveBeenCalledOnce();
  mocks.settingsChanged!({ ...settings, x: -800, y: 200 });
  expect(window.setBounds).toHaveBeenLastCalledWith(
    { x: -568, y: 763, width: 475, height: 140 },
    false,
  );
  mocks.settingsChanged!({ ...settings, frontmost: false });
  expect(window.hide).toHaveBeenCalledOnce();
  mocks.settingsChanged!(null);
  expect(window.destroyed).toBe(true);
  helper.close();
  expect(mocks.stopTracking).toHaveBeenCalledOnce();
});

it("returns to onboarding when the Settings window disappears", async () => {
  const owner = new Electron.BrowserWindow({});
  owner.hide();
  await helper.show("accessibility", "/preload.cjs", owner, iconPaths);
  mocks.settingsChanged!({ x: 100, y: 100, width: 723, height: 719, frontmost: true });
  mocks.settingsChanged!(null);
  expect(owner.show).toHaveBeenCalledOnce();
  expect(owner.focus).toHaveBeenCalledOnce();
});
it("hides on tracking failure and resumes on a valid update", async () => {
  await open();
  const state = { x: 100, y: 100, width: 723, height: 719, frontmost: true };
  mocks.settingsChanged!(state);
  mocks.trackingFailed!();
  mocks.granted = true;
  await vi.advanceTimersByTimeAsync(3000);
  expect(windows[0]!.destroyed).toBe(false);
  expect(windows[0]!.hide).toHaveBeenCalledOnce();
  mocks.settingsChanged!(state);
  expect(windows[0]!.showInactive).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(2200);
  expect(windows[0]!.destroyed).toBe(true);
});

it("waits for an asynchronous Full Disk Access check and returns to the owner", async () => {
  const owner = new Electron.BrowserWindow();
  const probe = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
  await helper.show(
    "full-disk-access",
    "/bundle/mac-permission-preload.cjs",
    owner,
    iconPaths,
    probe,
  );
  const pending = Promise.withResolvers<boolean>();
  probe.mockReturnValue(pending.promise);
  await vi.advanceTimersByTimeAsync(3000);
  expect(probe).toHaveBeenCalledTimes(2);
  expect(windows[1]!.destroyed).toBe(false);
  pending.resolve(true);
  await vi.advanceTimersByTimeAsync(1200);
  expect(windows[1]!.destroyed).toBe(true);
  expect(owner.focus).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps the helper open after a failed access check and retries", async () => {
  const probe = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
  await helper.show(
    "full-disk-access",
    "/bundle/mac-permission-preload.cjs",
    null,
    iconPaths,
    probe,
  );
  probe.mockRejectedValueOnce(new Error("temporarily unavailable"));
  await vi.advanceTimersByTimeAsync(1000);
  expect(windows[0]!.destroyed).toBe(false);
  probe.mockResolvedValue(true);
  await vi.advanceTimersByTimeAsync(2200);
  expect(windows[0]!.destroyed).toBe(true);
});

it("does not reopen a superseded helper when its initial probe completes", async () => {
  const pending = Promise.withResolvers<boolean>();
  const first = helper.show(
    "full-disk-access",
    "/bundle/mac-permission-preload.cjs",
    null,
    iconPaths,
    () => pending.promise,
  );
  await open();
  pending.resolve(false);
  await first;
  expect(windows).toHaveLength(1);
  expect(windows[0]!.destroyed).toBe(false);
});

describe("helperHtml", () => {
  it("shows an instruction instead of a drag row on Automation", () => {
    const html = helperHtml("automation", "data:image/png;base64,AA");
    expect(html).toContain("Turn on Persi in the list above");
    expect(html).not.toContain('id="app"');
  });

  it("names the running app as its bundle is named, also before it renames itself", () => {
    expect(macAppBundleName("/Applications/Persi.app")).toBe("Persi");
    expect(macAppBundleName("/Applications/Persi (Nightly).app")).toBe("Persi (Nightly)");
    expect(macAppBundleName("/Applications/SpecWithCode.app")).toBe("SpecWithCode");
  });

  it("escapes the item name", () => {
    expect(helperHtml("accessibility", "x", "<b>")).toContain("Drag &lt;b&gt; into");
  });
});
