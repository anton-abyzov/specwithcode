/**
 * Projects with no folder (1646): a project made with just a name has no folder,
 * no Git and no SpecWeave until one is attached. Only servers whose config says
 * `folderlessProjects` take `noFolder` and `project.folder.detach`; older ones
 * always need a folder.
 */
import type { NewProjectKind } from "./projectCreation";

/** Whether the server keeps projects with no folder. */
export function supportsFolderlessProjects(
  config: { readonly folderlessProjects?: boolean | undefined } | null | undefined,
): boolean {
  return config?.folderlessProjects === true;
}

/**
 * Whether New project creates this project with no folder: a code project on a server
 * that supports it, while the Folder or repository row stays collapsed.
 */
export function newProjectCreatesWithoutFolder(input: {
  readonly kind: NewProjectKind;
  readonly supported: boolean;
  readonly folderExpanded: boolean;
}): boolean {
  return input.kind === "code" && input.supported && !input.folderExpanded;
}

/**
 * The folder half of New project's create input. With no folder only `noFolder` goes:
 * no location, no GitHub publish and no SpecWeave, which all need a folder. Otherwise
 * today's fields: the chosen parent (the machine's own default folder goes as no parent,
 * so a server that has not made it yet creates it instead of refusing a missing parent),
 * GitHub for a new folder, and SpecWeave where the server offers it.
 */
export function newProjectFolderFields<Target>(input: {
  readonly kind: NewProjectKind;
  readonly withoutFolder: boolean;
  readonly folderPath: string | null;
  readonly machineDefaultFolder: string | null;
  readonly usesExistingFolder: boolean;
  readonly publishesToGitHub: boolean;
  readonly githubTarget: Target | null;
  readonly specweaveOffered: boolean;
  readonly usesSpecweave: boolean;
}): {
  readonly noFolder?: true;
  readonly parentPath?: string;
  readonly github: Target | null;
  readonly specweave?: boolean;
} {
  if (input.kind !== "code") return { github: null };
  if (input.withoutFolder) return { noFolder: true, github: null };
  return {
    ...(input.folderPath && input.folderPath !== input.machineDefaultFolder
      ? { parentPath: input.folderPath }
      : {}),
    github: input.publishesToGitHub && !input.usesExistingFolder ? input.githubTarget : null,
    // Unoffered (an older server) it is left out.
    ...(input.specweaveOffered ? { specweave: input.usesSpecweave } : {}),
  };
}

/** The empty state's words for a pane that reads the project's folder. */
export const ATTACH_FOLDER_ACTION = "Attach folder or repository";

/** What the detach confirmation promises: nothing on disk goes, the project keeps the rest. */
export const DETACH_FOLDER_CONSEQUENCE =
  "Nothing on disk is deleted. Threads, goal, instructions and memory stay with the project, and new threads run in its app folder. Git, the board and file search stay off until you attach a folder again.";
