import * as NodeVM from "node:vm";

import type { ComputerUseAction } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appBundleForId,
  appWindowApplication,
  applicationIdentityAtPoint,
  assertExpectedBundleId,
  assertPidBundleId,
  bundleIdResultFields,
  dropGuard,
  frontGuard,
  mirroringAllowed,
  mirroringReplayOptions,
  openArguments,
  ownerGuard,
  parseFrontmost,
  plainBundleId,
  pointGuard,
  rethrowBundleIdRefusal,
  sceneBundleIdForPid,
  throwIfBundleIdRefusal,
  throwIfPointerRefusal,
  windowForCapture,
} from "./computerUseBundleIds.ts";
import {
  bridge,
  cgWindow,
  fullDisplay,
  laptopScreens,
  nsLaptop,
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
  findWindowForApplication,
  type InputStep,
  IPHONE_MIRRORING_BUNDLE_ID,
  JXA_MIRRORING_SCRIPT,
  type MirroringScene,
  mirroringActionSteps,
  mirroringWindowAt,
  type ReplayOptions,
  type ScreenScene,
  type SystemOverlay,
} from "./computerUseSteps.ts";

// A renamed app: its windows say "Notes", its process is another bundle.
const renamedNotesScene: ScreenScene = {
  frontmost: "Finder",
  frontmostBundleId: "com.apple.finder",
  windowServerPid: 412,
  windows: [
    window("Window Server", 412, null, { x: 0, y: 0, width: 1000, height: 24 }, { layer: 24 }),
    window("Notes", 200, "com.example.fake", { x: 0, y: 30, width: 400, height: 400 }),
    window("Notes", 100, "com.apple.Notes", { x: 500, y: 30, width: 400, height: 400 }),
  ],
};

describe("bundle ids the host reports", () => {
  it("reports the bundle id of the window's process under a point", () => {
    expect(applicationIdentityAtPoint(renamedNotesScene, { x: 50, y: 50 })).toEqual({
      name: "Notes",
      bundleId: "com.example.fake",
    });
    expect(applicationIdentityAtPoint(renamedNotesScene, { x: 600, y: 50 })).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
  });

  it("maps a menu-bar hit to the frontmost app's bundle id", () => {
    expect(applicationIdentityAtPoint(renamedNotesScene, { x: 10, y: 5 })).toEqual({
      name: "Finder",
      bundleId: "com.apple.finder",
    });
  });

  it("passes over the display-wide MenuBarAgent overlay as it passes over the Dock's", () => {
    // Read live on macOS 27: MenuBarAgent covers the main display at layer 26.
    const display = { x: 0, y: 0, width: 1512, height: 993 };
    const notes = window("Notes", 100, "com.apple.Notes", {
      x: 100,
      y: 100,
      width: 800,
      height: 600,
    });
    const menuBarScene = (overlay: ReturnType<typeof window>): ScreenScene => ({
      frontmost: "Finder",
      frontmostBundleId: "com.apple.finder",
      screens: [{ frame: display, visible: { x: 0, y: 45, width: 1512, height: 889 } }],
      windowServerPid: 412,
      windows: [
        overlay,
        window("Window Server", 412, null, { x: 0, y: 0, width: 1512, height: 45 }, { layer: 24 }),
        window("Dock", 666, "com.apple.dock", display, { layer: 20, systemOverlay: "dock" }),
        notes,
      ],
    });
    const agent = window("MenuBarAgent", 675, "com.apple.MenuBarAgent", display, {
      layer: 26,
      systemOverlay: "menubaragent",
    });
    const scene = menuBarScene(agent);
    expect(applicationIdentityAtPoint(scene, { x: 700, y: 400 })).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    // The menu bar strip under the overlay matches no grant: no bundle id, not the frontmost app.
    expect(applicationIdentityAtPoint(scene, { x: 5, y: 5 })).toEqual({ name: "the menu bar" });
    // A display-wide window that only takes the name matches no grant; a smaller MenuBarAgent window counts as itself.
    const impostor = window("MenuBarAgent", 7, "com.example.fake", display, { layer: 26 });
    expect(applicationIdentityAtPoint(menuBarScene(impostor), { x: 700, y: 400 })).toEqual({
      name: "an unverified system overlay",
    });
    const popover = window(
      "MenuBarAgent",
      675,
      "com.apple.MenuBarAgent",
      {
        x: 600,
        y: 45,
        width: 300,
        height: 400,
      },
      { layer: 26, systemOverlay: "menubaragent" },
    );
    expect(applicationIdentityAtPoint(menuBarScene(popover), { x: 700, y: 400 })?.name).toBe(
      "MenuBarAgent",
    );
  });

  it("reports a name alone when the process has no bundle id, and nothing off any window", () => {
    const scene: ScreenScene = {
      windows: [window("script", 7, null, { x: 0, y: 0, width: 10, height: 10 })],
    };
    expect(applicationIdentityAtPoint(scene, { x: 1, y: 1 })).toEqual({ name: "script" });
    expect(applicationIdentityAtPoint(scene, { x: 50, y: 50 })).toBeUndefined();
    expect(applicationIdentityAtPoint(undefined, { x: 1, y: 1 })).toBeUndefined();
  });

  it("appWindow picks the window the input actions pick, with its process's bundle id", () => {
    const chosen = findWindowForApplication(renamedNotesScene, "Notes");
    expect(appWindowApplication(renamedNotesScene, "Notes")).toEqual({
      name: chosen?.owner,
      bundleId: chosen?.bundleId,
      pid: chosen?.pid,
    });
    expect(appWindowApplication(renamedNotesScene, "notes")?.bundleId).toBe("com.example.fake");
    expect(appWindowApplication(renamedNotesScene, "Mail")).toBeUndefined();
    expect(appWindowApplication(undefined, "Notes")).toBeUndefined();
  });

  it("drops a bundle id that is not plain reverse-DNS text", () => {
    expect(plainBundleId(" com.apple.Notes ")).toBe("com.apple.Notes");
    expect(plainBundleId("com/apple")).toBeUndefined();
    expect(plainBundleId("")).toBeUndefined();
    expect(plainBundleId(42)).toBeUndefined();
    expect(plainBundleId(`a${".b".repeat(200)}`)).toBeUndefined();
  });

  it("declares bundleIdChecks in status and reports the frontmost bundle id", () => {
    expect(bundleIdResultFields("status", "com.apple.Notes")).toEqual({
      frontmostBundleId: "com.apple.Notes",
      bundleIdChecks: true,
    });
    expect(bundleIdResultFields("status", undefined)).toEqual({ bundleIdChecks: true });
    expect(bundleIdResultFields("click", undefined)).toEqual({});
    expect(
      parseFrontmost('{"frontmostApplication":"Notes","frontmostBundleId":"com.apple.Notes"}'),
    ).toEqual({ name: "Notes", bundleId: "com.apple.Notes" });
    expect(parseFrontmost('{"frontmostApplication":"Notes"}')).toEqual({ name: "Notes" });
    expect(parseFrontmost("not json")).toEqual({});
  });
});

