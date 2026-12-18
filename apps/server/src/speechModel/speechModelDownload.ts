// @effect-diagnostics nodeBuiltinImport:off -- The speech model download owns its folder and streams files to disk.
// @effect-diagnostics globalDate:off -- The manifest's verifiedAt defaults to the wall clock; callers can inject `now`.
// @effect-diagnostics globalTimers:off -- The stall timer re-arms per received chunk, inside a stream read loop outside any Effect fiber.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

/**
 * Downloads a local speech model file by file, only when the owner asks.
 *
 * The SHA-256 of each file is the anchor, never its URL: a file is moved into
 * place only after its hash matches. A partial file keeps a stable name, so a
 * cancelled or stalled download resumes with an HTTP Range request. This
 * module imports only Node builtins, so a standalone script can load it.
 */
export type SpeechModelAsset = {
  readonly file: string;
  /** Tried in order; a later one only when the earlier one is no longer published. */
  readonly urls: ReadonlyArray<string>;
  readonly sha256: string;
  readonly bytes: number;
};

export const PARAKEET_V3_MODEL = "parakeet-v3";
export const PARAKEET_V3_FOLDER = "parakeet-tdt-0.6b-v3-int8";
const PARAKEET_V3_REVISION = "47ae16ffe8296c615b38407145d645adf5f9e8c0";
const PARAKEET_V3_REPO =
  "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve";

const parakeetAsset = (file: string, bytes: number, sha256: string): SpeechModelAsset => ({
  file,
  bytes,
  sha256,
  urls: [
    `${PARAKEET_V3_REPO}/${PARAKEET_V3_REVISION}/${file}`,
    // The hash still decides; this source is tried only when the pinned revision is gone.
    `${PARAKEET_V3_REPO}/main/${file}`,
  ],
});

/** NVIDIA Parakeet TDT 0.6b v3, int8, in the sherpa-onnx conversion: 671,607,391 bytes. */
export const PARAKEET_V3_ASSETS: ReadonlyArray<SpeechModelAsset> = [
  parakeetAsset(
    "encoder.int8.onnx",
    653_312_901,
    "269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8",
  ),
  parakeetAsset(
    "decoder.int8.onnx",
    11_845_274,
    "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5",
  ),
  parakeetAsset(
    "joiner.int8.onnx",
    6_355_277,
    "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98",
  ),
  parakeetAsset(
    "tokens.txt",
    93_939,
    "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
  ),
];

/** Written once every file is verified; the model is ready only when it matches the pinned list. */
export const SPEECH_MODEL_MANIFEST = "verified.json";
/** The desktop app writes this when the helper could not load the model. */
export const SPEECH_MODEL_LOAD_FAILED_MARKER = "load-failed";
/** Room kept free after the download. Nothing is unpacked, so no factor of two. */
const SPEECH_MODEL_DISK_MARGIN_BYTES = 512 * 1024 * 1024;
const SPEECH_MODEL_STALL_MS = 60_000;

export type SpeechModelErrorCode =
  | "not_published"
  | "changed"
  | "stalled"
  | "no_space"
  | "disk_full"
  | "corrupt"
  | "http"
  | "offline"
  | "cancelled"
  | "failed"
  | "unavailable";

const MIB = 1024 * 1024;

/** One plain sentence per case. Never a cause's text, and never a URL. */
export function speechModelErrorMessage(
  code: SpeechModelErrorCode,
  details: { readonly status?: number | null; readonly neededBytes?: number | null } = {},
): string {
  switch (code) {
    case "not_published":
      return "This model is no longer published where the app expects it. Update Persi to download it.";
    case "changed":
      return "The downloaded file does not match the expected model, so it was discarded. Try again, and if it repeats, update Persi.";
    case "stalled":
      return "The download stopped receiving data. Try again to continue where it stopped.";
    case "no_space":
      return `Not enough free disk space. The model needs ${Math.ceil((details.neededBytes ?? 0) / MIB)} MB free.`;
    case "disk_full":
      return "The disk filled up during the download. Free some space and try again.";
    case "corrupt":
      return "The model on this Mac is damaged. Download it again.";
    case "http":
      return `The download server answered with an error (HTTP ${details.status ?? 0}). Try again later.`;
    case "offline":
      return "Could not reach the download server. Check your connection and try again.";
    case "cancelled":
      return "The download was cancelled. Download again to continue where it stopped.";
    case "failed":
      return "The download did not finish. Try again to continue where it stopped.";
    case "unavailable":
      return "The local speech model is not available on this computer.";
  }
}

