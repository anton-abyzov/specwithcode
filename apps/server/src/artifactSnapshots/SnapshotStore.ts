// @effect-diagnostics nodeBuiltinImport:off -- snapshot ids and hashes come from node:crypto.
/**
 * The snapshot store (1747 AC-02): one folder per snapshot under the state
 * directory, `<id>/page.html` and `<id>/snapshot.json`. A snapshot is written
 * into a staging folder, page first and manifest last, then renamed into
 * place, so a folder under its id is always whole. A delete renames it away
 * before removing it. Leftovers of both are swept when the store starts.
 */
import * as NodeCrypto from "node:crypto";

import {
  ARTIFACT_SNAPSHOT_ID_PATTERN,
  ARTIFACT_SNAPSHOT_LIMITS,
  ArtifactSnapshotError,
  type ArtifactSnapshotId,
  ArtifactSnapshotManifest,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

const PAGE_FILE = "page.html";
const MANIFEST_FILE = "snapshot.json";
const STAGING_PREFIX = ".staging-";
const DELETING_PREFIX = ".deleting-";

export interface SnapshotStoreLimits {
  readonly maxSnapshots: number;
  readonly maxTotalBytes: number;
}

/** What a new snapshot is, apart from what the store assigns (id, size, hash, time). */
export type NewSnapshot = Omit<
  ArtifactSnapshotManifest,
  "version" | "id" | "byteSize" | "sha256" | "createdAt"
>;

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(ArtifactSnapshotManifest));
const encodeManifest = Schema.encodeSync(Schema.fromJsonString(ArtifactSnapshotManifest));

const sha256Hex = (bytes: Uint8Array) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const failed = (message: string) => new ArtifactSnapshotError({ code: "failed", message });
const notFound = () =>
  new ArtifactSnapshotError({
    code: "not_found",
    message: "That snapshot is not on this machine.",
  });

export class SnapshotStore extends Context.Service<
  SnapshotStore,
  {
    /** Keeps a page as a new snapshot; refused when the store is full. */
    readonly put: (
      snapshot: NewSnapshot,
      page: Uint8Array,
    ) => Effect.Effect<ArtifactSnapshotManifest, ArtifactSnapshotError>;
    /** Every whole snapshot, newest first; a folder without a readable manifest is left out. */
    readonly list: Effect.Effect<ReadonlyArray<ArtifactSnapshotManifest>, ArtifactSnapshotError>;
    /** The manifest and page, refused when the page no longer matches the manifest's hash. */
    readonly read: (
      id: ArtifactSnapshotId,
    ) => Effect.Effect<
      { readonly manifest: ArtifactSnapshotManifest; readonly page: Uint8Array },
      ArtifactSnapshotError
    >;
    readonly remove: (id: ArtifactSnapshotId) => Effect.Effect<void, ArtifactSnapshotError>;
  }
>()("specweave-studio/artifactSnapshots/SnapshotStore") {}

