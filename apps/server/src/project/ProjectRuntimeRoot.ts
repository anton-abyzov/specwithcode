/**
 * Where a project's threads run.
 *
 * A project's `workspaceRoot` is the folder its owner attached, or `null`. A project
 * with no folder still needs a working folder for its agents and a place for the files
 * the app makes for it (documents, designs, reports). That is a private folder the app
 * owns, `<baseDir>/project-workspaces/<projectId>/`, made when first needed. It is never
 * the home folder: agents there would sit next to the user's credentials.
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

export const PROJECT_WORKSPACES_FOLDER = "project-workspaces";

/** Lowercase only (case-insensitive disks), no trailing dot, never the `id-` form itself. */
const SAFE_SEGMENT = /^(?!id-)[a-z0-9][a-z0-9._-]{0,127}(?<!\.)$/;
/** Names Windows reserves in any folder, with or without an extension. */
const RESERVED_SEGMENT = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/;

/**
 * A project id as one path segment. Two ids never share a segment: a plain lowercase id
 * is used as it is and every other id is hex-encoded behind `id-`, a prefix no plain
 * segment has.
 */
const workspaceSegment = (projectId: string): string =>
  SAFE_SEGMENT.test(projectId) && !RESERVED_SEGMENT.test(projectId)
    ? projectId
    : `id-${Buffer.from(projectId).toString("hex")}`;

/** The app-managed folder of a project with no folder. The folder may not exist yet. */
export const managedProjectWorkspace = (baseDir: string, projectId: string): string =>
  NodePath.join(baseDir, PROJECT_WORKSPACES_FOLDER, workspaceSegment(projectId));

/**
 * Whether `folder` is how a client may name a project with no folder: its app folder
 * (sent in thread shells) or the placeholder older clients receive in its place.
 * Such a client echoes it back unchanged with other edits.
 */
export const namesFolderlessProject = (folder: string, projectId: string): boolean =>
  isFolderlessWireRoot(folder) ||
  (NodePath.basename(folder) === workspaceSegment(projectId) &&
    NodePath.basename(NodePath.dirname(folder)) === PROJECT_WORKSPACES_FOLDER);

/** Whether `folder` is, or is inside, the app-managed project workspaces. */
export const isInsideManagedProjectWorkspaces = (baseDir: string, folder: string): boolean => {
  const relative = NodePath.relative(
    NodePath.join(baseDir, PROJECT_WORKSPACES_FOLDER),
    NodePath.resolve(folder),
  );
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
};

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