describe("the expected bundle id at the moment of input", () => {
  it("refuses a same-named window whose process has a different bundle id (AC-05)", () => {
    const actual = sceneBundleIdForPid(renamedNotesScene, 200);
    expect(actual).toBe("com.example.fake");
    expect(() => assertExpectedBundleId("com.apple.Notes", actual, "Notes")).toThrow(
      ComputerUseInputError,
    );
    expect(() => assertExpectedBundleId("com.apple.Notes", actual, "Notes")).toThrow(
      /com\.example\.fake/,
    );
    expect(() =>
      assertExpectedBundleId("com.apple.notes", sceneBundleIdForPid(renamedNotesScene, 100), "x"),
    ).not.toThrow();
  });

  it("refuses when the target has no bundle id, and checks nothing when none is expected", () => {
    expect(() => assertExpectedBundleId("com.apple.Notes", undefined, "Notes")).toThrow(
      /no bundle id/,
    );
    expect(() => assertExpectedBundleId(undefined, "com.example.fake", "Notes")).not.toThrow();
    expect(() => assertExpectedBundleId(undefined, undefined, "Notes")).not.toThrow();
  });

  it("adds a bundle id to the owner guard only when one is expected", () => {
    const point = { x: 1, y: 2 };
    expect(ownerGuard("expectedPointOwner", point, undefined, undefined)).toEqual({});
    expect(ownerGuard("expectedPointOwner", point, "Notes", undefined, { windowId: 5 })).toEqual({
      expectedPointOwner: { x: 1, y: 2, application: "Notes", windowId: 5 },
    });
    expect(ownerGuard("expectedDropOwner", point, undefined, "com.apple.Notes")).toEqual({
      expectedDropOwner: { x: 1, y: 2, bundleId: "com.apple.Notes" },
    });
  });

  it("builds each action's guards from its app name and expected bundle ids", () => {
    const point = { x: 1, y: 2 };
    expect(pointGuard(point, { application: "Notes" })).toEqual({
      expectedPointOwner: { x: 1, y: 2, application: "Notes" },
    });
    const drag = {
      kind: "drag" as const,
      fromX: 1,
      fromY: 1,
      toX: 2,
      toY: 2,
      application: "Notes",
      expectedBundleId: "com.apple.Notes",
    };
    expect(dropGuard(point, drag)).toEqual({
      expectedDropOwner: { x: 1, y: 2, application: "Notes", bundleId: "com.apple.Notes" },
    });
    expect(dropGuard(point, { ...drag, toBundleId: "com.apple.finder" })).toEqual({
      expectedDropOwner: { x: 1, y: 2, application: "Notes", bundleId: "com.apple.finder" },
    });
    expect(frontGuard({ application: "Notes" })).toEqual({ expectedFrontmost: "Notes" });
    expect(frontGuard({ expectedBundleId: "com.apple.Notes" })).toEqual({
      expectedFrontmostBundleId: "com.apple.Notes",
    });
    expect(frontGuard({})).toEqual({});
  });

  it("refuses an Accessibility target whose pid reports another bundle id", () => {
    const target = { application: "Notes", expectedBundleId: "com.apple.Notes" };
    expect(() => assertPidBundleId(renamedNotesScene, 200, target)).toThrow(/com\.example\.fake/);
    expect(() => assertPidBundleId(renamedNotesScene, 100, target)).not.toThrow();
    expect(() => assertPidBundleId(renamedNotesScene, 999, target)).toThrow(/no bundle id/);
    expect(() => assertPidBundleId(undefined, 200, { application: "Notes" })).not.toThrow();
    const other = new Error("point-owner-changed: Mail");
    expect(() => rethrowBundleIdRefusal("Notes")(other)).toThrow(other);
  });

  it("names the cause when the replay refused on a bundle id", () => {
    const refused = (message: string) => {
      try {
        throwIfBundleIdRefusal(new Error(message), "Notes");
        return undefined;
      } catch (error) {
        return error;
      }
    };
    expect(refused("point-owner-changed: bundle-mismatch:com.example.fake")).toBeInstanceOf(
      ComputerUseInputError,
    );
    expect(String(refused("not-frontmost: not-frontmost-app: bundle-missing"))).toMatch(
      /no bundle id/,
    );
    expect(refused("point-owner-changed: Mail")).toBeUndefined();
    expect(refused("type-uncertain: not-frontmost-app: bundle-missing")).toBeUndefined();
  });

  it("says part of the input may have arrived when the replay stopped after posting", () => {
    const message = (text: string) => {
      try {
        throwIfBundleIdRefusal(new Error(text), "Notes");
      } catch (error) {
        return error instanceof ComputerUseInputError ? error.message : String(error);
      }
      return "";
    };
    const partial = message("left-front: not-frontmost-app: bundle-mismatch:com.example.fake");
    expect(partial).toMatch(/part of the input may have arrived/i);
    expect(partial).toMatch(/com\.example\.fake/);
    expect(partial).toMatch(/computer_screenshot/);
    expect(partial).not.toMatch(/^Refused input/);
    expect(message("left-front: drop-owner-changed:bundle-missing")).toMatch(
      /part of the input may have arrived/i,
    );
    const none = message("not-frontmost: not-frontmost-app: bundle-mismatch:com.example.fake");
    expect(none).toMatch(/^Refused input to "Notes"/);
    expect(none).not.toMatch(/may have arrived/);
  });

  it("keeps iPhone Mirroring out of an action that expects another bundle", () => {
    expect(mirroringAllowed({ kind: "click", x: 1, y: 1 })).toBe(true);
    expect(
      mirroringAllowed({
        kind: "click",
        x: 1,
        y: 1,
        expectedBundleId: "com.apple.ScreenContinuity",
      }),
    ).toBe(true);
    expect(mirroringAllowed({ kind: "key", keys: "a", expectedBundleId: "com.apple.Notes" })).toBe(
      false,
    );
    expect(
      mirroringAllowed({
        kind: "drag",
        fromX: 1,
        fromY: 1,
        toX: 2,
        toY: 2,
        expectedBundleId: "com.apple.ScreenContinuity",
        toBundleId: "com.apple.Notes",
      }),
    ).toBe(false);
  });

  it("opens by bundle id with open -b, and by name as before", () => {
    expect(openArguments({ kind: "open", application: "Code" })).toEqual(["-a", "Code"]);
    expect(
      openArguments({ kind: "open", application: "Code", bundleId: "com.microsoft.VSCode" }),
    ).toEqual(["-b", "com.microsoft.VSCode"]);
  });

  it("finds an installed bundle by its id through Launch Services", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const path = await appBundleForId(async (_file, args) => {
      calls.push(args);
      return "/Applications/Visual Studio Code.app\n";
    }, "com.microsoft.VSCode");
    expect(path).toBe("/Applications/Visual Studio Code.app");
    expect(calls[0]?.at(-1)).toBe("com.microsoft.VSCode");
    expect(await appBundleForId(async () => "", "com.microsoft.VSCode")).toBeUndefined();
    expect(await appBundleForId(async () => "relative.app", "com.x")).toBeUndefined();
  });
});

