import * as NodeVM from "node:vm";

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
  openArguments,
  ownerGuard,
  parseFrontmost,
  plainBundleId,
  pointGuard,
  rethrowBundleIdRefusal,
  sceneBundleIdForPid,
  throwIfBundleIdRefusal,
} from "./computerUseBundleIds.ts";
import { JXA_INPUT_SCRIPT, JXA_WINDOWS_SCRIPT } from "./computerUseJxaScripts.ts";
import {
  clickStepsAtPoint,
  ComputerUseInputError,
  findWindowForApplication,
  type InputStep,
  type ReplayOptions,
  type ScreenScene,
} from "./computerUseSteps.ts";

const window = (
  owner: string,
  pid: number,
  bundleId: string | null,
  bounds: { x: number; y: number; width: number; height: number },
  extra: { layer?: number; windowId?: number } = {},
) => ({
  owner,
  pid,
  bundleId,
  layer: extra.layer ?? 0,
  alpha: 1,
  windowId: extra.windowId ?? pid * 10,
  ...bounds,
});

// A renamed app: its windows say "Notes", its process is another bundle.
const renamedNotesScene: ScreenScene = {
  frontmost: "Finder",
  frontmostBundleId: "com.apple.finder",
  windows: [
    window("Window Server", 0, null, { x: 0, y: 0, width: 1000, height: 24 }, { layer: 24 }),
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
      windows: [
        overlay,
        window("Window Server", 0, null, { x: 0, y: 0, width: 1512, height: 45 }, { layer: 24 }),
        window("Dock", 666, "com.apple.dock", display, { layer: 20 }),
        notes,
      ],
    });
    const agent = window("MenuBarAgent", 675, "com.apple.MenuBarAgent", display, { layer: 26 });
    const scene = menuBarScene(agent);
    expect(applicationIdentityAtPoint(scene, { x: 700, y: 400 })).toEqual({
      name: "Notes",
      bundleId: "com.apple.Notes",
    });
    expect(applicationIdentityAtPoint(scene, { x: 5, y: 5 })).toEqual({
      name: "Finder",
      bundleId: "com.apple.finder",
    });
    // An app that only takes the name, or a MenuBarAgent window smaller than the display, counts as itself.
    const impostor = window("MenuBarAgent", 7, "com.example.fake", display, { layer: 26 });
    expect(applicationIdentityAtPoint(menuBarScene(impostor), { x: 700, y: 400 })).toEqual({
      name: "MenuBarAgent",
      bundleId: "com.example.fake",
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
      { layer: 26 },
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

// A JXA bridge for the input and windows scripts: windows, the frontmost app
// and each process's bundle id, with every posted event recorded.
function bridge(options: {
  readonly windows: ReadonlyArray<Record<string, unknown>>;
  readonly front: { name: string; pid: number };
  readonly bundles: Record<number, string | null>;
  readonly screens?: ReadonlyArray<{
    frame: { origin: { x: number; y: number }; size: { width: number; height: number } };
    visibleFrame: { origin: { x: number; y: number }; size: { width: number; height: number } };
  }>;
}) {
  const posted: Array<Record<string, unknown>> = [];
  const bundleOf = (pid: number) => {
    const id = options.bundles[pid];
    if (id === undefined) return { isNil: () => true };
    return {
      isNil: () => false,
      bundleIdentifier: id === null ? { isNil: () => true } : { isNil: () => false, js: id },
    };
  };
  const ctx = NodeVM.createContext({
    ObjC: {
      import: () => undefined,
      bindFunction: () => undefined,
      deepUnwrap: (v: unknown) => v,
      castRefToObject: (v: unknown) => v,
    },
    $: {
      NSScreen: {
        screens: {
          isNil: () => false,
          count: options.screens?.length ?? 0,
          objectAtIndex: (i: number) => options.screens?.[i],
        },
      },
      NSRunningApplication: {
        runningApplicationWithProcessIdentifier: (pid: number) => bundleOf(pid),
      },
      NSWorkspace: {
        sharedWorkspace: {
          get frontmostApplication() {
            return {
              isNil: () => false,
              localizedName: { js: options.front.name },
              processIdentifier: options.front.pid,
              bundleIdentifier: bundleOf(options.front.pid).bundleIdentifier ?? {
                isNil: () => true,
              },
            };
          },
        },
      },
      CGWindowListCopyWindowInfo: () => options.windows,
      CGEventSourceSecondsSinceLastEventType: () => 1,
      CGEventCreate: () => null,
      CGEventCreateKeyboardEvent: (_: unknown, keyCode: number, down: boolean) => ({
        keyCode,
        down,
      }),
      CGEventCreateMouseEvent: (_: unknown, type: number, point: { x: number; y: number }) => ({
        type,
        x: point.x,
        y: point.y,
      }),
      CGEventSetIntegerValueField: () => undefined,
      CGEventSetFlags: () => undefined,
      CGEventPost: (_: number, event: Record<string, unknown>) => posted.push({ ...event }),
      CGEventPostToPid: (pid: number, event: Record<string, unknown>) =>
        posted.push({ pid, ...event }),
    },
    delay: () => undefined,
  });
  return { ctx, posted };
}

const cgWindow = (owner: string, pid: number, layer = 0) => ({
  kCGWindowOwnerName: owner,
  kCGWindowOwnerPID: pid,
  kCGWindowNumber: pid * 10,
  kCGWindowLayer: layer,
  kCGWindowAlpha: 1,
  kCGWindowBounds: { X: 0, Y: 0, Width: 500, Height: 500 },
});

function replay(
  b: ReturnType<typeof bridge>,
  steps: ReadonlyArray<InputStep>,
  options: ReplayOptions,
) {
  NodeVM.runInContext(JXA_INPUT_SCRIPT, b.ctx);
  return (b.ctx.run as (argv: Array<string>) => string)([
    JSON.stringify(steps),
    JSON.stringify(options),
  ]);
}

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
      windows: [cgWindow("Window Server", 0, 24)],
      front: { name: "Notes", pid: 200 },
      bundles: { 200: "com.example.fake" },
    });
    expect(() =>
      replay(b, click, { expectedPointOwner: { x: 10, y: 5, bundleId: "com.apple.Notes" } }),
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
        cg("Window Server", 0, 24, { X: 0, Y: 0, Width: 1512, Height: 45 }),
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
    replay(b, clickStepsAtPoint({ x: 5, y: 5 }), {
      forbidPid: 999,
      expectedPointOwner: { x: 5, y: 5, bundleId: "com.apple.finder" },
    });
    expect(b.posted.length).toBeGreaterThan(0);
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
    ).toThrow(/point-owner-changed/);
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
