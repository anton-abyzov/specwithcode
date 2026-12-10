// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs before the app runtime, like macBundleName.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs before the app runtime, like macBundleName.
import * as NodePath from "node:path";

import { LEGACY_BUNDLE_SUCCESSORS } from "./macBundleName.ts";
import { resolveRunningAppBundle } from "./macSwapInstall.ts";

const BundlePath = NodePath.posix;

// The first two lines of the launcher a pinned service runtime starts through
// (apps/server/src/cloud/pinnedRuntime.ts, nodeBundleLauncherScript).
const LAUNCHER_HEAD = "#!/bin/sh\n# specwithcode-install launcher";
const EXEC_LINE = /^exec '((?:[^']|'\\'')+)' "\$STUDIO_BUNDLE_DIR\/bin\.mjs" "\$@"$/m;
const MAX_LAUNCHER_BYTES = 8_192;

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const unquote = (value: string) => value.replaceAll(`'\\''`, "'");

/**
 * The executable a launcher runs, when it is a program inside this app: the
 * running bundle or a name this bundle replaced in its own folder. Anything
 * else (a system Node.js, another app, another folder) is not ours to change.
 */
export function staleLauncherTarget(input: {
  readonly script: string;
  readonly current: string;
  readonly exists: (path: string) => boolean;
}): string | null {
  if (!input.script.startsWith(LAUNCHER_HEAD)) return null;
  const quoted = EXEC_LINE.exec(input.script)?.[1];
  if (quoted === undefined) return null;
  const target = unquote(quoted);
  const bundle = resolveRunningAppBundle(target);
  if (bundle === null || BundlePath.dirname(bundle) !== BundlePath.dirname(input.current)) {
    return null;
  }
  const name = BundlePath.basename(bundle);
  const ownName = BundlePath.basename(input.current);
  if (name !== ownName && LEGACY_BUNDLE_SUCCESSORS[name] !== ownName) return null;
  return input.exists(target) ? null : target;
}

/**
 * Points pinned service launchers at this app's executable. A background
 * service installed from the bundled command runs through a launcher that
 * names the app's executable by full path. The Persi build renames that
 * executable and then the bundle, so the launcher would run a file that is
 * gone. Rewrites only launchers whose program is missing and was inside this
 * app, so it costs one directory read on later launches.
 */
export function repairPinnedLaunchersAfterRename(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly baseDir: string;
}): string[] {
  if (input.platform !== "darwin" || !input.isPackaged) return [];
  const current = resolveRunningAppBundle(input.execPath);
  if (current === null) return [];
  const versionsDir = NodePath.join(input.baseDir, "runtime", "versions");
  let versions: string[];
  try {
    versions = NodeFS.readdirSync(versionsDir);
  } catch {
    return [];
  }
  const rewritten: string[] = [];
  for (const version of versions) {
    const launcher = NodePath.join(versionsDir, version, "specweave-studio");
    try {
      const stat = NodeFS.lstatSync(launcher);
      if (!stat.isFile() || stat.size > MAX_LAUNCHER_BYTES) continue;
      const script = NodeFS.readFileSync(launcher, "utf8");
      const target = staleLauncherTarget({ script, current, exists: NodeFS.existsSync });
      if (target === null) continue;
      const next = script.replace(
        EXEC_LINE,
        () => `exec ${quote(input.execPath)} "$STUDIO_BUNDLE_DIR/bin.mjs" "$@"`,
      );
      const staged = `${launcher}.rename-${process.pid}`;
      NodeFS.writeFileSync(staged, next);
      // Exactly the launcher's mode: the umask must not drop its execute bits.
      NodeFS.chmodSync(staged, stat.mode & 0o777);
      NodeFS.renameSync(staged, launcher);
      rewritten.push(launcher);
    } catch {
      // One unreadable version folder must not stop the others or the app.
    }
  }
  return rewritten;
}
