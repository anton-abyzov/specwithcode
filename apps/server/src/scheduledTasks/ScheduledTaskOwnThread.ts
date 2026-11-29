import {
  CardAnswerProvenance,
  CommandId,
  isProjectCoordinatorThreadId,
  type ProjectId,
  type ScheduledTask,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { refuseFullAccessUnlessPerson } from "../orchestration-v2/CardAnswerIntake.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import { taskError } from "./ScheduledTaskStorage.ts";

/** What tells a project's coordinator thread apart: its id and settings. */
export interface RoutineProject {
  readonly id: string;
  readonly workspaceSettings?: { readonly coordinatorThreadId?: string | null } | null | undefined;
}

/**
 * Every routine runs in a thread of its own. The only other destination is a
 * worker thread someone bound it to on purpose ("wake me when CI is done").
 * A routine with no thread, or one bound to the project's coordinator, as
 * older routines were, is an own-thread routine whose next run starts its
 * thread: the coordinator plans and delegates, and repeated runs would bury
 * its conversation.
 */
export function asOwnThreadRoutine<
  T extends Pick<ScheduledTask, "projectId" | "threadId"> & {
    readonly ownThread?: boolean | undefined;
  },
>(task: T, project: RoutineProject | null): T {
  if (task.threadId === null) return task.ownThread ? task : { ...task, ownThread: true };
  const coordinator = isProjectCoordinatorThreadId(task.threadId, {
    id: project?.id ?? task.projectId,
    ...(project?.workspaceSettings ? { workspaceSettings: project.workspaceSettings } : {}),
  });
  return coordinator ? { ...task, threadId: null, ownThread: true } : task;
}

/** The routine's project as `asOwnThreadRoutine` needs it; null when it cannot be read. */
export const readRoutineProject = Effect.fn("ScheduledTaskService.readRoutineProject")(function* (
  projectId: ProjectId,
) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const project = yield* projects
    .get(projectId)
    .pipe(Effect.orElseSucceed(() => Option.none<ProjectStore.ProjectRow>()));
  return Option.match(project, {
    onNone: (): RoutineProject | null => null,
    onSome: (row): RoutineProject => ({
      id: row.projectId,
      workspaceSettings: row.workspaceSettings ?? null,
    }),
  });
});

/**
 * A routine with a thread of its own keeps that thread across runs. When the
 * thread was deleted, archived or moved to another project, the routine is
 * treated as unbound so its next run starts a new one; the routine, not the
 * thread, is the durable unit.
 */
export const withLiveOwnThread = Effect.fn("ScheduledTaskService.withLiveOwnThread")(function* (
  task: ScheduledTask,
) {
  if (!task.ownThread || task.threadId === null) return task;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    readonly project_id: string;
    readonly deleted_at: string | null;
    readonly archived_at: string | null;
  }>`
    SELECT project_id, deleted_at, archived_at
    FROM orchestration_v2_projection_threads
    WHERE thread_id = ${task.threadId}
  `.pipe(
    Effect.mapError((cause) =>
      taskError("Could not read the routine's thread.", { taskId: task.id, cause }),
    ),
  );
  const row = rows[0];
  const live =
    row !== undefined &&
    row.project_id === task.projectId &&
    row.deleted_at === null &&
    row.archived_at === null;
  return live ? task : { ...task, threadId: null };
});

/**
 * One launch identity per thread the routine needs: a retried or later run
 * before the binding is saved resumes the same launch instead of starting a
 * second thread. `replacing` is the stored thread being replaced, if any.
 */
export function ownThreadLaunchCommandId(
  task: Pick<ScheduledTask, "id" | "createdAt">,
  replacing: string | null,
): CommandId {
  return CommandId.make(
    `scheduled-task:${task.id}:own-thread:${task.createdAt}:${replacing ?? "first"}`,
  );
}

/**
 * Bind the launched thread, unless an edit rebound the routine meanwhile, and
 * record the routine as owning it, so a routine saved before own threads
 * existed is replaced like any other when its thread is archived.
 */
