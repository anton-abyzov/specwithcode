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

export const PROJECT_WORKSPACES_FOLDER = "project-workspaces";

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** A project id as one path segment; an id that is not a plain name is hex-encoded. */
const workspaceSegment = (projectId: string): string =>
  SAFE_SEGMENT.test(projectId) ? projectId : `id-${Buffer.from(projectId).toString("hex")}`;

/** The app-managed folder of a project with no folder. The folder may not exist yet. */
export const managedProjectWorkspace = (baseDir: string, projectId: string): string =>
  NodePath.join(baseDir, PROJECT_WORKSPACES_FOLDER, workspaceSegment(projectId));

/** Whether `folder` is, or is inside, the app-managed project workspaces. */
export const isInsideManagedProjectWorkspaces = (baseDir: string, folder: string): boolean => {
  const relative = NodePath.relative(
    NodePath.join(baseDir, PROJECT_WORKSPACES_FOLDER),
    NodePath.resolve(folder),
  );
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

/** The attached folder, or the managed one when the project has none. */
export const projectRuntimeRoot = (
  baseDir: string,
  project: { readonly id: string; readonly workspaceRoot: string | null },
): string => project.workspaceRoot ?? managedProjectWorkspace(baseDir, project.id);

/** {@link projectRuntimeRoot}, making the managed folder (owner-only) when it is used. */
export const ensureProjectRuntimeRoot = async (
  baseDir: string,
  project: { readonly id: string; readonly workspaceRoot: string | null },
): Promise<string> => {
  if (project.workspaceRoot !== null) return project.workspaceRoot;
  const folder = managedProjectWorkspace(baseDir, project.id);
  await NodeFSP.mkdir(folder, { recursive: true, mode: 0o700 });
  return folder;
};
