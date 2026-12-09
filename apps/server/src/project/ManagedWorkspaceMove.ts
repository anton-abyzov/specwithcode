/**
 * Moves app-managed project workspaces from the data folder to `~/Persi/Projects` (1729).
 *
 * Anton chose this on December 8, 2026 (1721 D-06, option A): the database and every
 * other file stay in `~/.specwithcode`; only the folders of projects with no folder move,
 * so people can find the documents the app makes for them. Each folder is renamed and a
 * link is left at its old path, so a path in old thread history still opens. Nothing is
 * ever overwritten or merged: a folder that cannot be renamed (another disk, no
 * permission, a target already there) stays where it is, and when the new path is free
 * it becomes a link to the old folder, so both paths open the same files.
 *
 * @module ManagedWorkspaceMove
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - runs before and beside Effect callers on plain folders.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - runs before and beside Effect callers on plain folders.
import * as NodePath from "node:path";

import {
  legacyManagedWorkspacesRoot,
  managedWorkspacesRoot,
  PERSI_FOLDER,
} from "./ManagedWorkspacesRoot.ts";

export type ManagedWorkspaceMoveOutcome =
  /** Renamed into the new place, with a link left at the old path. */
  | "moved"
  /** Could not be renamed; the new path is a link to the old folder. */
  | "linked-back"
  /** Already moved or linked before. */
  | "done-before"
  /** Left alone: both paths hold different folders, or nothing could be done. */
  | "kept";

export interface ManagedWorkspaceMove {
  readonly segment: string;
  readonly outcome: ManagedWorkspaceMoveOutcome;
  readonly detail?: string;
}

/** The project id a workspace folder is named after (see `workspaceSegment`). */
export const projectIdOfSegment = (segment: string): string | null => {
  if (!segment.startsWith("id-")) return segment;
  const hex = segment.slice(3);
  return /^(?:[0-9a-f]{2})+$/.test(hex) ? Buffer.from(hex, "hex").toString() : null;
};

const lstat = (path: string) => NodeFSP.lstat(path).catch(() => null);

/** A folder link: a junction on Windows, so no administrator right is needed. */
const linkFolder = (target: string, at: string, platform: NodeJS.Platform) =>
  NodeFSP.symlink(target, at, platform === "win32" ? "junction" : "dir");

/** Makes `~/Persi` (visible, normal access) and `~/Persi/Projects` (owner only). */
const ensureNewRoot = async (root: string) => {
  const parent = NodePath.dirname(root);
  if (NodePath.basename(parent) === PERSI_FOLDER) await NodeFSP.mkdir(parent, { recursive: true });
  await NodeFSP.mkdir(root, { recursive: true, mode: 0o700 });
};

/**
 * Moves one workspace folder, named by its segment, from the old place to the new one.
 * Safe to run again and from several callers: every step checks what is on disk first.
 */
export async function moveManagedWorkspace(
  baseDir: string,
  segment: string,
  platform: NodeJS.Platform = process.platform,
): Promise<ManagedWorkspaceMove> {
  const root = managedWorkspacesRoot(baseDir);
  const legacyRoot = legacyManagedWorkspacesRoot(baseDir);
  if (root === legacyRoot) return { segment, outcome: "done-before" };
  const from = NodePath.join(legacyRoot, segment);
  const to = NodePath.join(root, segment);
  const source = await lstat(from);
  if (source === null || source.isSymbolicLink()) return { segment, outcome: "done-before" };
  if (!source.isDirectory()) return { segment, outcome: "kept", detail: "not a folder" };
  const target = await lstat(to);
  if (target !== null) {
    // A link back to this folder was made by an earlier run; anything else is someone's.
    const linked =
      target.isSymbolicLink() &&
      NodePath.resolve(NodePath.dirname(to), await NodeFSP.readlink(to)) === NodePath.resolve(from);
    return linked
      ? { segment, outcome: "done-before" }
      : { segment, outcome: "kept", detail: "the new path already holds a folder" };
  }
  try {
    await ensureNewRoot(root);
  } catch (cause) {
    return {
      segment,
      outcome: "kept",
      detail: `the new folder could not be made: ${String(cause)}`,
    };
  }
  try {
    await NodeFSP.rename(from, to);
  } catch (cause) {
    // Another disk, a lock or no permission: keep the data where it is and point the
    // new path at it.
    try {
      await linkFolder(from, to, platform);
      return { segment, outcome: "linked-back", detail: String(cause) };
    } catch (linkCause) {
      return { segment, outcome: "kept", detail: String(linkCause) };
    }
  }
  try {
    await linkFolder(to, from, platform);
  } catch (cause) {
    // Without the link an old path would not open: put the folder back.
    const restored = await NodeFSP.rename(to, from).then(
      () => true,
      () => false,
    );
    return restored
      ? { segment, outcome: "kept", detail: `no link could be left: ${String(cause)}` }
      : // The data is whole in the new place, which is where the project now runs.
        { segment, outcome: "moved", detail: `no link at the old path: ${String(cause)}` };
  }
  return { segment, outcome: "moved" };
}

/** Moves every workspace folder still in the old place. One folder's failure never stops the rest. */
export async function moveManagedWorkspaces(
  baseDir: string,
  platform: NodeJS.Platform = process.platform,
): Promise<ReadonlyArray<ManagedWorkspaceMove>> {
  if (managedWorkspacesRoot(baseDir) === legacyManagedWorkspacesRoot(baseDir)) return [];
  const entries = await NodeFSP.readdir(legacyManagedWorkspacesRoot(baseDir)).catch(() => []);
  const moves: ManagedWorkspaceMove[] = [];
  for (const segment of entries.toSorted())
    moves.push(
      await moveManagedWorkspace(baseDir, segment, platform).catch((cause) => ({
        segment,
        outcome: "kept" as const,
        detail: String(cause),
      })),
    );
  return moves;
}

/**
 * Projects whose workspace now lives in the new place, moved by any run: the old path is
 * a link. Their Claude transcripts are copied to the new folder's Claude project folder.
 */
export async function movedManagedWorkspaceProjects(
  baseDir: string,
): Promise<ReadonlyArray<string>> {
  if (managedWorkspacesRoot(baseDir) === legacyManagedWorkspacesRoot(baseDir)) return [];
  const legacyRoot = legacyManagedWorkspacesRoot(baseDir);
  const entries = await NodeFSP.readdir(legacyRoot).catch(() => []);
  const ids: string[] = [];
  const root = managedWorkspacesRoot(baseDir);
  for (const segment of entries) {
    const id = projectIdOfSegment(segment);
    if (id === null) continue;
    const stat = await lstat(NodePath.join(legacyRoot, segment));
    // Moved (old path is a link), or kept in place with the new path linked to it.
    const linkedBack =
      stat?.isDirectory() === true &&
      (await lstat(NodePath.join(root, segment)))?.isSymbolicLink() === true;
    if (stat?.isSymbolicLink() === true || linkedBack) ids.push(id);
  }
  return ids;
}
