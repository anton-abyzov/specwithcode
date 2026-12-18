// @effect-diagnostics nodeBuiltinImport:off -- transfer a checked descriptor to the lazy zip reader.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import type { Entry, LocalFileHeader } from "yauzl";
import type * as NodeStream from "node:stream";
import {
  SHARE_BUNDLE_LIMITS,
  ShareBundleError,
  ShareBundleManifest,
} from "@specweave-studio/contracts";
import {
  shareBundlePath,
  sharePathPolicy,
  shareBundlePathConflict,
  SHARE_BUNDLE_MANIFEST_NAME as manifestName,
} from "@specweave-studio/shared/shareBundlePath";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { openZipArchive } from "../zipArchive.ts";
import { isHomeSecretPathRefused } from "../workspace/WorkspaceSensitivePaths.ts";
import { exportPath } from "./exportPath.ts";
import { canonicalJson, verifyManifest } from "./BundleSigning.ts";
import { type BundleStore, shareBundleRootHash, signerKeyFingerprint } from "./BundleStore.ts";

const { maxBytes, maxEntries } = SHARE_BUNDLE_LIMITS;
const framing = 64 * 1024 ** 2;
const refuse = (message: string, code: ShareBundleError["code"] = "integrity") =>
  new ShareBundleError({ code, message });
const isBundleError = Schema.is(ShareBundleError);
const failed = (cause: unknown) =>
  isBundleError(cause)
    ? cause
    : refuse("Persi could not read the zip or save its files.", "failed");
const encrypted = () => refuse("Encrypted zip entries are not supported.");
type Policy = Parameters<typeof exportPath>[1];

async function openChecked(path: string, policy: Policy) {
  const denied = () =>
    refuse("Choose a regular .zip file outside protected folders, without links.", "invalid");
  if (!NodePath.isAbsolute(path) || path.split(/[\\/]/).includes("..")) throw denied();
  const stat = (name: string) => NodeFSP.lstat(name, { bigint: true });
  const state = await NodeFSP.stat(policy.stateDir, { bigint: true });
  const home = await NodeFSP.stat(policy.home, { bigint: true });
  const same = (a: NodeFS.BigIntStats, b: NodeFS.BigIntStats) => {
    // Unknown identities prove neither a safe match nor separation from state.
    if (a.ino === 0n || b.ino === 0n) throw denied();
    return a.dev === b.dev && a.ino === b.ino;
  };
  const check = async () => {
    // exportPath resolves only the parent with realpathNative and applies
    // both lexical and physical protections. Walk that physical path by inode.
    const target = await exportPath(path, policy);
    let folder = NodePath.parse(target).root;
    const parts = target.slice(folder.length).split(NodePath.sep);
    for (const [i, part] of parts.entries()) {
      const parent = await stat(folder);
      if (
        !parent.isDirectory() ||
        same(parent, state) ||
        (same(parent, home) && isHomeSecretPathRefused(parts.slice(i).join("/")))
      )
        throw denied();
      folder = NodePath.join(folder, part);
    }
    const info = await stat(target);
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      policy.guard.isDenied(NodePath.resolve(path), "read") ||
      policy.guard.isDenied(target, "read") ||
      (await policy.guard.matchesProtectedIdentity(target, new Map(), "read"))
    )
      throw denied();
    if (info.size > BigInt(maxBytes + framing))
      throw refuse("The archive exceeds 4 GiB plus 64 MiB of framing.", "too_large");
    const parent = await stat(NodePath.dirname(target));
    if (
      !parent.isDirectory() ||
      !same(parent, await NodeFSP.stat(NodePath.dirname(path), { bigint: true }))
    )
      throw denied();
    return { info, parent, target };
  };
  const before = await check();
  const fd = await NodeUtil.promisify(NodeFS.open)(
    before.target,
    NodeFS.constants.O_RDONLY |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = await NodeUtil.promisify(NodeFS.fstat)(fd, { bigint: true });
    const after = await check();
    if (
      !opened.isFile() ||
      !same(before.info, opened) ||
      !same(opened, after.info) ||
      !same(before.parent, after.parent) ||
      opened.nlink !== 1n ||
      opened.size !== before.info.size
    )
      throw denied();
    return fd;
  } catch (cause) {
    await NodeUtil.promisify(NodeFS.close)(fd).catch(() => undefined);
    throw cause;
  }
}

