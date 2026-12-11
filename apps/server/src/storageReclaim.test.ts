/**
 * The Reclaim view and its runs over real worktrees: the numbers per category
 * come from the sweep's own plan, a run removes only what the server decides
 * again, and a scratch path nobody offered is never removed.
 */
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  type StorageCleanupPlanItem,
  type StorageHomeUsage,
  type StorageReclaimCategory,
} from "@specweave-studio/contracts";
import { makeDrainableWorker } from "@specweave-studio/shared/DrainableWorker";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";

import { type BackupPruneResult, BackupRetention } from "./homeUsage/backupRetention.ts";
import {
  removeOfferedScratch,
  type ScratchOffer,
  writeScratchOffers,
} from "./homeUsage/scratchOffers.ts";
import { makeStorageReclaim } from "./storageReclaim.ts";
import {
  at,
  HOUR_MS,
  sweepFixture,
  sweepTest,
  type testLayer,
} from "./worktreeCleanupSweep.testkit.ts";

const GB = 1_000_000_000;
const USAGE: StorageHomeUsage = {
  level: "large",
  path: "/home/me/.specwithcode",
  totalBytes: 60 * GB,
  warnAboveBytes: 50 * GB,
  parts: [
    { key: "worktrees", bytes: 12 * GB },
    { key: "backups", bytes: 45 * GB },
    { key: "scratch", bytes: 3 * GB },
  ],
  worktreeCount: 2,
  complete: true,
  checkedAt: "2026-06-10T11:00:00.000Z",
};

const backupResult = (plan: boolean): BackupPruneResult => ({
  removed: ["pre-1.1.0-a", "pre-1.1.0-b"],
  kept: ["pre-1.2.0"],
  skipped: [{ name: "pre-1.0.0", reason: "its receipt is a link" }],
  error: null,
  busy: false,
  removableBytes: 30 * GB,
  keptBytes: 15 * GB,
  plan,
});

/**
 * One removable worktree (a resolved chat, merged), one kept worktree whose
 * dependency installs are prunable (unpushed work, quiet three days), a fake
 * backup pruner and one scratch offer; the reclaim runs its jobs on a real
 * drainable worker, as the storage cleanup does.
 */
