import * as NodeVM from "node:vm";

import { describe, expect, it } from "vite-plus/test";

import {
  applicationIdentityAtPoint,
  assertExpectedBundleId,
  hidSafetyRefusal,
  parseSystemPids,
  systemPidReader,
  throwIfBundleIdRefusal,
  throwIfPointerRefusal,
} from "./computerUseBundleIds.ts";
import {
  bridge,
  cgWindow,
  DOCK_PATH,
  fullDisplay,
  laptopScreens,
  MENU_BAR_AGENT_PATH,
  nsLaptop,
  refusal,
  replay,
  sceneWindow as window,
  WINDOW_SERVER_PID,
} from "./computerUseJxaBridge.testing.ts";
import { JXA_WINDOWS_SCRIPT } from "./computerUseJxaScripts.ts";
import {
  applicationAtPoint,
  canSafelyFallbackHidClick,
  clickStepsAtPoint,
  ComputerUseInputError,
  type ReplayOptions,
  type ScreenScene,
} from "./computerUseSteps.ts";

/** The name a point on an unverified Dock or MenuBarAgent overlay goes by. */
const UNVERIFIED = "an unverified system overlay";

// Review 1916 r1: every system-window skip is identity-based, never by owner name.
describe("system windows count only from the real system process", () => {
  const notes = window("Notes", 100, "com.apple.Notes", fullDisplay);
  const sceneWith = (...top: Array<ReturnType<typeof window>>): ScreenScene => ({
    frontmost: "Notes",
    frontmostBundleId: "com.apple.Notes",
    windowServerPid: WINDOW_SERVER_PID,
    screens: laptopScreens,
    windows: [...top, notes],
  });
  const middle = { x: 700, y: 400 };

  it("counts an app named Window Server as itself at the menu bar layers and at others", () => {
    for (const layer of [24, 25, 0, 2147483630]) {
      const impostor = window("Window Server", 7, "com.example.fake", fullDisplay, { layer });
      const scene = sceneWith(impostor);
      const hit = applicationIdentityAtPoint(scene, middle);
      expect(hit).toEqual({ name: "Window Server", bundleId: "com.example.fake" });
      expect(() => assertExpectedBundleId("com.apple.Notes", hit?.bundleId, "Notes")).toThrow(
        /com\.example\.fake/,
      );
      expect(canSafelyFallbackHidClick(scene, middle, "Notes", 999).ok).toBe(false);
    }
  });

  it("reads the real Window Server's menu bar as the frontmost app and passes over its other windows", () => {
    const menuBar = window("Window Server", WINDOW_SERVER_PID, null, {
      ...fullDisplay,
      height: 45,
    });
    const cursor = window("Window Server", WINDOW_SERVER_PID, null, {
      x: 690,
      y: 390,
      width: 32,
      height: 32,
    });
    const scene = sceneWith(
      { ...menuBar, layer: 24 },
      { ...cursor, layer: 2147483630, windowId: 9 },
    );
    expect(applicationIdentityAtPoint(scene, { x: 5, y: 5 })).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    expect(applicationIdentityAtPoint(scene, middle)).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    // When the real WindowServer's pid is unknown, nothing named Window Server is passed over.
    const unknown: ScreenScene = { ...scene, windowServerPid: undefined };
    expect(applicationIdentityAtPoint(unknown, { x: 5, y: 5 })).toEqual({ name: "Window Server" });
  });

  it("refuses an app named Dock across its display, and counts the real Dock only where drawn", () => {
    const impostor = window("Dock", 7, "com.example.fake", fullDisplay, { layer: 20 });
    const scene = sceneWith(impostor);
    expect(applicationIdentityAtPoint(scene, middle)).toEqual({ name: UNVERIFIED });
    expect(canSafelyFallbackHidClick(scene, middle, "Notes", 999).ok).toBe(false);
    const dock = window("Dock", 666, "com.apple.dock", fullDisplay, {
      layer: 20,
      systemOverlay: "dock",
    });
    expect(applicationIdentityAtPoint(sceneWith(dock), middle)).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    expect(applicationIdentityAtPoint(sceneWith(dock), { x: 700, y: 960 })).toEqual({
      name: "Dock",
      bundleId: "com.apple.dock",
    });
  });
});