export const bindOwnThread = Effect.fn("ScheduledTaskService.bindOwnThread")(function* (input: {
  readonly taskId: ScheduledTask["id"];
  readonly replacing: string | null;
  readonly threadId: ThreadId;
  readonly updatedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE scheduled_tasks
    SET thread_id = ${input.threadId},
        run_policy_json = json_set(COALESCE(run_policy_json, '{}'), '$.ownThread', json('true')),
        updated_at = ${input.updatedAt}
    WHERE task_id = ${input.taskId}
      AND thread_id IS ${input.replacing}
  `.pipe(
    Effect.mapError((cause) =>
      taskError("Could not save the routine's thread.", { taskId: input.taskId, cause }),
    ),
  );
});

/**
 * Who saved a routine and its mode (1550 AC-10), kept on its run policy as
 * `modeSetBy`. `saveTask` writes it in the same statement as the definition
 * (`encodeRunPolicyJson`), and a run reads it from the same row it runs, so a
 * run never pairs one save's mode with another save's saver. Every save
 * rewrites it: an edit by code never keeps a person's mark, and a save with no
 * session (a copy, a transfer) clears it, so its scheduled runs raise the
 * thread as no one. Read leniently: a saver this version cannot read is no
 * saver, and never stops the routine from loading.
 */
const decodeSaverPolicy = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ modeSetBy: Schema.optional(CardAnswerProvenance) })),
);

export const routineSaverOf = (runPolicyJson: string | null | undefined) =>
  // A row with no run policy names no one.
  decodeSaverPolicy(runPolicyJson ?? "{}").pipe(
    Effect.map((policy): CardAnswerProvenance | undefined => policy.modeSetBy),
    Effect.orElseSucceed(() => undefined),
  );

/** A routine as one row holds it, with the saver of that very definition. */
export interface RoutineWithSaver {
  readonly task: ScheduledTask;
  readonly savedBy: CardAnswerProvenance | undefined;
}

type RoutineThreads = Pick<ThreadManagementServiceShape, "getThreadShell" | "dispatch">;

/** Whether this routine would raise the own thread it runs in to Full access. */
const raisesOwnThread = (
  task: Pick<ScheduledTask, "ownThread" | "threadId" | "runtimeMode">,
  threads: RoutineThreads,
) =>
  task.runtimeMode !== "full-access" || !task.ownThread || task.threadId === null
    ? Effect.succeed(false)
    : threads.getThreadShell(task.threadId).pipe(
        Effect.map((shell) => shell !== null && shell.runtimeMode !== "full-access"),
        // A thread that cannot be read is not raised here: the run reads it again.
        Effect.orElseSucceed(() => false),
      );

/**
 * A save or a run that is not a person's may not raise the routine's existing
 * thread to Full access (1550 AC-10), with the message a session hears when it
 * sets the mode itself. Lowering stays open, and a new thread is a launch, not
 * a raise. Every session names itself: the socket passes its session's
 * provenance and MCP its caller's code provenance. A save that names no one
 * (a routine copy received from the home machine, an app-internal rebind) is
 * not refused: its raise names no one either, so Full access never accepts a
 * card that was already waiting (FullAccessRaise), only cards that arrive
 * after the raise, as for a thread launched in Full access.
 */
export const refuseOwnThreadRaise = Effect.fn("ScheduledTaskService.refuseOwnThreadRaise")(
  function* (
    task: Pick<ScheduledTask, "id" | "ownThread" | "threadId" | "runtimeMode">,
    by: CardAnswerProvenance | undefined,
    threads: RoutineThreads,
  ) {
    if (by === undefined || by.presence === "person") return;
    if (!(yield* raisesOwnThread(task, threads))) return;
    yield* refuseFullAccessUnlessPerson(Effect.succeed(by), (message) =>
      taskError(message, { taskId: task.id }),
    );
  },
);

/**
 * A routine's own thread runs in the routine's saved mode, so changing the
 * routine's mode reaches the thread its later runs continue. A raise records
 * who made it: the person or code that asked for this run, else for a
 * scheduled or webhook run the saver of the definition it runs (1550 AC-10).
 */
export const syncOwnThreadMode = Effect.fn("ScheduledTaskService.syncOwnThreadMode")(
  function* (input: {
    readonly task: Pick<ScheduledTask, "id" | "ownThread" | "threadId" | "runtimeMode">;
    readonly threadId: ThreadId;
    readonly commandId: CommandId;
    readonly raisedBy: Effect.Effect<CardAnswerProvenance | undefined>;
    /**
     * A run someone asked for (Run now): its raise is judged here, as it is
     * dispatched, since the thread may have been lowered after the run's own
     * check. Code is refused; a run that names no one raises naming no one.
     */
    readonly judgeRaise?: boolean | undefined;
    readonly threads: RoutineThreads;
  }) {
    const { task, threadId, threads } = input;
    if (!task.ownThread || task.threadId !== threadId) return;
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.runtimeMode === task.runtimeMode) return;
    const raisedBy = task.runtimeMode === "full-access" ? yield* input.raisedBy : undefined;
    if (input.judgeRaise === true && raisedBy !== undefined && raisedBy.presence !== "person")
      yield* refuseFullAccessUnlessPerson(Effect.succeed(raisedBy), (message) =>
        taskError(message, { taskId: task.id }),
      );
    yield* threads.dispatch({
      type: "thread.runtime-mode.set",
      // The mode is in the id: a retry after a change applies it again, not a stale receipt.
      commandId: CommandId.make(`${input.commandId}:runtime-mode:${task.runtimeMode}`),
      threadId,
      runtimeMode: task.runtimeMode,
      applyOnNextTurn: true,
      ...(raisedBy === undefined ? {} : { raisedBy }),
    });
    yield* Effect.logInfo("Routine thread now runs in the routine's mode", {
      taskId: task.id,
      from: shell.runtimeMode,
      to: task.runtimeMode,
    });
  },
);
