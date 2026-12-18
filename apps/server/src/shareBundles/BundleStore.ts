// @effect-diagnostics nodeBuiltinImport:off -- files are streamed, hashed and renamed with node:fs descriptors.
/**
 * The share bundle store (1930 AC-04), under `<state>/share-bundles/`:
 *
 * - `blobs/<aa>/<sha256>`: each file's bytes once, named by their SHA-256.
 * - `bundles/<id>/manifest.json`: the portable manifest, the only record that
 *   ever leaves the machine.
 * - `bundles/<id>/local.json`: where the bundle came from. Never exported.
 * - `bundles/<id>/persi-share.json`: the signed manifest bytes, once signing
 *   exists (T-04). Nothing unsigned is ever written under that name.
 *
 * A file is streamed into a staging file while it is hashed, then renamed
 * under its hash, so the hash is of the bytes that were stored. A bundle's
 * folder is staged and renamed into place, manifest last, so a folder under
 * its id is always whole. The store checks bytes when it writes them and never
 * again on a read. Leftovers of a cut-short write or delete, and files no
 * bundle names any more, are removed when the store starts.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import {
  SHARE_BUNDLE_ID_PATTERN,
  SHARE_BUNDLE_LIMITS,
  SHARE_BUNDLE_SHA256_PATTERN,
  type DamagedShareBundle,
  type ShareBundleSummary,
  type ShareBundleDetail,
  type ShareBundleEntry,
  ShareBundleError,
  type ShareBundleId,
  ShareBundleLocalRecord,
  ShareBundleManifest,
} from "@specweave-studio/contracts";
import {
  SHARE_BUNDLE_MANIFEST_NAME,
  occupiesShareManifestPath,
  shareBundlePath,
  shareBundlePathConflict,
  shareBundleConflictMessage,
} from "@specweave-studio/shared/shareBundlePath";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { sweepShareRollbacks } from "./addToProject.ts";
import { canonicalJson, verifyManifest } from "./BundleSigning.ts";
import * as ServerConfig from "../config.ts";

const BLOBS_DIR = "blobs";
const BUNDLES_DIR = "bundles";
const MANIFEST_FILE = "manifest.json";
const LOCAL_FILE = "local.json";
/** The signed manifest as the zip carries it; written only with bytes a signer made. */
const SIGNED_MANIFEST_FILE = "persi-share.json";
const STAGING_PREFIX = ".staging-";
const DELETING_PREFIX = ".deleting-";

export interface BundleStoreLimits {
  readonly maxBundles: number;
  /** Bytes of distinct files, counted once however many bundles name them. */
  readonly maxStoreBytes: number;
}

/** What a stored file is known by. */
export interface StoredBlob {
  readonly sha256: string;
  readonly crc32: string;
  readonly size: number;
}

/** A file on its way into the store. */
export interface StagedBlob {
  /**
   * `chunk` is only valid until the returned promise settles.
   */
  readonly write: (chunk: Uint8Array) => Promise<void>;
  /** Keeps the bytes written under their SHA-256. */
  readonly commit: (expected?: Pick<StoredBlob, "sha256" | "crc32">) => Promise<StoredBlob>;
  readonly discard: () => Promise<void>;
}

export interface BundleWriter {
  readonly id: ShareBundleId;
  readonly openBlob: () => Promise<StagedBlob>;
}

/** A bundle as its maker describes it; the store adds the id, the time and the root hash. */
export interface BundleDraft {
  readonly title: string;
  readonly entries: ReadonlyArray<ShareBundleEntry>;
  readonly startPage?: string | undefined;
  readonly replaces?: ShareBundleId | undefined;
  readonly local: ShareBundleLocalRecord;
  /**
   * Signing seam (T-04): given the finished manifest, the exact bytes of
   * `persi-share.json`. Left out until bundles are signed.
   */
  readonly sign?: ((manifest: ShareBundleManifest) => Promise<Uint8Array>) | undefined;
}

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(ShareBundleManifest));
const encodeManifest = Schema.encodeSync(Schema.fromJsonString(ShareBundleManifest));
const decodeLocal = Schema.decodeUnknownOption(Schema.fromJsonString(ShareBundleLocalRecord));
const encodeLocal = Schema.encodeSync(Schema.fromJsonString(ShareBundleLocalRecord));

