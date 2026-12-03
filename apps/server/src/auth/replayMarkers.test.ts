import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as DpopReplayStore from "./DpopReplayStore.ts";
import { pruneExpiredReplayMarkers, REPLAY_MARKER_MAX_AGE } from "./replayMarkers.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";

// Every secret name the server stores today. The last three stand for names
// built from an id at runtime.
const REAL_SECRET_NAMES = [
  "server-signing-key",
  "asset-access-signing-key",
  "cloud-cli-oauth-token",
  "cloud-cli-desired-link",
  "cloud-link-ed25519-key-pair",
  "cloud-link-ed25519-private-key",
  "cloud-link-ed25519-public-key",
  "cloud-mint-ed25519-public-key",
  "cloud-endpoint-runtime-config",
  "cloud-endpoint-confirmed-origin",
  "cloud-linked-user-id",
  "cloud-relay-url",
  "cloud-relay-issuer",
  "cloud-relay-environment-credential",
  "cloud-publish-agent-activity",
  "provider-env-Y29kZXg-T1BFTkFJX0FQSV9LRVk",
  "provider-auth-0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
  "usage-limit-source-aHVi",
];

it.layer(NodeServices.layer)("replayMarkers", (it) => {
  it.effect("prunes only replay markers older than the max age", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const { secretsDir } = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const now = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
      const setAge = (fileName: string, age: Duration.Duration) => {
        const mtime = DateTime.toDateUtc(DateTime.subtractDuration(now, age));
        return fileSystem.utimes(path.join(secretsDir, fileName), mtime, mtime);
      };
      const writeAged = (name: string, age: Duration.Duration) =>
        secretStore
          .create(name, Uint8Array.from([1]))
          .pipe(Effect.andThen(setAge(`${name}.bin`, age)));

      const justExpired = Duration.sum(REPLAY_MARKER_MAX_AGE, Duration.seconds(1));
      const expiredMarkers = [
        "dpop-proof-old",
        "cloud-mint-jti-old",
        "cloud-mint-nonce-old",
        "cloud-health-jti-old",
        "cloud-health-nonce-old",
      ];
      for (const name of expiredMarkers) yield* writeAged(name, justExpired);
      yield* writeAged("dpop-proof-at-max-age", REPLAY_MARKER_MAX_AGE);
      for (const name of REAL_SECRET_NAMES) yield* writeAged(name, Duration.days(30));
      const pendingSetFile = "dpop-proof-pending.bin.0000.tmp";
      yield* fileSystem.writeFile(path.join(secretsDir, pendingSetFile), Uint8Array.from([1]));
      yield* setAge(pendingSetFile, Duration.days(30));
      yield* TestClock.setTime(DateTime.toEpochMillis(now));

      yield* pruneExpiredReplayMarkers();

      const remaining = yield* fileSystem.readDirectory(secretsDir);
      assert.deepStrictEqual(
        remaining.toSorted(),
        [
          ...REAL_SECRET_NAMES.map((name) => `${name}.bin`),
          "dpop-proof-at-max-age.bin",
          pendingSetFile,
        ].toSorted(),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(ServerSecretStore.layer, DpopReplayStore.layer).pipe(
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "studio-replay-markers-test-" }),
          ),
        ),
      ),
    ),
  );

  it.effect("drains legacy markers in bounded batches and prunes expired SQLite rows", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const dpopReplayStore = yield* DpopReplayStore.DpopReplayStore;
      const { secretsDir } = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const start = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
      yield* TestClock.setTime(DateTime.toEpochMillis(start));

      // Record one short-lived and one long-lived SQLite DPoP replay row.
      yield* dpopReplayStore.record("sqlite-expired", { ttl: Duration.minutes(5) });
      yield* dpopReplayStore.record("sqlite-live", { ttl: Duration.minutes(30) });

      // Advance clock past the short-lived SQLite row's TTL.
      const sweepTime = DateTime.addDuration(start, Duration.minutes(10));
      yield* TestClock.setTime(DateTime.toEpochMillis(sweepTime));

      const expiredMtime = DateTime.toDateUtc(
        DateTime.subtractDuration(
          sweepTime,
          Duration.sum(REPLAY_MARKER_MAX_AGE, Duration.seconds(5)),
        ),
      );
      for (let i = 0; i < 7; i++) {
        const name = `dpop-proof-legacy-${i}`;
        yield* secretStore.create(name, Uint8Array.from([1]));
        yield* fileSystem.utimes(path.join(secretsDir, `${name}.bin`), expiredMtime, expiredMtime);
      }
      yield* secretStore.create("server-signing-key", Uint8Array.from([9]));

      // First bounded sweep stops at maxRemovals=3 and reports hasMore=true.
      const first = yield* pruneExpiredReplayMarkers({ batchSize: 2, maxRemovals: 3 });
      assert.strictEqual(first.removed, 3);
      assert.strictEqual(first.hasMore, true);
      assert.strictEqual(first.sqliteRemoved, 1);
      assert.strictEqual(yield* dpopReplayStore.has("sqlite-expired"), false);
      assert.strictEqual(yield* dpopReplayStore.has("sqlite-live"), true);

      // Subsequent sweeps drain the remaining 4 legacy files and report hasMore=false.
      const second = yield* pruneExpiredReplayMarkers({ batchSize: 2, maxRemovals: 10 });
      assert.strictEqual(second.removed, 4);
      assert.strictEqual(second.hasMore, false);
      assert.strictEqual(second.sqliteRemoved, 0);

      const remaining = yield* fileSystem.readDirectory(secretsDir);
      assert.isTrue(remaining.includes("server-signing-key.bin"));
      assert.isFalse(remaining.some((name) => name.startsWith("dpop-proof-legacy-")));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(ServerSecretStore.layer, DpopReplayStore.layer).pipe(
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "studio-replay-markers-batch-" }),
          ),
        ),
      ),
    ),
  );
});