describe("JXA_INPUT_SCRIPT system windows by identity", () => {
  const display = { X: 0, Y: 0, Width: 1512, Height: 993 };
  const cg = (owner: string, pid: number, layer: number, bounds = display) => ({
    ...cgWindow(owner, pid, layer),
    kCGWindowBounds: bounds,
  });
  const notesBelow = (top: Record<string, unknown>) =>
    bridge({
      windows: [top, cg("Notes", 100, 0)],
      front: { name: "Notes", pid: 100 },
      bundles: { 7: "com.example.fake", 100: "com.apple.Notes", 666: "com.apple.dock" },
      screens: nsLaptop,
    });
  const toNotes = (x: number, y: number) => ({
    forbidPid: 999,
    windowServerPid: WINDOW_SERVER_PID,
    expectedPointOwner: { x, y, application: "Notes", bundleId: "com.apple.Notes" },
  });

  it("refuses a click through an app named Window Server at any layer", () => {
    for (const layer of [24, 25, 0, 2147483630]) {
      const b = notesBelow(cg("Window Server", 7, layer));
      expect(() => replay(b, clickStepsAtPoint({ x: 700, y: 400 }), toNotes(700, 400))).toThrow(
        /point-owner-changed: /,
      );
      expect(b.posted).toEqual([]);
    }
  });

  it("refuses a click through an app named Dock that spans the display", () => {
    const b = notesBelow(cg("Dock", 7, 20));
    expect(() => replay(b, clickStepsAtPoint({ x: 700, y: 400 }), toNotes(700, 400))).toThrow(
      /point-owner-changed: bundle-missing:overlay-refused/,
    );
    expect(b.posted).toEqual([]);
  });

  it("still passes over the real Dock and the real Window Server's windows", () => {
    for (const top of [
      cg("Dock", 666, 20),
      cg("Window Server", WINDOW_SERVER_PID, 2147483630, { X: 690, Y: 390, Width: 32, Height: 32 }),
    ]) {
      const b = notesBelow(top);
      replay(b, clickStepsAtPoint({ x: 700, y: 400 }), toNotes(700, 400));
      expect(b.posted.length).toBeGreaterThan(0);
    }
    const menu = notesBelow(cg("Window Server", WINDOW_SERVER_PID, 24, { ...display, Height: 45 }));
    replay(menu, clickStepsAtPoint({ x: 5, y: 5 }), toNotes(5, 5));
    expect(menu.posted.length).toBeGreaterThan(0);
  });

  it("does not pass over the real Window Server's windows when its pid is not given", () => {
    const b = notesBelow(cg("Window Server", WINDOW_SERVER_PID, 24, { ...display, Height: 45 }));
    expect(() =>
      replay(b, clickStepsAtPoint({ x: 5, y: 5 }), {
        forbidPid: 999,
        expectedPointOwner: toNotes(5, 5).expectedPointOwner,
      }),
    ).toThrow(/point-owner-changed: /);
    expect(b.posted).toEqual([]);
  });
});

describe("the system pids", () => {
  const WS = "/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer";
  const ps = (...rows: Array<[number, number, string, string]>) =>
    rows.map((row) => `  ${row.join(" ")}\n`).join("");

  it("reads WindowServer's from its executable as its system user, and nothing from argv[0]", () => {
    const all = ps(
      [412, 88, "_windowserver", WS],
      [666, 501, "person", DOCK_PATH],
      [675, 501, "person", MENU_BAR_AGENT_PATH],
    );
    expect(parseSystemPids(all)).toEqual({ windowServerPid: 412 });
    // Another user's process with the same argv[0], or two matches, give nothing.
    expect(parseSystemPids(ps([77, 501, "person", WS]))).toEqual({});
    expect(parseSystemPids(ps([1, 88, "_windowserver", WS], [2, 88, "_windowserver", WS]))).toEqual(
      {},
    );
    expect(parseSystemPids("")).toEqual({});
  });

  it("keeps WindowServer's pid once known, and asks again only while it is unknown", async () => {
    const calls: Array<string> = [];
    let output = "";
    const read = systemPidReader(
      async (file, args) => {
        calls.push([file, ...args].join(" "));
        return output;
      },
      { warn: () => undefined },
    );
    expect(await read()).toEqual({});
    output = ps([412, 88, "_windowserver", WS]);
    expect(await read()).toEqual({ windowServerPid: 412 });
    expect(await read()).toEqual({ windowServerPid: 412 });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatch(/^\/bin\/ps /);
  });

  it("warns once when WindowServer's pid cannot be read, so a wave of refusals can be traced", async () => {
    const warnings: Array<string> = [];
    const read = systemPidReader(async () => ps([675, 501, "person", "/tmp/WindowServer"]), {
      warn: (message) => warnings.push(message),
    });
    expect(await read()).toEqual({});
    expect(await read()).toEqual({});
    expect(warnings).toEqual([
      "[computer-use] Could not read the WindowServer pid; menu bar points will be refused until it is read.",
    ]);
  });
});

