import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as SnapshotStore from "./SnapshotStore.ts";

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "snapshot-store-test-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const page = (text: string) => new TextEncoder().encode(text);

const snapshot: SnapshotStore.NewSnapshot = {
  kind: "page",
  title: "Report",
  source: {},
  origin: "own",
  networkReferences: 0,
  homePathsReplaced: 0,
};

/** A store over a fresh state folder, with its config to look inside. */
const withStore = <A, E>(
  limits: SnapshotStore.SnapshotStoreLimits,
  body: (
    store: SnapshotStore.SnapshotStore["Service"],
    root: string,
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig>,
) =>
  Effect.gen(function* () {
    const store = yield* SnapshotStore.make(limits);
    return yield* body(store, (yield* ServerConfig.ServerConfig).artifactSnapshotsDir);
  }).pipe(Effect.scoped, Effect.provide(layerConfig));

const roomy = { maxSnapshots: 10, maxTotalBytes: 1024 * 1024 };

describe("SnapshotStore", () => {
  it.effect("keeps a page whole under its id, reads it back, and deletes it", () =>
    withStore(roomy, (store, root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const kept = yield* store.put(snapshot, page("<h1>Report</h1>"));

        expect(yield* fs.readDirectory(root)).toEqual([kept.id]);
        expect(yield* fs.readFileString(path.join(root, kept.id, "page.html"))).toBe(
          "<h1>Report</h1>",
        );
        expect((yield* store.list).map((manifest) => manifest.id)).toEqual([kept.id]);
        expect((yield* store.read(kept.id)).manifest).toEqual(kept);

        yield* store.remove(kept.id);
        expect(yield* fs.readDirectory(root)).toEqual([]);
        expect((yield* store.read(kept.id).pipe(Effect.flip)).code).toBe("not_found");
      }),
    ),
  );

  it.effect("refuses a page that changed on disk after it was kept", () =>
    withStore(roomy, (store, root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const kept = yield* store.put(snapshot, page("<p>signed off</p>"));
        yield* fs.writeFileString(path.join(root, kept.id, "page.html"), "<p>swapped</p>");

        expect((yield* store.read(kept.id).pipe(Effect.flip)).code).toBe("integrity");
      }),
    ),
  );

  it.effect.each([
    { name: "count", limits: { maxSnapshots: 2, maxTotalBytes: 1024 }, sizes: [4, 4, 4] },
    { name: "bytes", limits: { maxSnapshots: 10, maxTotalBytes: 10 }, sizes: [6, 4, 1] },
  ])("refuses a snapshot past the $name quota and keeps the ones before it", ({ limits, sizes }) =>
    withStore(limits, (store) =>
      Effect.gen(function* () {
        const [first, second, third] = sizes as [number, number, number];
        yield* store.put(snapshot, new Uint8Array(first));
        yield* store.put(snapshot, new Uint8Array(second));
        const refused = yield* store.put(snapshot, new Uint8Array(third)).pipe(Effect.flip);

        expect(refused.code).toBe("quota");
        expect(yield* store.list).toHaveLength(2);
      }),
    ),
  );

  it.effect("sweeps staging and half-deleted folders at start and lists only whole snapshots", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = (yield* ServerConfig.ServerConfig).artifactSnapshotsDir;
      const first = yield* SnapshotStore.make(roomy);
      const kept = yield* first.put(snapshot, page("<p>kept</p>"));
      const staging = path.join(root, ".staging-0123456789abcdef0123456789abcdef");
      const deleting = path.join(root, ".deleting-fedcba9876543210fedcba9876543210");
      const noManifest = path.join(root, "00000000000000000000000000000000");
      for (const folder of [staging, deleting, noManifest]) {
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, "page.html"), "<p>left over</p>");
      }

      const restarted = yield* SnapshotStore.make(roomy);

      expect(yield* fs.exists(staging)).toBe(false);
      expect(yield* fs.exists(deleting)).toBe(false);
      expect((yield* restarted.list).map((manifest) => manifest.id)).toEqual([kept.id]);
    }).pipe(Effect.scoped, Effect.provide(layerConfig)),
  );
});
