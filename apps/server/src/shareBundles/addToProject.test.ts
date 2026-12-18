// @effect-diagnostics nodeBuiltinImport:off -- synthetic destination swaps and links.
import * as NodeCrypto from "node:crypto";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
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
import * as Logger from "effect/Logger";
import { vi } from "vite-plus/test";
import * as FileSystem from "effect/FileSystem";
import { addToProject as copyBundle, sweepShareRollbacks } from "./addToProject.ts";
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
  sha256: NodeCrypto.createHash("sha256").update("ab").digest("hex"),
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
const addToProject = (
  request: Parameters<typeof copyBundle>[0],
  project: string,
  detail: ShareBundleDetail,
  source: BlobReader,
  policy: Parameters<typeof copyBundle>[4],
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const state = yield* fs.makeTempDirectoryScoped().pipe(Effect.orDie);
    return yield* copyBundle(request, project, detail, source, policy, state);
  });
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
      settings.push("Straße/AGENTS.md", "❤️ notes/CLAUDE.md", "Ⅻ/AGENTS.md", ".claude/ﬁle.md");
      const html = ["a.HTML", "b.htm", "c.XHTML", "d.xht"];
      scripts.push("image.SVG", "file.jſ");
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
        { ...input, settings: ["sub/.CLAUDE/a", "sub/.claude/A", "sub/agents.md"] },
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
      expect(yield* addToProject(input, root, detail, read, guard).pipe(Effect.flip)).toMatchObject(
        { code: "invalid", message: expect.stringContaining("already exists") },
      );
      for (const name of ["run.sh", "run.command", "run.py"]) {
        const stat = yield* Effect.promise(() => NodeFSP.stat(NodePath.join(folder, "lib", name)));
        expect(stat.mode & 0o111).toBe(0);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect(
  "refuses traversal, .git, folded settings collisions, protected targets and linked projects",
  () =>
    Effect.gen(function* () {
      const { fs, root, folder } = yield* fixture;
      const detail = bundle([entry("ok")]);
      for (const name of ["../x", "a/b", ".git", ".CLAUDE"])
        expect(
          yield* addToProject({ ...input, folder: name }, root, detail, read, guard).pipe(
            Effect.flip,
          ),
        ).toMatchObject({ code: "invalid" });
      for (const paths of [["d/.Git/config"], ["../escape"], ["AGENTS.md", "agents.md"]])
        expect(
          yield* addToProject(
            { ...input, settings: ["AGENTS.md"] },
            root,
            bundle(paths.map((p) => entry(p))),
            read,
            guard,
          ).pipe(Effect.flip),
        ).toMatchObject({ code: "invalid" });
      expect(
        yield* addToProject(input, root, detail, read, { ...guard, isDenied: () => true }).pipe(
          Effect.flip,
        ),
      ).toMatchObject({ code: "invalid" });
      const alias = NodePath.join(root, "alias");
      yield* fs.symlink(root, alias);
      yield* addToProject({ ...input, dryRun: true }, alias, detail, read, guard);
      expect(yield* fs.exists(folder)).toBe(false);
      yield* fs.symlink(root, folder);
      expect(yield* addToProject(input, root, detail, read, guard).pipe(Effect.flip)).toMatchObject(
        { code: "invalid" },
      );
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
          yield Buffer.from("ab");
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
      expect(
        yield* addToProject(
          input,
          root,
          bundle([entry("first"), entry("nested/next")]),
          source,
          guard,
        ).pipe(Effect.flip),
      ).toMatchObject({ code: "invalid" });
      expect(yield* fs.exists(NodePath.join(folder, "first"))).toBe(false);
      if (
        (yield* HostProcessPlatform) === "linux" &&
        (attack === "symlink" || attack === "renamed parent")
      ) {
        // Preserve a foreign replacement. Never recursively delete the folder around it.
        expect(yield* fs.exists(NodePath.join(folder, "nested"))).toBe(true);
        expect(yield* fs.exists(NodePath.join(folder, "nested-old"))).toBe(false);
      } else expect(yield* fs.exists(folder)).toBe(false);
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
      expect(error.code).toBe("invalid");
      expect(error.message).toContain("protected");
      expect(yield* fs.exists(folder)).toBe(false);
    }
    const alias = NodePath.join(root, "alias");
    yield* fs.symlink(root, alias);
    yield* fs.makeDirectory(NodePath.join(root, "nested"));
    yield* addToProject(input, NodePath.join(alias, "nested"), detail, read, guard);
    expect(yield* fs.readFileString(NodePath.join(root, "nested", "copy", "ok"))).toBe("ab");
    yield* addToProject(input, root + NodePath.sep, detail, read, guard);
    expect(yield* fs.readFileString(NodePath.join(folder, "ok"))).toBe("ab");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("rejects settings and Git imitations even if ticked", () =>
  Effect.gen(function* () {
    const { root, folder, fs } = yield* fixture;
    for (const path of [
      "AGENTſ.md",
      ".mcp.jſon",
      ".vſcode/settings.json",
      ".agentſ/x",
      ".GIT/config",
      ".gıt/config",
    ]) {
      expect(
        yield* addToProject(
          { ...input, settings: [path] },
          root,
          bundle([entry(path)]),
          read,
          guard,
        ).pipe(Effect.flip),
      ).toMatchObject({ code: "invalid" });
    }
    expect(yield* fs.exists(folder)).toBe(false);
  }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect("rolls back a same-length blob whose SHA-256 differs", () =>
  Effect.gen(function* () {
    const { root, folder, fs } = yield* fixture;
    const detail = bundle([entry("good"), { ...entry("bad"), sha256: "0".repeat(64) }]);
    expect((yield* addToProject(input, root, detail, read, guard).pipe(Effect.flip)).code).toBe(
      "integrity",
    );
    expect(yield* fs.exists(folder)).toBe(false);
  }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect.each(
  ["file", "directory"].flatMap((kind) => [
    { kind, mode: "native" },
    { kind, mode: "unpinned" },
  ]),
)(
  "preserves outside files after a $kind create through a swapped parent ($mode)",
  ({ kind, mode }) =>
    Effect.gen(function* () {
      const { fs, root, folder } = yield* fixture;
      const outside = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const sentinel = NodePath.join(outside, "keep");
      yield* fs.writeFileString(sentinel, "unrelated");
      const detail = bundle([
        entry("parent/keep"),
        entry(kind === "file" ? "parent/new" : "parent/new/item"),
      ]);
      const parent = NodePath.join(folder, "parent");
      let swapped = false;
      const swap = async (path: string) => {
        if (NodePath.basename(path) !== "new") return;
        await NodeFSP.rename(parent, parent + "-old");
        await NodeFSP.symlink(outside, parent, "junction");
        swapped = true;
      };
      // Exercise the non-procfs branch even when this test runs on Linux.
      const state = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const action = copyBundle(input, root, detail, read, guard, state, swap);
      const failure = yield* (
        mode === "native"
          ? action
          : action.pipe(Effect.provideService(HostProcessPlatform, "darwin"))
      ).pipe(Effect.flip);
      expect(failure.code).toBe("invalid");
      expect(failure.message).toContain("may still contain files");
      expect(swapped).toBe(true);
      const pinned = mode === "native" && (yield* HostProcessPlatform) === "linux";
      expect((yield* fs.readDirectory(outside)).sort()).toEqual(
        pinned ? ["keep"] : ["keep", "new"],
      );
      expect(yield* fs.readFileString(sentinel)).toBe("unrelated");
      let retained = folder;
      if (!pinned) {
        expect(yield* fs.exists(folder)).toBe(false);
        const stray = NodePath.join(outside, "new");
        expect(failure.message).toContain(stray);
        if (kind === "file") expect(yield* fs.readFileString(stray)).toBe("");
        else expect(yield* fs.readDirectory(stray)).toEqual([]);
        const dirs = yield* fs.readDirectory(state);
        expect(dirs).toHaveLength(1);
        expect(dirs[0]).toMatch(/^share-retained-/);
        const privateDir = NodePath.join(state, dirs[0]!);
        if ((yield* HostProcessPlatform) !== "win32") {
          const permissions = yield* Effect.promise(() => NodeFSP.stat(privateDir));
          expect(permissions.mode & 0o777).toBe(0o700);
        }
        retained = NodePath.join(privateDir, "copy");
        expect(failure.message).toContain(retained);
      }
      expect(yield* fs.exists(NodePath.join(retained, "parent-old"))).toBe(false);
      expect(
        (yield* Effect.promise(() =>
          NodeFSP.lstat(NodePath.join(retained, "parent")),
        )).isSymbolicLink(),
      ).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each(["private", "unavailable", "foreign"])(
  "keeps integrity errors during unpinned rollback with %s storage",
  (mode) =>
    Effect.gen(function* () {
      const { root, folder, fs } = yield* fixture;
      const state = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const storage = mode === "unavailable" ? NodePath.join(state, "missing") : state;
      const detail = bundle([{ ...entry("bad"), sha256: "0".repeat(64) }]);
      const create = async (path: string) => {
        if (mode === "foreign" && NodePath.basename(path) === "bad")
          await NodeFSP.writeFile(NodePath.join(folder, "keep"), "unrelated");
      };
      const error = yield* copyBundle(input, root, detail, read, guard, storage, create).pipe(
        Effect.provideService(HostProcessPlatform, "win32"),
        Effect.flip,
      );
      expect(error.code).toBe("integrity");
      expect(error.message).toContain("SHA-256");
      expect(yield* fs.exists(folder)).toBe(false);
      if (mode === "private") {
        expect(yield* fs.readDirectory(state)).toEqual([]);
        expect(error.message).not.toContain("may still contain");
      } else if (mode === "unavailable") {
        const names = yield* fs.readDirectory(root);
        expect(names).toEqual([expect.stringMatching(/^copy[.]persi-incomplete-[a-f0-9]{8}$/)]);
        const saved = NodePath.join(root, names[0]!);
        expect(error.message).toContain(saved);
        expect(yield* fs.readFileString(NodePath.join(saved, "bad"))).toBe("ab");
      } else {
        const dirs = yield* fs.readDirectory(state);
        expect(dirs).toEqual([expect.stringMatching(/^share-retained-/)]);
        const saved = NodePath.join(state, dirs[0]!, "copy");
        const record = JSON.parse(
          yield* fs.readFileString(NodePath.join(state, dirs[0]!, "created.json")),
        );
        expect(record.version).toBe(1);
        expect(record.entries).toEqual([
          { path: "", directory: true, dev: expect.any(String), ino: expect.any(String) },
          { path: "bad", directory: false, dev: expect.any(String), ino: expect.any(String) },
        ]);
        yield* sweepShareRollbacks(state);
        expect(yield* fs.readDirectory(state)).toEqual(dirs);
        expect(error.message).toContain(saved);
        expect(yield* fs.readDirectory(saved)).toEqual(["keep"]);
        expect(yield* fs.readFileString(NodePath.join(saved, "keep"))).toBe("unrelated");
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each(["copy", "nested", "file"])(
  "cleans an unpinned %s created during interruption under an intact parent",
  (leaf) =>
    Effect.gen(function* () {
      const { fs, root, folder } = yield* fixture;
      const state = yield* fs.makeTempDirectoryScoped();
      const paused = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      const pause = async (path: string) => {
        if (NodePath.basename(path) !== leaf) return;
        paused.resolve();
        await resume.promise;
      };
      const detail = bundle([entry("nested/file")]);
      const copying = yield* copyBundle(input, root, detail, read, guard, state, pause).pipe(
        Effect.provideService(HostProcessPlatform, "darwin"),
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
      expect(yield* fs.readDirectory(state)).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("refuses ambiguous folder spellings before preview or copy writes anything", () =>
  Effect.gen(function* () {
    const { root, fs, folder } = yield* fixture;
    for (const paths of [
      ["Docs/a.txt", "docs/b.txt"],
      ["café/a.txt", "cafe\u0301/b.txt"],
      [".CLAUDE/a.json", ".claude/b.json"],
    ]) {
      for (const dryRun of [true, false]) {
        const error = yield* addToProject(
          { ...input, dryRun },
          root,
          bundle(paths.map((path) => entry(path))),
          read,
          guard,
        ).pipe(Effect.flip);
        expect(error.code).toBe("invalid");
        for (const path of paths) expect(error.message).toContain(path);
        expect(yield* fs.exists(folder)).toBe(false);
      }
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("limits incomplete folder names to 255 UTF-8 bytes without splitting a character", () =>
  Effect.gen(function* () {
    const { root, fs } = yield* fixture;
    const folder = "😀".repeat(63) + "abc";
    const detail = bundle([{ ...entry("bad"), sha256: "0".repeat(64) }]);
    const error = yield* copyBundle(
      { ...input, folder },
      root,
      detail,
      read,
      guard,
      NodePath.join(root, "missing"),
    ).pipe(Effect.provideService(HostProcessPlatform, "darwin"), Effect.flip);
    expect(error.code).toBe("integrity");
    const names = yield* fs.readDirectory(root);
    expect(names).toHaveLength(1);
    const name = names[0]!;
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
    expect(name).toMatch(/^😀+[.]persi-incomplete-[0-9a-f]{8}$/u);
    expect(error.message).toContain(NodePath.join(root, name));
    expect(yield* fs.readFileString(NodePath.join(root, name, "bad"))).toBe("ab");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each([
  "clean",
  "before-rename",
  "partial",
  "foreign",
  "corrupt",
  "link",
  "replaced",
  "record-link",
  "unpinned-link",
])("recovers a crash during private rollback with a %s copy", (mode) =>
  Effect.gen(function* () {
    const { root, fs, folder } = yield* fixture;
    const state = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
    const temporary = NodePath.join(state, "share-rollback-abc123");
    const copy = NodePath.join(temporary, "copy");
    const journal = NodePath.join(temporary, "created.json");
    const outside = NodePath.join(root, "elsewhere");
    yield* fs.makeDirectory(temporary);
    yield* fs.makeDirectory(NodePath.join(folder, "nested"), { recursive: true });
    yield* fs.writeFileString(NodePath.join(folder, "nested", "item"), "ours");
    yield* fs.writeFileString(NodePath.join(folder, "partial"), "partial");
    const rows = yield* Effect.promise(() =>
      Promise.all(
        ["", "nested", "nested/item", "partial"].map(async (path) => {
          const info = await NodeFSP.lstat(NodePath.join(folder, path), { bigint: true });
          return {
            path,
            dev: info.dev.toString(),
            ino: info.ino.toString(),
            directory: info.isDirectory(),
          };
        }),
      ),
    );
    if (mode === "corrupt") rows.push({ ...rows[0]!, path: "../elsewhere" });
    if (mode === "record-link") {
      yield* fs.writeFileString(outside, JSON.stringify({ version: 1, entries: rows }));
      yield* fs.symlink(outside, journal);
    } else yield* fs.writeFileString(journal, JSON.stringify({ version: 1, entries: rows }));
    if (mode === "foreign") yield* fs.writeFileString(NodePath.join(folder, "keep"), "unrelated");
    if (mode === "link" || mode === "unpinned-link") {
      // The linked directory and its file have the recorded identities.
      // A sweep that follows the link would delete the outside file.
      yield* fs.rename(NodePath.join(folder, "nested"), outside);
      yield* fs.symlink(outside, NodePath.join(folder, "nested"));
    }
    if (mode === "replaced") {
      yield* fs.rename(NodePath.join(folder, "nested", "item"), outside);
      yield* fs.writeFileString(NodePath.join(folder, "nested", "item"), "replacement");
    }
    if (mode !== "before-rename") yield* fs.rename(folder, copy);
    if (mode === "partial") yield* fs.remove(NodePath.join(copy, "partial"));
    const sweep = sweepShareRollbacks(state);
    yield* mode === "unpinned-link"
      ? sweep.pipe(Effect.provideService(HostProcessPlatform, "darwin"))
      : sweep;
    const dirs = yield* fs.readDirectory(state);
    if (mode === "before-rename")
      expect(yield* fs.readFileString(NodePath.join(folder, "partial"))).toBe("partial");
    if (mode === "clean" || mode === "partial" || mode === "before-rename") {
      expect(dirs).toEqual([]);
      return;
    }
    expect(dirs).toEqual([expect.stringMatching(/^share-retained-/)]);
    const saved = NodePath.join(state, dirs[0]!, "copy");
    yield* sweepShareRollbacks(state);
    expect(yield* fs.readDirectory(state)).toEqual(dirs);
    if (mode === "corrupt" || mode === "record-link") {
      expect(yield* fs.readFileString(NodePath.join(saved, "partial"))).toBe("partial");
      expect(yield* fs.readFileString(NodePath.join(saved, "nested", "item"))).toBe("ours");
      if (mode === "record-link")
        expect(yield* fs.readFileString(outside)).toBe(
          JSON.stringify({ version: 1, entries: rows }),
        );
    } else {
      expect(yield* fs.exists(NodePath.join(saved, "partial"))).toBe(false);
      if (mode === "foreign") {
        expect(yield* fs.readDirectory(saved)).toEqual(["keep"]);
        expect(yield* fs.readFileString(NodePath.join(saved, "keep"))).toBe("unrelated");
      }
      if (mode === "link" || mode === "unpinned-link") {
        expect(yield* fs.readFileString(NodePath.join(outside, "item"))).toBe("ours");
        expect(
          (yield* Effect.promise(() =>
            NodeFSP.lstat(NodePath.join(saved, "nested")),
          )).isSymbolicLink(),
        ).toBe(true);
      }
      if (mode === "replaced")
        expect(yield* fs.readFileString(NodePath.join(saved, "nested", "item"))).toBe(
          "replacement",
        );
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("removes a partially written rollback record before preserving the original copy", () =>
  Effect.gen(function* () {
    const { root, fs } = yield* fixture;
    const state = yield* fs.makeTempDirectoryScoped();
    const sample = yield* Effect.promise(() => NodeFSP.open(NodePath.join(root, "sample"), "wx"));
    const prototype: NodeFSP.FileHandle = Object.getPrototypeOf(sample);
    yield* Effect.promise(() => sample.close());
    const write = vi.spyOn(prototype, "writeFile").mockImplementationOnce(async function (
      this: NodeFSP.FileHandle,
    ) {
      await this.write('{"version":1,');
      throw Object.assign(new Error("synthetic full disk"), { code: "ENOSPC" });
    });
    const detail = bundle([{ ...entry("bad"), sha256: "0".repeat(64) }]);
    try {
      const error = yield* copyBundle(input, root, detail, read, guard, state).pipe(
        Effect.provideService(HostProcessPlatform, "darwin"),
        Effect.flip,
      );
      expect(write).toHaveBeenCalledOnce();
      expect(error.code).toBe("integrity");
      const saved = (yield* fs.readDirectory(root)).find((name) =>
        name.startsWith("copy.persi-incomplete-"),
      );
      expect(saved).toBeDefined();
      expect(error.message).toContain(NodePath.join(root, saved!));
      expect(yield* fs.readFileString(NodePath.join(root, saved!, "bad"))).toBe("ab");
      expect(yield* fs.readDirectory(state)).toEqual([]);
    } finally {
      write.mockRestore();
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("logs the retained folder itself when the copy is absent", () =>
  Effect.gen(function* () {
    const { root, fs } = yield* fixture;
    yield* fs.makeDirectory(NodePath.join(root, "share-rollback-empty"));
    const messages: unknown[] = [];
    const logger = Logger.make(({ message }) => {
      messages.push(message);
    });
    yield* sweepShareRollbacks(root).pipe(
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    );
    const dirs = yield* fs.readDirectory(root);
    expect(dirs).toEqual([expect.stringMatching(/^share-retained-/)]);
    expect(messages).toEqual([
      ["shareBundles.rollback.retained", { path: NodePath.join(root, dirs[0]!) }],
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