describe("the menu bar strip under macOS 27's MenuBarAgent overlay", () => {
  const SYSTEM_PIDS = { windowServerPid: 412 };
  const display = { x: 0, y: 0, width: 1512, height: 993 };
  const second = { x: 1512, y: 0, width: 1920, height: 1080 };
  const menuTitle = { x: 30, y: 10 };
  const statusItem = { x: 1400, y: 10 };
  const secondStrip = { x: 1600, y: 10 };
  const belowStrip = { x: 700, y: 400 };
  const strip = (area: typeof display) => ({ ...area, height: 45 });
  const nodeScene = (top: ReadonlyArray<ReturnType<typeof window>>): ScreenScene => ({
    frontmost: "Notes",
    frontmostBundleId: "com.apple.Notes",
    screens: [display, second].map((frame) => ({ frame, visible: { ...frame, y: 45 } })),
    ...SYSTEM_PIDS,
    windows: [
      ...top,
      window("Window Server", 412, null, strip(display), { layer: 24 }),
      window("Window Server", 412, null, strip(second), { layer: 24 }),
      window("Dock", 666, "com.apple.dock", display, { layer: 20, systemOverlay: "dock" }),
      window("Notes", 100, "com.apple.Notes", { x: 100, y: 100, width: 800, height: 600 }),
    ],
  });
  const overlay = window("MenuBarAgent", 675, "com.apple.MenuBarAgent", display, {
    layer: 26,
    systemOverlay: "menubaragent",
  });
  const withOverlay = nodeScene([overlay]);
  const refusedEverywhere = (scene: ScreenScene, point: { x: number; y: number }) => {
    expect(applicationIdentityAtPoint(scene, point)).toEqual({ name: "the menu bar" });
    for (const [name, id] of [
      ["MenuBarAgent", "com.apple.MenuBarAgent"],
      ["Notes", "com.apple.Notes"],
      ["the menu bar", undefined],
    ] as const) {
      expect(canSafelyFallbackHidClick(scene, point, name, 999).ok).toBe(false);
      if (id !== undefined) {
        const actual = applicationIdentityAtPoint(scene, point)?.bundleId;
        expect(() => assertExpectedBundleId(id, actual, name)).toThrow(ComputerUseInputError);
      }
    }
  };

  it("Node: a menu title matches no grant, MenuBarAgent's included", () => {
    refusedEverywhere(withOverlay, menuTitle);
  });

  it("Node: a status item is refused for the frontmost app", () => {
    refusedEverywhere(withOverlay, statusItem);
  });

  it("Node: a second display's own menu bar is refused while the overlay is on another display", () => {
    refusedEverywhere(withOverlay, secondStrip);
  });

  it("Node: an impostor MenuBarAgent or Dock with the system bundle id is not passed over", () => {
    for (const impostor of [
      window("MenuBarAgent", 7, "com.apple.MenuBarAgent", display, { layer: 26 }),
      window("Dock", 7, "com.apple.dock", display, { layer: 20 }),
    ]) {
      const scene = nodeScene([impostor]);
      expect(applicationIdentityAtPoint(scene, belowStrip)).toEqual({ name: UNVERIFIED });
      expect(canSafelyFallbackHidClick(scene, belowStrip, "Notes", 999).ok).toBe(false);
    }
    // The real ones are passed over only when their executable path was confirmed.
    const unpinned = nodeScene([
      window("MenuBarAgent", 675, "com.apple.MenuBarAgent", display, { layer: 26 }),
    ]);
    expect(applicationIdentityAtPoint(unpinned, belowStrip)?.name).toBe(UNVERIFIED);
    expect(applicationIdentityAtPoint(withOverlay, belowStrip)?.name).toBe("Notes");
  });

  it("Node: without an overlay the menu bar reads as the frontmost app, on every display", () => {
    const scene = nodeScene([]);
    for (const point of [menuTitle, statusItem, secondStrip]) {
      expect(applicationIdentityAtPoint(scene, point)).toEqual({
        name: "Notes",
        bundleId: "com.apple.Notes",
      });
      expect(canSafelyFallbackHidClick(scene, point, "Notes", 999)).toEqual({ ok: true });
    }
  });

  it("Node: a point below the strip still reaches the app window under the overlay", () => {
    expect(applicationIdentityAtPoint(withOverlay, belowStrip)).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    expect(canSafelyFallbackHidClick(withOverlay, belowStrip, "Notes", 999)).toEqual({ ok: true });
  });

  const cg = (owner: string, pid: number, layer: number, area: typeof display) => ({
    ...cgWindow(owner, pid, layer),
    kCGWindowBounds: { X: area.x, Y: area.y, Width: area.width, Height: area.height },
  });
  const nsScreen = (area: typeof display) => ({
    frame: {
      origin: { x: area.x, y: display.height - area.height },
      size: { width: area.width, height: area.height },
    },
    visibleFrame: { origin: { x: area.x, y: 59 }, size: { width: area.width, height: 889 } },
  });
  const jxaBridge = (top: ReadonlyArray<Record<string, unknown>>, impostorBundle = "") =>
    bridge({
      windows: [
        ...top,
        cg("Window Server", 412, 24, strip(display)),
        cg("Window Server", 412, 24, strip(second)),
        cg("Dock", 666, 20, display),
        cg("Notes", 100, 0, { x: 100, y: 100, width: 800, height: 600 }),
      ],
      front: { name: "Notes", pid: 100 },
      bundles: {
        675: "com.apple.MenuBarAgent",
        666: "com.apple.dock",
        7: impostorBundle,
        100: "com.apple.Notes",
      },
      screens: [nsScreen(display), nsScreen(second)],
    });
  const jxaOverlay = cg("MenuBarAgent", 675, 26, display);
  const clickAt = (
    b: ReturnType<typeof bridge>,
    point: { x: number; y: number },
    expected: { application?: string; bundleId?: string },
  ) =>
    replay(b, clickStepsAtPoint(point), {
      forbidPid: 999,
      ...SYSTEM_PIDS,
      expectedPointOwner: { ...point, ...expected },
    });

  it("JXA: refuses a menu-title click expecting MenuBarAgent, by bundle id and by name", () => {
    const b = jxaBridge([jxaOverlay]);
    const byId = refusal(() => clickAt(b, menuTitle, { bundleId: "com.apple.MenuBarAgent" }));
    expect(byId.message).toMatch(/point-owner-changed: bundle-missing/);
    for (const application of ["MenuBarAgent", "the menu bar"]) {
      expect(refusal(() => clickAt(b, menuTitle, { application })).message).toMatch(
        /point-owner-changed: /,
      );
    }
    expect(b.posted).toEqual([]);
    // As osascript's failure reaches the host: an Error of this realm.
    const wrapped = new Error(`execution error: Error: ${byId.message} (-2700)`);
    expect(() => throwIfPointerRefusal(wrapped, "click", undefined)).toThrow(
      /menu bar items cannot be clicked under an app grant on this macOS.*keyboard shortcut/,
    );
  });

  it("JXA: refuses a status-item click expecting the frontmost app", () => {
    const b = jxaBridge([jxaOverlay]);
    refusal(() => clickAt(b, statusItem, { bundleId: "com.apple.Notes" }));
    refusal(() => clickAt(b, statusItem, { application: "Notes" }));
    expect(b.posted).toEqual([]);
  });

  it("JXA: refuses a second display's strip while the overlay is on another display", () => {
    const b = jxaBridge([jxaOverlay]);
    refusal(() => clickAt(b, secondStrip, { application: "Notes", bundleId: "com.apple.Notes" }));
    expect(b.posted).toEqual([]);
  });

  it("JXA: an impostor MenuBarAgent or Dock with the system bundle id is not passed over", () => {
    for (const [owner, layer, id] of [
      ["MenuBarAgent", 26, "com.apple.MenuBarAgent"],
      ["Dock", 20, "com.apple.dock"],
    ] as const) {
      const b = jxaBridge([cg(owner, 7, layer, display)], id);
      const error = refusal(() =>
        clickAt(b, belowStrip, { application: "Notes", bundleId: "com.apple.Notes" }),
      );
      expect(error.message).toMatch(/point-owner-changed: bundle-missing:overlay-refused/);
      expect(b.posted).toEqual([]);
    }
  });

  it("JXA: without an overlay the menu bar reads as the frontmost app, on every display", () => {
    for (const point of [menuTitle, statusItem, secondStrip]) {
      const b = jxaBridge([]);
      clickAt(b, point, { application: "Notes", bundleId: "com.apple.Notes" });
      expect(b.posted.length).toBeGreaterThan(0);
    }
  });

  it("JXA: a point below the strip still reaches the app window under the overlay", () => {
    const b = jxaBridge([jxaOverlay]);
    clickAt(b, belowStrip, { application: "Notes", bundleId: "com.apple.Notes" });
    expect(b.posted.length).toBeGreaterThan(0);
  });
});

