// @effect-diagnostics nodeBuiltinImport:off -- positional reads with no-follow.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { ZipLayout } from "./zipLayout.ts";

export type BlobReader = (
  hash: string,
  start: number,
  end: number,
  expectedSize?: number,
) => AsyncIterable<Uint8Array>;
export type Sink = (chunk: Uint8Array) => Promise<void>;

// Match openMediaFile's JS realpath, including Windows short-name handling.
// The app home may be linked. Resolve only the trusted root, never a shard.
const realPath = NodeUtil.promisify(NodeFS.realpath);
export async function canonicalBlobStore(
  directory: string,
  lookup: (hash: string) => string | null,
) {
  const root = await realPath(directory);
  const blobPath = (hash: string) => {
    const path = lookup(hash);
    if (!path) return null;
    const relative = NodePath.relative(directory, path);
    if (
      NodePath.isAbsolute(relative) ||
      relative === ".." ||
      relative.startsWith(".." + NodePath.sep)
    )
      return null;
    return NodePath.join(root, relative);
  };
  return { root, blobPath };
}

export const readBlobs = (blobPath: (hash: string) => string | null): BlobReader =>
  async function* (hash, start, end, expectedSize) {
    if (end <= start) return;
    const path = blobPath(hash);
    if (!path) throw new Error("Invalid blob name.");
    const file = await NodeFSP.open(
      path,
      NodeFS.constants.O_RDONLY |
        (NodeFS.constants.O_NOFOLLOW ?? 0) |
        (NodeFS.constants.O_NONBLOCK ?? 0),
    );
    try {
      // O_NOFOLLOW covers the leaf only. A shard can change after the HTTP
      // preflight, so verify the opened descriptor before yielding any data.
      const info = await file.stat({ bigint: true });
      if (!info.isFile() || (await realPath(path)) !== path)
        throw new Error("Bundle file changed.");
      // Some volumes report inode zero when file identity is unavailable.
      // Keep export and Add to project usable there after the path and file checks.
      if (info.ino !== 0n) {
        const current = await NodeFSP.lstat(path, { bigint: true });
        if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino)
          throw new Error("Bundle file changed.");
      }
      // The range cap would otherwise hide extra bytes at the end of a blob.
      if (expectedSize !== undefined) {
        const { size } = info;
        if (size !== BigInt(expectedSize))
          throw new Error(
            size > expectedSize ? "Oversized bundle file." : "Incomplete bundle file.",
          );
      }
      yield* file.createReadStream({ start, end: end - 1, autoClose: false });
    } finally {
      await file.close();
    }
  };

export async function* zipRange(
  layout: ZipLayout,
  read: BlobReader,
  start = 0,
  end = layout.length,
) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end > layout.length
  )
    throw new RangeError("Invalid zip range.");
  if (start === end) return;
  function* emit(offset: number, bytes: Uint8Array) {
    if (offset < end && offset + bytes.length > start)
      yield bytes.subarray(Math.max(0, start - offset), end - offset);
  }
  for (const member of layout.members) {
    if (member.offset >= end) return;
    const { dataOffset, size, sha256 } = member;
    if (dataOffset + size <= start) continue;
    yield* emit(member.offset, member.local);
    if (sha256 === null) {
      yield* emit(dataOffset, layout.signed);
      continue;
    }
    const from = Math.max(0, start - dataOffset);
    const to = Math.min(size, end - dataOffset);
    if (to <= from) continue;
    let remaining = to - from;
    for await (const chunk of read(sha256, from, to, size)) {
      remaining -= chunk.length;
      if (remaining < 0) throw new Error("Oversized bundle file.");
      yield chunk;
    }
    if (remaining) throw new Error("Incomplete bundle file.");
  }
  yield* emit(layout.directoryOffset, layout.directory);
  yield* emit(layout.directoryOffset + layout.directory.length, layout.end);
}

export async function writeZip(layout: ZipLayout, read: BlobReader, sink: Sink) {
  for await (const chunk of zipRange(layout, read)) await sink(chunk);
}
