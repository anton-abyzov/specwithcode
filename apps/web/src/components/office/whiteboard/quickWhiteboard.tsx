/**
 * The quick way to whiteboards, from anywhere in the app. The `whiteboard.new`
 * shortcut (Cmd+Option+W on a Mac, Ctrl+Alt+W elsewhere) opens the palette's
 * Whiteboards picker: "New whiteboard" first, then the project's boards, newest
 * first, found by name or folder. The palette's root search finds boards by
 * name too.
 *
 * Both go to the project page with a one-shot request: `?new=whiteboard` makes
 * an empty `.excalidraw` file in the project's artifacts folder and opens it,
 * `?open=<path>` opens a board. The page drops the request from the URL, so a
 * reload or Back never makes a second board or opens one again.
 */
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ProjectLibrarySnapshot,
} from "@specweave-studio/contracts";
import { isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";
import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useRef } from "react";

import { openCommandPalette } from "../../../commandPaletteBus";
import { resolveShortcutCommand } from "../../../keybindings";
import { takeHostFileOpen } from "../../../lib/openHostFile";
import { isTerminalFocused } from "../../../lib/terminalFocus";
import { useEnvironmentQuery } from "../../../state/query";
import { primaryServerKeybindingsAtom } from "../../../state/server";
import { useEnvironmentScopeAccess } from "../../../state/session";
import type { ProjectArtifact } from "../../../studio/projectArtifacts";
import { parseProjectWorkspaceSearch } from "../../../studio/projectPaneThreads";
import { projectWorkspace } from "../../../studio/projectWorkspace";
import { useArtifactOpener } from "../../studio/shell/useArtifactOpener";
import { toastManager } from "../../ui/toast";
import { useCreateWhiteboard } from "./newWhiteboard";

/** Words that find "New whiteboard" in the palette. */
export const NEW_WHITEBOARD_TERMS = [
  "whiteboard",
  "excalidraw",
  "diagram",
  "draw",
  "drawing",
  "sketch",
  "board",
  "canvas",
] as const;

/** Words that also list "New whiteboard in <project>" for every project; "board" is the SpecWeave Board's. */
const OTHER_PROJECT_TERMS = ["whiteboard", "excalidraw", "diagram", "sketch", "draw"] as const;

/** Whether a palette query asks for a whiteboard, so each project's own entry is offered. */
export function asksForWhiteboard(query: string): boolean {
  return query
    .trim()
    .toLowerCase()
    .replace(/^>\s*/, "")
    .split(/\s+/)
    .some(
      (word) =>
        word.length >= 3 &&
        OTHER_PROJECT_TERMS.some((term) => term.startsWith(word) || word.startsWith(term)),
    );
}

/**
 * The project page's search for a whiteboard request. On that project's own page the open thread
 * and pane stay; from anywhere else nothing of the page left behind comes along, since its
 * checkout and thread belong to another project.
 */
const requestSearch =
  (
    target: { readonly samePage: boolean; readonly checkout: string | null },
    request: { readonly new: "whiteboard" } | { readonly open: string },
  ) =>
  (previous: Record<string, unknown>): Record<string, unknown> => {
    const { new: _new, open: _open, ...rest } = previous;
    return {
      ...(target.samePage ? rest : {}),
      ...(target.checkout === null ? {} : { checkout: target.checkout }),
      ...request,
    };
  };

export interface WhiteboardTarget {
  readonly projectKey: string;
  /** Whether this project's page is the one open now. */
  readonly samePage: boolean;
  /** The copy to open it on; null for a project not on screen, which opens on its own. */
  readonly checkout: string | null;
}

/** The navigation that makes and opens a new whiteboard in a project. */
export function newWhiteboardDestination(target: WhiteboardTarget) {
  return {
    to: "/projects/$projectKey",
    params: { projectKey: target.projectKey },
    search: requestSearch(target, { new: "whiteboard" }),
  } as const;
}

/** The navigation that opens one of a project's whiteboards. */
export function openWhiteboardDestination(target: WhiteboardTarget, path: string) {
  return {
    to: "/projects/$projectKey",
    params: { projectKey: target.projectKey },
    search: requestSearch(target, { open: path }),
  } as const;
}

