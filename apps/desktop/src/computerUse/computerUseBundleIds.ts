/**
 * Bundle ids for computer use: the host reads each app's bundle id from its
 * process id, reports it with the app's name, and refuses input when the
 * server sent an expected bundle id that the target process does not report.
 * A name alone can be copied by any app; the bundle id read from the pid
 * cannot be changed by renaming the app or its windows.
 */
import {
  COMPUTER_USE_BUNDLE_ID_MAX_LENGTH,
  COMPUTER_USE_BUNDLE_ID_PATTERN,
  type ComputerUseAction,
  type ComputerUseActionKind,
} from "@specweave-studio/contracts";

import { JXA_APP_PATH_FOR_BUNDLE_ID_SCRIPT } from "./computerUseJxaScripts.ts";
import {
  applicationAtPoint,
  ComputerUseInputError,
  type DisplayPoint,
  findWindowForApplication,
  IPHONE_MIRRORING_BUNDLE_ID,
  MENU_BAR_STRIP,
  type ReplayOptions,
  type ScreenArea,
  type ScreenScene,
  type ScreenWindow,
  UNVERIFIED_SYSTEM_OVERLAY,
  windowAtPoint,
} from "./computerUseSteps.ts";

/** An app as the host reports it: its running name and its process's bundle id. */
export interface ApplicationIdentity {
  readonly name: string;
  readonly bundleId?: string;
  readonly pid?: number;
}

/** The frontmost app as the input script reports it. */
export interface FrontmostIdentity {
  readonly name?: string | undefined;
  readonly bundleId?: string | undefined;
}

/** The bundle id when it is plain reverse-DNS text the contract accepts; otherwise undefined. */
export function plainBundleId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim();
  return id.length <= COMPUTER_USE_BUNDLE_ID_MAX_LENGTH && COMPUTER_USE_BUNDLE_ID_PATTERN.test(id)
    ? id
    : undefined;
}

/** Whether two bundle ids name the same bundle; Launch Services ignores case. */
export const sameBundleId = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();

/** The app an input action names, and the bundle id the server expects it to have. */
export interface InputTarget {
  readonly application?: string | undefined;
  readonly expectedBundleId?: string | undefined;
}

const withBundleId = (name: string, bundleId: unknown): ApplicationIdentity => {
  const id = plainBundleId(bundleId);
  return id === undefined ? { name } : { name, bundleId: id };
};

/** The app a window belongs to: its owner's name, else `fallback`, and its process's bundle id. */
export function windowApplication(window: ScreenWindow, fallback: string): ApplicationIdentity {
  return withBundleId(window.owner?.trim() || fallback, window.bundleId);
}

/**
 * The app a click at a display point reaches, as `applicationAtPoint` names
 * it, with the bundle id of the window's process. The menu bar counts as the
 * frontmost app, so it carries the frontmost app's bundle id, except while
 * macOS 27's MenuBarAgent overlay is on screen: then it carries none, so no
 * bundle id grant matches it. A display-wide window that claims the Dock or
 * MenuBarAgent without running its system binary carries none either.
 */
export function applicationIdentityAtPoint(
  scene: ScreenScene | undefined,
  point: { readonly x: number; readonly y: number },
): ApplicationIdentity | undefined {
  if (scene === undefined) return undefined;
  const name = applicationAtPoint(scene, point);
  if (name === undefined) return undefined;
  const hit = windowAtPoint(scene.windows, scene.screens, point, scene);
  if (hit === undefined || hit === MENU_BAR_STRIP || hit === UNVERIFIED_SYSTEM_OVERLAY) {
    return { name };
  }
  return withBundleId(name, hit === "menu-bar" ? scene.frontmostBundleId : hit.bundleId);
}

/**
 * The window an explicit app name acts on: the one `findWindowForApplication`
 * picks for a window capture and the input that follows it, with its pid and
 * its process's bundle id. Undefined when the app has no on-screen window.
 *
 * It is the topmost layer-0 window whose owner has that name (exact case
 * preferred). Display-space actions pick by point instead, at any layer, so
 * when two processes share the name they may meet the other one's window and
 * refuse on its bundle id (fail-closed); they never act on it.
 */