export async function consumeZipEntry(
  entry: Pick<Entry, "compressedSize" | "uncompressedSize">,
  stream: NodeStream.Readable,
  limit: number,
  write: (chunk: Buffer) => Promise<void>,
  signal: AbortSignal,
) {
  const abort = () => {
    stream.destroy();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    let size = 0;
    for await (const chunk of stream) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > entry.compressedSize * 200)
        throw refuse("A zip entry expands beyond 200 times its compressed size.", "too_large");
      if (size > limit) throw refuse("A zip entry exceeds its allowed size.", "too_large");
      await write(chunk);
    }
    signal.throwIfAborted();
    if (size !== entry.uncompressedSize || size !== limit)
      throw refuse("A zip entry does not match its declared size.");
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

const decode = Schema.decodeUnknownSync(ShareBundleManifest, { onExcessProperty: "error" });
function signedManifest(bytes: Buffer) {
  const malformed = () => refuse("The bundle manifest is malformed.");
  let publicKey: string;
  let signature: string;
  try {
    const {
      publicKey: key,
      signature: sig,
      ...fields
    } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (typeof key !== "string" || typeof sig !== "string") throw malformed();
    publicKey = key;
    signature = sig;
    decode(fields);
  } catch {
    throw malformed();
  }
  const manifest = verifyManifest(bytes);
  if (!manifest) throw refuse("The bundle signature does not verify.");
  if (!bytes.equals(Buffer.from(canonicalJson({ ...manifest, publicKey, signature }))))
    throw refuse("The signed manifest is not in canonical form.");
  if (!manifest.entries.length || !manifest.title.trim()) throw malformed();
  if (manifest.entries.length > maxEntries)
    throw refuse("The manifest lists more than 20,000 files.", "too_many_entries");
  if (shareBundleRootHash(manifest.entries) !== manifest.rootHash)
    throw refuse("The bundle root hash does not match.");
  return { manifest, signerFingerprint: signerKeyFingerprint(publicKey) };
}

/** ZIP64 local fields contain sizes in sentinel order, never a directory offset. */
function headerRefusal(entry: Entry, local: LocalFileHeader) {
  if (local.generalPurposeBitFlag & 0x41 || local.compressionMethod === 99) return encrypted();
  if (local.generalPurposeBitFlag !== entry.generalPurposeBitFlag)
    return refuse("The local zip flags do not match the directory.");
  if (
    !local.fileName.equals(entry.fileNameRaw) ||
    local.compressionMethod !== entry.compressionMethod
  )
    return refuse("A zip entry has inconsistent headers.");
  const alias = (id: number) => id === 0x7075 || id === 0x6375;
  const ambiguous = () => refuse("A zip entry contains an alternate Unicode name or comment.");
  if (entry.extraFields.some((field) => alias(field.id))) return ambiguous();
  const malformed = () => refuse("A local zip extra field is malformed.");
  const extra = local.extraField;
  let sizes: Buffer | undefined;
  for (let offset = 0; offset < extra.length;) {
    if (offset + 4 > extra.length) return malformed();
    const id = extra.readUInt16LE(offset);
    const length = extra.readUInt16LE(offset + 2);
    offset += 4;
    if (offset + length > extra.length) return malformed();
    if (alias(id)) return ambiguous();
    if (id === 1) {
      if (sizes || (length !== 8 && length !== 16)) return malformed();
      sizes = extra.subarray(offset, offset + length);
    }
    offset += length;
  }
  // Data descriptors leave the authoritative sizes and CRC in the directory.
  if (local.generalPurposeBitFlag & 8) return null;
  if (local.crc32 !== entry.crc32)
    return refuse("The local CRC-32 does not match the zip directory.");
  let cursor = 0;
  for (const [raw, expected] of [
    [local.uncompressedSize, entry.uncompressedSize],
    [local.compressedSize, entry.compressedSize],
  ] as const) {
    let value = BigInt(raw);
    if (raw === 0xffffffff) {
      if (!sizes || cursor + 8 > sizes.length) return malformed();
      value = sizes.readBigUInt64LE(cursor);
      cursor += 8;
    }
    if (value !== BigInt(expected))
      return refuse("The local zip sizes do not match the directory.");
  }
  return cursor === (sizes?.length ?? 0) ? null : malformed();
}

