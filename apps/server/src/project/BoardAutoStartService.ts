// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Reads local SpecWeave board metadata and coordinates with Scheduler/ProjectAdmission.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type Project,
  type ProjectBoardCard,
  type ProjectId,
  projectExecutionIsFenced,
  type ThreadId,
} from "@specweave-studio/contracts";
import { defaultWorkerModelSelection } from "@specweave-studio/shared/coordinatorDefault";
import type { WorkerLaunchSelectionReason } from "@specweave-studio/shared/providerFallback";
import { compareIncrementFolders } from "@specweave-studio/shared/specweaveIncrement";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { Scheduler } from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  projectBoardLeaseKey,
  withWorkspaceLease,
  withWorkspaceLeases,
} from "../workspace/workspaceLease.ts";
import * as CoordinatorRole from "./CoordinatorRole.ts";
import * as CoordinatorWakeGate from "./CoordinatorWakeGate.ts";
import * as ProjectAdmission from "./ProjectAdmission.ts";
import {
  canonicalRootPath,
  moveProjectBoardCard,
  readProjectBoard,
  type MoveProjectBoardCardResult,
} from "./ProjectBoard.ts";
import { newWorkerModel } from "./ProjectDelegation.ts";
import { specweaveStudioThreadBindingPath } from "./ThreadIncrementProgress.ts";
import { workerLaunchDecisionWithRoom } from "./WorkerLaunchRoom.ts";

const DEFAULT_SWEEP_INTERVAL_MS = 15_000;
const DEFAULT_MAX_GLOBAL_WORKERS = 6;
const DEFAULT_MAX_PROJECT_WORKERS = 2;
const DEFAULT_MAX_LAUNCHES_PER_PROJECT_PER_TICK = 1;
const INITIAL_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 300_000;

export class BoardAutoStartLaunchError extends Schema.TaggedError<BoardAutoStartLaunchError>()(
  "BoardAutoStartLaunchError",
  {
    message: Schema.String,
  },
) {}

export interface BoardAutoStartConfig {
  readonly sweepIntervalMs?: number;
  readonly maxGlobalConcurrentWorkers?: number;
  readonly maxProjectConcurrentWorkers?: number;
  readonly maxLaunchesPerProjectPerTick?: number;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
}

export interface BoardAutoStartLiveExecution {
  readonly globalActiveWorkers: number;
  readonly projectActiveWorkers: ReadonlyMap<ProjectId, number>;
  /** Keys of `${projectId}:${incrementId}` that already have an active/queued/linked execution. */
  readonly linkedActiveIncrements: ReadonlySet<string>;
}

export interface BoardAutoStartProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly defaultModelSelection: ModelSelection | null;
  readonly defaultThreadEnvMode: ProjectStore.ProjectRow["defaultThreadEnvMode"];
  readonly workspaceSettings?: ProjectStore.ProjectRow["workspaceSettings"];
  readonly autoPull: boolean;
  readonly faviconPath: string | null;
  readonly projectIcon: ProjectStore.ProjectRow["projectIcon"];
  readonly scripts: ProjectStore.ProjectRow["scripts"];
  readonly createdAt: ProjectStore.ProjectRow["createdAt"];
  readonly updatedAt: ProjectStore.ProjectRow["updatedAt"];
}

