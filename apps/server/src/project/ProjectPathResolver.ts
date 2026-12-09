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
  /** The project is archived: it yields a shared folder to an active one. */
  readonly archived?: boolean;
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
  /** Hidden from the sidebar by its owner; an active project comes first on a shared folder. */
  readonly archived?: boolean;
  readonly additionalFolders: ReadonlyArray<string>;
}

export interface ResolvableThread {
  readonly threadId: string;
  readonly projectId: string;
  readonly worktreePath: string | null;
  readonly updatedAt: string;
  /** An archived thread keeps its worktree but no longer counts as activity. */
  readonly archived?: boolean;
}

/** macOS and Windows disks ignore letter case, and macOS stores names in one Unicode form. */
const fold = (value: string, platform: NodeJS.Platform): string => {
  // Canonical form only. A compatibility form (NFKC) would turn a fullwidth slash inside a
  // name into a separator, and this is a rule that allows, so it must never match too much.
  // Lower case only, one character to one: an upper-case round trip would make `ß` equal
  // `ss` and a dotless `ı` equal `i`, which these disks keep apart. Only macOS also ignores
  // the Unicode form; Windows keeps the two forms apart, and Linux compares bytes.
  if (platform === "darwin") return value.normalize("NFC").toLowerCase();
  if (platform === "win32") return value.toLowerCase();
  return value;
};

const separatorOf = (platform: NodeJS.Platform) => (platform === "win32" ? "\\" : "/");