/** A whiteboard file the project lists, for the picker and the palette's search. */
export interface WhiteboardEntry {
  /** Project-relative, with `/` separators. */
  readonly path: string;
  readonly name: string;
  /** The folder it sits in below `.specweave/artifacts/`, or its folder elsewhere; null at the top. */
  readonly folder: string | null;
  readonly modifiedAt: number;
}

const ARTIFACTS_FOLDER = ".specweave/artifacts/";

/** The project's whiteboards in a Library snapshot, newest first. Older servers list none. */
export function whiteboardsInLibrary(
  library: ProjectLibrarySnapshot | null | undefined,
): ReadonlyArray<WhiteboardEntry> {
  const entries: WhiteboardEntry[] = [];
  for (const output of library?.outputs ?? []) {
    if (!isWhiteboardPath(output.path)) continue;
    const slash = output.path.lastIndexOf("/");
    const directory = slash < 0 ? "" : output.path.slice(0, slash + 1);
    const folder = directory.startsWith(ARTIFACTS_FOLDER)
      ? directory.slice(ARTIFACTS_FOLDER.length, -1)
      : directory.slice(0, -1);
    const modifiedAt = Date.parse(output.modifiedAt);
    entries.push({
      path: output.path,
      name: output.path.slice(slash + 1),
      folder: folder === "" ? null : folder,
      modifiedAt: Number.isNaN(modifiedAt) ? 0 : modifiedAt,
    });
  }
  return entries.toSorted((a, b) => b.modifiedAt - a.modifiedAt);
}

const NO_WHITEBOARDS: ReadonlyArray<WhiteboardEntry> = [];

/** The whiteboards of one project on one machine, from the same snapshot its page reads. */
export function useProjectWhiteboards(
  target: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId } | null,
): ReadonlyArray<WhiteboardEntry> {
  const query = useEnvironmentQuery(
    target === null
      ? null
      : projectWorkspace.library({
          environmentId: target.environmentId,
          input: { projectId: target.projectId },
        }),
  );
  const library = query.data ?? null;
  return useMemo(
    () => (library === null ? NO_WHITEBOARDS : whiteboardsInLibrary(library)),
    [library],
  );
}

/** Words a board is found by: its name in words, its folder, and what it is. */
export function whiteboardSearchTerms(entry: WhiteboardEntry): string[] {
  const stem = entry.name.replace(/\.excalidraw$/i, "");
  return [
    stem,
    stem.replace(/[-_.]+/g, " "),
    ...(entry.folder === null ? [] : [entry.folder, entry.folder.replace(/[/_-]+/g, " ")]),
    "whiteboard",
    "excalidraw",
    "board",
    "open",
  ];
}

/** Listens for the `whiteboard.new` shortcut anywhere in the app: it opens the Whiteboards picker. */
export function useWhiteboardShortcut(): void {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const command = resolveShortcutCommand(event, keybindings, {
        context: { terminalFocus: isTerminalFocused() },
      });
      if (command !== "whiteboard.new") return;
      event.preventDefault();
      event.stopPropagation();
      // A held key repeats; one press makes one board.
      if (event.repeat) return;
      openCommandPalette({ open: "whiteboards" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);
}

/**
 * A project page's whiteboard request: "new", a board's path to open, or none. The route reads
 * it for the page it names and passes it down, so a page being left that is still shown while
 * its popups close never sees the next page's request.
 */
export type WhiteboardRequest = "new" | (string & {}) | null;

export function whiteboardRequestOf(search: {
  readonly new?: string | undefined;
  readonly open?: string | undefined;
}): WhiteboardRequest {
  return search.new === "whiteboard" ? "new" : (search.open ?? null);
}

/**
 * Whether the URL of a whiteboard request says only what the page reads of it. The route drops
 * the parts that would clear the page's thread (see parseProjectWorkspaceSearch), but the URL
 * keeps them and they would act, or close the board, once the request is gone. They go first.
 */
export function useWhiteboardLinkSettled(request: WhiteboardRequest): boolean {
  const stray = useLocation({
    select: ({ search }) => {
      const raw = search as Record<string, unknown>;
      const parsed = parseProjectWorkspaceSearch(raw);
      return (["pane", "thread", "threadEnvironment", "checkout"] as const).some(
        (key) => raw[key] !== undefined && raw[key] !== parsed[key],
      );
    },
  });
  const navigate = useNavigate();
  const clean = request !== null && stray;
  useEffect(() => {
    if (!clean) return;
    void navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => parseProjectWorkspaceSearch(previous),
      replace: true,
    } as never);
  }, [clean, navigate]);
  return !clean;
}