// Review 1916 round 6: the Dock and MenuBarAgent are pinned per window by the
// kernel's executable path for the pid (proc_pidpath), which `exec -a` cannot
// change; a display-wide window that claims either and is not pinned fails closed.
describe("system overlays pinned by executable path", () => {
  const notes = window("Notes", 100, "com.apple.Notes", {
    x: 100,
    y: 100,
    width: 800,
    height: 600,
  });
  const sceneWith = (...top: Array<ReturnType<typeof window>>): ScreenScene => ({
    frontmost: "Notes",
    frontmostBundleId: "com.apple.Notes",
    windowServerPid: WINDOW_SERVER_PID,
    screens: [...laptopScreens, { frame: second, visible: { ...second, y: 45 } }],
    windows: [
      ...top,
      window(
        "Window Server",
        WINDOW_SERVER_PID,
        null,
        { ...fullDisplay, height: 45 },
        { layer: 24 },
      ),
      window("Window Server", WINDOW_SERVER_PID, null, { ...second, height: 45 }, { layer: 24 }),
      notes,
    ],
  });
  const second = { x: 1512, y: 0, width: 1920, height: 1080 };
  const seeThrough = { x: 700, y: 400 };
  const drawnDock = { x: 700, y: 960 };
  const secondStrip = { x: 1600, y: 10 };
  const EXPECTED = [
    ["Dock", "com.apple.dock"],
    ["MenuBarAgent", "com.apple.MenuBarAgent"],
    ["Notes", "com.apple.Notes"],
    [UNVERIFIED, undefined],
  ] as const;
  const refusedForEveryExpected = (scene: ScreenScene, point: { x: number; y: number }) => {
    const hit = applicationIdentityAtPoint(scene, point);
    expect(hit).toEqual({ name: UNVERIFIED });
    expect(applicationAtPoint(scene, point)).toBe(UNVERIFIED);
    for (const [name, id] of EXPECTED) {
      expect(canSafelyFallbackHidClick(scene, point, name, 999)).toEqual({
        ok: false,
        actualOwner: UNVERIFIED,
        unverifiedOverlay: true,
      });
      if (id !== undefined) {
        expect(() => assertExpectedBundleId(id, hit?.bundleId, name)).toThrow(
          ComputerUseInputError,
        );
      }
    }
  };

  it("Node: a restarted Dock whose binary is not confirmed matches no grant, and the window below is not reached", () => {
    // The Dock came back as pid 700; its executable path was not read as the Dock's.
    const restarted = window("Dock", 700, "com.apple.dock", fullDisplay, { layer: 20 });
    const scene = sceneWith(restarted);
    refusedForEveryExpected(scene, seeThrough);
    refusedForEveryExpected(scene, drawnDock);
    expect(applicationIdentityAtPoint(scene, seeThrough)?.name).not.toBe("Notes");
  });

  it("Node: an impostor spanning the display that claims the Dock or MenuBarAgent is refused for every expected id", () => {
    for (const impostor of [
      // `exec -a`: the name and bundle id match, the executable is another binary.
      window("Dock", 7, "com.apple.dock", fullDisplay, { layer: 20 }),
      window("MenuBarAgent", 7, "com.apple.MenuBarAgent", fullDisplay, { layer: 26 }),
      // The bundle id alone, or the name alone, is a claim too.
      window("Helper", 7, "com.apple.dock", fullDisplay, { layer: 20 }),
      window("MenuBarAgent", 7, "com.example.fake", fullDisplay, { layer: 26 }),
      // A window named Dock from MenuBarAgent's binary is not the Dock, and off by 1 point still spans.
      window("Dock", 675, "com.apple.dock", fullDisplay, {
        layer: 20,
        systemOverlay: "menubaragent",
      }),
      window("Dock", 7, "com.apple.dock", { ...fullDisplay, height: 992 }, { layer: 20 }),
      // Smaller than the display, or at the normal layer, is still a claim.
      window("Dock", 7, "com.apple.dock", { x: 0, y: 0, width: 900, height: 700 }, { layer: 20 }),
      window("Helper", 7, "com.apple.dock", fullDisplay, { layer: 0 }),
      window(
        "MenuBarAgent",
        7,
        "com.apple.MenuBarAgent",
        { x: 0, y: 0, width: 900, height: 700 },
        { layer: 0 },
      ),
    ]) {
      refusedForEveryExpected(sceneWith(impostor), seeThrough);
    }
    // An unverified MenuBarAgent overlay refuses the menu bar on every display, as the real one does.
    const agent = window("MenuBarAgent", 7, "com.apple.MenuBarAgent", fullDisplay, { layer: 26 });
    expect(applicationIdentityAtPoint(sceneWith(agent), secondStrip)).toEqual({
      name: "the menu bar",
    });
  });

  it("Node: the real Dock and MenuBarAgent, pinned by executable path, behave as before", () => {
    const dock = window("Dock", 666, "com.apple.dock", fullDisplay, {
      layer: 20,
      systemOverlay: "dock",
    });
    const agent = window("MenuBarAgent", 675, "com.apple.MenuBarAgent", fullDisplay, {
      layer: 26,
      systemOverlay: "menubaragent",
    });
    const scene = sceneWith(agent, dock);
    expect(applicationIdentityAtPoint(scene, seeThrough)).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    expect(canSafelyFallbackHidClick(scene, seeThrough, "Notes", 999)).toEqual({ ok: true });
    expect(applicationIdentityAtPoint(scene, drawnDock)).toEqual({
      name: "Dock",
      bundleId: "com.apple.dock",
    });
    expect(canSafelyFallbackHidClick(scene, drawnDock, "Dock", 999)).toEqual({ ok: true });
    expect(applicationIdentityAtPoint(scene, { x: 30, y: 10 })).toEqual({ name: "the menu bar" });
    expect(applicationIdentityAtPoint(scene, secondStrip)).toEqual({ name: "the menu bar" });
  });

  it("Node: matches a display-wide window to its display within 2 points, as the input script does", () => {
    const dock = window(
      "Dock",
      666,
      "com.apple.dock",
      { ...fullDisplay, y: 1, height: 991 },
      {
        layer: 20,
        systemOverlay: "dock",
      },
    );
    expect(applicationIdentityAtPoint(sceneWith(dock), seeThrough)?.name).toBe("Notes");
    expect(applicationIdentityAtPoint(sceneWith(dock), drawnDock)?.name).toBe("Dock");
    // An unpinned window claiming the Dock never reads as the Dock, at any size.
    const off = window("Dock", 7, "com.apple.dock", { ...fullDisplay, height: 990 }, { layer: 20 });
    expect(applicationIdentityAtPoint(sceneWith(off), seeThrough)?.bundleId).toBeUndefined();
    refusedForEveryExpected(sceneWith(off), seeThrough);
  });

  const cg = (owner: string, pid: number, layer: number, area = fullDisplay) => ({
    ...cgWindow(owner, pid, layer),
    kCGWindowBounds: { X: area.x, Y: area.y, Width: area.width, Height: area.height },
  });
  const jxaBridge = (
    top: ReadonlyArray<Record<string, unknown>>,
    bundles: Record<number, string>,
    paths?: Record<number, string>,
  ) =>
    bridge({
      windows: [
        ...top,
        cg("Window Server", WINDOW_SERVER_PID, 24, { ...fullDisplay, height: 45 }),
        cg("Notes", 100, 0, { x: 100, y: 100, width: 800, height: 600 }),
      ],
      front: { name: "Notes", pid: 100 },
      bundles: { 100: "com.apple.Notes", ...bundles },
      ...(paths === undefined ? {} : { paths }),
      screens: nsLaptop,
    });
  const clickAt = (
    b: ReturnType<typeof bridge>,
    point: { x: number; y: number },
    expected: { application?: string; bundleId?: string },
    extra: Record<string, number> = {},
  ) =>
    replay(b, clickStepsAtPoint(point), {
      forbidPid: 999,
      windowServerPid: WINDOW_SERVER_PID,
      ...extra,
      expectedPointOwner: { ...point, ...expected },
    } as ReplayOptions);
  const JXA_EXPECTED = [
    { bundleId: "com.apple.dock" },
    { bundleId: "com.apple.MenuBarAgent" },
    { application: "Dock", bundleId: "com.apple.dock" },
    { application: "Dock" },
    { application: "MenuBarAgent" },
    { application: "Notes", bundleId: "com.apple.Notes" },
    { application: UNVERIFIED },
  ];
  const refusedInJxa = (b: ReturnType<typeof bridge>, extra: Record<string, number> = {}) => {
    for (const expected of JXA_EXPECTED) {
      const error = refusal(() => clickAt(b, seeThrough, expected, extra));
      expect(error.message).toMatch(
        expected.bundleId === undefined
          ? /point-owner-changed: overlay-refused$/
          : /point-owner-changed: bundle-missing:overlay-refused$/,
      );
    }
    expect(b.posted).toEqual([]);
  };

  it("JXA: a restarted Dock whose binary is not confirmed matches no grant, and the window below is not reached", () => {
    // A stale pid from before the restart, as round 5 passed it, no longer pins anything.
    const stale = { dockPid: 666 };
    refusedInJxa(jxaBridge([cg("Dock", 700, 20)], { 700: "com.apple.dock" }, {}), stale);
    refusedInJxa(
      jxaBridge([cg("Dock", 700, 20)], { 700: "com.apple.dock" }, { 700: "/bin/sleep" }),
      stale,
    );
    // Once the new pid's executable reads as the Dock's, it is pinned again: no cache to go stale.
    const healed = jxaBridge([cg("Dock", 700, 20)], { 700: "com.apple.dock" }, { 700: DOCK_PATH });
    clickAt(healed, seeThrough, { application: "Notes", bundleId: "com.apple.Notes" });
    expect(healed.posted.length).toBeGreaterThan(0);
  });

  it("JXA: an exec -a impostor named Dock or MenuBarAgent claiming the system bundle id is refused for every expected id", () => {
    for (const [owner, layer, id] of [
      ["Dock", 20, "com.apple.dock"],
      ["MenuBarAgent", 26, "com.apple.MenuBarAgent"],
    ] as const) {
      // `ps` shows the system path as argv[0]; the kernel's path is /bin/sleep.
      const paths = { 7: "/bin/sleep", 666: DOCK_PATH, 675: MENU_BAR_AGENT_PATH };
      refusedInJxa(jxaBridge([cg(owner, 7, layer)], { 7: id }, paths));
      // Even handed the impostor's pid the way round 5 read it from `ps`.
      refusedInJxa(jxaBridge([cg(owner, 7, layer)], { 7: id }, paths), {
        dockPid: 7,
        menuBarAgentPid: 7,
      });
    }
  });

  it("JXA: the real Dock and MenuBarAgent, pinned by executable path, behave as before", () => {
    const b = jxaBridge([cg("MenuBarAgent", 675, 26), cg("Dock", 666, 20)], {
      675: "com.apple.MenuBarAgent",
      666: "com.apple.dock",
    });
    clickAt(b, seeThrough, { application: "Notes", bundleId: "com.apple.Notes" });
    expect(b.posted.length).toBeGreaterThan(0);
    b.posted.length = 0;
    clickAt(b, drawnDock, { application: "Dock", bundleId: "com.apple.dock" });
    expect(b.posted.length).toBeGreaterThan(0);
    b.posted.length = 0;
    expect(
      refusal(() => clickAt(b, { x: 30, y: 10 }, { bundleId: "com.apple.Notes" })).message,
    ).toMatch(/point-owner-changed: bundle-missing:strip-refused$/);
    expect(b.posted).toEqual([]);
  });

  it("JXA_WINDOWS_SCRIPT marks only windows whose executable is the system binary", () => {
    const b = bridge({
      windows: [
        cgWindow("Dock", 666, 20),
        cgWindow("MenuBarAgent", 675, 26),
        cgWindow("Dock", 7, 20),
        cgWindow("MenuBarAgent", 8, 26),
        cgWindow("Notes", 100),
      ],
      front: { name: "Notes", pid: 100 },
      bundles: { 666: "com.apple.dock", 675: "com.apple.MenuBarAgent", 7: "com.apple.dock" },
      paths: { 666: DOCK_PATH, 675: MENU_BAR_AGENT_PATH, 7: "/bin/sleep" },
    });
    NodeVM.runInContext(JXA_WINDOWS_SCRIPT, b.ctx);
    const scene = JSON.parse((b.ctx.run as () => string)()) as ScreenScene;
    expect(scene.windows.map((w) => w.systemOverlay)).toEqual([
      "dock",
      "menubaragent",
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("refusal tokens are matched exactly", () => {
  const message = (error: unknown) =>
    error instanceof ComputerUseInputError ? error.message : String(error);
  const hostError = (text: string) => new Error(`execution error: Error: ${text} (-2700)`);
  const caught = (run: () => void) => {
    try {
      run();
    } catch (error) {
      return message(error);
    }
    return undefined;
  };

  it("names the menu bar and the unverified overlay only from their own token", () => {
    expect(
      caught(() =>
        throwIfBundleIdRefusal(hostError("point-owner-changed: bundle-missing:strip-refused"), "x"),
      ),
    ).toMatch(/^Refused input: the target point is in the menu bar/);
    expect(
      caught(() => throwIfBundleIdRefusal(hostError("point-owner-changed: overlay-refused"), "x")),
    ).toMatch(/^Refused input: a window that covers the whole display claims to be the Dock/);
    expect(
      caught(() =>
        throwIfBundleIdRefusal(
          new Error("left-front: drag-path-owner-changed:bundle-missing:overlay-refused"),
          "x",
        ),
      ),
    ).toMatch(/^Stopped partway: a window that covers the whole display/);
    expect(hidSafetyRefusal({ unverifiedOverlay: true }, "Notes", "other").message).toMatch(
      /^Refused input: a window that covers the whole display/,
    );
  });

  it("never reads an owner's name as a token", () => {
    for (const owner of [
      "menu-bar-strip",
      "my-menu-bar-strip-app",
      "owner:strip-refused",
      "strip-refused-ish",
    ]) {
      const error = hostError(`point-owner-changed: ${owner}`);
      expect(caught(() => throwIfBundleIdRefusal(error, "x"))).toBeUndefined();
      expect(caught(() => throwIfPointerRefusal(error, "click", "x"))).toMatch(
        /the window at the target point changed/,
      );
    }
  });

  it("JXA: reports an owner whose name reads like a token as owner:<encoded>", () => {
    for (const owner of ["strip-refused", "overlay-refused", "bundle-missing:strip-refused"]) {
      const b = bridge({
        windows: [cgWindow(owner, 7)],
        front: { name: "Notes", pid: 100 },
        bundles: { 7: "com.example.fake" },
      });
      const error = refusal(() =>
        replay(b, clickStepsAtPoint({ x: 100, y: 100 }), {
          expectedPointOwner: { x: 100, y: 100, application: "Notes" },
        }),
      );
      expect(error.message).toBe(`point-owner-changed: owner:${encodeURIComponent(owner)}`);
      expect(caught(() => throwIfBundleIdRefusal(hostError(error.message), "x"))).toBeUndefined();
    }
    // The frontmost app's name is reported the same way.
    const front = bridge({
      windows: [],
      front: { name: "bundle-missing", pid: 7 },
      bundles: { 7: "com.example.fake" },
    });
    const error = refusal(() =>
      replay(front, [{ type: "key", keyCode: 0, down: true, flags: 0 }], {
        expectedFrontmost: "Notes",
      }),
    );
    expect(error.message).toBe("not-frontmost-app: owner:bundle-missing");
    expect(caught(() => throwIfBundleIdRefusal(hostError(error.message), "x"))).toBeUndefined();
  });
});
