/**
 * Where a project's threads run.
 *
 * A project's `workspaceRoot` is the folder its owner attached, or `null`. A project
 * with no folder still needs a working folder for its agents and a place for the files
 * the app makes for it (documents, designs, reports). That is a private folder the app
 * owns, made when first needed: `~/Persi/Projects/<projectId>/` for the installed app, where
 * people can find those files (1729), else `<baseDir>/project-workspaces/<projectId>/`. It is
 * never the home folder: agents there would sit next to the user's credentials.
 *
 * Only code that needs a folder to run or write in calls this. Git, pull requests, the
 * Board and file search are about the attached folder and stay off while it is `null`.
 *
 * @module ProjectRuntimeRoot
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain helpers shared by promise and Effect callers.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain helpers shared by promise and Effect callers.
import * as NodePath from "node:path";
import { isFolderlessWireRoot } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";

import {
  legacyManagedWorkspacesRoot,
  MANAGED_WORKSPACES_ENV,
  managedWorkspacesRoot,
  managedWorkspacesRoots,
  PERSI_FOLDER,
  PERSI_PROJECTS_FOLDER,
  PROJECT_WORKSPACES_FOLDER,
} from "./ManagedWorkspacesRoot.ts";

export {
  legacyManagedWorkspacesRoot,
  MANAGED_WORKSPACES_ENV,
  managedWorkspacesRoot,
  managedWorkspacesRoots,
  PERSI_FOLDER,
  PERSI_PROJECTS_FOLDER,
  PROJECT_WORKSPACES_FOLDER,
};
/** Lowercase only (case-insensitive disks), no trailing dot, never the `id-` form itself. */
const SAFE_SEGMENT = /^(?!id-)[a-z0-9][a-z0-9._-]{0,127}(?<!\.)$/;
/** Names Windows reserves in any folder, with or without an extension. */
const RESERVED_SEGMENT = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/;

/**
 * A project id as one path segment. Two ids never share a segment: a plain lowercase id
 * is used as it is and every other id is hex-encoded behind `id-`, a prefix no plain
 * segment has.
 */
export const workspaceSegment = (projectId: string): string =>
  SAFE_SEGMENT.test(projectId) && !RESERVED_SEGMENT.test(projectId)
    ? projectId
    : `id-${Buffer.from(projectId).toString("hex")}`;

/** The app-managed folder of a project with no folder. The folder may not exist yet. */
export const managedProjectWorkspace = (baseDir: string, projectId: string): string =>
  NodePath.join(managedWorkspacesRoot(baseDir), workspaceSegment(projectId));

/**
 * Whether `folder` is how a client may name a project with no folder: its app folder
 * (sent in thread shells) or the placeholder older clients receive in its place.
 * Such a client echoes it back unchanged with other edits.
 */
export const namesFolderlessProject = (folder: string, projectId: string): boolean => {
  if (isFolderlessWireRoot(folder)) return true;
  if (NodePath.basename(folder) !== workspaceSegment(projectId)) return false;
  // The old place (`project-workspaces`), the new one (`Persi/Projects`) or the override.
  const parent = NodePath.dirname(folder);
  const override = process.env[MANAGED_WORKSPACES_ENV]?.trim();
  return (
    NodePath.basename(parent) === PROJECT_WORKSPACES_FOLDER ||
    (NodePath.basename(parent) === PERSI_PROJECTS_FOLDER &&
      NodePath.basename(NodePath.dirname(parent)) === PERSI_FOLDER) ||
    (override !== undefined && override !== "" && parent === NodePath.resolve(override))
  );
};

/** Whether `folder` is, or is inside, the app-managed project workspaces, old or new place. */
export const isInsideManagedProjectWorkspaces = (
  baseDir: string,
  folder: string,
  platform: NodeJS.Platform = process.platform,
): boolean =>
  managedWorkspacesRoots(baseDir).some((root) => {
    // macOS and Windows disks ignore letter case: `~/persi/projects` is the same folder.
    const fold = (value: string) =>
      platform === "darwin" || platform === "win32" ? value.toLowerCase() : value;
    const relative = NodePath.relative(fold(root), fold(NodePath.resolve(folder)));
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(`..${NodePath.sep}`) &&
        !NodePath.isAbsolute(relative))
    );
  });

/** The attached folder, or the managed one when the project has none. */
export const projectRuntimeRoot = (
  baseDir: string,
  project: { readonly id: string; readonly workspaceRoot: string | null },
): string => project.workspaceRoot ?? managedProjectWorkspace(baseDir, project.id);

/** {@link projectRuntimeRoot}, making the managed folder (owner-only, with `.specweave/`) when it is used. */
export const ensureProjectRuntimeRoot = async (
  baseDir: string,
  project: { readonly id: string; readonly workspaceRoot: string | null },
): Promise<string> => {
  if (project.workspaceRoot !== null) return project.workspaceRoot;
  const folder = managedProjectWorkspace(baseDir, project.id);
  // Only the server's start moves folders (1729). Until this one has moved, its files are
  // still in the old place: the thread runs there and no empty new folder is made beside it.
  const legacy = NodePath.join(legacyManagedWorkspacesRoot(baseDir), workspaceSegment(project.id));
  if (legacy !== folder) {
    const old = await NodeFSP.lstat(legacy).catch(() => null);
    if (old?.isDirectory() === true) return legacy;
  }
  // `~/Persi` is a normal folder people open; only `Projects` and below are owner-only.
  const root = NodePath.dirname(folder);
  if (NodePath.basename(NodePath.dirname(root)) === PERSI_FOLDER)
    await NodeFSP.mkdir(NodePath.dirname(root), { recursive: true });
  // Its `.specweave/` holds what the app saves for the project (sheets, documents,
  // designs), which is only ever written where that folder exists.
  await NodeFSP.mkdir(NodePath.join(folder, ".specweave"), { recursive: true, mode: 0o700 });
  await NodeFSP.chmod(folder, 0o700);
  return folder;
};

/**
 * {@link ensureProjectRuntimeRoot} for Effect callers, with the data folder read from
 * ServerConfig. Null when the project has no folder and either the data folder is not
 * known (layers built without ServerConfig) or the managed folder cannot be made; the
 * caller then skips its work or refuses, and never falls back to another folder.
 */
export const runtimeRootOf = (project: {
  readonly id: string;
  readonly workspaceRoot: string | null;
}): Effect.Effect<string | null> =>
  project.workspaceRoot !== null
    ? Effect.succeed(project.workspaceRoot)
    : Effect.gen(function* () {
        const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
        if (Option.isNone(config)) return null;
        return yield* Effect.tryPromise(() =>
          ensureProjectRuntimeRoot(config.value.baseDir, project),
        ).pipe(Effect.orElseSucceed(() => null));
      });
