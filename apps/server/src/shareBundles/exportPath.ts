// @effect-diagnostics nodeBuiltinImport:off -- exclusive no-follow sibling, atomic rename and real paths.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ShareBundleError, type ShareBundleManifest } from "@specweave-studio/contracts";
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
  guard: Pick<SensitivePathGuard, "isDenied" | "matchesProtectedIdentity">;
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
export async function exportPath(raw: string, { stateDir, home, guard }: Policy) {
  if (!NodePath.isAbsolute(raw) || !raw.endsWith(".zip") || raw.includes("\0")) throw refused();
  const target = NodePath.join(await realpathNative(NodePath.dirname(raw)), NodePath.basename(raw));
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
  const stat = await NodeFSP.lstat(target).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (
    (stat && !stat.isFile()) ||
    (await guard.matchesProtectedIdentity(
      stat ? target : NodePath.dirname(target),
      new Map(),
      "write",
    ))
  )
    throw refused();
  return target;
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
    const target = yield* Effect.tryPromise({ try: () => exportPath(raw, policy), catch: failed });
    const temp = NodePath.join(NodePath.dirname(target), "." + NodeCrypto.randomUUID() + ".tmp");
    const handle = yield* Effect.tryPromise({
      try: () =>
        NodeFSP.open(
          temp,
          NodeFS.constants.O_CREAT |
            NodeFS.constants.O_EXCL |
            NodeFS.constants.O_WRONLY |
            (NodeFS.constants.O_NOFOLLOW ?? 0),
          0o600,
        ),
      catch: failed,
    });
    yield* Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: async () => {
          try {
            await writeZip(layout, read, async (chunk) => {
              let offset = 0;
              while (offset < chunk.length) {
                const result = await handle.write(chunk, offset, chunk.length - offset);
                if (!result.bytesWritten) throw failed(null);
                offset += result.bytesWritten;
              }
            });
            await handle.datasync();
          } finally {
            await handle.close();
          }
        },
        catch: failed,
      });
      yield* readBack(temp, layout, manifest);
      yield* Effect.tryPromise({
        try: async () => {
          if ((await exportPath(raw, policy)) !== target) throw refused();
          await NodeFSP.rename(temp, target);
        },
        catch: failed,
      });
    }).pipe(
      Effect.onError(() => Effect.promise(() => NodeFSP.unlink(temp).catch(() => undefined))),
    );
  }).pipe(Effect.uninterruptible);
