// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - parts are plain files in a private folder.
/**
 * A bundle over one frame travels in parts (1731). The source cuts the bundle
 * file into parts and sends them in order; the destination appends each to a
 * file of its own, outside every repository, and the replicate that follows
 * names the upload. Only then is it verified, by size and SHA-256, and read as
 * the frame's bundle. An upload nobody claims is removed after a while.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  HANDOFF_BUNDLE_PART_BYTES,
  HANDOFF_MAX_BUNDLE_BYTES,
  HANDOFF_MAX_PARTS_BUNDLE_BYTES,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { BundleError } from "./bundleGit.ts";
import type { BundlePartMeta, ReplicateMeta } from "./handoffWire.ts";

/** How long an upload waits for its next part or its replicate. */
export const BUNDLE_UPLOAD_TTL_MS = 30 * 60_000;
/** Uploads one source thread may have open: one per repository of a set. */
const UPLOADS_PER_THREAD = 16;
const UPLOADS_MAX = 64;
/** What all open uploads may add up to on disk: two bundles of the largest size. */
const UPLOADS_MAX_BYTES = 2 * HANDOFF_MAX_PARTS_BUNDLE_BYTES;
const UPLOAD_ID = /^[A-Za-z0-9-]{8,64}$/;

interface Upload {
  readonly key: string;
  /** Named by this machine, never by the sender. Empty until the file exists. */
  file: string;
  readonly total: number;
  received: number;
  timer: ReturnType<typeof setTimeout>;
  /** One step at a time: the file's creation, then each part in order. */
  tail: Promise<unknown>;
}

const refused = (message: string) => new BundleError("invalid", message);

export async function sha256OfFile(path: string): Promise<string> {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(path)) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

