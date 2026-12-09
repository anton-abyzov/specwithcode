/**
 * Where a sheet, a whiteboard or a form may be saved through `projects.writeFile` (1728).
 *
 * A client names the folder a write lands in. For these files that folder has to be one a
 * live project owns on this machine, or sit inside one: an editor only ever saves a file it
 * opened from a project. The check runs before the file system is touched.
 *
 * @module OfficeWriteBoundary
 */
import { SHEET_ARTIFACT_SUFFIX } from "@specweave-studio/shared/officeSheet";
import { isFormPath } from "@specweave-studio/shared/officeForm";
import { isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";

/** Whether the path names a sheet, a whiteboard or a form. */
export const isOfficeArtifactPath = (relativePath: string): boolean =>
  relativePath.toLowerCase().endsWith(SHEET_ARTIFACT_SUFFIX) ||
  isWhiteboardPath(relativePath) ||
  isFormPath(relativePath);

export const officeWriteRefusal = (cwd: string): string =>
  `This file can only be saved inside a project folder, and ${cwd} is not part of a project on this machine. Add the folder to a project, or open the file from Finder to edit it where it is.`;

/** Null when the write may go ahead, else why not. */
export const checkOfficeWrite = async (
  input: { readonly cwd: string; readonly relativePath: string },
  isProjectFolder: (folder: string) => Promise<boolean>,
): Promise<string | null> => {
  if (!isOfficeArtifactPath(input.relativePath)) return null;
  return (await isProjectFolder(input.cwd)) ? null : officeWriteRefusal(input.cwd);
};
