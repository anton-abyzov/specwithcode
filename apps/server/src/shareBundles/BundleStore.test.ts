// @effect-diagnostics nodeBuiltinImport:off -- the store's folders are inspected and damaged with node:fs.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  ProjectId,
  ShareBundleError,
  type ShareBundleEntry,
  type ShareBundleId,
  type ShareBundleLocalRecord,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as BundleStore from "./BundleStore.ts";

const isBundleError = Schema.is(ShareBundleError);

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "bundle-store-test-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const LOCAL: ShareBundleLocalRecord = {
  origin: "own",
  source: {
    projectId: ProjectId.make("project-1"),
    items: [{ kind: "path", relativePath: "course" }],
    choices: { addBack: [], remove: [], includeFlagged: [] },
  },
  exclusions: {},
  scan: { checked: 0, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 },
  findings: {},
};

const sha256Of = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

/** A store over a fresh state folder, and that folder to look inside. */
const withStore = <A, E>(
  limits: BundleStore.BundleStoreLimits,
  body: (
    store: BundleStore.BundleStore["Service"],
    root: string,
  ) => Effect.Effect<A, E, ServerConfig.ServerConfig>,
) =>
  Effect.gen(function* () {
    const store = yield* BundleStore.make(limits);
    return yield* body(store, (yield* ServerConfig.ServerConfig).shareBundlesDir);
  }).pipe(Effect.provide(layerConfig));

const roomy = { maxBundles: 10, maxStoreBytes: 1024 * 1024 };

/** Streams `files` through the writer in two writes each, as a read loop does. */
const draftOf =
  (files: Record<string, string>, change: Partial<BundleStore.BundleDraft> = {}) =>
  (writer: BundleStore.BundleWriter) =>
    Effect.tryPromise({
      try: async (): Promise<BundleStore.BundleDraft> => {
        const entries: Array<ShareBundleEntry> = [];
        for (const [path, text] of Object.entries(files)) {
          const bytes = new TextEncoder().encode(text);
          const blob = await writer.openBlob();
          const half = Math.floor(bytes.byteLength / 2);
          await blob.write(bytes.subarray(0, half));
          await blob.write(bytes.subarray(half));
          entries.push({ path, ...(await blob.commit()), type: "text", role: "original" });
        }
        return { title: "Course", entries, local: LOCAL, ...change };
      },
      catch: (cause) => {
        if (isBundleError(cause)) return cause;
        throw cause;
      },
    });

