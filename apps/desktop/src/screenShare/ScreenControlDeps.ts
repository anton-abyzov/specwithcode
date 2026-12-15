// @effect-diagnostics nodeBuiltinImport:off -- The helper is a file in the app's bundle, checked before it is started.
/**
 * Control of this Mac's screen, as the session rules need it (1519): where
 * the helper is, whether the app holds Accessibility, where each display is,
 * and the flag computer use reads.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  type ScreenShareControlBlock,
  type ScreenShareControlList,
  screenShareControlListFor,
} from "@specweave-studio/contracts";
import * as Electron from "electron";

import { currentPermissions } from "../permissions/currentPermissions.ts";
import { liveControlGate } from "../window/liveControlGate.ts";
import { screenControlled } from "./screenControl.logic.ts";
import {
  releaseWithFreshHelper,
  SCREEN_CONTROL_HELPER_NAME,
  startScreenControlHelper,
} from "./ScreenControlHelper.ts";
import type { ScreenShareControlDeps } from "./screenShareSession.logic.ts";

/** The helper ships at `Resources/screen-control`; a development run builds it into `native/screen-control/.build`. */
export const screenControlHelperPath = (input: {
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
  readonly rootDir: string;
}): string =>
  input.isPackaged
    ? NodePath.join(input.resourcesPath, "screen-control", SCREEN_CONTROL_HELPER_NAME)
    : NodePath.join(input.rootDir, "native/screen-control/.build", SCREEN_CONTROL_HELPER_NAME);

const isExecutable = (path: string): boolean => {
  try {
    NodeFS.accessSync(path, NodeFS.constants.X_OK);
    return NodeFS.statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * How often, at most, a grant this process does not see yet is checked in a
 * new child process (`currentPermissions`), which reads the grant fresh.
 */
const PROBE_MS = 10_000;

export interface ScreenControlStatusReader {
  /** What stops control now, or null when it can work. */
  readonly status: () => Promise<ScreenShareControlBlock | null>;
  /** The last answer, without checking; undefined before the first one. */
  readonly last: () => ScreenShareControlBlock | null | undefined;
}

/**
 * Whether control can work: the helper is in the bundle and the app has
 * Accessibility. Read in this process first, which costs nothing; while that
 * says no, a fresh child process checks at most every `PROBE_MS`, for a grant
 * this process has not seen yet.
 */
export const screenControlStatusReader = (input: {
  readonly helperReady: () => boolean;
  readonly trustedHere: () => boolean;
  readonly probe: () => Promise<boolean>;
  readonly now: () => number;
}): ScreenControlStatusReader => {
  let last: ScreenShareControlBlock | null | undefined;
  let probedAt = Number.NEGATIVE_INFINITY;
  let probed = false;
  let probing: Promise<boolean> | null = null;
  const trusted = async (): Promise<boolean> => {
    if (input.trustedHere()) return true;
    if (input.now() - probedAt < PROBE_MS) return probed;
    probing ??= input
      .probe()
      .catch(() => false)
      .then((answer) => {
        probedAt = input.now();
        probed = answer;
        probing = null;
        return answer;
      });
    return probing;
  };
  return {
    status: async () => {
      last = !input.helperReady() ? "helper_missing" : (await trusted()) ? null : "accessibility";
      return last;
    },
    last: () => last,
  };
};

export function makeScreenControlDeps(input: {
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
  readonly rootDir: string;
  readonly now: () => number;
}): ScreenShareControlDeps & ScreenControlStatusReader & { readonly list: ScreenShareControlList } {
  const path = screenControlHelperPath(input);
  const reader = screenControlStatusReader({
    helperReady: () => isExecutable(path),
    trustedHere: () => Electron.systemPreferences.isTrustedAccessibilityClient(false),
    probe: async () => (await currentPermissions()).accessibility,
    now: input.now,
  });
  return {
    ...reader,
    list: screenShareControlListFor(process.getSystemVersion()),
    start: async (events) => {
      // The viewer may have asked before the person opened Live Control.
      // Reserve at the last synchronous point before spawning the helper.
      if (liveControlGate.active || !isExecutable(path)) return { kind: "unavailable" };
      const release = liveControlGate.reserveController();
      if (!release) return { kind: "unavailable" };
      try {
        const started = await startScreenControlHelper({ path, ...events });
        // The screenControlled flag clears when stop is requested. A helper
        // can still post releases until it and any rescue have really exited.
        if (started.kind === "ok") {
          const { link } = started;
          return { kind: "ok", link: { ...link, stop: () => link.stop().finally(release) } };
        }
        if (started.exited) return { ...started, exited: started.exited.finally(release) };
        release();
        return started;
      } catch (error) {
        release();
        throw error;
      }
    },
    bounds: (displayId) => {
      const display = Electron.screen
        .getAllDisplays()
        .find((candidate) => String(candidate.id) === displayId);
      return display === undefined ? null : display.bounds;
    },
    releaseOrphaned: (held) =>
      liveControlGate.withAgent(() => releaseWithFreshHelper(path, held)).catch(() => false),
    controlled: (on) => screenControlled.set(on),
  };
}
