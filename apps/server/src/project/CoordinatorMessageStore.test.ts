import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CoordinatorMessageId,
  EnvironmentId,
  NonNegativeInt,
  ProjectId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { stringifyJson } from "../json.ts";
import * as CoordinatorMessageStore from "./CoordinatorMessageStore.ts";

function makeRecord(
  externalId: string,
  subject: string,
): CoordinatorMessageStore.CoordinatorMessageRecord {
  const now = 1_700_000_000_000;
  return {
    id: CoordinatorMessageStore.coordinatorMessageRowId({
      peerEnvironmentId: "env-peer",
      direction: "incoming",
      projectId: "proj-1",
      externalId,
    }),
    externalId: CoordinatorMessageId.make(externalId),
    direction: "incoming",
    peerEnvironmentId: EnvironmentId.make("env-peer"),
    projectId: ProjectId.make("proj-1"),
    logicalProjectId: "logical-proj-1",
    clientRequestIds: [`req-${externalId}`],
    kind: "finding",
    subject,
    text: `Body for ${subject}`,
    refs: [],
    dedupeKey: `dedupe-${externalId}`,
    count: NonNegativeInt.make(1),
    state: "delivered",
    receivedAt: now,
    updatedAt: now,
  };
}

describe("CoordinatorMessageStore", () => {
  it.effect(
    "serves repeated all() reads from stat-validated cache and invalidates on write or external change",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const baseFs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const baseDir = yield* baseFs.makeTempDirectoryScoped({ prefix: "coord-msg-store-" });
          const serverConfigLayer = ServerConfig.ServerConfig.layerTest(baseDir, baseDir);
          const config = yield* ServerConfig.ServerConfig.pipe(Effect.provide(serverConfigLayer));
          const storeFile = path.join(config.stateDir, "coordinator-messages.json");
          let readOpens = 0;

          const countingFs = FileSystem.make({
            ...baseFs,
            open: (target, options) => {
              if (target === storeFile && (!options || options.flag === "r")) {
                readOpens += 1;
              }
              return baseFs.open(target, options);
            },
          });

          const layer = CoordinatorMessageStore.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                NodeServices.layer,
                NodeCrypto.layer,
                serverConfigLayer.pipe(Layer.provide(NodeServices.layer)),
              ).pipe(Layer.merge(Layer.succeed(FileSystem.FileSystem, countingFs))),
            ),
          );

          yield* Effect.gen(function* () {
            const store = yield* CoordinatorMessageStore.CoordinatorMessageStore;
            const now = 1_700_000_000_000;

            // Missing file returns empty without opening the file.
            assert.deepStrictEqual(yield* store.all, []);
            assert.deepStrictEqual(yield* store.all, []);
            assert.equal(readOpens, 0);

            // Writing populates the cache so subsequent reads do not reopen the file.
            const first = makeRecord("msg-00001", "First");
            yield* store.update(now, (records) => ({
              records: [...records, first],
              result: undefined,
            }));
            assert.equal(readOpens, 0);

            const loaded1 = yield* store.all;
            const loaded2 = yield* store.all;
            assert.equal(loaded1.length, 1);
            assert.equal(loaded1[0]!.subject, "First");
            assert.deepStrictEqual(loaded2, loaded1);
            assert.equal(readOpens, 0);

            // An external atomic replacement changes stat/inode and reloads once, then caches again.
            const second = makeRecord("msg-00002", "External update");
            const tempPath = `${storeFile}.ext.tmp`;
            yield* baseFs.writeFileString(
              tempPath,
              stringifyJson({ version: 1, messages: [first, second] }),
            );
            yield* baseFs.rename(tempPath, storeFile);

            const afterExternal1 = yield* store.all;
            const afterExternal2 = yield* store.all;
            assert.equal(afterExternal1.length, 2);
            assert.equal(afterExternal1[1]!.subject, "External update");
            assert.deepStrictEqual(afterExternal2, afterExternal1);
            assert.equal(readOpens, 1);

            // Removing the file externally resets to empty.
            yield* baseFs.remove(storeFile);
            assert.deepStrictEqual(yield* store.all, []);
            assert.equal(readOpens, 1);
          }).pipe(Effect.provide(layer));
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});