/** The uploads a destination has in progress. */
export function makeBundleUploads(
  options: {
    readonly ttlMs?: number;
    readonly maxBytes?: number;
    /** What every open upload together may reserve. */
    readonly maxTotalBytes?: number;
    /** A private folder to keep them in; without one, a temporary folder of its own. */
    readonly directory?: string;
  } = {},
) {
  const ttlMs = options.ttlMs ?? BUNDLE_UPLOAD_TTL_MS;
  const maxBytes = options.maxBytes ?? HANDOFF_MAX_PARTS_BUNDLE_BYTES;
  const maxTotalBytes = Math.max(options.maxTotalBytes ?? UPLOADS_MAX_BYTES, maxBytes);
  const uploads = new Map<string, Upload>();
  let home: Promise<string> | null = null;
  const directory = () =>
    (home ??= (async () => {
      if (options.directory === undefined) {
        return NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "swc-handoff-parts-"));
      }
      // What a server that stopped left behind belongs to no upload any more.
      await NodeFSP.rm(options.directory, { recursive: true, force: true });
      await NodeFSP.mkdir(options.directory, { recursive: true, mode: 0o700 });
      return options.directory;
    })().catch((error: unknown) => {
      // The next upload tries again.
      home = null;
      throw error;
    }));
  const keyOf = (sourceEnvironmentId: string, sourceThreadId: string) =>
    `${sourceEnvironmentId}\0${sourceThreadId}`;
  /** One source thread's upload: another machine's same id is another upload. */
  const slotOf = (key: string, id: string) => `${key}\0${id}`;
  /** Out of the table at once, so nothing else finds it; its file goes in `remove`. */
  const detach = (slot: string) => {
    const upload = uploads.get(slot);
    if (upload === undefined) return null;
    uploads.delete(slot);
    clearTimeout(upload.timer);
    return upload;
  };
  const remove = async (upload: Upload) => {
    await upload.tail.catch(() => undefined);
    if (upload.file !== "") await NodeFSP.rm(upload.file, { force: true }).catch(() => undefined);
  };
  const drop = async (slot: string) => {
    const upload = detach(slot);
    if (upload !== null) await remove(upload);
  };
  const arm = (slot: string) => {
    const timer = setTimeout(() => void drop(slot), ttlMs);
    timer.unref?.();
    return timer;
  };

  /** Appends one part. A part that already arrived (a retry) is answered, not written twice. */
  const append = async (input: {
    readonly sourceEnvironmentId: string;
    readonly sourceThreadId: string;
    readonly id: string;
    readonly offset: number;
    readonly total: number;
    readonly bytes: Uint8Array;
  }): Promise<{ readonly received: number }> => {
    if (!UPLOAD_ID.test(input.id))
      throw refused("The upload is not named as this machine reads it.");
    if (input.total <= 0 || input.total > maxBytes) {
      throw new BundleError(
        "too_large",
        `The checkpoint bundle is ${Math.ceil(input.total / 1_048_576)} MB, over the ${Math.round(maxBytes / 1_048_576)} MB handoff limit.`,
      );
    }
    if (input.bytes.byteLength === 0 || input.bytes.byteLength > HANDOFF_BUNDLE_PART_BYTES) {
      throw refused("A part of the bundle is empty or larger than a part may be.");
    }
    if (input.offset + input.bytes.byteLength > input.total) {
      throw refused("The parts add up to more than the bundle's size.");
    }
    const key = keyOf(input.sourceEnvironmentId, input.sourceThreadId);
    const slot = slotOf(key, input.id);
    let upload = uploads.get(slot);
    if (upload === undefined) {
      if (input.offset !== 0) {
        throw refused(
          "This machine no longer holds the earlier parts of the bundle. Hand off again.",
        );
      }
      // Everything up to `uploads.set` runs without a wait, so two first parts
      // that arrive together find one upload, and the limits count every one.
      const evicted: Upload[] = [];
      const evict = (other: string) => {
        const gone = detach(other);
        if (gone !== null) evicted.push(gone);
      };
      // The oldest of this thread's uploads belongs to a send that was given up.
      const mine = [...uploads].filter(([, other]) => other.key === key).map(([at]) => at);
      while (mine.length >= UPLOADS_PER_THREAD) evict(mine.shift()!);
      while (uploads.size >= UPLOADS_MAX) evict(uploads.keys().next().value!);
      let reserved = 0;
      for (const other of uploads.values()) reserved += other.total;
      for (const [at, other] of [...uploads]) {
        if (reserved + input.total <= maxTotalBytes) break;
        evict(at);
        reserved -= other.total;
      }
      const created: Upload = {
        key,
        file: "",
        total: input.total,
        received: 0,
        timer: arm(slot),
        tail: Promise.resolve(),
      };
      created.tail = (async () => {
        await Promise.all(evicted.map(remove));
        const file = NodePath.join(await directory(), `${NodeCrypto.randomUUID()}.bundle`);
        await NodeFSP.writeFile(file, new Uint8Array(), { mode: 0o600 });
        created.file = file;
      })();
      uploads.set(slot, created);
      upload = created;
    }
    if (upload.total !== input.total) {
      throw refused("The part does not belong to the bundle this machine is receiving.");
    }
    const held = upload;
    const written = held.tail.then(async () => {
      // Its file was never made, or it made room for another upload meanwhile.
      if (held.file === "" || uploads.get(slot) !== held) {
        throw refused(
          "This machine no longer holds the earlier parts of the bundle. Hand off again.",
        );
      }
      // A part this machine already holds: the answer to it was lost on the way.
      if (input.offset + input.bytes.byteLength <= held.received) return held.received;
      if (input.offset !== held.received) {
        throw refused("A part of the bundle arrived out of order. Hand off again.");
      }
      if (held.received + input.bytes.byteLength > held.total) {
        throw refused("The parts add up to more than the bundle's size.");
      }
      await NodeFSP.appendFile(held.file, input.bytes);
      held.received += input.bytes.byteLength;
      return held.received;
    });
    held.tail = written.catch(() => undefined);
    const received = await written.catch(async (error: unknown) => {
      // Its file was never made: nothing can be appended to it later either.
      if ((held.file === "" || held.received === 0) && uploads.get(slot) === held) {
        await drop(slot);
      }
      throw error;
    });
    clearTimeout(held.timer);
    if (uploads.get(slot) === held) held.timer = arm(slot);
    return { received };
  };

  /**
   * The finished upload as a file, for the replicate that names it. It is the
   * caller's from here: `dispose` removes it. Refused when it is not this
   * source's, not complete, or not the bytes the source measured.
   */
  const take = async (input: {
    readonly sourceEnvironmentId: string;
    readonly sourceThreadId: string;
    readonly id: string;
    readonly bytes: number;
    readonly sha256: string;
  }): Promise<{ readonly file: string; readonly dispose: () => Promise<void> }> => {
    const upload = detach(slotOf(keyOf(input.sourceEnvironmentId, input.sourceThreadId), input.id));
    if (upload === null) {
      throw refused("This machine does not hold the bundle's parts any more. Hand off again.");
    }
    await upload.tail.catch(() => undefined);
    const dispose = () => NodeFSP.rm(upload.file, { force: true }).catch(() => undefined);
    try {
      const size = (await NodeFSP.stat(upload.file)).size;
      if (size !== input.bytes || size !== upload.total) {
        throw refused("The bundle's parts did not all arrive. Hand off again.");
      }
      if ((await sha256OfFile(upload.file)) !== input.sha256) {
        throw refused(
          "The bundle's parts do not add up to the bundle that was sent. Hand off again.",
        );
      }
      return { file: upload.file, dispose };
    } catch (error) {
      await dispose();
      throw error;
    }
  };

  return { append, take, size: () => uploads.size };
}