export const make = (limits: SnapshotStoreLimits) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = (yield* ServerConfig.ServerConfig).artifactSnapshotsDir;
    // One writer at a time, so two creates cannot both fit under the quota.
    const writes = yield* Semaphore.make(1);

    const folderOf = (id: string) => {
      // The id names a folder: the schema already checked it, and so does the store.
      if (!ARTIFACT_SNAPSHOT_ID_PATTERN.test(id)) return Option.none<string>();
      return Option.some(path.join(root, id));
    };

    yield* fs
      .makeDirectory(root, { recursive: true, mode: 0o700 })
      .pipe(Effect.mapError(() => failed("The snapshot folder could not be created.")));

    const entries = fs
      .readDirectory(root)
      .pipe(Effect.mapError(() => failed("The snapshot folder could not be read.")));

    const sweep = Effect.gen(function* () {
      for (const name of yield* entries) {
        if (name.startsWith(STAGING_PREFIX) || name.startsWith(DELETING_PREFIX)) {
          yield* fs
            .remove(path.join(root, name), { recursive: true, force: true })
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("artifactSnapshots.sweep.failed", { cause }),
              ),
            );
        }
      }
    });
    yield* sweep.pipe(
      Effect.catch((cause) => Effect.logWarning("artifactSnapshots.sweep.failed", { cause })),
    );

    const readManifest = (id: string) =>
      Option.match(folderOf(id), {
        onNone: () => Effect.succeed(Option.none<ArtifactSnapshotManifest>()),
        onSome: (folder) =>
          fs.readFileString(path.join(folder, MANIFEST_FILE)).pipe(
            Effect.map((text) =>
              decodeManifest(text).pipe(Option.filter((manifest) => manifest.id === id)),
            ),
            Effect.orElseSucceed(() => Option.none<ArtifactSnapshotManifest>()),
          ),
      });

    const list = Effect.gen(function* () {
      const names = (yield* entries).filter((name) => ARTIFACT_SNAPSHOT_ID_PATTERN.test(name));
      const manifests = yield* Effect.forEach(names, readManifest, { concurrency: 8 });
      return manifests
        .flatMap((manifest) => (Option.isSome(manifest) ? [manifest.value] : []))
        .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt));
    });

    const put = (snapshot: NewSnapshot, page: Uint8Array) =>
      writes.withPermits(1)(
        Effect.gen(function* () {
          const existing = yield* list;
          const usedBytes = existing.reduce((total, manifest) => total + manifest.byteSize, 0);
          if (
            existing.length >= limits.maxSnapshots ||
            usedBytes + page.byteLength > limits.maxTotalBytes
          ) {
            return yield* new ArtifactSnapshotError({
              code: "quota",
              message: `This machine keeps at most ${limits.maxSnapshots} snapshots and ${Math.floor(limits.maxTotalBytes / 1024 ** 3)} GiB of them. Delete some to make room.`,
            });
          }
          const id = NodeCrypto.randomBytes(16).toString("hex") as ArtifactSnapshotId;
          const manifest: ArtifactSnapshotManifest = {
            ...snapshot,
            version: 1,
            id,
            byteSize: page.byteLength,
            sha256: sha256Hex(page),
            createdAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
          };
          const staging = path.join(root, `${STAGING_PREFIX}${id}`);
          yield* Effect.gen(function* () {
            yield* fs.makeDirectory(staging, { mode: 0o700 });
            yield* fs.writeFile(path.join(staging, PAGE_FILE), page, { mode: 0o600 });
            yield* fs.writeFileString(path.join(staging, MANIFEST_FILE), encodeManifest(manifest), {
              mode: 0o600,
            });
            yield* fs.rename(staging, path.join(root, id));
          }).pipe(
            Effect.onError(() =>
              fs.remove(staging, { recursive: true, force: true }).pipe(Effect.ignore),
            ),
            Effect.mapError(() => failed("The snapshot could not be saved.")),
          );
          return manifest;
        }),
      );

    const read = (id: ArtifactSnapshotId) =>
      Effect.gen(function* () {
        const folder = yield* Effect.fromOption(folderOf(id)).pipe(Effect.mapError(notFound));
        const manifest = yield* readManifest(id).pipe(
          Effect.flatMap((found) => Effect.fromOption(found).pipe(Effect.mapError(notFound))),
        );
        const page = yield* fs
          .readFile(path.join(folder, PAGE_FILE))
          .pipe(Effect.mapError(() => failed("The snapshot's page could not be read.")));
        if (page.byteLength !== manifest.byteSize || sha256Hex(page) !== manifest.sha256) {
          return yield* new ArtifactSnapshotError({
            code: "integrity",
            message: "This snapshot's page changed on disk after it was saved, so it is not shown.",
          });
        }
        return { manifest, page };
      });

    const remove = (id: ArtifactSnapshotId) =>
      writes.withPermits(1)(
        Effect.gen(function* () {
          const folder = yield* Effect.fromOption(folderOf(id)).pipe(Effect.mapError(notFound));
          if (!(yield* fs.exists(folder).pipe(Effect.orElseSucceed(() => false)))) {
            return yield* notFound();
          }
          const deleting = path.join(root, `${DELETING_PREFIX}${id}`);
          yield* fs
            .rename(folder, deleting)
            .pipe(Effect.mapError(() => failed("The snapshot could not be deleted.")));
          // Gone from the list once renamed; a removal cut short is swept at the next start.
          yield* fs
            .remove(deleting, { recursive: true, force: true })
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("artifactSnapshots.remove.failed", { cause }),
              ),
            );
        }),
      );

    return SnapshotStore.of({ put, list, read, remove });
  });

export const layer = Layer.effect(SnapshotStore, make(ARTIFACT_SNAPSHOT_LIMITS));
