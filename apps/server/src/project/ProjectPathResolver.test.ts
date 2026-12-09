// @effect-diagnostics nodeBuiltinImport:off - the fixture builds real folders and symlinks.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  collectProjectRoots,
  makeProjectPathResolver,
  matchProjectPath,
  type ProjectRoot,
  type ResolvableProject,
  type ResolvableThread,
} from "./ProjectPathResolver.ts";
import { legacyManagedWorkspacesRoot, workspaceSegment } from "./ProjectRuntimeRoot.ts";

const root = (over: Partial<ProjectRoot> & Pick<ProjectRoot, "projectId" | "realPath">) =>
  ({
    kind: "folder",
    path: over.realPath,
    lastActivity: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  }) satisfies ProjectRoot;

describe("matchProjectPath", () => {
  it("picks the longest containing folder, whatever its kind", () => {
    const matches = matchProjectPath(
      [
        root({ projectId: "outer", realPath: "/work/outer" }),
        root({ projectId: "inner", realPath: "/work/outer/libs/shared", kind: "additional" }),
      ],
      "/work/outer/libs/shared/boards/a.excalidraw",
      "linux",
    );
    expect(matches.map((match) => match.projectId)).toEqual(["inner", "outer"]);
    expect(matches[0]).toMatchObject({
      rootKind: "additional",
      relativePath: "boards/a.excalidraw",
    });
    expect(matches[1]?.relativePath).toBe("libs/shared/boards/a.excalidraw");
  });

  it("breaks a shared folder by latest thread activity, then settings change, then id", () => {
    const shared = "/work/kernel";
    const byActivity = matchProjectPath(
      [
        root({ projectId: "a", realPath: shared, lastActivity: "2026-12-01T00:00:00.000Z" }),
        root({ projectId: "b", realPath: shared, lastActivity: "2026-12-08T00:00:00.000Z" }),
        root({ projectId: "c", realPath: shared }),
      ],
      `${shared}/x.excalidraw`,
      "linux",
    );
    expect(byActivity.map((match) => match.projectId)).toEqual(["b", "a", "c"]);
    const byUpdate = matchProjectPath(
      [
        root({ projectId: "b", realPath: shared }),
        root({ projectId: "a", realPath: shared }),
        root({ projectId: "z", realPath: shared, updatedAt: "2026-06-01T00:00:00.000Z" }),
      ],
      `${shared}/x.excalidraw`,
      "linux",
    );
    expect(byUpdate.map((match) => match.projectId)).toEqual(["z", "a", "b"]);
  });

  it("names the thread of a worktree and lists each project once", () => {
    const matches = matchProjectPath(
      [
        root({ projectId: "p", realPath: "/work/p" }),
        root({ projectId: "p", realPath: "/trees/p/t1", kind: "worktree", threadId: "t1" }),
      ],
      "/trees/p/t1/docs/b.excalidraw",
      "linux",
    );
    expect(matches).toEqual([
      {
        projectId: "p",
        rootKind: "worktree",
        rootPath: "/trees/p/t1",
        relativePath: "docs/b.excalidraw",
        threadId: "t1",
      },
    ]);
  });

  it("ignores letter case and Unicode form on macOS and Windows only", () => {
    const roots = [root({ projectId: "p", realPath: "/Users/A/Caf\u00e9" })];
    const decomposed = "/users/a/Cafe\u0301/Board.excalidraw";
    expect(matchProjectPath(roots, decomposed, "darwin")[0]?.relativePath).toBe("Board.excalidraw");
    expect(matchProjectPath(roots, decomposed, "linux")).toEqual([]);
    expect(
      matchProjectPath(
        [root({ projectId: "w", realPath: "C:\\Work\\P" })],
        "c:\\work\\p\\sub\\a.excalidraw",
        "win32",
      )[0],
    ).toMatchObject({ projectId: "w", relativePath: "sub/a.excalidraw" });
  });

  it("does not treat a sibling with the same prefix as inside", () => {
    expect(
      matchProjectPath(
        [root({ projectId: "p", realPath: "/work/app" })],
        "/work/app-old/a",
        "linux",
      ),
    ).toEqual([]);
  });
});