const blobsOn = (root: string) =>
  NodeFS.readdirSync(NodePath.join(root, "blobs"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .toSorted();

describe("BundleStore (1930 AC-04)", () => {
  it.effect(
    "keeps each file once under its SHA-256 with its CRC-32, and two separate records",
    () =>
      withStore(roomy, (store, root) =>
        Effect.gen(function* () {
          const kept = yield* store.put(
            draftOf({
              "index.html": "<h1>Course</h1>",
              "copy/index.html": "<h1>Course</h1>",
              "a.txt": "abc",
            }),
          );
          const { manifest } = kept;

          expect(manifest.entries.map((entry) => entry.path)).toEqual([
            "a.txt",
            "copy/index.html",
            "index.html",
          ]);
          const a = manifest.entries[0]!;
          expect(a).toEqual({
            path: "a.txt",
            size: 3,
            sha256: sha256Of("abc"),
            // The CRC-32 of "abc".
            crc32: "352441c2",
            type: "text",
            role: "original",
          });
          // Two entries with the same bytes are one stored file.
          expect(blobsOn(root)).toEqual([sha256Of("<h1>Course</h1>"), sha256Of("abc")].toSorted());
          expect(NodeFS.readFileSync(store.blobPath(a.sha256)!, "utf8")).toBe("abc");
          expect(manifest.rootHash).toBe(BundleStore.shareBundleRootHash(manifest.entries));

          const folder = NodePath.join(root, "bundles", manifest.id);
          // No unsigned persi-share.json: that file arrives with signing.
          expect(NodeFS.readdirSync(folder).toSorted()).toEqual(["local.json", "manifest.json"]);
          const portable = NodeFS.readFileSync(NodePath.join(folder, "manifest.json"), "utf8");
          // The portable manifest says nothing about where the files came from.
          expect(portable).not.toContain("project-1");
          expect(Object.keys(JSON.parse(portable)).sort()).toEqual([
            "createdAt",
            "entries",
            "id",
            "rootHash",
            "title",
            "version",
          ]);
          expect(JSON.parse(portable)).toEqual(manifest);
          expect(
            JSON.parse(NodeFS.readFileSync(NodePath.join(folder, "local.json"), "utf8")),
          ).toEqual(LOCAL);

          expect(yield* store.get(manifest.id)).toEqual(kept);
          expect((yield* store.list).map((bundle) => bundle.id)).toEqual([manifest.id]);
        }),
      ),
  );

  it("pins the root hash input, which zip, import and links compare", () => {
    const entries: Array<ShareBundleEntry> = [
      {
        path: "b.txt",
        size: 1,
        sha256: "b".repeat(64),
        crc32: "0000000b",
        type: "text",
        role: "original",
      },
      {
        path: "a/index.html",
        size: 2,
        sha256: "a".repeat(64),
        crc32: "0000000a",
        type: "page",
        role: "index",
      },
    ];
    const expected = sha256Of(
      "persi-share-root-v1\n" +
        `["a/index.html",2,"${"a".repeat(64)}","0000000a","page","index"]\n` +
        `["b.txt",1,"${"b".repeat(64)}","0000000b","text","original"]\n`,
    );
    expect(BundleStore.shareBundleRootHash(entries)).toBe(expected);
    expect(BundleStore.shareBundleRootHash(entries.toReversed())).toBe(expected);
  });

  it.effect("stores the signed manifest only with bytes a signer made", () =>
    withStore(roomy, (store, root) =>
      Effect.gen(function* () {
        const { manifest } = yield* store.put(
          draftOf(
            { "a.txt": "abc" },
            { sign: async (finished) => new TextEncoder().encode(`signed:${finished.rootHash}`) },
          ),
        );
        expect(
          NodeFS.readFileSync(
            NodePath.join(root, "bundles", manifest.id, "persi-share.json"),
            "utf8",
          ),
        ).toBe(`signed:${manifest.rootHash}`);
      }),
    ),
  );

  it.effect("refuses beyond its bundle count and its bytes, and leaves nothing behind", () =>
    withStore({ maxBundles: 2, maxStoreBytes: 10 }, (store, root) =>
      Effect.gen(function* () {
        const first = yield* store.put(draftOf({ "a.txt": "12345" }));
        // The same bytes again cost nothing; four more fit.
        yield* store.put(draftOf({ "a.txt": "12345", "b.txt": "6789" }));
        expect((yield* store.put(draftOf({ "c.txt": "x" })).pipe(Effect.flip)).code).toBe("quota");

        yield* store.remove(first.manifest.id);
        // Room for one more bundle, and one byte: four new bytes exceed the quota.
        const full = yield* store.put(draftOf({ "c.txt": "abcd" })).pipe(Effect.flip);
        expect(full).toMatchObject({ _tag: "ShareBundleError", code: "quota" });
        expect(blobsOn(root)).toEqual([sha256Of("12345"), sha256Of("6789")].toSorted());
        expect(NodeFS.readdirSync(NodePath.join(root, "bundles"))).toHaveLength(1);
        expect(
          NodeFS.readdirSync(NodePath.join(root, "blobs")).filter((name) => name.startsWith(".")),
        ).toEqual([]);

        yield* store.put(draftOf({ "c.txt": "z", "duplicate.txt": "12345" }));
        expect(yield* store.list).toHaveLength(2);
      }),
    ),
  );

  it.effect(
    "refuses entries some disks read as one, and an entry whose bytes it never stored",
    () =>
      withStore(roomy, (store, root) =>
        Effect.gen(function* () {
          const folded = yield* store
            .put(draftOf({ "Readme.md": "one", "README.md": "two" }))
            .pipe(Effect.flip);
          expect(folded.code).toBe("path_conflict");
          const nested = yield* store
            .put(draftOf({ "a/b": "one", "a/b/c": "two" }))
            .pipe(Effect.flip);
          expect(nested.code).toBe("path_conflict");
          const unsafe = yield* store.put(draftOf({ "../escape.txt": "one" })).pipe(Effect.flip);
          expect(unsafe.code).toBe("path_conflict");

          const invented = yield* store
            .put(() =>
              Effect.succeed({
                title: "Course",
                entries: [
                  {
                    path: "a.txt",
                    size: 3,
                    sha256: sha256Of("abc"),
                    crc32: "352441c2",
                    type: "text",
                    role: "original",
                  },
                ],
                local: LOCAL,
              } satisfies BundleStore.BundleDraft),
            )
            .pipe(Effect.flip);
          expect(invented.code).toBe("integrity");

          expect(yield* store.list).toEqual([]);
          expect(blobsOn(root)).toEqual([]);
        }),
      ),
  );

  it.effect("takes back a bundle whose maker fails part-way", () =>
    withStore(roomy, (store, root) =>
      Effect.gen(function* () {
        yield* store.put(draftOf({ "kept.txt": "kept" }));
        const failure = yield* store
          .put((writer) =>
            Effect.promise(async () => {
              const blob = await writer.openBlob();
              await blob.write(new TextEncoder().encode("half"));
              await blob.commit();
              // The same bytes as a kept bundle's file: a failure must not remove that file.
              const shared = await writer.openBlob();
              await shared.write(new TextEncoder().encode("kept"));
              await shared.commit();
              const open = await writer.openBlob();
              await open.write(new TextEncoder().encode("never committed"));
              await open.discard();
            }).pipe(Effect.andThen(Effect.fail("stopped" as const))),
          )
          .pipe(Effect.flip);
        expect(failure).toBe("stopped");
        expect(blobsOn(root)).toEqual([sha256Of("kept")]);
        expect(yield* store.list).toHaveLength(1);
      }),
    ),
  );

  it.effect("deletes a bundle and the files only it named", () =>
    withStore(roomy, (store, root) =>
      Effect.gen(function* () {
        const first = yield* store.put(draftOf({ "shared.txt": "shared", "one.txt": "one" }));
        const second = yield* store.put(draftOf({ "shared.txt": "shared", "two.txt": "two" }));

        yield* store.remove(first.manifest.id);
        expect(blobsOn(root)).toEqual([sha256Of("shared"), sha256Of("two")].toSorted());
        expect((yield* store.get(first.manifest.id).pipe(Effect.flip)).code).toBe("not_found");
        expect((yield* store.remove(first.manifest.id).pipe(Effect.flip)).code).toBe("not_found");
        expect((yield* store.get(second.manifest.id)).manifest.id).toBe(second.manifest.id);
        expect((yield* store.get("../../etc" as ShareBundleId).pipe(Effect.flip)).code).toBe(
          "not_found",
        );
        expect(store.blobPath("../../etc/passwd")).toBeNull();
      }),
    ),
  );

  it.effect(
    "counts damaged folders and retained blobs until the last damaged bundle is deleted",
    () =>
      Effect.gen(function* () {
        const root = (yield* ServerConfig.ServerConfig).shareBundlesDir;
        const initial = yield* BundleStore.make(roomy);
        const first = yield* initial.put(draftOf({ "a.txt": "a" }));
        const second = yield* initial.put(draftOf({ "b.txt": "b" }));
        for (const { manifest } of [first, second]) {
          const folder = NodePath.join(root, "bundles", manifest.id);
          for (const name of ["manifest.json", "local.json"])
            NodeFS.writeFileSync(NodePath.join(folder, name), "{");
        }
        // Four bytes of records and two distinct blob bytes leave one byte.
        const store = yield* BundleStore.make({ maxStoreBytes: 7, maxBundles: 3 });
        expect((yield* store.put(draftOf({ large: "ab" })).pipe(Effect.flip)).code).toBe("quota");
        yield* store.put(draftOf({ new: "c" }));
        expect((yield* store.put(draftOf({ same: "c" })).pipe(Effect.flip)).code).toBe("quota");
        yield* store.remove(first.manifest.id);
        expect(blobsOn(root)).toHaveLength(3);
        yield* store.remove(second.manifest.id);
        expect(blobsOn(root)).toEqual([sha256Of("c")]);
      }).pipe(Effect.provide(layerConfig)),
  );

  it.effect(
    "sweeps leftovers and unreferenced files at start, and keeps every file while a bundle is unreadable",
    () =>
      Effect.gen(function* () {
        const root = (yield* ServerConfig.ServerConfig).shareBundlesDir;
        const first = yield* BundleStore.make(roomy);
        const kept = yield* first.put(draftOf({ "a.txt": "abc" }));
        const other = yield* first.put(draftOf({ "b.txt": "other" }));

        const orphan = NodePath.join(root, "blobs", "ff", "f".repeat(64));
        NodeFS.mkdirSync(NodePath.dirname(orphan), { recursive: true });
        NodeFS.writeFileSync(orphan, "left by a freeze that was cut short");
        NodeFS.mkdirSync(NodePath.join(root, "blobs", ".staging-0123"));
        NodeFS.writeFileSync(NodePath.join(root, "blobs", ".staging-0123", "1"), "half a file");
        NodeFS.mkdirSync(NodePath.join(root, "bundles", ".staging-0123"));
        NodeFS.mkdirSync(NodePath.join(root, "bundles", ".deleting-4567"));

        // A bundle whose manifest cannot be read: nothing is known about which files it names.
        const manifestFile = NodePath.join(root, "bundles", other.manifest.id, "manifest.json");
        const manifestText = NodeFS.readFileSync(manifestFile, "utf8");
        NodeFS.writeFileSync(manifestFile, "{ not json");
        yield* BundleStore.make(roomy);
        expect(NodeFS.existsSync(orphan)).toBe(true);
        expect(blobsOn(root)).toContain(sha256Of("other"));
        expect(NodeFS.readdirSync(NodePath.join(root, "bundles")).toSorted()).toEqual(
          [kept.manifest.id, other.manifest.id].toSorted(),
        );

        NodeFS.writeFileSync(manifestFile, manifestText);
        const second = yield* BundleStore.make(roomy);
        expect(blobsOn(root)).toEqual([sha256Of("abc"), sha256Of("other")].toSorted());
        expect(
          NodeFS.readdirSync(NodePath.join(root, "blobs")).filter((name) => name.startsWith(".")),
        ).toEqual([]);
        expect((yield* second.list).map((bundle) => bundle.id).toSorted()).toEqual(
          [kept.manifest.id, other.manifest.id].toSorted(),
        );
      }).pipe(Effect.provide(layerConfig)),
  );
});
