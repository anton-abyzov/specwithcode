// @effect-diagnostics-next-line nodeBuiltinImport:off -- Runs at the handover to Squirrel.Mac, outside the app runtime.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Runs at the handover to Squirrel.Mac, outside the app runtime.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Runs at the handover to Squirrel.Mac, outside the app runtime.
import * as NodePath from "node:path";

import { LEGACY_BUNDLE_SUCCESSORS } from "./macBundleName.ts";
import { resolveRunningAppBundle } from "./macSwapInstall.ts";

const BundlePath = NodePath.posix;

/** How long the guard gives Squirrel.Mac's own relaunch after the app exited. */
export const RELAUNCH_GRACE_SECONDS = 180;

/**
 * Every path the app can be at once Squirrel.Mac has installed an update, best
 * first. Squirrel.Mac installs under the bundle name inside the update zip, so
 * an update that carries a new product name lands at the successor's path;
 * an update that carries an earlier name lands there. The running path comes
 * next, for an install that failed and left this bundle where it was.
 */
export function relaunchCandidates(current: string): string[] {
  const dir = BundlePath.dirname(current);
  const name = BundlePath.basename(current);
  const successor = LEGACY_BUNDLE_SUCCESSORS[name];
  const earlier = Object.entries(LEGACY_BUNDLE_SUCCESSORS)
    .filter(([, next]) => next === name)
    .map(([legacy]) => legacy);
  const names = [...(successor === undefined ? [] : [successor]), name, ...earlier];
  return [...new Set(names)].map((candidate) => BundlePath.join(dir, candidate));
}

/**
 * Waits for the app to exit, then for Squirrel.Mac to start it again. When the
 * app is not back after the grace period and no ShipIt is still installing,
 * opens the first bundle that exists. Squirrel.Mac relaunches through the
 * ShipIt inside the bundle's old path, which no longer exists after it renamed
 * the bundle (ShipIt logs `posix_spawn: No such file or directory`), and the
 * app then stayed closed.
 *
 * "Back" means Launch Services lists an app with this bundle id: background
 * helpers run the same executable (ELECTRON_RUN_AS_NODE) and can outlive the
 * app, so a process list would count them. When the app does not exit within
 * a minute (the quit was cancelled or the install refused), the guard ends.
 */
export const RELAUNCH_GUARD_SCRIPT = `#!/bin/sh
set -u
pid="$1"; grace="$2"; shipit_wait="$3"; opener="$4"; bundle_id="$5"
shift 5
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then exit 1; fi
  sleep 0.1
done
app_running() {
  [ -n "$bundle_id" ] && [ -n "$(/usr/bin/lsappinfo find "bundleid=$bundle_id" 2>/dev/null)" ]
}
waited=0
while [ "$waited" -lt "$grace" ]; do
  if app_running; then exit 0; fi
  sleep 2
  waited=$((waited + 2))
done
waited=0
while [ "$waited" -lt "$shipit_wait" ] && /usr/bin/pgrep -x -U "$(id -u)" ShipIt >/dev/null 2>&1; do
  sleep 2
  waited=$((waited + 2))
done
if app_running; then exit 0; fi
for bundle in "$@"; do
  if [ -d "$bundle" ]; then exec "$opener" "$bundle"; fi
done
exit 1
`;

/** How much longer the guard waits while a ShipIt is still installing. */
export const SHIPIT_WAIT_SECONDS = 600;

export type RelaunchGuardPlan =
  | { readonly kind: "skip"; readonly reason: string }
  | {
      readonly kind: "guard";
      readonly current: string;
      readonly candidates: ReadonlyArray<string>;
    };

function readBundleId(bundle: string): string {
  try {
    return NodeChildProcess.execFileSync(
      "/usr/libexec/PlistBuddy",
      ["-c", "Print :CFBundleIdentifier", NodePath.join(bundle, "Contents", "Info.plist")],
      { encoding: "utf8", timeout: 5_000 },
    ).trim();
  } catch {
    // Without an id the guard cannot see the app come back, so it opens the bundle after the grace.
    return "";
  }
}

export function planRelaunchGuard(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly isForceRunAfter: boolean;
}): RelaunchGuardPlan {
  if (input.platform !== "darwin") return { kind: "skip", reason: "not-macos" };
  if (!input.isPackaged) return { kind: "skip", reason: "development" };
  if (!input.isForceRunAfter) return { kind: "skip", reason: "no-relaunch-asked" };
  const current = resolveRunningAppBundle(input.execPath);
  if (current === null) return { kind: "skip", reason: "no-bundle" };
  return { kind: "guard", current, candidates: relaunchCandidates(current) };
}

/**
 * Starts the guard beside a Squirrel.Mac install. It runs in its own session,
 * so the app's exit does not end it, and does nothing once the app is back.
 * Call it only after quitAndInstall returned: a guard started for an install
 * that threw would reopen the app after a later, deliberate quit.
 */
export function startUpdateRelaunchGuard(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly isForceRunAfter: boolean;
  readonly pid: number;
  readonly workDir: string;
  readonly graceSeconds?: number;
  readonly shipitWaitSeconds?: number;
  readonly opener?: string;
  /** The running bundle's CFBundleIdentifier; read from its Info.plist when omitted. */
  readonly bundleId?: string;
  readonly spawn?: typeof NodeChildProcess.spawn;
}): RelaunchGuardPlan {
  const plan = planRelaunchGuard(input);
  if (plan.kind !== "guard") return plan;
  NodeFS.mkdirSync(input.workDir, { recursive: true, mode: 0o700 });
  const scriptPath = NodePath.join(input.workDir, "update-relaunch-guard.sh");
  NodeFS.writeFileSync(scriptPath, RELAUNCH_GUARD_SCRIPT, { mode: 0o700 });
  const child = (input.spawn ?? NodeChildProcess.spawn)(
    "/bin/sh",
    [
      scriptPath,
      String(input.pid),
      String(input.graceSeconds ?? RELAUNCH_GRACE_SECONDS),
      String(input.shipitWaitSeconds ?? SHIPIT_WAIT_SECONDS),
      input.opener ?? "/usr/bin/open",
      input.bundleId ?? readBundleId(plan.current),
      ...plan.candidates,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  return plan;
}