describe("collectProjectRoots and the resolver", () => {
  let home: string;
  const project = (over: Partial<ResolvableProject> & { id: string }): ResolvableProject => ({
    workspaceRoot: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    additionalFolders: [],
    ...over,
  });
  const make = (projects: ResolvableProject[], threads: ResolvableThread[] = []) =>
    makeProjectPathResolver({
      baseDir: NodePath.join(home, "data"),
      loadProjects: async () => projects,
      loadThreads: async () => threads,
      isDenied: (candidate) => candidate.includes(`${NodePath.sep}.ssh`),
    });

  beforeEach(async () => {
    home = await NodeFSP.realpath(await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ppr-")));
  });
  afterEach(async () => {
    await NodeFSP.rm(home, { recursive: true, force: true });
  });

  it("finds a folderless project through its managed workspace, plain and encoded ids", async () => {
    const baseDir = NodePath.join(home, "data");
    const ids = ["e0935e6d-c5b9-4fac-939f-3731924c1b84", "Project:With Odd/Id"];
    for (const id of ids) {
      const folder = NodePath.join(legacyManagedWorkspacesRoot(baseDir), workspaceSegment(id));
      await NodeFSP.mkdir(NodePath.join(folder, "course"), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(folder, "course", "a.excalidraw"), "{}");
    }
    const resolver = make(ids.map((id) => project({ id })));
    for (const id of ids) {
      const file = NodePath.join(
        legacyManagedWorkspacesRoot(baseDir),
        workspaceSegment(id),
        "course",
        "a.excalidraw",
      );
      const resolution = await resolver.resolve(file);
      expect(resolution).toMatchObject({
        kind: "resolved",
        matches: [{ projectId: id, rootKind: "managed", relativePath: "course/a.excalidraw" }],
      });
    }
  });

  it("treats the old link and the moved folder of a managed workspace as one folder", async () => {
    const baseDir = NodePath.join(home, "data");
    const moved = NodePath.join(home, "Persi", "Projects", "p1");
    await NodeFSP.mkdir(moved, { recursive: true });
    await NodeFSP.mkdir(legacyManagedWorkspacesRoot(baseDir), { recursive: true });
    const link = NodePath.join(legacyManagedWorkspacesRoot(baseDir), "p1");
    await NodeFSP.symlink(moved, link, "dir");
    await NodeFSP.writeFile(NodePath.join(moved, "b.excalidraw"), "{}");
    const roots = await collectProjectRoots({
      baseDir,
      projects: [project({ id: "p1" })],
      threads: [],
    });
    expect(roots).toHaveLength(1);
    const resolver = make([project({ id: "p1" })]);
    for (const spelling of [
      NodePath.join(link, "b.excalidraw"),
      NodePath.join(moved, "b.excalidraw"),
    ])
      expect(await resolver.resolve(spelling)).toMatchObject({
        kind: "resolved",
        matches: [{ projectId: "p1", relativePath: "b.excalidraw" }],
      });
  });

  it("never returns a deleted project, and skips folders that do not exist", async () => {
    const folder = NodePath.join(home, "gone");
    await NodeFSP.mkdir(folder);
    const resolver = make([
      project({ id: "dead", workspaceRoot: folder, deletedAt: "2026-12-01T00:00:00.000Z" }),
      project({ id: "unused" }),
    ]);
    expect(await resolver.resolve(NodePath.join(folder, "a.excalidraw"))).toEqual({
      kind: "resolved",
      matches: [],
    });
    // Asking never made the unused project's managed folder.
    await expect(NodeFSP.stat(NodePath.join(home, "data"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("does not match through a symlink that leaves the project", async () => {
    const inside = NodePath.join(home, "proj");
    const outside = NodePath.join(home, "elsewhere");
    await NodeFSP.mkdir(inside);
    await NodeFSP.mkdir(outside);
    await NodeFSP.writeFile(NodePath.join(outside, "a.excalidraw"), "{}");
    await NodeFSP.symlink(outside, NodePath.join(inside, "out"), "dir");
    const resolver = make([project({ id: "p", workspaceRoot: inside })]);
    expect(await resolver.resolve(NodePath.join(inside, "out", "a.excalidraw"))).toEqual({
      kind: "resolved",
      matches: [],
    });
  });

  it("resolves a file that does not exist yet under an existing folder", async () => {
    const inside = NodePath.join(home, "proj");
    await NodeFSP.mkdir(inside);
    const resolver = make([project({ id: "p", workspaceRoot: inside })]);
    expect(await resolver.resolve(NodePath.join(inside, "new", "a.excalidraw"))).toMatchObject({
      matches: [{ projectId: "p", relativePath: "new/a.excalidraw" }],
    });
    expect(await resolver.isProjectFolder(NodePath.join(inside, "new"))).toBe(true);
    expect(await resolver.isProjectFolder(home)).toBe(false);
  });

  it("includes extra folders and thread worktrees, and ranks by thread activity", async () => {
    const main = NodePath.join(home, "main");
    const extra = NodePath.join(home, "extra");
    const tree = NodePath.join(home, "trees", "t1");
    for (const folder of [main, extra, tree]) await NodeFSP.mkdir(folder, { recursive: true });
    const resolver = make(
      [project({ id: "p", workspaceRoot: main, additionalFolders: [extra] })],
      [
        {
          threadId: "t1",
          projectId: "p",
          worktreePath: tree,
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
      ],
    );
    expect(await resolver.resolve(NodePath.join(extra, "a.excalidraw"))).toMatchObject({
      matches: [{ rootKind: "additional", rootPath: extra }],
    });
    expect(await resolver.resolve(NodePath.join(tree, "a.excalidraw"))).toMatchObject({
      matches: [{ rootKind: "worktree", threadId: "t1" }],
    });
  });

  it("refuses a protected path before touching the disk, and a relative path", async () => {
    let touched = 0;
    const resolver = makeProjectPathResolver({
      baseDir: home,
      loadProjects: async () => {
        touched += 1;
        return [];
      },
      loadThreads: async () => [],
      isDenied: (candidate) => candidate.includes(".ssh"),
      realpath: async (target) => {
        touched += 1;
        return target;
      },
    });
    expect(await resolver.resolve("/home/me/.ssh/a.excalidraw")).toEqual({ kind: "protected" });
    expect(await resolver.resolve("a.excalidraw")).toEqual({ kind: "invalid" });
    expect(touched).toBe(0);
  });

  it("refuses a path whose real location is protected", async () => {
    const resolver = makeProjectPathResolver({
      baseDir: home,
      loadProjects: async () => [],
      loadThreads: async () => [],
      isDenied: (candidate) => candidate.includes(".ssh"),
      realpath: async () => "/home/me/.ssh/id",
    });
    expect(await resolver.resolve("/tmp/innocent.excalidraw")).toEqual({ kind: "protected" });
  });

  it("reuses the folder list for a few seconds", async () => {
    let loads = 0;
    let clock = 0;
    const resolver = makeProjectPathResolver({
      baseDir: home,
      loadProjects: async () => {
        loads += 1;
        return [];
      },
      loadThreads: async () => [],
      isDenied: () => false,
      now: () => clock,
    });
    await resolver.resolve(NodePath.join(home, "a"));
    await resolver.resolve(NodePath.join(home, "b"));
    expect(loads).toBe(1);
    clock = 5000;
    await resolver.resolve(NodePath.join(home, "c"));
    expect(loads).toBe(2);
  });
});
