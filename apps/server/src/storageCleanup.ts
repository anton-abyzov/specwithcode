/**
 * The storage sweep of this server. Hourly and after events that can finish a
 * chat's work, it removes finished chat worktrees (worktreeCleanupSweep.ts),
 * worktrees agents left without a chat, merged review clones, leftover Git
 * download files in the checks copies, old browser artifacts and rotated logs.
 * `plan` reports what it would do with each chat worktree and leftover
 * download, from the same decision, and removes nothing. "Clean up now" runs
 * only those two passes, so it reports everything it removed.
 *
 * @module storageCleanup
 */
import * as SqlClient from "effect/sql/SqlClient";
import type {
  ProjectId,
  ServerSettings,
  ServerSettingsError,
  StorageCleanupPlan,
  StorageCleanupPlanItem,
  StorageCleanupRunResult,
  StorageReclaim,
  StorageReclaimRunInput,
  StorageReclaimRunResult,
  TerminalSummary,
  WorktreeCleanupRules,
} from "@specweave-studio/contracts";
import { resolveWorktreeCleanup } from "@specweave-studio/shared/projectSettings";
import { makeDrainableWorker } from "@specweave-studio/shared/DrainableWorker";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "./config.ts";
import { elapsedMs, olderThan } from "./failClosedAge.ts";
import * as GitManager from "./git/GitManager.ts";
import { BackupRetention } from "./homeUsage/backupRetention.ts";
import { makeHomeUsageGuard } from "./homeUsage/guard.ts";
import { listProcessCwds } from "./homeUsage/processCwds.ts";
import {
  CLONE_SWEEP_PROJECTS_SQL,
  type CloneSweepContext,
  cloneSweepLivePaths,
  cloneSweepRoots,
  decideDependencyPrune,
  excludedCloneSweepRoots,
  ghMergedPullRequest,
  isSafeManagedWorktreeRoot,
  planCloneSweep,
  pruneDependencies,
  registeredRepositories,
  removeClone,
} from "./mergedCloneSweep.ts";
import * as DiskSpaceMonitor from "./observability/DiskSpaceMonitor.ts";
import { casesFoldOn } from "./scratchPrune.ts";
import { worktreeHasNoAdditionalChanges } from "./git/worktreeIntegration.ts";
import {
  listWorktreeBindings,
  pathSpellings,
  pathWithin,
  worktreeOwnersOf,
} from "./git/worktreeOwnership.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import { forkParked } from "./serverActivation.ts";
import * as Settings from "./serverSettings.ts";
import { SWEEP_STALE_PACK_MS } from "./staleGitPacks.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import {
  dependencyInstallPaths,
  linkedWorktreeGitDir,
  newestReflogEntryMs,
  onlyRebuildableUntracked,
  ORPHAN_MERGED_IDLE_MS,
  orphanDependenciesPrunable,
  orphanWorktreeRemovable,
} from "./orphanWorktrees.ts";
import { onlyRebuildableIgnoresWithSnapshot, type TreeStatEntry } from "./worktreeCleanupWalks.ts";
import {
  evidenceStamp,
  pruneStagedDependencyInstalls,
  retireOrphanWorktree,
} from "./worktreeCleanupRemoval.ts";
import {
  isFilesystemRoot,
  legacyStudioPathAlias,
  managedWorktreesDirectories,
  resolveWorktreesDirectory,
} from "./worktreesDirectory.ts";
import { machineHeavyCheckPaths } from "./cli/checks.ts";
import { machineHandoffWorktreeParent } from "./fleet/MachineHandoffStore.ts";
import {
  collectInterruptedDownloads,
  findAnotherInstanceDatabaseSync,
  planVerificationCopyDependencyPrunes,
  pruneVerificationCopyDependencies,
  sweepInterruptedDownloads,
} from "./verifyDependencyPrune.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import { withWorkspaceLease } from "./workspace/workspaceLease.ts";
import { hiddenTrackedChangeReason, nestedRepositoryReason } from "./worktreeHiddenWork.ts";
import { anyWorktreePolicy, makeWorktreeCleanupSweep } from "./worktreeCleanupSweep.ts";
import { removableLogFile } from "./storageLogRetention.ts";
import { makeStorageReclaim } from "./storageReclaim.ts";
import {
  LowDiskBackoff,
  MERGED_PULL_REQUESTS_REMEMBERED,
  MergedPullRequests,
  SweepScope,
  sweepThreadAfterEvent,
} from "./storageCleanupTriggers.ts";

import {
  decodeStorageCleanupState,
  encodeStorageCleanupState,
  MERGED_CLONE_SWEEP_INTERVAL_MS,
  orphanSweepDue,
  STORAGE_CLEANUP_STATE_FILE,
} from "./storageCleanupState.ts";

export { MERGED_PULL_REQUESTS_REMEMBERED, MergedPullRequests };
export { MERGED_CLONE_SWEEP_INTERVAL_MS, orphanSweepDue, STORAGE_CLEANUP_STATE_FILE };

const DAY_MS = 86_400_000;

/**
 * Sweeps wait this long after the service starts. On one measured machine the
 * first sweep took 24.2 s, with 359 git commands in the first 30 s, while
 * clients were still catching up; the first scheduled sweep now starts once that is over, and a
 * sweep an event asks for before then is left to it.
 */
export const STARTUP_SWEEP_DELAY_MS = 5 * 60_000;

/**
 * A sweep that events ask for starts at least this long after the previous one
 * ended: a chat resolved, a pull request merged or the disk turning low each
 * ask for one, and a burst of them (a bulk resolve) must not run the Git checks
 * once per chat.
 */
export const EVENT_SWEEP_INTERVAL_MS = 2 * 60_000;

const worktreeCleanupEnabled = (rules: WorktreeCleanupRules) =>
  rules.worktreeAfterDays !== null ||
  rules.worktreeOnMerge ||
  rules.worktreeOnDelete ||
  rules.worktreeUnchanged;

/** Whether any switched-on rule can remove a chat's worktree, so a sweep has that work to do. */
const worktreeRulesOn = (settings: ServerSettings) =>
  settings.storageCleanup.removeResolvedWorktrees ||
  anyWorktreePolicy(settings, worktreeCleanupEnabled);

/** A folder or leftover file a sweep removed, with its size outside dependency installs. */
interface RemovedItem {
  readonly path: string;
  readonly bytes: number | null;
}

/**
 * A sweep in the worker's queue. "now" is "Clean up now": it ignores the
 * startup delay, runs only the passes the plan lists and reports what it removed.
 */
type SweepRequest =
  | { readonly kind: "scheduled" }
  | { readonly kind: "now"; readonly done: Deferred.Deferred<ReadonlyArray<RemovedItem>> }
  | { readonly kind: "plan"; readonly done: Deferred.Deferred<StorageCleanupPlan> }
  /** A Reclaim check or run (storageReclaim.ts): it answers its own caller. */
  | { readonly kind: "job"; readonly run: Effect.Effect<void> };

