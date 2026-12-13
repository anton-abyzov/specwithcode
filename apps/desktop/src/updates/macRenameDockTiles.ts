// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs beside the app runtime, like macRenameLaunchAgents.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs beside the app runtime, like macRenameLaunchAgents.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Startup step that runs beside the app runtime, like macRenameLaunchAgents.
import * as NodePath from "node:path";

import { renamedAwayBundlePaths } from "./macRenameLaunchAgents.ts";
import { resolveRunningAppBundle } from "./macSwapInstall.ts";

const BundlePath = NodePath.posix;
const PLIST_BUDDY = "/usr/libexec/PlistBuddy";
/** More Dock items than anyone keeps; the read stops at the first missing index. */
const MAX_TILES = 400;

export interface ToolResult {
  readonly ok: boolean;
  readonly stdout: string;
}

export type RunTool = (command: string, args: ReadonlyArray<string>) => Promise<ToolResult>;

/** The Dock's URL for a bundle: `file:///Applications/Persi.app/`, spaces as %20. */
export function dockTileUrl(bundlePath: string): string {
  return `file://${encodeURI(bundlePath)}/`;
}

/** The bundle path a Dock tile URL names, or null for anything but a local file URL. */
export function dockTilePath(url: string): string | null {
  if (!url.startsWith("file://")) return null;
  try {
    const path = decodeURIComponent(url.slice("file://".length));
    return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  } catch {
    return null;
  }
}

/** Indexes of the Dock tiles that name a bundle this app replaced and that is gone. */
export function staleDockTiles(input: {
  readonly tiles: ReadonlyArray<{ readonly index: number; readonly url: string }>;
  readonly renamedAway: ReadonlyArray<string>;
}): number[] {
  const away = new Set(input.renamedAway);
  return input.tiles
    .filter((tile) => {
      const path = dockTilePath(tile.url);
      return path !== null && away.has(path);
    })
    .map((tile) => tile.index);
}

const runFile: RunTool = (command, args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      { maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve({ ok: error === null, stdout: String(stdout) }),
    );
  });

/**
 * Points Dock tiles at this app when they still name the bundle it replaced.
 *
 * Squirrel.Mac installs an update under the bundle name inside the update
 * zip: an install of a Persi build over SpecWithCode.app moves the old bundle
 * to Persi.app, then to its own temporary folder, and deletes it. The Dock's
 * bookmark followed that move, so the tile ends on a deleted bundle and shows
 * a question mark. This repairs those tiles on the next launch, keeps every
 * other tile as it is, and restarts the Dock only when it changed one.
 */
export async function repairDockTilesAfterRename(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly exists?: (path: string) => boolean;
  readonly run?: RunTool;
  readonly tempDir?: string;
  /** This user's id: only this user's Dock is restarted. */
  readonly uid?: number;
}): Promise<number[]> {
  if (input.platform !== "darwin" || !input.isPackaged) return [];
  const current = resolveRunningAppBundle(input.execPath);
  if (current === null) return [];
  const renamedAway = renamedAwayBundlePaths({
    current,
    exists: input.exists ?? NodeFS.existsSync,
  });
  if (renamedAway.length === 0) return [];
  const run = input.run ?? runFile;
  // One read per launch: the slower per-tile pass runs only when a stale URL is present.
  const currentDock = await run("/usr/bin/defaults", ["read", "com.apple.dock", "persistent-apps"]);
  if (
    !currentDock.ok ||
    !renamedAway.some((path) => currentDock.stdout.includes(dockTileUrl(path)))
  ) {
    return [];
  }
  const dir = NodeFS.mkdtempSync(NodePath.join(input.tempDir ?? NodeOS.tmpdir(), "dock-rename-"));
  const plist = NodePath.join(dir, "dock.plist");
  try {
    if (!(await run("/usr/bin/defaults", ["export", "com.apple.dock", plist])).ok) return [];
    const tiles: Array<{ index: number; url: string }> = [];
    for (let index = 0; index < MAX_TILES; index++) {
      const tile = `:persistent-apps:${index}:tile-data`;
      const url = await run(PLIST_BUDDY, ["-c", `Print ${tile}:file-data:_CFURLString`, plist]);
      if (!url.ok) {
        // A tile without a file URL (a spacer) is skipped; past the last tile the whole entry is missing.
        if (!(await run(PLIST_BUDDY, ["-c", `Print :persistent-apps:${index}`, plist])).ok) break;
        continue;
      }
      tiles.push({ index, url: url.stdout.trim() });
    }
    const stale = staleDockTiles({ tiles, renamedAway });
    if (stale.length === 0) return [];
    const label = BundlePath.basename(current, ".app");
    for (const index of stale) {
      const tile = `:persistent-apps:${index}:tile-data`;
      await run(PLIST_BUDDY, [
        "-c",
        `Set ${tile}:file-data:_CFURLString ${dockTileUrl(current)}`,
        "-c",
        `Set ${tile}:file-label ${label}`,
        plist,
      ]);
      // The bookmark still resolves to the deleted bundle; without it the Dock uses the URL.
      await run(PLIST_BUDDY, ["-c", `Delete ${tile}:book`, plist]);
    }
    if (!(await run("/usr/bin/defaults", ["import", "com.apple.dock", plist])).ok) return [];
    // Restart only the Dock's own process, found by its exact name.
    const dock = await run("/usr/bin/pgrep", [
      "-x",
      "-U",
      String(input.uid ?? process.getuid?.() ?? -1),
      "Dock",
    ]);
    const pids = dock.stdout.split(/\s+/u).filter((pid) => /^\d+$/u.test(pid));
    if (dock.ok && pids.length > 0) await run("/bin/kill", pids);
    return stale;
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}
