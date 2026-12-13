// @effect-diagnostics nodeBuiltinImport:off -- streaming opendir avoids loading hundreds of thousands of legacy marker names into memory.
import * as NodeFSP from "node:fs/promises";

import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { CLOUD_REPLAY_MARKER_PREFIXES } from "../cloud/CloudLink.ts";
import { CLIENT_KEY_REVOCATION_REPLAY_MARKER_PREFIXES } from "../cloud/ConnectPhoneRevocation.ts";
import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as DpopReplayStore from "./DpopReplayStore.ts";
import { DPOP_REPLAY_MARKER_PREFIX } from "./dpop.ts";

class ReplayMarkerScanError extends Data.TaggedError("ReplayMarkerScanError")<{
  readonly operation: "opendir" | "read";
  readonly cause: unknown;
}> {
  get code(): string | undefined {
    return (this.cause as NodeJS.ErrnoException | undefined)?.code;
  }
}

const REPLAY_MARKER_PREFIXES = [
  DPOP_REPLAY_MARKER_PREFIX,
  ...CLOUD_REPLAY_MARKER_PREFIXES,
  ...CLIENT_KEY_REVOCATION_REPLAY_MARKER_PREFIXES,
];

const DEFAULT_LEGACY_BATCH_SIZE = 250;
const LEGACY_BATCH_CONCURRENCY = 4;
const ENTRY_SCAN_YIELD_INTERVAL = 1_000;
const LAYER_LEGACY_BATCH_SIZE = 250;
const LAYER_LEGACY_BATCH_YIELD = Duration.millis(10);
const LAYER_MAX_REMOVALS_PER_SWEEP = 5_000;
const LEGACY_BACKLOG_INTERVAL = Duration.seconds(10);
const STEADY_STATE_INTERVAL = Duration.minutes(15);

/**
 * How long a file-based replay marker stays on disk. A marker only matters
 * while its proof can pass the time check (about 5 minutes for DPoP, 7 for
 * cloud proofs). After that, the time check rejects a replay by itself. The
 * sweep and the time check both use the wall clock, so a pruned marker can let
 * a replay through only if the clock moves back by almost a day, or if the
 * filesystem stamps mtimes almost a day behind.
 */
export const REPLAY_MARKER_MAX_AGE = Duration.days(1);

export interface PruneReplayMarkersOptions {
  readonly batchSize?: number;
  readonly batchYield?: Duration.Duration;
  readonly maxRemovals?: number;
}

export interface PruneReplayMarkersResult {
  readonly matched: number;
  readonly removed: number;
  readonly failed: number;
  readonly hasMore: boolean;
  readonly sqliteRemoved: number;
}

const isReplayMarkerFileName = (name: string): boolean =>
  name.endsWith(".bin") && REPLAY_MARKER_PREFIXES.some((prefix) => name.startsWith(prefix));

/**
 * Prunes expired SQLite DPoP replay markers and deletes file-based replay
 * markers (including legacy `dpop-proof-*.bin` files) whose mtime is older
 * than `REPLAY_MARKER_MAX_AGE`. Scans `secretsDir` via streaming `opendir` in
 * bounded, yielding batches so large legacy backlogs never stall the event
 * loop. Other secrets and `*.bin.<uuid>.tmp` files are never touched.
 */
