// @effect-diagnostics nodeBuiltinImport:off -- one statfs call; Effect FileSystem has no filesystem capacity reading.
import * as NodeFSP from "node:fs/promises";

import type { MachineResourceDisk } from "@specweave-studio/contracts";

/**
 * Free and total space of the filesystem that holds `path` (1922): one `statfs` call, the
 * same numbers `df` prints. It never walks the folder, so it costs the same on a full disk
 * as on an empty one. Undefined when the path cannot be read or the answer makes no sense.
 */
export async function readDiskSpace(path: string): Promise<MachineResourceDisk | undefined> {
  try {
    return diskSpaceFrom(await NodeFSP.statfs(path, { bigint: true }));
  } catch {
    return undefined;
  }
}

/** Blocks to bytes. `bavail` is what an unprivileged process can still write. */
export function diskSpaceFrom(stats: {
  readonly bsize: bigint;
  readonly blocks: bigint;
  readonly bavail: bigint;
}): MachineResourceDisk | undefined {
  const total = stats.bsize * stats.blocks;
  const available = stats.bsize * stats.bavail;
  if (total <= 0n || available < 0n || available > total) return undefined;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return { totalBytes: Number(total), availableBytes: Number(available) };
}
