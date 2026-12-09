/**
 * Where a file the operating system handed to the app opens (1728).
 *
 * The server says which projects' folders contain the file, best first. A file
 * under a project's own folder opens on that project's page by its path inside
 * the project. A file under an extra folder or a thread's worktree opens the
 * same way, with the folder it sits under kept for the viewer in memory, since
 * a full path never goes into a URL. A file no project owns is a loose file.
 */
import {
  LOOSE_FILE_REFUSAL,
  type ProjectLooseFileFailure,
  type ProjectPathMatch,
} from "@specweave-studio/contracts";
import { WHITEBOARD_DIR, isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";
import { createContext } from "react";

export type HostFileOpenPlan =
  | {
      readonly kind: "project";
      readonly projectId: string;
      /** Relative to `root`, or to the project's own folder when `root` is null. */
      readonly relativePath: string;
      /** The extra folder or worktree the file sits under; null for the project's own folder. */
      readonly root: string | null;
    }
  | { readonly kind: "loose"; readonly path: string }
  | { readonly kind: "unsupported"; readonly reason: string };

export function planHostFileOpen(
  path: string,
  matches: ReadonlyArray<ProjectPathMatch>,
): HostFileOpenPlan {
  if (!isWhiteboardPath(path))
    return {
      kind: "unsupported",
      reason: "Only Excalidraw whiteboards (.excalidraw) open this way.",
    };
  const match = matches[0];
  if (match === undefined) return { kind: "loose", path };
  return {
    kind: "project",
    projectId: match.projectId,
    relativePath: match.relativePath,
    root: match.rootKind === "folder" || match.rootKind === "managed" ? null : match.rootPath,
  };
}

/** What a viewer opened from outside the app needs beyond the path in the URL. */
export interface HostFileOpenContext {
  /** The folder the path is relative to, when it is not the project's own. */
  readonly root: string | null;
  /** What the viewer's breadcrumb says the file was opened from. */
  readonly origin: string;
}

// One-shot and in memory: the project page takes it when it opens the board the URL names.
const pending = new Map<string, HostFileOpenContext>();
const contextKey = (projectId: string, relativePath: string) => `${projectId}\0${relativePath}`;

export function rememberHostFileOpen(
  projectId: string,
  relativePath: string,
  context: HostFileOpenContext,
): void {
  // A handful at most: a request the page never took must not stay for good.
  if (pending.size >= 16) pending.clear();
  pending.set(contextKey(projectId, relativePath), context);
}

export function takeHostFileOpen(
  projectId: string,
  relativePath: string,
): HostFileOpenContext | null {
  const key = contextKey(projectId, relativePath);
  const context = pending.get(key) ?? null;
  pending.delete(key);
  return context;
}

/** The file's own name, whichever separator its machine writes paths with. */
export function hostFileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/**
 * A free path in a project's artifacts folder for a copy of a file: its own
 * name, or the name with `-2`, `-3`… when a file of that name is already there.
 * Names compare without case, as the file systems the app runs on mostly do.
 */
export function copyDestination(name: string, taken: ReadonlyArray<string>): string {
  const used = new Set(taken.map((path) => path.toLowerCase()));
  const dot = name.toLowerCase().lastIndexOf(".excalidraw");
  // A file named just `.excalidraw` keeps its type on every name tried.
  const stem = dot > 0 ? name.slice(0, dot) : dot === 0 ? "whiteboard" : name;
  const suffix = dot >= 0 ? name.slice(dot) : "";
  for (let copy = 1; ; copy += 1) {
    const candidate = `${WHITEBOARD_DIR}/${copy === 1 ? stem : `${stem}-${copy}`}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * A loose board opened from Finder with a one-file grant (1728 D-03): the
 * viewer that shows `path` reads and saves it by `grantId`. Held only in this
 * React tree's memory, never in a URL, the history or storage; it is gone when
 * the viewer closes or the window reloads.
 */
export interface LooseFileGrantTarget {
  readonly path: string;
  readonly grantId: string;
}

export const LooseFileGrantContext = createContext<LooseFileGrantTarget | null>(null);

/** What a refused loose read or save means for the viewer, from whatever the call failed with. */
export function looseFileFailure(error: unknown): {
  readonly failure: ProjectLooseFileFailure;
  readonly message: string;
} {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const tagged = error as {
      readonly _tag: unknown;
      readonly failure?: unknown;
      readonly message?: unknown;
    };
    if (
      tagged._tag === "ProjectLooseFileError" &&
      typeof tagged.failure === "string" &&
      typeof tagged.message === "string"
    )
      return { failure: tagged.failure as ProjectLooseFileFailure, message: tagged.message };
    // The machine does not take this window as the app's own: the same as a grant that ended.
    if (tagged._tag === "EnvironmentAuthorizationError")
      return { failure: "refused", message: LOOSE_FILE_REFUSAL };
  }
  return {
    failure: "failed",
    message: "The file could not be reached. Open it again from Finder.",
  };
}