describe("JXA_INPUT_SCRIPT bundle id guards", () => {
  const click = clickStepsAtPoint({ x: 100, y: 100 });
  const renamed = () =>
    bridge({
      windows: [cgWindow("Notes", 200)],
      front: { name: "Finder", pid: 50 },
      bundles: { 200: "com.example.fake", 50: "com.apple.finder" },
    });

  it("refuses a click on a same-named window from another bundle and posts nothing (AC-05)", () => {
    const b = renamed();
    expect(() =>
      replay(b, click, {
        forbidPid: 999,
        expectedPointOwner: { x: 100, y: 100, application: "Notes", bundleId: "com.apple.Notes" },
      }),
    ).toThrow(/point-owner-changed: bundle-mismatch:com\.example\.fake/);
    expect(b.posted).toEqual([]);
  });

  it("refuses when the target process has no bundle id", () => {
    const b = bridge({
      windows: [cgWindow("Notes", 200)],
      front: { name: "Finder", pid: 50 },
      bundles: { 200: null },
    });
    expect(() =>
      replay(b, click, { expectedPointOwner: { x: 100, y: 100, bundleId: "com.apple.Notes" } }),
    ).toThrow(/bundle-missing/);
    expect(b.posted).toEqual([]);
  });

  it("clicks when the bundle id matches, case aside, and reports the frontmost bundle id", () => {
    const b = bridge({
      windows: [cgWindow("Notes", 100)],
      front: { name: "Notes", pid: 100 },
      bundles: { 100: "com.apple.Notes" },
    });
    const out = replay(b, click, {
      forbidPid: 999,
      expectedPointOwner: { x: 100, y: 100, bundleId: "com.apple.notes" },
    });
    expect(JSON.parse(out)).toEqual({
      frontmostApplication: "Notes",
      frontmostBundleId: "com.apple.Notes",
    });
    expect(b.posted.length).toBeGreaterThan(0);
  });

  it("keeps the old name-only behaviour when no bundle id is expected", () => {
    const b = renamed();
    replay(b, click, {
      forbidPid: 999,
      expectedPointOwner: { x: 100, y: 100, application: "Notes" },
    });
    expect(b.posted.length).toBeGreaterThan(0);
  });

  it("checks a menu-bar hit against the frontmost app's bundle id", () => {
    const b = bridge({
      windows: [cgWindow("Window Server", 412, 24)],
      front: { name: "Notes", pid: 200 },
      bundles: { 200: "com.example.fake" },
    });
    expect(() =>
      replay(b, click, {
        windowServerPid: 412,
        expectedPointOwner: { x: 10, y: 5, bundleId: "com.apple.Notes" },
      }),
    ).toThrow(/bundle-mismatch:com\.example\.fake/);
    expect(b.posted).toEqual([]);
  });

  it("passes over the display-wide MenuBarAgent overlay at the moment of input", () => {
    const cg = (owner: string, pid: number, layer: number, bounds: Record<string, number>) => ({
      ...cgWindow(owner, pid, layer),
      kCGWindowBounds: bounds,
    });
    const display = { X: 0, Y: 0, Width: 1512, Height: 993 };
    const b = bridge({
      windows: [
        cg("MenuBarAgent", 675, 26, display),
        cg("Window Server", 412, 24, { X: 0, Y: 0, Width: 1512, Height: 45 }),
        cg("Dock", 666, 20, display),
        cg("Notes", 100, 0, { X: 100, Y: 100, Width: 800, Height: 600 }),
      ],
      front: { name: "Finder", pid: 50 },
      bundles: {
        675: "com.apple.MenuBarAgent",
        666: "com.apple.dock",
        100: "com.apple.Notes",
        50: "com.apple.finder",
      },
      screens: [
        {
          frame: { origin: { x: 0, y: 0 }, size: { width: 1512, height: 993 } },
          visibleFrame: { origin: { x: 0, y: 59 }, size: { width: 1512, height: 889 } },
        },
      ],
    });
    replay(b, clickStepsAtPoint({ x: 700, y: 400 }), {
      forbidPid: 999,
      expectedPointOwner: { x: 700, y: 400, application: "Notes", bundleId: "com.apple.Notes" },
    });
    expect(b.posted.length).toBeGreaterThan(0);
    b.posted.length = 0;
    // The menu bar strip under the overlay matches no grant, the frontmost app's included.
    expect(() =>
      replay(b, clickStepsAtPoint({ x: 5, y: 5 }), {
        forbidPid: 999,
        windowServerPid: 412,
        expectedPointOwner: { x: 5, y: 5, bundleId: "com.apple.finder" },
      }),
    ).toThrow(/point-owner-changed: bundle-missing:strip-refused/);
    expect(b.posted).toEqual([]);
  });

  it("does not pass over a display-wide window that only takes the MenuBarAgent name", () => {
    const display = { X: 0, Y: 0, Width: 1512, Height: 993 };
    const b = bridge({
      windows: [
        { ...cgWindow("MenuBarAgent", 7, 26), kCGWindowBounds: display },
        { ...cgWindow("Notes", 100), kCGWindowBounds: { X: 100, Y: 100, Width: 800, Height: 600 } },
      ],
      front: { name: "Finder", pid: 50 },
      bundles: { 7: "com.example.fake", 100: "com.apple.Notes" },
      screens: [
        {
          frame: { origin: { x: 0, y: 0 }, size: { width: 1512, height: 993 } },
          visibleFrame: { origin: { x: 0, y: 59 }, size: { width: 1512, height: 889 } },
        },
      ],
    });
    expect(() =>
      replay(b, clickStepsAtPoint({ x: 700, y: 400 }), {
        forbidPid: 999,
        expectedPointOwner: { x: 700, y: 400, application: "Notes", bundleId: "com.apple.Notes" },
      }),
    ).toThrow(/point-owner-changed: bundle-missing:overlay-refused/);
    expect(b.posted).toEqual([]);
  });

  it("refuses keys when the frontmost app has another bundle id", () => {
    const b = bridge({
      windows: [],
      front: { name: "Notes", pid: 200 },
      bundles: { 200: "com.example.fake" },
    });
    const keys: Array<InputStep> = [
      { type: "key", keyCode: 0, down: true, flags: 0 },
      { type: "key", keyCode: 0, down: false, flags: 0 },
    ];
    expect(() =>
      replay(b, keys, {
        forbidPid: 999,
        expectedFrontmost: "Notes",
        expectedFrontmostBundleId: "com.apple.Notes",
      }),
    ).toThrow(/not-frontmost-app: bundle-mismatch:com\.example\.fake/);
    expect(b.posted).toEqual([]);
  });

  it("refuses a drag when an endpoint is a same-named window from another bundle", () => {
    const b = bridge({
      windows: [cgWindow("Notes", 200)],
      front: { name: "Finder", pid: 50 },
      bundles: { 200: "com.example.fake" },
    });
    const owner = { x: 100, y: 100, application: "Notes", bundleId: "com.apple.Notes" };
    expect(() =>
      replay(b, clickStepsAtPoint({ x: 100, y: 100 }), {
        expectedPointOwner: owner,
        expectedDropOwner: { ...owner, x: 300, y: 300 },
      }),
    ).toThrow(/bundle-mismatch/);
    expect(b.posted).toEqual([]);
  });
});