const reclaimFixture = (
  gates: {
    readonly anotherInstance?: string | null;
    readonly rulesOn?: boolean;
    readonly backupPlan?: Effect.Effect<BackupPruneResult | null>;
    readonly scratchOff?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const f = yield* sweepFixture;
    if (gates.scratchOff === true)
      f.hooks.settings = {
        ...f.hooks.settings,
        storageCleanup: { ...f.hooks.settings.storageCleanup, scratchAfterDays: null },
      };
    const services = yield* Effect.context<Layer.Success<typeof testLayer>>();
    yield* f.fs.writeFileString(f.path.join(f.repo, ".git", "info", "exclude"), "node_modules/\n");
    const merged = yield* f.addWorktree("reclaim-merged");
    yield* f.addChat({
      id: "reclaim-merged",
      folder: merged,
      branch: "reclaim-merged",
      state: "settled",
    });
    const kept = yield* f.addWorktree("reclaim-kept");
    yield* f.commit(kept, "local.txt");
    yield* f.fs.makeDirectory(f.path.join(kept, "node_modules", "dep"), { recursive: true });
    yield* f.fs.writeFileString(f.path.join(kept, "node_modules", "dep", "index.js"), "x\n");
    yield* f.addChat({
      id: "reclaim-kept",
      folder: kept,
      branch: "reclaim-kept",
      state: "settled",
      shell: { latestRunCompletedAt: at(-73 * HOUR_MS) },
    });

    const scratch = f.path.join(f.root, "scratch");
    const offered = f.path.join(scratch, "evidence");
    const notOffered = f.path.join(scratch, "someone-else");
    for (const folder of [offered, notOffered])
      yield* f.fs.makeDirectory(folder, { recursive: true });
    const offer: ScratchOffer = {
      path: offered,
      bytes: 2 * GB,
      newestMs: null,
      reasons: ["media"],
      detail: "It holds media or evidence.",
    };
    yield* writeScratchOffers(f.config.stateDir, { checkedAt: USAGE.checkedAt, offers: [offer] });

    const backupCalls: Array<string> = [];
    const backups = BackupRetention.of({
      plan: Effect.sync(() => backupCalls.push("plan")).pipe(
        Effect.andThen(gates.backupPlan ?? Effect.succeed(backupResult(true))),
      ),
      prune: Effect.sync(() => {
        backupCalls.push("prune");
        return backupResult(false);
      }),
      pruneWhenDue: Effect.void,
    });
    const worker = yield* makeDrainableWorker((job: Effect.Effect<void>) => job);
    /** Every path a scratch run passed on to the offered-folder removal. */
    const offeredRemovals: Array<string> = [];
    const reclaim = yield* makeStorageReclaim({
      enqueue: worker.enqueue,
      settings: Effect.sync(() => f.hooks.settings),
      anotherInstance: Effect.succeed(gates.anotherInstance ?? null),
      worktreeRulesOn: () => gates.rulesOn ?? true,
      worktreeSweep: (mode, _settings, _now, options) =>
        f.sweep(mode, options).pipe(Effect.provideContext(services)),
      backups: Option.some(backups),
      homeUsage: {
        lastUsage: Effect.succeed(USAGE),
        scratchOffers: Effect.succeed({ checkedAt: USAGE.checkedAt, offers: [offer] }),
        // The real re-check against the offers file; every later step must not be reached.
        removeOffered: (requested) =>
          removeOfferedScratch({
            stateDir: f.config.stateDir,
            requested,
            scratchRoots: [scratch],
            foldCase: false,
            now: Effect.die("not reached"),
            processCwds: Effect.die("not reached"),
            measureChild: () => Effect.die("not reached"),
            isOwned: () => Effect.die("not reached"),
            remove: () => Effect.die("not reached"),
            lease: () => Effect.die("not reached"),
          }).pipe(
            Effect.provideContext(services),
            Effect.ensuring(Effect.sync(() => void offeredRemovals.push(requested))),
          ),
      },
    });
    return { f, merged, kept, offered, notOffered, backupCalls, offeredRemovals, reclaim };
  });

const byKey = (categories: ReadonlyArray<StorageReclaimCategory>) =>
  Object.fromEntries(categories.map((entry) => [entry.key, entry]));

sweepTest("reports held, safe and offered per category and removes nothing", () =>
  Effect.gen(function* () {
    const { f, merged, kept, backupCalls, reclaim } = yield* reclaimFixture();
    const view = byKey((yield* reclaim.get).categories);
    expect(view.worktrees).toMatchObject({ heldBytes: 12 * GB, safeCount: 1, available: true });
    expect(view.worktrees!.safeBytes).toBeGreaterThan(0);
    expect(view.dependencies).toMatchObject({ heldBytes: null, safeCount: 1 });
    expect(view.dependencies!.safeBytes).toBeGreaterThan(0);
    expect(view.backups).toMatchObject({
      heldBytes: 45 * GB,
      safeBytes: 30 * GB,
      safeCount: 2,
      note: "Left pre-1.0.0: its receipt is a link.",
      available: true,
    });
    expect(view.scratch).toMatchObject({ heldBytes: 3 * GB, safeBytes: 0, safeCount: 0 });
    expect(view.scratch!.offered.map((offer) => [offer.label, offer.reasons])).toEqual([
      ["evidence", ["media"]],
    ]);
    expect(backupCalls).toEqual(["plan"]);
    expect(f.removed).toEqual([]);
    expect(yield* f.fs.exists(merged)).toBe(true);
    expect(yield* f.fs.exists(f.path.join(kept, "node_modules"))).toBe(true);
  }),
);

