/**
 * 1519 AC-01: one window of its own per machine. Asking again brings that
 * window forward; two machines give two windows. Electron is a fake here:
 * what is tested is which window is made, kept and revealed.
 */
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({
  screen: {
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 2560, height: 1440 } }],
  },
  nativeTheme: { shouldUseDarkColors: false },
  webContents: { fromId: () => undefined },
  BrowserWindow: { fromWebContents: () => null },
}));

const { ScreenViewerWindows } = await import("./ScreenViewerWindows.ts");
const { ScreenViewingRegistry } = await import("./screenViewing.logic.ts");

type Listener = (...args: Array<unknown>) => void;

let nextContentsId = 100;
const fakeWindow = () => {
  const listeners = new Map<string, Array<Listener>>();
  const add = (event: string, listener: Listener) =>
    void listeners.set(event, [...(listeners.get(event) ?? []), listener]);
  let destroyed = false;
  const window = {
    title: "",
    webContents: {
      id: nextContentsId++,
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    },
    on: add,
    once: add,
    isDestroyed: () => destroyed,
    isMinimized: () => false,
    isFullScreen: () => false,
    getNormalBounds: () => ({ x: 0, y: 0, width: 1280, height: 840 }),
    loadURL: vi.fn(() => Promise.resolve()),
    destroy: () => void (destroyed = true),
    close: () => {
      destroyed = true;
      for (const listener of listeners.get("closed") ?? []) listener();
    },
  };
  return window;
};

const rig = () => {
  const registry = new ScreenViewingRegistry();
  const made: Array<{ window: ReturnType<typeof fakeWindow>; title: unknown }> = [];
  const revealed: Array<ReturnType<typeof fakeWindow>> = [];
  const windows = new ScreenViewerWindows({
    desktopUrl: "specwithcode://app/",
    preloadPath: "/preload.js",
    platform: "darwin",
    roleArgument: "--role=",
    placesFile: "/nonexistent/specwithcode-test/screen-viewer-places.json",
    registry,
    create: async (options) => {
      const window = fakeWindow();
      made.push({ window, title: options.title });
      return window as never;
    },
    register: () => undefined,
    reveal: (window) => void revealed.push(window as never),
    openExternal: () => undefined,
  });
  return { windows, registry, made, revealed };
};

describe("a screen viewer window per machine (1519 AC-01)", () => {
  it("opens one window for a machine, and brings it forward when asked again", async () => {
    const r = rig();
    expect(await r.windows.open("env-m1", "m1")).toBe("opened");
    expect(r.made).toHaveLength(1);
    expect(r.made[0]!.title).toBe("Screen of m1");
    expect(r.registry.ownerOf("env-m1")).toBe(r.made[0]!.window.webContents.id);

    expect(await r.windows.open("env-m1", "m1")).toBe("focused");
    expect(r.made).toHaveLength(1);
    expect(r.revealed.at(-1)).toBe(r.made[0]!.window);
    expect(r.windows.owns(r.made[0]!.window.webContents.id)).toBe(true);
  });

  it("gives two machines two windows, each shown in its own", async () => {
    const r = rig();
    expect(await r.windows.open("env-m1", "m1")).toBe("opened");
    expect(await r.windows.open("env-m5", "M5")).toBe("opened");
    expect(r.made.map((entry) => entry.title)).toEqual(["Screen of m1", "Screen of M5"]);
    const [first, second] = r.made.map((entry) => entry.window);
    expect(first).not.toBe(second);
    expect(r.registry.ownerOf("env-m1")).toBe(first!.webContents.id);
    expect(r.registry.ownerOf("env-m5")).toBe(second!.webContents.id);
    // Asking for the second again brings that one forward, not the first.
    expect(await r.windows.open("env-m5", "M5")).toBe("focused");
    expect(r.revealed.at(-1)).toBe(second);
    expect(r.made).toHaveLength(2);
  });

  it("opens a new window once the machine's window closed", async () => {
    const r = rig();
    await r.windows.open("env-m1", "m1");
    r.made[0]!.window.close();
    expect(r.registry.ownerOf("env-m1")).toBeUndefined();
    expect(await r.windows.open("env-m1", "m1")).toBe("opened");
    expect(r.made).toHaveLength(2);
  });

  it("refuses a machine id it cannot read", async () => {
    const r = rig();
    expect(await r.windows.open("bad id with spaces", "m1")).toBe("invalid");
    expect(await r.windows.open(undefined, "m1")).toBe("invalid");
    expect(r.made).toHaveLength(0);
  });
});
