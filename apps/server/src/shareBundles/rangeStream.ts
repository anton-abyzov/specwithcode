import * as Stream from "effect/Stream";
import { HttpServerResponse } from "effect/http";
import { streamMediaFile, type OpenMediaFile } from "../assets/MediaFile.ts";
import { zipRange, type BlobReader } from "./ZipWriter.ts";
import type { ZipLayout } from "./zipLayout.ts";

type Headers = Readonly<Record<string, string>>;

/** Exclusive end throughout, except in the HTTP fields. Ignore unsupported or malformed ranges. */
export function byteRange(size: number, headers: Headers, etag: string, ranged = true) {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError("Invalid resource length.");
  const whole = { status: 200, start: 0, end: size };
  const range = headers.range;
  if (
    !ranged ||
    range === undefined ||
    (headers["if-range"] !== undefined && headers["if-range"] !== etag)
  )
    return whole;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return whole;
  const unsatisfiable = { status: 416, start: 0, end: 0 };
  // Compare decimal positions before conversion. Even a field wider than
  // MAX_SAFE_INTEGER can describe a valid (clipped) end or suffix.
  const first = match[1]?.replace(/^0+(?=\d)/, "");
  const last = match[2]?.replace(/^0+(?=\d)/, "");
  if (
    first &&
    last &&
    (first.length > last.length || (first.length === last.length && first > last))
  )
    return whole;
  if (!size) return unsatisfiable;
  if (!first) {
    const suffix = Math.min(size, Number(last));
    return suffix === 0 ? unsatisfiable : { status: 206, start: size - suffix, end: size };
  }
  const start = Number(first);
  if (start >= size) return unsatisfiable;
  return { status: 206, start, end: last ? Math.min(size - 1, Number(last)) + 1 : size };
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
