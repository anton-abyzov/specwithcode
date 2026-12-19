/**
 * Test helpers shared by the computer-use test files: scene windows as
 * `JXA_WINDOWS_SCRIPT` reports them, and a JXA bridge that runs the input,
 * windows and mirroring scripts in a Node VM with every posted event recorded.
 * Not a test file itself, so it is only loaded by the tests that import it.
 */
import * as NodeVM from "node:vm";

import { JXA_INPUT_SCRIPT } from "./computerUseJxaScripts.ts";
import type { InputStep, ReplayOptions, SystemOverlay } from "./computerUseSteps.ts";

/** The Dock's and MenuBarAgent's executables on the sealed system volume. */
export const DOCK_PATH = "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock";
export const MENU_BAR_AGENT_PATH =
  "/System/Library/CoreServices/MenuBarAgent.app/Contents/MacOS/MenuBarAgent";
/** In every fixture the real Dock runs as pid 666 and the real MenuBarAgent as pid 675. */
export const SYSTEM_PATHS: Readonly<Record<number, string>> = {
  666: DOCK_PATH,
  675: MENU_BAR_AGENT_PATH,
};

/**
 * The `$` members the scripts read a pid's executable path through: a bound
 * `proc_pidpath` that reports `paths[pid]`, or fails (0) for any other pid.
 */
export const pidPathBridge = (paths: Readonly<Record<number, string>>) => ({
  NSUTF8StringEncoding: 4,
  NSMutableData: {
    dataWithLength: () => ({ mutableBytes: { path: "" }, setLength: () => undefined }),
  },
  NSString: {
    alloc: {
      initWithDataEncoding: (data: { mutableBytes: { path: string } }) => ({
        isNil: () => false,
        js: data.mutableBytes.path,
      }),
    },
  },
  proc_pidpath: (pid: number, bytes: { path: string }) => {
    bytes.path = paths[pid] ?? "";
    return bytes.path.length;
  },
});

/** A scene window as `JXA_WINDOWS_SCRIPT` reports it. */
export const sceneWindow = (
  owner: string,
  pid: number,
  bundleId: string | null,
  bounds: { x: number; y: number; width: number; height: number },
  extra: { layer?: number; windowId?: number; systemOverlay?: SystemOverlay } = {},
) => ({
  owner,
  pid,
  bundleId,
  layer: extra.layer ?? 0,
  alpha: 1,
  windowId: extra.windowId ?? pid * 10,
  ...(extra.systemOverlay === undefined ? {} : { systemOverlay: extra.systemOverlay }),
  ...bounds,
});

/**
 * A JXA bridge for the input, windows and mirroring scripts: windows, the
 * frontmost app, each process's bundle id and each pid's executable path
 * (`proc_pidpath`; `SYSTEM_PATHS` unless given), with every posted event recorded.
 */
export function bridge(options: {
  readonly windows: ReadonlyArray<Record<string, unknown>>;
  readonly front: { name: string; pid: number };
  readonly bundles: Record<number, string | null>;
  readonly paths?: Readonly<Record<number, string>>;
  readonly screens?: ReadonlyArray<{
    frame: { origin: { x: number; y: number }; size: { width: number; height: number } };
    visibleFrame: { origin: { x: number; y: number }; size: { width: number; height: number } };
  }>;
}) {
  const posted: Array<Record<string, unknown>> = [];
  const paths = options.paths ?? SYSTEM_PATHS;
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
      ...pidPathBridge(paths),
      NSScreen: {
        screens: {
          isNil: () => false,
          count: options.screens?.length ?? 0,
          objectAtIndex: (i: number) => options.screens?.[i],
        },
      },
      NSRunningApplication: {
        runningApplicationWithProcessIdentifier: (pid: number) => bundleOf(pid),
        runningApplicationsWithBundleIdentifier: (id: string) => {
          const pids = Object.keys(options.bundles)
            .map(Number)
            .filter((pid) => options.bundles[pid] === id);
          return {
            count: pids.length,
            objectAtIndex: (i: number) => ({ processIdentifier: pids[i] }),
          };
        },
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

/** A window as `CGWindowListCopyWindowInfo` lists it, 500 points square at the origin. */
export const cgWindow = (owner: string, pid: number, layer = 0) => ({
  kCGWindowOwnerName: owner,
  kCGWindowOwnerPID: pid,
  kCGWindowNumber: pid * 10,
  kCGWindowLayer: layer,
  kCGWindowAlpha: 1,
  kCGWindowBounds: { X: 0, Y: 0, Width: 500, Height: 500 },
});

/** Runs `JXA_INPUT_SCRIPT` in the bridge with these steps and options. */
export function replay(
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

/** The error a refused replay throws; fails the test when the replay ran. */
export function refusal(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("the click was posted");
}

/** A laptop display as the scenes and the bridge report it, with the real WindowServer's pid. */
export const WINDOW_SERVER_PID = 412;
export const fullDisplay = { x: 0, y: 0, width: 1512, height: 993 };
export const laptopScreens = [
  { frame: fullDisplay, visible: { x: 0, y: 45, width: 1512, height: 889 } },
];
export const nsLaptop = [
  {
    frame: { origin: { x: 0, y: 0 }, size: { width: 1512, height: 993 } },
    visibleFrame: { origin: { x: 0, y: 59 }, size: { width: 1512, height: 889 } },
  },
];