export function appWindowApplication(
  scene: ScreenScene | undefined,
  application: string,
): ApplicationIdentity | undefined {
  const window = scene === undefined ? undefined : findWindowForApplication(scene, application);
  if (window === undefined) return undefined;
  const identity = windowApplication(window, application);
  return window.pid === undefined ? identity : { ...identity, pid: window.pid };
}

/**
 * The window a capture by app name takes: as `findWindowForApplication` picks
 * it, among only the windows whose process reports `expectedBundleId` when one
 * is given. Throws when windows of that name are on screen but none belongs to
 * that bundle; undefined when none of that name is.
 */
export function windowForCapture(
  scene: ScreenScene | undefined,
  application: string,
  expectedBundleId: string | undefined,
): ScreenWindow | undefined {
  if (scene === undefined) return undefined;
  if (expectedBundleId === undefined) return findWindowForApplication(scene, application);
  const windows = scene.windows.filter((w) =>
    sameBundleId(expectedBundleId, w.bundleId ?? undefined),
  );
  const pinned = findWindowForApplication({ ...scene, windows }, application);
  if (pinned === undefined && findWindowForApplication(scene, application) !== undefined) {
    throw new ComputerUseInputError(
      `Refused to capture "${application}": no on-screen window of that name belongs to bundle id ${expectedBundleId}, the one that was allowed. Take a computer_screenshot of the whole screen to see which app is there.`,
    );
  }
  return pinned;
}

/** The bundle id a process's windows report in the scene; undefined when unknown. */
export function sceneBundleIdForPid(
  scene: ScreenScene | undefined,
  pid: number | undefined,
): string | undefined {
  if (scene === undefined || pid === undefined) return undefined;
  for (const window of scene.windows) {
    if (window.pid === pid) return plainBundleId(window.bundleId);
  }
  return undefined;
}

const targetLabel = (label: string | undefined) =>
  label === undefined ? "the target app" : `"${label}"`;

function bundleIdRefusal(label: string | undefined, actual: string | undefined, partial = false) {
  const found =
    actual === undefined
      ? "reports no bundle id, so Persi cannot confirm it is the app that was allowed"
      : `has bundle id ${actual}, not the one that was allowed`;
  return new ComputerUseInputError(
    partial
      ? `Stopped input to ${targetLabel(label)} partway: the app at the target ${found}. Part of the input may have arrived, so take a fresh computer_screenshot to check what arrived before retrying.`
      : `Refused input to ${targetLabel(label)}: the app at the target ${found}. Take a fresh computer_screenshot to see which app is there.`,
  );
}

/**
 * Throws when a bundle id is expected and the target process reports another
 * one or none. Does nothing when none is expected.
 */
export function assertExpectedBundleId(
  expected: string | undefined,
  actual: string | undefined,
  label: string | undefined,
): void {
  if (expected === undefined || sameBundleId(expected, actual)) return;
  throw bundleIdRefusal(label, actual);
}

/**
 * Throws when the action expects a bundle id and the process `pid` (an
 * Accessibility target) reports another one or none in the scene. A pid's
 * bundle id never changes, and the Accessibility action is pinned to the pid.
 */
export function assertPidBundleId(
  scene: ScreenScene | undefined,
  pid: number | undefined,
  target: InputTarget,
): void {
  assertExpectedBundleId(
    target.expectedBundleId,
    sceneBundleIdForPid(scene, pid),
    target.application,
  );
}