export class SpeechModelDownloadError extends Error {
  readonly code: SpeechModelErrorCode;
  /** The HTTP status, for `http`. */
  readonly status: number | null;
  /** Free bytes the download needs, for `no_space`. */
  readonly neededBytes: number | null;

  constructor(
    code: SpeechModelErrorCode,
    options: {
      readonly status?: number;
      readonly neededBytes?: number;
      readonly cause?: unknown;
    } = {},
  ) {
    super(speechModelErrorMessage(code, options), { cause: options.cause });
    this.name = "SpeechModelDownloadError";
    this.code = code;
    this.status = options.status ?? null;
    this.neededBytes = options.neededBytes ?? null;
  }
}

export type SpeechModelProgress = {
  readonly phase: "downloading" | "verifying";
  /** Bytes in place or in partial files, across every asset. */
  readonly receivedBytes: number;
  readonly totalBytes: number;
};

export type SpeechModelDownloadOptions = {
  readonly directory: string;
  readonly assets: ReadonlyArray<SpeechModelAsset>;
  readonly fetch?: typeof fetch;
  readonly freeBytes?: (path: string) => Promise<number>;
  /** No data for this long aborts with `stalled` and keeps the partial file. */
  readonly stallMs?: number;
  /** Aborting it stops with `cancelled` and keeps the partial file for a resume. */
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: SpeechModelProgress) => void;
  readonly now?: () => Date;
};

type Manifest = {
  readonly files: ReadonlyArray<{
    readonly file: string;
    readonly sha256: string;
    readonly bytes: number;
  }>;
  readonly verifiedAt: string;
};

export const speechModelTotalBytes = (assets: ReadonlyArray<SpeechModelAsset>): number =>
  assets.reduce((sum, asset) => sum + asset.bytes, 0);

async function statfsFreeBytes(path: string): Promise<number> {
  const stats = await NodeFSP.statfs(path);
  return Number(stats.bavail) * Number(stats.bsize);
}

async function fileSize(path: string): Promise<number | null> {
  try {
    return (await NodeFSP.stat(path)).size;
  } catch {
    return null;
  }
}

const partialPath = (directory: string, asset: SpeechModelAsset) =>
  NodePath.join(directory, `${asset.file}.partial`);

async function ensurePrivateDirectory(directory: string): Promise<void> {
  await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
  // An existing folder keeps its old mode.
  await NodeFSP.chmod(directory, 0o700);
}

/** Streams the first `length` bytes of a file into `hash`; never reads a 650 MB file into memory. */
async function hashFileInto(
  path: string,
  hash: NodeCrypto.Hash,
  length: number,
  onBytes?: (bytes: number) => void,
): Promise<void> {
  if (length === 0) return;
  const stream = NodeFS.createReadStream(path, { start: 0, end: length - 1 });
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    hash.update(chunk);
    onBytes?.(chunk.byteLength);
  }
}

async function sha256Of(path: string, onBytes?: (bytes: number) => void): Promise<string | null> {
  const size = await fileSize(path);
  if (size === null) return null;
  const hash = NodeCrypto.createHash("sha256");
  await hashFileInto(path, hash, size, onBytes);
  return hash.digest("hex");
}

function manifestMatches(manifest: unknown, assets: ReadonlyArray<SpeechModelAsset>): boolean {
  const files = (manifest as Partial<Manifest> | null)?.files;
  if (!Array.isArray(files) || files.length !== assets.length) return false;
  return assets.every((asset) =>
    files.some(
      (entry: Manifest["files"][number]) =>
        entry?.file === asset.file && entry.sha256 === asset.sha256 && entry.bytes === asset.bytes,
    ),
  );
}

async function readManifest(directory: string): Promise<unknown> {
  try {
    return JSON.parse(
      await NodeFSP.readFile(NodePath.join(directory, SPEECH_MODEL_MANIFEST), "utf8"),
    );
  } catch {
    return null;
  }
}

