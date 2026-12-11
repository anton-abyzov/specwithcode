import * as Schema from "effect/Schema";

/**
 * Settings > Machines > Storage's Reclaim view (increment 1767): per kind of data the app
 * keeps, what it holds, what the server would remove now without asking, and
 * the folders it keeps for a person to decide on. The server decides what is
 * safe each time; a client only names a category, or one offered folder.
 */
export const StorageReclaimCategoryKey = Schema.Literals([
  /** Chat worktree folders. */
  "worktrees",
  /** Dependency installs (`node_modules`) in kept chat worktrees. */
  "dependencies",
  /** Pre-update database copies (`backups/pre-*`). */
  "backups",
  /** Folders in the scratch folder. */
  "scratch",
]);
export type StorageReclaimCategoryKey = typeof StorageReclaimCategoryKey.Type;

/** A folder kept for a person to decide on, with why it was not removed by itself. */
export const StorageReclaimOffer = Schema.Struct({
  path: Schema.String,
  /** The folder's name. */
  label: Schema.String,
  bytes: Schema.Number,
  /** Machine-readable reasons, such as "media", "large", "git-work" or "check-failed". */
  reasons: Schema.Array(Schema.String),
  /** The reasons in sentences a person reads. */
  detail: Schema.String,
});
export type StorageReclaimOffer = typeof StorageReclaimOffer.Type;

export const StorageReclaimCategory = Schema.Struct({
  key: StorageReclaimCategoryKey,
  /** What the last app folder measurement counted for it; null when unmeasured or not measured apart. */
  heldBytes: Schema.NullOr(Schema.Number),
  /** What removing everything safe now would free; a lower bound. */
  safeBytes: Schema.Number,
  safeCount: Schema.Number,
  offered: Schema.Array(StorageReclaimOffer),
  /** A sentence a person reads: why a pass stopped, what was left, or why nothing is safe. */
  note: Schema.NullOr(Schema.String),
  /** False when this machine cannot do it at all (for example no backup pruner here). */
  available: Schema.Boolean,
});
export type StorageReclaimCategory = typeof StorageReclaimCategory.Type;

export const StorageReclaim = Schema.Struct({
  checkedAt: Schema.String,
  categories: Schema.Array(StorageReclaimCategory),
});
export type StorageReclaim = typeof StorageReclaim.Type;

/**
 * Removes what the server calls safe in one category now. `offeredPath` names
 * one offered scratch folder; the server removes it only if it still lists and
 * passes its checks.
 */
export const StorageReclaimRunInput = Schema.Struct({
  category: StorageReclaimCategoryKey,
  offeredPath: Schema.optional(Schema.String),
});
export type StorageReclaimRunInput = typeof StorageReclaimRunInput.Type;

export const StorageReclaimRunResult = Schema.Struct({
  removedCount: Schema.Number,
  /** Bytes freed; a lower bound, and an estimate for dependency installs. */
  removedBytes: Schema.Number,
  /** The view as it stands after the run. */
  reclaim: StorageReclaim,
});
export type StorageReclaimRunResult = typeof StorageReclaimRunResult.Type;