/** `child` inside `root` (or equal to it) as a relative path, else null. Both are absolute. */
const within = (root: string, child: string, platform: NodeJS.Platform): string | null => {
  const sep = separatorOf(platform);
  const base = root.endsWith(sep) ? root.slice(0, -1) : root;
  const exact = child === base || child.startsWith(base + sep);
  if (exact) return child.slice(base.length + 1);
  // Names are compared one by one, split before folding: nothing inside a name can become
  // a separator, and folding may change a name's length.
  const baseNames = base.split(sep);
  const childNames = child.split(sep);
  if (childNames.length < baseNames.length) return null;
  for (let index = 0; index < baseNames.length; index += 1) {
    if (fold(baseNames[index]!, platform) !== fold(childNames[index]!, platform)) return null;
  }
  return childNames
    .slice(baseNames.length)
    .map((name) => (platform === "darwin" ? name.normalize("NFC") : name))
    .join(sep);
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
      Number(left.root.archived === true) - Number(right.root.archived === true) ||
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

// The promise API resolves natively, so the name comes back as the disk stores it and two
// spellings of one folder agree.
const nativeRealpath: Realpath = (target) => NodeFSP.realpath(target);

const realOrNull = (realpath: Realpath, target: string): Promise<string | null> =>
  realpath(target).catch(() => null);

const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error
    ? String((error as { readonly code: unknown }).code)
    : undefined;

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
  const realpath = input.realpath ?? nativeRealpath;
  const live = input.projects.filter((project) => project.deletedAt === null);
  const liveIds = new Set(live.map((project) => project.id));
  const lastActivity = new Map<string, string>();
  for (const thread of input.threads) {
    if (thread.archived === true) continue;
    const known = lastActivity.get(thread.projectId);
    if (known === undefined || thread.updatedAt > known)
      lastActivity.set(thread.projectId, thread.updatedAt);
  }
  const roots: ProjectRoot[] = [];
  const add = async (
    project: { readonly id: string; readonly updatedAt: string; readonly archived?: boolean },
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
      archived: project.archived === true,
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
    if (
      thread.worktreePath === null ||
      thread.worktreePath.trim() === "" ||
      !NodePath.isAbsolute(thread.worktreePath) ||
      !liveIds.has(thread.projectId)
    )
      continue;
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
  /** Forgets the folder list, after a project is deleted or its folders change. */
  readonly invalidate: () => void;
}

/** How long the folder list is reused. An autosave asks on every save. */
const ROOTS_TTL_MS = 1000;
/** Symbolic links followed by hand for a path whose end does not exist yet. */
const MAX_LINK_HOPS = 16;

type LinkStat = (target: string) => Promise<{ isSymbolicLink(): boolean }>;

export function makeProjectPathResolver(deps: {
  readonly baseDir: string;
  readonly loadProjects: () => Promise<ReadonlyArray<ResolvableProject>>;
  readonly loadThreads: () => Promise<ReadonlyArray<ResolvableThread>>;
  /** The lexical protected-path rule; asked before any file system call. */
  readonly isDenied: (candidatePath: string) => boolean;
  /** The protected-path rule by file identity (a hard link, another mount of a protected folder). */
  readonly isProtected?: (realPath: string) => Promise<boolean>;
  readonly realpath?: Realpath;
  readonly lstat?: LinkStat;
  readonly readlink?: (target: string) => Promise<string>;
  readonly now?: () => number;
  readonly platform?: NodeJS.Platform;
}): ProjectPathResolver {
  const realpath = deps.realpath ?? nativeRealpath;
  const lstat = deps.lstat ?? ((target: string) => NodeFSP.lstat(target));
  const readlink = deps.readlink ?? ((target: string) => NodeFSP.readlink(target));
  const now = deps.now ?? Date.now;
  let cached: { readonly at: number; readonly roots: Promise<ReadonlyArray<ProjectRoot>> } | null =
    null;
  const load = () => {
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
  /** The folder list, and whether it was read for this call. */
  const roots = (): {
    readonly list: Promise<ReadonlyArray<ProjectRoot>>;
    readonly fresh: boolean;
  } =>
    cached !== null && now() - cached.at < ROOTS_TTL_MS
      ? { list: cached.roots, fresh: false }
      : { list: load(), fresh: true };
  /**
   * The path with symlinks resolved; a missing tail is kept under its resolved folder.
   * "refused" for anything that cannot be followed to an end: a link to a protected place,
   * a loop, a folder that may not be read. A dangling link is followed to where it points.
   */
  const realTarget = async (absolutePath: string): Promise<string | "refused"> => {
    let current = absolutePath;
    let tail: string[] = [];
    for (let hops = 0; ;) {
      try {
        const real = await realpath(current);
        return tail.length === 0 ? real : NodePath.join(real, ...tail.toReversed());
      } catch (error) {
        const code = errorCode(error);
        if (code !== "ENOENT" && code !== "ENOTDIR") return "refused";
      }
      // Missing, or a link whose target is missing: the link is followed, never taken as a name.
      let link: string | null = null;
      try {
        if ((await lstat(current)).isSymbolicLink()) link = await readlink(current);
      } catch (error) {
        const code = errorCode(error);
        if (code !== "ENOENT" && code !== "ENOTDIR") return "refused";
      }
      if (link !== null) {
        hops += 1;
        if (hops > MAX_LINK_HOPS) return "refused";
        // A relative target is read from the folder the link really sits in, as the system
        // does, not from the spelling that led to it.
        let holder: string;
        try {
          holder = await realpath(NodePath.dirname(current));
        } catch {
          return "refused";
        }
        current = NodePath.resolve(holder, link);
        if (deps.isDenied(current)) return "refused";
        continue;
      }
      const parent = NodePath.dirname(current);
      if (parent === current) return NodePath.join(current, ...tail.toReversed());
      tail = [...tail, NodePath.basename(current)];
      current = parent;
    }
  };
  const resolve = async (written: string, freshRoots = false): Promise<ProjectPathResolution> => {
    if (!NodePath.isAbsolute(written) || written.includes("\0")) return { kind: "invalid" };
    const absolutePath = NodePath.resolve(written);
    if (deps.isDenied(absolutePath)) return { kind: "protected" };
    const real = await realTarget(absolutePath);
    if (real === "refused" || deps.isDenied(real)) return { kind: "protected" };
    if (deps.isProtected !== undefined && (await deps.isProtected(real)))
      return { kind: "protected" };
    const known = freshRoots ? { list: load(), fresh: true } : roots();
    let matches = matchProjectPath(await known.list, real, deps.platform);
    // A folder added, or a project made, a moment ago is not in a list read before it:
    // nothing is refused on the strength of an old list.
    if (matches.length === 0 && !known.fresh)
      matches = matchProjectPath(await load(), real, deps.platform);
    return { kind: "resolved", matches };
  };
  return {
    resolve,
    // Asked before a save: a project deleted, or a folder removed, a moment ago must not
    // pass on the strength of a reused list, so this one always reads the projects again.
    isProjectFolder: async (folder) => {
      const resolution = await resolve(folder, true);
      return resolution.kind === "resolved" && resolution.matches.length > 0;
    },
    invalidate: () => {
      cached = null;
    },
  };
}