async function writeManifest(
  directory: string,
  assets: ReadonlyArray<SpeechModelAsset>,
  now: () => Date,
): Promise<void> {
  const manifest: Manifest = {
    files: assets.map(({ file, sha256, bytes }) => ({ file, sha256, bytes })),
    verifiedAt: now().toISOString(),
  };
  const path = NodePath.join(directory, SPEECH_MODEL_MANIFEST);
  const staging = `${path}.${NodeCrypto.randomUUID()}.tmp`;
  await NodeFSP.writeFile(staging, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await NodeFSP.rename(staging, path);
}

/** Ready only when the manifest matches the pinned list and every file has its pinned size. */
export async function isSpeechModelReady(
  directory: string,
  assets: ReadonlyArray<SpeechModelAsset>,
): Promise<boolean> {
  if (!manifestMatches(await readManifest(directory), assets)) return false;
  for (const asset of assets) {
    if ((await fileSize(NodePath.join(directory, asset.file))) !== asset.bytes) return false;
  }
  return true;
}

/** Bytes already on disk: files in place plus partial files, each capped at its size. */
export async function speechModelBytesOnDisk(
  directory: string,
  assets: ReadonlyArray<SpeechModelAsset>,
): Promise<number> {
  let bytes = 0;
  for (const asset of assets) {
    if ((await fileSize(NodePath.join(directory, asset.file))) === asset.bytes) {
      bytes += asset.bytes;
      continue;
    }
    const partial = (await fileSize(partialPath(directory, asset))) ?? 0;
    if (partial <= asset.bytes) bytes += partial;
  }
  return bytes;
}

export type SpeechModelVerifyResult = "ready" | "corrupt" | "absent";

/**
 * Re-hashes the installed files. A wrong size or hash removes that file and the
 * manifest (`corrupt`); with no manifest and files missing it is `absent`.
 */
export async function verifySpeechModel(
  directory: string,
  assets: ReadonlyArray<SpeechModelAsset>,
  options: {
    readonly now?: () => Date;
    readonly onProgress?: (p: SpeechModelProgress) => void;
  } = {},
): Promise<SpeechModelVerifyResult> {
  const hadManifest = manifestMatches(await readManifest(directory), assets);
  const totalBytes = speechModelTotalBytes(assets);
  let hashed = 0;
  let bad = false;
  let missing = false;
  for (const asset of assets) {
    const path = NodePath.join(directory, asset.file);
    const size = await fileSize(path);
    if (size === null) {
      missing = true;
      continue;
    }
    const sha256 =
      size === asset.bytes
        ? await sha256Of(path, (bytes) => {
            hashed += bytes;
            options.onProgress?.({ phase: "verifying", receivedBytes: hashed, totalBytes });
          })
        : null;
    if (sha256 !== asset.sha256) {
      bad = true;
      await NodeFSP.rm(path, { force: true });
    }
  }
  if (bad || (missing && hadManifest)) {
    await NodeFSP.rm(NodePath.join(directory, SPEECH_MODEL_MANIFEST), { force: true });
    return "corrupt";
  }
  if (missing) return "absent";
  if (!hadManifest) await writeManifest(directory, assets, options.now ?? (() => new Date()));
  return "ready";
}

export async function removeSpeechModel(directory: string): Promise<void> {
  await NodeFSP.rm(directory, { recursive: true, force: true });
}

export async function hasLoadFailedMarker(directory: string): Promise<boolean> {
  return (await fileSize(NodePath.join(directory, SPEECH_MODEL_LOAD_FAILED_MARKER))) !== null;
}

export async function clearLoadFailedMarker(directory: string): Promise<void> {
  await NodeFSP.rm(NodePath.join(directory, SPEECH_MODEL_LOAD_FAILED_MARKER), { force: true });
}

const NOT_PUBLISHED_CODES = new Set(["EntryNotFound", "RevisionNotFound", "RepoNotFound"]);

const isNotPublished = (response: Response) =>
  response.status === 404 ||
  response.status === 410 ||
  NOT_PUBLISHED_CODES.has(response.headers.get("x-error-code") ?? "");

/** The start of `Content-Range: bytes <start>-<end>/<total>`, or null. */
const contentRangeStart = (response: Response): number | null => {
  const match = /^bytes\s+(\d+)-\d+\/(?:\d+|\*)$/i.exec(
    response.headers.get("content-range")?.trim() ?? "",
  );
  return match ? Number(match[1]) : null;
};

const discard = (response: Response) => {
  response.body?.cancel().catch(() => undefined);
};

/**
 * Downloads every asset that is not in place yet, then writes the manifest.
 * Throws `SpeechModelDownloadError`; a cancel or a stall keeps partial files.
 */
export async function downloadSpeechModel(options: SpeechModelDownloadOptions): Promise<void> {
  const { directory, assets } = options;
  const now = options.now ?? (() => new Date());
  if (options.signal?.aborted) throw new SpeechModelDownloadError("cancelled");
  try {
    await ensurePrivateDirectory(directory);
  } catch (cause) {
    throw writeFailure(cause);
  }
  const totalBytes = speechModelTotalBytes(assets);
  // The manifest vouches for files this module verified against the same pins. Without it
  // (a folder copied in by hand, or pins changed by an update) size alone proves nothing.
  const trusted = manifestMatches(await readManifest(directory), assets);
  let inPlace = 0;
  let missingBytes = 0;
  const pending: Array<SpeechModelAsset> = [];
  for (const asset of assets) {
    const destination = NodePath.join(directory, asset.file);
    const size = await fileSize(destination);
    if (size === asset.bytes) {
      let hashed = 0;
      const verified =
        trusted ||
        (await sha256Of(destination, (bytes) => {
          hashed += bytes;
          options.onProgress?.({ phase: "verifying", receivedBytes: inPlace + hashed, totalBytes });
        })) === asset.sha256;
      if (verified) {
        inPlace += asset.bytes;
        continue;
      }
    }
    // A wrong size, or the pinned size with other bytes, is a leftover.
    if (size !== null) await NodeFSP.rm(destination, { force: true });
    const partial = (await fileSize(partialPath(directory, asset))) ?? 0;
    missingBytes += asset.bytes - (partial <= asset.bytes ? partial : 0);
    pending.push(asset);
  }
  if (missingBytes > 0) {
    const neededBytes = missingBytes + SPEECH_MODEL_DISK_MARGIN_BYTES;
    const free = await (options.freeBytes ?? statfsFreeBytes)(directory);
    if (free < neededBytes) throw new SpeechModelDownloadError("no_space", { neededBytes });
  }
  for (const asset of pending) {
    await downloadAsset(asset, {
      ...options,
      report: (phase, fileBytes) =>
        options.onProgress?.({ phase, receivedBytes: inPlace + fileBytes, totalBytes }),
    });
    inPlace += asset.bytes;
  }
  try {
    await writeManifest(directory, assets, now);
  } catch (cause) {
    throw writeFailure(cause);
  }
  options.onProgress?.({ phase: "downloading", receivedBytes: totalBytes, totalBytes });
}

function writeFailure(cause: unknown): SpeechModelDownloadError {
  return new SpeechModelDownloadError(
    (cause as { readonly code?: unknown } | null)?.code === "ENOSPC" ? "disk_full" : "failed",
    { cause },
  );
}

async function downloadAsset(
  asset: SpeechModelAsset,
  options: SpeechModelDownloadOptions & {
    readonly report: (phase: SpeechModelProgress["phase"], fileBytes: number) => void;
  },
): Promise<void> {
  const { directory } = options;
  const destination = NodePath.join(directory, asset.file);
  const partial = partialPath(directory, asset);
  let offset = (await fileSize(partial)) ?? 0;
  if (offset > asset.bytes) {
    await NodeFSP.rm(partial, { force: true });
    offset = 0;
  }
  let hash = NodeCrypto.createHash("sha256");
  if (offset > 0) {
    // Resume: the bytes already on disk count toward the hash.
    let rehashed = 0;
    await hashFileInto(partial, hash, offset, (bytes) => {
      rehashed += bytes;
      options.report("verifying", rehashed);
    });
  }
  if (offset < asset.bytes) {
    const restart = async () => {
      await NodeFSP.rm(partial, { force: true });
      hash = NodeCrypto.createHash("sha256");
      offset = 0;
    };
    await fetchInto(asset, partial, options, {
      offset: () => offset,
      hash: () => hash,
      restart,
    });
  }
  if (hash.digest("hex") !== asset.sha256) {
    // The bytes are wrong, so resuming them would be pointless.
    await NodeFSP.rm(partial, { force: true });
    throw new SpeechModelDownloadError("changed");
  }
  await NodeFSP.chmod(partial, 0o600);
  await NodeFSP.rename(partial, destination);
}

async function fetchInto(
  asset: SpeechModelAsset,
  partial: string,
  options: SpeechModelDownloadOptions & {
    readonly report: (phase: SpeechModelProgress["phase"], fileBytes: number) => void;
  },
  resume: {
    readonly offset: () => number;
    readonly hash: () => NodeCrypto.Hash;
    readonly restart: () => Promise<void>;
  },
): Promise<void> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const stallMs = options.stallMs ?? SPEECH_MODEL_STALL_MS;
  const abort = new AbortController();
  // Stall and cancel both abort; the first reason set wins.
  let reason: "stalled" | "cancelled" | null = null;
  const stop = (why: "stalled" | "cancelled") => {
    reason ??= why;
    abort.abort();
  };
  const onCancel = () => stop("cancelled");
  options.signal?.addEventListener("abort", onCancel);
  if (options.signal?.aborted) stop("cancelled");
  let stall: ReturnType<typeof setTimeout> | null = null;
  const watch = () => {
    if (stall !== null) clearTimeout(stall);
    stall = setTimeout(() => stop("stalled"), stallMs);
  };
  const aborted = new Promise<never>((_, reject) => {
    abort.signal.addEventListener("abort", () =>
      reject(new SpeechModelDownloadError(reason ?? "cancelled")),
    );
  });
  aborted.catch(() => undefined);
  const stopped = () => new SpeechModelDownloadError(reason ?? "cancelled");

  const request = async (url: string, from: number): Promise<Response> => {
    watch();
    try {
      return await Promise.race([
        doFetch(url, {
          signal: abort.signal,
          redirect: "follow",
          ...(from > 0 ? { headers: { range: `bytes=${from}-` } } : {}),
        }),
        aborted,
      ]);
    } catch (cause) {
      if (abort.signal.aborted) throw stopped();
      throw new SpeechModelDownloadError("offline", { cause });
    }
  };

  try {
    for (const url of asset.urls) {
      if (abort.signal.aborted) throw stopped();
      let response = await request(url, resume.offset());
      if (isNotPublished(response)) {
        discard(response);
        continue;
      }
      if (resume.offset() > 0) {
        if (response.status === 200) {
          // The server ignored Range and sends the whole file: start over with this body.
          await resume.restart();
        } else if (
          response.status === 416 ||
          (response.status === 206 && contentRangeStart(response) !== resume.offset())
        ) {
          // A range the server cannot serve, or one that does not continue the partial
          // file: never splice it, start over.
          discard(response);
          await resume.restart();
          response = await request(url, 0);
          if (isNotPublished(response)) {
            discard(response);
            continue;
          }
        } else if (response.status !== 206) {
          // Any other error keeps the partial file for the next try.
          discard(response);
          throw new SpeechModelDownloadError("http", { status: response.status });
        }
      }
      // Some CDNs answer every request with 206; one that covers the file from byte 0 is the whole body.
      const wholeFile =
        response.status === 200 || (response.status === 206 && contentRangeStart(response) === 0);
      if (resume.offset() === 0 && !wholeFile) {
        discard(response);
        throw new SpeechModelDownloadError("http", { status: response.status });
      }
      if (response.body === null) throw new SpeechModelDownloadError("failed");
      await writeBody(asset, partial, response.body, options, resume, abort, watch, stopped);
      return;
    }
    throw new SpeechModelDownloadError("not_published");
  } finally {
    if (stall !== null) clearTimeout(stall);
    options.signal?.removeEventListener("abort", onCancel);
  }
}

