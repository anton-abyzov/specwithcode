/**
 * A project whose memory has grown large gets the weekly consolidation
 * routine ("Memory Dream") without being asked: it marks notes that were
 * replaced or have run out and keeps CORE.md within its limit, and never
 * deletes a file. Set up once per project, so a routine the person removed,
 * retimed or turned off stays as they left it. A smaller project can add the
 * same routine itself: any routine whose prompt is `/memory-dream`.
 */
import {
  CommandId,
  type ModelSelection,
  type ProjectId,
  type ScheduledTaskUpsertInput,
} from "@specweave-studio/contracts";
import {
  MEMORY_DREAM_COMMAND,
  MEMORY_DREAM_SCHEDULE,
  MEMORY_DREAM_PROMPT,
  MEMORY_DREAM_TITLE,
} from "@specweave-studio/shared/routineTemplates";
import { teamRulesClampRoutineMode } from "@specweave-studio/shared/teamRules";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { personalRunnerSeat } from "../scheduledTasks/ScheduledTaskPersonalRunner.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import { storedScratchRootMatcher } from "./scratchProject.ts";

/** How often a memory that has grown past the threshold is noticed. */
const CHECK_EVERY = Duration.minutes(30);

/** A memory this large no longer stays in order by hand; a smaller one adds the routine itself. */
export const MEMORY_DREAM_MIN_FILES = 30;

/** The routine only reads and writes memory, so it never needs more than this. */
export const MEMORY_DREAM_RUNTIME_MODE: ScheduledTaskUpsertInput["runtimeMode"] =
  "auto-accept-edits";

export interface MemoryDreamSetupInput {
  readonly projects: ReadonlyArray<{
    readonly projectId: string;
    readonly deletedAt: string | null;
    readonly defaultModelSelection: ModelSelection | null;
    readonly workspaceSettings?:
      | {
          readonly kind?: string | undefined;
          readonly archived?: boolean | undefined;
          readonly paused?: boolean | undefined;
        }
      | null
      | undefined;
  }>;
  /** The Scratch project behind chats ("No project"), which refuses memory. */
  readonly chats?: ReadonlySet<string> | undefined;
  /** Memory files per project. */
  readonly memoryFiles: ReadonlyMap<string, number>;
  /** Projects whose routine was set up before, whatever became of it. */
  readonly setUp: ReadonlySet<string>;
  readonly tasks: ReadonlyArray<{
    readonly projectId: string;
    readonly title: string;
    readonly prompt: string;
  }>;
}

export type MemoryDreamSetupStep =
  | { readonly kind: "create"; readonly projectId: string; readonly model: ModelSelection }
  /** The project has the routine already (someone added it): only remember it. */
  | { readonly kind: "mark"; readonly projectId: string };

const isDream = (task: { readonly title: string; readonly prompt: string }) => {
  const prompt = task.prompt.trimStart();
  return (
    task.title.trim() === MEMORY_DREAM_TITLE ||
    prompt.startsWith(MEMORY_DREAM_COMMAND) ||
    prompt.startsWith(MEMORY_DREAM_PROMPT.split("\n")[0]!)
  );
};

/** What to do now, one step per project that is due. */
export function memoryDreamSetupSteps(input: MemoryDreamSetupInput): MemoryDreamSetupStep[] {
  const steps: MemoryDreamSetupStep[] = [];
  for (const project of input.projects) {
    const { projectId } = project;
    if (project.deletedAt !== null || input.setUp.has(projectId)) continue;
    // A stopped project runs nothing; it is looked at again once it is back.
    if (project.workspaceSettings?.archived === true || project.workspaceSettings?.paused === true)
      continue;
    // Chats share one Scratch project that holds no memory of its own.
    if (input.chats?.has(projectId) === true) continue;
    // A linked personal assistant's routines run on one seat; the resting seat adds none.
    if (personalRunnerSeat(project.workspaceSettings as never) === "rests") continue;
    if ((input.memoryFiles.get(projectId) ?? 0) <= MEMORY_DREAM_MIN_FILES) continue;
    if (input.tasks.some((task) => task.projectId === projectId && isDream(task))) {
      steps.push({ kind: "mark", projectId });
      continue;
    }
    // Without a model there is nothing to run it on yet; try again later.
    if (project.defaultModelSelection === null) continue;
    steps.push({ kind: "create", projectId, model: project.defaultModelSelection });
  }
  return steps;
}