describe("JXA_WINDOWS_SCRIPT bundle ids", () => {
  it("reports each window's bundle id from its process and the frontmost bundle id", () => {
    const b = bridge({
      windows: [cgWindow("Notes", 200), cgWindow("Notes", 100), cgWindow("tool", 7)],
      front: { name: "Notes", pid: 100 },
      bundles: { 200: "com.example.fake", 100: "com.apple.Notes", 7: null },
    });
    NodeVM.runInContext(JXA_WINDOWS_SCRIPT, b.ctx);
    const scene = JSON.parse((b.ctx.run as () => string)()) as ScreenScene;
    expect(scene.windows.map((w) => w.bundleId ?? null)).toEqual([
      "com.example.fake",
      "com.apple.Notes",
      null,
    ]);
    expect(scene.frontmostBundleId).toBe("com.apple.Notes");
  });
});

// Moved from computerUseSteps.test.ts (file size): system windows are now read by identity.
describe("applicationAtPoint", () => {
  const window = (
    owner: string | null,
    x: number,
    y: number,
    layer = 0,
    alpha = 1,
    width = 400,
    height = 300,
  ) => ({ owner, layer, alpha, x, y, width, height });
  const at = (windows: ReadonlyArray<ReturnType<typeof window>>, x: number, y: number) =>
    applicationAtPoint({ frontmost: "Notes", windows, screens, windowServerPid: 88 }, { x, y });
  // A 1512x982 display: menu bar 0..33, Dock drawn below 930.
  const laptopScreen = {
    frame: { x: 0, y: 0, width: 1512, height: 982 },
    visible: { x: 0, y: 34, width: 1512, height: 896 },
  };
  const screens = [laptopScreen];
  const menuBar = { ...window("Window Server", 0, 0, 24, 1, 1512, 33), pid: 88 };
  const dock = {
    ...window("Dock", 0, 0, 20, 1, 1512, 982),
    bundleId: "com.apple.dock",
    pid: 66,
    systemOverlay: "dock" as const,
  };

  it("picks the topmost visible window that contains the point", () => {
    const windows = [
      window("Invisible", 0, 0, 0, 0),
      window("Notes", 500, 500),
      window("Terminal", 0, 40),
      window("Finder", 0, 40),
    ];
    expect(at(windows, 10, 50)).toBe("Terminal");
    expect(at(windows, 600, 600)).toBe("Notes");
    expect(at(windows, 450, 450)).toBeUndefined();
  });

  it("counts windows above the normal layer as their own app", () => {
    const banner = window("Notification Center", 1100, 40, 23, 1, 360, 80);
    const overlay = window("Persi", 0, 40, 1000, 1, 200, 200);
    const windows = [overlay, banner, window("Terminal", 0, 0, 0, 1, 1512, 982)];
    expect(at(windows, 1200, 60)).toBe("Notification Center");
    expect(at(windows, 50, 60)).toBe("Persi");
    expect(at(windows, 600, 600)).toBe("Terminal");
  });

  it("reads the menu bar as the frontmost app's menus", () => {
    const windows = [menuBar, dock, window("Terminal", 0, 0, 0, 1, 1512, 982)];
    expect(at(windows, 100, 10)).toBe("Notes");
    expect(
      applicationAtPoint({ windows, screens, windowServerPid: 88 }, { x: 100, y: 10 }),
    ).toBeUndefined();
  });

  it("passes over other Window Server windows such as the cursor", () => {
    const cursor = { ...window("Window Server", 90, 90, 2147483630, 1, 32, 32), pid: 88 };
    expect(at([cursor, window("Terminal", 0, 40)], 100, 100)).toBe("Terminal");
  });

  it("counts the Dock only where it is drawn", () => {
    const windows = [menuBar, dock, window("Terminal", 0, 0, 0, 1, 1512, 982)];
    expect(at(windows, 700, 950)).toBe("Dock");
    expect(at(windows, 700, 500)).toBe("Terminal");
    // The row between the menu bar and the visible frame is not the Dock.
    expect(at(windows, 700, 33)).toBe("Terminal");
  });

  it("treats the far edges as outside the window", () => {
    expect(at([window("Notes", 0, 40)], 400, 50)).toBeUndefined();
    expect(at([window("Notes", 0, 40)], 399, 339)).toBe("Notes");
  });

  it("does not report a window without an owner name", () => {
    expect(at([window(null, 0, 40)], 1, 41)).toBeUndefined();
  });
});

