// @effect-diagnostics nodeBuiltinImport:off - the fixture builds real folders and symlinks.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { NEW_FILE_REVISION } from "@specweave-studio/shared/officeSheet";
import { symlinksSupported } from "@specweave-studio/shared/testing/symlinks";

import * as ServerConfig from "../config.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as OfficeWriteRoots from "./OfficeWriteRoots.ts";
import * as WorkspaceEntries from "./WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./WorkspaceFileSystem.ts";
import * as WorkspacePaths from "./WorkspacePaths.ts";

const layerTest = Layer.empty.pipe(
  Layer.provideMerge(
    WorkspaceFileSystem.layer.pipe(
      Layer.provide(WorkspacePaths.layer),
      Layer.provide(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
    ),
  ),
  Layer.provideMerge(OfficeWriteRoots.layer),
  Layer.provideMerge(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
  Layer.provideMerge(WorkspacePaths.layer),
  Layer.provideMerge(VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer))),
  Layer.provide(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "studio-office-roots-test-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const BOARD = '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}';

const tempDir = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const made = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-office-roots-" });
  return yield* Effect.promise(() => NodeFSP.realpath(made));
});

const refused = <A, E>(effect: Effect.Effect<A, E, never>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => OfficeWriteRoots.officeWriteRefusalOf(error)),
  );

describe("isOfficeArtifactPath", () => {
  it("knows a board, a sheet and a form, also with the dots and spaces Windows drops", () => {
    for (const name of ["a.excalidraw", "A.EXCALIDRAW", "a.excalidraw.", "a.excalidraw. ."]) {
      expect(OfficeWriteRoots.isOfficeArtifactPath(`boards/${name}`), name).toBe(true);
    }
    expect(OfficeWriteRoots.isOfficeArtifactPath("notes/a.md")).toBe(false);
    expect(OfficeWriteRoots.isOfficeArtifactPath("a.excalidraw/notes.md")).toBe(false);
  });
});

it.layer(layerTest)("office files are saved only inside a project folder", (it) => {
  it.effect("refuses every such write until the server has registered its projects", () =>
    Effect.gen(function* () {
      const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const cwd = yield* tempDir;
      const message = yield* refused(
        files.writeFile({
          cwd,
          relativePath: "a.excalidraw",
          contents: BOARD,
          expectedRevision: NEW_FILE_REVISION,
        }),
      );
      expect(message).toContain("is not part of a project on this machine");
      expect(yield* Effect.promise(() => NodeFSP.readdir(cwd))).toEqual([]);
      // Other files are not this rule's business.
      yield* files.writeFile({ cwd, relativePath: "notes.md", contents: "hi\n" });
    }),
  );

  it.effect("saves inside a project folder and refuses a folder outside every project", () =>
    Effect.gen(function* () {
      const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const roots = yield* OfficeWriteRoots.OfficeWriteRoots;
      const project = yield* tempDir;
      const elsewhere = yield* tempDir;
      const asked: string[] = [];
      let saves = 0;
      roots.register(
        async (realFolder) => {
          asked.push(realFolder);
          return realFolder === project;
        },
        () => {
          saves += 1;
        },
      );
      yield* files.writeFile({
        cwd: project,
        relativePath: "boards/a.excalidraw",
        contents: BOARD,
        expectedRevision: NEW_FILE_REVISION,
      });
      expect(
        yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(project, "boards"))),
      ).toEqual(["a.excalidraw"]);
      for (const relativePath of ["a.excalidraw", "a.sheet.json", "a.form.json"]) {
        const message = yield* refused(
          files.writeFile({
            cwd: elsewhere,
            relativePath,
            contents: BOARD,
            expectedRevision: NEW_FILE_REVISION,
          }),
        );
        expect(message, relativePath).toContain(elsewhere);
      }
      expect(yield* Effect.promise(() => NodeFSP.readdir(elsewhere))).toEqual([]);
      // The rule is asked about the real folder, never the spelling the caller sent.
      expect(asked).toContain(project);
      expect(asked).toContain(elsewhere);
      // Lists of these files are told about a save, and only about one that happened.
      expect(saves).toBe(1);
    }),
  );

  it.effect("refuses a name spelled with a trailing dot or `/.`", () =>
    Effect.gen(function* () {
      const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const roots = yield* OfficeWriteRoots.OfficeWriteRoots;
      const elsewhere = yield* tempDir;
      roots.register(async () => false);
      yield* Effect.promise(() =>
        NodeFSP.writeFile(NodePath.join(elsewhere, "a.excalidraw"), BOARD),
      );
      for (const relativePath of ["a.excalidraw/.", "./a.excalidraw", "x/../a.excalidraw"]) {
        const result = yield* files
          .writeFile({ cwd: elsewhere, relativePath, contents: "{}" })
          .pipe(Effect.exit);
        expect(result._tag, relativePath).toBe("Failure");
      }
      expect(
        yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(elsewhere, "a.excalidraw"), "utf8"),
        ),
      ).toBe(BOARD);
    }),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a plain name that is a link to a board outside every project",
    () =>
      Effect.gen(function* () {
        const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
        const roots = yield* OfficeWriteRoots.OfficeWriteRoots;
        const elsewhere = yield* tempDir;
        roots.register(async () => false);
        const board = NodePath.join(elsewhere, "real.excalidraw");
        yield* Effect.promise(() => NodeFSP.writeFile(board, BOARD));
        yield* Effect.promise(() => NodeFSP.symlink(board, NodePath.join(elsewhere, "notes.txt")));
        const result = yield* files
          .writeFile({ cwd: elsewhere, relativePath: "notes.txt", contents: "{}" })
          .pipe(Effect.exit);
        expect(result._tag).toBe("Failure");
        expect(yield* Effect.promise(() => NodeFSP.readFile(board, "utf8"))).toBe(BOARD);
      }),
  );
});
