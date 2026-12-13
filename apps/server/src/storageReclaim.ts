/**
 * Settings > Machines > Storage's Reclaim view (increment 1767): per kind of data, what
 * the app folder holds, what the server would remove now without asking, and
 * the scratch folders it keeps for a person to decide on.
 *
 * The client never chooses what is deleted. A run names a category; the server
 * decides again at that moment with the same code the hourly sweep uses:
 * chat worktrees through the sweep with removals only, dependency installs
 * through it with prunes only, database copies through the backup pruner, and
 * one offered scratch folder by the path the offers file lists, after the
 * automatic pass's guards run again. Every check and removal runs on the
 * storage cleanup's single worker, so it never overlaps a sweep or a plan.
 *
 * @module storageReclaim
 */
import type {
  ServerSettings,
  StorageCleanupPlanItem,
  StorageHomeUsage,
  StorageReclaim,
  StorageReclaimCategory,
  StorageReclaimCategoryKey,
  StorageReclaimRunInput,
  StorageReclaimRunResult,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";

import type { BackupPruneResult, BackupRetention } from "./homeUsage/backupRetention.ts";
import type { RemoveOfferedResult, ScratchOffersRead } from "./homeUsage/scratchOffers.ts";
import type { WorktreeSweepOptions, WorktreeSweepResult } from "./worktreeCleanupSweep.ts";

/** `E1` to `E3`: what reading settings, a worktree pass and an offered removal may fail with. */
export interface StorageReclaimDeps<E1, E2, E3> {
  /**
   * Runs a job on the storage cleanup's worker, after the sweep or plan ahead
   * of it. A drainable worker answers `false` when its queue refused the job
   * (it is shutting down); any other answer means the job was queued.
   */
  readonly enqueue: (job: Effect.Effect<void>) => Effect.Effect<unknown>;
  readonly settings: Effect.Effect<ServerSettings, E1>;
  /** Another instance's database in this folder, or null: its chats cannot be judged here. */
  readonly anotherInstance: Effect.Effect<string | null>;
  /** Whether any rule can remove a chat worktree; with none, the sweep touches no worktree. */
  readonly worktreeRulesOn: (settings: ServerSettings) => boolean;
  readonly worktreeSweep: (
    mode: "plan" | "apply",
    settings: ServerSettings,
    now: number,
    options?: WorktreeSweepOptions,
  ) => Effect.Effect<WorktreeSweepResult, E2>;
  readonly backups: Option.Option<BackupRetention["Service"]>;
  readonly homeUsage: {
    /** The last app folder measurement, or null. */
    readonly lastUsage: Effect.Effect<StorageHomeUsage | null>;
    readonly scratchOffers: Effect.Effect<ScratchOffersRead>;
    readonly removeOffered: (path: string) => Effect.Effect<RemoveOfferedResult, E3>;
  };
}

const OTHER_INSTANCE =
  "Another copy of the app keeps its chats in this folder, so no worktree is checked or removed here.";
const RULES_OFF = "Every worktree cleanup rule is off in settings.";
const WORKTREES_INCOMPLETE =
  "Some chat worktrees could not be checked; the totals are lower bounds.";
const WORKTREES_FAILED = "Chat worktrees could not be checked, so nothing is counted as safe.";
const NO_BACKUP_PRUNER = "This install has no database backup pruner.";
const BACKUPS_CANNOT_RUN = "The database backup pruner could not run on this machine.";
const SCRATCH_UNCHECKED = "No scratch check has finished yet; it runs every six hours.";
const SCRATCH_OTHER_INSTANCE =
  "Another copy of the app keeps its chats in this folder, so no scratch folder is offered or removed here.";
const SCRATCH_OFF = "Deleting old scratch folders is off in settings.";
const CHECK_STOPPED = "The check stopped before it finished; nothing was removed.";
const RUN_STOPPED = "The run stopped before it finished; check again to see what is left.";
const RUN_FAILED = "Removing stopped on an error; the server log has the details.";

const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** The backup pruner's result as sentences: why it stopped or waited, and each copy it left. */
export function describeBackupPrune(result: BackupPruneResult): string | null {
  const parts: Array<string> = [];
  if (result.busy)
    parts.push("An install or update is running, so old copies stay until it finishes.");
  if (result.error !== null) parts.push(sentence(`The prune stopped: ${result.error}`));
  for (const entry of result.skipped) parts.push(sentence(`Left ${entry.name}: ${entry.reason}`));
  return parts.length === 0 ? null : parts.join(" ");
}

const category = (
  key: StorageReclaimCategoryKey,
  fields: Partial<Omit<StorageReclaimCategory, "key">>,
): StorageReclaimCategory => ({
  key,
  heldBytes: null,
  safeBytes: 0,
  safeCount: 0,
  offered: [],
  note: null,
  available: true,
  ...fields,
});

const removableWorktrees = (items: ReadonlyArray<StorageCleanupPlanItem>) =>
  items.filter((item) => item.kind === "worktree" && item.action === "remove");
const prunableDependencies = (items: ReadonlyArray<StorageCleanupPlanItem>) =>
  items.filter(
    (item) => item.kind === "worktree" && item.action === "keep" && (item.dependencyBytes ?? 0) > 0,
  );

/** What a plan says about the chat worktrees; `items` is null when none could be judged. */
interface WorktreePlan {
  readonly items: ReadonlyArray<StorageCleanupPlanItem> | null;
  readonly note: string | null;
}

export const makeStorageReclaim = <E1, E2, E3>(
  deps: StorageReclaimDeps<E1, E2, E3>,
): Effect.Effect<
  {
    readonly get: Effect.Effect<StorageReclaim>;
    readonly run: (input: StorageReclaimRunInput) => Effect.Effect<StorageReclaimRunResult>;
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    // Requests still waiting on the worker; the service closing answers them.
    const waiting = new Set<Deferred.Deferred<StorageReclaimRunResult | null>>();
    let closed = false;
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        closed = true;
        for (const done of waiting) yield* Deferred.succeed(done, null);
      }),
    );

    /**
     * Whether the worktree pass may judge folders now, and its plan. The same
     * gates as the sweep: another instance's chats, or every rule off, leave
     * every worktree alone.
     */
    const planWorktrees = (now: number): Effect.Effect<WorktreePlan> =>
      Effect.gen(function* () {
        if ((yield* deps.anotherInstance) !== null) return { items: null, note: OTHER_INSTANCE };
        const settings = yield* deps.settings;
        if (!deps.worktreeRulesOn(settings)) return { items: null, note: RULES_OFF };
        const plan = yield* deps.worktreeSweep("plan", settings, now);
        return { items: plan.items, note: plan.complete ? null : WORKTREES_INCOMPLETE };
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("storage reclaim could not check chat worktrees", { cause }).pipe(
            Effect.as({ items: null, note: WORKTREES_FAILED }),
          ),
        ),
      );

    const backupsCategory = (held: number | null) =>
      Effect.gen(function* () {
        if (Option.isNone(deps.backups))
          return category("backups", { heldBytes: held, available: false, note: NO_BACKUP_PRUNER });
        const plan = yield* deps.backups.value.plan;
        if (plan === null)
          return category("backups", {
            heldBytes: held,
            available: false,
            note: BACKUPS_CANNOT_RUN,
          });
        const safe = !plan.busy && plan.removed.length > 0;
        return category("backups", {
          heldBytes: held,
          safeBytes: safe ? plan.removableBytes : 0,
          safeCount: safe ? plan.removed.length : 0,
          note: describeBackupPrune(plan),
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("storage reclaim could not check database backups", { cause }).pipe(
            Effect.as(
              category("backups", { heldBytes: held, available: false, note: BACKUPS_CANNOT_RUN }),
            ),
          ),
        ),
      );

    /**
     * Why no scratch folder may be offered or removed now, or null. The same
     * gates as the automatic pass: another instance's chats, or retention off.
     */
    const scratchBlocked = Effect.gen(function* () {
      if ((yield* deps.anotherInstance) !== null) return SCRATCH_OTHER_INSTANCE;
      const settings = yield* deps.settings;
      return settings.storageCleanup.scratchAfterDays === null ? SCRATCH_OFF : null;
    });

    const scratchCategory = (held: number | null) =>
      Effect.gen(function* () {
        const blocked = yield* scratchBlocked;
        if (blocked !== null) return category("scratch", { heldBytes: held, note: blocked });
        const read = yield* deps.homeUsage.scratchOffers;
        return category("scratch", {
          heldBytes: held,
          // Plain old folders go with the automatic pass; only offers wait for a person.
          offered: read.offers.map((offer) => ({
            path: offer.path,
            label: offer.path.split(/[\\/]/).findLast((part) => part !== "") ?? offer.path,
            bytes: offer.bytes,
            reasons: [...offer.reasons],
            detail: offer.detail,
          })),
          note: read.checkedAt === null ? SCRATCH_UNCHECKED : null,
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("storage reclaim could not read scratch offers", { cause }).pipe(
            Effect.as(category("scratch", { heldBytes: held, note: SCRATCH_UNCHECKED })),
          ),
        ),
      );

    /** The whole view as it stands; `notes` replace a category's note (a run's outcome). */
    const collect = (notes: Partial<Record<StorageReclaimCategoryKey, string>> = {}) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const usage = yield* deps.homeUsage.lastUsage.pipe(Effect.orElseSucceed(() => null));
        const held = (key: string) => usage?.parts.find((part) => part.key === key)?.bytes ?? null;
        const worktrees = yield* planWorktrees(now);
        const removable = removableWorktrees(worktrees.items ?? []);
        const prunable = prunableDependencies(worktrees.items ?? []);
        const categories = [
          category("worktrees", {
            heldBytes: held("worktrees"),
            safeBytes: removable.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
            safeCount: removable.length,
            note: worktrees.note,
          }),
          category("dependencies", {
            safeBytes: prunable.reduce((sum, item) => sum + (item.dependencyBytes ?? 0), 0),
            safeCount: prunable.length,
            note: worktrees.note,
          }),
          yield* backupsCategory(held("backups")),
          yield* scratchCategory(held("scratch")),
        ].map((entry) => {
          const note = notes[entry.key];
          return note === undefined ? entry : { ...entry, note };
        });
        return {
          checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
          categories,
        } satisfies StorageReclaim;
      });

    interface Removed {
      readonly count: number;
      readonly bytes: number;
      readonly note?: string;
    }
    const NOTHING: Removed = { count: 0, bytes: 0 };

    /** Gates as in the sweep, then one apply pass limited to `only`. */
    const applyWorktrees = (only: "removals" | "dependencies") =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if ((yield* deps.anotherInstance) !== null) return null;
        const settings = yield* deps.settings;
        if (!deps.worktreeRulesOn(settings)) return null;
        return yield* deps.worktreeSweep("apply", settings, now, { only });
      });

    const removeIn = (input: StorageReclaimRunInput): Effect.Effect<Removed, E1 | E2 | E3> => {
      switch (input.category) {
        case "worktrees":
          return applyWorktrees("removals").pipe(
            Effect.map((result): Removed => {
              const removed = result?.removed ?? [];
              return {
                count: removed.length,
                bytes: removed.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
              };
            }),
          );
        case "dependencies":
          // The sweep names the folders it pruned; their size is what the plan
          // before measured (a folder it could not measure counts nothing).
          return Effect.gen(function* () {
            const before = yield* planWorktrees(yield* Clock.currentTimeMillis);
            // Unjudged before, nothing is pruned: what went would be unknown.
            if (before.items === null) return NOTHING;
            const result = yield* applyWorktrees("dependencies");
            const pruned = new Set(result?.prunedDependencies ?? []);
            const measured = new Map(
              prunableDependencies(before.items).map((item) => [item.path, item.dependencyBytes]),
            );
            // Only the folders the view offered count: a folder the rules
            // would remove also loses its installs on this pass, but the view
            // counts it under worktrees, and its install was never measured.
            const counted = [...pruned].filter((folder) => measured.has(folder));
            return {
              count: counted.length,
              bytes: counted.reduce((sum, folder) => sum + (measured.get(folder) ?? 0), 0),
            };
          });
        case "backups":
          return Effect.gen(function* () {
            if (Option.isNone(deps.backups)) return NOTHING;
            const result = yield* deps.backups.value.prune;
            if (result === null) return { ...NOTHING, note: BACKUPS_CANNOT_RUN };
            const note = describeBackupPrune(result);
            const removed = result.busy ? 0 : result.removed.length;
            return {
              count: removed,
              bytes: removed > 0 ? result.removableBytes : 0,
              ...(note === null ? {} : { note }),
            };
          });
        case "scratch": {
          // Without a named folder there is nothing to do: plain old folders
          // go with the automatic pass, and offers only one by one.
          const requested = input.offeredPath;
          if (requested === undefined) return Effect.succeed(NOTHING);
          return Effect.gen(function* () {
            const blocked = yield* scratchBlocked;
            if (blocked !== null) return { ...NOTHING, note: blocked } satisfies Removed;
            const result = yield* deps.homeUsage.removeOffered(requested);
            const removed: Removed = result.removed
              ? { count: 1, bytes: result.bytes }
              : {
                  ...NOTHING,
                  note: sentence(
                    `That folder was not removed: ${result.reason ?? "it could not be checked"}`,
                  ),
                };
            return removed;
          });
        }
      }
    };

    /** One run: remove, then the view after it. Never fails. */
    const runJob = (input: StorageReclaimRunInput) =>
      Effect.gen(function* () {
        const removed = yield* removeIn(input).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("storage reclaim run failed", {
              category: input.category,
              cause,
            }).pipe(Effect.as({ ...NOTHING, note: RUN_FAILED })),
          ),
        );
        const after = yield* collect(
          removed.note === undefined ? {} : { [input.category]: removed.note },
        );
        const { count, bytes } = removed;
        yield* Effect.logInfo("storage reclaim ran", {
          category: input.category,
          removedCount: count,
          removedBytes: bytes,
          ...(input.offeredPath === undefined ? {} : { offeredPath: input.offeredPath }),
        });
        return { removedCount: count, removedBytes: bytes, reclaim: after };
      });

    const stopped = (note: string) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        return {
          removedCount: 0,
          removedBytes: 0,
          reclaim: {
            checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
            categories: (["worktrees", "dependencies", "backups", "scratch"] as const).map((key) =>
              category(key, { note }),
            ),
          },
        } satisfies StorageReclaimRunResult;
      });

    /** Runs `job` on the worker and waits; a dropped or failed job answers `stopped(note)`. */
    const onWorker = (job: Effect.Effect<StorageReclaimRunResult>, note: string) =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<StorageReclaimRunResult | null>();
        // Checked and recorded in one step, so closing either sees this request or stops it here.
        if (closed) return yield* stopped(note);
        waiting.add(done);
        const queued = yield* deps.enqueue(
          job.pipe(
            Effect.flatMap((result) => Deferred.succeed(done, result)),
            Effect.ensuring(Deferred.succeed(done, null)),
            Effect.asVoid,
          ),
        );
        // A refused job never runs, so nothing else would answer it.
        if (queued === false) yield* Deferred.succeed(done, null);
        const result = yield* Deferred.await(done).pipe(
          Effect.ensuring(Effect.sync(() => waiting.delete(done))),
        );
        return result ?? (yield* stopped(note));
      });

    return {
      /** The view now. Removes nothing. */
      get: onWorker(
        collect().pipe(Effect.map((reclaim) => ({ removedCount: 0, removedBytes: 0, reclaim }))),
        CHECK_STOPPED,
      ).pipe(Effect.map((result) => result.reclaim)),
      /** Removes what the server calls safe in one category now, and the view after. */
      run: (input: StorageReclaimRunInput) => onWorker(runJob(input), RUN_STOPPED),
    };
  });