const byCodeUnit = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * The root hash of a bundle: SHA-256 over a fixed header and one JSON line per
 * entry, entries sorted by path by code unit. Zip, import and links compare it,
 * so its input never changes for version 1.
 */
export function shareBundleRootHash(entries: ReadonlyArray<ShareBundleEntry>): string {
  const hash = NodeCrypto.createHash("sha256").update("persi-share-root-v1\n");
  for (const entry of entries.toSorted((left, right) => byCodeUnit(left.path, right.path))) {
    hash.update(
      `${JSON.stringify([entry.path, entry.size, entry.sha256, entry.crc32, entry.type, entry.role])}\n`,
    );
  }
  return hash.digest("hex");
}

const refuse = (code: ShareBundleError["code"], message: string, path?: string) =>
  new ShareBundleError({ code, message, ...(path === undefined ? {} : { path }) });
const failed = (message: string) => refuse("failed", message);
const notFound = () => refuse("not_found", "That bundle is not on this machine.");

const exists = (path: string) =>
  NodeFSP.lstat(path).then(
    (stat) => stat,
    () => null,
  );
const removeTree = (path: string) => NodeFSP.rm(path, { recursive: true, force: true });

export const signerKeyFingerprint = (publicKey: string) =>
  NodeCrypto.createHash("sha256").update(Buffer.from(publicKey, "base64")).digest("hex");

const summaryOf = ({
  detail: { manifest, local, senderKeyChanged },
  linked,
}: {
  detail: ShareBundleDetail;
  linked: boolean;
}): ShareBundleSummary => ({
  id: manifest.id,
  title: manifest.title,
  createdAt: manifest.createdAt,
  origin: local.origin,
  entryCount: manifest.entries.length,
  totalBytes: manifest.entries.reduce((total, entry) => total + entry.size, 0),
  rootHash: manifest.rootHash,
  ...(local.origin === "own" ? { projectId: local.source.projectId } : {}),
  ...(manifest.replaces === undefined
    ? {}
    : linked
      ? { replaces: manifest.replaces }
      : { senderKeyChanged: senderKeyChanged ?? false }),
});

/** Count the files still present without following links in a damaged folder. */
async function folderBytes(folder: string): Promise<number> {
  let total = 0;
  for (const entry of await NodeFSP.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = NodePath.join(folder, entry.name);
    if (entry.isDirectory()) total += await folderBytes(path);
    else total += (await exists(path))?.size ?? 0;
  }
  return total;
}

export class BundleStore extends Context.Service<
  BundleStore,
  {
    /**
     * Keeps a new bundle. `make` streams the files through the writer and
     * returns what the bundle is; nothing is listed until the whole bundle is in
     * place, and a failure leaves nothing behind. Refused when the store is full.
     */
    readonly put: <E, R>(
      make: (writer: BundleWriter) => Effect.Effect<BundleDraft, E, R>,
      received?: ShareBundleManifest,
    ) => Effect.Effect<ShareBundleDetail, E | ShareBundleError, R>;
    /** Healthy bundles newest first, followed by damaged folders identified by their directory name. */
    readonly list: Effect.Effect<
      ReadonlyArray<ShareBundleSummary | DamagedShareBundle>,
      ShareBundleError
    >;
    readonly get: (id: ShareBundleId) => Effect.Effect<ShareBundleDetail, ShareBundleError>;
    readonly remove: (
      id: ShareBundleId,
      revokeGrants?: (id: ShareBundleId) => Effect.Effect<void, ShareBundleError>,
    ) => Effect.Effect<void, ShareBundleError>;
    /** Where a file's bytes are, for readers inside the server. Null for anything but a SHA-256. */
    readonly blobPath: (sha256: string) => string | null;
  }
