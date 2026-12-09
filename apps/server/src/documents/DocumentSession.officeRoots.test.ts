// @effect-diagnostics nodeBuiltinImport:off - the fixture writes a real sheet and looks for files beside it.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as OfficeWriteRoots from "../workspace/OfficeWriteRoots.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as DocumentSession from "./DocumentSession.ts";
import { SHEET_SIDECAR_DIR } from "./sheetYDoc.ts";

const layerFiles = WorkspaceFileSystem.layer.pipe(
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
);

const layerTest = DocumentSession.layer.pipe(
  Layer.provideMerge(layerFiles),
  Layer.provideMerge(OfficeWriteRoots.layer),
  Layer.provideMerge(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
  Layer.provideMerge(WorkspacePaths.layer),
  Layer.provideMerge(VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer))),
  Layer.provide(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "studio-session-roots-test-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const TEXT = JSON.stringify({ title: "Budget", tabs: [{ name: "Plan", cells: { A1: "Item" } }] });
const RELATIVE = "budget.sheet.json";

const folderWithSheet = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const cwd = NodeFS.realpathSync(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-session-roots-" }),
  );
  NodeFS.writeFileSync(NodePath.join(cwd, RELATIVE), TEXT);
  return cwd;
});

it.layer(layerTest, { excludeTestServices: true })("a sheet outside every project", (it) => {
  it.effect("opens to view, and is refused for editing before anything is kept beside it", () =>
    Effect.gen(function* () {
      const sessions = yield* DocumentSession.DocumentSession;
      const roots = yield* OfficeWriteRoots.OfficeWriteRoots;
      const project = yield* folderWithSheet;
      const elsewhere = yield* folderWithSheet;
      roots.register(async (folder) => folder === project);
      const first = (cwd: string, access: "edit" | "view") =>
        sessions
          .open({ cwd, relativePath: RELATIVE, sessionKey: `window-${access}`, access })
          .pipe(Stream.take(1), Stream.runCollect, Effect.scoped);

      const refused = yield* first(elsewhere, "edit").pipe(Effect.flip);
      expect(refused.detail).toContain("is not part of a project on this machine");
      expect(NodeFS.readdirSync(elsewhere)).toEqual([RELATIVE]);

      const viewed = yield* first(elsewhere, "view");
      expect(Array.from(viewed)[0]).toMatchObject({ type: "snapshot", access: "view" });
      const edited = yield* first(project, "edit");
      expect(Array.from(edited)[0]).toMatchObject({ type: "snapshot", access: "edit" });
      yield* sessions.settleAll;
      expect(NodeFS.existsSync(NodePath.join(elsewhere, SHEET_SIDECAR_DIR))).toBe(false);
    }),
  );
});