describe("iPhone Mirroring at the moment of input", () => {
  const MIRRORING_PID = 300;
  const mirroringArea = { x: 600, y: 100, width: 360, height: 760 };
  const sceneWindow = (
    owner: string,
    pid: number,
    bundleId: string | undefined,
    area: { x: number; y: number; width: number; height: number },
    layer = 0,
  ) => ({ owner, pid, bundleId, layer, alpha: 1, mirroring: pid === MIRRORING_PID, ...area });
  const mirroringScene = (overlay: SystemOverlay | undefined): MirroringScene => ({
    frontmostBundleId: IPHONE_MIRRORING_BUNDLE_ID,
    windowServerPid: WINDOW_SERVER_PID,
    screens: laptopScreens,
    windows: [
      {
        ...sceneWindow("MenuBarAgent", 675, "com.apple.MenuBarAgent", fullDisplay, 26),
        systemOverlay: overlay,
      },
      sceneWindow(
        "Window Server",
        WINDOW_SERVER_PID,
        undefined,
        { ...fullDisplay, height: 45 },
        24,
      ),
      { ...sceneWindow("Dock", 666, "com.apple.dock", fullDisplay, 20), systemOverlay: "dock" },
      sceneWindow("iPhone Mirroring", MIRRORING_PID, IPHONE_MIRRORING_BUNDLE_ID, mirroringArea),
    ],
  });

  it("finds the Mirroring window under macOS 27's MenuBarAgent overlay only when it runs the system binary", () => {
    expect(mirroringWindowAt(mirroringScene("menubaragent"), { x: 700, y: 400 })).toEqual(
      mirroringArea,
    );
    expect(mirroringWindowAt(mirroringScene(undefined), { x: 700, y: 400 })).toBeUndefined();
  });

  it("reports each window's pid and bundle id from JXA_MIRRORING_SCRIPT", () => {
    const b = bridge({
      windows: [cgWindow("MenuBarAgent", 675, 26), cgWindow("iPhone Mirroring", MIRRORING_PID)],
      front: { name: "iPhone Mirroring", pid: MIRRORING_PID },
      bundles: { 675: "com.apple.MenuBarAgent", [MIRRORING_PID]: IPHONE_MIRRORING_BUNDLE_ID },
    });
    NodeVM.runInContext(JXA_MIRRORING_SCRIPT, b.ctx);
    const scene = JSON.parse(
      (b.ctx.run as (argv: Array<string>) => string)([IPHONE_MIRRORING_BUNDLE_ID]),
    ) as MirroringScene;
    expect(scene.windows.map((w) => [w.pid, w.bundleId, w.mirroring, w.systemOverlay])).toEqual([
      [675, "com.apple.MenuBarAgent", false, "menubaragent"],
      [MIRRORING_PID, IPHONE_MIRRORING_BUNDLE_ID, true, undefined],
    ]);
  });

  const display = { X: 0, Y: 0, Width: 1512, Height: 993 };
  const mirroringCg = {
    ...cgWindow("iPhone Mirroring", MIRRORING_PID),
    kCGWindowBounds: { X: 600, Y: 100, Width: 360, Height: 760 },
  };
  const mirroringBridge = (top: Array<Record<string, unknown>>, frontPid = MIRRORING_PID) =>
    bridge({
      windows: [...top, mirroringCg, { ...cgWindow("Finder", 50), kCGWindowBounds: display }],
      front: { name: frontPid === 999 ? "Persi" : "iPhone Mirroring", pid: frontPid },
      bundles: {
        [MIRRORING_PID]: IPHONE_MIRRORING_BUNDLE_ID,
        999: "com.example.persi",
        100: "com.apple.Notes",
        50: "com.apple.finder",
      },
      screens: nsLaptop,
    });
  const tap = { kind: "click" as const, x: 700, y: 400 };
  const planFor = (action: ComputerUseAction) =>
    mirroringActionSteps(
      action,
      { width: 1512, height: 993 },
      { scene: mirroringScene("menubaragent") },
    )!;
  const cover = (owner: string, pid: number) => ({
    ...cgWindow(owner, pid),
    kCGWindowBounds: { X: 650, Y: 350, Width: 100, Height: 100 },
  });

  it("checks the point and drop as iPhone Mirroring's, by pid, and never Persi", () => {
    const click = mirroringReplayOptions(planFor(tap), 999);
    expect(click).toEqual({
      forbidPid: 999,
      expectedPointOwner: { x: 700, y: 400, bundleId: IPHONE_MIRRORING_BUNDLE_ID },
    });
    const drag = { kind: "drag" as const, fromX: 700, fromY: 400, toX: 700, toY: 700 };
    expect(mirroringReplayOptions(planFor(drag), 999)).toEqual({
      forbidPid: 999,
      expectedPointOwner: { x: 700, y: 400, bundleId: IPHONE_MIRRORING_BUNDLE_ID },
      expectedDropOwner: { x: 700, y: 700, bundleId: IPHONE_MIRRORING_BUNDLE_ID },
    });
    expect(mirroringReplayOptions({}, 999)).toEqual({ forbidPid: 999 });
  });

  it("refuses a tap that Persi or another app covers at the moment of input", () => {
    const plan = planFor(tap);
    const options = { ...mirroringReplayOptions(plan, 999), windowServerPid: WINDOW_SERVER_PID };
    const overPersi = mirroringBridge([cover("Persi", 999)]);
    expect(() => replay(overPersi, plan.steps, options)).toThrow(/forbidden-pid:999/);
    expect(overPersi.posted).toEqual([]);
    const overNotes = mirroringBridge([cover("Notes", 100)]);
    expect(() => replay(overNotes, plan.steps, options)).toThrow(
      /bundle-mismatch:com\.apple\.Notes/,
    );
    expect(overNotes.posted).toEqual([]);
    const clear = mirroringBridge([]);
    replay(clear, plan.steps, options);
    expect(clear.posted.some((event) => event.type === 1)).toBe(true);
  });

  it("refuses a drag whose drop point Persi covers before pressing", () => {
    const plan = planFor({ kind: "drag", fromX: 700, fromY: 200, toX: 700, toY: 400 });
    const b = mirroringBridge([cover("Persi", 999)]);
    expect(() => replay(b, plan.steps, mirroringReplayOptions(plan, 999))).toThrow(
      /drop-owner-changed/,
    );
    expect(b.posted.filter((event) => event.type !== 5)).toEqual([]);
  });

  it("waits for iPhone Mirroring to come forward before checking Persi in front", () => {
    let front = 999;
    const b = bridge({
      windows: [mirroringCg],
      front: {
        get name() {
          return front === 999 ? "Persi" : "iPhone Mirroring";
        },
        get pid() {
          return front;
        },
      },
      bundles: { [MIRRORING_PID]: IPHONE_MIRRORING_BUNDLE_ID, 999: "com.example.persi" },
      screens: nsLaptop,
    });
    b.ctx.delay = () => {
      front = MIRRORING_PID;
    };
    const plan = planFor(tap);
    replay(b, plan.steps, mirroringReplayOptions(plan, 999));
    expect(b.posted.some((event) => event.type === 1)).toBe(true);
  });
});