sweepTest("a worktrees run removes the folder and leaves dependencies to their own run", () =>
  Effect.gen(function* () {
    const { f, merged, kept, reclaim } = yield* reclaimFixture();
    const worktrees = yield* reclaim.run({ category: "worktrees" });
    expect(worktrees.removedCount).toBe(1);
    expect(yield* f.fs.exists(merged)).toBe(false);
    expect(yield* f.fs.exists(f.path.join(kept, "node_modules"))).toBe(true);
    const after = byKey(worktrees.reclaim.categories);
    expect([after.worktrees!.safeCount, after.dependencies!.safeCount]).toEqual([0, 1]);

    const dependencies = yield* reclaim.run({ category: "dependencies" });
    // Hosts that cannot list open files never prune (worktreeCleanupSweep.test.ts).
    const prunes = HostProcessPlatform.defaultValue() !== "win32";
    expect(dependencies.removedCount).toBe(prunes ? 1 : 0);
    expect(dependencies.removedBytes > 0).toBe(prunes);
    expect(yield* f.fs.exists(f.path.join(kept, "node_modules"))).toBe(!prunes);
    expect(yield* f.fs.exists(f.path.join(kept, "local.txt"))).toBe(true);
  }),
);

sweepTest("a scratch run removes only a folder the offers file lists", () =>
  Effect.gen(function* () {
    const { f, offered, notOffered, reclaim } = yield* reclaimFixture();
    const result = yield* reclaim.run({ category: "scratch", offeredPath: notOffered });
    expect(result.removedCount).toBe(0);
    expect(byKey(result.reclaim.categories).scratch!.note).toBe(
      "That folder was not removed: it is not offered.",
    );
    // Without a named folder, nothing is removed either.
    expect((yield* reclaim.run({ category: "scratch" })).removedCount).toBe(0);
    for (const folder of [offered, notOffered]) expect(yield* f.fs.exists(folder)).toBe(true);
  }),
);

for (const [name, gates, note] of [
  [
    "another instance in the folder",
    { anotherInstance: "/other/state.sqlite" },
    "Another copy of the app keeps its chats in this folder, so no scratch folder is offered or removed here.",
  ],
  [
    "scratch retention off",
    { scratchOff: true },
    "Deleting old scratch folders is off in settings.",
  ],
] as const)
  sweepTest(`with ${name}, scratch lists no offer and a run removes nothing`, () =>
    Effect.gen(function* () {
      const { f, offered, offeredRemovals, reclaim } = yield* reclaimFixture(gates);
      const view = byKey((yield* reclaim.get).categories);
      expect(view.scratch).toMatchObject({ offered: [], safeCount: 0, note, available: true });
      const result = yield* reclaim.run({ category: "scratch", offeredPath: offered });
      expect([result.removedCount, result.removedBytes]).toEqual([0, 0]);
      expect(byKey(result.reclaim.categories).scratch).toMatchObject({ offered: [], note });
      expect(offeredRemovals).toEqual([]);
      expect(yield* f.fs.exists(offered)).toBe(true);
    }),
  );

sweepTest("a backups run prunes through the pruner, then plans the view after", () =>
  Effect.gen(function* () {
    const { backupCalls, reclaim } = yield* reclaimFixture();
    const result = yield* reclaim.run({ category: "backups" });
    expect(backupCalls).toEqual(["prune", "plan"]);
    expect([result.removedCount, result.removedBytes]).toEqual([2, 30 * GB]);
  }),
);

