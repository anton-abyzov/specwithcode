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
  findWindowForApplication,
  IPHONE_MIRRORING_BUNDLE_ID,
  type ScreenArea,
  type ScreenScene,
  type ScreenWindow,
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
 * frontmost app, so it carries the frontmost app's bundle id.
 */
export function applicationIdentityAtPoint(
  scene: ScreenScene | undefined,
  point: { readonly x: number; readonly y: number },
): ApplicationIdentity | undefined {
  if (scene === undefined) return undefined;
  const name = applicationAtPoint(scene, point);
  if (name === undefined) return undefined;
  const hit = windowAtPoint(scene.windows, scene.screens, point);
  if (hit === undefined) return { name };
  return withBundleId(name, hit === "menu-bar" ? scene.frontmostBundleId : hit.bundleId);
}

/**
 * The window an explicit app name acts on: the one `findWindowForApplication`
 * picks for a window capture and the input that follows it, with its pid and
 * its process's bundle id. Undefined when the app has no on-screen window.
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

const BUNDLE_ID_REFUSAL = /bundle-(?:mismatch:([A-Za-z0-9._-]+)|missing)/;

/**
 * Rethrows an input script's bundle id refusal as a message that names the
 * cause. A replay that stopped after posting some events ("left-front:") says
 * part of the input may have arrived. Typing that stopped partway keeps its
 * own message, which says the same about the text.
 */
export function throwIfBundleIdRefusal(error: unknown, label: string | undefined): void {
  if (!(error instanceof Error) || error.message.includes("type-uncertain")) return;
  const match = BUNDLE_ID_REFUSAL.exec(error.message);
  if (match !== null) throw bundleIdRefusal(label, match[1], error.message.includes("left-front:"));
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
