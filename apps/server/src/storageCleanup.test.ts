import { describe, expect, it } from "vite-plus/test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectVitest from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type ServerSettings,
  type StorageStatus,
} from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "./config.ts";
import * as GitManager from "./git/GitManager.ts";
import * as DiskSpaceMonitor from "./observability/DiskSpaceMonitor.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as Settings from "./serverSettings.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import {
  storageCleanupActivityAt,
  storageCleanupThreadIdle,
  WorktreeSweepProcessCwds,
} from "./worktreeCleanupSweep.ts";

const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

function at(offsetMs: number): DateTime.Utc {
  return DateTime.makeUnsafe(NOW_MS + offsetMs);
}

function shell(overrides: Partial<OrchestrationV2ThreadShell> = {}): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make("thread-1"),
    projectId: ProjectId.make("project-1"),
    title: "Thread",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make("thread-1"),
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: at(-30 * DAY_MS),
    updatedAt: at(-10 * DAY_MS),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

describe("V2 storage cleanup eligibility", () => {
  const candidate = () => shell({ branch: "feature", worktreePath: "/worktrees/feature" });

  it("allows an idle worktree and rejects the project checkout", () => {
    expect(storageCleanupThreadIdle(candidate(), NOW_MS)).toBe(true);
    expect(storageCleanupThreadIdle(shell(), NOW_MS)).toBe(false);
  });

  it.each(["running", "starting", "preparing", "waiting", "queued"] as const)(
    "retains a worktree while its thread is %s",
    (status) => {
      expect(storageCleanupThreadIdle(candidateWithStatus(status), NOW_MS)).toBe(false);
    },
  );

  it("retains an active run even if the shell status is idle", () => {
    expect(
      storageCleanupThreadIdle({ ...candidate(), activeRunId: RunId.make("run") }, NOW_MS),
    ).toBe(false);
  });

  it("retains a queued prompt before the new run has been projected", () => {
    expect(
      storageCleanupThreadIdle({ ...candidate(), latestUserMessageAt: at(-1_000) }, NOW_MS),
    ).toBe(false);
  });

  it("uses V2 run activity instead of metadata refreshes for retention", () => {
    const thread = candidate();
    const runTime = at(-3 * DAY_MS);
    expect(
      storageCleanupActivityAt({ ...thread, latestRunCompletedAt: runTime, updatedAt: at(0) }),
    ).toBe(DateTime.toEpochMillis(runTime));
  });

  it("has no activity time when no reading is known, so it is never old", () => {
    const thread = {
      ...candidate(),
      createdAt: undefined,
    } as unknown as OrchestrationV2ThreadShell;
    expect(storageCleanupActivityAt(thread)).toBeNull();
  });

  function candidateWithStatus(status: OrchestrationV2ThreadShell["status"]) {
    return { ...candidate(), status };
  }
});

const cleanupLayer = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "studio-cleanup-test-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

const PROJECT_ID = ProjectId.make("project-1");

/**
 * A real repository with a local origin, linked worktrees under the managed
 * worktrees folder, and every PR reported merged. Threads are written to both
 * the shell snapshot and the ownership tables, as the projections keep them.
 */