export interface BoardAutoStartDeps {
  readonly listProjects: () => Effect.Effect<ReadonlyArray<BoardAutoStartProject>, unknown>;
  readonly isCoordinatorActive: (project: BoardAutoStartProject) => Effect.Effect<boolean, never>;
  readonly checkWakeGate: (coordinatorThreadId: ThreadId) => Effect.Effect<string | null, never>;
  readonly withProjectLock: <A, E>(
    projectId: ProjectId,
    effect: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E>;
  readonly readBoard: (
    workspaceRoot: string,
    now: number,
  ) => Effect.Effect<ReadonlyArray<ProjectBoardCard>, unknown>;
  readonly queryLiveExecution: (
    projects?: ReadonlyArray<BoardAutoStartProject>,
  ) => Effect.Effect<BoardAutoStartLiveExecution, unknown>;
  readonly resolveWorkerModel: (
    project: BoardAutoStartProject,
  ) => Effect.Effect<
    { readonly selection: ModelSelection; readonly fallbackFrom: ModelSelection | null } | null,
    never
  >;
  readonly launchWorker: (input: {
    readonly project: BoardAutoStartProject;
    readonly card: ProjectBoardCard;
    readonly commandId: CommandId;
    readonly modelSelection: ModelSelection;
    readonly fallbackFrom: ModelSelection | null;
  }) => Effect.Effect<{ readonly threadId: ThreadId }, unknown>;
  readonly markActive: (
    workspaceRoot: string,
    incrementId: string,
    now: number,
    projectId?: ProjectId,
  ) => Effect.Effect<MoveProjectBoardCardResult, unknown>;
  readonly nowMs: () => Effect.Effect<number, never>;
}

export interface BoardAutoStartLaunchRecord {
  readonly projectId: ProjectId;
  readonly incrementId: string;
  readonly threadId: ThreadId;
  readonly markedActive: boolean;
}

export interface BoardAutoStartSweepResult {
  readonly launched: ReadonlyArray<BoardAutoStartLaunchRecord>;
  readonly queued: ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly incrementId: string;
    readonly reason: string;
  }>;
  readonly skipped: ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly incrementId?: string;
    readonly reason: string;
  }>;
}

/** Shared live queue map read by `projects.board` so capacity-held cards display `Queued`. */
const queuedReasonsByProject = new Map<ProjectId, Map<string, string>>();

export function getBoardAutoStartQueuedReasons(
  projectId: ProjectId,
): ReadonlyMap<string, string> | undefined {
  const map = queuedReasonsByProject.get(projectId);
  return map && map.size > 0 ? map : undefined;
}

export function clearBoardAutoStartQueuedReasons(): void {
  queuedReasonsByProject.clear();
}

/** Whether `workerLaunchWithRoom` found a provider with active room right now. */
export function hasWorkerLaunchRoom(reason: WorkerLaunchSelectionReason): boolean {
  return reason !== "no-room" && reason !== "waits-for-reset" && reason !== "preferred-resets-soon";
}

