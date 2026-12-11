/**
 * What the storage sweep records between runs (`storage-cleanup.json`) and
 * how often its hourly passes may run. Moved out of storageCleanup.ts unchanged.
 *
 * @module storageCleanupState
 */
import * as Schema from "effect/Schema";

import { ORPHAN_SWEEP_INTERVAL_MS } from "./orphanWorktrees.ts";

/**
 * `storage-cleanup.json` in the state folder: when the orphan-worktree sweep
 * last ran, so a restart does not run it again within the hour.
 */
export const STORAGE_CLEANUP_STATE_FILE = "storage-cleanup.json";
/** A recorded sweep further ahead than this is a clock that moved back: sweep anyway. */
const ORPHAN_SWEEP_FUTURE_SKEW_MS = 60_000;

const StorageCleanupState = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  /** When the orphan-worktree sweep last started. */
  orphanSweepAt: Schema.String,
});
export const decodeStorageCleanupState = Schema.decodeUnknownOption(
  Schema.fromJsonString(StorageCleanupState),
);
export const encodeStorageCleanupState = Schema.encodeSync(
  Schema.fromJsonString(StorageCleanupState),
);

/** The merged-clone sweep runs at most this often. */
export const MERGED_CLONE_SWEEP_INTERVAL_MS = 3_600_000;

/** Whether the orphan sweep may run at `now`, given when it last started (null: never). */
export function orphanSweepDue(lastSweepAt: number | null, now: number): boolean {
  if (lastSweepAt === null || !Number.isFinite(lastSweepAt)) return true;
  if (lastSweepAt > now + ORPHAN_SWEEP_FUTURE_SKEW_MS) return true;
  return now - lastSweepAt >= ORPHAN_SWEEP_INTERVAL_MS;
}
