/**
 * Where a sheet, a whiteboard or a form may be saved (1728): only in a folder
 * a live project owns on this machine, or inside one.
 *
 * The file writer asks this service once it knows the real folder and the
 * real file a write lands in, so a path spelled another way, a link, or a
 * caller other than `projects.writeFile` (a live sheet session) meets the
 * same rule. The server registers its projects after it starts; until then,
 * and whenever the lookup fails, such a write is refused.
 *
 * @module workspace/OfficeWriteRoots
 */
import { SHEET_ARTIFACT_SUFFIX } from "@specweave-studio/shared/officeSheet";
import { isFormPath } from "@specweave-studio/shared/officeForm";
import { isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

type ProjectFolderCheck = (realFolder: string) => Promise<boolean>;

/**
 * Whether the path names a sheet, a whiteboard or a form. Windows drops dots and
 * spaces from the end of a name, so `board.excalidraw.` is a whiteboard too.
 */
export const isOfficeArtifactPath = (path: string): boolean => {
  const name = path.replace(/[. ]+$/u, "");
  return (
    name.toLowerCase().endsWith(SHEET_ARTIFACT_SUFFIX) || isWhiteboardPath(name) || isFormPath(name)
  );
};

export const officeWriteRefusal = (cwd: string): string =>
  `This file can only be saved inside a project folder, and ${cwd} is not part of a project on this machine. Add the folder to a project, or copy the file into one.`;

/** Thrown by the writer; `projects.writeFile` shows its message as it is. */
export class OfficeWriteRefusedError extends Error {
  readonly code = "EOFFICEOUTSIDEPROJECT";
  constructor(cwd: string) {
    super(officeWriteRefusal(cwd));
    this.name = "OfficeWriteRefusedError";
  }
}

/** The refusal inside a writer failure, or null. */
export const officeWriteRefusalOf = (error: unknown): string | null => {
  for (let current = error, depth = 0; depth < 4; depth += 1) {
    if (current instanceof OfficeWriteRefusedError) return current.message;
    if (typeof current !== "object" || current === null || !("cause" in current)) return null;
    current = (current as { readonly cause: unknown }).cause;
  }
  return null;
};

export class OfficeWriteRoots extends Context.Service<
  OfficeWriteRoots,
  {
    /** Called once by the server with its projects' folders, and what to do after a save. */
    readonly register: (check: ProjectFolderCheck, onWritten?: () => void) => void;
    /** The writer saved a sheet, a whiteboard or a form: lists of them are out of date. */
    readonly written: () => void;
    /** False until a check is registered, and when the check itself fails. */
    readonly isProjectFolder: ProjectFolderCheck;
  }
>()("specweave-studio/workspace/OfficeWriteRoots") {}

export const layer = Layer.sync(OfficeWriteRoots, () => {
  let registered: ProjectFolderCheck | null = null;
  let afterWrite: (() => void) | null = null;
  return OfficeWriteRoots.of({
    register: (check, onWritten) => {
      registered = check;
      afterWrite = onWritten ?? null;
    },
    written: () => afterWrite?.(),
    isProjectFolder: (realFolder) =>
      registered === null ? Promise.resolve(false) : registered(realFolder).catch(() => false),
  });
});
