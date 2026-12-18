// @effect-diagnostics nodeBuiltinImport:off -- exclusive no-follow sibling, atomic rename and real paths.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ShareBundleError, type ShareBundleManifest } from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  isHomeSecretPathRefused,
  type SensitivePathGuard,
  realpathNative,
} from "../workspace/WorkspaceSensitivePaths.ts";
import { openZipArchive } from "../zipArchive.ts";
import { canonicalJson, verifyManifest } from "./BundleSigning.ts";
import { writeZip, type BlobReader } from "./ZipWriter.ts";
import { zipLayout, type ZipLayout } from "./zipLayout.ts";

interface Policy {
  stateDir: string;
  home: string;
  guard: Pick<
    SensitivePathGuard,
    "isDenied" | "matchesProtectedIdentity" | "isProtectedFileIdentity"
  >;
}
const refused = () =>
  new ShareBundleError({
    code: "invalid",
    message: "Choose a .zip file outside protected folders.",
  });
const damaged = () =>
  new ShareBundleError({
    code: "integrity",
    message: "The exported archive did not match the bundle.",
  });
const inside = (root: string, file: string) => {
  const rel = NodePath.relative(root, file);
  return rel !== ".." && !rel.startsWith(".." + NodePath.sep) && !NodePath.isAbsolute(rel);
};
async function checkedPath(raw: string, { stateDir, home, guard }: Policy) {
  if (!NodePath.isAbsolute(raw) || !raw.endsWith(".zip") || raw.includes("\0")) throw refused();
  const target = NodePath.join(await realpathNative(NodePath.dirname(raw)), NodePath.basename(raw));
  const folder = NodePath.dirname(target);
  const parent = await NodeFSP.lstat(folder, { bigint: true });
  if (!parent.isDirectory()) throw refused();
  const state = await realpathNative(stateDir);
  const homes = new Set([home, await realpathNative(home)]);
  for (const file of [NodePath.resolve(raw), target]) {
    if (inside(stateDir, file) || inside(state, file) || guard.isDenied(file, "write"))
      throw refused();
    for (const folder of homes) {
      if (
        inside(folder, file) &&
        isHomeSecretPathRefused(NodePath.relative(folder, file).split(NodePath.sep).join("/"))
      )
        throw refused();
    }
  }
  const stat = await NodeFSP.lstat(target, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (
    (stat && (!stat.isFile() || (await guard.isProtectedFileIdentity(stat)))) ||
    (await guard.matchesProtectedIdentity(
      stat ? target : NodePath.dirname(target),
      new Map(),
      "write",
    ))
  )
    throw refused();
  return { target, folder, parent };
}

export async function exportPath(raw: string, policy: Policy) {
  return (await checkedPath(raw, policy)).target;
}

const staleName =
  /^\.persi-export-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;
const staleAge = 24 * 60 * 60 * 1000;
async function sweep(folder: string, now: number) {
  for (const name of await NodeFSP.readdir(folder).catch(() => [])) {
    if (!staleName.test(name)) continue;
    const path = NodePath.join(folder, name);
    const stat = await NodeFSP.lstat(path).catch(() => null);
    if (stat?.isFile() && stat.nlink === 1 && stat.mtimeMs < now - staleAge)
      await NodeFSP.unlink(path).catch(() => undefined);
  }
}

export const readBack = (file: string, layout: ZipLayout, manifest: ShareBundleManifest) =>
  Effect.gen(function* () {
    const stat = yield* Effect.tryPromise({ try: () => NodeFSP.lstat(file), catch: damaged });
    if (!stat.isFile() || stat.size !== layout.length) return yield* damaged();
    const archive = yield* openZipArchive(file, damaged);
    if (archive.entryCount !== layout.members.length) return yield* damaged();
    for (const member of layout.members) {
      const entry = yield* archive.next;
      if (
        !entry ||
        entry.fileName !== member.name ||
        entry.uncompressedSize !== member.size ||
        entry.compressedSize !== member.size ||
        entry.relativeOffsetOfLocalHeader !== member.offset ||
        entry.crc32 !== member.local.readUInt32LE(14) ||
        entry.generalPurposeBitFlag !== 1 << 11 ||
        entry.compressionMethod !== 0
      )
        return yield* damaged();
      if (member.sha256 !== null) continue;
      const stream = yield* archive.streamEntry(entry);
      const bytes = yield* Effect.tryPromise({
        try: async () => {
          const chunks: Buffer[] = [];
          for await (const chunk of stream) chunks.push(chunk);
          return Buffer.concat(chunks);
        },
        catch: damaged,
      });
      if (
        !bytes.equals(layout.signed) ||
        canonicalJson(verifyManifest(bytes)) !== canonicalJson(manifest)
      )
        return yield* damaged();
    }
    if ((yield* archive.next) !== null) return yield* damaged();
  }).pipe(Effect.scoped);

const isBundleError = Schema.is(ShareBundleError);
const failed = (cause: unknown) =>
  isBundleError(cause)
    ? cause
    : new ShareBundleError({ code: "failed", message: "Persi could not save the zip." });

/** Only a verified archive replaces a regular file selected in the save dialog. */
export const exportZip = (
  raw: string,
  policy: Policy,
  manifest: ShareBundleManifest,
  signed: Uint8Array,
  read: BlobReader,
) =>
  Effect.gen(function* () {
    if (canonicalJson(verifyManifest(signed)) !== canonicalJson(manifest)) return yield* damaged();
    const layout = zipLayout(manifest, signed);
    const { target, folder, parent } = yield* Effect.tryPromise({
      try: () => checkedPath(raw, policy),
      catch: failed,
    });
    const same = (stat: NodeFS.BigIntStats) =>
      stat.isDirectory() && stat.dev === parent.dev && stat.ino === parent.ino;
    const assertParent = async () => {
      const current = await checkedPath(raw, policy);
      if (
        current.target !== target ||
        !same(current.parent) ||
        !same(await NodeFSP.lstat(folder, { bigint: true }))
      )
        throw refused();
    };
    // Linux can address the pinned directory even if it has since been renamed.
    // Windows has no directory fsync via Node. Still check identity before publishing.
    const platform = yield* HostProcessPlatform;
    const dir =
      platform === "win32"
        ? null
        : yield* Effect.acquireRelease(
            Effect.tryPromise({
              try: () =>
                NodeFSP.open(
                  folder,
                  NodeFS.constants.O_RDONLY |
                    (NodeFS.constants.O_DIRECTORY ?? 0) |
                    (NodeFS.constants.O_NOFOLLOW ?? 0),
                ).catch((error: NodeJS.ErrnoException) => {
                  // A drop folder may allow creating files but deny directory reads.
                  if (error.code === "EACCES" || error.code === "EPERM") return null;
                  throw error;
                }),
              catch: failed,
            }),
            (handle) => (handle ? Effect.promise(() => handle.close()) : Effect.void),
          );
    const pinned = dir && platform === "linux" ? "/proc/self/fd/" + dir.fd : folder;
    const name = ".persi-export-" + NodeCrypto.randomUUID() + ".tmp";
    const temp = NodePath.join(pinned, name);
    const now = yield* Clock.currentTimeMillis;
    const handle = yield* Effect.tryPromise({
      try: async () => {
        if (dir && !same(await dir.stat({ bigint: true }))) throw refused();
        await assertParent();
        await sweep(pinned, now);
        await assertParent();
        return NodeFSP.open(
          temp,
          NodeFS.constants.O_CREAT |
            NodeFS.constants.O_EXCL |
            NodeFS.constants.O_WRONLY |
            (NodeFS.constants.O_NOFOLLOW ?? 0),
          0o600,
        );
      },
      catch: failed,
    });
    let opened: NodeFS.BigIntStats | undefined;
    yield* Effect.gen(function* () {
      const identity = yield* Effect.tryPromise({
        try: async () => {
          try {
            const stat = await handle.stat({ bigint: true });
            opened = stat;
            await assertParent();
            await writeZip(layout, read, async (chunk) => {
              let offset = 0;
              while (offset < chunk.length) {
                const result = await handle.write(chunk, offset, chunk.length - offset);
                if (!result.bytesWritten) throw failed(null);
                offset += result.bytesWritten;
              }
            });
            await handle.sync();
            return stat;
          } finally {
            await handle.close();
          }
        },
        catch: failed,
      });
      const checkTemp = async () => {
        await assertParent();
        const stat = await NodeFSP.lstat(temp, { bigint: true });
        if (stat.dev !== identity.dev || stat.ino !== identity.ino || stat.nlink !== 1n)
          throw damaged();
        await assertParent();
      };
      yield* Effect.tryPromise({ try: checkTemp, catch: failed });
      yield* readBack(temp, layout, manifest);
      yield* Effect.tryPromise({
        try: async () => {
          await checkTemp();
          await NodeFSP.rename(temp, NodePath.join(pinned, NodePath.basename(target)));
          await dir?.sync();
        },
        catch: failed,
      });
    }).pipe(
      Effect.onError(() =>
        Effect.promise(async () => {
          const original = opened;
          if (!original) return;
          const cleanup = async (file: string) => {
            const stat = await NodeFSP.lstat(file, { bigint: true }).catch(() => null);
            if (!stat || stat.dev !== original.dev || stat.ino !== original.ino) return false;
            await NodeFSP.unlink(file).catch(() => undefined);
            return true;
          };
          if ((await cleanup(temp)) || pinned !== folder) return;
          // Without procfs, find a renamed sibling by the original directory identity.
          const outer = NodePath.dirname(folder);
          for (const entry of await NodeFSP.readdir(outer, { withFileTypes: true }).catch(
            () => [],
          )) {
            if (!entry.isDirectory()) continue;
            const path = NodePath.join(outer, entry.name);
            const stat = await NodeFSP.lstat(path, { bigint: true }).catch(() => null);
            if (stat && same(stat)) {
              await cleanup(NodePath.join(path, name));
              break;
            }
          }
        }),
      ),
    );
  }).pipe(Effect.scoped, Effect.uninterruptible);
