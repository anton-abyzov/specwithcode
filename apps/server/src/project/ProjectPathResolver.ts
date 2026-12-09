/**
 * Which project owns a file on this machine (1728).
 *
 * A project has several folders: the one its owner attached or the app-managed one,
 * extra folders, and its threads' worktrees. The owner of a path is the project whose
 * folder holds it most closely: the longest containing folder wins, whatever its kind.
 * Folders are compared with symlinks resolved, so the old and the new place of a
 * managed workspace (1729) are one folder. When two projects share a folder, the one
 * whose threads were active last comes first.
 *
 * @module ProjectPathResolver
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain helpers shared by promise callers.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain path helpers.
import * as NodePath from "node:path";

import { managedWorkspacesRoots, workspaceSegment } from "./ProjectRuntimeRoot.ts";

export type ProjectRootKind = "folder" | "managed" | "additional" | "worktree";

/** One folder of one project, as stored and with its symlinks resolved. */
export interface ProjectRoot {
  readonly projectId: string;
  readonly kind: ProjectRootKind;
  /** The folder as the project names it; what a client passes back as `cwd`. */
  readonly path: string;
  readonly realPath: string;
  /** The thread whose worktree this is. */
  readonly threadId?: string;
  /** Latest activity of any thread of the project, ISO; null when it has no threads. */
  readonly lastActivity: string | null;
  readonly updatedAt: string;
}

export interface ProjectPathMatch {
  readonly projectId: string;
  readonly rootKind: ProjectRootKind;
  readonly rootPath: string;
  /** The path inside `rootPath`, with forward slashes; empty when the path is the root. */
  readonly relativePath: string;
  readonly threadId?: string;
}

export interface ResolvableProject {
  readonly id: string;
  readonly workspaceRoot: string | null;
  readonly updatedAt: string;
  readonly deletedAt: string | null;
  readonly additionalFolders: ReadonlyArray<string>;
}

export interface ResolvableThread {
  readonly threadId: string;
  readonly projectId: string;
  readonly worktreePath: string | null;
  readonly updatedAt: string;
}

/** macOS and Windows disks ignore letter case, and macOS stores names in one Unicode form. */
const fold = (value: string, platform: NodeJS.Platform): string => {
  const normal = value.normalize("NFC");
  return platform === "darwin" || platform === "win32" ? normal.toLowerCase() : normal;
};

const separatorOf = (platform: NodeJS.Platform) => (platform === "win32" ? "\\" : "/");

/** `child` inside `root` (or equal to it) as a relative path, else null. Both are absolute. */
const within = (root: string, child: string, platform: NodeJS.Platform): string | null => {
  const sep = separatorOf(platform);
  const base = root.endsWith(sep) ? root.slice(0, -1) : root;
  const exact = child === base || child.startsWith(base + sep);
  if (exact) return child.slice(base.length + 1);
  const foldedBase = fold(base, platform);
  const foldedChild = fold(child, platform);
  if (foldedChild === foldedBase) return "";
  if (!foldedChild.startsWith(foldedBase + sep)) return null;
  // Folding can change a name's length, so the tail is cut by segments, not by offset.
  const depth = foldedBase.split(sep).length;
  return child.normalize("NFC").split(sep).slice(depth).join(sep);
};

const KIND_ORDER: Record<ProjectRootKind, number> = {
  worktree: 0,
  folder: 1,
  managed: 1,
  additional: 2,
};

/**
 * The projects that hold `realTarget`, the owner first: longest folder, then the project
 * with the latest thread activity, then the latest settings change, then the id. One
 * entry per project (its closest folder).
 */
export function matchProjectPath(
  roots: ReadonlyArray<ProjectRoot>,
  realTarget: string,
  platform: NodeJS.Platform = process.platform,
): ReadonlyArray<ProjectPathMatch> {
  const sep = separatorOf(platform);
  const holding = roots.flatMap((root) => {
    const relative = within(root.realPath, realTarget, platform);
    return relative === null ? [] : [{ root, relative }];
  });
  holding.sort(
    (left, right) =>
      right.root.realPath.length - left.root.realPath.length ||
      (right.root.lastActivity ?? "").localeCompare(left.root.lastActivity ?? "") ||
      right.root.updatedAt.localeCompare(left.root.updatedAt) ||
      KIND_ORDER[left.root.kind] - KIND_ORDER[right.root.kind] ||
      left.root.projectId.localeCompare(right.root.projectId),
  );
  const seen = new Set<string>();
  const matches: ProjectPathMatch[] = [];
  for (const { root, relative } of holding) {
    if (seen.has(root.projectId)) continue;
    seen.add(root.projectId);
    matches.push({
      projectId: root.projectId,
      rootKind: root.kind,
      rootPath: root.path,
      relativePath: relative.split(sep).join("/"),
      ...(root.threadId === undefined ? {} : { threadId: root.threadId }),
    });
  }
  return matches;
}

type Realpath = (target: string) => Promise<string>;

const realOrNull = (realpath: Realpath, target: string): Promise<string | null> =>
  realpath(target).catch(() => null);

/**
 * Every folder of every live project, resolved. A folder that does not exist (a managed
 * workspace nobody has used yet, a removed worktree) is left out; nothing is created.
 */
