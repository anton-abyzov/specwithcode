/**
 * How a project with no folder travels to clients.
 *
 * A project's `workspaceRoot` is `null` when no folder is attached. Clients released
 * before that was possible (the iPhone and Android apps, older desktop builds) decode
 * `workspaceRoot` as a required string and drop the whole project list on a `null`.
 * So the encoded form keeps a string there and adds `folderless: true`; decoding turns
 * that back into `null`. The string is the app-managed folder the project's threads run
 * in, so an older client that sends it back as a working folder still names a real one.
 *
 * @module projectFolderWire
 */

/** Stands in for the folder when the server did not say where the project runs. */
export const FOLDERLESS_WIRE_ROOT_PREFIX = "/.specwithcode-no-folder/";

interface FolderWireType {
  readonly id: string;
  readonly workspaceRoot: string | null;
  readonly managedWorkspaceRoot?: string | undefined;
}

interface FolderWireEncoded {
  readonly id: string;
  readonly workspaceRoot: string | null;
  readonly folderless?: boolean | undefined;
}

export function isFolderlessWireRoot(workspaceRoot: string | null): boolean {
  return workspaceRoot === null || workspaceRoot.startsWith(FOLDERLESS_WIRE_ROOT_PREFIX);
}

/** Encoded form to the form clients and the server work with. */
export function decodeProjectFolderWire<Wire extends FolderWireEncoded>(
  wire: Wire,
): Omit<Wire, "folderless" | "workspaceRoot"> & FolderWireType {
  const { folderless, workspaceRoot, ...rest } = wire;
  if (folderless !== true && !isFolderlessWireRoot(workspaceRoot)) {
    return { ...rest, workspaceRoot } as Omit<Wire, "folderless" | "workspaceRoot"> &
      FolderWireType;
  }
  return {
    ...rest,
    workspaceRoot: null,
    ...(workspaceRoot === null || isFolderlessWireRoot(workspaceRoot)
      ? {}
      : { managedWorkspaceRoot: workspaceRoot }),
  } as Omit<Wire, "folderless" | "workspaceRoot"> & FolderWireType;
}

type EncodedFolder<Type> = Omit<Type, "managedWorkspaceRoot" | "workspaceRoot"> & {
  readonly workspaceRoot: string;
  readonly folderless?: boolean;
};

/** The form older clients can read: a string folder, marked `folderless`. */
export function encodeProjectFolderWire<Type extends FolderWireType>(
  project: Type,
): EncodedFolder<Type> {
  const { managedWorkspaceRoot, workspaceRoot, ...rest } = project;
  if (workspaceRoot !== null) return { ...rest, workspaceRoot } as EncodedFolder<Type>;
  return {
    ...rest,
    workspaceRoot: managedWorkspaceRoot ?? `${FOLDERLESS_WIRE_ROOT_PREFIX}${project.id}`,
    folderless: true,
  } as EncodedFolder<Type>;
}