>()("specweave-studio/shareBundles/BundleStore") {}

const quotaRefusal = (limits: BundleStoreLimits) =>
  refuse(
    "quota",
    `This machine keeps at most ${limits.maxBundles} bundles and ${Math.floor(limits.maxStoreBytes / 1024 ** 3)} GiB of their files. Delete some to make room.`,
  );

export const make = (
  limits: BundleStoreLimits,
  options: {
    /** Test seam after deletion has captured the live hashes, before it starts unlinking. */
    readonly onDeleteSweep?: () => Promise<void>;
  } = {},
) =>
  Effect.gen(function* () {
    const { shareBundlesDir: root, stateDir } = yield* ServerConfig.ServerConfig;
    const blobsDir = NodePath.join(root, BLOBS_DIR);
    const bundlesDir = NodePath.join(root, BUNDLES_DIR);
    // One writer at a time, so two freezes cannot both fit under the quota or race a sweep.
    const writes = yield* Semaphore.make(1);

    const blobPath = (sha256: string) =>
      SHARE_BUNDLE_SHA256_PATTERN.test(sha256)
        ? NodePath.join(blobsDir, sha256.slice(0, 2), sha256)
        : null;
    const folderOf = (id: string) =>
      // The id names a folder: the schema already checked it, and so does the store.
      SHARE_BUNDLE_ID_PATTERN.test(id) ? NodePath.join(bundlesDir, id) : null;

    const readBundle = async (id: string): Promise<ShareBundleDetail | null> => {
      const folder = folderOf(id);
      if (folder === null) return null;
      try {
        const manifest = decodeManifest(
          await NodeFSP.readFile(NodePath.join(folder, MANIFEST_FILE), "utf8"),
        );
        const local = decodeLocal(
          await NodeFSP.readFile(NodePath.join(folder, LOCAL_FILE), "utf8"),
        );
        if (Option.isNone(manifest) || Option.isNone(local) || manifest.value.id !== id)
          return null;
        return { manifest: manifest.value, local: local.value };
      } catch {
        return null;
      }
    };

    // An own bundle's frozen signature identifies the machine key at creation,
    // even after key rotation. Never mint a new key just to read the list.
    const fingerprint = async ({ manifest, local }: ShareBundleDetail) => {
      if (local.origin === "received") return local.signerFingerprint;
      try {
        const bytes = await NodeFSP.readFile(
          NodePath.join(folderOf(manifest.id)!, SIGNED_MANIFEST_FILE),
        );
        const verified = verifyManifest(bytes);
        if (!verified || canonicalJson(verified) !== canonicalJson(manifest)) return null;
        return signerKeyFingerprint(JSON.parse(bytes.toString("utf8")).publicKey);
      } catch {
        return null;
      }
    };
    const withRelationship = async (
      bundle: ShareBundleDetail,
      lookup: (id: ShareBundleId) => Promise<ShareBundleDetail | null>,
      cache = new Map<ShareBundleId, string | null>(),
    ) => {
      const { id, replaces } = bundle.manifest;
      if (!replaces) return { detail: bundle, linked: false };
      const previous = id === replaces ? null : await lookup(replaces);
      const keyOf = async (detail: ShareBundleDetail) => {
        const key = detail.manifest.id;
        if (!cache.has(key)) cache.set(key, await fingerprint(detail));
        return cache.get(key);
      };
      const signer = previous && (await keyOf(previous));
      const current = signer && (await keyOf(bundle));
      const known = Boolean(signer && current);
      return {
        detail: { ...bundle, senderKeyChanged: known && signer !== current },
        linked: known && signer === current,
      };
    };

    const readAll = async () => {
      const bundles: Array<ShareBundleDetail> = [];
      const damaged: Array<DamagedShareBundle> = [];
      for (const entry of await NodeFSP.readdir(bundlesDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !SHARE_BUNDLE_ID_PATTERN.test(entry.name)) continue;
        const id = entry.name as ShareBundleId;
        const bundle = await readBundle(id);
        if (bundle === null) {
          // A concurrent removal can rename this folder after readdir.
          const folder = folderOf(id)!;
          const totalBytes = await folderBytes(folder);
          if ((await exists(folder))?.isDirectory())
            damaged.push({ id, damaged: true, totalBytes });
        } else bundles.push(bundle);
      }
      return { bundles, damaged };
    };

    /** The distinct files the given bundles name, by hash. */
    const referencedBy = (bundles: ReadonlyArray<ShareBundleDetail>) => {
      const referenced = new Map<string, number>();
      for (const { manifest } of bundles)
        for (const entry of manifest.entries) referenced.set(entry.sha256, entry.size);
      return referenced;
    };

    /** Staging is disposable even when damaged records prevent reclaiming finished blobs. */
    const sweepBlobs = async (afterSnapshot?: () => Promise<void>) => {
      const { bundles, damaged } = await readAll();
      const referenced = damaged.length ? null : referencedBy(bundles);
      await afterSnapshot?.();
      for (const entry of await NodeFSP.readdir(blobsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const shard = entry.name;
        const shardDir = NodePath.join(blobsDir, shard);
        if (shard.startsWith(STAGING_PREFIX)) {
          await removeTree(shardDir);
          continue;
        }
        if (referenced === null || !/^[0-9a-f]{2}$/.test(shard)) continue;
        for (const name of await NodeFSP.readdir(shardDir)) {
          if (!referenced.has(name))
            await NodeFSP.rm(NodePath.join(shardDir, name), { force: true });
        }
        await NodeFSP.rmdir(shardDir).catch(() => undefined);
      }
      return referenced !== null;
    };

    const sweep = async () => {
      for (const name of await NodeFSP.readdir(bundlesDir)) {
        if (name.startsWith(STAGING_PREFIX) || name.startsWith(DELETING_PREFIX))
          await removeTree(NodePath.join(bundlesDir, name));
      }
      return sweepBlobs();
    };

    yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(blobsDir, { recursive: true, mode: 0o700 });
        await NodeFSP.mkdir(bundlesDir, { recursive: true, mode: 0o700 });
      },
      catch: () => failed("The share bundle folder could not be created."),
    });
    const logSweep = (swept: boolean) =>
      swept
        ? Effect.void
        : Effect.logWarning("shareBundles.sweep.skipped", { reason: "unreadable-bundle" });
    // Startup finishes before the store is exposed. An interrupted startup
    // must also finish sweeping before a replacement instance can start.
    yield* sweepShareRollbacks(stateDir);
    yield* Effect.tryPromise(sweep).pipe(
      Effect.uninterruptible,
      Effect.flatMap(logSweep),
      Effect.catch((cause) => Effect.logWarning("shareBundles.sweep.failed", { cause })),
    );

    const list = Effect.tryPromise({
      try: async () => {
        const { bundles, damaged } = await readAll();
        const byId = new Map(bundles.map((bundle) => [bundle.manifest.id, bundle]));
        const cache = new Map<ShareBundleId, string | null>();
        const summaries: ShareBundleSummary[] = [];
        for (const bundle of bundles) {
          summaries.push(
            summaryOf(await withRelationship(bundle, async (id) => byId.get(id) ?? null, cache)),
          );
        }
        return [
          ...summaries.sort((left, right) => byCodeUnit(right.createdAt, left.createdAt)),
          ...damaged,
        ];
      },
      catch: () => failed("The share bundle folder could not be read."),
    });

    const get = (id: ShareBundleId) =>
      Effect.tryPromise({
        try: async () => {
          const bundle = await readBundle(id);
          return bundle && (await withRelationship(bundle, readBundle)).detail;
        },
        catch: () => failed("That bundle could not be read."),
      }).pipe(
        Effect.flatMap((bundle) =>
          bundle === null ? Effect.fail(notFound()) : Effect.succeed(bundle),
        ),
      );

    /** One write in progress: its staging folders, and what it has added so far. */
    const openWrite = async (id: ShareBundleId, existing: Awaited<ReturnType<typeof readAll>>) => {
      const used = referencedBy(existing.bundles);
      // Unknown references prevent sweeping. Count retained blobs once, even
      // when no readable manifest names them, plus the damaged records.
      if (existing.damaged.length > 0) {
        for (const shard of await NodeFSP.readdir(blobsDir, { withFileTypes: true })) {
          if (!shard.isDirectory() || !/^[0-9a-f]{2}$/.test(shard.name)) continue;
          for (const name of await NodeFSP.readdir(NodePath.join(blobsDir, shard.name))) {
            if (used.has(name) || !name.startsWith(shard.name)) continue;
            const path = blobPath(name);
            if (path === null) continue;
            const stat = await exists(path);
            if (stat?.isFile()) used.set(name, stat.size);
          }
        }
      }
      const damagedBytes = existing.damaged.reduce((sum, row) => sum + row.totalBytes, 0);
      const blobStaging = NodePath.join(blobsDir, `${STAGING_PREFIX}${id}`);
      const bundleStaging = NodePath.join(bundlesDir, `${STAGING_PREFIX}${id}`);
      await NodeFSP.mkdir(blobStaging, { mode: 0o700 });
      const usedBytes = [...used.values()].reduce((total, size) => total + size, damagedBytes);
      /** Files this write put under their hash, and whether they were there before. */
      const added = new Map<string, { readonly size: number; readonly created: boolean }>();
      const createdShards = new Set<string>();
      let addedBytes = 0;
      let counter = 0;

      const openBlob = async (): Promise<StagedBlob> => {
        counter += 1;
        const temp = NodePath.join(blobStaging, String(counter));
        const handle = await NodeFSP.open(
          temp,
          NodeFS.constants.O_WRONLY | NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL,
          0o600,
        );
        const hash = NodeCrypto.createHash("sha256");
        let crc = 0;
        let size = 0;
        let open = true;
        const close = async () => {
          if (!open) return;
          open = false;
          await handle.close().catch(() => undefined);
        };
        return {
          write: async (chunk) => {
            hash.update(chunk);
            crc = NodeZlib.crc32(chunk, crc);
            let offset = 0;
            while (offset < chunk.byteLength) {
              const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
              offset += bytesWritten;
            }
            size += chunk.byteLength;
          },
          commit: async (expected) => {
            const sha256 = hash.digest("hex");
            const crc32 = (crc >>> 0).toString(16).padStart(8, "0");
            // Only a completed hash tells us whether these bytes cost any quota.
            try {
              // Imported bytes must verify before even creating a live shard.
              if (expected && sha256 !== expected.sha256)
                throw refuse("integrity", "A file SHA-256 does not match the manifest.");
              if (expected && crc32 !== expected.crc32)
                throw refuse("integrity", "A file CRC-32 does not match the manifest.");
              if (
                !used.has(sha256) &&
                !added.has(sha256) &&
                usedBytes + addedBytes + size > limits.maxStoreBytes
              )
                throw quotaRefusal(limits);
              await handle.datasync();
            } finally {
              await close();
            }
            const target = blobPath(sha256)!;
            const present = await exists(target);
            if (present !== null && present.isFile() && present.size === size) {
              // The same bytes are already kept.
              await NodeFSP.rm(temp, { force: true });
            } else {
              const shard = await NodeFSP.mkdir(NodePath.dirname(target), {
                recursive: true,
                mode: 0o700,
              });
              if (expected && shard !== undefined) createdShards.add(shard);
              await NodeFSP.rename(temp, target);
            }
            if (!used.has(sha256) && !added.has(sha256)) {
              added.set(sha256, { size, created: present === null });
              addedBytes += size;
            }
            return { sha256, crc32, size };
          },
          discard: async () => {
            await close();
            await NodeFSP.rm(temp, { force: true });
          },
        };
      };

      /** Takes back everything this write added. */
      const abandon = async () => {
        await removeTree(blobStaging).catch(() => undefined);
        await removeTree(bundleStaging).catch(() => undefined);
        for (const [sha256, blob] of added) {
          if (blob.created)
            await NodeFSP.rm(blobPath(sha256)!, { force: true }).catch(() => undefined);
        }
        for (const shard of createdShards) await NodeFSP.rmdir(shard).catch(() => undefined);
      };

      /** Writes the records and renames the bundle's folder into place. */
      const finish = async (manifest: ShareBundleManifest, draft: BundleDraft) => {
        await NodeFSP.mkdir(bundleStaging, { mode: 0o700 });
        const write = (name: string, data: string | Uint8Array) =>
          NodeFSP.writeFile(NodePath.join(bundleStaging, name), data, { mode: 0o600, flush: true });
        await write(LOCAL_FILE, encodeLocal(draft.local));
        if (draft.sign !== undefined) await write(SIGNED_MANIFEST_FILE, await draft.sign(manifest));
        await write(MANIFEST_FILE, encodeManifest(manifest));
        await NodeFSP.rename(bundleStaging, folderOf(id)!);
        await removeTree(blobStaging).catch(() => undefined);
      };

      return {
        openBlob,
        abandon,
        finish,
        known: (sha256: string) => used.get(sha256) ?? added.get(sha256)?.size,
      };
    };

    /** What a draft's entries must be before a manifest is written for them. */
    const entryRefusal = (
      entries: ReadonlyArray<ShareBundleEntry>,
      known: (sha256: string) => number | undefined,
      checked: readonly string[] | undefined,
    ): ShareBundleError | null => {
      for (const entry of entries) {
        if (occupiesShareManifestPath(entry.path))
          return refuse(
            "reserved_name",
            "The top-level name persi-share.json is reserved for the bundle manifest.",
            entry.path,
          );
        if (!shareBundlePath(entry.path).ok)
          return refuse(
            "path_conflict",
            `${entry.path} is not a name every disk can keep, so the bundle was not made.`,
            entry.path,
          );
        if (known(entry.sha256) !== entry.size)
          return refuse(
            "integrity",
            `${entry.path} was not stored whole, so the bundle was not made.`,
          );
      }
      if (checked) {
        if (
          checked.length !== entries.length ||
          entries.some((entry, i) => checked[i] !== entry.path)
        )
          return refuse("path_conflict", "The received file list changed during import.");
        return null;
      }
      const conflict = shareBundlePathConflict(entries.map((entry) => entry.path));
      if (conflict !== null)
        return refuse("path_conflict", shareBundleConflictMessage(conflict), conflict.second);
      return null;
    };

    const put = <E, R>(
      build: (writer: BundleWriter) => Effect.Effect<BundleDraft, E, R>,
      received?: ShareBundleManifest,
    ) =>
      writes.withPermits(1)(
        Effect.gen(function* () {
          // Check received names before opening staging. Snapshot the exact
          // sequence so a changed draft cannot reuse this validation.
          const checked = received?.entries.map((entry) => entry.path);
          if (checked) {
            const conflict = shareBundlePathConflict([...checked, SHARE_BUNDLE_MANIFEST_NAME]);
            if (conflict)
              return yield* refuse(
                "path_conflict",
                shareBundleConflictMessage(conflict),
                conflict.second,
              );
          }
          const existing = yield* Effect.tryPromise({
            try: readAll,
            catch: () => failed("The share bundle folder could not be read."),
          });
          if (existing.bundles.length + existing.damaged.length >= limits.maxBundles)
            return yield* quotaRefusal(limits);
          // A signed id and timestamp cannot be regenerated on receipt.
          const id = received?.id ?? (NodeCrypto.randomBytes(16).toString("hex") as ShareBundleId);
          if (received && (!folderOf(id) || (yield* Effect.promise(() => exists(folderOf(id)!)))))
            return yield* refuse("invalid", "This bundle id is already on this machine.");
          return yield* Effect.uninterruptible(
            Effect.gen(function* () {
              const write = yield* Effect.tryPromise({
                try: () => openWrite(id, existing),
                catch: () => failed("The bundle could not be saved."),
              });
              return yield* Effect.gen(function* () {
                const makeDraft = build({ id, openBlob: write.openBlob });
                const draft = yield* received ? Effect.interruptible(makeDraft) : makeDraft;
                // Received manifests may refer to a version never imported here.
                if (
                  draft.local.origin === "own" &&
                  draft.replaces !== undefined &&
                  !existing.bundles.some(({ manifest }) => manifest.id === draft.replaces)
                )
                  return yield* notFound();
                const refusal = entryRefusal(draft.entries, write.known, checked);
                if (refusal !== null) return yield* refusal;
                const manifest: ShareBundleManifest = received ?? {
                  version: 1,
                  id,
                  title: draft.title,
                  createdAt: DateTime.formatIso(
                    DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
                  ),
                  entries: draft.entries.toSorted((left, right) =>
                    byCodeUnit(left.path, right.path),
                  ),
                  ...(draft.startPage === undefined ? {} : { startPage: draft.startPage }),
                  ...(draft.replaces === undefined ? {} : { replaces: draft.replaces }),
                  rootHash: shareBundleRootHash(draft.entries),
                };
                yield* Effect.tryPromise({
                  try: () => write.finish(manifest, draft),
                  catch: () => failed("The bundle could not be saved."),
                });
                return yield* Effect.promise(
                  async () =>
                    (await withRelationship({ manifest, local: draft.local }, readBundle)).detail,
                );
              }).pipe(
                // Never release the writer permit or roll back blobs while a file
                // operation is still in flight, especially the final rename.
                Effect.onError(() => Effect.promise(write.abandon)),
              );
            }),
          );
        }),
      );

    // A disconnect cannot cancel filesystem promises. Hold the permit until
    // the sweep has finished using its snapshot of live blobs.
    const remove: BundleStore["Service"]["remove"] = (id, revokeGrants) =>
      writes.withPermits(1)(
        Effect.gen(function* () {
          const folder = folderOf(id);
          if (folder === null || !(yield* Effect.promise(() => exists(folder)))?.isDirectory())
            return yield* notFound();
          if (revokeGrants) yield* revokeGrants(id);
          const deleting = NodePath.join(bundlesDir, `${DELETING_PREFIX}${id}`);
          yield* Effect.tryPromise({
            try: () => NodeFSP.rename(folder, deleting),
            catch: () => failed("The bundle could not be deleted."),
          });
          // Gone from the list once renamed; what is left is removed at the next start at the latest.
          yield* Effect.tryPromise(async () => {
            await removeTree(deleting);
            return sweepBlobs(options.onDeleteSweep);
          }).pipe(
            Effect.flatMap(logSweep),
            Effect.catch((cause) => Effect.logWarning("shareBundles.remove.failed", { cause })),
          );
        }).pipe(Effect.uninterruptible),
      );

    return BundleStore.of({ put, list, get, remove, blobPath });
  });

export const layer = Layer.effect(
  BundleStore,
  make({
    maxBundles: SHARE_BUNDLE_LIMITS.maxBundles,
    maxStoreBytes: SHARE_BUNDLE_LIMITS.maxStoreBytes,
  }),
);