/**
 * Takes a project page's one-shot whiteboard request once. `?new=whiteboard`
 * waits until this window's write access is known, makes the board and opens
 * it; without write access it says why and makes nothing. `?open=<path>` waits
 * for the project's artifacts and opens that board, with Previous and Next
 * stepping through the project's other boards. Returns the editor overlay.
 */
export function useWhiteboardDeepLink(input: {
  readonly request: WhiteboardRequest;
  /** The thread beside the page is settled: changing it later would close the board. */
  readonly ready: boolean;
  /** The request names a checkout that is gone; it is dropped with a notice. */
  readonly checkoutGone?: boolean;
  readonly environmentId: EnvironmentId;
  /** The project, for a board the operating system asked to open (1728). */
  readonly projectId?: string | undefined;
  readonly workspaceRoot: string;
  readonly artifacts: ReadonlyArray<ProjectArtifact>;
  readonly loaded: boolean;
  /** Rereads the project's artifacts, so a new board is listed at once. */
  readonly onCreated?: () => void;
}): ReactNode {
  const {
    request,
    projectId,
    ready,
    checkoutGone = false,
    environmentId,
    workspaceRoot,
    artifacts,
    loaded,
  } = input;
  const navigate = useNavigate();
  const linkSettled = useWhiteboardLinkSettled(request);
  const access = useEnvironmentScopeAccess(environmentId, AuthFilesystemWriteScope);
  const whiteboards = useCreateWhiteboard(environmentId, workspaceRoot);
  const opener = useArtifactOpener(environmentId, workspaceRoot, undefined, projectId);
  const taken = useRef<string | null>(null);
  const createdRef = useRef(input.onCreated);
  createdRef.current = input.onCreated;
  const { create } = whiteboards;
  const { open, openPath } = opener;
  useEffect(() => {
    if (request === null) {
      taken.current = null;
      return;
    }
    if (taken.current === request || !ready || !linkSettled) return;
    if (!checkoutGone && (request === "new" ? access === "unknown" : !loaded)) return;
    taken.current = request;
    void navigate({
      to: ".",
      search: ({ new: _new, open: _open, ...rest }: Record<string, unknown>) => rest,
      replace: true,
    } as never);
    if (checkoutGone) {
      toastManager.add({
        type: "error",
        title: request === "new" ? "Could not create whiteboard" : "Could not open whiteboard",
        description: "The checkout this link names is no longer part of this project.",
      });
      return;
    }
    if (request !== "new") {
      // Opened from Finder or a link: the viewer says so, and a board under an extra
      // folder or a worktree is read and saved against that folder.
      const from = projectId === undefined ? null : takeHostFileOpen(projectId, request);
      if (from !== null) {
        openPath(request, request.split("/").pop() ?? request, from);
        return;
      }
      const boards = artifacts.filter(
        (artifact) => artifact.kind === "whiteboard" && artifact.root === null,
      );
      const board = boards.find((artifact) => artifact.path === request);
      if (board) open(board, boards);
      else openPath(request, request.split("/").pop() ?? request);
      return;
    }
    if (access !== "granted") {
      toastManager.add({
        type: "error",
        title: "Could not create whiteboard",
        description:
          access === "signed-out"
            ? "This browser is signed out of this machine. Reload the page to sign in again."
            : "This window may not change files on this machine.",
      });
      return;
    }
    void create().then((path) => {
      if (path === null) return;
      openPath(path, path.split("/").pop() ?? path);
      createdRef.current?.();
    });
  }, [
    access,
    artifacts,
    checkoutGone,
    create,
    linkSettled,
    loaded,
    navigate,
    open,
    openPath,
    projectId,
    ready,
    request,
  ]);
  return opener.viewer;
}

/** The deep link as a component, so a page mounts it only when it has a folder for boards. */
export function WhiteboardDeepLink(props: Parameters<typeof useWhiteboardDeepLink>[0]): ReactNode {
  return useWhiteboardDeepLink(props);
}
