// @effect-diagnostics nodeBuiltinImport:off -- transfer a checked descriptor to the lazy zip reader.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import type { Entry } from "yauzl";
import type * as NodeStream from "node:stream";
import {
  SHARE_BUNDLE_LIMITS,
  ShareBundleError,
  ShareBundleManifest,
} from "@specweave-studio/contracts";
import {
  shareBundlePath,
  shareBundlePathKey,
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
import { verifyManifest } from "./BundleSigning.ts";
import { type BundleStore, shareBundleRootHash } from "./BundleStore.ts";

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
  const same = (a: NodeFS.BigIntStats, b: NodeFS.BigIntStats) => a.dev === b.dev && a.ino === b.ino;
  const check = async () => {
    let folder = NodePath.parse(path).root;
    const parts = path.slice(folder.length).split(NodePath.sep === "\\" ? /[\\/]/ : "/");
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
    const target = await exportPath(path, policy);
    const info = await stat(target);
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      policy.guard.isDenied(target, "read") ||
      (await policy.guard.matchesProtectedIdentity(target, new Map(), "read"))
    )
      throw denied();
    if (info.size > BigInt(maxBytes + framing))
      throw refuse("The archive exceeds 4 GiB plus 64 MiB of framing.", "too_large");
    const parent = await stat(NodePath.dirname(target));
    if (!parent.isDirectory() || !same(parent, await stat(NodePath.dirname(path)))) throw denied();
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
  try {
    const {
      publicKey: key,
      signature,
      ...fields
    } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (typeof key !== "string" || typeof signature !== "string") throw malformed();
    publicKey = key;
    decode(fields);
  } catch {
    throw malformed();
  }
  const manifest = verifyManifest(bytes);
  if (!manifest) throw refuse("The bundle signature does not verify.");
  if (!manifest.entries.length || !manifest.title.trim()) throw malformed();
  if (manifest.entries.length > maxEntries)
    throw refuse("The manifest lists more than 20,000 files.", "too_many_entries");
  if (shareBundleRootHash(manifest.entries) !== manifest.rootHash)
    throw refuse("The bundle root hash does not match.");
  const signerFingerprint = NodeCrypto.createHash("sha256")
    .update(Buffer.from(publicKey, "base64"))
    .digest("hex");
  return { manifest, signerFingerprint };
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
      const name = yield* Effect.try({
        try: () => decoder.decode(entry.fileNameRaw),
        catch: () => refuse("A zip path is not valid UTF-8."),
      });
      const [folder, ...parts] = name.split("/");
      const relative = parts.join("/");
      const folded = shareBundlePathKey(name).split("/");
      if (folded.includes(".git")) return yield* refuse("A zip path contains .git.");
      if (folded.at(-1) === manifestName && (relative !== manifestName || (top && folder !== top)))
        return yield* refuse("The manifest must be directly inside the top folder.");
      if (!folder || !shareBundlePath(folder).ok || !shareBundlePath(relative).ok)
        return yield* refuse("A zip path is unsafe.", "path_conflict");
      top ??= folder;
      if (top !== folder) return yield* refuse("A zip entry leaves the top folder.");
      const local = yield* archive.localHeader(entry);
      if (local.generalPurposeBitFlag & 0x41) return yield* encrypted();
      if (
        !local.fileName.equals(entry.fileNameRaw) ||
        local.compressionMethod !== entry.compressionMethod ||
        entry.extraFields.some((field) => field.id === 0x7075)
      )
        return yield* refuse("A zip entry has inconsistent headers.");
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
      if (shareBundlePathKey(name).split("/").includes(".git"))
        return yield* refuse("A manifest path contains .git.");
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
    let senderKeyChanged = false;
    const detail = yield* store.put(
      (writer) =>
        Effect.gen(function* () {
          if (manifest.replaces) {
            const previous = yield* store
              .get(manifest.replaces)
              .pipe(
                Effect.catch((error) =>
                  error.code === "not_found" ? Effect.succeed(null) : Effect.fail(error),
                ),
              );
            senderKeyChanged =
              previous?.local.origin === "received" &&
              previous.local.signerFingerprint !== signerFingerprint;
          }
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
                      const saved = await blob.commit();
                      if (saved.sha256 !== file.sha256)
                        throw refuse("A file SHA-256 does not match the manifest.");
                      if (
                        saved.crc32 !== file.crc32 ||
                        entry.crc32 !== Number.parseInt(file.crc32, 16)
                      )
                        throw refuse("A file CRC-32 does not match the manifest.");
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
              senderKeyChanged,
              importedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
            },
          };
        }),
      manifest,
    );
    return { ...detail, senderKeyChanged };
  }).pipe(Effect.scoped);
