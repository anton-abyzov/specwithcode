// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs before the app runtime, like macBundleName.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs before the app runtime, like macBundleName.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs before the app runtime, like macBundleName.
import * as NodeOS from "node:os";
import { reregisterLaunchAgents, type ReregisterResult } from "../install/macSelfInstall.ts";
import { LEGACY_BUNDLE_SUCCESSORS } from "./macBundleName.ts";
import { resolveRunningAppBundle } from "./macSwapInstall.ts";

const BundlePath = NodePath.posix;

/**
 * Earlier bundle paths this bundle replaced in its own folder and that no
 * longer exist, for example `/Applications/SpecWithCode.app` after the first
 * Persi launch renamed it to `/Applications/Persi.app`. A path that still
 * exists is another copy and is left alone.
 */
export function renamedAwayBundlePaths(input: {
  readonly current: string;
  readonly exists: (path: string) => boolean;
}): string[] {
  const ownName = BundlePath.basename(input.current);
  return Object.entries(LEGACY_BUNDLE_SUCCESSORS)
    .filter(([, successor]) => successor === ownName)
    .map(([legacy]) => BundlePath.join(BundlePath.dirname(input.current), legacy))
    .filter((path) => !input.exists(path));
}

/**
 * Points this app's LaunchAgents at the renamed bundle. The first-launch
 * rename moves the bundle with a shell script, so a job that ran a program
 * inside the old bundle (a background service started from the bundled CLI)
 * would fail at its next start. Rewrites only plists that still name an old
 * path, so it costs one directory read on later launches.
 */
export function repairLaunchAgentsAfterRename(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly homeDir?: string;
  readonly uid?: number;
  readonly exists?: (path: string) => boolean;
  readonly reregister?: typeof reregisterLaunchAgents;
}): ReregisterResult {
  const none: ReregisterResult = { rewritten: [], reloaded: [] };
  if (input.platform !== "darwin" || !input.isPackaged) return none;
  const current = resolveRunningAppBundle(input.execPath);
  if (current === null) return none;
  const from = renamedAwayBundlePaths({ current, exists: input.exists ?? NodeFS.existsSync });
  if (from.length === 0) return none;
  return (input.reregister ?? reregisterLaunchAgents)({
    homeDir: input.homeDir ?? NodeOS.homedir(),
    uid: input.uid ?? process.getuid?.() ?? -1,
    from,
    to: current,
  });
}