/** Reads the increment id seeded on disk by `ThreadLaunchService` / `specweave pickup`, if any. */
export async function readBoundIncrementId(
  threadId: string,
  home?: string,
): Promise<string | null> {
  try {
    const raw = await NodeFSP.readFile(specweaveStudioThreadBindingPath(threadId, home), "utf8");
    const parsed = JSON.parse(raw) as { readonly incrementId?: unknown };
    if (typeof parsed.incrementId === "string" && parsed.incrementId.trim() !== "") {
      return parsed.incrementId.trim();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strict eligibility check for automatic Board execution.
 * Guarantees we ONLY auto-start explicitly authorized, spec-complete, unblocked
 * local `planned` increments — never proposals, plan-only, stopped, future-scheduled,
 * approval-gated, blocked, incomplete-spec, parked, needs-fix, or legacy unconfirmed items.
 */
export function isAutoStartEligibleCard(card: ProjectBoardCard): boolean {
  if (card.column !== "planned") return false;
  if (card.status.trim().toLowerCase() !== "planned") return false;
  if (card.shelf !== undefined) return false;
  if (card.readyToPost === true) return false;
  if (card.authorized !== true) return false;
  if (card.waitState !== "ready" && card.waitState !== "queued") return false;
  if (card.tasks.total <= 0) return false;
  if ((card.tasks.active ?? 0) > 0) return false;
  if (card.specPath === null) return false;
  if (card.source?.kind === "remote") return false;
  return true;
}

/** Deterministic oldest-first ordering among eligible auto-start cards. */
export function selectAutoStartCandidates(
  cards: ReadonlyArray<ProjectBoardCard>,
): ReadonlyArray<ProjectBoardCard> {
  return cards
    .filter(isAutoStartEligibleCard)
    .toSorted((left, right) => compareIncrementFolders(left.incrementId, right.incrementId));
}

function autoStartPrompt(card: ProjectBoardCard): string {
  const title = card.title ? ` (${card.title})` : "";
  const specLine = card.specPath ? `\nSpec: ${card.specPath}` : "";
  return [
    `Implement authorized SpecWeave increment \`${card.incrementId}\`${title}.${specLine}`,
    `Run \`specweave pickup ${card.incrementId}\` first, work through the tasks in order, run tests, and follow repository rules.`,
  ].join("\n");
}

function makeIncrementKey(projectId: ProjectId, incrementId: string): string {
  return `${projectId}:${incrementId}`;
}

export function makeBoardAutoStartRunner(
  deps: BoardAutoStartDeps,
  config: BoardAutoStartConfig = {},
) {
  const maxGlobal = config.maxGlobalConcurrentWorkers ?? DEFAULT_MAX_GLOBAL_WORKERS;
  const maxPerProject = config.maxProjectConcurrentWorkers ?? DEFAULT_MAX_PROJECT_WORKERS;
  const maxPerTick =
    config.maxLaunchesPerProjectPerTick ?? DEFAULT_MAX_LAUNCHES_PER_PROJECT_PER_TICK;
  const initialBackoffMs = config.initialBackoffMs ?? INITIAL_BACKOFF_MS;
  const maxBackoffMs = config.maxBackoffMs ?? MAX_BACKOFF_MS;

  const inFlight = new Set<string>();
  const failureBackoff = new Map<
    string,
    { readonly attempts: number; readonly nextRetryAt: number; readonly reason: string }
  >();
  const attemptSeq = new Map<string, number>();

  const recordFailure = (key: string, now: number, reason: string) => {
    const prev = failureBackoff.get(key);
    const attempts = (prev?.attempts ?? 0) + 1;
    const delay = Math.min(maxBackoffMs, initialBackoffMs * 2 ** (attempts - 1));
    failureBackoff.set(key, { attempts, nextRetryAt: now + delay, reason });
  };

  const sweepOnce: Effect.Effect<BoardAutoStartSweepResult> = Effect.gen(function* () {
    const now = yield* deps.nowMs();
    const launched: BoardAutoStartLaunchRecord[] = [];
    const queued: Array<{ projectId: ProjectId; incrementId: string; reason: string }> = [];
    const skipped: Array<{ projectId: ProjectId; incrementId?: string; reason: string }> = [];

    const projects = yield* deps
      .listProjects()
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<BoardAutoStartProject>));

    const live = yield* deps.queryLiveExecution(projects).pipe(
      Effect.orElseSucceed((): BoardAutoStartLiveExecution => ({
        globalActiveWorkers: 0,
        projectActiveWorkers: new Map(),
        linkedActiveIncrements: new Set(),
      })),
    );

    let globalActive = live.globalActiveWorkers;
    const projectActiveCounts = new Map<ProjectId, number>(live.projectActiveWorkers);
    const activeProjectIds = new Set<ProjectId>();

    for (const project of projects) {
      activeProjectIds.add(project.id);
      const policy = project.workspaceSettings ?? undefined;
      if (policy?.paused || policy?.archived) {
        queuedReasonsByProject.delete(project.id);
        skipped.push({
          projectId: project.id,
          reason: policy.archived ? "project-archived" : "project-paused",
        });
        continue;
      }

      const coordinatorThreadId = (policy?.coordinatorThreadId ??
        `project-coordinator:${project.id}`) as ThreadId;
      if (projectExecutionIsFenced(policy, project.id, coordinatorThreadId)) {
        queuedReasonsByProject.delete(project.id);
        skipped.push({ projectId: project.id, reason: "coordinator-fenced" });
        continue;
      }

      const activeCoordinator = yield* deps.isCoordinatorActive(project);
      if (!activeCoordinator) {
        queuedReasonsByProject.delete(project.id);
        skipped.push({ projectId: project.id, reason: "coordinator-inactive" });
        continue;
      }

      const wakeFence = yield* deps.checkWakeGate(coordinatorThreadId);
      if (wakeFence !== null) {
        queuedReasonsByProject.delete(project.id);
        skipped.push({ projectId: project.id, reason: `wake-gate:${wakeFence}` });
        continue;
      }

      const cards = yield* deps
        .readBoard(project.workspaceRoot, now)
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectBoardCard>));

      const candidates = selectAutoStartCandidates(cards);
      const nextQueued = new Map<string, string>();
      let launchedInProject = 0;

      for (const card of candidates) {
        const key = makeIncrementKey(project.id, card.incrementId);

        // Deduplication: live linked thread/run or already in-flight dispatch.
        if (inFlight.has(key) || live.linkedActiveIncrements.has(key)) {
          skipped.push({
            projectId: project.id,
            incrementId: card.incrementId,
            reason: "already-running-or-linked",
          });
          continue;
        }

        // Transient failure backoff prevents retry storms.
        const backoff = failureBackoff.get(key);
        if (backoff !== undefined && now < backoff.nextRetryAt) {
          const waitSec = Math.max(1, Math.ceil((backoff.nextRetryAt - now) / 1000));
          const reason = `Retry backoff (${waitSec}s) after launch failure`;
          nextQueued.set(card.incrementId, reason);
          queued.push({ projectId: project.id, incrementId: card.incrementId, reason });
          continue;
        }

        // Capacity gates: global cap, per-project cap, and per-tick pacing.
        const projectActive = projectActiveCounts.get(project.id) ?? 0;
        if (globalActive >= maxGlobal) {
          const reason = `Global worker limit (${globalActive}/${maxGlobal})`;
          nextQueued.set(card.incrementId, reason);
          queued.push({ projectId: project.id, incrementId: card.incrementId, reason });
          continue;
        }
        if (projectActive >= maxPerProject) {
          const reason = `Project worker limit (${projectActive}/${maxPerProject})`;
          nextQueued.set(card.incrementId, reason);
          queued.push({ projectId: project.id, incrementId: card.incrementId, reason });
          continue;
        }
        if (launchedInProject >= maxPerTick) {
          const reason = "Waiting for next dispatch slot";
          nextQueued.set(card.incrementId, reason);
          queued.push({ projectId: project.id, incrementId: card.incrementId, reason });
          continue;
        }

        // Provider room check before acquiring lock and launching.
        const workerModel = yield* deps.resolveWorkerModel(project);
        if (workerModel === null) {
          const reason = "No worker provider has room right now";
          nextQueued.set(card.incrementId, reason);
          queued.push({ projectId: project.id, incrementId: card.incrementId, reason });
          continue;
        }

        // Execute launch under ProjectAdmission lock + in-flight dedup guard.
        // Include timestamp + random nonce so restarts never collide with durable CommandReceiptStore.
        const attempt = (attemptSeq.get(key) ?? 0) + 1;
        attemptSeq.set(key, attempt);
        const nonce = NodeCrypto.randomUUID().slice(0, 8);
        const commandId = CommandId.make(
          `board-auto-start:${project.id}:${card.incrementId}:${now}:${attempt}:${nonce}`,
        );

        inFlight.add(key);
        const outcome = yield* deps
          .withProjectLock(
            project.id,
            Effect.gen(function* () {
              // Step 1: Launch actual worker execution FIRST.
              const started = yield* deps.launchWorker({
                project,
                card,
                commandId,
                modelSelection: workerModel.selection,
                fallbackFrom: workerModel.fallbackFrom,
              });
              if (!started.threadId || started.threadId.trim() === "") {
                return yield* new BoardAutoStartLaunchError({
                  message: "Worker launch returned empty threadId",
                });
              }
              // Step 2: ONLY after launch succeeds with a live threadId, mark Active (`specweave start`).
              const moved = yield* deps
                .markActive(project.workspaceRoot, card.incrementId, now, project.id)
                .pipe(
                  Effect.catch((error) =>
                    Effect.logWarning(
                      "Board auto-start failed to mark increment active after launch",
                      {
                        projectId: project.id,
                        incrementId: card.incrementId,
                        threadId: started.threadId,
                        error: String(error),
                      },
                    ).pipe(
                      Effect.as<MoveProjectBoardCardResult>({
                        ok: false,
                        code: "invalid",
                        detail: String(error),
                      }),
                    ),
                  ),
                );
              return { threadId: started.threadId, markedActive: moved.ok };
            }),
          )
          .pipe(
            Effect.result,
            Effect.ensuring(
              Effect.sync(() => {
                inFlight.delete(key);
              }),
            ),
          );

        if (outcome._tag === "Failure") {
          const reason =
            outcome.failure instanceof Error ? outcome.failure.message : String(outcome.failure);
          recordFailure(key, now, reason);
          yield* Effect.logWarning(
            "Board auto-start worker launch failed; increment stays Planned",
            {
              projectId: project.id,
              incrementId: card.incrementId,
              reason,
            },
          );
          skipped.push({
            projectId: project.id,
            incrementId: card.incrementId,
            reason: `launch-failed:${reason}`,
          });
          continue;
        }

        if (outcome.success.markedActive) {
          failureBackoff.delete(key);
        } else {
          // Worker started, but marking Active failed: apply backoff so the next tick
          // does not immediately spawn a duplicate worker even before live links catch up.
          recordFailure(key, now, "Worker started but marking Active failed");
        }
        globalActive += 1;
        projectActiveCounts.set(project.id, projectActive + 1);
        launchedInProject += 1;
        launched.push({
          projectId: project.id,
          incrementId: card.incrementId,
          threadId: outcome.success.threadId,
          markedActive: outcome.success.markedActive,
        });
      }

      if (nextQueued.size > 0) {
        queuedReasonsByProject.set(project.id, nextQueued);
      } else {
        queuedReasonsByProject.delete(project.id);
      }
    }

    // Clean stale project queue entries for deleted projects.
    for (const projectId of queuedReasonsByProject.keys()) {
      if (!activeProjectIds.has(projectId)) {
        queuedReasonsByProject.delete(projectId);
      }
    }

    return { launched, queued, skipped };
  });

  return {
    sweepOnce,
    queuedReasonsFor: (projectId: ProjectId): ReadonlyMap<string, string> =>
      queuedReasonsByProject.get(projectId) ?? new Map(),
  };
}

