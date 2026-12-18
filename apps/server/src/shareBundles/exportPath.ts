// @effect-diagnostics nodeBuiltinImport:off -- exclusive no-follow sibling, atomic rename and real paths.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { ShareBundleError, type ShareBundleManifest } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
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
  const rel = path.relative(root, file);
  return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
};
export async function exportPath(raw: string, { stateDir, home, guard }: Policy) {
  if (!path.isAbsolute(raw) || !raw.endsWith(".zip") || raw.includes("\0")) throw refused();
  const target = path.join(await realpathNative(path.dirname(raw)), path.basename(raw));
  const state = await realpathNative(stateDir);
  for (const file of [path.resolve(raw), target]) {
    if (inside(stateDir, file) || inside(state, file) || guard.isDenied(file, "write"))
      throw refused();
    if (
      inside(home, file) &&
      isHomeSecretPathRefused(path.relative(home, file).split(path.sep).join("/"))
    )
      throw refused();
  }
  const stat = await fs.lstat(target).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (
    (stat && !stat.isFile()) ||
    (await guard.matchesProtectedIdentity(stat ? target : path.dirname(target), new Map(), "write"))
  )
    throw refused();
  return target;
}

export const readBack = (file: string, layout: ZipLayout, manifest: ShareBundleManifest) =>
  Effect.gen(function* () {
    const archive = yield* openZipArchive(file, damaged);
    if (archive.entryCount !== layout.members.length) return yield* damaged();
    for (const member of layout.members) {
      const entry = yield* archive.next;
      if (
        !entry ||
        entry.fileName !== member.name ||
        entry.uncompressedSize !== member.size ||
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

const failed = (cause: unknown) =>
  cause instanceof ShareBundleError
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
    const temp = path.join(path.dirname(target), "." + randomUUID() + ".tmp");
    const handle = yield* Effect.tryPromise({
      try: () =>
        fs.open(
          temp,
          constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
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
          await fs.rename(temp, target);
        },
        catch: failed,
      });
    }).pipe(Effect.onError(() => Effect.promise(() => fs.unlink(temp).catch(() => undefined))));
  }).pipe(Effect.uninterruptible);
