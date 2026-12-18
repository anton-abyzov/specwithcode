// @effect-diagnostics nodeBuiltinImport:off -- synthetic filesystem fixtures and link tests.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { beforeEach, afterEach } from "vite-plus/test";
import { it, expect } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ShareBundleId, type ShareBundleManifest } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { bundleSigner } from "./BundleSigning.ts";
import { exportPath, exportZip, readBack } from "./exportPath.ts";
import { zipLayout } from "./zipLayout.ts";
import type { BlobReader } from "./ZipWriter.ts";

let root: string;
const policy = () => ({
  home: root,
  stateDir: NodePath.join(root, "state"),
  guard: {
    isDenied: (file: string) => file.endsWith("denied.zip"),
    isProtectedFileIdentity: async () => false,
    matchesProtectedIdentity: async (file: string) => file.endsWith("protected"),
  },
});
beforeEach(async () => {
  root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "export-"));
  for (const dir of ["state", ".ssh", "protected"]) await NodeFSP.mkdir(NodePath.join(root, dir));
});
afterEach(async () => {
  await NodeFSP.rm(root, { recursive: true, force: true });
});
it.each(["state/a.zip", ".ssh/a.zip", "denied.zip", "a.txt", "protected/a.zip"])(
  "rejects %s",
  async (file) => {
    await expect(exportPath(NodePath.join(root, file), policy())).rejects.toMatchObject({
      code: "invalid",
    });
  },
);
it("rejects a dangling destination link and a parent resolving to state", async () => {
  await NodeFSP.symlink(NodePath.join(root, "missing"), NodePath.join(root, "link.zip"));
  await NodeFSP.symlink(NodePath.join(root, "state"), NodePath.join(root, "alias"), "dir");
  for (const file of ["link.zip", "alias/file.zip"])
    await expect(exportPath(NodePath.join(root, file), policy())).rejects.toMatchObject({
      code: "invalid",
    });
});
it("checks a home folder reached by its real path", async () => {
  const home = NodePath.join(root, "home-alias");
  await NodeFSP.symlink(root, home, "dir");
  await expect(
    exportPath(NodePath.join(root, ".ssh", "test.zip"), { ...policy(), home }),
  ).rejects.toMatchObject({ code: "invalid" });
});
const manifest: ShareBundleManifest = {
  version: 1,
  id: ShareBundleId.make("a".repeat(32)),
  title: "Book",
  createdAt: "2026-12-18T00:00:00.000Z",
  entries: [
    {
      path: "x",
      size: 3,
      sha256: "0".repeat(64),
      crc32: "352441c2",
      type: "file",
      role: "original",
    },
  ],
  rootHash: "b".repeat(64),
};
const signed = bundleSigner.pipe(
  Effect.flatMap((sign) => Effect.promise(() => sign(manifest))),
  Effect.provide(
    ServerSecretStore.layer.pipe(
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "export-key-" })),
      Layer.provide(NodeServices.layer),
    ),
  ),
);
const read: BlobReader = async function* () {
  yield Buffer.from("abc");
};
it.effect(
  "replaces a file after read-back and rejects corrupt directory or signature without rereading file bytes",
  () =>
    Effect.gen(function* () {
      const file = NodePath.join(root, "file.zip");
      yield* Effect.promise(() => NodeFSP.writeFile(file, "old"));
      const bytes = yield* signed;
      const zip = zipLayout(manifest, bytes);
      yield* exportZip(file, policy(), manifest, bytes, read);
      const archive = yield* Effect.promise(() => NodeFSP.readFile(file));
      expect(archive.length).toBe(zip.length);
      const check = readBack(file, zip, manifest);
      for (const index of [
        zip.directoryOffset + 9,
        zip.directoryOffset + 16,
        zip.directoryOffset + 20,
        zip.directoryOffset + 42,
        zip.directoryOffset + 46,
        zip.directoryOffset + 24,
        zip.members[1]!.dataOffset + 8,
        archive.length - 12,
      ]) {
        const bad = Buffer.from(archive);
        bad[index] = bad[index]! ^ 1;
        yield* Effect.promise(() => NodeFSP.writeFile(file, bad));
        expect((yield* Effect.flip(check)).code).toBe("integrity");
      }
      yield* Effect.promise(() =>
        NodeFSP.writeFile(file, Buffer.concat([archive, Buffer.alloc(1)])),
      );
      expect((yield* Effect.flip(check)).code).toBe("integrity");
      archive[zip.members[0]!.dataOffset] = 0;
      yield* Effect.promise(() => NodeFSP.writeFile(file, archive));
      yield* check;
    }),
);
it.effect.each([true, false])("removes partial output on stream failure, existing=%s", (existing) =>
  Effect.gen(function* () {
    const file = NodePath.join(root, "file.zip");
    if (existing) yield* Effect.promise(() => NodeFSP.writeFile(file, "old"));
    const before = yield* Effect.promise(() => NodeFSP.readdir(root));
    const fail: BlobReader = async function* () {
      yield Buffer.from("a");
      throw new Error("fixture");
    };
    const result = yield* Effect.flip(exportZip(file, policy(), manifest, yield* signed, fail));
    expect(result.code).toBe("failed");
    expect(yield* Effect.promise(() => NodeFSP.readdir(root))).toEqual(before);
    if (existing) expect(yield* Effect.promise(() => NodeFSP.readFile(file, "utf8"))).toBe("old");
  }),
);
it.effect("refuses a replaced parent and cleans the pinned directory", () =>
  Effect.gen(function* () {
    const folder = NodePath.join(root, "destination");
    const moved = folder + "-moved";
    yield* Effect.promise(() => NodeFSP.mkdir(folder));
    const swap: BlobReader = async function* () {
      await NodeFSP.rename(folder, moved);
      await NodeFSP.mkdir(folder);
      yield Buffer.from("abc");
    };
    const error = yield* Effect.flip(
      exportZip(NodePath.join(folder, "book.zip"), policy(), manifest, yield* signed, swap),
    );
    expect(error.code).toBe("invalid");
    expect(yield* Effect.promise(() => NodeFSP.readdir(folder))).toEqual([]);
    expect(yield* Effect.promise(() => NodeFSP.readdir(moved))).toEqual([]);
  }),
);
it.effect("sweeps only stale Persi export temporaries beside the target", () =>
  Effect.gen(function* () {
    const stale = ".persi-export-01234567-0123-4567-89ab-0123456789ab.tmp";
    const fresh = stale.replace("01234567-", "11234567-");
    const unrelated = ".persi-export-other.tmp";
    yield* TestClock.setTime(172800000);
    yield* Effect.promise(async () => {
      for (const name of [stale, fresh, unrelated]) {
        const file = NodePath.join(root, name);
        await NodeFSP.writeFile(file, "");
        if (name !== fresh) await NodeFSP.utimes(file, 1, 1);
      }
    });
    yield* exportZip(NodePath.join(root, "book.zip"), policy(), manifest, yield* signed, read);
    const names = yield* Effect.promise(() => NodeFSP.readdir(root));
    expect(names).not.toContain(stale);
    expect(names).toEqual(expect.arrayContaining([fresh, unrelated, "book.zip"]));
  }),
);
it.effect.skipIf(NodeOS.userInfo().uid === 0 || NodeOS.userInfo().uid === -1)(
  "exports to a writable but unreadable 0300 drop folder",
  () =>
    Effect.gen(function* () {
      const folder = NodePath.join(root, "drop");
      const file = NodePath.join(folder, "archive.zip");
      yield* Effect.acquireRelease(
        Effect.promise(() => NodeFSP.mkdir(folder, { mode: 0o300 })),
        () => Effect.promise(() => NodeFSP.chmod(folder, 0o700)),
      );
      const bytes = yield* signed;
      yield* exportZip(file, policy(), manifest, bytes, read);
      yield* readBack(file, zipLayout(manifest, bytes), manifest);
    }).pipe(Effect.scoped),
);
it.effect.each(["directory", "FIFO"])("refuses a %s destination", (kind) =>
  Effect.gen(function* () {
    if (kind === "FIFO" && NodeOS.userInfo().uid === -1) return;
    const file = NodePath.join(root, "existing.zip");
    if (kind === "directory") yield* Effect.promise(() => NodeFSP.mkdir(file));
    else yield* Effect.sync(() => NodeChildProcess.execFileSync("mkfifo", [file]));
    const error = yield* Effect.flip(exportZip(file, policy(), manifest, yield* signed, read));
    expect(error.code).toBe("invalid");
    const stat = yield* Effect.promise(() => NodeFSP.lstat(file));
    expect(kind === "directory" ? stat.isDirectory() : stat.isFIFO()).toBe(true);
  }),
);