export class BoardAutoStartService extends Context.Service<
  BoardAutoStartService,
  {
    readonly sweepOnce: Effect.Effect<BoardAutoStartSweepResult>;
    readonly queuedReasonsFor: (projectId: ProjectId) => ReadonlyMap<string, string>;
  }
>()("specweave-studio/project/BoardAutoStartService") {}

function toProjectObject(row: BoardAutoStartProject): Project {
  return {
    id: row.id,
    title: row.title,
    workspaceRoot: row.workspaceRoot,
    repositoryIdentity: null,
    defaultModelSelection: row.defaultModelSelection,
    defaultThreadEnvMode: row.defaultThreadEnvMode,
    autoPull: row.autoPull,
    faviconPath: row.faviconPath,
    projectIcon: row.projectIcon,
    ...(row.workspaceSettings ? { workspaceSettings: row.workspaceSettings } : {}),
    scripts: row.scripts,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: null,
  };
}

const makeLive = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projectsStore = yield* ProjectStore.ProjectStoreV2;
  const admission = yield* ProjectAdmission.ProjectAdmission;
  const wakeGate = yield* CoordinatorWakeGate.CoordinatorWakeGate;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const coordinatorRole = yield* Effect.serviceOption(CoordinatorRole.CoordinatorRole);
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const runLease = Effect.runPromiseWith(yield* Effect.context<never>());
  const boardCopiesDir = NodePath.join(serverConfig.stateDir, "board-copies");

  const deps: BoardAutoStartDeps = {
    listProjects: () =>
      projectsStore.list().pipe(
        Effect.map((rows) =>
          rows
            .filter(
              (row): row is ProjectStore.ProjectRow & { readonly workspaceRoot: string } =>
                row.deletedAt === null &&
                typeof row.workspaceRoot === "string" &&
                row.workspaceRoot.trim() !== "",
            )
            .map((row) => ({
              id: row.projectId,
              title: row.title,
              workspaceRoot: row.workspaceRoot,
              defaultModelSelection: row.defaultModelSelection,
              defaultThreadEnvMode: row.defaultThreadEnvMode,
              workspaceSettings: row.workspaceSettings,
              autoPull: row.autoPull,
              faviconPath: row.faviconPath,
              projectIcon: row.projectIcon,
              scripts: row.scripts,
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
            })),
        ),
      ),
    isCoordinatorActive: (project) =>
      Effect.gen(function* () {
        if (Option.isSome(coordinatorRole)) {
          const role = yield* coordinatorRole.value
            .roleOf(project.id)
            .pipe(Effect.orElseSucceed(() => Option.none<CoordinatorRole.CoordinatorRoleStatus>()));
          if (Option.isSome(role)) {
            return role.value.active && role.value.state !== "transferring";
          }
        }
        const fallback = CoordinatorRole.coordinatorRoleOf({
          id: project.id,
          workspaceSettings: project.workspaceSettings ?? undefined,
        });
        return fallback.active && fallback.state !== "transferring";
      }),
    checkWakeGate: (coordinatorThreadId) =>
      wakeGate.check(coordinatorThreadId).pipe(Effect.orElseSucceed(() => null)),
    withProjectLock: (projectId, effect) => admission.withLock(projectId, effect),
    readBoard: (workspaceRoot, now) =>
      Effect.promise(() =>
        readProjectBoard(workspaceRoot, {
          now,
          cacheDir: boardCopiesDir,
          doneLimit: 1,
        }).then((result) => result.cards),
      ),
    queryLiveExecution: (projects = []) =>
      Effect.gen(function* () {
        const coordinatorThreadIds = new Set<string>();
        for (const project of projects) {
          const cid = project.workspaceSettings?.coordinatorThreadId;
          if (typeof cid === "string" && cid.trim() !== "") {
            coordinatorThreadIds.add(cid.trim());
          }
          coordinatorThreadIds.add(`project-coordinator:${project.id}`);
        }
        const rows = yield* sql<{
          readonly threadId: string;
          readonly projectId: string;
          readonly linkedIncrementId: string | null;
        }>`
          SELECT DISTINCT
            t.thread_id AS "threadId",
            t.project_id AS "projectId",
            l.increment_id AS "linkedIncrementId"
          FROM orchestration_v2_projection_runs r
          JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
          LEFT JOIN thread_increment_links l ON l.thread_id = t.thread_id
          WHERE r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
            AND t.deleted_at IS NULL
        `;
        const projectActiveWorkers = new Map<ProjectId, number>();
        const linkedActiveIncrements = new Set<string>();
        const countedWorkers = new Set<string>();
        const unlinkedThreads: Array<{ readonly threadId: string; readonly projectId: ProjectId }> =
          [];
        let globalActiveWorkers = 0;

        for (const row of rows) {
          const pid = row.projectId as ProjectId;
          const isCoordinator =
            coordinatorThreadIds.has(row.threadId) ||
            row.threadId.startsWith("project-coordinator:");
          if (!isCoordinator && !countedWorkers.has(row.threadId)) {
            countedWorkers.add(row.threadId);
            globalActiveWorkers += 1;
            projectActiveWorkers.set(pid, (projectActiveWorkers.get(pid) ?? 0) + 1);
          }
          if (row.linkedIncrementId !== null && row.linkedIncrementId.trim() !== "") {
            linkedActiveIncrements.add(makeIncrementKey(pid, row.linkedIncrementId.trim()));
          } else {
            unlinkedThreads.push({ threadId: row.threadId, projectId: pid });
          }
        }

        // Also check launch/pickup disk bindings for active threads that were not manually pinned
        // in `thread_increment_links` (e.g. workers started by ThreadLaunchService.launch).
        if (unlinkedThreads.length > 0) {
          const boundIds = yield* Effect.promise(() =>
            Promise.all(
              unlinkedThreads.map(async (entry) => ({
                projectId: entry.projectId,
                incrementId: await readBoundIncrementId(entry.threadId),
              })),
            ),
          );
          for (const entry of boundIds) {
            if (entry.incrementId !== null) {
              linkedActiveIncrements.add(makeIncrementKey(entry.projectId, entry.incrementId));
            }
          }
        }

        return { globalActiveWorkers, projectActiveWorkers, linkedActiveIncrements };
      }),
    resolveWorkerModel: (project) =>
      Effect.gen(function* () {
        const available = yield* providers.getProviders.pipe(Effect.orElseSucceed(() => []));
        const settings = Option.isSome(settingsService)
          ? yield* settingsService.value.getSettings.pipe(
              Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
            )
          : DEFAULT_SERVER_SETTINGS;
        const now = yield* Clock.currentTimeMillis;
        const proj = toProjectObject(project);
        const preferred =
          newWorkerModel(settings, proj, available, now) ??
          proj.defaultModelSelection ??
          defaultWorkerModelSelection(available);
        if (!preferred) return null;
        const launch = yield* workerLaunchDecisionWithRoom({
          project: proj,
          preferred,
          coordinator: proj.defaultModelSelection,
          providers: available,
          runtimePolicy: { runtimeMode: "full-access", interactionMode: "default" },
        }).pipe(Effect.orElseSucceed(() => null));
        if (launch === null || !hasWorkerLaunchRoom(launch.reason)) return null;
        return { selection: launch.selection, fallbackFrom: launch.fallbackFrom };
      }),
    launchWorker: ({ project, card, commandId, modelSelection, fallbackFrom }) =>
      threadLaunch
        .launch({
          commandId,
          projectId: project.id,
          title: card.title ?? card.incrementId,
          modelSelection,
          ...(fallbackFrom ? { launchFallbackFrom: fallbackFrom } : {}),
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy:
            project.defaultThreadEnvMode === "worktree"
              ? { type: "worktree", baseRef: "HEAD" }
              : { type: "root" },
          increment: {
            root: project.workspaceRoot,
            incrementId: card.incrementId,
          },
          initialMessage: {
            text: autoStartPrompt(card),
            attachments: [],
          },
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(
          Effect.tap((result) =>
            sql`
              INSERT OR IGNORE INTO thread_increment_links (thread_id, project_id, increment_id, linked_at)
              VALUES (${result.threadId}, ${project.id}, ${card.incrementId}, ${new Date().toISOString()})
            `.pipe(Effect.ignore),
          ),
          Effect.map((result) => ({ threadId: result.threadId })),
        ),
    markActive: (workspaceRoot, incrementId, now, projectId) =>
      Effect.promise(() =>
        moveProjectBoardCard(workspaceRoot, {
          incrementId,
          target: "active",
          now,
          cacheDir: boardCopiesDir,
          ...(projectId === undefined
            ? {}
            : {
                withCheckoutLock: (checkoutRoot, fn) => {
                  const resolved = NodePath.resolve(checkoutRoot);
                  const real = canonicalRootPath(checkoutRoot);
                  return runLease(
                    withWorkspaceLease(
                      projectBoardLeaseKey(projectId),
                      withWorkspaceLeases([resolved, real], Effect.promise(fn)),
                    ),
                  );
                },
              }),
        }),
      ),
    nowMs: () => Clock.currentTimeMillis,
  };

  return BoardAutoStartService.of(makeBoardAutoStartRunner(deps));
});

export const layer = Layer.effect(BoardAutoStartService, makeLive).pipe(
  Layer.provide(ProjectAdmission.layer),
);

/** Registers the board auto-start sweep with Persi's existing Scheduler. */
export const layerStart = Layer.effectDiscard(
  Effect.gen(function* () {
    const scheduler = yield* Scheduler;
    const service = yield* BoardAutoStartService;
    let lastRunMs = 0;
    const throttledSweep = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now - lastRunMs < DEFAULT_SWEEP_INTERVAL_MS) return;
      lastRunMs = now;
      yield* service.sweepOnce;
    });
    yield* scheduler.register("board-auto-start", throttledSweep);
  }),
).pipe(Layer.provideMerge(layer));
