// @effect-diagnostics nodeBuiltinImport:off -- the move works on real folders in a temp directory.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  moveManagedWorkspace,
  moveManagedWorkspaces,
  movedManagedWorkspaceProjects,
  projectIdOfSegment,
} from "./ManagedWorkspaceMove.ts";
import { MANAGED_WORKSPACES_ENV } from "./ManagedWorkspacesRoot.ts";
import { ensureProjectRuntimeRoot, workspaceSegment } from "./ProjectRuntimeRoot.ts";

let dir: string;
let baseDir: string;
let persi: string;
const previous = process.env[MANAGED_WORKSPACES_ENV];

const legacy = (segment: string) => NodePath.join(baseDir, "project-workspaces", segment);
const visible = (segment: string) => NodePath.join(persi, segment);
const write = (folder: string, name: string, text: string) => {
  NodeFS.mkdirSync(folder, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(folder, name), text);
};

beforeEach(() => {
  dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "persi-move-")));
  baseDir = NodePath.join(dir, ".specwithcode");
  persi = NodePath.join(dir, "Persi", "Projects");
  process.env[MANAGED_WORKSPACES_ENV] = persi;
});
afterEach(() => {
  if (previous === undefined) delete process.env[MANAGED_WORKSPACES_ENV];
  else process.env[MANAGED_WORKSPACES_ENV] = previous;
  NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("moving managed workspaces to ~/Persi (1729)", () => {
  it("moves each folder, leaves a link at the old path and changes nothing the second time", async () => {
    write(NodePath.join(legacy("p1"), ".specweave"), "doc.md", "plan");
    write(legacy("p2"), "notes.txt", "two");
    const first = await moveManagedWorkspaces(baseDir);
    expect(first.map((m) => [m.segment, m.outcome])).toEqual([
      ["p1", "moved"],
      ["p2", "moved"],
    ]);
    for (const segment of ["p1", "p2"]) {
      expect(NodeFS.lstatSync(legacy(segment)).isSymbolicLink()).toBe(true);
      expect(NodeFS.lstatSync(visible(segment)).isDirectory()).toBe(true);
    }
    // Old and new paths open the same files.
    expect(NodeFS.readFileSync(NodePath.join(legacy("p1"), ".specweave", "doc.md"), "utf8")).toBe(
      "plan",
    );
    expect(NodeFS.readFileSync(NodePath.join(visible("p2"), "notes.txt"), "utf8")).toBe("two");
    const second = await moveManagedWorkspaces(baseDir);
    expect(second.map((m) => m.outcome)).toEqual(["done-before", "done-before"]);
    expect(await movedManagedWorkspaceProjects(baseDir)).toEqual(
      expect.arrayContaining(["p1", "p2"]),
    );
  });

  it("never overwrites or merges a folder already at the new path", async () => {
    write(legacy("p1"), "old.txt", "old");
    write(visible("p1"), "new.txt", "new");
    const [move] = await moveManagedWorkspaces(baseDir);
    expect(move?.outcome).toBe("kept");
    expect(NodeFS.lstatSync(legacy("p1")).isDirectory()).toBe(true);
    expect(NodeFS.readdirSync(legacy("p1"))).toEqual(["old.txt"]);
    expect(NodeFS.readdirSync(visible("p1"))).toEqual(["new.txt"]);
    expect(await movedManagedWorkspaceProjects(baseDir)).toEqual([]);
  });

  it("counts a folder kept in place with the new path linked to it as moved for its threads", async () => {
    write(legacy("p1"), "a.txt", "a");
    NodeFS.mkdirSync(persi, { recursive: true });
    NodeFS.symlinkSync(legacy("p1"), visible("p1"), "dir");
    expect((await moveManagedWorkspace(baseDir, "p1")).outcome).toBe("done-before");
    expect(await movedManagedWorkspaceProjects(baseDir)).toEqual(["p1"]);
  });

  it("does nothing when the data folder keeps its workspaces inside it", async () => {
    delete process.env[MANAGED_WORKSPACES_ENV];
    write(legacy("p1"), "a.txt", "a");
    expect(await moveManagedWorkspaces(baseDir)).toEqual([]);
    expect(NodeFS.lstatSync(legacy("p1")).isDirectory()).toBe(true);
  });

  it("runs a project in its old folder until the server's start moves it, making no empty new one", async () => {
    write(legacy("p1"), "a.txt", "a");
    const before = await ensureProjectRuntimeRoot(baseDir, { id: "p1", workspaceRoot: null });
    expect(before).toBe(legacy("p1"));
    expect(NodeFS.existsSync(visible("p1"))).toBe(false);
    await moveManagedWorkspaces(baseDir);
    const after = await ensureProjectRuntimeRoot(baseDir, { id: "p1", workspaceRoot: null });
    expect(after).toBe(visible("p1"));
    expect(NodeFS.readFileSync(NodePath.join(after, "a.txt"), "utf8")).toBe("a");
    // A new project starts straight in the new place.
    const fresh = await ensureProjectRuntimeRoot(baseDir, { id: "p2", workspaceRoot: null });
    expect(fresh).toBe(visible("p2"));
  });

  it("reads project ids back from folder names", () => {
    for (const id of ["p1", "Weird/Id", "id-x"])
      expect(projectIdOfSegment(workspaceSegment(id))).toBe(id);
    expect(projectIdOfSegment("id-zz")).toBeNull();
  });
});