export async function collectProjectRoots(input: {
  readonly baseDir: string;
  readonly projects: ReadonlyArray<ResolvableProject>;
  readonly threads: ReadonlyArray<ResolvableThread>;
  readonly realpath?: Realpath;
}): Promise<ReadonlyArray<ProjectRoot>> {
  const realpath = input.realpath ?? ((target: string) => NodeFSP.realpath(target));
  const live = input.projects.filter((project) => project.deletedAt === null);
  const liveIds = new Set(live.map((project) => project.id));
  const lastActivity = new Map<string, string>();
  for (const thread of input.threads) {
    const known = lastActivity.get(thread.projectId);
    if (known === undefined || thread.updatedAt > known)
      lastActivity.set(thread.projectId, thread.updatedAt);
  }
  const roots: ProjectRoot[] = [];
  const add = async (
    project: { readonly id: string; readonly updatedAt: string },
    kind: ProjectRootKind,
    folder: string,
    threadId?: string,
  ) => {
    const realPath = await realOrNull(realpath, folder);
    if (realPath === null) return;
    // The old and the new place of a managed workspace are one folder: list it once.
    if (roots.some((root) => root.projectId === project.id && root.realPath === realPath)) return;
    roots.push({
      projectId: project.id,
      kind,
      path: folder,
      realPath,
      ...(threadId === undefined ? {} : { threadId }),
      lastActivity: lastActivity.get(project.id) ?? null,
      updatedAt: project.updatedAt,
    });
  };
  for (const project of live) {
    if (project.workspaceRoot !== null) await add(project, "folder", project.workspaceRoot);
    else
      for (const root of managedWorkspacesRoots(input.baseDir))
        await add(project, "managed", NodePath.join(root, workspaceSegment(project.id)));
    for (const folder of project.additionalFolders) await add(project, "additional", folder);
  }
  const byId = new Map(live.map((project) => [project.id, project]));
  for (const thread of input.threads) {
    if (thread.worktreePath === null || !liveIds.has(thread.projectId)) continue;
    await add(byId.get(thread.projectId)!, "worktree", thread.worktreePath, thread.threadId);
  }
  return roots;
}

export type ProjectPathResolution =
  | { readonly kind: "resolved"; readonly matches: ReadonlyArray<ProjectPathMatch> }
  | { readonly kind: "protected" }
  | { readonly kind: "invalid" };

export interface ProjectPathResolver {
  /** The owners of an absolute path on this machine. The path need not exist. */
  readonly resolve: (absolutePath: string) => Promise<ProjectPathResolution>;
  /** Whether `folder` is, or is inside, a folder of a live project. */
  readonly isProjectFolder: (folder: string) => Promise<boolean>;
}

/** How long the folder list is reused. An autosave asks on every save. */
const ROOTS_TTL_MS = 3000;

export function makeProjectPathResolver(deps: {
  readonly baseDir: string;
  readonly loadProjects: () => Promise<ReadonlyArray<ResolvableProject>>;
  readonly loadThreads: () => Promise<ReadonlyArray<ResolvableThread>>;
  /** The lexical protected-path rule; asked before any file system call. */
  readonly isDenied: (candidatePath: string) => boolean;
  readonly realpath?: Realpath;
  readonly now?: () => number;
  readonly platform?: NodeJS.Platform;
}): ProjectPathResolver {
  const realpath = deps.realpath ?? ((target: string) => NodeFSP.realpath(target));
  const now = deps.now ?? Date.now;
  let cached: { readonly at: number; readonly roots: Promise<ReadonlyArray<ProjectRoot>> } | null =
    null;
  const roots = () => {
    if (cached !== null && now() - cached.at < ROOTS_TTL_MS) return cached.roots;
    const loading = Promise.all([deps.loadProjects(), deps.loadThreads()]).then(
      ([projects, threads]) =>
        collectProjectRoots({ baseDir: deps.baseDir, projects, threads, realpath }),
    );
    cached = { at: now(), roots: loading };
    // A failed load is not kept: the next call asks again.
    loading.catch(() => {
      if (cached?.roots === loading) cached = null;
    });
    return loading;
  };
  /** The path with symlinks resolved; a missing tail is kept under its resolved folder. */
  const realTarget = async (absolutePath: string): Promise<string> => {
    const tail: string[] = [];
    let current = absolutePath;
    for (;;) {
      const real = await realOrNull(realpath, current);
      if (real !== null) return tail.length === 0 ? real : NodePath.join(real, ...tail.reverse());
      const parent = NodePath.dirname(current);
      if (parent === current) return absolutePath;
      tail.push(NodePath.basename(current));
      current = parent;
    }
  };
  const resolve = async (written: string): Promise<ProjectPathResolution> => {
    if (!NodePath.isAbsolute(written)) return { kind: "invalid" };
    const absolutePath = NodePath.resolve(written);
    if (deps.isDenied(absolutePath)) return { kind: "protected" };
    const real = await realTarget(absolutePath);
    if (deps.isDenied(real)) return { kind: "protected" };
    return { kind: "resolved", matches: matchProjectPath(await roots(), real, deps.platform) };
  };
  return {
    resolve,
    isProjectFolder: async (folder) => {
      const resolution = await resolve(folder);
      return resolution.kind === "resolved" && resolution.matches.length > 0;
    },
  };
}
