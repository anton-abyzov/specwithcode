// @effect-diagnostics nodeBuiltinImport:off -- synthetic destination swaps and links.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  ShareBundleId,
  type ShareBundleDetail,
  type ShareBundleEntry,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { addToProject } from "./addToProject.ts";
import type { BlobReader } from "./ZipWriter.ts";

const input = {
  id: ShareBundleId.make("a".repeat(32)),
  folder: "copy",
  projectId: ProjectId.make("test"),
  settings: [],
  dryRun: false,
};
const guard = { isDenied: () => false, matchesProtectedIdentity: async () => false };
const entry = (path: string, role: ShareBundleEntry["role"] = "original"): ShareBundleEntry => ({
  path,
  role,
  type: "file",
  size: 2,
  sha256: "a".repeat(64),
  crc32: "00000000",
});
const bundle = (entries: ShareBundleEntry[]): ShareBundleDetail => ({
  manifest: {
    version: 1,
    id: input.id,
    createdAt: "2026-12-18T00:00:00.000Z",
    title: "Book",
    rootHash: "b".repeat(64),
    entries,
  },
  local: {
    origin: "received",
    signerFingerprint: "sample",
    importedAt: "2026-12-18T00:00:00.000Z",
  },
});
const read: BlobReader = async function* () {
  yield Buffer.from("a");
  yield Buffer.from("b");
};
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
  const folder = NodePath.join(root, input.folder);
  return { fs, root, folder };
});
it.effect(
  "previews every executable and setting without writing, then releases only exact ticks",
  () =>
    Effect.gen(function* () {
      const { fs, root, folder } = yield* fixture;
      const scripts = ["JS", "mjs", "sh", "command", "bat", "ps1", "py"].map(
        (ext) => "lib/run." + ext,
      );
      const settings = [
        ".CLAUDE/a",
        ".Codex/a",
        ".Cursor/a",
        ".Agents/a",
        ".VSCODE/a",
        ".MCP.json",
        "AGENTS.md",
        "Claude.MD",
      ].map((path) => "sub/" + path);
      const html = ["a.HTML", "b.htm"];
      const detail = bundle(
        [...scripts, ...html, ...settings]
          .map((path) => entry(path))
          .concat([
            entry("x.png", "export"),
            entry("page.html", "view"),
            entry("index.html", "index"),
            entry("persi-share.json"),
          ]),
      );
      const preview = yield* addToProject({ ...input, dryRun: true }, root, detail, read, guard);
      expect(preview.risks).toEqual([
        ...scripts.map((path) => ({ path, kind: "script" })),
        ...html.map((path) => ({ path, kind: "html" })),
        ...settings.map((path) => ({ path, kind: "settings" })),
      ]);
      expect(preview.written).toEqual([]);
      expect(yield* fs.exists(folder)).toBe(false);
      const result = yield* addToProject(
        { ...input, settings: ["sub/.CLAUDE/a", "sub/agents.md"] },
        root,
        detail,
        read,
        guard,
      );
      expect(result.written).toEqual([...scripts, ...html, "sub/.CLAUDE/a", "x.png"]);
      expect(yield* fs.readFileString(NodePath.join(folder, "x.png"))).toBe("ab");
      expect(yield* fs.readDirectory(NodePath.join(folder, "sub"))).toEqual([".CLAUDE"]);
      for (const path of ["page.html", "index.html", "persi-share.json"])
        expect(yield* fs.exists(NodePath.join(folder, path))).toBe(false);
      expect(
        (yield* addToProject(input, root, detail, read, guard).pipe(Effect.flip)).message,
      ).toContain("already exists");
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect(
  "refuses traversal, .git, folded settings collisions, protected targets and linked projects",
  () =>
    Effect.gen(function* () {
      const { fs, root, folder } = yield* fixture;
      const detail = bundle([entry("ok")]);
      for (const name of ["../x", "a/b", ".git", ".CLAUDE"])
        yield* addToProject({ ...input, folder: name }, root, detail, read, guard).pipe(
          Effect.flip,
        );
      for (const paths of [["d/.Git/config"], ["../escape"], ["AGENTS.md", "agents.md"]])
        yield* addToProject(
          { ...input, settings: ["AGENTS.md"] },
          root,
          bundle(paths.map((p) => entry(p))),
          read,
          guard,
        ).pipe(Effect.flip);
      yield* addToProject(input, root, detail, read, { ...guard, isDenied: () => true }).pipe(
        Effect.flip,
      );
      const alias = NodePath.join(root, "alias");
      yield* fs.symlink(root, alias);
      yield* addToProject(input, alias, detail, read, guard).pipe(Effect.flip);
      expect(yield* fs.exists(folder)).toBe(false);
      yield* fs.symlink(root, folder);
      yield* addToProject(input, root, detail, read, guard).pipe(Effect.flip);
      expect(yield* fs.exists(NodePath.join(root, "ok"))).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect.each(["symlink", "hard link", "renamed parent", "short read", "read failure"])(
  "rolls back the entire copy after %s",
  (attack) =>
    Effect.gen(function* () {
      const { fs, root, folder } = yield* fixture;
      const outside = NodePath.join(root, "outside");
      yield* fs.writeFileString(outside, "safe");
      let count = 0;
      const source: BlobReader = async function* () {
        if (++count === 1) {
          yield Buffer.from("ok");
          return;
        }
        const dir = NodePath.join(folder, "nested");
        const name = NodePath.join(dir, "next");
        if (attack === "symlink") {
          await NodeFSP.unlink(name);
          await NodeFSP.symlink(outside, name);
        }
        if (attack === "hard link") await NodeFSP.link(name, NodePath.join(root, "linked"));
        if (attack === "renamed parent") {
          await NodeFSP.rename(dir, dir + "-old");
          await NodeFSP.symlink(root, dir);
        }
        if (attack === "read failure") throw new Error("fixture");
        yield Buffer.from(attack === "short read" ? "a" : "ab");
      };
      yield* addToProject(
        input,
        root,
        bundle([entry("first"), entry("nested/next")]),
        source,
        guard,
      ).pipe(Effect.flip);
      expect(yield* fs.exists(folder)).toBe(false);
      expect(yield* fs.readFileString(outside)).toBe("safe");
      if (attack === "hard link")
        expect(yield* fs.readFileString(NodePath.join(root, "linked"))).toBe("");
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect("waits for rollback when interrupted between chunks", () =>
  Effect.gen(function* () {
    const { fs, root, folder } = yield* fixture;
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const source: BlobReader = async function* () {
      yield Buffer.from("a");
      paused.resolve();
      await resume.promise;
      yield Buffer.from("b");
    };
    const copying = yield* addToProject(input, root, bundle([entry("first")]), source, guard).pipe(
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Effect.promise(() => paused.promise);
    const interrupt = yield* Fiber.interrupt(copying).pipe(
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Effect.yieldNow;
    resume.resolve();
    yield* Fiber.join(interrupt);
    expect(yield* fs.exists(folder)).toBe(false);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("checks protected files during preview and accepts a trailing project separator", () =>
  Effect.gen(function* () {
    const { root, folder, fs } = yield* fixture;
    const detail = bundle([entry("ok"), entry("protected")]);
    const policy = {
      ...guard,
      isDenied: (path: string) => NodePath.basename(path) === "protected",
    };
    for (const dryRun of [true, false]) {
      const error = yield* addToProject({ ...input, dryRun }, root, detail, read, policy).pipe(
        Effect.flip,
      );
      expect(error.message).toContain("protected");
      expect(yield* fs.exists(folder)).toBe(false);
    }
    const alias = NodePath.join(root, "alias");
    yield* fs.symlink(root, alias);
    yield* fs.makeDirectory(NodePath.join(root, "nested"));
    yield* addToProject(input, NodePath.join(alias, "nested"), detail, read, guard).pipe(
      Effect.flip,
    );
    expect(yield* fs.exists(NodePath.join(root, "nested", "copy"))).toBe(false);
    yield* addToProject(input, root + NodePath.sep, detail, read, guard);
    expect(yield* fs.readFileString(NodePath.join(folder, "ok"))).toBe("ab");
  }).pipe(Effect.provide(NodeServices.layer)),
);
