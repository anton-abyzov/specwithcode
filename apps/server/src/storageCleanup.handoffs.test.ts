import { describe, expect } from "vite-plus/test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectVitest from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "./config.ts";
import { machineHandoffWorktreeParent } from "./fleet/MachineHandoffStore.ts";
import * as GitManager from "./git/GitManager.ts";
import * as DiskSpaceMonitor from "./observability/DiskSpaceMonitor.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as Settings from "./serverSettings.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import { WorktreeSweepProcessCwds } from "./worktreeCleanupSweep.ts";

const DAY_MS = 86_400_000;

const layer = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "studio-handoff-clean-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

/**
 * A registered root with a local origin, and received handoff checkouts under
 * `<state>/machine-handoffs/git/<operation>/workspace` as MachineHandoff makes them:
 * detached worktrees of that root, quiet for 3 days.
 */
const handoffFixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const config = yield* ServerConfig.ServerConfig;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "handoff-root-" }));
  const run = (cwd: string, args: ReadonlyArray<string>) =>
    git.execute({ operation: "test", cwd, args });
  const origin = path.join(root, "origin.git");
  const repo = path.join(root, "repo");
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
  yield* sql`CREATE TABLE projection_projects (workspace_root TEXT, deleted_at TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT, deleted_at TEXT, archived_at TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_effect_outbox (thread_id TEXT, status TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_provider_sessions (payload_json TEXT, status TEXT, thread_id TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_runs (thread_id TEXT, status TEXT)`;
  const projects: Array<{ id: string; workspaceRoot: string }> = [
    { id: "registered-root", workspaceRoot: repo },
  ];
  yield* sql`INSERT INTO projection_projects VALUES (${repo}, NULL)`;
  const parent = machineHandoffWorktreeParent(path, yield* fs.realPath(config.stateDir));
  const marker = path.join(root, "clock");
  yield* fs.writeFileString(marker, "");
  const now = Option.getOrThrow((yield* fs.stat(marker)).mtime).getTime();
  const old = (now - 3 * DAY_MS) / 1000;

  const addHandoff = (operation: string, project: "deleted" | "live") =>
    Effect.gen(function* () {
      const holder = path.join(parent, operation);
      const workspace = path.join(holder, "workspace");
      yield* fs.makeDirectory(holder, { recursive: true });
      yield* fs.writeFileString(path.join(holder, "git-operation.json"), "{}");
      yield* run(repo, ["worktree", "add", "--detach", workspace, "main"]);
      const at = project === "deleted" ? "2026-01-01T00:00:00.000Z" : null;
      yield* sql`INSERT INTO projection_projects VALUES (${workspace}, ${at})`;
      if (project === "live")
        projects.push({ id: `machine-handoff:${operation}`, workspaceRoot: workspace });
      return workspace;
    });
  /** Quiet for 3 days, as the sweep reads activity: files, HEAD and its reflog. */
  const age = (workspace: string) =>
    Effect.gen(function* () {
      const gitDir = (yield* run(workspace, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
      const reflog = path.join(gitDir, "logs", "HEAD");
      yield* fs.writeFileString(
        reflog,
        (yield* fs.readFileString(reflog)).replace(
          / \d+ ([+-]\d{4})(\t|$)/gm,
          ` ${Math.floor(old)} $1$2`,
        ),
      );
      for (const target of [
        path.join(gitDir, "HEAD"),
        reflog,
        ...(yield* fs.readDirectory(workspace)).map((name) => path.join(workspace, name)),
      ])
        yield* fs.utimes(target, old, old);
    });

  const sweep = (settings: ServerSettings) =>
    StorageCleanup.make.pipe(
      Effect.flatMap((cleanup) => cleanup.runOnce),
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(Settings.ServerSettingsService)({
            getSettings: Effect.succeed(settings),
            subscribeChanges: Effect.succeed(Stream.never),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            listShells: () => Effect.succeed(projects as never),
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.never }),
          Layer.mock(DiskSpaceMonitor.DiskSpaceMonitor)({
            current: Effect.succeed(Option.none()),
            changes: Stream.never,
            reportHomeUsage: () => Effect.void,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadsWithPullRequests: () => Effect.succeed([]),
            getShellSnapshot: () =>
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: [],
                archivedThreads: [],
              }) as never,
          }),
          Layer.mock(GitManager.GitManager)({
            branchPullRequest: () => Effect.succeed(null as never),
            invalidateStatus: () => Effect.void,
          }),
          Layer.mock(TerminalManager.TerminalManager)({
            subscribeMetadata: () => Effect.succeed(() => undefined),
          }),
        ),
      ),
      Effect.provideService(WorktreeSweepProcessCwds, Effect.succeed([])),
    );
  return { fs, path, run, repo, now, addHandoff, age, sweep };
});

describe("storage cleanup of received handoff checkouts", () => {
  EffectVitest.it.effect(
    "removes a deleted project's clean checkout and keeps live, unpushed, dirty and opted-out ones",
    () =>
      Effect.gen(function* () {
        const f = yield* handoffFixture;
        const gone = yield* f.addHandoff("deleted-clean", "deleted");
        const live = yield* f.addHandoff("live-project", "live");
        const unpushed = yield* f.addHandoff("deleted-unpushed", "deleted");
        yield* f.fs.writeFileString(f.path.join(unpushed, "local.txt"), "only here\n");
        yield* f.run(unpushed, ["add", "."]);
        yield* f.run(unpushed, [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.invalid",
          "commit",
          "-m",
          "local",
        ]);
        const dirty = yield* f.addHandoff("deleted-dirty", "deleted");
        yield* f.fs.writeFileString(f.path.join(dirty, "file.txt"), "edited\n");
        for (const workspace of [gone, live, unpushed, dirty]) yield* f.age(workspace);
        yield* TestClock.setTime(f.now);

        // The registered root's project turned worktree cleanup off: nothing goes.
        const off = {
          ...DEFAULT_SERVER_SETTINGS,
          projectSettingsOverrides: { "registered-root": { worktreeCleanup: { mode: "off" } } },
        } as unknown as ServerSettings;
        yield* f.sweep(off);
        expect(yield* f.fs.exists(gone)).toBe(true);

        yield* TestClock.adjust("2 hours");
        yield* f.sweep(DEFAULT_SERVER_SETTINGS);
        expect(yield* f.fs.exists(gone)).toBe(false);
        // Only the checkout goes; the operation record stays.
        expect(yield* f.fs.exists(f.path.join(f.path.dirname(gone), "git-operation.json"))).toBe(
          true,
        );
        expect(yield* f.fs.exists(live)).toBe(true);
        expect(yield* f.fs.exists(unpushed)).toBe(true);
        expect(yield* f.fs.exists(f.path.join(unpushed, "local.txt"))).toBe(true);
        expect(yield* f.fs.readFileString(f.path.join(dirty, "file.txt"))).toBe("edited\n");
        // Git no longer lists the removed checkout.
        const listed = (yield* f.run(f.repo, ["worktree", "list", "--porcelain"])).stdout;
        expect(listed).not.toContain(gone);
        expect(listed).toContain(live);
      }).pipe(Effect.provide(layer)),
  );
});
