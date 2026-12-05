/**
 * Linking a project with no folder to its copy on another machine (1647).
 *
 * A copy with no folder has nothing to fingerprint: it shares its identity, goal,
 * instructions and memory, never a repository. So it links only with another copy
 * with no folder, and only through a caller that checked the other machine says
 * `optionalProjectFolder`. Older machines refuse such a link half-way, after the
 * kept copy wrote its identity, so they are refused before anything is written.
 */
import {
  FOLDERLESS_WIRE_ROOT_PREFIX,
  type Project,
  type ProjectLinkKeptContent,
  type RepositoryFingerprint,
} from "@specweave-studio/contracts";

/** What a copy with no folder reports as its fingerprint: no repositories at all. */
export const EMPTY_LINK_FINGERPRINT: RepositoryFingerprint = {
  root: "folder",
  repositories: [],
  skippedLinks: 0,
  truncated: false,
};

/** The placeholder a preview names for a copy with no folder; the wire form older peers read. */
export const folderlessLinkRoot = (projectId: string): string =>
  `${FOLDERLESS_WIRE_ROOT_PREFIX}${projectId}`;

/** Added to `needs_update` when the other machine predates links of copies with no folder. */
export const FOLDERLESS_LINK_NEEDS_UPDATE =
  "This project has no folder, and the other machine cannot link one yet. Update SpecWithCode there, then link again.";

/** The upgrade message for a named machine, said before anything is created or written. */
export const folderlessLinkUpdateMessage = (machineLabel: string): string =>
  `This project has no folder, and ${machineLabel} runs an older SpecWithCode that cannot link one. Update SpecWithCode on ${machineLabel}, then add the project there again.`;

/** Why a copy with no folder and a folder-backed copy are not linked. */
export const folderlessMismatchDetail = (ownFolderless: boolean): string =>
  ownFolderless
    ? "This copy has no folder and the other copy has one: attach a folder here, or detach the other copy's folder, then link again."
    : "The other copy has no folder and this one has: attach a folder there, or detach this copy's folder, then link again.";

/** Whether a copy has no folder attached. */
export const isFolderless = (project: Pick<Project, "workspaceRoot">): boolean =>
  project.workspaceRoot === null;

/**
 * The goal and instructions a joining copy with no folder takes from the kept copy:
 * only when it has neither, so a copy's own words are never replaced.
 */
export function adoptedKeptContent(
  own: { readonly goal?: string | undefined; readonly instructions?: string | undefined },
  kept: ProjectLinkKeptContent | undefined,
): ProjectLinkKeptContent | undefined {
  if (kept === undefined) return undefined;
  if (own.goal?.trim() || own.instructions?.trim()) return undefined;
  if (!kept.goal.trim() && !kept.instructions.trim()) return undefined;
  return { goal: kept.goal, instructions: kept.instructions };
}
