import * as Stream from "effect/Stream";
import { HttpServerResponse } from "effect/http";
import { streamMediaFile, type OpenMediaFile } from "../assets/MediaFile.ts";
import { zipRange, type BlobReader } from "./ZipWriter.ts";
import type { ZipLayout } from "./zipLayout.ts";

type Headers = Readonly<Record<string, string>>;

/** Exclusive end throughout, except in the HTTP fields. Reject multiple ranges. */
export function byteRange(size: number, headers: Headers, etag: string, ranged = true) {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError("Invalid resource length.");
  const range = headers.range;
  if (
    !ranged ||
    range === undefined ||
    (headers["if-range"] !== undefined && headers["if-range"] !== etag)
  )
    return { status: 200, start: 0, end: size };
  const invalid = { status: 416, start: 0, end: 0 };
  // Cap decimal conversion even for callers outside the HTTP parser.
  const match = range.length <= 128 && /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2]) || size === 0) return invalid;
  const total = BigInt(size);
  const start = match[1] ? BigInt(match[1]) : total - BigInt(match[2]!);
  const end = match[1] && match[2] ? BigInt(match[2]) + 1n : total;
  if (start >= total || end <= start) return invalid;
  return {
    status: 206,
    start: Number(start < 0n ? 0n : start),
    end: Number(end > total ? total : end),
  };
}

type Source = { file: OpenMediaFile; ranged: boolean } | { layout: ZipLayout; read: BlobReader };
export function rangeResponse(
  request: { method: string; headers: Headers },
  headers: Headers,
  rootHash: string,
  source: Source,
) {
  const ranged = "layout" in source || source.ranged;
  const size = "layout" in source ? source.layout.length : Number(source.file.info.size);
  const etag = '"' + rootHash + '"';
  const { status, start, end } = byteRange(size, request.headers, etag, ranged);
  const fields: Record<string, string> = {
    ...headers,
    etag,
    "content-length": String(end - start),
  };
  if (ranged) fields["accept-ranges"] = "bytes";
  if (status === 416) fields["content-range"] = "bytes */" + size;
  if (status === 206) fields["content-range"] = `bytes ${start}-${end - 1}/${size}`;
  const options = { status, headers: fields };
  if (request.method === "HEAD" || start === end) return HttpServerResponse.empty(options);
  const body =
    "layout" in source
      ? Stream.fromAsyncIterable(
          zipRange(source.layout, source.read, start, end),
          () => new Error("Bundle unavailable."),
        )
      : streamMediaFile(source.file, BigInt(start), BigInt(end - start))!;
  return HttpServerResponse.stream(body, options);
}