async function writeBody(
  asset: SpeechModelAsset,
  partial: string,
  body: ReadableStream<Uint8Array>,
  options: {
    readonly report: (phase: SpeechModelProgress["phase"], fileBytes: number) => void;
  },
  resume: { readonly offset: () => number; readonly hash: () => NodeCrypto.Hash },
  abort: AbortController,
  watch: () => void,
  stopped: () => SpeechModelDownloadError,
): Promise<void> {
  const reader = body.getReader();
  const onAbort = () => {
    reader.cancel().catch(() => undefined);
  };
  abort.signal.addEventListener("abort", onAbort);
  let handle: NodeFSP.FileHandle | null = null;
  let written = resume.offset();
  const hash = resume.hash();
  try {
    try {
      handle = await NodeFSP.open(partial, written > 0 ? "a" : "w", 0o600);
      await handle.chmod(0o600);
    } catch (cause) {
      throw writeFailure(cause);
    }
    options.report("downloading", written);
    for (;;) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch (cause) {
        if (abort.signal.aborted) throw stopped();
        throw new SpeechModelDownloadError("offline", { cause });
      }
      if (abort.signal.aborted) throw stopped();
      if (chunk.done) break;
      watch();
      const bytes = chunk.value;
      if (written + bytes.byteLength > asset.bytes) {
        await handle.close();
        handle = null;
        await NodeFSP.rm(partial, { force: true });
        throw new SpeechModelDownloadError("changed");
      }
      try {
        let at = 0;
        while (at < bytes.byteLength) {
          const { bytesWritten } = await handle.write(bytes, at, bytes.byteLength - at);
          at += bytesWritten;
        }
      } catch (cause) {
        throw writeFailure(cause);
      }
      hash.update(bytes);
      written += bytes.byteLength;
      options.report("downloading", written);
    }
    // The body ended early without an error; the partial file stays for a resume.
    if (written < asset.bytes) throw new SpeechModelDownloadError("failed");
  } finally {
    abort.signal.removeEventListener("abort", onAbort);
    // Closed before returning, so a resume never sees a short file.
    await handle?.close();
  }
}
