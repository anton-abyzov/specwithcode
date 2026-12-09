// @effect-diagnostics nodeBuiltinImport:off -- the test checks a real folder on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { writeSheetArtifact } from "./OfficeArtifacts.ts";
import {
  isInsideManagedProjectWorkspaces,
  MANAGED_WORKSPACES_ENV,
  managedProjectWorkspace,
  managedWorkspacesRoot,
  namesFolderlessProject,
  projectRuntimeRoot,
  runtimeRootOf,
} from "./ProjectRuntimeRoot.ts";

describe("managed workspaces in ~/Persi (1729)", () => {
  it("puts the installed app's workspaces in ~/Persi/Projects and any other data folder's inside it", () => {
    assert.equal(
      managedWorkspacesRoot("/home/ann/.specwithcode", {}, "/home/ann"),
      "/home/ann/Persi/Projects",
    );
    assert.equal(
      managedWorkspacesRoot("/home/ann/.specwithcode/", {}, "/home/ann"),
      "/home/ann/Persi/Projects",
    );
    // A dev server, a test or a check with its own data folder keeps the old place.
    assert.equal(
      managedWorkspacesRoot("/tmp/check/.specwithcode", {}, "/home/ann"),
      "/tmp/check/.specwithcode/project-workspaces",
    );
    assert.equal(
      managedWorkspacesRoot("/home/ann/.specweave-studio", {}, "/home/ann"),
      "/home/ann/.specweave-studio/project-workspaces",
    );
    assert.equal(
      managedWorkspacesRoot(
        "/tmp/check",
        { [MANAGED_WORKSPACES_ENV]: "/tmp/visible" },
        "/home/ann",
      ),
      "/tmp/visible",
    );
  });

  it("knows both places for attach refusals and echoed folders", () => {
    const home = NodeOS.homedir();
    const installed = NodePath.join(home, ".specwithcode");
    for (const folder of [
      NodePath.join(home, "Persi", "Projects", "p1"),
      NodePath.join(home, "Persi", "Projects", "p1", "docs"),
      NodePath.join(installed, "project-workspaces", "p1"),
    ])
      assert.isTrue(isInsideManagedProjectWorkspaces(installed, folder), folder);
    assert.isFalse(isInsideManagedProjectWorkspaces(installed, NodePath.join(home, "Persi")));
    assert.isFalse(
      isInsideManagedProjectWorkspaces(installed, NodePath.join(home, "Persi", "Projects2")),
    );
    assert.equal(
      managedProjectWorkspace(installed, "p1"),
      NodePath.join(home, "Persi", "Projects", "p1"),
    );
    assert.isTrue(namesFolderlessProject(NodePath.join(home, "Persi", "Projects", "p1"), "p1"));
    assert.isTrue(namesFolderlessProject("/x/.specwithcode/project-workspaces/p1", "p1"));
    assert.isFalse(namesFolderlessProject("/x/Projects/p1", "p1"));
    // Another letter case names the same folder on macOS and Windows disks.
    const upper = NodePath.join(home, "PERSI", "projects", "p1");
    assert.isTrue(isInsideManagedProjectWorkspaces(installed, upper, "darwin"));
    assert.isTrue(isInsideManagedProjectWorkspaces(installed, upper, "win32"));
    assert.isFalse(isInsideManagedProjectWorkspaces(installed, upper, "linux"));
    assert.isFalse(namesFolderlessProject(NodePath.join(home, "Persi", "Projects", "p2"), "p1"));
  });
});

describe("ProjectRuntimeRoot", () => {
  it("keeps every project id inside the managed folders", () => {
    const base = "/data/app";
    assert.equal(
      managedProjectWorkspace(base, "project-1"),
      "/data/app/project-workspaces/project-1",
    );
    for (const id of ["../escape", "a/b", ".hidden", "", "x".repeat(200)]) {
      const folder = managedProjectWorkspace(base, id);
      assert.isTrue(isInsideManagedProjectWorkspaces(base, folder), id);
      assert.equal(NodePath.dirname(folder), "/data/app/project-workspaces", id);
    }
    assert.isFalse(isInsideManagedProjectWorkspaces(base, "/data/app"));
    assert.isTrue(isInsideManagedProjectWorkspaces(base, "/data/app/project-workspaces/..notes"));
    // No two ids share a folder, also on case-insensitive disks and on Windows.
    const ids = ["ProjA", "proja", "..", "id-2e2e", "con", "notes.", "notes"];
    const folders = ids.map((id) => managedProjectWorkspace(base, id).toLowerCase());
    assert.equal(new Set(folders).size, ids.length);
    assert.isFalse(folders.some((folder) => /\/(con|notes\.)$/.test(folder)));
    assert.equal(projectRuntimeRoot(base, { id: "p", workspaceRoot: "/repos/p" }), "/repos/p");
  });

  it.effect("gives a project with no folder a private app folder that holds its artifacts", () =>
    Effect.gen(function* () {
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const project = { id: "project-notes", workspaceRoot: null };
      const root = yield* runtimeRootOf(project);
      assert.equal(root, managedProjectWorkspace(baseDir, project.id));
      assert.notEqual(root, NodeOS.homedir());
      assert.equal(NodeFS.statSync(root!).mode & 0o077, 0);

      const saved = yield* Effect.promise(() =>
        writeSheetArtifact(root!, {
          title: "Budget",
          tabs: [{ name: "Plan", cells: { A1: "Rent", B1: 2150 } }],
        }),
      );
      assert.isTrue(saved.created);
      assert.equal(
        NodeFS.realpathSync(saved.absolutePath),
        NodeFS.realpathSync(NodePath.join(root!, saved.relativePath)),
      );
      assert.isTrue(saved.relativePath.startsWith(".specweave/"));
      assert.isTrue(NodeFS.existsSync(saved.absolutePath));
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "project-runtime-root-" }).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
    ),
  );

  it.effect("returns the attached folder as it is, and null with no data folder known", () =>
    Effect.gen(function* () {
      assert.equal(yield* runtimeRootOf({ id: "p", workspaceRoot: "/repos/p" }), "/repos/p");
      assert.isNull(yield* runtimeRootOf({ id: "p", workspaceRoot: null }));
    }),
  );
});
