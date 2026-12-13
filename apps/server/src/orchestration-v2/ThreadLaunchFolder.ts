/**
 * Launch rules for a project with no folder. Its threads run in the project's
 * app-managed folder (see `ProjectRuntimeRoot`), which is not a Git repository.
 *
 * @module ThreadLaunchFolder
 */
import type { Project } from "@specweave-studio/contracts";

import type { ThreadLaunchWorkspaceStrategy as ThreadWorkspaceStrategy } from "./ThreadLaunchService.ts";

/** A project whose launch folder is known: its own, or its app-managed one. */
export type LaunchFolderProject = Project & { readonly workspaceRoot: string };

export const NO_FOLDER_BRANCH_REFUSAL =
  "This project has no folder, so its threads run in the project's own app folder without Git. Attach a folder or repository to use branches and worktrees.";

/** Whether a project with no folder can launch with this strategy: only plainly in its folder. */
export const folderlessAcceptsStrategy = (strategy: ThreadWorkspaceStrategy): boolean =>
  strategy.type === "root" && strategy.branch === undefined;

/**
 * A new worktree asked of a project with no folder (a default, a routine, an older
 * client) starts in the project's own folder instead. A named repository is left as
 * asked and refused later. Undefined when the strategy stays as it is.
 */
export const folderlessFallbackStrategy = (
  project: { readonly workspaceRoot: string | null } | undefined,
  strategy: ThreadWorkspaceStrategy,
): ThreadWorkspaceStrategy | undefined =>
  project?.workspaceRoot === null &&
  strategy.type === "worktree" &&
  strategy.repository === undefined &&
  (strategy.repositories?.length ?? 0) === 0
    ? { type: "root" as const }
    : undefined;
