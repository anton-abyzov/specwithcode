/**
 * Where app-managed project workspaces live (1729): `~/Persi/Projects` for the installed
 * app's data folder, `<data folder>/project-workspaces` for any other one.
 *
 * @module ManagedWorkspacesRoot
 */
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain path helpers.
import * as NodePath from "node:path";

export const PROJECT_WORKSPACES_FOLDER = "project-workspaces";
/** The visible folder the installed app keeps project workspaces in, under the home (1729). */
export const PERSI_FOLDER = "Persi";
export const PERSI_PROJECTS_FOLDER = "Projects";
/** Overrides where managed workspaces live, for checks run against a scratch data folder. */
export const MANAGED_WORKSPACES_ENV = "SPECWITHCODE_MANAGED_WORKSPACES_DIR";
/** The installed app's data folder in the home; only it moves its workspaces to `~/Persi`. */
const INSTALLED_DATA_FOLDER = ".specwithcode";

/** Where managed workspaces lived before 1729, and still do for any other data folder. */
export const legacyManagedWorkspacesRoot = (baseDir: string): string =>
  NodePath.join(baseDir, PROJECT_WORKSPACES_FOLDER);

/**
 * Where this data folder keeps its managed project workspaces: the override, else
 * `~/Persi/Projects` for the installed app's `~/.specwithcode`, else the old place
 * inside the data folder (tests, dev servers with their own data folder, checks).
 */
export const managedWorkspacesRoot = (
  baseDir: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = NodeOS.homedir(),
): string => {
  const override = env[MANAGED_WORKSPACES_ENV]?.trim();
  if (override) return NodePath.resolve(override);
  return NodePath.resolve(baseDir) === NodePath.join(home, INSTALLED_DATA_FOLDER)
    ? NodePath.join(home, PERSI_FOLDER, PERSI_PROJECTS_FOLDER)
    : legacyManagedWorkspacesRoot(baseDir);
};

/** Both roots, new first; one entry when they are the same folder. */
export const managedWorkspacesRoots = (baseDir: string): ReadonlyArray<string> => {
  const current = managedWorkspacesRoot(baseDir);
  const legacy = legacyManagedWorkspacesRoot(baseDir);
  return current === legacy ? [current] : [current, legacy];
};
