// @effect-diagnostics nodeBuiltinImport:off -- positional reads with no-follow.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import type { ZipLayout } from "./zipLayout.ts";

export type BlobReader = (
  hash: string,
  start: number,
  end: number,
  expectedSize?: number,
) => AsyncIterable<Uint8Array>;
export type Sink = (chunk: Uint8Array) => Promise<void>;

export const readBlobs = (blobPath: (hash: string) => string | null): BlobReader =>
  async function* (hash, start, end, expectedSize) {
    if (end <= start) return;
    const path = blobPath(hash);
    if (!path) throw new Error("Invalid blob name.");
    const file = await NodeFSP.open(
      path,
      NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
    );
    try {
      // The range cap would otherwise hide extra bytes at the end of a blob.
      if (expectedSize !== undefined) {
        const { size } = await file.stat();
        if (size !== expectedSize)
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