export const importZip = (path: string, policy: Policy, store: BundleStore["Service"]) =>
  Effect.gen(function* () {
    const archive = yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const fd = yield* Effect.tryPromise({
          try: () => openChecked(path, policy),
          catch: failed,
        });
        return yield* openZipArchive(fd, (_detail, cause) =>
          cause instanceof Error && cause.message.includes("encryption")
            ? encrypted()
            : refuse("The zip archive is malformed."),
        );
      }),
    );
    if (archive.entryCount > maxEntries + 1)
      return yield* refuse("The archive has more than 20,001 entries.", "too_many_entries");
    const files = new Map<string, Entry>();
    let top: string | undefined;
    let header: Entry | undefined;
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let metadata = 0;
    for (;;) {
      const entry = yield* archive.next;
      if (!entry) break;
      metadata += 46 + entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
      if (metadata > framing)
        return yield* refuse("The zip directory exceeds 64 MiB.", "too_large");
      if (entry.compressionMethod === 99 || entry.generalPurposeBitFlag & 0x41)
        return yield* encrypted();
      if (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize)
        return yield* refuse("A stored zip entry has inconsistent sizes.");
      const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (mode !== 0 && mode !== 0o100000)
        return yield* refuse("A zip entry is a link, device, pipe, socket or directory.");
      if (!(entry.generalPurposeBitFlag & 0x800) && entry.fileNameRaw.some((byte) => byte >= 0x80))
        return yield* refuse("A non-ASCII zip name lacks the UTF-8 flag.");
      const name = yield* Effect.try({
        try: () => decoder.decode(entry.fileNameRaw),
        catch: () => refuse("A zip path is not valid UTF-8."),
      });
      const [folder, ...parts] = name.split("/");
      const relative = parts.join("/");
      const policy = sharePathPolicy(relative);
      const outer = sharePathPolicy(folder ?? "");
      if (policy.imitates || outer.imitates)
        return yield* refuse("A file name imitates a settings path.");
      const folded = (parts.length ? policy : outer).key.split("/");
      if (policy.git || outer.git) return yield* refuse("A zip path contains .git.");
      if (folded.at(-1) === manifestName && (relative !== manifestName || (top && folder !== top)))
        return yield* refuse("The manifest must be directly inside the top folder.");
      if (!folder || !shareBundlePath(folder).ok || !shareBundlePath(relative).ok)
        return yield* refuse("A zip path is unsafe.", "path_conflict");
      top ??= folder;
      if (top !== folder) return yield* refuse("A zip entry leaves the top folder.");
      const local = yield* archive.localHeader(entry);
      const mismatch = headerRefusal(entry, local);
      if (mismatch) return yield* mismatch;
      if (relative === manifestName) {
        if (header) return yield* refuse("The archive contains more than one manifest.");
        header = entry;
      } else {
        if (files.has(relative)) return yield* refuse("A zip path is repeated.", "path_conflict");
        files.set(relative, entry);
      }
    }
    if (!header) return yield* refuse("The bundle manifest is missing.");
    const conflict = shareBundlePathConflict([...files.keys(), manifestName]);
    if (conflict)
      return yield* refuse(
        conflict.kind === "same-name"
          ? "A zip path is repeated after folding."
          : "A zip file is also a folder.",
        "path_conflict",
      );
    if (header.uncompressedSize > framing)
      return yield* refuse("The manifest exceeds 64 MiB.", "too_large");
    const member = header;
    const signed = yield* Effect.scoped(
      Effect.gen(function* () {
        const stream = yield* archive.streamEntry(member);
        return yield* Effect.tryPromise({
          try: async (signal) => {
            const chunks: Buffer[] = [];
            await consumeZipEntry(
              member,
              stream,
              member.uncompressedSize,
              async (chunk) => {
                chunks.push(chunk);
              },
              signal,
            );
            return Buffer.concat(chunks);
          },
          catch: failed,
        });
      }),
    );
    const { manifest, signerFingerprint } = yield* Effect.try({
      try: () => signedManifest(signed),
      catch: failed,
    });
    if (NodeZlib.crc32(signed) !== member.crc32)
      return yield* refuse("The manifest CRC-32 does not match.");
    const names = manifest.entries.map((e) => e.path);
    for (const name of names) {
      if (!shareBundlePath(name).ok)
        return yield* refuse("A manifest path is unsafe.", "path_conflict");
      const policy = sharePathPolicy(name);
      if (policy.imitates) return yield* refuse("A file name imitates a settings path.");
      if (policy.git) return yield* refuse("A manifest path contains .git.");
    }
    if (shareBundlePathConflict(names))
      return yield* refuse("The manifest lists conflicting paths.", "path_conflict");
    const expected = new Set(names);
    if (manifest.startPage !== undefined && !expected.has(manifest.startPage))
      return yield* refuse("The manifest start page is missing.");
    for (const name of expected)
      if (!files.has(name)) return yield* refuse("A manifest file is missing from the archive.");
    for (const name of files.keys())
      if (!expected.has(name))
        return yield* refuse("The archive contains a file outside the manifest.");
    const total = manifest.entries.reduce((n, e) => n + e.size, 0);
    if (total > maxBytes) return yield* refuse("The manifest total exceeds 4 GiB.", "too_large");
    const detail = yield* store.put(
      (writer) =>
        Effect.gen(function* () {
          let written = 0;
          for (const file of manifest.entries) {
            const entry = files.get(file.path)!;
            yield* Effect.scoped(
              Effect.gen(function* () {
                const stream = yield* archive.streamEntry(entry);
                // Wait for the current filesystem operation before the store rolls back.
                yield* Effect.callback<void, ShareBundleError>((resume, signal) => {
                  const copy = async () => {
                    const blob = await writer.openBlob();
                    try {
                      await consumeZipEntry(
                        entry,
                        stream,
                        file.size,
                        async (chunk) => {
                          written += chunk.length;
                          if (written > total || written > maxBytes)
                            throw refuse("The import exceeds the bundle total.", "too_large");
                          await blob.write(chunk);
                        },
                        signal,
                      );
                      signal.throwIfAborted();
                      if (entry.crc32 !== Number.parseInt(file.crc32, 16))
                        throw refuse("The zip CRC-32 does not match the manifest.");
                      await blob.commit(file);
                    } finally {
                      await blob.discard();
                    }
                  };
                  const pending = copy().then(
                    () => resume(Effect.void),
                    (cause) => resume(Effect.fail(failed(cause))),
                  );
                  return Effect.promise(() => pending);
                });
              }),
            );
          }
          return {
            ...manifest,
            sign: async () => signed,
            local: {
              origin: "received" as const,
              signerFingerprint,
              importedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            },
          };
        }),
      manifest,
    );
    return { ...detail, senderKeyChanged: detail.senderKeyChanged ?? false };
  }).pipe(Effect.scoped);
