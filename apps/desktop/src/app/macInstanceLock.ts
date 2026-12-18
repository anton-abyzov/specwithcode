import { resolveRunningAppBundle } from "../updates/macSwapInstall.ts";

/**
 * When a packaged Mac app takes Electron's single-instance lock.
 *
 * The Clerk bridge takes the lock everywhere but macOS, on the assumption
 * that Launch Services keeps one copy running. It does so only for opens
 * from Finder or the Dock at the same path. `open -n` (the install and
 * rename relaunch scripts), a copy at another path, or a Dock tile whose
 * bundle moved start a second full Persi with its own Dock icon, and nothing
 * folds it back. The lock is keyed on the profile folder, so a second profile
 * still runs side by side.
 *
 * - `skip`: not a packaged Mac bundle; the Clerk bridge decides as before.
 * - `early`: an installed copy takes the lock before the app is ready.
 * - `after-install`: a disk-image or translocated copy first runs the
 *   "Install Persi" step, whose dialogs find a running copy themselves, then
 *   takes the lock.
 */
export type MacInstanceLockTiming = "skip" | "early" | "after-install";

export function macInstanceLockTiming(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
}): MacInstanceLockTiming {
  if (input.platform !== "darwin" || !input.isPackaged) return "skip";
  const bundle = resolveRunningAppBundle(input.execPath);
  if (bundle === null) return "skip";
  // The same test as the self-install step (install/macSelfInstall.ts).
  if (bundle.includes("/AppTranslocation/") || bundle.startsWith("/Volumes/")) {
    return "after-install";
  }
  return "early";
}

export interface InstanceLockApp {
  readonly hasSingleInstanceLock: () => boolean;
  readonly requestSingleInstanceLock: () => boolean;
}

/**
 * Whether this process is the one Persi for its profile, as far as the Mac
 * lock decides before the app is ready. A refused `early` lock means another
 * Persi runs; the caller exits at once, before any startup work, so nothing
 * here races the running one. `after-install` defers to the install step.
 */
export function macPrimaryBeforeReady(timing: MacInstanceLockTiming, app: InstanceLockApp): boolean {
  return timing !== "early" || holdsInstanceLock(app);
}

/**
 * After the install step: a disk-image or translocated copy that keeps
 * running hands over when another Persi with this profile holds the lock.
 */
export function macHandsOverAfterInstall(
  timing: MacInstanceLockTiming,
  app: InstanceLockApp,
): boolean {
  return timing === "after-install" && !holdsInstanceLock(app);
}

/**
 * True when this process holds the lock, taking it if it is free. Asks only
 * once: a later Clerk SDK that also locks on macOS keeps working.
 */
export function holdsInstanceLock(app: InstanceLockApp): boolean {
  return app.hasSingleInstanceLock() || app.requestSingleInstanceLock();
}