export type BundleUploads = ReturnType<typeof makeBundleUploads>;

/** What a refusal for size says lifts it, for a machine that takes one frame only. */
export const bundlePartsHint = (destinationLabel: string) =>
  `Update SpecWithCode on ${destinationLabel} to send a larger bundle in parts.`;

/** A refusal or a lost answer from the other machine, as the peer client and a receiver report it. */
interface PartFailure {
  readonly uncertain?: boolean | undefined;
}

/**
 * Replicates `meta` with the bundle in `file`: in one frame when it fits one,
 * otherwise as parts followed by a frame that names the upload. Each part is
 * read when it is sent, so the bundle is never held in memory whole. A part
 * whose answer was lost is sent once more; the destination answers it without
 * writing it twice.
 */
export const replicateBundle = <A, E extends PartFailure>(input: {
  readonly file: { readonly path: string; readonly bytes: number };
  readonly meta: ReplicateMeta;
  readonly replicate: (meta: ReplicateMeta, bundle: Uint8Array | null) => Effect.Effect<A, E>;
  readonly part: (
    meta: BundlePartMeta,
    bytes: Uint8Array,
  ) => Effect.Effect<{ readonly received: number }, E>;
  /** A failure on this machine while the bundle is read, in the caller's error type. */
  readonly failed: (message: string) => E;
  readonly frameBytes?: number;
  readonly partBytes?: number;
}): Effect.Effect<A, E> =>
  Effect.gen(function* () {
    const { file, meta } = input;
    const unreadable = (cause: unknown) =>
      input.failed(
        `The checkpoint bundle could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    if (file.bytes <= (input.frameBytes ?? HANDOFF_MAX_BUNDLE_BYTES)) {
      const bytes = yield* Effect.tryPromise({
        try: () => NodeFSP.readFile(file.path),
        catch: unreadable,
      });
      return yield* input.replicate(meta, new Uint8Array(bytes));
    }
    const partBytes = input.partBytes ?? HANDOFF_BUNDLE_PART_BYTES;
    const id = NodeCrypto.randomUUID();
    const hash = NodeCrypto.createHash("sha256");
    const handle = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => NodeFSP.open(file.path, "r"), catch: unreadable }),
      (opened) => Effect.promise(() => opened.close().catch(() => undefined)),
    );
    let offset = 0;
    while (offset < file.bytes) {
      const buffer = new Uint8Array(Math.min(partBytes, file.bytes - offset));
      const at = offset;
      const filled = yield* Effect.tryPromise({
        try: async () => {
          let got = 0;
          // One read may return less than it was asked for.
          while (got < buffer.byteLength) {
            const read = await handle.read(buffer, got, buffer.byteLength - got, at + got);
            if (read.bytesRead === 0) break;
            got += read.bytesRead;
          }
          return got;
        },
        catch: unreadable,
      });
      if (filled !== buffer.byteLength) {
        return yield* Effect.fail(input.failed("The checkpoint bundle changed while it was sent."));
      }
      hash.update(buffer);
      const part: BundlePartMeta = {
        sourceEnvironmentId: meta.sourceEnvironmentId,
        sourceProjectId: meta.sourceProjectId,
        sourceThreadId: meta.sourceThreadId,
        upload: id,
        offset,
        total: file.bytes,
      };
      const answer = yield* input.part(part, buffer).pipe(
        Effect.catchIf(
          (error) => error.uncertain === true,
          () => input.part(part, buffer),
        ),
      );
      offset += buffer.byteLength;
      if (answer.received !== offset) {
        return yield* Effect.fail(
          input.failed("The other machine lost a part of the bundle. Hand off again."),
        );
      }
    }
    return yield* input.replicate(
      { ...meta, bundleUpload: { id, bytes: file.bytes, sha256: hash.digest("hex") } },
      null,
    );
  }).pipe(Effect.scoped);