// The input script URI-encodes the actual id, so any id arrives whole and ends at a space.
// The token comes right after an owner or frontmost check, never inside an app's name.
const BUNDLE_ID_REFUSAL =
  /(?:-owner-changed: ?|not-frontmost-app: )bundle-(?:mismatch:([A-Za-z0-9._~!*'()%-]+)|missing)/;
// The input script's identity refusals: one exact token right after the owner
// check's name. An owner whose name reads like a token arrives as "owner:<encoded>".
const IDENTITY_REFUSAL =
  /(?:point|drop|drag-path)-owner-changed: ?(?:bundle-missing:)?(strip|overlay)-refused(?![^\s)])/;

/** A reported bundle id as a message shows it: plain ids as they are, any other text quoted. */
function shownBundleId(encoded: string | undefined): string | undefined {
  if (encoded === undefined) return undefined;
  let raw = encoded;
  try {
    raw = decodeURIComponent(encoded);
  } catch {
    // Not URI-encoded: show it as it came.
  }
  return plainBundleId(raw) === raw ? raw : JSON.stringify(raw.slice(0, 255));
}

/**
 * Rethrows an input script's bundle id refusal as a message that names the
 * cause. A replay that stopped after posting some events ("left-front:") says
 * part of the input may have arrived. Typing that stopped partway keeps its
 * own message, which says the same about the text.
 */
export function throwIfBundleIdRefusal(error: unknown, label: string | undefined): void {
  if (!(error instanceof Error) || error.message.includes("type-uncertain")) return;
  const identity = IDENTITY_REFUSAL.exec(error.message)?.[1];
  if (identity !== undefined) {
    const partial = error.message.includes("left-front:");
    throw new ComputerUseInputError(
      identity === "strip"
        ? menuBarStripMessage(partial, label)
        : unverifiedOverlayMessage(partial, label),
    );
  }
  const match = BUNDLE_ID_REFUSAL.exec(error.message);
  if (match === null) return;
  throw bundleIdRefusal(label, shownBundleId(match[1]), error.message.includes("left-front:"));
}

/**
 * Why input at a menu bar point was refused while macOS 27's MenuBarAgent
 * overlay is on screen: the strip holds the frontmost app's menus, other
 * apps' status items and Persi's own icon, and none can be told apart.
 */
export function menuBarStripMessage(partial: boolean, label?: string | undefined): string {
  const why =
    "the target point is in the menu bar. On this macOS the menu bar holds the frontmost app's menus, other apps' status items and Persi's own icon, and Persi cannot tell whose item a point is, so menu bar items cannot be clicked under an app grant on this macOS";
  const instead = `Use ${label === undefined ? "the app's" : `"${label}"'s`} keyboard shortcuts instead (computer_key), or act inside its window.`;
  return partial
    ? `Stopped partway: ${why}. Part of the input may have arrived, so take a fresh computer_screenshot to check. ${instead}`
    : `Refused input: ${why}. Nothing was sent. ${instead}`;
}

/**
 * Why input was refused on a display-wide window that claims to be the Dock or
 * MenuBarAgent but whose process does not run that system binary: it may be
 * see-through, so the input could reach any window below it.
 */
export function unverifiedOverlayMessage(partial: boolean, label?: string | undefined): string {
  const why =
    "a window that covers the whole display claims to be the Dock or the menu bar, but Persi could not confirm it is the system's own, and input there could pass through it to any window below";
  const next = `Take a fresh computer_screenshot, and act on ${label === undefined ? "the app" : `"${label}"`} again once that window is gone.`;
  return partial
    ? `Stopped partway: ${why}. Part of the input may have arrived, so check before retrying. ${next}`
    : `Refused input: ${why}. Nothing was sent. ${next}`;
}

/**
 * The error for a refused foreground click check (`canSafelyFallbackHidClick`):
 * the menu bar message for a menu bar point under MenuBarAgent, the overlay
 * message for an unverified system overlay, else `message`.
 */
export function hidSafetyRefusal(
  safety: { readonly menuBarStrip?: true; readonly unverifiedOverlay?: true },
  label: string | undefined,
  message: string,
): ComputerUseInputError {
  if (safety.unverifiedOverlay === true) {
    return new ComputerUseInputError(unverifiedOverlayMessage(false, label));
  }
  return new ComputerUseInputError(
    safety.menuBarStrip === true ? menuBarStripMessage(false, label) : message,
  );
}

type PointerVerb = "click" | "scroll" | "drag" | "move";
const OWNER_REFUSAL = /(?:point|drop|drag-path)-owner-changed: ?(\S*)/;
const POINTER_VERBS: Record<PointerVerb, string> = {
  click: "click",
  scroll: "scroll",
  drag: "drag",
  move: "move the pointer",
};

/**
 * Why a pointer replay refused, named from its cause: Persi in front, Persi at
 * the point, no window there, or the window there changed. Never blames Persi
 * being in front for anything else.
 */
export function pointerRefusalMessage(
  verb: PointerVerb,
  message: string,
  label?: string | undefined,
): string {
  const action = `${POINTER_VERBS[verb]}${label === undefined ? "" : ` in "${label}"`}`;
  if (message.includes("forbidden-frontmost-pid")) {
    return `Cannot ${action} while Persi is in front. Bring the target app forward with computer_open and try again.`;
  }
  const cause = OWNER_REFUSAL.exec(message)?.[1] ?? "";
  const reason = cause.startsWith("forbidden-pid")
    ? "the target point is on Persi itself"
    : cause === "unknown"
      ? "no window could be read at the target point"
      : "the window at the target point changed";
  return message.includes("left-front:")
    ? `Stopped before finishing: could not ${action} because ${reason}. Part of the input may have arrived, so take a fresh computer_screenshot to check what arrived before retrying.`
    : `Refused to ${action}: ${reason}, so nothing was sent. Take a fresh computer_screenshot to see what is there, then try again.`;
}

/**
 * Rethrows a pointer replay's refusal (a bundle id, a point, drop or drag-path
 * owner, or Persi in front) as an input error that names the cause.
 */
export function throwIfPointerRefusal(
  error: unknown,
  verb: PointerVerb,
  label: string | undefined,
): void {
  if (!(error instanceof Error)) return;
  throwIfBundleIdRefusal(error, label);
  if (OWNER_REFUSAL.test(error.message) || error.message.includes("forbidden-frontmost-pid")) {
    throw new ComputerUseInputError(pointerRefusalMessage(verb, error.message, label));
  }
}

/**
 * The replay options for an action on iPhone Mirroring: never Persi, and the
 * window at the point (and a drag's drop point) at every event must belong to
 * a process that reports iPhone Mirroring's bundle id.
 */
export function mirroringReplayOptions(
  plan: {
    readonly point?: DisplayPoint | undefined;
    readonly dropPoint?: DisplayPoint | undefined;
  },
  forbidPid: number,
): ReplayOptions {
  const owner = <K extends "expectedPointOwner" | "expectedDropOwner">(
    key: K,
    point: DisplayPoint | undefined,
  ) => (point === undefined ? {} : ownerGuard(key, point, undefined, IPHONE_MIRRORING_BUNDLE_ID));
  return {
    forbidPid,
    ...owner("expectedPointOwner", plan.point),
    ...owner("expectedDropOwner", plan.dropPoint),
  };
}

/** Rethrows an iPhone Mirroring replay's refusal as an input error that names the cause. */
export function throwIfMirroringRefusal(error: unknown): void {
  if (!(error instanceof Error)) return;
  throwIfBundleIdRefusal(error, "iPhone Mirroring");
  const partial = error.message.includes("left-front:");
  if (OWNER_REFUSAL.test(error.message)) {
    throw new ComputerUseInputError(
      partial
        ? "Another window, or Persi, came over iPhone Mirroring at the target point partway through, so the rest was not sent. Part of it may be on the phone: take a screenshot to see what arrived, then continue from there."
        : "iPhone Mirroring is not the window at the target point (another window or Persi covers it, or it moved), so nothing was sent to the phone. Take a screenshot, bring iPhone Mirroring to the front with computer_open and try again.",
    );
  }
  if (error.message.includes("not-frontmost")) {
    throw new ComputerUseInputError(
      "iPhone Mirroring did not come to the front, so nothing was sent to the phone. Open it with computer_open, check that the phone is connected, then try again.",
    );
  }
  if (partial) {
    throw new ComputerUseInputError(
      "iPhone Mirroring stopped being the app in front partway through, so the rest was not sent and nothing reached another app. Part of it may be on the phone: take a screenshot to see what arrived, then continue from there.",
    );
  }
}

/** A `.catch` handler: rethrows a bundle id refusal with its cause, any other error as it is. */
export const rethrowBundleIdRefusal =
  (label: string | undefined) =>
  (error: unknown): never => {
    throwIfBundleIdRefusal(error, label);
    throw error;
  };

type ExpectedOwner = {
  readonly x: number;
  readonly y: number;
  readonly application?: string;
  readonly bundleId?: string;
  readonly windowId?: number;
  readonly bounds?: ScreenArea;
};

/**
 * The replay option that checks the owner of a point at the moment of input:
 * its name when `application` is given, its process's bundle id when
 * `bundleId` is given. Empty when neither is, so nothing is checked.
 */
export function ownerGuard<K extends "expectedPointOwner" | "expectedDropOwner">(
  key: K,
  point: { readonly x: number; readonly y: number },
  application: string | undefined,
  bundleId: string | undefined,
  window: { readonly windowId?: number | undefined; readonly bounds?: ScreenArea | undefined } = {},
): Partial<Record<K, ExpectedOwner>> {
  if (application === undefined && bundleId === undefined) return {};
  const owner: ExpectedOwner = {
    x: point.x,
    y: point.y,
    ...(application === undefined ? {} : { application }),
    ...(bundleId === undefined ? {} : { bundleId }),
    ...(window.windowId === undefined ? {} : { windowId: window.windowId }),
    ...(window.bounds === undefined ? {} : { bounds: window.bounds }),
  };
  return { [key]: owner } as Partial<Record<K, ExpectedOwner>>;
}

type GuardWindow = Parameters<typeof ownerGuard>[4];

/** The point owner check for an action: its app's name, its expected bundle id, or both. */
export const pointGuard = (
  point: { readonly x: number; readonly y: number },
  target: InputTarget,
  window?: GuardWindow,
) => ownerGuard("expectedPointOwner", point, target.application, target.expectedBundleId, window);

/** A drag's drop point check: `toApplication` and `toBundleId`, else the source's. */
export const dropGuard = (
  point: { readonly x: number; readonly y: number },
  action: Extract<ComputerUseAction, { kind: "drag" }>,
  window?: GuardWindow,
) =>
  ownerGuard(
    "expectedDropOwner",
    point,
    action.toApplication ?? action.application,
    action.toBundleId ?? action.expectedBundleId,
    window,
  );

/** The frontmost app check for keys and typing: its name, its expected bundle id, or both. */
export function frontGuard(target: InputTarget): {
  readonly expectedFrontmost?: string;
  readonly expectedFrontmostBundleId?: string;
} {
  return {
    ...(target.application === undefined ? {} : { expectedFrontmost: target.application }),
    ...(target.expectedBundleId === undefined
      ? {}
      : { expectedFrontmostBundleId: target.expectedBundleId }),
  };
}

/** Whether an action may run on iPhone Mirroring: only when every bundle id it expects is that app's. */
export function mirroringAllowed(action: ComputerUseAction): boolean {
  const expected = [
    "expectedBundleId" in action ? action.expectedBundleId : undefined,
    "toBundleId" in action ? action.toBundleId : undefined,
  ];
  return expected.every((id) => id === undefined || sameBundleId(id, IPHONE_MIRRORING_BUNDLE_ID));
}

/** `open`'s arguments: exactly the bundle with `open -b` when a bundle id is given, else by name. */
export function openArguments(action: Extract<ComputerUseAction, { kind: "open" }>): string[] {
  if (action.bundleId !== undefined) return ["-b", action.bundleId];
  return action.application === undefined ? [] : ["-a", action.application];
}

/** The frontmost app's name and bundle id from the input script's output; empty when unreadable. */
export function parseFrontmost(output: string): FrontmostIdentity {
  try {
    const parsed = JSON.parse(output.trim()) as {
      readonly frontmostApplication?: unknown;
      readonly frontmostBundleId?: unknown;
    };
    const name =
      typeof parsed.frontmostApplication === "string" ? parsed.frontmostApplication : undefined;
    const bundleId = plainBundleId(parsed.frontmostBundleId);
    return {
      ...(name === undefined ? {} : { name }),
      ...(bundleId === undefined ? {} : { bundleId }),
    };
  } catch {
    return {};
  }
}

/** The bundle id fields of a result; status declares that this host checks expected bundle ids. */
export function bundleIdResultFields(
  kind: ComputerUseActionKind,
  frontmostBundleId: string | undefined,
): { readonly frontmostBundleId?: string; readonly bundleIdChecks?: true } {
  return {
    ...(frontmostBundleId === undefined ? {} : { frontmostBundleId }),
    ...(kind === "status" ? { bundleIdChecks: true as const } : {}),
  };
}

type RunFile = (file: string, args: ReadonlyArray<string>, timeoutMs: number) => Promise<string>;

/** The WindowServer executable and the system user it runs as. */
const WINDOW_SERVER_PATH =
  "/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer";
const WINDOW_SERVER_USER = "_windowserver";

/**
 * The system pids that are known; a pid that is not known is left out. The
 * Dock and MenuBarAgent are not read here: `ps` shows argv[0], which any
 * process can set, so the scripts pin them per window by executable path.
 */
export type SystemPidReading = {
  readonly windowServerPid?: number;
};

/**
 * WindowServer's pid from `ps -o pid=,uid=,user=,comm=` output: the one
 * process running its executable path as its system user. Only root can run
 * a process as that user, so a process that sets the same argv[0] does not
 * match. No match, or more than one, gives nothing.
 */
export function parseSystemPids(output: string): SystemPidReading {
  const pids: Array<number> = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (match === null) continue;
    if (match[3] === WINDOW_SERVER_USER && match[4] === WINDOW_SERVER_PATH) {
      pids.push(Number(match[1]));
    }
  }
  return pids.length === 1 && pids[0]! > 0 ? { windowServerPid: pids[0]! } : {};
}

const WINDOW_SERVER_WARNING =
  "[computer-use] Could not read the WindowServer pid; menu bar points will be refused until it is read.";

/**
 * Reads WindowServer's pid with one `ps` and keeps it once known: a
 * WindowServer restart ends the login session, and this app with it. While it
 * is unknown it is read again on every call, and warns once.
 */
export function systemPidReader(
  run: RunFile,
  options: { readonly warn?: (message: string) => void } = {},
): () => Promise<SystemPidReading> {
  const warn = options.warn ?? console.warn;
  let reading: SystemPidReading = {};
  let warned = false;
  return async () => {
    if (reading.windowServerPid !== undefined) return reading;
    const output = await run("/bin/ps", ["-ax", "-o", "pid=,uid=,user=,comm="], 3_000).catch(
      () => "",
    );
    reading = parseSystemPids(output);
    if (reading.windowServerPid === undefined && !warned) {
      warned = true;
      warn(WINDOW_SERVER_WARNING);
    }
    return reading;
  };
}

/** The installed bundle Launch Services opens for a bundle id; undefined when none is installed. */
export async function appBundleForId(
  run: RunFile,
  bundleId: string,
  timeoutMs = 3_000,
): Promise<string | undefined> {
  const output = await run(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", JXA_APP_PATH_FOR_BUNDLE_ID_SCRIPT, bundleId],
    timeoutMs,
  ).catch(() => "");
  const path = output.trim();
  return path.startsWith("/") && path.endsWith(".app") ? path : undefined;
}