export function memoryDreamRoutine(
  projectId: ProjectId,
  model: ModelSelection,
  runtimeMode: ScheduledTaskUpsertInput["runtimeMode"],
): ScheduledTaskUpsertInput {
  return {
    // One id per project, so a repeated setup cannot make a second routine.
    commandId: CommandId.make(`memory-dream:${projectId}`),
    title: MEMORY_DREAM_TITLE,
    // The short form expands at run time, so the routine improves with releases.
    prompt: MEMORY_DREAM_COMMAND,
    enabled: true,
    schedule: { ...MEMORY_DREAM_SCHEDULE, weekdays: [...MEMORY_DREAM_SCHEDULE.weekdays] },
    projectId,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: model,
    runtimeMode,
    interactionMode: "default",
    ownThread: true,
  };
}

export const runOnce = Effect.gen(function* () {
  // An update proves scheduled tasks unchanged across its restart, so nothing is saved while it is held.
  if (yield* (yield* ServiceUpdateHold.optional).isHeld) return;
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const scheduledTasks = yield* ScheduledTaskService;
  const counts = yield* sql<{
    projectId: string;
    files: number;
  }>`SELECT project_id AS "projectId", COUNT(*) AS files FROM project_memory GROUP BY project_id HAVING COUNT(*) > ${MEMORY_DREAM_MIN_FILES}`;
  if (counts.length === 0) return;
  const setUp = yield* sql<{
    projectId: string;
  }>`SELECT project_id AS "projectId" FROM project_memory_dream`;
  const { tasks } = yield* scheduledTasks.list();
  const rows = yield* projects.list();
  const serverConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const isScratch = Option.isSome(serverConfig)
    ? storedScratchRootMatcher(serverConfig.value.baseDir)
    : () => false;
  const steps = memoryDreamSetupSteps({
    projects: rows,
    chats: new Set(
      rows
        .filter((row) => row.workspaceRoot !== null && isScratch(row.workspaceRoot))
        .map((row) => row.projectId as string),
    ),
    memoryFiles: new Map(counts.map((row) => [row.projectId, row.files])),
    setUp: new Set(setUp.map((row) => row.projectId)),
    tasks,
  });
  if (steps.length === 0) return;
  const runtimeMode = teamRulesClampRoutineMode(yield* currentTeamRules, MEMORY_DREAM_RUNTIME_MODE);
  for (const step of steps) {
    const projectId = step.projectId as ProjectId;
    yield* Effect.gen(function* () {
      if (step.kind === "create") {
        yield* scheduledTasks.upsert(memoryDreamRoutine(projectId, step.model, runtimeMode));
        yield* Effect.logInfo("Set up weekly memory consolidation", { projectId });
      }
      yield* sql`INSERT INTO project_memory_dream (project_id, set_up_at) VALUES (${projectId}, ${DateTime.formatIso(DateTime.nowUnsafe())}) ON CONFLICT(project_id) DO NOTHING`;
    }).pipe(
      // One project that cannot take the routine must not stop the others.
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not set up memory consolidation", { projectId, cause }),
      ),
    );
  }
});

export const start = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const scheduledTasks = yield* ScheduledTaskService;
  yield* forkParked(
    runOnce.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(ProjectStore.ProjectStoreV2, projects),
      Effect.provideService(ScheduledTaskService, scheduledTasks),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not check projects for memory consolidation", { cause }),
      ),
      Effect.repeat(Schedule.spaced(CHECK_EVERY)),
    ),
  );
});