for (const [name, gates, note] of [
  [
    "another instance in the folder",
    { anotherInstance: "/other/state.sqlite" },
    "Another copy of the app keeps its chats in this folder, so no worktree is checked or removed here.",
  ],
  ["every rule off", { rulesOn: false }, "Every worktree cleanup rule is off in settings."],
] as const)
  sweepTest(`with ${name}, worktree and dependency runs touch nothing`, () =>
    Effect.gen(function* () {
      const { f, merged, kept, reclaim } = yield* reclaimFixture(gates);
      for (const category of ["worktrees", "dependencies"] as const) {
        const result = yield* reclaim.run({ category });
        expect([result.removedCount, result.removedBytes]).toEqual([0, 0]);
        const view = byKey(result.reclaim.categories);
        expect([view.worktrees!.note, view.dependencies!.note]).toEqual([note, note]);
        expect([view.worktrees!.safeCount, view.dependencies!.safeCount]).toEqual([0, 0]);
      }
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(merged)).toBe(true);
      expect(yield* f.fs.exists(f.path.join(kept, "node_modules"))).toBe(true);
    }),
  );

sweepTest("a failing backup check leaves the other categories counted", () =>
  Effect.gen(function* () {
    const { reclaim } = yield* reclaimFixture({ backupPlan: Effect.die("pruner broke") });
    const view = byKey((yield* reclaim.get).categories);
    expect(view.backups).toMatchObject({ available: false, safeBytes: 0, heldBytes: 45 * GB });
    expect(view.worktrees).toMatchObject({ safeCount: 1, available: true, note: null });
    expect(view.dependencies!.safeCount).toBe(1);
    expect(view.scratch!.offered).toHaveLength(1);
  }),
);

it.effect("once the service closes, a request answers stopped and runs nothing", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const reclaim = yield* makeStorageReclaim({
      enqueue: () => Effect.die("not reached"),
      settings: Effect.die("not reached"),
      anotherInstance: Effect.die("not reached"),
      worktreeRulesOn: () => true,
      worktreeSweep: () => Effect.die("not reached"),
      backups: Option.none(),
      homeUsage: {
        lastUsage: Effect.die("not reached"),
        scratchOffers: Effect.die("not reached"),
        removeOffered: () => Effect.die("not reached"),
      },
    }).pipe(Scope.provide(scope));
    yield* Scope.close(scope, Exit.void);
    const result = yield* reclaim.run({ category: "worktrees" });
    expect(result.removedCount).toBe(0);
    expect(result.reclaim.categories.map((entry) => entry.note)).toEqual(
      Array(4).fill("The run stopped before it finished; check again to see what is left."),
    );
  }),
);

it.effect("a dependencies run counts only the folders the sweep says it pruned", () =>
  Effect.gen(function* () {
    // The plan before measures an install; the apply pass then leaves it (the
    // chat started a turn) and the plan after cannot size it any more.
    const item: StorageCleanupPlanItem = {
      kind: "worktree",
      path: "/home/me/.specwithcode/worktrees/app/busy-again",
      action: "keep",
      reason: "changes",
      detail: null,
      bytes: 1_000,
      dependencyBytes: 4 * GB,
      threadId: "thread-1",
      threadTitle: null,
      threadCount: 1,
    };
    const plans = [[item], [{ ...item, dependencyBytes: undefined }]];
    const reclaim = yield* makeStorageReclaim({
      enqueue: (job) => job,
      settings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
      anotherInstance: Effect.succeed(null),
      worktreeRulesOn: () => true,
      worktreeSweep: (mode) =>
        Effect.succeed(
          mode === "plan"
            ? { items: plans.shift() ?? [], removed: [], complete: true }
            : { items: [], removed: [], complete: true, prunedDependencies: [] },
        ),
      backups: Option.none(),
      homeUsage: {
        lastUsage: Effect.succeed(null),
        scratchOffers: Effect.succeed({ checkedAt: null, offers: [] }),
        removeOffered: () => Effect.die("not reached"),
      },
    });
    const result = yield* reclaim.run({ category: "dependencies" });
    expect([result.removedCount, result.removedBytes]).toEqual([0, 0]);
  }).pipe(Effect.scoped),
);