function sameProjectWorktreePolicies(left: ServerSettings, right: ServerSettings): boolean {
  return [
    ...new Set([
      ...Object.keys(left.projectSettingsOverrides),
      ...Object.keys(right.projectSettingsOverrides),
    ]),
  ].every((projectId) =>
    Equal.equals(
      left.projectSettingsOverrides[projectId as ProjectId]?.worktreeCleanup,
      right.projectSettingsOverrides[projectId as ProjectId]?.worktreeCleanup,
    ),
  );
}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* Settings.ServerSettingsService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const gitManager = yield* GitManager.GitManager;
  const terminals = yield* TerminalManager.TerminalManager;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path | SqlClient.SqlClient>();
  const liveTerminals = new Map<string, Map<string, TerminalSummary>>();
  const noteTerminal = (terminal: TerminalSummary) => {
    const threadTerminals =
      liveTerminals.get(terminal.threadId) ?? new Map<string, TerminalSummary>();
    threadTerminals.set(terminal.terminalId, terminal);
    liveTerminals.set(terminal.threadId, threadTerminals);
  };

  const inside = (root: string, target: string) => {
    const relative = path.relative(root, target);
    return (
      relative !== "" &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    );
  };

  const canonical = (value: string) => {
    const resolved = path.resolve(value);
    return fs.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
  };
  const readBindings = listWorktreeBindings.pipe(Effect.provideContext(services));
  const readThreads = Effect.fn("StorageCleanup.readThreads")(function* () {
    const active = yield* projections.getShellSnapshot();
    const archived = yield* projections.getShellSnapshot({ location: "archive" });
    const projects = yield* projectStore.listShells();
    // A snapshot lists archived chats under `archivedThreads`, whichever location was asked for.
    return {
      projects,
      threads: [
        ...active.threads,
        ...active.archivedThreads,
        ...archived.threads,
        ...archived.archivedThreads,
      ],
    };
  });

  /** Why a worktree must stay although Git status is clean, or null. */
  const hiddenWorkReason = Effect.fn("StorageCleanup.hiddenWorkReason")(function* (
    worktreePath: string,
    options: { readonly nestedRepositories: boolean },
  ) {
    const hidden = yield* hiddenTrackedChangeReason(git, worktreePath);
    if (hidden !== null || !options.nestedRepositories) return hidden;
    return yield* nestedRepositoryReason(git, worktreePath);
  });
  const keptForHiddenWork = Effect.fn("StorageCleanup.keptForHiddenWork")(function* (
    worktreePath: string,
    options: { readonly nestedRepositories: boolean },
  ) {
    const reason = yield* hiddenWorkReason(worktreePath, options);
    if (reason === null) return false;
    yield* Effect.logInfo("storage cleanup kept worktree", { worktreePath, reason });
    return true;
  });

  /** Commits on HEAD that no remote-tracking ref has; null when git's answer is not a count. */
  const unpushedCommitCount = (cwd: string, operation: string) =>
    git
      .execute({
        operation,
        cwd,
        args: ["rev-list", "--count", "HEAD", "--not", "--remotes"],
        maxOutputBytes: 1024,
      })
      .pipe(
        Effect.map((result) => {
          const count = Number.parseInt(result.stdout.trim(), 10);
          return Number.isFinite(count) ? count : null;
        }),
      );

  const ignoredOnlyDependencies = (cwd: string) =>
    git
      .execute({
        operation: "StorageCleanup.ignoredFiles",
        cwd,
        args: ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
        maxOutputBytes: 64 * 1024,
      })
      .pipe(
        Effect.flatMap(
          (
            result,
          ): Effect.Effect<{
            readonly state: "none" | "rebuildable" | "blocked";
            readonly snapshot: ReadonlyArray<TreeStatEntry> | null;
            readonly rawOutput: string;
          }> =>
            result.stdoutTruncated
              ? Effect.succeed({ state: "blocked", snapshot: null, rawOutput: "" })
              : Effect.promise((signal) =>
                  onlyRebuildableIgnoresWithSnapshot(cwd, result.stdout, undefined, signal)
                    .then((snapshot) =>
                      snapshot === null
                        ? { state: "blocked" as const, snapshot: null, rawOutput: result.stdout }
                        : {
                            state:
                              result.stdout === "" ? ("none" as const) : ("rebuildable" as const),
                            snapshot,
                            rawOutput: result.stdout,
                          },
                    )
                    .catch(() => ({
                      state: "blocked" as const,
                      snapshot: null,
                      rawOutput: result.stdout,
                    })),
                ).pipe(
                  Effect.timeoutOption(Duration.seconds(30)),
                  Effect.map((option) =>
                    Option.getOrElse(option, () => ({
                      state: "blocked" as const,
                      snapshot: null,
                      rawOutput: result.stdout,
                    })),
                  ),
                ),
        ),
      );

  // Null when the listing is too long to trust.
  const dependencyInstalls = (cwd: string) =>
    git
      .execute({
        operation: "StorageCleanup.orphanDependencies",
        cwd,
        args: ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
        maxOutputBytes: 1024 * 1024,
      })
      .pipe(
        Effect.map((result) =>
          result.stdoutTruncated ? null : dependencyInstallPaths(result.stdout),
        ),
      );

  // A live terminal or provider session in the folder, compared by real path:
  // candidates are canonical, recorded cwds may be a symlinked spelling.
  // Untracked files, whatever status.showUntrackedFiles says: `git status` and
  // `git worktree remove` both honor that setting and would delete them unseen.
  const untrackedNone = (cwd: string) =>
    git
      .execute({
        operation: "StorageCleanup.orphanUntracked",
        cwd,
        args: ["ls-files", "--others", "--exclude-standard", "--directory", "-z"],
        maxOutputBytes: 4096,
      })
      .pipe(
        Effect.map((result) => !result.stdoutTruncated && onlyRebuildableUntracked(result.stdout)),
      );

  // Commits the worktree's own HEAD reflog reaches that no remote or local branch
  // holds: removing the worktree deletes that reflog, and with it the only reference.
  const reflogOnlyCommits = Effect.fn("StorageCleanup.reflogOnlyCommits")(function* (cwd: string) {
    const reflog = yield* git.execute({
      operation: "StorageCleanup.orphanReflog",
      cwd,
      args: ["log", "-g", "--format=%H", "HEAD"],
      maxOutputBytes: 4 * 1024 * 1024,
    });
    if (reflog.stdoutTruncated) return Number.POSITIVE_INFINITY;
    const commits = [...new Set(reflog.stdout.split("\n").filter((line) => line !== ""))];
    if (commits.length === 0) return 0;
    const count = yield* git.execute({
      operation: "StorageCleanup.orphanReflogUnreached",
      cwd,
      args: ["rev-list", "--count", ...commits, "--not", "--remotes", "--branches"],
      maxOutputBytes: 1024,
    });
    const value = Number.parseInt(count.stdout.trim(), 10);
    return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
  });

  // Any owner keeps an orphan candidate: a thread in any state, session or live
  // terminal using the folder, inside it or around it, or a project rooted in it.
  const orphanOwned = Effect.fn("StorageCleanup.orphanOwned")(function* (worktreePath: string) {
    const bindings = yield* readBindings;
    // Every stored thread, deleted ones included even after their cleanup
    // settled: worktreeOnDelete decides those folders, never this sweep. Read
    // without decoding, so a payload of another shape still keeps its folder.
    const recorded = yield* sql<{ worktreePath: unknown }>`
      SELECT json_extract(payload_json, '$.worktreePath') AS "worktreePath"
      FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.worktreePath') IS NOT NULL
    `;
    return yield* Effect.gen(function* () {
      const spellings = yield* pathSpellings(worktreePath);
      for (const row of recorded) {
        if (typeof row.worktreePath !== "string") continue;
        for (const spelling of yield* pathSpellings(row.worktreePath))
          if (
            spellings.some(
              (target) => pathWithin(path, target, spelling) || pathWithin(path, spelling, target),
            )
          )
            return true;
      }
      const users = yield* worktreeOwnersOf(bindings, spellings, {
        match: "overlapping",
        terminals: [...liveTerminals.values()].flatMap((entries) => [...entries.values()]),
      });
      // Projects only from inside: worktree roots may sit within a project folder.
      const projects = yield* worktreeOwnersOf(bindings, spellings, { match: "within" });
      return (
        users.threads.length > 0 ||
        users.sessions.length > 0 ||
        users.terminals.length > 0 ||
        projects.projects.length > 0
      );
    }).pipe(Effect.provideContext(services));
  });

  // Newest of its top-level files (dependencies and Finder's .DS_Store aside),
  // its HEAD and its newest reflog entry: a checkout, commit or new file all count
  // as activity. The folder's own mtime and the reflog file's mtime do not: Finder
  // and `git gc` rewrite them in every worktree at once. Null when the folder or its
  // HEAD can't be read, so an unreadable folder is never idle. A missing reflog or
  // top-level entry has no reading: stat follows symlinks, so a dangling
  // `.env -> ../shared/.env` reads as NotFound.
  const lastActivityAt = Effect.fn("StorageCleanup.lastActivityAt")(function* (
    worktreePath: string,
    gitDir: string,
  ) {
    const names = yield* fs.readDirectory(worktreePath).pipe(Effect.option);
    if (Option.isNone(names)) return null;
    const head = path.join(gitDir, "HEAD");
    const targets = [
      head,
      ...names.value
        .filter((name) => name !== "node_modules" && name !== ".git" && name !== ".DS_Store")
        .map((name) => path.join(worktreePath, name)),
    ];
    let newest: number | null = null;
    for (const target of targets) {
      const stat = yield* fs.stat(target).pipe(Effect.result);
      if (Result.isFailure(stat)) {
        if (target !== head && stat.failure.reason._tag === "NotFound") continue;
        return null;
      }
      // A directory's mtime moves whenever anything inside it, Finder included,
      // adds or renames a file; changes in it reach git status instead.
      if (target !== head && stat.success.type === "Directory") continue;
      const modified = Option.getOrNull(stat.success.mtime)?.getTime() ?? null;
      if (modified === null || !Number.isFinite(modified)) return null;
      newest = newest === null ? modified : Math.max(newest, modified);
    }
    const reflog = yield* fs.readFileString(path.join(gitDir, "logs", "HEAD")).pipe(Effect.result);
    if (Result.isSuccess(reflog)) {
      const entry = newestReflogEntryMs(reflog.success);
      // An expired reflog is empty; one that can't be parsed is no reading.
      if (entry === null && reflog.success.trim() !== "") return null;
      if (entry !== null) newest = newest === null ? entry : Math.max(newest, entry);
    } else if (reflog.failure.reason._tag !== "NotFound") return null;
    return newest;
  });

  // Worktrees agents made without a thread, under the managed worktree folders,
  // Scratch and received handoffs: direct children, or one level down.
  const orphanWorktreeCandidates = Effect.fn("StorageCleanup.orphanWorktreeCandidates")(function* (
    roots: ReadonlyArray<string>,
  ) {
    const found: Array<{ readonly worktreePath: string; readonly gitDir: string }> = [];
    const visit = Effect.fn("StorageCleanup.visitOrphanWorktrees")(function* (
      directory: string,
      depth: number,
    ): Effect.fn.Return<void, PlatformError> {
      for (const name of yield* fs.readDirectory(directory)) {
        // Leave retiring set-aside folders alone so another sweep never touches them.
        if (/^\..+\.retiring-\d{8}-\d{6}$/.test(name)) continue;
        const target = path.join(directory, name);
        const stat = yield* fs.stat(target).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "Directory") continue;
        // Roots are canonical; a symlinked folder is never followed.
        if ((yield* fs.realPath(target).pipe(Effect.orElseSucceed(() => null))) !== target)
          continue;
        const dotGit = path.join(target, ".git");
        const dotGitStat = yield* fs.stat(dotGit).pipe(Effect.option);
        if (Option.isSome(dotGitStat)) {
          // A linked worktree has a .git file. Never touch a main checkout.
          if (dotGitStat.value.type !== "File") continue;
          const gitDir = linkedWorktreeGitDir(
            yield* fs.readFileString(dotGit).pipe(Effect.orElseSucceed(() => "")),
          );
          if (gitDir !== null)
            found.push({ worktreePath: target, gitDir: path.resolve(target, gitDir) });
        } else if (depth === 0) {
          yield* visit(target, 1).pipe(Effect.orElseSucceed(() => undefined));
        }
      }
    });
    for (const root of roots) yield* visit(root, 0).pipe(Effect.orElseSucceed(() => undefined));
    return found;
  });

  // Measures the app folder every few hours and runs scratch retention from
  // that walk; folders any owner uses are kept by the orphan sweep's own check.
  const diskSpace = yield* Effect.serviceOption(DiskSpaceMonitor.DiskSpaceMonitor);
  const backupRetention = yield* Effect.serviceOption(BackupRetention);
  const platform = yield* HostProcessPlatform;
  /** The database of another instance on this base dir (a dev server), or null. */
  const anotherInstanceDatabase = Effect.sync(() => {
    const r = findAnotherInstanceDatabaseSync(
      config.baseDir,
      config.stateDir,
      casesFoldOn(platform),
    );
    return r.ok ? r.otherDb : r.reason;
  });
  const homeUsage = yield* makeHomeUsageGuard({
    baseDir: config.baseDir,
    stateDir: config.stateDir,
    worktreesDir: config.worktreesDir,
    logsDir: config.logsDir,
    foldCase: casesFoldOn(platform),
    publish: (usage) =>
      Option.match(diskSpace, {
        onNone: () => Effect.void,
        onSome: (monitor) => monitor.reportHomeUsage(usage),
      }),
    processCwds: listProcessCwds(platform),
    isOwned: orphanOwned,
    anotherInstance: anotherInstanceDatabase,
    guardRemoval: withWorkspaceLease,
  });

  const cleanupStatePath = path.join(config.stateDir, STORAGE_CLEANUP_STATE_FILE);
  /** undefined until read from `storage-cleanup.json`; null when no sweep is recorded. */
  let lastOrphanSweepAt: number | null | undefined;
  const readLastOrphanSweepAt = fs.readFileString(cleanupStatePath).pipe(
    Effect.map((text) =>
      Option.match(decodeStorageCleanupState(text), {
        onNone: () => null,
        onSome: (state) => {
          const at = Date.parse(state.orphanSweepAt);
          return Number.isFinite(at) ? at : null;
        },
      }),
    ),
    Effect.orElseSucceed(() => null),
  );
  const recordOrphanSweep = (now: number) =>
    Effect.gen(function* () {
      const temporary = `${cleanupStatePath}.tmp`;
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      yield* fs.writeFileString(
        temporary,
        encodeStorageCleanupState({
          schemaVersion: 1,
          orphanSweepAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
        }),
      );
      yield* fs.rename(temporary, cleanupStatePath);
    }).pipe(
      // Unrecorded, the next start sweeps again: slower, never unsafe.
      Effect.catch((error) => Effect.logWarning("storage cleanup state write failed", { error })),
    );
  const cleanOrphanWorktrees = Effect.fn("StorageCleanup.cleanOrphanWorktrees")(function* (
    serverSettings: ServerSettings,
    now: number,
  ) {
    if (!anyWorktreePolicy(serverSettings, (rules) => rules.worktreeOnMerge)) return;
    // Hourly at most, across restarts: each candidate can cost a pull request lookup.
    if (lastOrphanSweepAt === undefined) lastOrphanSweepAt = yield* readLastOrphanSweepAt;
    if (!orphanSweepDue(lastOrphanSweepAt, now)) return;
    lastOrphanSweepAt = now;
    yield* recordOrphanSweep(now);
    // Another instance on this base dir (a dev server) shares its worktree and
    // Scratch folders but records its threads in its own database, so their
    // folders would look unowned here: sweep only when this is the only one.
    const otherInstance = yield* anotherInstanceDatabase;
    if (otherInstance !== null) {
      yield* Effect.logInfo("storage cleanup skipped orphan worktrees: another instance", {
        database: otherInstance,
      });
      return;
    }
    // The current folders only: earlier worktree settings may name a general code
    // folder that holds worktrees made by hand or by other tools.
    const current = resolveWorktreesDirectory(
      serverSettings.worktreesDirectory,
      config.worktreesDir,
      path,
      serverSettings.worktreeLocationMode,
    );
    const roots: Array<string> = [];
    for (const directory of [
      config.worktreesDir,
      legacyStudioPathAlias(config.worktreesDir, path),
      current,
      path.resolve(config.baseDir, "scratch"),
      // A received handoff's checkout, once no project is rooted in it (1889).
      machineHandoffWorktreeParent(path, config.stateDir),
    ]) {
      if (directory === null) continue;
      const root = yield* fs.exists(directory).pipe(
        Effect.flatMap((exists) => (exists ? fs.realPath(directory) : Effect.succeed(null))),
        Effect.orElseSucceed(() => null),
      );
      if (root !== null && !isFilesystemRoot(root, path) && !roots.includes(root)) roots.push(root);
    }
    if (roots.length === 0) return;
    const candidates = yield* orphanWorktreeCandidates(roots);
    if (candidates.length === 0) return;
    const { projects } = yield* readThreads();
    const refreshedDefaultRefs = new Set<string>();
    for (const { worktreePath, gitDir } of candidates) {
      yield* Effect.gen(function* () {
        if (yield* orphanOwned(worktreePath)) return;
        if (!olderThan(yield* lastActivityAt(worktreePath, gitDir), ORPHAN_MERGED_IDLE_MS, now))
          return;
        const status = yield* git.statusDetailsLocal(worktreePath);
        if (!status.isRepo || status.hasWorkingTreeChanges) return;
        if (!(yield* untrackedNone(worktreePath))) return;
        if (yield* keptForHiddenWork(worktreePath, { nestedRepositories: false })) return;
        // `git worktree lock` keeps the whole folder, dependencies included.
        if (yield* fs.exists(path.join(gitDir, "locked"))) return;
        // A folder that stays and has nothing left to prune needs no PR lookup.
        if (
          ((yield* ignoredOnlyDependencies(worktreePath)).state === "blocked" ||
            (yield* reflogOnlyCommits(worktreePath)) > 0) &&
          ((yield* dependencyInstalls(worktreePath))?.length ?? 0) === 0
        )
          return;
        const commonDir = yield* git.execute({
          operation: "StorageCleanup.orphanCommonDir",
          cwd: worktreePath,
          args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
          maxOutputBytes: 4096,
        });
        const common = path.resolve(commonDir.stdout.trim());
        if (path.basename(common) !== ".git") return;
        const mainCheckout = path.dirname(common);
        const mainReal = yield* fs
          .realPath(mainCheckout)
          .pipe(Effect.orElseSucceed(() => mainCheckout));
        // Every project on this repo, on a folder inside it, or holding it (an
        // umbrella) must allow it; with none, the global rule decides.
        const projectIds: Array<ProjectId> = [];
        for (const project of projects) {
          // A project with no folder is on no repository.
          if (project.workspaceRoot === null) continue;
          const projectReal = yield* canonical(project.workspaceRoot);
          if (
            projectReal === mainReal ||
            inside(projectReal, mainReal) ||
            inside(mainReal, projectReal)
          )
            projectIds.push(project.id);
        }
        const allowed = (settings: ServerSettings) =>
          projectIds.length === 0
            ? resolveWorktreeCleanup(settings, null).worktreeOnMerge
            : projectIds.every((id) => resolveWorktreeCleanup(settings, id).worktreeOnMerge);
        if (!allowed(serverSettings)) return;
        const head = yield* git.resolveCommit({ cwd: worktreePath, revision: "HEAD" });
        const unpushedCommits = yield* unpushedCommitCount(
          worktreePath,
          "StorageCleanup.orphanUnpushed",
        );
        if (unpushedCommits === null) return;
        const pullRequest =
          status.branch === null
            ? null
            : yield* gitManager.branchPullRequest({ cwd: worktreePath, branch: status.branch });
        let integratedInDefault = false;
        if (pullRequest?.state === "merged" && unpushedCommits > 0) {
          const remote = yield* git.resolvePrimaryRemoteName(mainCheckout);
          const branch = yield* git.resolveDefaultBranchName(mainCheckout, remote);
          if (branch === null) return;
          const defaultRef = `refs/remotes/${remote}/${branch}`;
          if (!refreshedDefaultRefs.has(`${mainReal}\0${defaultRef}`)) {
            yield* git.fetchRemoteTrackingBranch({
              cwd: mainCheckout,
              remoteName: remote,
              remoteBranch: branch,
            });
            refreshedDefaultRefs.add(`${mainReal}\0${defaultRef}`);
          }
          const base = yield* git.resolveCommit({ cwd: worktreePath, revision: defaultRef });
          const ancestor = yield* git.execute({
            operation: "StorageCleanup.integratedBranch",
            cwd: worktreePath,
            args: ["merge-base", "--is-ancestor", head.commitSha, base.commitSha],
            allowNonZeroExit: true,
          });
          if (ancestor.exitCode !== 0 && ancestor.exitCode !== 1) return;
          integratedInDefault =
            ancestor.exitCode === 0 ||
            (yield* worktreeHasNoAdditionalChanges(
              git,
              worktreePath,
              head.commitSha,
              base.commitSha,
            ));
        }
        const idleMs = elapsedMs(yield* lastActivityAt(worktreePath, gitDir), now);
        if (idleMs === null) return;
        const facts = {
          branch: status.branch,
          hasWorkingTreeChanges: status.hasWorkingTreeChanges,
          onlyDependencyIgnores: true,
          unpushedCommits,
          pullRequestState: pullRequest?.state ?? null,
          integratedInDefault,
          idleMs,
        };
        if (!orphanWorktreeRemovable(facts)) return;
        // Neither removal nor dependency pruning may delete a repository inside it.
        if (yield* keptForHiddenWork(worktreePath, { nestedRepositories: true })) return;
        // Re-check after Git/host calls: any new change or commit cancels the removal.
        const finalStatus = yield* git.statusDetailsLocal(worktreePath);
        if (
          !finalStatus.isRepo ||
          finalStatus.hasWorkingTreeChanges ||
          finalStatus.branch !== status.branch
        )
          return;
        if (
          (yield* git.resolveCommit({ cwd: worktreePath, revision: "HEAD" })).commitSha !==
          head.commitSha
        )
          return;
        if (!(yield* untrackedNone(worktreePath))) return;
        if (yield* keptForHiddenWork(worktreePath, { nestedRepositories: false })) return;
        const ignoreResult = yield* ignoredOnlyDependencies(worktreePath);
        const keepFolder =
          ignoreResult.state === "blocked" || (yield* reflogOnlyCommits(worktreePath)) > 0;
        if (!allowed(yield* settingsService.getSettings)) return;
        // Owners last, right before removal: a thread, project, terminal or session
        // that moved in meanwhile keeps the folder.
        if (yield* orphanOwned(worktreePath)) return;
        if (yield* fs.exists(path.join(gitDir, "locked"))) return;
        if (keepFolder) {
          if (!orphanDependenciesPrunable(facts)) return;
          const realWorktree = yield* fs
            .realPath(worktreePath)
            .pipe(Effect.orElseSucceed(() => null));
          if (realWorktree === null) return;
          const installs = (yield* dependencyInstalls(worktreePath)) ?? [];
          const pruned = yield* pruneStagedDependencyInstalls({
            realMember: realWorktree,
            installs,
            fs,
            path,
            platform,
            inside: (root, target) => pathWithin(path, root, target),
            stillSafe: Effect.gen(function* () {
              if (!allowed(yield* settingsService.getSettings)) return false;
              if (yield* orphanOwned(worktreePath)) return false;
              if (yield* fs.exists(path.join(gitDir, "locked"))) return false;
              return !(yield* keptForHiddenWork(worktreePath, { nestedRepositories: false }));
            }),
          });
          if (pruned > 0)
            yield* Effect.logInfo("storage cleanup removed a finished worktree's dependencies", {
              worktreePath,
              branch: status.branch,
            });
          return;
        }
        // Set aside with `git worktree move` before final holder and content checks
        // so no process can race into the original path between verification and removal.
        const stamp = evidenceStamp(DateTime.toEpochMillis(yield* DateTime.now));
        const target = path.join(
          path.dirname(worktreePath),
          `.${path.basename(worktreePath)}.retiring-${stamp}`,
        );
        const removed = yield* retireOrphanWorktree({
          git,
          fs,
          mainCheckout,
          worktreePath,
          target,
          platform,
          stillSafe: Effect.gen(function* () {
            if (!allowed(yield* settingsService.getSettings)) return false;
            if (yield* orphanOwned(worktreePath)) return false;
            return !(yield* fs.exists(path.join(gitDir, "locked")));
          }),
          verifyMoved: (movedTarget) =>
            Effect.gen(function* () {
              const postMoveStatus = yield* git.statusDetailsLocal(movedTarget);
              if (
                !postMoveStatus.isRepo ||
                postMoveStatus.hasWorkingTreeChanges ||
                postMoveStatus.branch !== status.branch
              )
                return null;
              if (
                (yield* git.resolveCommit({ cwd: movedTarget, revision: "HEAD" })).commitSha !==
                head.commitSha
              )
                return null;
              if (!(yield* untrackedNone(movedTarget))) return null;
              if (yield* keptForHiddenWork(movedTarget, { nestedRepositories: true })) return null;
              if ((yield* reflogOnlyCommits(movedTarget)) > 0) return null;
              const postMoveIgnores = yield* ignoredOnlyDependencies(movedTarget);
              if (postMoveIgnores.state === "blocked" || postMoveIgnores.snapshot === null)
                return null;
              return {
                snapshot: postMoveIgnores.snapshot,
                requireVerifiedHolders:
                  ignoreResult.state === "rebuildable" || postMoveIgnores.state === "rebuildable",
                recheckGit: Effect.gen(function* () {
                  const recheckStatus = yield* git.statusDetailsLocal(movedTarget);
                  if (
                    !recheckStatus.isRepo ||
                    recheckStatus.hasWorkingTreeChanges ||
                    recheckStatus.branch !== status.branch
                  )
                    return false;
                  if (
                    (yield* git.resolveCommit({ cwd: movedTarget, revision: "HEAD" })).commitSha !==
                    head.commitSha
                  )
                    return false;
                  if (!(yield* untrackedNone(movedTarget))) return false;
                  const recheckIgnored = yield* git.execute({
                    operation: "StorageCleanup.recheckIgnoredFiles",
                    cwd: movedTarget,
                    args: [
                      "ls-files",
                      "--others",
                      "--ignored",
                      "--exclude-standard",
                      "--directory",
                      "-z",
                    ],
                    maxOutputBytes: 64 * 1024,
                  });
                  return (
                    !recheckIgnored.stdoutTruncated &&
                    recheckIgnored.stdout === postMoveIgnores.rawOutput
                  );
                }),
              };
            }),
        });
        if (!removed) return;
        yield* gitManager.invalidateStatus(mainCheckout);
        // The branch ref stays, so the work can be checked out again.
        yield* Effect.logInfo("storage cleanup removed orphan worktree", {
          worktreePath,
          branch: status.branch,
          pullRequest: pullRequest?.state ?? null,
        });
      }).pipe(
        (effect) => withWorkspaceLease(worktreePath, effect),
        Effect.catch((error) =>
          Effect.logInfo("storage cleanup skipped orphan worktree", { worktreePath, error }),
        ),
      );
    }
  });

  const cleanFiles = Effect.fn("StorageCleanup.cleanFiles")(function* (
    root: string,
    days: number | null,
    now: number,
    rotatedLogs: boolean,
  ) {
    if (days === null || !(yield* fs.exists(root))) return;
    const realRoot = yield* fs.realPath(root);
    if (realRoot !== path.resolve(root)) return;
    const visit = Effect.fn("StorageCleanup.visitFiles")(function* (
      directory: string,
    ): Effect.fn.Return<void, PlatformError | ServerSettingsError> {
      for (const name of yield* fs.readDirectory(directory)) {
        const target = path.join(directory, name);
        if ((yield* fs.realPath(target)) !== target || !inside(realRoot, target)) continue;
        const stat = yield* fs.stat(target);
        if (stat.type === "Directory" && rotatedLogs) {
          yield* visit(target);
        } else if (
          stat.type === "File" &&
          (!rotatedLogs ||
            removableLogFile(path.relative(realRoot, target).split(path.sep).join("/")))
        ) {
          const modified = Option.getOrNull(stat.mtime);
          if (modified !== null && modified.getTime() < now - days * DAY_MS) {
            const current = (yield* settingsService.getSettings).storageCleanup;
            if ((rotatedLogs ? current.logsAfterDays : current.browserArtifactsAfterDays) !== days)
              return;
            yield* fs.remove(target);
          }
        }
      }
    });
    yield* visit(realRoot);
  });

  /**
   * Review and scratch clones of registered projects' repositories whose work
   * is merged (mergedCloneSweep.ts, `specweave-studio clones sweep`). Hourly at
   * most: each candidate costs several git commands and maybe a pull request
   * lookup. Every clone is logged with what happened to it and why.
   */
  let lastMergedCloneSweepAt = Number.NEGATIVE_INFINITY;
  const cleanMergedClones = Effect.fn("StorageCleanup.cleanMergedClones")(function* (
    serverSettings: ServerSettings,
    now: number,
  ) {
    if (!serverSettings.storageCleanup.removeMergedClones) return;
    if (now - lastMergedCloneSweepAt < MERGED_CLONE_SWEEP_INTERVAL_MS) return;
    lastMergedCloneSweepAt = now;
    // As for orphan worktrees: another instance's threads are not in this database.
    const otherInstance = yield* anotherInstanceDatabase;
    if (otherInstance !== null) {
      yield* Effect.logInfo("storage cleanup skipped merged clones: another instance", {
        database: otherInstance,
      });
      return;
    }
    const projects = yield* sql.unsafe<{
      readonly workspace_root: string;
      readonly workspace_settings_json: string | null;
    }>(CLONE_SWEEP_PROJECTS_SQL);
    const registered = yield* Effect.promise(() => registeredRepositories(projects));
    const excludeRoots = excludedCloneSweepRoots(config.baseDir);
    const foldCase = casesFoldOn(platform);
    const worktreeRoots = managedWorktreesDirectories(
      serverSettings,
      config.worktreesDir,
      path,
    ).filter((root) => isSafeManagedWorktreeRoot(root, config.baseDir, foldCase));
    const canApply = Effect.gen(function* () {
      if (!(yield* settingsService.getSettings).storageCleanup.removeMergedClones) return false;
      return (yield* anotherInstanceDatabase) === null;
    });
    const readContext = Effect.gen(function* () {
      const bindings = yield* readBindings;
      const terminalPaths = [...liveTerminals.values()]
        .flatMap((entries) => [...entries.values()])
        .filter((t) => t.status === "starting" || t.status === "running")
        .map((t) => ({ paths: [path.resolve(t.cwd)], owner: `terminal of thread ${t.threadId}` }));
      return {
        registeredRemotes: registered.remotes,
        sourceTreeNames: registered.sourceTreeNames,
        livePaths: [...cloneSweepLivePaths(bindings, registered.checkouts), ...terminalPaths],
        processCwds: yield* listProcessCwds(platform),
        now: yield* Clock.currentTimeMillis,
        foldCase,
        excludeRoots,
        worktreeRoots,
        mergedPullRequest: ghMergedPullRequest,
      } satisfies CloneSweepContext;
    });
    const context = yield* readContext;
    const decisions = yield* Effect.promise(() =>
      planCloneSweep(
        cloneSweepRoots(config.baseDir, registered.projectRoots, worktreeRoots),
        context,
        {
          sourceTreeNames: registered.sourceTreeNames,
          worktreeRoots,
          excludeRoots,
        },
      ),
    );
    for (const decision of decisions) {
      if (decision.action !== "remove") {
        yield* Effect.logInfo("merged clone sweep kept", {
          path: decision.path,
          reason: decision.reason,
        });
        const prune = yield* Effect.promise(() => decideDependencyPrune(decision, context));
        if (prune?.action !== "prune") continue;
        if (!(yield* canApply)) return;
        const current = yield* readContext;
        const pruned = yield* Effect.promise(() => pruneDependencies(decision, current));
        yield* Effect.logInfo(`merged clone sweep dependencies ${pruned.result}`, {
          path: decision.path,
          reason: prune.reason,
          installs: pruned.removed.length,
          ...(pruned.detail === undefined ? {} : { detail: pruned.detail }),
        });
        continue;
      }
      if (!(yield* canApply)) return;
      const fresh = yield* readContext;
      const removal = yield* Effect.promise(() => removeClone(decision, fresh));
      yield* Effect.logInfo(`merged clone sweep ${removal.result}`, {
        path: decision.path,
        reason: decision.reason,
        ...(removal.detail === undefined ? {} : { detail: removal.detail }),
      });
    }
    const heavyCheckPaths = machineHeavyCheckPaths();
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const verifyPrunes = yield* Effect.promise(() =>
      planVerificationCopyDependencyPrunes(config.baseDir, {
        livePaths: context.livePaths,
        processCwds: context.processCwds,
        now: context.now,
        foldCase: context.foldCase,
        heavyCheckPaths,
      }),
    );
    for (const verifyPrune of verifyPrunes) {
      if (verifyPrune.action !== "prune") {
        yield* Effect.logInfo("verify copy dependency prune kept", {
          path: verifyPrune.copy,
          reason: verifyPrune.reason,
        });
        continue;
      }
      if (!(yield* canApply)) return;
      const current = yield* readContext;
      const pruned = yield* Effect.promise(() =>
        pruneVerificationCopyDependencies(verifyPrune.copy, {
          livePaths: current.livePaths,
          processCwds: current.processCwds,
          now: current.now,
          foldCase: current.foldCase,
          heavyCheckPaths,
          refreshContext: () =>
            runPromise(
              Effect.gen(function* () {
                if (!(yield* canApply))
                  return { abortReason: "cleanup disabled or another instance active" };
                const locked = yield* readContext;
                return {
                  livePaths: locked.livePaths,
                  processCwds: locked.processCwds,
                  now: locked.now,
                };
              }),
            ),
        }),
      );
      yield* Effect.logInfo(`verify copy dependencies ${pruned.result}`, {
        path: verifyPrune.copy,
        reason: verifyPrune.reason,
        installs: pruned.removed.length,
        ...(pruned.detail === undefined ? {} : { detail: pruned.detail }),
      });
    }
  });

  const worktreeSweep = yield* makeWorktreeCleanupSweep({
    liveTerminals: () => [...liveTerminals.values()].flatMap((entries) => [...entries.values()]),
    sharedWithAnotherInstance: anotherInstanceDatabase.pipe(
      Effect.map((database) => database !== null),
    ),
  });

  /** Leftover download files in each checks copy (`<baseDir>/verify/*`), one item per copy. */
  const interruptedDownloads = (now: number) =>
    Effect.sync(() =>
      collectInterruptedDownloads(config.baseDir, now, SWEEP_STALE_PACK_MS).map(
        ({ copy, count, bytes }): StorageCleanupPlanItem => ({
          kind: "interrupted-downloads",
          path: copy,
          action: "remove",
          reason: "interrupted-downloads",
          detail: count === 1 ? "1 leftover file" : `${count} leftover files`,
          bytes,
          threadId: null,
          threadTitle: null,
          threadCount: 0,
        }),
      ),
    );
  /** Removes them; one item per checks copy, as the plan lists them, with the files' summed size. */
  const removeInterruptedDownloads = (now: number) =>
    Effect.sync(() => sweepInterruptedDownloads(config.baseDir, now, SWEEP_STALE_PACK_MS)).pipe(
      Effect.tap(({ removed, files }) =>
        files === 0
          ? Effect.void
          : Effect.logInfo("storage cleanup removed leftover download files", {
              copies: removed.length,
              files,
              bytes: removed.reduce((total, item) => total + item.bytes, 0),
            }),
      ),
      Effect.map(({ removed }) => removed),
    );

  const scope = new SweepScope();
  const lowDiskBackoff = new LowDiskBackoff();
  /** Set by `start`: sweeps before it are left to the first scheduled one. */
  let sweepsNotBefore = Number.NEGATIVE_INFINITY;
  /** A scheduled sweep is queued and has not started; later requests join it. */
  let sweepWaiting = false;
  const sweep = Effect.fn("StorageCleanup.sweep")(function* (
    request: Exclude<SweepRequest, { readonly kind: "plan" | "job" }>,
    removed: Array<RemovedItem>,
  ) {
    if (request.kind === "scheduled") sweepWaiting = false;
    // What this sweep covers: every folder, or the folders of the chats events named.
    const onlyThreads = request.kind === "scheduled" ? scope.take() : null;
    const now = yield* Clock.currentTimeMillis;
    if (request.kind !== "now" && now < sweepsNotBefore) {
      yield* Effect.logDebug("storage cleanup deferred until startup settles", {
        remainingMs: sweepsNotBefore - now,
      });
      return;
    }
    const serverSettings = yield* settingsService.getSettings;
    const settings = serverSettings.storageCleanup;
    // Read once per sweep: the chat worktree pass and, for "Clean up now", the
    // leftover downloads skip together, as the plan does.
    const otherInstance = yield* anotherInstanceDatabase;
    if (otherInstance !== null)
      yield* Effect.logInfo("storage cleanup skipped chat worktrees: another instance", {
        database: otherInstance,
      });
    if (otherInstance === null && worktreeRulesOn(serverSettings)) {
      const worktrees = yield* worktreeSweep(
        "apply",
        serverSettings,
        now,
        onlyThreads === null ? {} : { onlyThreads },
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("worktree cleanup failed", { cause }).pipe(Effect.as(null)),
        ),
      );
      if (worktrees !== null) removed.push(...worktrees.removed);
    }
    // A pass for some chats looks at their folders and nothing else.
    if (onlyThreads !== null) return;
    if (request.kind !== "now" || otherInstance === null)
      removed.push(
        ...(yield* removeInterruptedDownloads(now).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("leftover download cleanup failed", { cause }).pipe(
              Effect.as([] as ReadonlyArray<RemovedItem>),
            ),
          ),
        )),
      );
    // "Clean up now" removes only what the plan lists, so its result names
    // everything it removed. The scheduled sweeps run the passes below.
    if (request.kind === "now") return;
    // A pass over every folder that removed nothing: low disk gains nothing from another soon.
    lowDiskBackoff.notePass(removed.length, yield* Clock.currentTimeMillis);
    yield* cleanOrphanWorktrees(serverSettings, now).pipe(
      Effect.catch((error) => Effect.logWarning("orphan worktree cleanup failed", { error })),
    );
    yield* cleanMergedClones(serverSettings, now).pipe(
      Effect.catch((error) => Effect.logWarning("merged clone cleanup failed", { error })),
    );
    yield* cleanFiles(
      config.browserArtifactsDir,
      settings.browserArtifactsAfterDays,
      now,
      false,
    ).pipe(
      Effect.catch((error) => Effect.logWarning("browser artifact cleanup failed", { error })),
    );
    yield* cleanFiles(config.logsDir, settings.logsAfterDays, now, true).pipe(
      Effect.catch((error) => Effect.logWarning("rotated log cleanup failed", { error })),
    );
    // Old pre-update database copies, hourly (1767): logs what it removed and what it left.
    if (Option.isSome(backupRetention)) yield* backupRetention.value.pruneWhenDue;
    // Last: it measures what the cleanups above left.
    yield* homeUsage
      .run(serverSettings, now)
      .pipe(Effect.catch((error) => Effect.logWarning("app folder check failed", { error })));
  });
  /** A plan that could not be made: nothing listed, and the reason a person reads. */
  const emptyPlan = (now: number, failed: string): StorageCleanupPlan => ({
    checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
    items: [],
    removableBytes: 0,
    complete: false,
    failed,
  });
  const FAILED_OTHER_INSTANCE =
    "Another copy of the app keeps its chats in this folder, so no worktree is checked or removed here.";
  const FAILED_ERROR = "The check stopped on an error; nothing was removed.";
  const FAILED_CLOSED = "The app is shutting down; check again after it restarts.";
  const FAILED_WORKTREES = "Chat worktrees could not be checked, so none of them is listed.";
  const FAILED_DOWNLOADS = "Leftover download files could not be checked.";
  /**
   * What a sweep would do with each chat worktree and leftover download right
   * now. A part that failed or was skipped leaves `complete` false, so an empty
   * list is never shown as "nothing to remove".
   */
  const makePlan = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    // As in the sweep: another instance's chats are not in this database, so
    // none of these folders can be judged here. Nothing is listed.
    const otherInstance = yield* anotherInstanceDatabase;
    if (otherInstance !== null) {
      yield* Effect.logInfo(
        "storage cleanup plan skipped: another instance of the app uses this folder",
        { database: otherInstance },
      );
      return emptyPlan(now, FAILED_OTHER_INSTANCE);
    }
    const serverSettings = yield* settingsService.getSettings;
    const worktrees = yield* worktreeSweep("plan", serverSettings, now).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("storage cleanup plan could not check chat worktrees", { cause }).pipe(
          Effect.as({ items: [], complete: false }),
        ),
      ),
    );
    const downloads = yield* interruptedDownloads(now).pipe(
      Effect.map((items) => ({ items, complete: true })),
      Effect.catchCause((cause) =>
        Effect.logWarning("storage cleanup plan could not check leftover downloads", {
          cause,
        }).pipe(Effect.as({ items: [] as ReadonlyArray<StorageCleanupPlanItem>, complete: false })),
      ),
    );
    const items = [...worktrees.items, ...downloads.items];
    return {
      checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
      items,
      removableBytes: items.reduce(
        (total, item) => total + (item.action === "remove" ? (item.bytes ?? 0) : 0),
        0,
      ),
      complete: worktrees.complete && downloads.complete,
      // The worktree pass lists nothing and is incomplete only when it could
      // not read the chats or their folders' owners: a pass that ran lists
      // every folder it found, and with none it is complete.
      ...(worktrees.items.length === 0 && !worktrees.complete
        ? { failed: FAILED_WORKTREES }
        : !downloads.complete
          ? { failed: FAILED_DOWNLOADS }
          : {}),
    } satisfies StorageCleanupPlan;
  }).pipe(
    // A plan that could not be made is empty and incomplete, never an error page.
    Effect.catchCause((cause) =>
      Effect.logWarning("storage cleanup plan failed", { cause }).pipe(
        Effect.andThen(Clock.currentTimeMillis),
        Effect.map((now) => emptyPlan(now, FAILED_ERROR)),
      ),
    ),
  );
  // Requests still waiting for an answer; the service closing answers them.
  const waitingPlans = new Set<Deferred.Deferred<StorageCleanupPlan>>();
  const waitingRuns = new Set<Deferred.Deferred<ReadonlyArray<RemovedItem>>>();
  let closed = false;
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closed = true;
      const now = yield* Clock.currentTimeMillis;
      for (const done of waitingPlans) yield* Deferred.succeed(done, emptyPlan(now, FAILED_CLOSED));
      for (const done of waitingRuns) yield* Deferred.succeed(done, []);
    }),
  );
  // One worker runs sweeps and plans in turn: a plan fetches default branches
  // and asks hosts, and beside a sweep the two would fetch the same refs.
  const worker = yield* makeDrainableWorker((request: SweepRequest) => {
    if (request.kind === "job") return request.run;
    if (request.kind === "plan")
      return makePlan.pipe(
        Effect.flatMap((made) => Deferred.succeed(request.done, made)),
        Effect.asVoid,
      );
    const removed: Array<RemovedItem> = [];
    return sweep(request, removed).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) => Effect.logWarning("storage cleanup failed", { cause }),
      ),
      // "Clean up now" always gets an answer, with whatever was removed before a failure.
      Effect.ensuring(
        request.kind === "now" ? Deferred.succeed(request.done, removed) : Effect.void,
      ),
    );
  });
  // Settings > Machines > Storage > Reclaim (1767): its checks and removals run on this worker too.
  const reclaim = yield* makeStorageReclaim({
    enqueue: (run) => worker.enqueue({ kind: "job", run }),
    settings: settingsService.getSettings,
    anotherInstance: anotherInstanceDatabase,
    worktreeRulesOn,
    worktreeSweep,
    backups: backupRetention,
    homeUsage,
  });
  /** Queues a sweep unless one is already waiting to start: requests collapse into it. */
  const enqueueSweep = Effect.suspend(() => {
    if (sweepWaiting) return Effect.void;
    sweepWaiting = true;
    return worker.enqueue({ kind: "scheduled" });
  });
  /** A sweep of every folder: the schedule, a settings change, low disk. */
  const requestSweep = Effect.suspend(() => {
    scope.addAll();
    return enqueueSweep;
  });

  // Events ask through a one-slot queue: a burst while a sweep waits its turn
  // becomes one more sweep, at most every EVENT_SWEEP_INTERVAL_MS.
  const eventSignals = yield* Queue.sliding<true>(1);
  /** What the events since the last event sweep asked for. */
  const eventScope = new SweepScope();
  const requestEventSweep = (threadId: string | null) =>
    Effect.suspend(() => {
      if (threadId === null) eventScope.addAll();
      else eventScope.addThread(threadId);
      return Queue.offer(eventSignals, true).pipe(Effect.asVoid);
    });
  let lastEventSweepAt = Number.NEGATIVE_INFINITY;
  const eventSweeps = Queue.take(eventSignals).pipe(
    Effect.andThen(Clock.currentTimeMillis),
    Effect.flatMap((now) => {
      const wait = lastEventSweepAt + EVENT_SWEEP_INTERVAL_MS - now;
      return wait > 0 ? Effect.sleep(Duration.millis(wait)) : Effect.void;
    }),
    Effect.andThen(Clock.currentTimeMillis),
    Effect.flatMap((now) => {
      lastEventSweepAt = now;
      const asked = eventScope.take();
      if (asked === null) scope.addAll();
      else for (const threadId of asked) scope.addThread(threadId);
      return scope.empty ? Effect.void : enqueueSweep;
    }),
    // The interval counts from the end of the sweep: a sweep longer than the
    // interval is not followed by the next one at once.
    Effect.andThen(worker.drain),
    Effect.andThen(Clock.currentTimeMillis),
    Effect.map((now) => {
      lastEventSweepAt = now;
    }),
    Effect.forever,
  );
  const mergedPullRequests = new MergedPullRequests();

  const start = Effect.fn("StorageCleanup.start")(function* () {
    const unsubscribe = yield* terminals.subscribeMetadata((event) =>
      Effect.sync(() => {
        if (event.type === "snapshot") {
          liveTerminals.clear();
          for (const terminal of event.terminals) noteTerminal(terminal);
        } else if (event.type === "upsert") {
          noteTerminal(event.terminal);
        } else {
          const threadTerminals = liveTerminals.get(event.threadId);
          threadTerminals?.delete(event.terminalId);
          if (threadTerminals?.size === 0) liveTerminals.delete(event.threadId);
        }
      }),
    );
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
    // The last measurement, read from its own file: no walk at startup.
    yield* homeUsage.restore;
    const changes = yield* settingsService.subscribeChanges;
    const events = engine.streamDomainEvents;
    let lastSettings = yield* settingsService.getSettings.pipe(Effect.orDie);
    sweepsNotBefore = (yield* Clock.currentTimeMillis) + STARTUP_SWEEP_DELAY_MS;
    yield* forkParked(
      Effect.sleep(Duration.millis(STARTUP_SWEEP_DELAY_MS)).pipe(
        Effect.andThen(
          requestSweep.pipe(Effect.andThen(worker.drain), Effect.repeat(Schedule.spaced("1 hour"))),
        ),
        Effect.asVoid,
      ),
    );
    yield* forkParked(eventSweeps);
    yield* forkParked(
      Stream.runForEach(changes, (settings) => {
        if (
          Equal.equals(settings.storageCleanup, lastSettings.storageCleanup) &&
          Equal.equals(settings.worktreeCleanup, lastSettings.worktreeCleanup) &&
          sameProjectWorktreePolicies(settings, lastSettings)
        )
          return Effect.void;
        lastSettings = settings;
        return requestSweep;
      }),
    );
    // Merges recorded before this start are old news; the first scheduled sweep
    // covers them. Unreadable, the set starts empty: at most one extra sweep.
    // Restore just the links. Full worktree safety checks stay in the sweep.
    const known = yield* projections
      .getThreadsWithPullRequests(undefined, { includeArchived: true })
      .pipe(Effect.orElseSucceed(() => []));
    for (const thread of known) mergedPullRequests.note(thread.id, thread.pullRequests ?? []);
    yield* forkParked(
      Stream.runForEach(events, (event) => {
        const threadId = sweepThreadAfterEvent(
          event,
          lastSettings,
          mergedPullRequests,
          worktreeRulesOn(lastSettings),
        );
        return threadId === null ? Effect.void : requestEventSweep(threadId);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Storage cleanup event stream failed", { cause }),
        ),
      ),
    );
    // Low disk asks for a sweep once, when the level leaves "ok".
    if (Option.isSome(diskSpace)) {
      let lastLevel = "ok";
      yield* forkParked(
        Stream.runForEach(diskSpace.value.changes, (status) => {
          const turnedLow = lastLevel === "ok" && status.level !== "ok";
          lastLevel = status.level;
          if (status.level === "ok") lowDiskBackoff.reset();
          if (!turnedLow) return Effect.void;
          // Unless the sweeps before it removed nothing (`LowDiskBackoff`).
          return Clock.currentTimeMillis.pipe(
            Effect.flatMap((now) =>
              lowDiskBackoff.allows(now)
                ? requestEventSweep(null)
                : Effect.logDebug(
                    "storage cleanup skipped a low-disk sweep: the last removed nothing",
                  ),
            ),
          );
        }),
      );
    }
  });

  /** The plan, made by the worker after whatever sweep is running. */
  const plan = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const done = yield* Deferred.make<StorageCleanupPlan>();
    // Checked and recorded in one step, so closing either sees this request or stops it here.
    if (closed) return emptyPlan(now, FAILED_CLOSED);
    waitingPlans.add(done);
    yield* worker.enqueue({ kind: "plan", done });
    return yield* Deferred.await(done).pipe(
      Effect.ensuring(Effect.sync(() => waitingPlans.delete(done))),
    );
  });
  const cleanNow = Effect.gen(function* () {
    const done = yield* Deferred.make<ReadonlyArray<RemovedItem>>();
    if (closed) yield* Deferred.succeed(done, []);
    else {
      waitingRuns.add(done);
      yield* worker.enqueue({ kind: "now", done });
    }
    const removed = yield* Deferred.await(done).pipe(
      Effect.ensuring(Effect.sync(() => waitingRuns.delete(done))),
    );
    return {
      removed: removed.map((item) => item.path),
      removedBytes: removed.reduce((total, item) => total + (item.bytes ?? 0), 0),
      plan: yield* plan,
    } satisfies StorageCleanupRunResult;
  });
  return {
    start,
    drain: worker.drain,
    /** Runs one sweep now and waits for it to finish. */
    runOnce: requestSweep.pipe(Effect.andThen(worker.drain)),
    /** What a sweep would do right now. Removes nothing. */
    plan,
    /** Removes what the plan lists now, whatever the startup delay, and reports it. */
    cleanNow,
    reclaim: reclaim.get,
    runReclaim: reclaim.run,
  };
});

/** The storage cleanup of this server: its sweeps, its dry-run plan and "Clean up now". */
export class StorageCleanupService extends Context.Service<
  StorageCleanupService,
  {
    readonly start: () => Effect.Effect<void, ServerSettingsError, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
    readonly runOnce: Effect.Effect<void>;
    readonly plan: Effect.Effect<StorageCleanupPlan>;
    readonly cleanNow: Effect.Effect<StorageCleanupRunResult>;
    /** Settings > Machines > Storage > Reclaim: held, safe and offered per category. Removes nothing. */
    readonly reclaim: Effect.Effect<StorageReclaim>;
    readonly runReclaim: (input: StorageReclaimRunInput) => Effect.Effect<StorageReclaimRunResult>;
  }
>()("specweave-studio/storageCleanup/StorageCleanupService") {}

export const layer = Layer.effect(StorageCleanupService, make);

/** Builds the service and starts its sweeps. */
export const layerStart = Layer.effectDiscard(
  Effect.gen(function* () {
    const service = yield* StorageCleanupService;
    yield* service.start();
  }),
).pipe(Layer.provideMerge(layer));