const cleanupFixture = Effect.gen(function* () {
  yield* TestClock.setTime(NOW_MS);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const config = yield* ServerConfig.ServerConfig;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "studio-clean-" }));
  const origin = path.join(root, "origin.git");
  const repo = path.join(root, "repo");
  const run = (cwd: string, args: ReadonlyArray<string>) =>
    git.execute({ operation: "test", cwd, args });
  yield* run(root, ["init", "--bare", "-b", "main", origin]);
  yield* fs.makeDirectory(repo);
  yield* run(repo, ["init", "-b", "main"]);
  yield* run(repo, ["config", "user.name", "Cleanup test"]);
  yield* run(repo, ["config", "user.email", "test@example.invalid"]);
  yield* fs.writeFileString(path.join(repo, "file.txt"), "committed\n");
  yield* run(repo, ["add", "."]);
  yield* run(repo, ["commit", "-m", "fixture"]);
  yield* run(repo, ["remote", "add", "origin", origin]);
  yield* run(repo, ["push", "origin", "main"]);
  yield* run(repo, ["remote", "set-head", "origin", "main"]);
  yield* sql`CREATE TABLE projection_projects (workspace_root TEXT, deleted_at TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT, deleted_at TEXT, archived_at TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_effect_outbox (thread_id TEXT, status TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_provider_sessions (payload_json TEXT, status TEXT, thread_id TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_runs (thread_id TEXT, status TEXT)`;
  yield* sql`INSERT INTO projection_projects VALUES (${repo}, NULL)`;
  const worktreesRoot = yield* fs.realPath(config.worktreesDir);
  // The managed worktrees folder reached through a symlinked parent, like a
  // linked drive or macOS /var. Threads may record either spelling.
  const linkedRoot = path.join(root, "linked-worktrees");
  yield* fs.symlink(worktreesRoot, linkedRoot);
  const addWorktree = (branch: string, options?: { readonly linked?: boolean }) =>
    Effect.gen(function* () {
      const worktree = path.join(options?.linked ? linkedRoot : worktreesRoot, "repo", branch);
      yield* run(repo, ["worktree", "add", "-b", branch, worktree]);
      return worktree;
    });
  const realSpelling = (worktree: string) =>
    path.join(worktreesRoot, path.relative(linkedRoot, worktree));
  const threads: Array<OrchestrationV2ThreadShell> = [];
  const addThread = (
    id: string,
    branch: string,
    worktreePath: string,
    state: "open" | "settled" | "archived",
    ageMs: number = state === "open" ? HOUR_MS : 2 * DAY_MS,
  ) =>
    Effect.gen(function* () {
      const doneAt = at(-ageMs);
      const doneIso = DateTime.formatIso(doneAt);
      const thread = shell({
        id: ThreadId.make(id),
        projectId: PROJECT_ID,
        title: id,
        branch,
        worktreePath,
        latestRunCompletedAt: doneAt,
        ...(state === "settled" ? { settledOverride: "settled", settledAt: doneAt } : {}),
        ...(state === "archived" ? { archivedAt: doneAt } : {}),
      });
      threads.push(thread);
      yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES (${id}, ${JSON.stringify({
        worktreePath,
        projectId: PROJECT_ID,
        title: id,
        settledOverride: thread.settledOverride,
        archivedAt: state === "archived" ? doneIso : null,
      })}, NULL, ${state === "archived" ? doneIso : null})`;
    });
  const removed: Array<string> = [];
  const hooks = {
    onPullRequest: Effect.void as Effect.Effect<unknown, SqlError>,
    pullRequestState: (_branch: string): "open" | "closed" | "merged" => "merged",
    /** The branch of every pull request lookup, in order. */
    lookups: [] as Array<string>,
    /** Times the worktree pass read the folder named by `watched`: once per sweep. */
    watched: null as string | null,
    watchedReads: 0,
    startupReads: [] as string[],
    /** The chat list cannot be read, as when the projection store fails. */
    threadsUnreadable: false,
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      storageCleanup: {
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        worktreeAfterDays: null,
        worktreeOnMerge: true,
        worktreeOnDelete: false,
        worktreeUnchanged: false,
      },
    } as ServerSettings,
  };
  const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
  const disk = yield* Queue.unbounded<StorageStatus>();
  const provideCleanup = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | ServerConfig.ServerConfig
      | Settings.ServerSettingsService
      | ProjectStore.ProjectStoreV2
      | Orchestrator.OrchestratorV2
      | ProjectionStore.ProjectionStoreV2
      | SqlClient.SqlClient
      | GitVcsDriver.GitVcsDriver
      | GitManager.GitManager
      | TerminalManager.TerminalManager
      | FileSystem.FileSystem
      | Path.Path
      | Scope.Scope
    >,
  ) =>
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(Settings.ServerSettingsService)({
            getSettings: Effect.sync(() => hooks.settings),
            subscribeChanges: Effect.succeed(Stream.never),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            listShells: () => Effect.succeed([{ id: PROJECT_ID, workspaceRoot: repo }] as never),
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.fromQueue(events) }),
          Layer.mock(DiskSpaceMonitor.DiskSpaceMonitor)({
            current: Effect.succeed(Option.none()),
            changes: Stream.fromQueue(disk),
            reportHomeUsage: () => Effect.void,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadsWithPullRequests: (_, options) =>
              Effect.suspend(() => {
                hooks.startupReads.push(options?.includeArchived ? "all links" : "active links");
                if (hooks.threadsUnreadable)
                  return Effect.fail(new ProjectionStore.ProjectionStoreSetupError({}));
                return Effect.succeed(
                  threads.filter(
                    (thread) =>
                      thread.deletedAt === null &&
                      (options?.includeArchived || thread.archivedAt === null) &&
                      (thread.pullRequests?.length ?? 0) > 0,
                  ),
                );
              }),
            getShellSnapshot: (options) => {
              hooks.startupReads.push("full snapshot");
              return (
                hooks.threadsUnreadable ? Effect.fail("projection store unavailable") : Effect.void
              ).pipe(
                Effect.as({
                  schemaVersion: 1,
                  snapshotSequence: 0,
                  // As the store answers: archived chats come under `archivedThreads`.
                  threads:
                    options?.location === "archive"
                      ? []
                      : threads.filter((thread) => thread.archivedAt === null),
                  archivedThreads: threads.filter((thread) => thread.archivedAt !== null),
                }),
              ) as never;
            },
          }),
          Layer.mock(GitManager.GitManager)({
            branchPullRequest: (input) =>
              Effect.sync(() => hooks.lookups.push(input.branch)).pipe(
                Effect.andThen(Effect.suspend(() => hooks.onPullRequest)),
                Effect.orDie,
                Effect.map(() => ({ state: hooks.pullRequestState(input.branch) }) as never),
              ),
            invalidateStatus: () => Effect.void,
          }),
          Layer.mock(TerminalManager.TerminalManager)({
            subscribeMetadata: () => Effect.succeed(() => undefined),
          }),
        ),
      ),
      Effect.provideService(GitVcsDriver.GitVcsDriver, {
        ...git,
        statusDetailsLocal: (cwd) =>
          Effect.sync(() => {
            if (cwd === hooks.watched) hooks.watchedReads += 1;
          }).pipe(Effect.andThen(git.statusDetailsLocal(cwd))),
        removeWorktree: (input) =>
          Effect.sync(() =>
            removed.push(input.path.replace(/\/\.([^/]+)\.retiring-\d{8}-\d{6}$/, "/$1")),
          ).pipe(Effect.andThen(git.removeWorktree(input))),
      }),
      // No process of this machine works in the test's folders.
      Effect.provideService(WorktreeSweepProcessCwds, Effect.succeed([])),
    );
  /** A sweep by a freshly made service, as after a restart. */
  const sweep = provideCleanup(
    StorageCleanup.make.pipe(Effect.flatMap((cleanup) => cleanup.runOnce)),
  );
  /** A freshly made service, started as the server starts it. */
  const started = provideCleanup(
    StorageCleanup.make.pipe(Effect.tap((cleanup) => cleanup.start())),
  );
  return {
    fs,
    path,
    sql,
    config,
    repo,
    run,
    addWorktree,
    realSpelling,
    addThread,
    removed,
    threads,
    hooks,
    events,
    disk,
    sweep,
    started,
  };
});

describe("storage cleanup keeps folders of open threads", () => {
  EffectVitest.it.effect(
    "keeps an open thread's merged worktree and removes settled and archived ones",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const open = yield* f.addWorktree("open-merged");
        const settled = yield* f.addWorktree("settled-merged");
        const archived = yield* f.addWorktree("archived-merged");
        yield* f.addThread("open", "open-merged", open, "open");
        yield* f.addThread("settled", "settled-merged", settled, "settled");
        yield* f.addThread("archived", "archived-merged", archived, "archived");
        yield* f.sweep;
        expect(yield* f.fs.exists(open)).toBe(true);
        expect(yield* f.fs.exists(settled)).toBe(false);
        expect(yield* f.fs.exists(archived)).toBe(false);
        expect(f.removed.toSorted()).toEqual([archived, settled].toSorted());
        // The branch stays so the checkout can be recreated.
        for (const branch of ["settled-merged", "archived-merged"])
          expect((yield* f.run(f.repo, ["rev-parse", "--verify", branch])).exitCode).toBe(0);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps a settled merged worktree inside the 2-day reopen window and removes it after 2 days",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const fresh = yield* f.addWorktree("fresh-settled");
        yield* f.addThread("fresh", "fresh-settled", fresh, "settled", DAY_MS);
        yield* f.sweep;
        expect(yield* f.fs.exists(fresh)).toBe(true);
        expect(f.removed).toEqual([]);
        yield* TestClock.adjust(DAY_MS);
        yield* f.sweep;
        expect(yield* f.fs.exists(fresh)).toBe(false);
        expect(f.removed).toEqual([fresh]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "removes a settled worktree with verified gitignored build outputs but keeps .artifacts or secrets inside dist",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.makeDirectory(f.path.join(f.repo, "plugins", "demo"), { recursive: true });
        yield* f.fs.writeFileString(
          f.path.join(f.repo, "plugins", "demo", "package.json"),
          '{"name":"demo"}\n',
        );
        yield* f.run(f.repo, ["add", "plugins/demo/package.json"]);
        yield* f.run(f.repo, ["commit", "-m", "track plugin"]);
        yield* f.run(f.repo, ["push", "origin", "main"]);
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "dist/\n.astro/\n*.tsbuildinfo\nplugins/*/lib/\n.artifacts/\n",
        );
        const buildOnly = yield* f.addWorktree("settled-build-only");
        yield* f.fs.makeDirectory(f.path.join(buildOnly, "dist"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(buildOnly, "dist", "index.js"), "export {};\n");
        yield* f.fs.makeDirectory(f.path.join(buildOnly, ".astro"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(buildOnly, ".astro", "types.d.ts"), "// types\n");
        yield* f.fs.writeFileString(f.path.join(buildOnly, "tsconfig.tsbuildinfo"), "{}");
        yield* f.fs.makeDirectory(f.path.join(buildOnly, "plugins", "demo", "lib"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(buildOnly, "plugins", "demo", "lib", "index.js"),
          "module.exports = {};\n",
        );

        const withArtifacts = yield* f.addWorktree("settled-artifacts");
        yield* f.fs.makeDirectory(f.path.join(withArtifacts, ".artifacts"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(withArtifacts, ".artifacts", "note.txt"), "keep");

        const withSecretInDist = yield* f.addWorktree("settled-dist-secret");
        yield* f.fs.makeDirectory(f.path.join(withSecretInDist, "dist"), { recursive: true });
        yield* f.fs.writeFileString(
          f.path.join(withSecretInDist, "dist", ".env"),
          "API_KEY=secret\n",
        );

        yield* f.addThread("build-only", "settled-build-only", buildOnly, "settled");
        yield* f.addThread("with-artifacts", "settled-artifacts", withArtifacts, "settled");
        yield* f.addThread("with-secret", "settled-dist-secret", withSecretInDist, "settled");

        yield* f.sweep;
        expect(f.removed).toEqual([buildOnly]);
        expect(yield* f.fs.exists(buildOnly)).toBe(false);
        expect(yield* f.fs.exists(withArtifacts)).toBe(true);
        expect(yield* f.fs.exists(withSecretInDist)).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect("keeps an open thread's folder reached through a symlinked parent", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      const open = yield* f.addWorktree("linked-open", { linked: true });
      const settled = yield* f.addWorktree("linked-settled", { linked: true });
      yield* f.addThread("linked-open", "linked-open", open, "open");
      yield* f.addThread("linked-settled", "linked-settled", settled, "settled");
      yield* f.sweep;
      expect(yield* f.fs.exists(open)).toBe(true);
      expect(yield* f.fs.exists(settled)).toBe(false);
      expect(f.removed).toEqual([settled]);
    }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps a settled thread's folder that an open thread records under another spelling or works inside",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        // Two spellings of one folder fall into separate groups, so only the
        // open-thread guard keeps it.
        const shared = yield* f.addWorktree("shared", { linked: true });
        const around = yield* f.addWorktree("around");
        yield* f.addThread("shared-settled", "shared", shared, "settled");
        yield* f.addThread("shared-open", "shared", f.realSpelling(shared), "open");
        yield* f.addThread("around-settled", "around", around, "settled");
        // A nested checkout the open thread recorded; it does not exist right now.
        yield* f.addThread("nested-open", "nested", f.path.join(around, "packages", "app"), "open");
        yield* f.sweep;
        expect(yield* f.fs.exists(shared)).toBe(true);
        expect(yield* f.fs.exists(around)).toBe(true);
        expect(f.removed).toEqual([]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps a settled thread's folder with new files that Git status is set to hide",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const hidden = yield* f.addWorktree("hidden-untracked");
        yield* f.run(hidden, ["config", "status.showUntrackedFiles", "no"]);
        yield* f.fs.writeFileString(f.path.join(hidden, "notes.md"), "not committed\n");
        yield* f.addThread("hidden", "hidden-untracked", hidden, "settled");
        yield* f.sweep;
        expect(yield* f.fs.exists(f.path.join(hidden, "notes.md"))).toBe(true);
        expect(f.removed).toEqual([]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps a settled thread's folder that a running session uses under its real path",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const linked = yield* f.addWorktree("session-linked", { linked: true });
        yield* f.addThread("session-settled", "session-linked", linked, "settled");
        yield* f.sql`INSERT INTO orchestration_v2_projection_provider_sessions VALUES (${JSON.stringify(
          { cwd: f.path.join(f.realSpelling(linked), "apps") },
        )}, 'running', 'other-thread')`;
        yield* f.sweep;
        expect(yield* f.fs.exists(linked)).toBe(true);
        expect(f.removed).toEqual([]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect("keeps a folder whose thread was reopened while Git checks ran", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      const settled = yield* f.addWorktree("reopened");
      yield* f.addThread("reopened", "reopened", settled, "settled");
      // The merged rule asks the host, which is when the chat is reopened here.
      f.hooks.settings = {
        ...f.hooks.settings,
        storageCleanup: { ...f.hooks.settings.storageCleanup, removeResolvedWorktrees: false },
      };
      f.hooks.onPullRequest = f.sql`
        UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.settledOverride', 'active')
      `;
      yield* f.sweep;
      expect(yield* f.fs.exists(settled)).toBe(true);
      expect(f.removed).toEqual([]);
    }).pipe(Effect.provide(cleanupLayer)),
  );
});

describe("storage cleanup keeps work that Git status does not show", () => {
  EffectVitest.it.effect(
    "keeps a settled thread's folder with edits to files marked assume-unchanged or skip-worktree",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const assumed = yield* f.addWorktree("hidden-assumed");
        const skipped = yield* f.addWorktree("hidden-skipped");
        const flaggedClean = yield* f.addWorktree("hidden-flagged-clean");
        for (const [worktree, flag] of [
          [assumed, "--assume-unchanged"],
          [skipped, "--skip-worktree"],
          [flaggedClean, "--assume-unchanged"],
        ] as const)
          yield* f.run(worktree, ["update-index", flag, "file.txt"]);
        yield* f.fs.writeFileString(f.path.join(assumed, "file.txt"), "edited, hidden\n");
        yield* f.fs.writeFileString(f.path.join(skipped, "file.txt"), "edited, skipped\n");
        // Git status shows none of these edits, and a plain worktree remove deletes them.
        for (const worktree of [assumed, skipped])
          expect((yield* f.run(worktree, ["status", "--porcelain"])).stdout).toBe("");
        yield* f.addThread("assumed", "hidden-assumed", assumed, "settled");
        yield* f.addThread("skipped", "hidden-skipped", skipped, "settled");
        yield* f.addThread("flagged-clean", "hidden-flagged-clean", flaggedClean, "settled");
        yield* f.sweep;
        expect(f.removed).toEqual([flaggedClean]);
        expect(yield* f.fs.readFileString(f.path.join(assumed, "file.txt"))).toBe(
          "edited, hidden\n",
        );
        expect(yield* f.fs.readFileString(f.path.join(skipped, "file.txt"))).toBe(
          "edited, skipped\n",
        );
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps a settled thread's folder that holds a repository inside an ignored dependency folder",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\n",
        );
        const withClone = yield* f.addWorktree("nested-clone");
        const withBare = yield* f.addWorktree("nested-bare");
        const plain = yield* f.addWorktree("nested-none");
        const clone = f.path.join(withClone, "node_modules", "tool");
        yield* f.fs.makeDirectory(clone, { recursive: true });
        yield* f.run(clone, ["init", "-b", "main"]);
        yield* f.fs.writeFileString(f.path.join(clone, "work.txt"), "only here\n");
        const bare = f.path.join(withBare, "node_modules", "cache.git");
        yield* f.fs.makeDirectory(bare, { recursive: true });
        yield* f.run(bare, ["init", "--bare", "-b", "main"]);
        yield* f.fs.makeDirectory(f.path.join(plain, "node_modules", "dep"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(plain, "node_modules", "dep", "index.js"), "x\n");
        yield* f.addThread("with-clone", "nested-clone", withClone, "settled");
        yield* f.addThread("with-bare", "nested-bare", withBare, "settled");
        yield* f.addThread("plain", "nested-none", plain, "settled");
        yield* f.sweep;
        expect(f.removed).toEqual([plain]);
        expect(yield* f.fs.exists(f.path.join(clone, "work.txt"))).toBe(true);
        expect(yield* f.fs.exists(f.path.join(bare, "HEAD"))).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "treats two spellings of one checkout through a symlinked parent as one folder, removed once both chats are done",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const shared = yield* f.addWorktree("two-spellings", { linked: true });
        const openShared = yield* f.addWorktree("two-spellings-open", { linked: true });
        // Grouped by real path, the two chats of each folder decide together.
        yield* f.addThread("spelling-linked", "two-spellings", shared, "settled");
        yield* f.addThread("spelling-real", "two-spellings", f.realSpelling(shared), "archived");
        yield* f.addThread("open-linked", "two-spellings-open", openShared, "settled");
        yield* f.addThread("open-real", "two-spellings-open", f.realSpelling(openShared), "open");
        yield* f.sweep;
        expect(f.removed).toEqual([shared]);
        expect(yield* f.fs.exists(shared)).toBe(false);
        expect(yield* f.fs.exists(openShared)).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );
});

describe("storage cleanup removes worktrees of PRs closed without merging", () => {
  EffectVitest.it.effect(
    "removes a closed PR's worktree only when nothing on it is unpushed and the PR is not open",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const states: Record<string, "open" | "closed" | "merged"> = {
          "closed-clean": "closed",
          "closed-pushed": "closed",
          "closed-unpushed": "closed",
          "open-clean": "open",
        };
        f.hooks.pullRequestState = (branch) => states[branch] ?? "merged";
        // Only the pull request rule: with "Delete worktrees of resolved chats"
        // on, the settled chats of open-clean and closed-pushed would go anyway.
        f.hooks.settings = {
          ...f.hooks.settings,
          storageCleanup: { ...f.hooks.settings.storageCleanup, removeResolvedWorktrees: false },
        };
        const commit = (worktree: string, file: string) =>
          Effect.gen(function* () {
            yield* f.fs.writeFileString(f.path.join(worktree, file), "work\n");
            yield* f.run(worktree, ["add", file]);
            yield* f.run(worktree, ["commit", "-m", file]);
          });
        const clean = yield* f.addWorktree("closed-clean");
        const pushed = yield* f.addWorktree("closed-pushed");
        yield* commit(pushed, "pushed.txt");
        yield* f.run(pushed, ["push", "origin", "closed-pushed"]);
        const unpushed = yield* f.addWorktree("closed-unpushed");
        yield* commit(unpushed, "unpushed.txt");
        const open = yield* f.addWorktree("open-clean");
        yield* f.addThread("closed-clean", "closed-clean", clean, "settled");
        yield* f.addThread("closed-pushed", "closed-pushed", pushed, "settled");
        yield* f.addThread("closed-unpushed", "closed-unpushed", unpushed, "settled");
        yield* f.addThread("open-clean", "open-clean", open, "settled");
        yield* f.sweep;
        expect(f.removed.toSorted()).toEqual([clean, pushed].toSorted());
        expect(yield* f.fs.exists(unpushed)).toBe(true);
        expect(yield* f.fs.exists(open)).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );
});

describe("storage cleanup removes finished worktrees no thread records", () => {
  /**
   * Backdates the folder, its entries, its HEAD files and the times inside its
   * reflog past the idle day, and sets the test clock to the file system's
   * time, which idle checks compare.
   */
  const age = Effect.fn("test.age")(function* (
    f: Effect.Success<typeof cleanupFixture>,
    worktrees: ReadonlyArray<string>,
  ) {
    const marker = f.path.join(f.repo, ".git", "clock");
    yield* f.fs.writeFileString(marker, "");
    const now = Option.getOrThrow((yield* f.fs.stat(marker)).mtime).getTime();
    for (const worktree of worktrees) {
      const gitDir = (yield* f.run(worktree, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
      const targets = [
        worktree,
        f.path.join(gitDir, "HEAD"),
        f.path.join(gitDir, "logs", "HEAD"),
        ...(yield* f.fs.readDirectory(worktree)).map((name) => f.path.join(worktree, name)),
      ];
      // Numbers are seconds here, as in Node's fs.utimes.
      const old = (now - 2 * DAY_MS) / 1000;
      const reflog = f.path.join(gitDir, "logs", "HEAD");
      if (yield* f.fs.exists(reflog)) {
        const entries = yield* f.fs.readFileString(reflog);
        yield* f.fs.writeFileString(
          reflog,
          entries.replace(/ \d+ ([+-]\d{4})\t/g, ` ${Math.floor(old)} $1\t`),
        );
      }
      for (const target of targets) yield* f.fs.utimes(target, old, old);
    }
    yield* TestClock.setTime(now);
  });

  EffectVitest.it.effect(
    "removes a clean, pushed, idle agent worktree and keeps unpushed or busy ones",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const finished = yield* f.addWorktree("agent-finished");
        const unpushed = yield* f.addWorktree("agent-unpushed");
        yield* f.fs.writeFileString(f.path.join(unpushed, "file.txt"), "local only\n");
        yield* f.run(unpushed, ["commit", "-am", "local"]);
        const busy = yield* f.addWorktree("agent-busy");
        yield* f.sql`INSERT INTO orchestration_v2_projection_provider_sessions VALUES (${JSON.stringify(
          { cwd: f.path.join(busy, "apps") },
        )}, 'running', 'busy-thread')`;
        const fresh = yield* f.addWorktree("agent-fresh");
        yield* age(f, [finished, unpushed, busy]);
        yield* f.sweep;
        expect(f.removed).toEqual([finished]);
        expect(yield* f.fs.exists(finished)).toBe(false);
        for (const kept of [unpushed, busy, fresh]) expect(yield* f.fs.exists(kept)).toBe(true);
        // The branch stays so the work can be checked out again.
        expect((yield* f.run(f.repo, ["rev-parse", "--verify", "agent-finished"])).exitCode).toBe(
          0,
        );
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "removes an idle worktree touched by Finder and git gc, keeping hidden build data",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          ".DS_Store\n*.tsbuildinfo\nbuild/\n.env\n",
        );
        const touched = yield* f.addWorktree("agent-touched");
        const secret = yield* f.addWorktree("agent-secret");
        const hiddenSecret = yield* f.addWorktree("agent-hidden-secret");
        yield* age(f, [touched, secret, hiddenSecret]);
        const gitDir = (yield* f.run(touched, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
        // Fresh Finder and gc mtimes do not constitute work. Build info is safe
        // ignored content, but its file mtime must still satisfy the idle gate.
        yield* f.fs.writeFileString(f.path.join(touched, ".DS_Store"), "finder");
        const now = (yield* Clock.currentTimeMillis) / 1000;
        yield* f.fs.utimes(f.path.join(gitDir, "logs", "HEAD"), now, now);
        yield* f.fs.writeFileString(f.path.join(touched, "app.tsbuildinfo"), "built");
        const oldBuild = now - (2 * DAY_MS) / 1000;
        yield* f.fs.utimes(f.path.join(touched, "app.tsbuildinfo"), oldBuild, oldBuild);
        // An ignored file outside the allowlist still keeps the folder.
        yield* f.fs.writeFileString(f.path.join(secret, ".env"), "TOKEN=x\n");
        // Git collapses this entire ignored folder to build/, hiding the secret.
        yield* f.fs.makeDirectory(f.path.join(hiddenSecret, "build"));
        const hiddenFile = f.path.join(hiddenSecret, "build", ".env.prod");
        yield* f.fs.writeFileString(hiddenFile, "TOKEN=keep\n");
        expect(
          (yield* f.run(hiddenSecret, [
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
          ])).stdout,
        ).toBe("build/\0");
        yield* f.sweep;
        expect(f.removed).toEqual(HostProcessPlatform.defaultValue() === "win32" ? [] : [touched]);
        expect(yield* f.fs.exists(secret)).toBe(true);
        expect(yield* f.fs.readFileString(hiddenFile)).toBe("TOKEN=keep\n");
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "removes an idle orphan worktree with verified allowlisted build outputs while keeping secrets or .artifacts",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "dist/\n.build/\n.artifacts/\n",
        );
        const cleanBuild = yield* f.addWorktree("agent-clean-build");
        const secretInDist = yield* f.addWorktree("agent-dist-secret");
        const withArtifacts = yield* f.addWorktree("agent-artifacts");
        yield* age(f, [cleanBuild, secretInDist, withArtifacts]);

        yield* f.fs.makeDirectory(f.path.join(cleanBuild, "dist", "assets"), { recursive: true });
        yield* f.fs.writeFileString(
          f.path.join(cleanBuild, "dist", "assets", "useSecretsGate-1.js"),
          "export {};\n",
        );
        yield* f.fs.makeDirectory(f.path.join(cleanBuild, ".build", "arm64", "debug"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(cleanBuild, ".build", "arm64", "debug", "app"),
          "bin",
        );
        yield* f.fs.symlink("arm64/debug", f.path.join(cleanBuild, ".build", "debug"));

        yield* f.fs.makeDirectory(f.path.join(secretInDist, "dist"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(secretInDist, "dist", ".env.prod"), "KEY=keep\n");

        yield* f.fs.makeDirectory(f.path.join(withArtifacts, ".artifacts"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(withArtifacts, ".artifacts", "dump.bin"), "keep");

        yield* f.sweep;
        // On Windows, open-file holder probing is unavailable, so verified build-output
        // orphan cleanup fails closed and keeps `cleanBuild`.
        expect(f.removed).toEqual(
          HostProcessPlatform.defaultValue() === "win32" ? [] : [cleanBuild],
        );
        expect(yield* f.fs.exists(f.path.join(secretInDist, "dist", ".env.prod"))).toBe(true);
        expect(yield* f.fs.exists(f.path.join(withArtifacts, ".artifacts", "dump.bin"))).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "reads idle time past a dangling symlink or missing reflog, and keeps an unreadable folder",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        // A tracked link to a file outside the checkout, like a shared config.
        yield* f.fs.symlink("../shared/config.json", f.path.join(f.repo, "config.json"));
        yield* f.run(f.repo, ["add", "config.json"]);
        yield* f.run(f.repo, ["commit", "-m", "shared config"]);
        yield* f.run(f.repo, ["push", "origin", "main"]);
        const dangling = yield* f.addWorktree("agent-dangling");
        const noReflog = yield* f.addWorktree("agent-no-reflog");
        const unreadable = yield* f.addWorktree("agent-unreadable");
        // utimes follows symlinks, so the links are put back after aging.
        const worktrees = [dangling, noReflog, unreadable];
        for (const worktree of worktrees) yield* f.fs.remove(f.path.join(worktree, "config.json"));
        yield* age(f, worktrees);
        const old = ((yield* Clock.currentTimeMillis) - 2 * DAY_MS) / 1000;
        for (const worktree of worktrees) {
          yield* f.fs.symlink("../shared/config.json", f.path.join(worktree, "config.json"));
          yield* f.fs.utimes(worktree, old, old);
        }
        const noReflogGitDir = (yield* f.run(noReflog, [
          "rev-parse",
          "--absolute-git-dir",
        ])).stdout.trim();
        yield* f.fs.remove(f.path.join(noReflogGitDir, "logs", "HEAD"));
        yield* f.fs.chmod(unreadable, 0o000);
        yield* f.sweep.pipe(Effect.ensuring(f.fs.chmod(unreadable, 0o755).pipe(Effect.ignore)));
        // Windows ignores these mode bits, so the folder there is readable and idle.
        const expected =
          HostProcessPlatform.defaultValue() === "win32"
            ? [dangling, noReflog, unreadable]
            : [dangling, noReflog];
        expect([...f.removed].sort()).toEqual(expected.sort());
        if (HostProcessPlatform.defaultValue() !== "win32")
          expect(yield* f.fs.exists(unreadable)).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps worktrees that any stored thread or project records, deleted threads included",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const unowned = yield* f.addWorktree("agent-unowned");
        // Rows only: the shell snapshot never lists these threads, so only the
        // orphan sweep's owner check can keep their folders.
        const owned: Array<string> = [];
        for (const [id, deletedAt, outbox] of [
          ["owned-open", null, null],
          ["owned-deleted-pending", "2026-06-09T12:00:00.000Z", "pending"],
          ["owned-deleted-settled", "2026-06-09T12:00:00.000Z", "succeeded"],
          ["owned-deleted-plain", "2026-06-09T12:00:00.000Z", null],
        ] as const) {
          const worktree = yield* f.addWorktree(id);
          owned.push(worktree);
          yield* f.sql`INSERT INTO orchestration_v2_projection_threads VALUES (${id}, ${JSON.stringify(
            { worktreePath: worktree, projectId: PROJECT_ID, title: id },
          )}, ${deletedAt}, NULL)`;
          if (outbox !== null)
            yield* f.sql`INSERT INTO orchestration_v2_effect_outbox VALUES (${id}, ${outbox})`;
        }
        const project = yield* f.addWorktree("owned-project");
        owned.push(project);
        yield* f.sql`INSERT INTO projection_projects VALUES (${f.path.join(project, "apps")}, NULL)`;
        yield* age(f, [unowned, ...owned]);
        yield* f.sweep;
        expect(f.removed).toEqual([unowned]);
        for (const kept of owned) expect(yield* f.fs.exists(kept)).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "prunes only the dependencies of a finished worktree that holds other ignored files",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const worktree = yield* f.addWorktree("agent-with-evidence");
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\n.artifacts/\n",
        );
        for (const relative of ["node_modules", ".artifacts"]) {
          yield* f.fs.makeDirectory(f.path.join(worktree, relative));
          yield* f.fs.writeFileString(f.path.join(worktree, relative, "kept.txt"), "x");
        }
        yield* age(f, [worktree]);
        yield* f.sweep;
        expect(f.removed).toEqual([]);
        expect(yield* f.fs.exists(f.path.join(worktree, "node_modules"))).toBe(
          HostProcessPlatform.defaultValue() === "win32",
        );
        expect(yield* f.fs.exists(f.path.join(worktree, ".artifacts", "kept.txt"))).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps orphan worktrees whose node_modules holds secrets or nested repos and restores set-aside worktrees when a file is held open",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\ndist/\n",
        );
        const secretNm = yield* f.addWorktree("agent-nm-secret");
        yield* f.fs.makeDirectory(f.path.join(secretNm, "node_modules", "pkg"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(secretNm, "node_modules", "pkg", ".env"),
          "TOKEN=keep\n",
        );

        const heldDist = yield* f.addWorktree("agent-held-dist");
        const heldFile = f.path.join(heldDist, "dist", "bundle.js");
        yield* f.fs.makeDirectory(f.path.dirname(heldFile), { recursive: true });
        yield* f.fs.writeFileString(heldFile, "export {};\n");

        // A retiring set-aside directory from another sweep must be ignored by orphan discovery.
        const retiring = f.path.join(f.path.dirname(heldDist), ".other.retiring-20260610-120000");
        yield* f.run(f.repo, ["worktree", "add", "-b", "retiring-branch", retiring]);

        yield* age(f, [secretNm, heldDist, retiring]);

        if (HostProcessPlatform.defaultValue() === "win32") {
          yield* f.sweep;
        } else {
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* f.fs.open(heldFile, { flag: "r" });
              yield* f.sweep;
            }),
          );
        }

        expect(f.removed).toEqual([]);
        expect(yield* f.fs.exists(f.path.join(secretNm, "node_modules", "pkg", ".env"))).toBe(true);
        expect(yield* f.fs.exists(heldFile)).toBe(true);
        expect(yield* f.fs.exists(retiring)).toBe(true);
        const parentEntries = yield* f.fs.readDirectory(f.path.dirname(heldDist));
        expect(
          parentEntries.filter((name) => name.startsWith(".agent-held-dist.retiring-")),
        ).toEqual([]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "fails closed on Windows for orphan rebuildable removal and orphan node_modules pruning",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\ndist/\n.artifacts/\n",
        );
        const buildOnly = yield* f.addWorktree("agent-win-dist");
        yield* f.fs.makeDirectory(f.path.join(buildOnly, "dist"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(buildOnly, "dist", "bundle.js"), "export {};\n");

        const keptWithDeps = yield* f.addWorktree("agent-win-kept");
        yield* f.fs.makeDirectory(f.path.join(keptWithDeps, "node_modules", "dep"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(keptWithDeps, "node_modules", "dep", "index.js"),
          "1",
        );
        yield* f.fs.makeDirectory(f.path.join(keptWithDeps, ".artifacts"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(keptWithDeps, ".artifacts", "kept.txt"), "keep");

        yield* age(f, [buildOnly, keptWithDeps]);
        yield* f.sweep.pipe(Effect.provideService(HostProcessPlatform, "win32"));
        expect(f.removed).toEqual([]);
        expect(yield* f.fs.exists(f.path.join(buildOnly, "dist", "bundle.js"))).toBe(true);
        expect(
          yield* f.fs.exists(f.path.join(keptWithDeps, "node_modules", "dep", "index.js")),
        ).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect("leaves a locked finished worktree's dependencies alone", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      const worktree = yield* f.addWorktree("agent-locked");
      yield* f.fs.writeFileString(
        f.path.join(f.repo, ".git", "info", "exclude"),
        "node_modules/\n.artifacts/\n",
      );
      for (const relative of ["node_modules", ".artifacts"]) {
        yield* f.fs.makeDirectory(f.path.join(worktree, relative));
        yield* f.fs.writeFileString(f.path.join(worktree, relative, "kept.txt"), "x");
      }
      yield* f.run(f.repo, ["worktree", "lock", worktree]);
      yield* age(f, [worktree]);
      yield* f.sweep;
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(f.path.join(worktree, "node_modules", "kept.txt"))).toBe(true);
    }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps a finished worktree with hidden tracked edits or a repository in its dependencies",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\n",
        );
        const hidden = yield* f.addWorktree("agent-hidden-edit");
        yield* f.run(hidden, ["update-index", "--skip-worktree", "file.txt"]);
        yield* f.fs.writeFileString(f.path.join(hidden, "file.txt"), "edited, skipped\n");
        const nested = yield* f.addWorktree("agent-nested-repo");
        const clone = f.path.join(nested, "node_modules", "tool");
        yield* f.fs.makeDirectory(clone, { recursive: true });
        yield* f.run(clone, ["init", "-b", "main"]);
        const finished = yield* f.addWorktree("agent-plain");
        yield* age(f, [hidden, nested, finished]);
        yield* f.sweep;
        expect(f.removed).toEqual([finished]);
        expect(yield* f.fs.readFileString(f.path.join(hidden, "file.txt"))).toBe(
          "edited, skipped\n",
        );
        expect(yield* f.fs.exists(f.path.join(clone, ".git"))).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );
});

describe("storage cleanup sweeps are not repeated by a restart", () => {
  const age = Effect.fn("test.ageForRestart")(function* (
    f: Effect.Success<typeof cleanupFixture>,
    worktree: string,
  ) {
    const marker = f.path.join(f.repo, ".git", "clock");
    yield* f.fs.writeFileString(marker, "");
    const now = Option.getOrThrow((yield* f.fs.stat(marker)).mtime).getTime();
    const gitDir = (yield* f.run(worktree, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
    const old = (now - 2 * DAY_MS) / 1000;
    const reflog = f.path.join(gitDir, "logs", "HEAD");
    if (yield* f.fs.exists(reflog)) {
      const entries = yield* f.fs.readFileString(reflog);
      yield* f.fs.writeFileString(
        reflog,
        entries.replace(/ \d+ ([+-]\d{4})\t/g, ` ${Math.floor(old)} $1\t`),
      );
    }
    for (const target of [
      worktree,
      f.path.join(gitDir, "HEAD"),
      reflog,
      ...(yield* f.fs.readDirectory(worktree)).map((name) => f.path.join(worktree, name)),
    ])
      yield* f.fs.utimes(target, old, old);
    return now;
  });

  it("decides when the orphan sweep is due from the recorded time", () => {
    const now = NOW_MS;
    expect(StorageCleanup.orphanSweepDue(null, now)).toBe(true);
    expect(StorageCleanup.orphanSweepDue(now - 60_000, now)).toBe(false);
    expect(StorageCleanup.orphanSweepDue(now - 3_600_000, now)).toBe(true);
    // A clock that moved back does not hold sweeps off until it catches up.
    expect(StorageCleanup.orphanSweepDue(now + DAY_MS, now)).toBe(true);
  });

  EffectVitest.it.effect("remembers the last orphan sweep across a restart", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      const first = yield* f.addWorktree("agent-first");
      yield* TestClock.setTime(yield* age(f, first));
      yield* f.sweep;
      expect(f.removed).toEqual([first]);
      const recorded = JSON.parse(
        yield* f.fs.readFileString(
          f.path.join(f.config.stateDir, StorageCleanup.STORAGE_CLEANUP_STATE_FILE),
        ),
      );
      expect(Date.parse(recorded.orphanSweepAt)).toBe(yield* Clock.currentTimeMillis);

      // A new service, as after a restart, reads the time and waits out the hour.
      const second = yield* f.addWorktree("agent-second");
      yield* age(f, second);
      yield* f.sweep;
      expect(f.removed).toEqual([first]);

      yield* TestClock.adjust("61 minutes");
      yield* f.sweep;
      expect(f.removed).toEqual([first, second]);
    }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect("sweeps an unreadable record as never swept", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      yield* f.fs.makeDirectory(f.config.stateDir, { recursive: true });
      yield* f.fs.writeFileString(
        f.path.join(f.config.stateDir, StorageCleanup.STORAGE_CLEANUP_STATE_FILE),
        "{not json",
      );
      const worktree = yield* f.addWorktree("agent-broken-record");
      yield* TestClock.setTime(yield* age(f, worktree));
      yield* f.sweep;
      expect(f.removed).toEqual([worktree]);
    }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect("waits a few minutes after start before the first sweep", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      const worktree = yield* f.addWorktree("agent-after-start");
      yield* TestClock.setTime(yield* age(f, worktree));
      const cleanup = yield* f.started;
      // A sweep asked for while the service catches up is left to the scheduled one.
      yield* cleanup.runOnce;
      yield* TestClock.adjust(StorageCleanup.STARTUP_SWEEP_DELAY_MS - 1_000);
      yield* cleanup.drain;
      expect(f.removed).toEqual([]);

      yield* TestClock.adjust("1 second");
      for (let attempt = 0; attempt < 500 && f.removed.length === 0; attempt++) {
        yield* cleanup.drain;
        yield* TestClock.withLive(Effect.sleep("10 millis"));
      }
      expect(f.removed).toEqual([worktree]);
    }).pipe(Effect.provide(cleanupLayer)),
  );
});

describe("storage cleanup plan, Clean up now and the sweeps events ask for", () => {
  /** The file system's time now, which leftover-file ages compare. */
  const fileSystemNow = Effect.fn("test.fileSystemNow")(function* (
    f: Effect.Success<typeof cleanupFixture>,
  ) {
    const marker = f.path.join(f.repo, ".git", "clock");
    yield* f.fs.writeFileString(marker, "");
    return Option.getOrThrow((yield* f.fs.stat(marker)).mtime).getTime();
  });

  /** Drains until `done` holds; event and timer fibers run between drains. */
  const until = Effect.fn("test.until")(function* (
    cleanup: Effect.Success<Effect.Success<typeof cleanupFixture>["started"]>,
    done: () => boolean,
  ) {
    for (let attempt = 0; attempt < 500 && !done(); attempt++) {
      yield* cleanup.drain;
      yield* TestClock.withLive(Effect.sleep("10 millis"));
    }
    yield* cleanup.drain;
  });

  EffectVitest.it.effect(
    "plans without removing, then Clean up now removes worktrees and leftover downloads before the startup delay",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const finished = yield* f.addWorktree("plan-finished");
        const edited = yield* f.addWorktree("plan-edited");
        yield* f.fs.writeFileString(f.path.join(edited, "file.txt"), "uncommitted\n");
        yield* f.addThread("plan-finished", "plan-finished", finished, "settled");
        yield* f.addThread("plan-edited", "plan-edited", edited, "archived");
        // A checks copy with a download that stopped; Git's temporary name.
        const copy = f.path.join(f.config.baseDir, "verify", "copy");
        const pack = f.path.join(copy, ".git", "objects", "pack", "tmp_pack_abc123");
        yield* f.fs.makeDirectory(f.path.dirname(pack), { recursive: true });
        yield* f.fs.writeFileString(pack, "x".repeat(4096));
        const realPack = f.path.join(copy, ".git", "objects", "pack", "pack-abc.pack");
        yield* f.fs.writeFileString(realPack, "keep");
        const second = f.path.join(copy, ".git", "objects", "pack", "tmp_obj_def456");
        yield* f.fs.writeFileString(second, "y".repeat(1024));
        // Leftovers go once they are six hours old; a two-hour-old one may still be downloading.
        const clockNow = (yield* fileSystemNow(f)) + 7 * 3_600_000;
        yield* TestClock.setTime(clockNow);
        const recent = f.path.join(copy, ".git", "objects", "pack", "tmp_pack_recent");
        yield* f.fs.writeFileString(recent, "z".repeat(512));
        const twoHoursAgo = (clockNow - 2 * 3_600_000) / 1000;
        yield* f.fs.utimes(recent, twoHoursAgo, twoHoursAgo);

        const cleanup = yield* f.started;
        const plan = yield* cleanup.plan;
        expect(f.removed).toEqual([]);
        expect(yield* f.fs.exists(pack)).toBe(true);
        expect(plan.items.map((item) => [item.kind, item.path, item.action, item.reason])).toEqual([
          ["worktree", edited, "keep", "changes"],
          ["worktree", finished, "remove", "resolved"],
          ["interrupted-downloads", copy, "remove", "interrupted-downloads"],
        ]);
        expect(plan.complete).toBe(true);
        expect(plan.failed).toBeUndefined();
        expect(plan.items.find((item) => item.path === copy)).toMatchObject({
          detail: "2 leftover files",
          bytes: 4096 + 1024,
        });
        const finishedBytes = plan.items.find((item) => item.path === finished)?.bytes ?? 0;
        expect(finishedBytes).toBeGreaterThan(0);
        expect(plan.removableBytes).toBe(finishedBytes + 4096 + 1024);
        expect(plan.items.find((item) => item.path === finished)).toMatchObject({
          threadId: "plan-finished",
          threadTitle: "plan-finished",
          threadCount: 1,
        });

        // The service started a moment ago; Clean up now does not wait for it to settle.
        const result = yield* cleanup.cleanNow;
        // One entry per checks copy, as the plan listed it, not one per leftover file.
        expect(result.removed.toSorted()).toEqual([finished, copy].toSorted());
        expect(result.removedBytes).toBe(finishedBytes + 4096 + 1024);
        expect(f.removed).toEqual([finished]);
        expect(yield* f.fs.exists(pack)).toBe(false);
        expect(yield* f.fs.exists(second)).toBe(false);
        expect(yield* f.fs.exists(recent)).toBe(true);
        expect(yield* f.fs.exists(realPack)).toBe(true);
        expect(result.plan.items.map((item) => [item.path, item.reason])).toEqual([
          [edited, "changes"],
        ]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "sweeps after a chat is resolved, a pull request merges or the disk turns low, at most every 2 minutes",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        // Kept on every sweep, and read once by each.
        const counter = yield* f.addWorktree("counter");
        f.hooks.watched = counter;
        yield* f.fs.writeFileString(f.path.join(counter, "file.txt"), "local only\n");
        yield* f.run(counter, ["commit", "-am", "local"]);
        yield* f.addThread("counter", "counter", counter, "settled");
        f.hooks.pullRequestState = () => "open";
        const sweeps = () => f.hooks.watchedReads;
        const link = (number: number, state: string) => ({
          host: "github.com",
          repository: "owner/repo",
          number,
          snapshot: { state },
        });
        const event = (type: string, links: ReadonlyArray<ReturnType<typeof link>> = []) =>
          ({
            type,
            threadId: "counter",
            payload: { id: "counter", pullRequests: links },
          }) as unknown as OrchestrationV2DomainEvent;
        // Merged before this start: a later sync of it is old news.
        f.threads[0] = { ...f.threads[0]!, pullRequests: [link(7, "merged")] as never };

        const cleanup = yield* f.started;
        expect(f.hooks.startupReads).toEqual(["all links"]);
        yield* TestClock.adjust(StorageCleanup.STARTUP_SWEEP_DELAY_MS);
        yield* until(cleanup, () => sweeps() === 1);
        expect(sweeps()).toBe(1);

        // A resolved chat asks for a sweep at once.
        yield* Queue.offer(f.events, event("thread.settled"));
        yield* until(cleanup, () => sweeps() === 2);
        expect(sweeps()).toBe(2);
        // More events within 2 minutes wait, and become one sweep.
        for (const type of ["thread.archived", "thread.settled", "thread.archived"])
          yield* Queue.offer(f.events, event(type));
        yield* until(cleanup, () => sweeps() > 2);
        expect(sweeps()).toBe(2);
        yield* TestClock.adjust(StorageCleanup.EVENT_SWEEP_INTERVAL_MS);
        yield* until(cleanup, () => sweeps() === 3);
        expect(sweeps()).toBe(3);
        yield* TestClock.adjust(StorageCleanup.EVENT_SWEEP_INTERVAL_MS);
        yield* until(cleanup, () => sweeps() > 3);
        expect(sweeps()).toBe(3);

        // A pull request sync asks only when a pull request newly turned merged.
        yield* Queue.offer(f.events, event("thread.pull-request-synced", [link(8, "open")]));
        yield* Queue.offer(f.events, event("thread.metadata-updated"));
        yield* Queue.offer(
          f.events,
          event("thread.pull-request-synced", [link(7, "merged"), link(8, "open")]),
        );
        yield* until(cleanup, () => sweeps() > 3);
        expect(sweeps()).toBe(3);
        yield* Queue.offer(
          f.events,
          event("thread.pull-request-synced", [link(7, "merged"), link(8, "merged")]),
        );
        yield* until(cleanup, () => sweeps() === 4);
        expect(sweeps()).toBe(4);
        // The same merged links synced again, after the interval, ask for nothing.
        yield* TestClock.adjust(StorageCleanup.EVENT_SWEEP_INTERVAL_MS);
        yield* Queue.offer(
          f.events,
          event("thread.pull-request-synced", [link(7, "merged"), link(8, "merged")]),
        );
        yield* until(cleanup, () => sweeps() > 4);
        expect(sweeps()).toBe(4);

        // The disk turning low asks once; staying low does not ask again.
        yield* TestClock.adjust(StorageCleanup.EVENT_SWEEP_INTERVAL_MS);
        const status = (level: "ok" | "low") => ({ level }) as unknown as StorageStatus;
        yield* Queue.offer(f.disk, status("ok"));
        yield* Queue.offer(f.disk, status("low"));
        yield* until(cleanup, () => sweeps() === 5);
        expect(sweeps()).toBe(5);
        yield* TestClock.adjust(StorageCleanup.EVENT_SWEEP_INTERVAL_MS);
        yield* Queue.offer(f.disk, status("low"));
        yield* until(cleanup, () => sweeps() > 5);
        expect(sweeps()).toBe(5);

        // The scheduled sweep comes back an hour after the first one, and only once.
        yield* TestClock.adjust("1 hour");
        yield* until(cleanup, () => sweeps() > 5);
        expect(sweeps()).toBe(6);
        expect(yield* f.fs.exists(counter)).toBe(true);
      }).pipe(Effect.provide(cleanupLayer)),
  );
});

describe("storage cleanup Clean up now scope and plans that could not run", () => {
  /** Backdates an agent worktree past the orphan idle day; returns the file system's time. */
  const ageOrphan = Effect.fn("test.ageOrphan")(function* (
    f: Effect.Success<typeof cleanupFixture>,
    worktree: string,
  ) {
    const marker = f.path.join(f.repo, ".git", "clock");
    yield* f.fs.writeFileString(marker, "");
    const now = Option.getOrThrow((yield* f.fs.stat(marker)).mtime).getTime();
    const gitDir = (yield* f.run(worktree, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
    const old = (now - 2 * DAY_MS) / 1000;
    const reflog = f.path.join(gitDir, "logs", "HEAD");
    if (yield* f.fs.exists(reflog)) {
      const entries = yield* f.fs.readFileString(reflog);
      yield* f.fs.writeFileString(
        reflog,
        entries.replace(/ \d+ ([+-]\d{4})\t/g, ` ${Math.floor(old)} $1\t`),
      );
    }
    for (const target of [
      worktree,
      f.path.join(gitDir, "HEAD"),
      reflog,
      ...(yield* f.fs.readDirectory(worktree)).map((name) => f.path.join(worktree, name)),
    ])
      yield* f.fs.utimes(target, old, old);
    return now;
  });

  EffectVitest.it.effect(
    "Clean up now leaves agent worktrees no chat records to the scheduled sweep",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const finished = yield* f.addWorktree("now-finished");
        yield* f.addThread("now-finished", "now-finished", finished, "settled");
        const orphan = yield* f.addWorktree("now-orphan");
        // Past the quiet period of the resolved chat's folder too.
        const now = (yield* ageOrphan(f, orphan)) + 7 * 3_600_000;
        yield* TestClock.setTime(now);
        const cleanup = yield* f.started;
        const result = yield* cleanup.cleanNow;
        // Only what the plan lists, and the result names all of it.
        expect(result.removed).toEqual([finished]);
        expect(f.removed).toEqual([finished]);
        expect(yield* f.fs.exists(orphan)).toBe(true);

        // The scheduled sweep runs every pass.
        yield* TestClock.adjust(StorageCleanup.STARTUP_SWEEP_DELAY_MS);
        yield* cleanup.runOnce;
        expect(f.removed).toEqual([finished, orphan]);
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect(
    "keeps every chat worktree and lists nothing while another instance's database shares the folder",
    () =>
      Effect.gen(function* () {
        const f = yield* cleanupFixture;
        const finished = yield* f.addWorktree("other-finished");
        yield* f.addThread("other-finished", "other-finished", finished, "settled");
        const copy = f.path.join(f.config.baseDir, "verify", "copy");
        const pack = f.path.join(copy, ".git", "objects", "pack", "tmp_pack_other");
        yield* f.fs.makeDirectory(f.path.dirname(pack), { recursive: true });
        yield* f.fs.writeFileString(pack, "x".repeat(64));
        const marker = f.path.join(f.repo, ".git", "clock");
        yield* f.fs.writeFileString(marker, "");
        const fileSystemNow = Option.getOrThrow((yield* f.fs.stat(marker)).mtime).getTime();
        yield* TestClock.setTime(fileSystemNow + 7 * 3_600_000);
        // An empty file in this test's own folder stands for a dev server's database.
        const other = f.path.join(f.config.baseDir, "dev");
        yield* f.fs.makeDirectory(other, { recursive: true });
        yield* f.fs.writeFileString(f.path.join(other, "statev2.sqlite"), "");

        const cleanup = yield* f.started;
        const plan = yield* cleanup.plan;
        expect(plan.items).toEqual([]);
        expect(plan.removableBytes).toBe(0);
        expect(plan.complete).toBe(false);
        expect(plan.failed).toMatch(/^Another copy of the app keeps its chats in this folder/);
        const result = yield* cleanup.cleanNow;
        expect(result.removed).toEqual([]);
        expect(result.plan.complete).toBe(false);
        // Clean up now removes only what the plan listed, and it listed nothing.
        expect(yield* f.fs.exists(pack)).toBe(true);
        yield* TestClock.adjust(StorageCleanup.STARTUP_SWEEP_DELAY_MS);
        yield* cleanup.runOnce;
        expect(f.removed).toEqual([]);
        expect(yield* f.fs.exists(finished)).toBe(true);
        expect(yield* f.fs.exists(pack)).toBe(false);

        // Once it is gone, the same folder is planned for removal again.
        yield* f.fs.remove(other, { recursive: true });
        const after = yield* cleanup.plan;
        expect(after.items.map((item) => [item.path, item.action])).toEqual([[finished, "remove"]]);
        expect(after.complete).toBe(true);
        expect(after.failed).toBeUndefined();
      }).pipe(Effect.provide(cleanupLayer)),
  );

  EffectVitest.it.effect("answers an incomplete plan when the chats cannot be read", () =>
    Effect.gen(function* () {
      const f = yield* cleanupFixture;
      const finished = yield* f.addWorktree("unread-finished");
      yield* f.addThread("unread-finished", "unread-finished", finished, "settled");
      f.hooks.threadsUnreadable = true;
      const cleanup = yield* f.started;
      expect(f.hooks.startupReads).toEqual(["all links"]);
      const plan = yield* cleanup.plan;
      expect(plan.items).toEqual([]);
      expect(plan.complete).toBe(false);
      expect(plan.failed).toBe("Chat worktrees could not be checked, so none of them is listed.");
      const result = yield* cleanup.cleanNow;
      expect(result.removed).toEqual([]);
      expect(result.plan.complete).toBe(false);
      expect(yield* f.fs.exists(finished)).toBe(true);
    }).pipe(Effect.provide(cleanupLayer)),
  );

  it("remembers merged pull requests per chat, forgetting the oldest past its limit", () => {
    const merged = new StorageCleanup.MergedPullRequests(2);
    const link = (number: number, state = "merged") => ({
      host: "github.com",
      repository: "owner/repo",
      number,
      snapshot: { state },
    });
    expect(merged.note("a", [link(1, "open")])).toBe(false);
    expect(merged.note("a", [link(1)])).toBe(true);
    expect(merged.note("a", [link(1)])).toBe(false);
    // The same pull request in another chat is that chat's news.
    expect(merged.note("b", [link(1)])).toBe(true);
    expect(merged.note("a", [link(2)])).toBe(true);
    // Past the limit the oldest, a/1, is forgotten and counts as new once more.
    expect(merged.note("a", [link(1)])).toBe(true);
    expect(merged.note("a", [{ ...link(3), snapshot: null }])).toBe(false);
  });
});