describe("refusals when expectedBundleId comes without an app name", () => {
  const refusal = (message: string, verb: "click" | "scroll" | "drag" | "move") => {
    try {
      throwIfPointerRefusal(new Error(message), verb, undefined);
      return undefined;
    } catch (error) {
      return error;
    }
  };

  it("names the cause instead of saying Persi is in front", () => {
    for (const verb of ["click", "scroll", "drag", "move"] as const) {
      const unknown = refusal("not-frontmost: point-owner-changed: unknown", verb);
      expect(unknown).toBeInstanceOf(ComputerUseInputError);
      expect(String(unknown)).not.toMatch(/Persi is in front/);
      expect(String(unknown)).toMatch(/computer_screenshot/);
      expect(String(refusal("point-owner-changed: forbidden-pid:999", verb))).toMatch(
        /on Persi itself/,
      );
      expect(String(refusal("forbidden-frontmost-pid: 999", verb))).toMatch(/Persi is in front/);
    }
    expect(String(refusal("left-front: drop-owner-changed:window-moved", "drag"))).toMatch(
      /may have arrived/,
    );
    expect(refusal("human-moved", "click")).toBeUndefined();
  });

  it("reports a bundle id outside the plain pattern as it is, whole", () => {
    const b = bridge({
      windows: [cgWindow("Notes", 200)],
      front: { name: "Finder", pid: 50 },
      bundles: { 200: " /evil id(x)" },
    });
    let error: unknown;
    try {
      replay(b, clickStepsAtPoint({ x: 100, y: 100 }), {
        expectedPointOwner: { x: 100, y: 100, bundleId: "com.apple.Notes" },
      });
    } catch (caught) {
      error = caught;
    }
    expect(b.posted).toEqual([]);
    const wrapped = new Error(`execution error: Error: ${(error as Error).message} (-2700)`);
    expect(() => throwIfBundleIdRefusal(wrapped, undefined)).toThrow(
      'has bundle id " /evil id(x)", not the one that was allowed',
    );
  });
});

describe("a window capture pinned to a bundle id", () => {
  it("captures the same-named window of the expected bundle, and refuses when there is none", () => {
    expect(windowForCapture(renamedNotesScene, "Notes", undefined)?.bundleId).toBe(
      "com.example.fake",
    );
    expect(windowForCapture(renamedNotesScene, "Notes", "com.apple.notes")?.pid).toBe(100);
    expect(() => windowForCapture(renamedNotesScene, "Notes", "com.apple.Mail")).toThrow(
      ComputerUseInputError,
    );
    expect(() => windowForCapture(renamedNotesScene, "Notes", "com.apple.Mail")).toThrow(
      /com\.apple\.Mail/,
    );
    expect(windowForCapture(renamedNotesScene, "Mail", "com.apple.Mail")).toBeUndefined();
  });
});

// macOS 27 draws the menu titles and the status items (clock, Wi-Fi, other
// apps' icons, Persi's own tray icon) in the Window Server menu bar strip under
// MenuBarAgent's display-wide overlay. They are not windows of their own, so
// no grant can tell whose item a strip point is: every strip point is refused
// while such an overlay is on any display.
