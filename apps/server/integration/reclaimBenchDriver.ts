// @effect-diagnostics nodeBuiltinImport:off globalConsole:off preferSchemaOverJson:off - A one-shot CLI for the reclaim benchmark.
// Runs one full scheduled storage cleanup pass (chat worktrees, orphan worktrees,
// downloads, logs, home usage and Scratch) with the real StorageCleanup code on a
// synthetic home made by scripts/studio-bench/hillclimb/reclaimFixture.mjs.
// Pull request states come from the manifest; Git, the file system, process cwds
// and open-file probes are real. Prints one JSON line: wall and CPU time.
// Usage: node apps/server/integration/reclaimBenchDriver.ts <manifest.json>
import * as NodeFS from "node:fs";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ServerSettings,
} from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
// Load the auth module first, as the load bench seeder does: it breaks an import cycle.
import "../src/auth/EnvironmentAuth.ts";
import * as ServerConfig from "../src/config.ts";
import * as GitManager from "../src/git/GitManager.ts";
import * as DiskSpaceMonitor from "../src/observability/DiskSpaceMonitor.ts";
import * as Orchestrator from "../src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as Settings from "../src/serverSettings.ts";
import * as StorageCleanup from "../src/storageCleanup.ts";
import * as TerminalManager from "../src/terminal/Manager.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";

interface Manifest {
  readonly baseDir: string;
  readonly dbPath?: string;
  readonly projects: ReadonlyArray<{
    readonly id: string;
    readonly workspaceRoot: string;
    readonly deletedAt: string | null;
  }>;
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly projectId: string;
    readonly branch: string;
    readonly worktreePath: string;
    readonly completedAt: string;
    readonly state: "open" | "settled" | "archived";
    readonly deletedAt?: string;
  }>;
  readonly pullRequests: Readonly<Record<string, "open" | "closed" | "merged">>;
  readonly settings: Pick<ServerSettings, "projectSettingsOverrides">;
}

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error("Usage: reclaimBenchDriver.ts <manifest.json>");
  process.exit(2);
}
const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as Manifest;

const shell = (thread: Manifest["threads"][number]): OrchestrationV2ThreadShell => {
  const done = DateTime.makeUnsafe(Date.parse(thread.completedAt));
  return {
    id: ThreadId.make(thread.id),
    projectId: ProjectId.make(thread.projectId),
    title: thread.id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: thread.worktreePath,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make(thread.id),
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
    deletedAt: thread.deletedAt ? DateTime.makeUnsafe(Date.parse(thread.deletedAt)) : null,
    branch: thread.branch,
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: done,
    latestUserMessageAt: null,
    createdAt: DateTime.makeUnsafe(Date.parse(thread.completedAt) - 86_400_000),
    updatedAt: done,
    archivedAt: thread.state === "archived" ? done : null,
    settledOverride: thread.state === "settled" ? "settled" : null,
    settledAt: thread.state === "settled" ? done : null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
  };
};

const shells = manifest.threads.map(shell);
const live = shells.filter((thread) => thread.deletedAt === null);
const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  projectSettingsOverrides: manifest.settings.projectSettingsOverrides,
} as ServerSettings;

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The ownership tables the cleanup reads, as its own unit tests create them.
  yield* sql`CREATE TABLE projection_projects (workspace_root TEXT, deleted_at TEXT, workspace_settings_json TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT, deleted_at TEXT, archived_at TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_effect_outbox (thread_id TEXT, status TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_provider_sessions (payload_json TEXT, status TEXT, thread_id TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_runs (thread_id TEXT, status TEXT)`;
  for (const project of manifest.projects)
    yield* sql`INSERT INTO projection_projects VALUES (${project.workspaceRoot}, ${project.deletedAt}, NULL)`;
  for (const thread of manifest.threads)
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES (${thread.id}, ${JSON.stringify(
      {
        worktreePath: thread.worktreePath,
        projectId: thread.projectId,
        title: thread.id,
        settledOverride: thread.state === "settled" ? "settled" : null,
        archivedAt: thread.state === "archived" ? thread.completedAt : null,
      },
    )}, ${thread.deletedAt ?? null}, ${thread.state === "archived" ? thread.completedAt : null})`;
});

const mocks = Layer.mergeAll(
  Layer.mock(Settings.ServerSettingsService)({
    getSettings: Effect.succeed(settings),
    subscribeChanges: Effect.succeed(Stream.never),
  }),
  Layer.mock(ProjectStore.ProjectStoreV2)({
    listShells: () =>
      Effect.succeed(
        manifest.projects
          .filter((project) => project.deletedAt === null)
          .map((project) => ({ id: project.id, workspaceRoot: project.workspaceRoot })) as never,
      ),
  }),
  Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.never }),
  Layer.mock(DiskSpaceMonitor.DiskSpaceMonitor)({
    current: Effect.succeed(Option.none()),
    changes: Stream.never,
    reportHomeUsage: () => Effect.void,
  }),
  Layer.mock(ProjectionStore.ProjectionStoreV2)({
    getThreadsWithPullRequests: () => Effect.succeed([]),
    getShellSnapshot: (options) =>
      Effect.succeed({
        schemaVersion: 1,
        snapshotSequence: 0,
        threads:
          options?.location === "archive"
            ? []
            : live.filter((thread) => thread.archivedAt === null),
        archivedThreads: live.filter((thread) => thread.archivedAt !== null),
      }) as never,
  }),
  Layer.mock(GitManager.GitManager)({
    branchPullRequest: (input) =>
      Effect.succeed({ state: manifest.pullRequests[input.branch] ?? "open" } as never),
    invalidateStatus: () => Effect.void,
  }),
  Layer.mock(TerminalManager.TerminalManager)({
    subscribeMetadata: () => Effect.succeed(() => undefined),
  }),
);

const base = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(manifest.baseDir, manifest.baseDir)),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: manifest.dbPath ?? ":memory:" })),
);

const program = Effect.gen(function* () {
  yield* seed;
  const cleanup = yield* StorageCleanup.make;
  // The dry run a person sees in Settings first, so the report says why each folder stays.
  const plan = yield* cleanup.plan;
  const cpuBefore = process.cpuUsage();
  const started = performance.now();
  // No start(): the startup delay never applies, so the pass runs at once.
  yield* cleanup.runOnce;
  const wallMs = performance.now() - started;
  const cpu = process.cpuUsage(cpuBefore);
  return {
    wallMs,
    cpuUserMs: cpu.user / 1000,
    cpuSystemMs: cpu.system / 1000,
    plan: plan.items.map((item) => ({ path: item.path, reason: item.reason })),
  };
}).pipe(Effect.provide(mocks), Effect.scoped, Effect.provide(base));

const result = await Effect.runPromise(program);
console.log(JSON.stringify(result));