export const pruneExpiredReplayMarkers = Effect.fn("replayMarkers.pruneExpired")(function* (
  options?: PruneReplayMarkersOptions,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { secretsDir } = yield* ServerConfig.ServerConfig;
  const dpopReplayStore = yield* DpopReplayStore.DpopReplayStore;
  const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_LEGACY_BATCH_SIZE));
  const batchYield = options?.batchYield ?? Duration.zero;
  const batchYieldMs = Duration.toMillis(batchYield);
  const maxRemovals =
    options?.maxRemovals === undefined ? undefined : Math.max(1, Math.floor(options.maxRemovals));

  const sqliteRemoved = yield* dpopReplayStore
    .pruneExpired()
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Failed to prune expired SQLite DPoP replay markers", { cause }).pipe(
          Effect.as(0),
        ),
      ),
    );

  const cutoff = (yield* Clock.currentTimeMillis) - Duration.toMillis(REPLAY_MARKER_MAX_AGE);
  let matched = 0;
  let removed = 0;
  let failed = 0;
  let hasMore = false;
  let firstFailure: unknown = undefined;

  const pruneBatch = (batch: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const [outcomes, failures] = yield* Effect.partition(
        batch,
        (name) => {
          const markerPath = path.join(secretsDir, name);
          return fileSystem.stat(markerPath).pipe(
            Effect.flatMap((info) =>
              Option.exists(info.mtime, (mtime) => mtime.getTime() < cutoff)
                ? fileSystem.remove(markerPath).pipe(Effect.as(true))
                : Effect.succeed(false),
            ),
            Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
          );
        },
        { concurrency: LEGACY_BATCH_CONCURRENCY },
      );
      matched += batch.length;
      for (const didRemove of outcomes) {
        if (didRemove) removed += 1;
      }
      if (failures.length > 0) {
        if (firstFailure === undefined) firstFailure = failures[0];
        failed += failures.length;
      }
    });

  const yieldBetweenBatches =
    batchYieldMs > 0
      ? Effect.yieldNow.pipe(Effect.andThen(Effect.sleep(batchYield)))
      : Effect.yieldNow;

  const openDir = Effect.tryPromise({
    try: () => NodeFSP.opendir(secretsDir, { bufferSize: Math.min(batchSize, 256) }),
    catch: (cause) => new ReplayMarkerScanError({ operation: "opendir", cause }),
  });

  yield* Effect.acquireUseRelease(
    openDir,
    (dir) =>
      Effect.gen(function* () {
        const batch: Array<string> = [];
        let scannedSinceYield = 0;
        while (true) {
          const entry = yield* Effect.tryPromise({
            try: () => dir.read(),
            catch: (cause) => new ReplayMarkerScanError({ operation: "read", cause }),
          });
          if (entry === null) {
            if (batch.length > 0) {
              yield* pruneBatch(batch);
              batch.length = 0;
            }
            break;
          }
          scannedSinceYield += 1;
          if (isReplayMarkerFileName(entry.name)) {
            batch.push(entry.name);
            const currentLimit =
              maxRemovals === undefined
                ? batchSize
                : Math.min(batchSize, Math.max(1, maxRemovals - removed));
            if (batch.length >= currentLimit) {
              yield* pruneBatch(batch);
              batch.length = 0;
              scannedSinceYield = 0;
              if (maxRemovals !== undefined && removed >= maxRemovals) {
                hasMore = true;
                break;
              }
              yield* yieldBetweenBatches;
            }
          } else if (scannedSinceYield >= ENTRY_SCAN_YIELD_INTERVAL) {
            scannedSinceYield = 0;
            yield* Effect.yieldNow;
          }
        }
      }),
    (dir) => Effect.promise(() => dir.close().catch(() => undefined)),
  ).pipe(
    Effect.catchIf(
      (error) => error.code === "ENOENT",
      () => Effect.void,
    ),
  );

  yield* Effect.annotateCurrentSpan({
    "replay_markers.matched": matched,
    "replay_markers.removed": removed,
    "replay_markers.failed": failed,
    "replay_markers.has_more": hasMore,
    "replay_markers.sqlite_removed": sqliteRemoved,
  });
  if (failed > 0) {
    yield* Effect.logWarning("Failed to prune some replay markers", {
      failed,
      cause: firstFailure,
    });
  }
  return {
    matched,
    removed,
    failed,
    hasMore,
    sqliteRemoved,
  } satisfies PruneReplayMarkersResult;
});

/**
 * Prunes expired SQLite DPoP replay rows and legacy file-based replay markers
 * after server activation, draining large legacy backlogs every 10 seconds in
 * bounded batches and settling to every 15 minutes once caught up.
 */
export const layer = Layer.effectDiscard(
  forkParked(
    Effect.forever(
      pruneExpiredReplayMarkers({
        batchSize: LAYER_LEGACY_BATCH_SIZE,
        batchYield: LAYER_LEGACY_BATCH_YIELD,
        maxRemovals: LAYER_MAX_REMOVALS_PER_SWEEP,
      }).pipe(
        Effect.map((summary) => summary.hasMore),
        Effect.catch((cause) =>
          Effect.logWarning("Failed to prune expired replay markers", { cause }).pipe(
            Effect.as(false),
          ),
        ),
        Effect.flatMap((hasMore) =>
          Effect.sleep(hasMore ? LEGACY_BACKLOG_INTERVAL : STEADY_STATE_INTERVAL),
        ),
      ),
    ),
  ),
);
