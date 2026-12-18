import {
  teamRulesInstanceDriver,
  teamRulesCarriedRefusal,
  teamRulesClampMode,
  teamRulesReachRefusal,
  teamRulesRoutineRefusal,
  teamRulesSelectionRefusal,
  type TeamRulesState,
} from "@specweave-studio/shared/teamRules";
import { currentTeamRules, teamRulesForThread } from "../teamRules/TeamRules.ts";
import {
  CommandId,
  MessageId,
  ScheduledTask,
  ScheduledTaskError,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTaskDeleteInput,
  type ScheduledTaskDeleteResult,
  type ScheduledTaskGetWebhookDeliveryInput,
  type ScheduledTaskGetWebhookDeliveryResult,
  type ScheduledTaskListWebhookDeliveriesInput,
  type ScheduledTaskListWebhookDeliveriesResult,
  type ScheduledTaskRotateWebhookTokenInput,
  type ScheduledTaskListResult,
  type ScheduledTaskMutationResult,
  type ScheduledTaskRunNowInput,
  type ScheduledTaskRunNowResult,
  type ScheduledTaskSetEnabledInput,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskGrantedBy,
  type CardAnswerProvenance,
  DEFAULT_SERVER_SETTINGS,
  type RuntimeMode,
  ProjectId,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectCoordinatorService } from "../project/ProjectCoordinatorService.ts";
import { NARROW_CONVERSATION_CHECK_MESSAGE } from "../project/assistantAccess.ts";
import { projectKeepsConversationsNarrow } from "../project/assistantNarrowMode.ts";
import * as ProcessRunner from "../processRunner.ts";
import { routineTrack } from "./ScheduledTaskRouting.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { checkedPrompt, isModelPinned, runScheduledTaskCheck } from "./ScheduledTaskCheck.ts";
import { dispatchFailureReason, reasonLine } from "./dispatchFailureReason.ts";
import { githubGuardSaveProblem, normalizeGithubGuard } from "./githubPullRequestGuard.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { isMissedFixedTimeRun, isSameSchedule } from "./Schedule.ts";
import * as CoordinatorRole from "../project/CoordinatorRole.ts";
import { CoordinatorWakeGate } from "../project/CoordinatorWakeGate.ts";
import * as WorkGrants from "../fleet/WorkGrants.ts";
import { makeRoutineCopies, RoutineCopies } from "./ScheduledTaskCopies.ts";
import { makeRunSkips } from "./ScheduledTaskSkips.ts";
import {
  makeRoutineCoordinatorGate,
  type RoutineCoordinatorHold,
} from "./ScheduledTaskCoordinatorGate.ts";
import { makeRoutineRunner, type RoutineRunner, RoutineRunnerPace } from "./ScheduledTaskRunner.ts";
import { makePersonalRoutineHold } from "./ScheduledTaskPersonalRunner.ts";
import { isPendingCopyDelete } from "./ScheduledTaskRunnerRecords.ts";
import { makeRunnerLegacyOwner, makeRunnerRoleActive } from "./ScheduledTaskRunnerRole.ts";
import { HandoffTurnGate } from "../handoff/HandoffTurnGate.ts";
import { routineThreadHold } from "./ScheduledTaskThreadGate.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import {
  makeRoutineGrantGate,
  readRoutineGrant,
  type RoutineGrantHold,
  routineWorkOrigin,
} from "./ScheduledTaskGrantGate.ts";
import { accountInGrant } from "../fleet/workGrantPolicy.ts";
import * as ProjectAdmission from "../project/ProjectAdmission.ts";
import { assertTaskAdmission, suspendedProjectState } from "./ScheduledTaskAdmission.ts";
import { reserveRun, completeRun } from "./ScheduledTaskRunReceipt.ts";
import { DEFER_DEFAULT_MS, routeRoutineFire } from "./ScheduledTaskProviderRoute.ts";
import { makeWebhookTrigger } from "./ScheduledTaskWebhookTrigger.ts";
import { makeRecordTurnFailure } from "./ScheduledTaskTurnFailure.ts";
import {
  routineInFlight,
  firedOccurrence,
  isFinalPostFailure,
  NO_STUCK_FIRE,
  OCCURRENCE_PRUNE_EVERY_MS,
  occurrenceIds,
  ONCE_TURNED_OFF,
  onceFireOutcome,
  pendingOccurrence,
  saveOccurrence,
  scheduledFireKey,
  type StuckFire,
  stuckOnceFire,
} from "./ScheduledTaskOccurrence.ts";
import {
  deleteExpiredRoutine,
  FINISHED_ROUTINE_RETENTION_MS,
  FINISHED_ROUTINE_SWEEP_EVERY_MS,
  selectExpiredRoutineIds,
} from "./ScheduledTaskExpiry.ts";
import { followDispatchedOccurrences } from "./ScheduledTaskFollow.ts";
import { makeReplaceUnchanged, type ReplaceUnchanged } from "./ScheduledTaskReplaceUnchanged.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isPaidModelOn } from "@specweave-studio/shared/providerFallback";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import {
  asOwnThreadRoutine,
  bindOwnThread,
  ownThreadLaunchCommandId,
  readRoutineProject,
  refuseOwnThreadRaise,
  routineSaverOf,
  type RoutineProject,
  type RoutineWithSaver,
  syncOwnThreadMode as syncRoutineThreadMode,
  withLiveOwnThread,
} from "./ScheduledTaskOwnThread.ts";
import { routineBriefHeader } from "@specweave-studio/shared/routineBrief";
import { expandRoutinePrompt } from "@specweave-studio/shared/routineTemplates";

import {
  decodeRow,
  encodeRunPolicyJson,
  iso,
  listDueTasks,
  nextRunAfter,
  nextRunAfterStuck,
  nextRunAt,
  readOnceGeneration,
  recoverInterruptedRow,
  taskError,
  type ScheduledTaskRow,
} from "./ScheduledTaskStorage.ts";
export { WEBHOOK_ROUTE_PREFIX, listDueTasks } from "./ScheduledTaskStorage.ts";
const localNow = DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);

export { relayHookBaseUrl } from "./ScheduledTaskStorage.ts";
import { ScheduledTaskWebhookOrigin, WebhookDeliverySkipped } from "./ScheduledTaskTypes.ts";
export { ScheduledTaskWebhookOrigin } from "./ScheduledTaskTypes.ts";

import type { WebhookTriggerRequest, WebhookTriggerResult } from "./ScheduledTaskTypes.ts";
export type {
  WebhookTriggerRequest,
  WebhookTriggerResult,
  WebhookDeliveryOutcome,
} from "./ScheduledTaskTypes.ts";

/**
 * The mode a routine's new thread will get. An agent's routine keeps its own;
 * a person's takes the project's saved mode, lowered as any new chat's is.
 */
export const routineFirstRunMode = (
  routine: {
    readonly createdBy?: string | null | undefined;
    readonly projectId: string;
    readonly runtimeMode: RuntimeMode;
  },
  settings: {
    readonly projectSettingsOverrides: Readonly<
      Record<string, { readonly defaultRuntimeMode?: RuntimeMode | undefined } | undefined>
    >;
  },
  rules: TeamRulesState,
): RuntimeMode => {
  const saved = settings.projectSettingsOverrides[routine.projectId]?.defaultRuntimeMode;
  return routine.createdBy === "agent" || saved === undefined
    ? routine.runtimeMode
    : teamRulesClampMode(rules, saved);
};

export class ScheduledTaskService extends Context.Service<
  ScheduledTaskService,
  {
    readonly list: () => Effect.Effect<ScheduledTaskListResult, ScheduledTaskError>;
    /** Emits the full task list on subscribe and again after every change (CRUD, run transitions, reschedules). */
    readonly subscribeList: () => Stream.Stream<ScheduledTaskListResult, ScheduledTaskError>;
    /**
     * `options.grantedBy` is for the server only, never a client: the work
     * grant another machine's coordinator saves the routine under, written in
     * the same save. Omitted, the routine keeps the grant it has; null clears it.
     */
    readonly upsert: (
      input: ScheduledTaskUpsertInput,
      options?: {
        readonly grantedBy?: ScheduledTaskGrantedBy | null | undefined;
        /** Server only: the saving session (1550 AC-10); see `refuseOwnThreadRaise`. */
        readonly savedBy?: CardAnswerProvenance | undefined;
        /**
         * Server only: a save the app makes for itself that names no one
         * (replacing an early briefing, rebinding a routine to a thread that
         * came back). It may point at a thread its runs will raise; that raise
         * names no one, so nothing that waited there is accepted (AC-10). Any
         * other save that names no one counts as code.
         */
        readonly appOwnSave?: true | undefined;
      },
    ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
    /** Partial update flipping only the enabled flag; never touches other fields. */
    readonly setEnabled: (
      input: ScheduledTaskSetEnabledInput,
    ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
    readonly delete: (
      input: ScheduledTaskDeleteInput,
    ) => Effect.Effect<ScheduledTaskDeleteResult, ScheduledTaskError>;
    readonly runNow: (
      input: ScheduledTaskRunNowInput,
      /** Server only: the session that asked for the run (1550 AC-10). */
      options?: { readonly ranBy?: CardAnswerProvenance | undefined },
    ) => Effect.Effect<ScheduledTaskRunNowResult, ScheduledTaskError>;
    /** Issues a new URL token for a webhook task; the old URL stops working at once. */
    readonly rotateWebhookToken: (
      input: ScheduledTaskRotateWebhookTokenInput,
    ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
    readonly listWebhookDeliveries: (
      input: ScheduledTaskListWebhookDeliveriesInput,
    ) => Effect.Effect<ScheduledTaskListWebhookDeliveriesResult, ScheduledTaskError>;
    readonly getWebhookDelivery: (
      input: ScheduledTaskGetWebhookDeliveryInput,
    ) => Effect.Effect<ScheduledTaskGetWebhookDeliveryResult, ScheduledTaskError>;
    /**
     * A run counts as succeeded once its message is dispatched. When that
     * message's turn fails later, record the failure, unless the task has run
     * again since. "running" means the dispatch has not been recorded yet.
     */
    readonly recordTurnFailure: (input: {
      readonly id: ScheduledTaskId;
      readonly requestedAt: DateTime.DateTime;
      readonly error: string;
    }) => Effect.Effect<"recorded" | "running" | "stale", ScheduledTaskError>;
    /** The work grant the routine was saved under, if any (ScheduledTaskGrantGate). */
    readonly readGrant?: (
      id: ScheduledTaskId,
    ) => Effect.Effect<ScheduledTaskGrantedBy | undefined, ScheduledTaskError>;
    /** The routines a coordinator sends its standby, and the standby keeps (ScheduledTaskCopies). */
    readonly routineCopies?: () => Effect.Effect<RoutineCopies["Service"]>;
    /** Each routine's one runner: its record, its gate and its move (ScheduledTaskRunner). */
    readonly runner?: () => Effect.Effect<RoutineRunner>;
    /** Server only: a routine and its definition's saver, from one row (1550 AC-10). */
    readonly findWithSaver?: (
      id: ScheduledTaskId,
    ) => Effect.Effect<RoutineWithSaver | null, ScheduledTaskError>;
    /** Server only: replace a routine the app saved, if unchanged since read, in one write (1550). */
    readonly replaceUnchanged?: ReplaceUnchanged;
    /**
     * Verifies, logs and dispatches one webhook request. Returns as soon as the
     * delivery is logged; the run itself continues in the background so senders
     * with short timeouts get their answer immediately.
     */
    readonly triggerWebhook: (
      request: WebhookTriggerRequest,
    ) => Effect.Effect<WebhookTriggerResult, ScheduledTaskError>;
  }
>()("specweave-studio/scheduledTasks/ScheduledTaskService") {}

export const layer = Layer.effect(
  ScheduledTaskService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const crypto = yield* Crypto.Crypto;
    const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const coordinators = Option.getOrUndefined(
      yield* Effect.serviceOption(ProjectCoordinatorService),
    );
    const secretRequests = yield* SecretRequests.SecretRequests;
    const scheduler = yield* Scheduler.Scheduler;
    const updateHold = yield* ServiceUpdateHold.optional;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const processRunner = Option.getOrUndefined(
      yield* Effect.serviceOption(ProcessRunner.ProcessRunner),
    );
    const turnGate = yield* HandoffTurnGate;
    const threadHold = (task: Parameters<typeof routineThreadHold>[1]) =>
      routineThreadHold(turnGate, task);
    const admission = yield* ProjectAdmission.ProjectAdmission;
    // Optional: a host without provider snapshots fires every run as before.
    const providerRegistry = Option.getOrUndefined(
      yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
    );
    // Optional: without settings a fire whose provider cannot take it waits, never moves.
    const serverSettings = Option.getOrUndefined(
      yield* Effect.serviceOption(ServerSettings.ServerSettingsService),
    );
    // assertTaskAdmission reads Persi's switch from here.
    const withAideSetting = <A, E, R>(admission: Effect.Effect<A, E, R>) =>
      serverSettings === undefined
        ? admission
        : admission.pipe(
            Effect.provideService(ServerSettings.ServerSettingsService, serverSettings),
          );
    const readWebhookOrigin = yield* ScheduledTaskWebhookOrigin;
    // Coordinator-owned routines fire only on the copy that coordinates (see
    // ScheduledTaskCoordinatorGate). Without the role service the project's
    // own binding is read; without lease records nothing is fenced.
    const role = Option.getOrUndefined(
      yield* Effect.serviceOption(CoordinatorRole.CoordinatorRole),
    );
    const legacyHold = makeRoutineCoordinatorGate({
      role,
      wakeGate: yield* CoordinatorWakeGate,
      projects,
    });
    // Each routine's one runner decides where it fires (ScheduledTaskRunner); a
    // routine with none recorded yet follows the coordinator gate above. Built
    // below, once the scheduler's own writes exist.
    const runnerRef: { current: RoutineRunner | null } = { current: null };
    // A linked personal assistant's travelling routines run on the seat chosen in
    // Settings (ScheduledTaskPersonalRunner); everything else goes to the runner.
    const personalRoutineHold = makePersonalRoutineHold({
      projects,
      unlinkedByAll: (projectId) =>
        runnerRef.current === null
          ? Effect.succeed(false)
          : runnerRef.current.unlinkedByAll(projectId),
      restedCopy: (taskId) =>
        runnerRef.current === null
          ? Effect.succeed(false)
          : runnerRef.current.records
              .read(taskId)
              .pipe(
                Effect.map(
                  (record) => record?.state === "disarmed" && !isPendingCopyDelete(record),
                ),
              ),
    });
    const coordinatorHold: RoutineRunner["hold"] = (task) =>
      personalRoutineHold(task).pipe(
        Effect.flatMap((personal) =>
          personal.handled
            ? Effect.succeed(personal.hold)
            : runnerRef.current === null
              ? legacyHold(task)
              : runnerRef.current.hold(task),
        ),
      );
    // A routine made under another machine's grant runs only within that grant.
    const workGrants = yield* WorkGrants.WorkGrants;
    const routingContextFor = (task: Pick<ScheduledTask, "id" | "projectId">) =>
      providerRegistry === undefined || serverSettings === undefined
        ? Effect.succeed(null)
        : Effect.all([
            serverSettings.getSettings,
            projects.get(task.projectId).pipe(Effect.map(Option.getOrNull)),
          ]).pipe(
            Effect.map(([settings, project]) => ({
              rule: resolveProjectSettings(settings, task.projectId, project).settings,
              project,
            })),
            Effect.mapError((cause) =>
              taskError("Cannot read the routine's project settings.", {
                taskId: task.id,
                cause,
              }),
            ),
          );
    const grantHold = makeRoutineGrantGate({ sql, grants: workGrants, projects });
    /**
     * A grant routine's own thread runs as that grant's work: its origin is
     * recorded under a stable id before the thread exists, so its first turn,
     * and anything it starts, is already held to the grant (and interrupted
     * when the grant is revoked). Undefined for any other routine.
     */
    const grantedLaunch = (
      runsUnder: Extract<RoutineGrantHold, { kind: "run" }> | null,
      task: Pick<ScheduledTask, "id" | "createdAt">,
      replacing: string | null,
    ): Effect.Effect<ThreadId | undefined, ScheduledTaskError> =>
      runsUnder === null
        ? Effect.succeed(undefined)
        : Effect.gen(function* () {
            const threadId = ThreadId.make(
              ["thread", "routine", task.id, task.createdAt, replacing ?? "first"]
                .map(encodeURIComponent)
                .join(":"),
            );
            yield* workGrants
              .recordOrigin(threadId, routineWorkOrigin(runsUnder.coordinatorEnvironmentId))
              .pipe(
                Effect.mapError((cause) =>
                  taskError("Could not start the routine under its work grant.", {
                    taskId: task.id,
                    cause,
                  }),
                ),
              );
            return threadId;
          });
    const activeRuns = yield* Ref.make<ReadonlySet<ScheduledTaskId>>(new Set());
    // Sliding(1) coalesces the dirty-signal: every notification triggers a
    // full list() re-emit anyway, so a slow subscriber only ever needs the
    // latest signal — an unbounded backlog would just grow memory.
    const changesPubSub = yield* PubSub.sliding<void>(1);
    // Counts changes, so routine copies are read again only after one.
    const generation = yield* Ref.make(0);
    const notifyChanged = Ref.update(generation, (n) => n + 1).pipe(
      Effect.andThen(PubSub.publish(changesPubSub, undefined)),
      Effect.asVoid,
    );
    const { restRun, skipMissedRun, clearRestingNotes } = yield* makeRunSkips({
      notifyChanged,
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));

    const selectAllRows = () => sql<ScheduledTaskRow>`
      SELECT
        task_id,
        title,
        prompt,
        enabled,
        schedule_json,
        project_id,
        thread_id,
        workspace_strategy_json,
        model_selection_json,
        runtime_mode,
        interaction_mode,
        created_by,
        creation_source,
        created_at,
        updated_at,
        next_run_at,
        last_run_at,
        last_run_status,
        last_run_error,
        run_count,
        webhook_token,
        webhook_secret,
        run_policy_json
      FROM scheduled_tasks
      ORDER BY updated_at DESC, task_id ASC
    `;

    // Strict decode for the API surface: a corrupt row is a visible error.
    const listRows = Effect.fn("ScheduledTaskService.listRows")(function* () {
      const rows = yield* selectAllRows();
      const origin = yield* readWebhookOrigin;
      const tasks = yield* Effect.forEach(rows, (row) => decodeRow(row, origin), {
        concurrency: 1,
      });
      // One project read per project, not per routine.
      const projectsById = new Map<string, RoutineProject | null>();
      for (const projectId of new Set(tasks.map((task) => task.projectId)))
        projectsById.set(
          projectId,
          yield* readRoutineProject(projectId).pipe(
            Effect.provideService(ProjectStore.ProjectStoreV2, projects),
          ),
        );
      return tasks.map((task) =>
        asOwnThreadRoutine(task, projectsById.get(task.projectId) ?? null),
      );
    });

    const getRows = (id: ScheduledTaskId) => sql<ScheduledTaskRow>`
      SELECT
        task_id,
        title,
        prompt,
        enabled,
        schedule_json,
        project_id,
        thread_id,
        workspace_strategy_json,
        model_selection_json,
        runtime_mode,
        interaction_mode,
        created_by,
        creation_source,
        created_at,
        updated_at,
        next_run_at,
        last_run_at,
        last_run_status,
        last_run_error,
        run_count,
        webhook_token,
        webhook_secret,
        run_policy_json
      FROM scheduled_tasks
      WHERE task_id = ${id}
    `;

    // The routine as it runs and lists: never in the coordinator (see asOwnThreadRoutine).
    const ownThreadRoutine = (task: ScheduledTask) =>
      readRoutineProject(task.projectId).pipe(
        Effect.map((project) => asOwnThreadRoutine(task, project)),
        Effect.provideService(ProjectStore.ProjectStoreV2, projects),
      );

    /**
     * Load a task, returning `null` when it does not exist; real load/decode
     * failures propagate. A run takes the saver too: its definition and that
     * definition's saver come from one row (1550 AC-10).
     */
    const findTaskAndSaver = Effect.fn("ScheduledTaskService.findTaskAndSaver")(function* (
      id: ScheduledTaskId,
    ) {
      const rows = yield* getRows(id).pipe(
        Effect.mapError((cause) =>
          taskError("Could not load schedule task.", { taskId: id, cause }),
        ),
      );
      const row = rows[0];
      if (row === undefined) return null;
      const task = yield* decodeRow(row, yield* readWebhookOrigin);
      return { task, savedBy: yield* routineSaverOf(row.run_policy_json) };
    });
    const findTask = (id: ScheduledTaskId) =>
      findTaskAndSaver(id).pipe(Effect.map((found) => found?.task ?? null));

    const findWebhookCredentials = (id: ScheduledTaskId) =>
      getRows(id).pipe(
        Effect.map((rows) =>
          rows[0] === undefined
            ? null
            : { token: rows[0].webhook_token, secret: rows[0].webhook_secret },
        ),
        Effect.mapError((cause) =>
          taskError("Could not load schedule task.", { taskId: id, cause }),
        ),
      );

    const newWebhookToken = crypto.randomBytes(32).pipe(
      Effect.map((bytes) => Buffer.from(bytes).toString("base64url")),
      Effect.mapError((cause) => taskError("Could not generate webhook token.", { cause })),
    );

    const loadTask = Effect.fn("ScheduledTaskService.loadTask")(function* (id: ScheduledTaskId) {
      const task = yield* findTask(id);
      if (task === null) {
        return yield* taskError("Schedule task not found.", { taskId: id });
      }
      return task;
    });

    // Run-state columns (last_run_*, run_count) are intentionally absent from
    // the conflict clause: they are owned by the run transitions below, and a
    // concurrent settings save must not overwrite an in-flight increment.
    // Check existence in the write itself so an edit cannot undo a deletion
    // that landed after upsert loaded the previous task.
    // The saved policy with the copy mark the row already has.
    const copiedPolicy = sql`CASE
      WHEN json_extract(scheduled_tasks.run_policy_json, '$.copiedFrom') IS NULL
        THEN excluded.run_policy_json
      ELSE json_set(COALESCE(excluded.run_policy_json, '{}'), '$.copiedFrom',
        json_extract(scheduled_tasks.run_policy_json, '$.copiedFrom'))
    END`;
    const saveTask = (
      task: ScheduledTask,
      requireExisting: boolean,
      webhook: {
        readonly token: string | null;
        readonly secret: string | null;
        /** False when the save carried no new secret, so a concurrent change survives. */
        readonly secretChanged: boolean;
      },
      onceGeneration: number,
      /** Undefined keeps the grant the row has; null clears it. */
      grantedBy: ScheduledTaskGrantedBy | null | undefined,
      /** Who saved this definition; undefined records no one (1550 AC-10). */
      savedBy: CardAnswerProvenance | undefined,
    ) =>
      sql<{ task_id: string }>`
        INSERT INTO scheduled_tasks (
          task_id,
          title,
          prompt,
          enabled,
          schedule_json,
          project_id,
          thread_id,
          workspace_strategy_json,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          created_by,
          creation_source,
          created_at,
          updated_at,
          next_run_at,
          last_run_at,
          last_run_status,
          last_run_error,
          run_count,
          webhook_token,
          webhook_secret,
          run_policy_json
        )
        SELECT
          ${task.id},
          ${task.title},
          ${task.prompt},
          ${task.enabled ? 1 : 0},
          ${JSON.stringify(task.schedule)},
          ${task.projectId},
          ${task.threadId},
          ${JSON.stringify(task.workspaceStrategy)},
          ${JSON.stringify(task.modelSelection)},
          ${task.runtimeMode},
          ${task.interactionMode},
          ${task.createdBy},
          ${task.creationSource},
          ${task.createdAt},
          ${task.updatedAt},
          ${task.nextRunAt},
          ${task.lastRunAt},
          ${task.lastRunStatus},
          ${task.lastRunError},
          ${task.runCount},
          ${webhook.token},
          ${webhook.secret},
          ${encodeRunPolicyJson({ ...task, grantedBy, modeSetBy: savedBy }, onceGeneration)}
        WHERE ${requireExisting ? 0 : 1} = 1
           OR EXISTS (SELECT 1 FROM scheduled_tasks WHERE task_id = ${task.id})
        ON CONFLICT (task_id)
        DO UPDATE SET
          title = excluded.title,
          prompt = excluded.prompt,
          enabled = excluded.enabled,
          schedule_json = excluded.schedule_json,
          project_id = excluded.project_id,
          thread_id = excluded.thread_id,
          workspace_strategy_json = excluded.workspace_strategy_json,
          model_selection_json = excluded.model_selection_json,
          -- A copy kept from the coordinator (ScheduledTaskCopies) stays one across
          -- edits, and a save that names no grant keeps the one the routine has.
          run_policy_json = CASE
            WHEN ${grantedBy === undefined ? 1 : 0} = 1
              AND json_extract(scheduled_tasks.run_policy_json, '$.grantedBy') IS NOT NULL
              THEN json_set(COALESCE(${copiedPolicy}, '{}'), '$.grantedBy',
                json(json_extract(scheduled_tasks.run_policy_json, '$.grantedBy')))
            ELSE ${copiedPolicy}
          END,
          runtime_mode = excluded.runtime_mode,
          interaction_mode = excluded.interaction_mode,
          creation_source = excluded.creation_source,
          updated_at = excluded.updated_at,
          next_run_at = excluded.next_run_at,
          -- Only rotate changes a live token, so a save racing a rotation
          -- cannot bring the old URL back.
          webhook_token = CASE
            WHEN excluded.webhook_token IS NULL THEN NULL
            ELSE COALESCE(scheduled_tasks.webhook_token, excluded.webhook_token)
          END,
          webhook_secret = CASE
            WHEN ${webhook.secretChanged ? 1 : 0} = 1 THEN excluded.webhook_secret
            ELSE scheduled_tasks.webhook_secret
          END
        RETURNING task_id
      `.pipe(
        Effect.mapError((cause) =>
          taskError("Could not save schedule task.", { taskId: task.id, cause }),
        ),
        Effect.flatMap((rows) =>
          rows.length > 0
            ? Effect.void
            : taskError("Schedule task not found.", { taskId: task.id }),
        ),
      );

    const deleteRow = (id: ScheduledTaskId) =>
      sql
        .withTransaction(
          sql`DELETE FROM scheduled_task_webhook_deliveries WHERE task_id = ${id}`.pipe(
            Effect.andThen(
              sql`UPDATE scheduled_task_run_receipts SET result_json = NULL, task_created_at = '' WHERE task_id = ${id}`,
            ),
            Effect.andThen(sql`DELETE FROM scheduled_tasks WHERE task_id = ${id}`),
          ),
        )
        .pipe(
          Effect.mapError((cause) =>
            taskError("Could not delete schedule task.", { taskId: id, cause }),
          ),
        );

    // Run-state transitions use targeted UPDATEs (never the full-row upsert) so
    // a completing run cannot resurrect a deleted task or clobber concurrent
    // edits to the task definition.
    const markRunning = (task: ScheduledTask, startedAtIso: string) =>
      sql<{ task_id: string }>`
        UPDATE scheduled_tasks
        SET updated_at = ${startedAtIso},
            last_run_at = ${startedAtIso},
            last_run_status = 'running',
            last_run_error = NULL
        WHERE task_id = ${task.id} AND created_at = ${task.createdAt}
          AND last_run_status <> 'running' AND run_count = ${task.runCount}
          AND last_run_at IS ${task.lastRunAt} AND next_run_at IS ${task.nextRunAt}
        RETURNING task_id
      `.pipe(
        Effect.mapError((cause) =>
          taskError("Could not mark schedule task as running.", { taskId: task.id, cause }),
        ),
        // A task deleted after the re-read must not be dispatched from the stale snapshot.
        Effect.flatMap((rows) =>
          rows.length > 0
            ? Effect.void
            : taskError("Routine was changed, deleted, or admitted by another worker.", {
                taskId: task.id,
              }),
        ),
      );

    const markCompleted = (input: {
      readonly id: ScheduledTaskId;
      readonly completedAtIso: string;
      readonly nextRunAtIso: string | null;
      readonly status: "succeeded" | "failed";
      readonly error: string | null;
      readonly startedAtIso: string;
      /** False for a deferred occurrence: nothing ran. */
      readonly countRun: boolean;
      /** A one-time task whose run is over without one to start, or a met watch. */
      readonly disable: boolean;
    }) =>
      sql`
        UPDATE scheduled_tasks
        SET updated_at = ${input.completedAtIso},
            enabled = CASE WHEN ${input.disable ? 1 : 0} = 1 THEN 0 ELSE enabled END,
            next_run_at = ${input.nextRunAtIso},
            last_run_status = ${input.status},
            last_run_error = ${input.error},
            run_count = run_count + ${input.countRun ? 1 : 0}
        WHERE task_id = ${input.id}
          AND last_run_status = 'running'
          AND last_run_at = ${input.startedAtIso}
      `.pipe(
        Effect.mapError((cause) =>
          taskError("Could not record schedule task run.", { taskId: input.id, cause }),
        ),
      );

    const recordTurnFailure = makeRecordTurnFailure({ sql, findTask, notifyChanged });

    // Best-effort escape hatch: if anything fails between markRunning and
    // markCompleted, write a full terminal record so runDueTasks neither skips
    // the task forever (it filters out 'running' rows) nor re-fires it
    // immediately: the dispatch may already have gone out, so next_run_at must
    // advance and run_count must count the attempt. A one-time task's fired
    // slot has nowhere to advance to: once its post went out, or after
    // ONCE_POST_ATTEMPTS fires that got stuck before posting, it turns off
    // with the error. Until then it backs off like a run a restart cut off,
    // under the same fire key, so the next try posts the same occurrence once.
    const releaseStuckRun = (
      task: ScheduledTask,
      message: string,
      scheduled: boolean,
      fire: StuckFire,
    ) =>
      Effect.gen(function* () {
        const now = yield* localNow;
        // Compute the next occurrence from the current row so a schedule
        // edited while the run was in flight is honoured; fall back to the
        // run's snapshot only if the re-read itself fails.
        const reread = yield* Effect.result(findTask(task.id));
        if (Result.isSuccess(reread) && reread.success === null) return; // deleted — nothing to release
        const source = Result.isSuccess(reread) && reread.success !== null ? reread.success : task;
        const ownSlot =
          scheduled &&
          source.schedule.type === "once" &&
          isSameSchedule(task.schedule, source.schedule);
        const retire =
          ownSlot &&
          (yield* stuckOnceFire(source, fire, message).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ));
        const next = retire ? null : nextRunAfterStuck(source, now, DEFER_DEFAULT_MS);
        yield* sql`
          UPDATE scheduled_tasks
          SET last_run_status = 'failed',
              last_run_error = ${
                retire
                  ? `${message} ${ONCE_TURNED_OFF}`
                  : ownSlot && next !== null
                    ? `Trying again at ${next}: ${message}`
                    : message
              },
              enabled = CASE WHEN ${retire ? 1 : 0} = 1 THEN 0 ELSE enabled END,
              next_run_at = ${next},
              updated_at = ${iso(now)},
              run_count = run_count + 1
          WHERE task_id = ${task.id} AND last_run_status = 'running'
        `;
        yield* notifyChanged;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not release stuck schedule task run", {
            taskId: task.id,
            cause,
          }),
        ),
      );

    /** Refused, with the reason shown as is, while the service is held or gated for an update. */
    const refuseWhileUpdating = (taskId: ScheduledTaskId) =>
      updateHold
        .refuse("scheduled-task.run")
        .pipe(Effect.catch((refused) => Effect.fail(taskError(refused.message, { taskId }))));

    // An archived or paused project refuses its routines until it is restored.
    // Its due runs move on to their next time instead of failing on every poll,
    // and the first one says why, once per task. A one-time task keeps its
    // slot, so it fires once the project is back, and is not rewritten meanwhile.
    const suspendedTasks = yield* Ref.make<ReadonlySet<string>>(new Set());
    const deferSuspendedRun = Effect.fn("ScheduledTaskService.deferSuspendedRun")(function* (
      task: ScheduledTask,
      state: "archived" | "paused" | "assistant-off",
      now: DateTime.DateTime,
    ) {
      const next = nextRunAfter(task, now, false);
      const first = yield* Ref.modify(suspendedTasks, (ids) =>
        ids.has(task.id) ? [false, ids] : [true, new Set([...ids, task.id])],
      );
      if (first) {
        yield* Effect.logWarning("Scheduled task skipped while its project is not active", {
          taskId: task.id,
          projectId: task.projectId,
          reason: state,
          nextRunAt: next,
        });
      }
      if (next === task.nextRunAt) return task;
      yield* sql`
        UPDATE scheduled_tasks
        SET next_run_at = ${next},
            updated_at = ${iso(now)}
        WHERE task_id = ${task.id}
          AND next_run_at IS ${task.nextRunAt}
      `.pipe(
        Effect.mapError((cause) =>
          taskError("Could not reschedule schedule task run.", { taskId: task.id, cause }),
        ),
      );
      yield* notifyChanged;
      return { ...task, nextRunAt: next, updatedAt: iso(now) };
    });

    const runTask = Effect.fn("ScheduledTaskService.runTask")(function* (
      task: ScheduledTask,
      trigger: "scheduled" | "manual" | "webhook",
      webhook?: { readonly deliveryId: string; readonly prompt: string },
      manualCommandId?: CommandId,
      ranBy?: CardAnswerProvenance,
    ) {
      // A run records its receipt first, which an update in progress must not see.
      yield* refuseWhileUpdating(task.id);
      const reserved = yield* Ref.modify(activeRuns, (active) => {
        if (active.has(task.id)) return [false, active] as const;
        const next = new Set(active);
        next.add(task.id);
        return [true, next] as const;
      });
      if (!reserved) {
        if (trigger !== "scheduled") {
          return yield* taskError("Schedule task is already running.", { taskId: task.id });
        }
        return task;
      }
      const admitted = yield* Ref.make(false);
      // What a stuck fire got to, for releaseStuckRun.
      const stuckFire = yield* Ref.make(NO_STUCK_FIRE);
      return yield* Effect.gen(function* () {
        const startedAt = yield* localNow;
        const startedAtIso = iso(startedAt);

        // The in-memory snapshot may be stale: re-read before touching run
        // state. The task may have been deleted, paused, or postponed since
        // the poll loaded it — none of those may fire.
        const fresh = yield* findTaskAndSaver(task.id);
        const stored = fresh?.task ?? null;
        // An own thread that is gone counts as none: this run starts a new one.
        const active =
          stored === null
            ? null
            : yield* ownThreadRoutine(stored).pipe(
                Effect.flatMap(withLiveOwnThread),
                Effect.provideService(SqlClient.SqlClient, sql),
              );
        if (active === null) {
          if (webhook !== undefined) {
            return yield* new WebhookDeliverySkipped({
              reason: "The task was deleted before this delivery ran.",
            });
          }
          // A manual run on a just-deleted task must fail loudly, not report
          // a successful run that never dispatched.
          if (trigger !== "scheduled") {
            return yield* taskError("Schedule task not found.", { taskId: task.id });
          }
          return task;
        }
        // A next_run_at corrupted between the poll read and this re-read must
        // not defect the poll; an unparseable value is treated as not due.
        const parsedNextRunAt =
          active.nextRunAt === null ? Option.none() : DateTime.make(active.nextRunAt);
        if (
          trigger === "scheduled" &&
          (!active.enabled ||
            Option.isNone(parsedNextRunAt) ||
            DateTime.toEpochMillis(parsedNextRunAt.value) > DateTime.toEpochMillis(startedAt))
        ) {
          return active;
        }
        // A queued delivery must not run a task that was paused, deleted and
        // recreated under the same id, or switched to another trigger while
        // it waited for its turn.
        if (webhook !== undefined) {
          const reason =
            active.createdAt !== task.createdAt
              ? "The task was replaced before this delivery ran."
              : active.schedule.type !== "webhook"
                ? "The task's trigger changed before this delivery ran."
                : !active.enabled
                  ? "The task was paused before this delivery ran."
                  : null;
          if (reason !== null) return yield* new WebhookDeliverySkipped({ reason });
        }

        const hold = yield* coordinatorHold(active);
        if (hold !== null) {
          // A copy at rest never writes `running`; one that waits stays due.
          if (trigger === "scheduled")
            return hold.kind === "rest" ? yield* restRun(active, hold.note, startedAt) : active;
          const said = hold.kind === "rest" ? hold.note : hold.reason;
          if (webhook !== undefined) return yield* new WebhookDeliverySkipped({ reason: said });
          return yield* taskError(said, { taskId: active.id });
        }
        // After the coordinator gate, so a copy at rest is never turned off here.
        // Only a pin or a thread-following fire actually uses the saved selection.
        // Resolve project mode once so grant, team rules and dispatch agree.
        const routingContext = yield* routingContextFor(active);
        const usesTrack =
          routingContext !== null && routineTrack(active, routingContext.rule) !== null;
        const grant = yield* grantHold(active, usesTrack);
        if (grant !== null && grant.kind !== "run") {
          if (grant.kind === "off") yield* notifyChanged;
          if (trigger === "scheduled")
            return grant.kind === "off"
              ? { ...active, enabled: false, nextRunAt: null }
              : yield* restRun(active, grant.note, startedAt);
          if (webhook !== undefined)
            return yield* new WebhookDeliverySkipped({ reason: grant.note });
          return yield* taskError(grant.note, { taskId: active.id });
        }
        const runsUnder = grant?.kind === "run" ? grant : null;

        const byRunner = runnerRef.current !== null && (yield* runnerRef.current.ownsRun(active));
        const suspended = yield* assertTaskAdmission(active, { byRunner }).pipe(
          withAideSetting,
          Effect.provideService(ProjectStore.ProjectStoreV2, projects),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.as(null),
          Effect.catch((error) => {
            const state = trigger === "scheduled" ? suspendedProjectState(error) : null;
            return state === null ? Effect.fail(error) : Effect.succeed(state);
          }),
        );
        if (suspended !== null) return yield* deferSuspendedRun(active, suspended, startedAt);
        yield* Ref.update(suspendedTasks, (ids) => {
          if (!ids.has(active.id)) return ids;
          const next = new Set(ids);
          next.delete(active.id);
          return next;
        });
        const dispatchHold = (
          threadId: string | null,
        ): Effect.Effect<RoutineCoordinatorHold | null> =>
          threadHold({ ...active, threadId }).pipe(
            Effect.flatMap((held) =>
              held !== null || threadId === null
                ? Effect.succeed(held)
                : routineInFlight(
                    active,
                    threadId,
                    trigger === "scheduled",
                    DateTime.toEpochMillis(startedAt),
                  ).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.orElseSucceed(() => "Could not verify the routine thread's status."),
                    Effect.map((reason): RoutineCoordinatorHold | null =>
                      reason ? { kind: "wait", reason } : null,
                    ),
                  ),
            ),
          );
        const blockedThread = yield* dispatchHold(active.threadId);
        if (blockedThread !== null) {
          if (trigger === "scheduled") return active;
          const reason = blockedThread.kind === "rest" ? blockedThread.note : blockedThread.reason;
          if (webhook !== undefined) return yield* new WebhookDeliverySkipped({ reason });
          return yield* taskError(reason, { taskId: active.id });
        }
        yield* markRunning(active, startedAtIso);
        yield* Ref.set(admitted, true);

        // A scheduled occurrence that waited for its provider keeps its fire
        // key, so its later dispatch is the same message, sent once. A
        // webhook run is keyed by its delivery so the same delivery can
        // never dispatch twice.
        // A one-time task's arming keys its fire, so turning it back on or
        // moving it posts anew (see scheduledFireKey).
        const generation =
          trigger === "scheduled" && active.schedule.type === "once"
            ? yield* readOnceGeneration(active).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError((cause) =>
                  taskError("Could not read schedule task.", { taskId: active.id, cause }),
                ),
              )
            : 0;
        const pending =
          trigger === "scheduled"
            ? yield* pendingOccurrence(active, generation).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.catch((cause) =>
                  Effect.logWarning("Could not read a routine's waiting run", {
                    taskId: active.id,
                    cause,
                  }).pipe(Effect.as(null)),
                ),
              )
            : null;
        // A blocked retry stays quiet until the route or the outcome changes.
        if (!pending?.waitingForProvider) yield* notifyChanged;
        const fireKey =
          pending?.fireKey ??
          (webhook === undefined
            ? manualCommandId === undefined
              ? trigger === "scheduled"
                ? scheduledFireKey(active, generation)
                : `${active.id}:${yield* crypto.randomUUIDv4}:manual`
              : `${active.id}:manual:${manualCommandId}`
            : `${active.id}:webhook:${webhook.deliveryId}`);
        const failedBefore = pending?.failedPosts ?? 0;
        yield* Ref.set(stuckFire, {
          ...NO_STUCK_FIRE,
          key: fireKey,
          startedAtIso,
          failedPosts: failedBefore,
        });
        const ids = occurrenceIds(fireKey);
        const commandId = CommandId.make(ids.commandId);
        const messageId = MessageId.make(ids.messageId);
        // Dispatch from the fresh row so prompt/model/binding edits made
        // after the poll read are honoured. A webhook prompt was rendered
        // from the row when the request arrived.
        let prompt = expandRoutinePrompt(webhook?.prompt ?? active.prompt);
        if (active.brief) {
          const { year, month, day } = DateTime.toParts(startedAt);
          prompt =
            routineBriefHeader({
              title: active.title,
              brief: active.brief,
              date: { year, month, day },
            }) + prompt;
        }
        // A command routine wakes the thread only when its check passes; a
        // quiet check ends the run here, without any agent or provider.
        // Judged at every run, webhook fires included: a routine keeps the mode it
        // was saved with, and the rules may have tightened since. A refused run
        // starts nothing, and its check's unattended command does not run either.
        const projectRules = yield* teamRulesForThread(projects, {
          projectId: ProjectId.make(active.projectId),
        });
        const boundThread =
          projectRules.status !== "active" || active.threadId === null
            ? null
            : yield* threadManagement
                .getThreadShell(ThreadId.make(active.threadId))
                .pipe(Effect.orElseSucceed(() => null));
        // A worktree can narrow further; one with rules its project lacks meets them at the turn.
        const teamRules =
          boundThread?.worktreePath === null || boundThread?.worktreePath === undefined
            ? projectRules
            : yield* teamRulesForThread(projects, {
                projectId: ProjectId.make(active.projectId),
                worktreePath: boundThread.worktreePath,
              });
        // A first run has no thread yet: a person's routine takes the project's saved
        // mode at creation, so that is the mode to judge.
        const firstRunMode =
          boundThread !== null || teamRules.status !== "active" || serverSettings === undefined
            ? active.runtimeMode
            : routineFirstRunMode(
                active,
                yield* serverSettings.getSettings.pipe(
                  Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
                ),
                teamRules,
              );
        // A check runs a shell command with no approval, so it needs full access
        // whatever mode the thread runs in.
        const finalSelection = isModelPinned(active)
          ? active.modelSelection
          : (boundThread?.modelSelection ?? active.modelSelection);
        // An own thread is moved to the routine's mode before the turn (syncOwnThreadMode).
        const runMode =
          active.ownThread && boundThread !== null
            ? active.runtimeMode
            : (boundThread?.runtimeMode ?? firstRunMode);
        const teamRulesRefusal =
          teamRulesRoutineRefusal(teamRules, runMode) ??
          teamRulesCarriedRefusal(boundThread?.origin?.carried, runMode) ??
          (active.check === null || active.check === undefined
            ? null
            : teamRulesRoutineRefusal(teamRules, "full-access")) ??
          (teamRules.status !== "active" || usesTrack
            ? null
            : teamRulesSelectionRefusal(teamRules, {
                driver:
                  serverSettings === undefined
                    ? finalSelection.instanceId
                    : teamRulesInstanceDriver(
                        yield* serverSettings.getSettings.pipe(
                          Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
                        ),
                        finalSelection.instanceId,
                      ),
                model: finalSelection.model,
              }));
        // A narrow project's conversations run with no shell (1687 AC-05): a
        // routine's check command would be one, so the run fails with the
        // reason instead of running it. An unreadable project refuses too.
        const narrowCheckRefusal =
          active.check === null || active.check === undefined
            ? null
            : yield* projects.get(active.projectId).pipe(
                Effect.map((project) =>
                  projectKeepsConversationsNarrow(Option.getOrUndefined(project))
                    ? NARROW_CONVERSATION_CHECK_MESSAGE
                    : null,
                ),
                Effect.orElseSucceed(() => NARROW_CONVERSATION_CHECK_MESSAGE),
              );
        const check =
          teamRulesRefusal === null && narrowCheckRefusal === null ? (active.check ?? null) : null;
        const checkRoot =
          check === null || processRunner === undefined
            ? undefined
            : yield* projects.get(active.projectId).pipe(
                Effect.map((project) => Option.getOrUndefined(project)?.workspaceRoot ?? undefined),
                Effect.orElseSucceed(() => undefined),
              );
        // The thread gate again after every await above, right before the check starts:
        // a handoff fenced meanwhile starts no process here (1390 AC-45). Between this
        // decision and the process start only local workspace access remains (the
        // spawner's access check on the check folder), so a fence written in that window
        // can still see one check start here; serializing start with the fence writer is
        // a follow-up. A check that already started is a local command with its own
        // timeout: it is not stopped, and if the gate still refuses at send time, the
        // scheduler does not send its prompt.
        const held: { current: RoutineCoordinatorHold | null } = {
          current: check === null ? null : yield* dispatchHold(active.threadId),
        };
        const pinned = isModelPinned(active);
        const sendModel = (threadId: ThreadId) =>
          pinned
            ? Effect.succeed(active.modelSelection)
            : coordinators === undefined
              ? Effect.succeed(undefined)
              : coordinators.nextTurnModel(active.projectId, threadId);
        // One snapshot and one choice for the check and send. Never ask a
        // classifier to choose a track, including on a thread's first launch.
        const readRoute =
          providerRegistry === undefined ||
          held.current !== null ||
          teamRulesRefusal !== null ||
          narrowCheckRefusal !== null
            ? Effect.succeed(null)
            : providerRegistry.getProviders.pipe(
                Effect.flatMap((providers) =>
                  Effect.gen(function* () {
                    const rule = routingContext?.rule ?? null;
                    const project = routingContext?.project ?? null;
                    const selection =
                      active.threadId === null || routineTrack(active, rule) !== null
                        ? active.modelSelection
                        : yield* sendModel(ThreadId.make(active.threadId));
                    return yield* routeRoutineFire({
                      task: active,
                      providers,
                      rule,
                      project: project as Parameters<typeof routeRoutineFire>[0]["project"],
                      destination: { threadId: active.threadId, modelSelection: selection },
                      nowMs: DateTime.toEpochMillis(startedAt),
                      allowed: (provider, model) =>
                        (runsUnder === null ||
                          accountInGrant(runsUnder.accounts, provider.instanceId)) &&
                        (teamRules.status !== "active" ||
                          teamRulesSelectionRefusal(teamRules, {
                            driver: provider.driver,
                            model,
                          }) === null),
                    });
                  }),
                ),
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.catch((cause) =>
                  Effect.logWarning("Could not check a routine's provider", {
                    taskId: active.id,
                    cause,
                  }).pipe(
                    Effect.as({
                      type: "defer" as const,
                      stable: true,
                      reason: "Could not check the routine's provider.",
                      untilMs: DateTime.toEpochMillis(startedAt) + DEFER_DEFAULT_MS,
                    }),
                  ),
                ),
              );
        // A deferred check already passed. Do not run its command on each
        // blocked tick. When capacity returns, confirm the condition is still
        // true before acting. No command output is stored in retry receipts.
        const retry = pending?.waitingForProvider && check !== null ? yield* readRoute : null;
        if (retry?.type === "fire") held.current = yield* dispatchHold(active.threadId);
        const checked =
          check === null || held.current !== null || retry?.type === "defer"
            ? null
            : yield* Effect.exit(
                processRunner === undefined
                  ? Effect.fail("Command checks are not available on this host.")
                  : runScheduledTaskCheck(processRunner, check, checkRoot),
              );
        if (check !== null && checked?._tag === "Success" && checked.value.passed) {
          prompt = checkedPrompt(prompt, check, checked.value.output);
        }
        const route =
          held.current !== null ||
          (checked !== null && (checked._tag === "Failure" || !checked.value.passed))
            ? null
            : retry?.type === "defer"
              ? retry
              : yield* readRoute;
        // Only a scheduled occurrence can wait; a run someone asked for now
        // reports why it did not run.
        const routeDeferral = route?.type === "defer" && trigger === "scheduled" ? route : null;
        const providerSkip =
          route?.type === "defer" && routeDeferral === null
            ? `Skipped: ${reasonLine(route.reason)}`
            : null;
        const routedModel = route?.type === "fire" ? route.modelSelection : undefined;
        if (route?.type === "defer" && pending === null)
          yield* Effect.logWarning("Scheduled task run cannot start on its provider", {
            taskId: active.id,
            reason: route.reason,
            deferred: routeDeferral !== null,
          });
        // The thread this fire posted to, for following its run.
        let dispatchedTo: ThreadId | null = null;
        const recordDispatch = (threadId: ThreadId) =>
          Effect.sync(() => {
            dispatchedTo = threadId;
          }).pipe(Effect.andThen(Ref.update(stuckFire, (fire) => ({ ...fire, posted: true }))));

        // A routine's own thread runs in the routine's saved mode; a raise records
        // who asked for this run, else for a scheduled one the saver of the
        // definition this run read, from the same row (1550).
        const syncOwnThreadMode = (threadId: ThreadId) =>
          syncRoutineThreadMode({
            task: active,
            threadId,
            commandId,
            raisedBy: Effect.succeed(trigger === "manual" ? ranBy : fresh?.savedBy),
            judgeRaise: trigger === "manual",
            threads: threadManagement,
          }).pipe(
            // Team rules judged the routine's mode: a thread left in another must not run.
            Effect.mapError((cause) =>
              cause._tag === "ScheduledTaskError"
                ? cause
                : taskError("Could not run the routine in its saved mode.", {
                    taskId: active.id,
                    cause,
                  }),
            ),
          );

        // Post the prompt into a thread of the routine's project, re-checking
        // the destination under the project lock.
        const sendTo = (threadId: ThreadId, text: string) =>
          admission.withLock(
            active.projectId,
            assertTaskAdmission({ ...active, threadId }, { byRunner }).pipe(
              withAideSetting,
              Effect.provideService(ProjectStore.ProjectStoreV2, projects),
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.andThen(syncOwnThreadMode(threadId)),
              Effect.andThen(route === null ? sendModel(threadId) : Effect.succeed(routedModel)),
              // The thread gate once more, right before the prompt goes out (1390 AC-45).
              Effect.flatMap((modelSelection) =>
                dispatchHold(threadId).pipe(
                  Effect.flatMap((hold) =>
                    hold !== null
                      ? Effect.sync(() => {
                          held.current = hold;
                        })
                      : threadManagement
                          .sendToThread({
                            projectId: active.projectId,
                            commandId,
                            threadId,
                            messageId,
                            scheduledTaskId: active.id,
                            text,
                            attachments: [],
                            ...(modelSelection === undefined ? {} : { modelSelection }),
                            // Scheduled prompts must not interrupt tools in the bound thread.
                            mode: "queue",
                            createdBy: active.createdBy,
                            creationSource: active.creationSource,
                          })
                          .pipe(Effect.andThen(recordDispatch(threadId))),
                  ),
                ),
              ),
            ),
          );

        // A routine with a thread of its own starts it, titled after the
        // routine, and binds it; a launch resumed after an interrupted run
        // gets this run's prompt as a follow-up.
        const launchOwnThreadUnchecked = (replacing: string | null) =>
          Effect.gen(function* () {
            const threadId = yield* grantedLaunch(runsUnder, active, replacing);
            return yield* threadLaunch.launch({
              ...(threadId === undefined ? {} : { threadId }),
              commandId: ownThreadLaunchCommandId(active, replacing),
              projectId: active.projectId,
              title: active.title,
              modelSelection: routedModel ?? active.modelSelection,
              ...(route?.type === "fire" && route.routing ? { routing: route.routing } : {}),
              runtimeMode: active.runtimeMode,
              interactionMode: active.interactionMode,
              workspaceStrategy: active.workspaceStrategy,
              initialMessage: {
                messageId,
                scheduledTaskId: active.id,
                text: prompt,
                attachments: [],
              },
              createdBy: active.createdBy,
              creationSource: active.creationSource,
            });
          }).pipe(
            Effect.tap(({ threadId }) =>
              bindOwnThread({
                taskId: active.id,
                replacing,
                threadId,
                updatedAt: startedAtIso,
              }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
            ),
            Effect.tap(({ threadId }) => recordDispatch(threadId)),
            // Resumed by a later run: its prompt is not in the thread yet.
            Effect.flatMap(({ threadId, resumed, projection }) =>
              resumed && !projection.messages.some((message) => message.id === messageId)
                ? sendTo(threadId, prompt)
                : Effect.void,
            ),
          );

        // A pre-run check can outlive a project handoff. Recheck ownership at
        // dispatch, under the same reentrant lock used by bound-thread sends.
        const launchOwnThread = (replacing: string | null) =>
          admission.withLock(
            active.projectId,
            assertTaskAdmission(active, { byRunner }).pipe(
              withAideSetting,
              Effect.provideService(ProjectStore.ProjectStoreV2, projects),
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.andThen(launchOwnThreadUnchecked(replacing)),
            ),
          );

        // Effect.exit (not Effect.result) so defects and interruptions in the
        // dispatch are also captured and recorded as a failed run instead of
        // aborting before markCompleted.
        const dispatched =
          held.current !== null
            ? Exit.void
            : teamRulesRefusal !== null
              ? Exit.fail(taskError(teamRulesRefusal.message, { taskId: active.id }))
              : narrowCheckRefusal !== null
                ? Exit.fail(taskError(narrowCheckRefusal, { taskId: active.id }))
                : checked !== null && checked._tag === "Failure"
                  ? checked
                  : route?.type === "defer" || (checked !== null && !checked.value.passed)
                    ? Exit.void
                    : active.threadId !== null
                      ? yield* Effect.exit(sendTo(ThreadId.make(active.threadId), prompt))
                      : // No live thread yet: start the routine's own (see asOwnThreadRoutine),
                        // replacing whatever thread the stored row still names.
                        yield* Effect.exit(launchOwnThread(stored?.threadId ?? null));
        // Held by its thread's gate after admission: a scheduled slot stays due and is
        // looked at again on the next pass; a run asked for now reports why.
        const heldReason =
          held.current === null
            ? null
            : held.current.kind === "rest"
              ? held.current.note
              : held.current.reason;
        const result =
          heldReason !== null && trigger !== "scheduled"
            ? Exit.fail(taskError(heldReason, { taskId: active.id }))
            : dispatched;
        const deferral =
          routeDeferral ??
          (heldReason === null || trigger !== "scheduled"
            ? null
            : { reason: heldReason, untilMs: DateTime.toEpochMillis(startedAt) });

        const completedAt = yield* localNow;
        const runSucceeded =
          result._tag === "Success" && route?.type !== "defer" && heldReason === null;
        const lastRunStatus = runSucceeded ? ("succeeded" as const) : ("failed" as const);
        // Re-read the task so the next run is computed from the schedule as it
        // is *now* (the user may have edited or deleted it while we ran).
        const current = yield* findTask(task.id);
        const scheduleSource = current ?? task;
        const failedPosts = (pending?.failedPosts ?? 0) + (result._tag === "Failure" ? 1 : 0);
        const once = onceFireOutcome({
          trigger,
          fired: active.schedule,
          current: scheduleSource,
          deferred: deferral !== null,
          dispatched: dispatchedTo !== null,
          failed: result._tag === "Failure",
          // A check that cannot run will not run on a retry either.
          final:
            result._tag === "Failure" && (result === checked || isFinalPostFailure(result.cause)),
          failedPosts,
          completedAtMs: DateTime.toEpochMillis(completedAt),
        });
        // A waiting occurrence comes back at its retry time, not the next one.
        const waitUntilMs = deferral?.untilMs ?? once.retryAtMs;
        const deferredUntil =
          waitUntilMs === null || !scheduleSource.enabled
            ? null
            : iso(DateTime.makeUnsafe(waitUntilMs));
        if (result._tag === "Failure") {
          // The task keeps a short reason; the whole cause is for the server log only.
          yield* Effect.logWarning("Scheduled task run failed to dispatch", {
            taskId: active.id,
            cause: result.cause,
          });
        }
        const failure = result._tag === "Success" ? null : dispatchFailureReason(result.cause);
        const lastRunError =
          routeDeferral !== null &&
          (active.modelPinned || active.modelTrack || routeDeferral.stable === true)
            ? `Deferred until a provider is ready: ${reasonLine(routeDeferral.reason)}`
            : deferral !== null
              ? `Deferred${deferredUntil === null ? "" : ` until ${deferredUntil}`}: ${reasonLine(deferral.reason)}`
              : once.retryAtMs !== null
                ? `${deferredUntil === null ? "" : `Trying again at ${deferredUntil}: `}${failure}`
                : once.gaveUp
                  ? `${failure} ${ONCE_TURNED_OFF}`
                  : (providerSkip ?? failure);
        // A one-shot watch is over once its check passed and its prompt went
        // out: it turns itself off, so the woken agent need not.
        const watchMet =
          scheduleSource.check?.stopAfterPass === true &&
          checked?._tag === "Success" &&
          checked.value.passed &&
          runSucceeded &&
          dispatchedTo !== null;
        const completed: ScheduledTask = {
          ...scheduleSource,
          enabled: scheduleSource.enabled && !once.disable && !watchMet,
          updatedAt: iso(completedAt),
          lastRunAt: startedAtIso,
          nextRunAt: watchMet
            ? null
            : waitUntilMs !== null
              ? deferredUntil
              : nextRunAfter(scheduleSource, completedAt, once.fired),
          lastRunStatus,
          lastRunError,
          runCount: scheduleSource.runCount + (deferral === null ? 1 : 0),
        };
        if (current !== null) {
          // The occurrence is recorded first: a waiting one must be found by
          // the fire that retries it, and a dispatched one is followed to its
          // run's real outcome.
          const occurrence = firedOccurrence({
            fireKey,
            waiting: waitUntilMs !== null,
            waitingForProvider: routeDeferral !== null,
            dispatchedTo: runSucceeded ? dispatchedTo : null,
            messageId,
            dispatchedAt: startedAtIso,
            reason:
              waitUntilMs !== null ? lastRunError : route?.type === "fire" ? route.note : null,
            failedPosts,
          });
          // A waiting occurrence this fire ended without posting is over, so
          // a later fire does not pick up its fire key again.
          const closed =
            occurrence ??
            (pending === null
              ? null
              : { ...pending, state: "failed" as const, reason: lastRunError });
          if (closed !== null)
            yield* saveOccurrence(current, closed, startedAtIso).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError((cause) =>
                taskError("Could not record schedule task run.", { taskId: task.id, cause }),
              ),
            );
          // startedAtIso in the guard ensures this writes only to the row this
          // run marked as running — a task deleted mid-run and recreated with
          // the same id (idempotent commandId replay) must not be stamped.
          yield* markCompleted({
            id: task.id,
            completedAtIso: completed.updatedAt,
            nextRunAtIso: completed.nextRunAt,
            status: lastRunStatus,
            error: lastRunError,
            startedAtIso,
            countRun: deferral === null,
            disable: once.disable || watchMet,
          });
          if (
            !pending?.waitingForProvider ||
            !routeDeferral ||
            active.lastRunError !== lastRunError
          )
            yield* notifyChanged;
        }
        return completed;
      }).pipe(
        Effect.onError((cause) =>
          Effect.all([Ref.get(admitted), Ref.get(stuckFire)]).pipe(
            Effect.flatMap(([owned, fire]) =>
              owned
                ? Effect.logWarning("Scheduled task run stopped", { taskId: task.id, cause }).pipe(
                    Effect.andThen(
                      releaseStuckRun(
                        task,
                        dispatchFailureReason(cause),
                        trigger === "scheduled",
                        fire,
                      ),
                    ),
                  )
                : Effect.void,
            ),
          ),
        ),
        Effect.ensuring(
          Ref.update(activeRuns, (active) => {
            const next = new Set(active);
            next.delete(task.id);
            return next;
          }),
        ),
      );
    });

    // A fire reports what its run came to, not that it was posted (see
    // followDispatchedOccurrences). Settled occurrences are pruned hourly.
    const prunedAt = yield* Ref.make(Number.NEGATIVE_INFINITY);
    const followDispatchedRuns = Effect.gen(function* () {
      const nowMs = DateTime.toEpochMillis(yield* localNow);
      const prune = nowMs - (yield* Ref.get(prunedAt)) >= OCCURRENCE_PRUNE_EVERY_MS;
      if (prune) yield* Ref.set(prunedAt, nowMs);
      const changed = yield* followDispatchedOccurrences(nowMs, prune);
      if (changed) yield* notifyChanged;
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catch((cause) => Effect.logWarning("Could not follow scheduled task runs", { cause })),
    );

    // Finished one-shots (a one-time task or a stopAfterPass watch whose run
    // succeeded, see markFinishedOneShot) leave the list a week later. Never
    // while an update is held or gated: it compares these rows.
    const lastExpirySweepMs = yield* Ref.make(Number.NEGATIVE_INFINITY);
    const expireFinishedRoutines = (now: DateTime.DateTime) =>
      Effect.gen(function* () {
        // Checked before refuse, which records a refusal while held.
        if (yield* updateHold.isHeld) return;
        const gated = yield* updateHold.refuse("scheduled-task.expire").pipe(
          Effect.as(false),
          Effect.orElseSucceed(() => true),
        );
        if (gated) return;
        const nowMs = DateTime.toEpochMillis(now);
        const due = yield* Ref.modify(lastExpirySweepMs, (last) =>
          nowMs - last >= FINISHED_ROUTINE_SWEEP_EVERY_MS ? [true, nowMs] : [false, last],
        );
        if (!due) return;
        const cutoffIso = iso(DateTime.makeUnsafe(nowMs - FINISHED_ROUTINE_RETENTION_MS));
        const removed = yield* selectExpiredRoutineIds(cutoffIso).pipe(
          Effect.flatMap((ids) =>
            Effect.filter(ids, (id) => deleteExpiredRoutine(id, cutoffIso), { concurrency: 1 }),
          ),
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        if (removed.length === 0) return;
        yield* Effect.logInfo("Removed finished one-shot routines", { taskIds: removed });
        yield* notifyChanged;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not remove finished one-shot routines", { cause }),
        ),
      );

    const runDueTasks = Effect.fn("ScheduledTaskService.runDueTasks")(function* () {
      yield* followDispatchedRuns;
      const now = yield* localNow;
      yield* expireFinishedRoutines(now);
      const tasks = yield* listDueTasks(now).pipe(
        Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
      );
      const due = tasks.flatMap((task) =>
        task.nextRunAt === null ? [] : [{ task, dueAt: DateTime.makeUnsafe(task.nextRunAt) }],
      );
      const heldMsBetween = scheduler.heldMsBetween ?? (() => Effect.succeed(0));
      yield* Effect.forEach(
        due,
        ({ task, dueAt }) =>
          heldMsBetween(DateTime.toEpochMillis(dueAt), DateTime.toEpochMillis(now)).pipe(
            // A waiting occurrence is never missed: it fires late rather than not at all.
            Effect.flatMap((heldMs) =>
              isMissedFixedTimeRun(task.schedule, dueAt, now, heldMs)
                ? pendingOccurrence(task).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.orElseSucceed(() => null),
                    // A copy at rest was not off: runTask moves its run on with its own note.
                    Effect.flatMap((waiting) =>
                      waiting === null
                        ? coordinatorHold(task).pipe(
                            Effect.flatMap((hold) =>
                              hold?.kind === "rest"
                                ? runTask(task, "scheduled")
                                : skipMissedRun(task, now, hold !== null),
                            ),
                          )
                        : runTask(task, "scheduled"),
                    ),
                  )
                : runTask(task, "scheduled"),
            ),
            Effect.catch((cause) =>
              Effect.logWarning("Scheduled task run failed", { taskId: task.id, cause }),
            ),
          ),
        { concurrency: 1, discard: true },
      );
    });

    // Recover from a crash or hard shutdown mid-run: rows stuck in 'running' would otherwise be
    // skipped by the due-task filter forever. The dispatch may already have gone out before the
    // crash, so next_run_at must advance and run_count must count the attempt — otherwise the
    // first poll after every restart re-fires the interrupted task (same rationale as
    // releaseStuckRun). Schedules are JSON, so this is per-row Effect work, not one UPDATE.
    // While an update's install gate (or hold) is live it waits: the update helper compares
    // these rows with its snapshot, and a row stuck in 'running' cannot run or re-fire
    // meanwhile (the due filter and markRunning both skip it). Only the rows stuck when
    // this server started are recovered, each only if it still shows that same run, so a
    // run that starts after the gate opens is never taken for an interrupted one.
    const stuckAtStart = (yield* selectAllRows().pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not read interrupted schedule task runs", { cause }).pipe(
          Effect.as([]),
        ),
      ),
    )).filter((row) => row.last_run_status === "running");
    const recoverInterruptedRuns = Effect.gen(function* () {
      const stuck = stuckAtStart;
      if (stuck.length === 0) return;
      const now = yield* localNow;
      yield* Effect.forEach(
        stuck,
        (row) =>
          recoverInterruptedRow(row, now, DEFER_DEFAULT_MS).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        { concurrency: 1, discard: true },
      );
      yield* notifyChanged;
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not reset interrupted schedule task runs", { cause }),
      ),
    );
    if (yield* updateHold.isHeld) {
      yield* updateHold.awaitReleased.pipe(
        Effect.andThen(recoverInterruptedRuns),
        Effect.forkScoped,
      );
    } else {
      yield* recoverInterruptedRuns;
    }

    // A copy that takes over drops the note its routines showed while at rest.
    if (role !== undefined)
      yield* role.changes.pipe(
        Stream.runForEach((change) =>
          change.kind !== "took-over"
            ? Effect.void
            : clearRestingNotes(change.projectId).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Could not clear resting routine notes", { cause }),
                ),
              ),
        ),
        Effect.forkScoped,
      );

    // Set once the runner exists: a look for routines to settle, run before a due pass.
    const beforeDuePass: { look: Effect.Effect<void> } = { look: Effect.void };
    yield* scheduler.register(
      "scheduled-tasks",
      Effect.suspend(() => beforeDuePass.look).pipe(
        // The seat chosen as a personal assistant's runner takes its copies back first.
        Effect.andThen(Effect.suspend(() => runnerRef.current?.followRoutineOwner ?? Effect.void)),
        Effect.andThen(runDueTasks()),
      ),
    );

    const list: ScheduledTaskService["Service"]["list"] = () =>
      listRows().pipe(
        Effect.map((tasks) => ({ tasks })),
        Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
      );

    const subscribeList: ScheduledTaskService["Service"]["subscribeList"] = () =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Subscribe before taking the snapshot so a change landing between
          // the two is buffered by the subscription rather than dropped.
          const subscription = yield* PubSub.subscribe(changesPubSub);
          return Stream.concat(
            Stream.fromEffect(list()),
            Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list())),
          );
        }),
      );

    const checkBilling = (
      input: Pick<ScheduledTaskUpsertInput, "enabled" | "modelPinned" | "modelSelection">,
    ) =>
      Effect.gen(function* () {
        if (input.enabled && input.modelPinned && providerRegistry) {
          const pinnedProvider = (yield* providerRegistry.getProviders).find(
            (p) => p.instanceId === input.modelSelection.instanceId,
          );
          if (isPaidModelOn(pinnedProvider, input.modelSelection.model))
            return yield* taskError(
              "This model bills per use. Select a subscription or a local model for this routine.",
            );
        }
      });
    const upsert: ScheduledTaskService["Service"]["upsert"] = (input, options) =>
      Effect.gen(function* () {
        // A turned-off routine runs nothing, so one saved before the rules can
        // still be edited or switched off. Every enabled save is judged.
        const rules = yield* teamRulesForThread(projects, {
          projectId: ProjectId.make(input.projectId),
        });
        // A save that leaves `check` out keeps the one the task has.
        const savedCheck =
          input.check !== undefined || input.id === undefined || rules.status !== "active"
            ? input.check
            : (yield* loadTask(input.id).pipe(Effect.orElseSucceed(() => null)))?.check;
        // A hold refuses a new webhook too: the file could be hiding `false`.
        const heldWebhook =
          rules.status === "hold" && input.enabled && input.schedule.type === "webhook"
            ? teamRulesReachRefusal(rules, "webhooks")
            : null;
        const refused =
          rules.status !== "active" || !input.enabled
            ? heldWebhook
            : (teamRulesRoutineRefusal(rules, input.runtimeMode) ??
              (savedCheck === null || savedCheck === undefined
                ? null
                : teamRulesRoutineRefusal(rules, "full-access")) ??
              (input.schedule.type === "webhook"
                ? teamRulesReachRefusal(rules, "webhooks")
                : null) ??
              (input.modelPinned === true
                ? teamRulesSelectionRefusal(rules, {
                    driver:
                      serverSettings === undefined
                        ? input.modelSelection.instanceId
                        : teamRulesInstanceDriver(
                            yield* serverSettings.getSettings.pipe(
                              Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
                            ),
                            input.modelSelection.instanceId,
                          ),
                    model: input.modelSelection.model,
                  })
                : null));
        if (refused !== null) return yield* taskError(refused.message);
        const now = yield* localNow;
        const uuid =
          input.commandId === undefined
            ? yield* crypto.randomUUIDv4.pipe(
                Effect.mapError((cause) =>
                  taskError("Could not generate schedule task id.", { cause }),
                ),
              )
            : null;
        const id =
          input.id ??
          ScheduledTaskId.make(
            input.commandId ? `scheduled-task:${input.commandId}` : `scheduled-task:${uuid}`,
          );
        // Look up by the *resolved* id so idempotent creates (commandId replays)
        // keep their run history, and so real load failures propagate instead
        // of silently resetting an existing row.
        const existingTask = yield* findTask(id);
        yield* checkBilling({
          ...input,
          modelPinned: input.modelPinned ?? existingTask?.modelPinned,
        });
        // Keep the existing next_run_at when the schedule itself is untouched:
        // editing a title or prompt must not postpone (or resurrect) a due
        // run — only schedule/enabled changes restart the clock.
        const schedule: ScheduledTask["schedule"] =
          input.schedule.type === "webhook"
            ? {
                type: "webhook",
                signature:
                  input.schedule.signature == null
                    ? null
                    : {
                        header: input.schedule.signature.header.toLowerCase(),
                        encoding: input.schedule.signature.encoding,
                        prefix: input.schedule.signature.prefix,
                      },
                maxDeliveryAgeMinutes: input.schedule.maxDeliveryAgeMinutes ?? null,
                ...(input.schedule.github == null
                  ? {}
                  : { github: normalizeGithubGuard(input.schedule.github) }),
              }
            : input.schedule;
        const guardProblem = schedule.type === "webhook" ? githubGuardSaveProblem(schedule) : null;
        if (guardProblem !== null) return yield* taskError(guardProblem, { taskId: id });
        const webhook =
          input.schedule.type === "webhook"
            ? yield* Effect.gen(function* () {
                const existing = existingTask === null ? null : yield* findWebhookCredentials(id);
                // Saving a webhook task keeps its URL; only rotate changes it.
                const token = existing?.token ?? (yield* newWebhookToken);
                const signature =
                  input.schedule.type === "webhook" ? input.schedule.signature : null;
                // A secretRef is a value the user entered for an agent; this
                // save consumes it, so it cannot be used again. A replay of a
                // save that already used it keeps the secret that save stored.
                const replay = input.commandId !== undefined && existing?.secret != null;
                const fromRef =
                  signature?.secretRef === undefined
                    ? undefined
                    : yield* secretRequests
                        .consume({ ref: signature.secretRef, projectId: input.projectId })
                        .pipe(
                          Effect.catch((error) =>
                            replay
                              ? Effect.succeed(undefined)
                              : Effect.fail(taskError(error.message, { taskId: id })),
                          ),
                        );
                // A ref, when given, is the only source: a plain secret sent
                // alongside it must not replace what a replayed save stored.
                const provided = signature?.secretRef === undefined ? signature?.secret : fromRef;
                const secret = signature == null ? null : (provided ?? existing?.secret ?? null);
                const secretChanged =
                  signature == null || provided !== undefined || existing === null;
                if (signature != null && secret === null) {
                  return yield* taskError("A webhook signature check needs a signing secret.", {
                    taskId: id,
                  });
                }
                return { token, secret, secretChanged };
              })
            : { token: null, secret: null, secretChanged: true };
        const scheduleUnchanged =
          existingTask !== null &&
          existingTask.enabled === input.enabled &&
          isSameSchedule(existingTask.schedule, schedule);
        // A one-time task turned on or off, or moved, is armed anew.
        const onceGeneration =
          existingTask === null
            ? 0
            : (yield* readOnceGeneration(existingTask).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError((cause) =>
                  taskError("Could not load schedule task.", { taskId: id, cause }),
                ),
              )) + (schedule.type === "once" && !scheduleUnchanged ? 1 : 0);
        const saved: ScheduledTask = {
          id,
          title: input.title,
          prompt: input.prompt,
          enabled: input.enabled,
          schedule,
          projectId: input.projectId,
          // A form that leaves the thread out keeps an own thread bound.
          threadId:
            input.threadId === undefined && (input.ownThread ?? existingTask?.ownThread)
              ? (existingTask?.threadId ?? null)
              : (input.threadId ?? null),
          workspaceStrategy: input.workspaceStrategy,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode,
          createdBy: existingTask?.createdBy ?? input.createdBy ?? "user",
          creationSource: input.creationSource ?? "web",
          createdAt: existingTask?.createdAt ?? iso(now),
          updatedAt: iso(now),
          nextRunAt: scheduleUnchanged
            ? existingTask.nextRunAt
            : nextRunAt({ enabled: input.enabled, schedule }, now),
          lastRunAt: existingTask?.lastRunAt ?? null,
          lastRunStatus: existingTask?.lastRunStatus ?? "never",
          lastRunError: existingTask?.lastRunError ?? null,
          runCount: existingTask?.runCount ?? 0,
          // A save that leaves these out (a client form that predates them)
          // keeps what the task has; null clears a check.
          modelTrack: input.modelTrack ?? existingTask?.modelTrack,
          ...((input.modelPinned ?? existingTask?.modelPinned) === undefined
            ? {}
            : { modelPinned: (input.modelPinned ?? existingTask?.modelPinned)! }),
          ...((input.check === undefined ? existingTask?.check : input.check)
            ? { check: (input.check === undefined ? existingTask?.check : input.check)! }
            : {}),
          ...((input.brief === undefined ? existingTask?.brief : input.brief)
            ? { brief: (input.brief === undefined ? existingTask?.brief : input.brief)! }
            : {}),
          ...((input.ownThread ?? existingTask?.ownThread) ? { ownThread: true } : {}),
        };
        // Saved as it will run: a routine left without a thread, or pointed at
        // the coordinator, gets a thread of its own.
        const task = yield* ownThreadRoutine(saved);
        // Code may not raise the routine's existing thread to Full access (1550 AC-10).
        if (options?.appOwnSave !== true)
          yield* refuseOwnThreadRaise(task, options?.savedBy, threadManagement);
        // The saver goes in the same statement as the definition (1550 AC-10).
        yield* saveTask(
          task,
          input.requireExisting === true,
          webhook,
          onceGeneration,
          options?.grantedBy,
          options?.savedBy,
        );
        yield* notifyChanged;
        return { task: (yield* findTask(id)) ?? task };
      });

    const setEnabled: ScheduledTaskService["Service"]["setEnabled"] = (input) =>
      Effect.gen(function* () {
        const existing = yield* loadTask(input.id);
        if (existing.enabled === input.enabled) return { task: existing };
        yield* checkBilling({ ...existing, enabled: input.enabled });
        if (input.enabled) {
          const rules = yield* teamRulesForThread(projects, {
            projectId: ProjectId.make(existing.projectId),
          });
          const refused =
            teamRulesRoutineRefusal(rules, existing.runtimeMode) ??
            (existing.check === null || existing.check === undefined
              ? null
              : teamRulesRoutineRefusal(rules, "full-access")) ??
            (existing.schedule.type === "webhook"
              ? teamRulesReachRefusal(rules, "webhooks")
              : null);
          if (refused !== null) return yield* taskError(refused.message);
        }
        const now = yield* localNow;
        const next = nextRunAt({ enabled: input.enabled, schedule: existing.schedule }, now);
        // A one-time task is armed anew, so it fires under a new key.
        const rearm = existing.schedule.type === "once" ? 1 : 0;
        const armedPolicy = sql`CASE WHEN ${rearm} = 1
          THEN json_set(COALESCE(run_policy_json, '{}'), '$.onceGeneration',
            COALESCE(json_extract(run_policy_json, '$.onceGeneration'), 0) + 1)
          ELSE run_policy_json END`;
        // RETURNING so a task deleted between the load and this UPDATE is a
        // visible not-found error, not a false success.
        const updated = yield* sql<{ task_id: string }>`
          UPDATE scheduled_tasks
          SET enabled = ${input.enabled ? 1 : 0},
              next_run_at = ${next},
              -- Turned back on, a finished one-shot is no longer up for removal.
              -- Turned on or off by anyone, it is no longer paused by a project link (1472).
              run_policy_json = CASE WHEN ${input.enabled ? 1 : 0} = 1
                THEN json_remove(${armedPolicy}, '$.finishedAt', '$.linkPausedFor')
                ELSE json_remove(${armedPolicy}, '$.linkPausedFor') END,
              updated_at = ${iso(now)}
          WHERE task_id = ${input.id}
          RETURNING task_id
        `.pipe(
          Effect.mapError((cause) =>
            taskError("Could not update schedule task.", { taskId: input.id, cause }),
          ),
        );
        if (updated.length === 0) {
          return yield* taskError("Schedule task not found.", { taskId: input.id });
        }
        yield* notifyChanged;
        return {
          task: { ...existing, enabled: input.enabled, nextRunAt: next, updatedAt: iso(now) },
        };
      });

    const deleteTask: ScheduledTaskService["Service"]["delete"] = (input) =>
      deleteRow(input.id).pipe(
        Effect.andThen(webhooks.forget(input.id)),
        Effect.andThen(notifyChanged),
        Effect.as({ id: input.id }),
      );

    const runNow: ScheduledTaskService["Service"]["runNow"] = (
      input: ScheduledTaskRunNowInput,
      options,
    ) =>
      Effect.gen(function* () {
        const task = yield* loadTask(input.id).pipe(
          Effect.flatMap((loaded) =>
            ownThreadRoutine(loaded).pipe(
              Effect.flatMap(withLiveOwnThread),
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          ),
        );
        if (task.schedule.type === "webhook") {
          // There is no request to render the prompt from.
          return yield* taskError("Webhook tasks run when their URL receives a request.", {
            taskId: input.id,
          });
        }
        yield* assertTaskAdmission(task).pipe(
          withAideSetting,
          Effect.provideService(ProjectStore.ProjectStoreV2, projects),
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        // Refused here with its own reason, not wrapped as a failed run below.
        const hold = yield* coordinatorHold(task);
        if (hold !== null)
          return yield* taskError(hold.kind === "rest" ? hold.note : hold.reason, {
            taskId: task.id,
          });
        const context = yield* routingContextFor(task);
        const grant = yield* grantHold(
          task,
          context !== null && routineTrack(task, context.rule) !== null,
        );
        if (grant !== null && grant.kind !== "run") {
          if (grant.kind === "off") yield* notifyChanged;
          return yield* taskError(grant.note, { taskId: task.id });
        }
        // A manual click cannot silently release Stop or reserve a command
        // that cannot start. The dispatch checks again under the thread gate.
        if (task.threadId !== null) {
          const reason = yield* routineInFlight(
            task,
            task.threadId,
            false,
            DateTime.toEpochMillis(yield* localNow),
          ).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orElseSucceed(() => "Could not verify the routine thread's status."),
          );
          if (reason !== null) return yield* taskError(reason, { taskId: task.id });
        }
        // Code may not raise the routine's existing thread to Full access (1550 AC-10).
        yield* refuseOwnThreadRaise(task, options?.ranBy, threadManagement);
        // Before the receipt below: nothing is written while an update is in progress.
        yield* refuseWhileUpdating(task.id);
        if (input.commandId !== undefined) {
          const replay = yield* reserveRun(input.commandId, task, iso(yield* localNow)).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          if (replay !== null) return { task: replay };
        }
        const next = yield* runTask(
          task,
          "manual",
          undefined,
          input.commandId,
          options?.ranBy,
        ).pipe(
          Effect.mapError((cause) =>
            taskError("Could not run schedule task.", { taskId: input.id, cause }),
          ),
        );
        if (input.commandId !== undefined)
          yield* completeRun(input.commandId, task.id, next).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(
              (cause) =>
                new ScheduledTaskError({
                  message:
                    "Run dispatched but its receipt could not be saved. Check its thread before retrying.",
                  reason: "run_outcome_unknown",
                  taskId: input.id,
                  cause,
                }),
            ),
          );
        return { task: next };
      });

    const rotateWebhookToken: ScheduledTaskService["Service"]["rotateWebhookToken"] = (input) =>
      Effect.gen(function* () {
        const task = yield* loadTask(input.id);
        if (task.schedule.type !== "webhook") {
          return yield* taskError("Only webhook tasks have a URL token.", { taskId: input.id });
        }
        const webhooksRefused = teamRulesReachRefusal(yield* currentTeamRules, "webhooks");
        if (webhooksRefused !== null) return yield* taskError(webhooksRefused.message);
        const token = yield* newWebhookToken;
        const now = yield* localNow;
        // Matching created_at keeps a rotation from landing on a task deleted
        // and recreated under the same id since it was loaded.
        const updated = yield* sql<{ task_id: string }>`
          UPDATE scheduled_tasks
          SET webhook_token = ${token}, updated_at = ${iso(now)}
          WHERE task_id = ${input.id} AND created_at = ${task.createdAt}
          RETURNING task_id
        `.pipe(
          Effect.mapError((cause) =>
            taskError("Could not rotate webhook token.", { taskId: input.id, cause }),
          ),
        );
        if (updated.length === 0) {
          return yield* taskError("Schedule task was deleted or replaced.", { taskId: input.id });
        }
        yield* notifyChanged;
        return { task: yield* loadTask(input.id) };
      });

    const routineCopies = yield* makeRoutineCopies({
      generation: Ref.get(generation),
      listTasks: listRows().pipe(
        Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
      ),
      findTask,
      // A copy that rests for a runner is saved resting (see the runner's `saveReplica`).
      upsert: (input, options) =>
        runnerRef.current === null
          ? upsert(input, options)
          : runnerRef.current.saveReplica(input, (resting) => upsert(resting, options)),
      remove: (id) => deleteTask({ id }),
      // A routine this machine runs, moves or rests for its runner is never rewritten by a replica.
      heldByRunner: (id) =>
        runnerRef.current === null ? Effect.succeed(false) : runnerRef.current.heldFromReplica(id),
      restsAt: (to, handover) =>
        runnerRef.current?.restsAt(to, handover) ?? Effect.succeed(new Set<string>()),
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));

    const webhooks = yield* makeWebhookTrigger({
      getRows,
      runTask: (task, webhook) => runTask(task, "webhook", webhook),
    });

    const readGrant = (id: ScheduledTaskId) =>
      readRoutineGrant(id).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError((cause) =>
          taskError("Could not read the routine's work grant.", { taskId: id, cause }),
        ),
      );
    const environment = Option.getOrUndefined(
      yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment),
    );
    /**
     * Where each routine runs and where it is changed (1390 AC-45). Only the
     * public methods below go through it; replicas, Away and the runner's own
     * steps write through the internal ones.
     */
    const runner = yield* makeRoutineRunner({
      sql,
      legacyHold,
      projects,
      roleActive: makeRunnerRoleActive(role, projects),
      legacyOwner: makeRunnerLegacyOwner(projects),
      selfEnvironmentId:
        environment === undefined ? Effect.succeed(null) : environment.getEnvironmentId,
      threadHold,
      findTask,
      listTasks: listRows().pipe(
        Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
      ),
      upsert,
      setEnabled,
      remove: deleteTask,
      readGrant,
      notifyChanged,
      newId: crypto.randomUUIDv4.pipe(Effect.orDie),
    });
    runnerRef.current = runner;
    const pace = (yield* RoutineRunnerPace).everyMs;
    if (pace !== null) beforeDuePass.look = yield* runner.pacedLook(pace);

    /** The rows and what each is to its runner, in one read: a row never shows with another's hash. */
    const shown = () =>
      runner.records
        .atomically(list().pipe(Effect.flatMap(runner.decorate)))
        .pipe(
          Effect.mapError((cause) =>
            cause._tag === "SqlError"
              ? taskError("Could not list schedule tasks.", { cause })
              : cause,
          ),
        );
    return ScheduledTaskService.of({
      list: shown,
      // Each change is read again, whole: the rows it carried were read before their records.
      subscribeList: () => subscribeList().pipe(Stream.mapEffect(shown)),
      upsert: (input, options) => runner.guardUpsert(input, upsert(input, options), options),
      setEnabled: (input) => runner.guardSetEnabled(input, setEnabled(input)),
      delete: (input) => runner.guardDelete(input, deleteTask(input)),
      runNow,
      rotateWebhookToken,
      listWebhookDeliveries: webhooks.listWebhookDeliveries,
      getWebhookDelivery: webhooks.getWebhookDelivery,
      triggerWebhook: webhooks.triggerWebhook,
      recordTurnFailure,
      readGrant,
      routineCopies: () => Effect.succeed(routineCopies),
      runner: () => Effect.succeed(runner),
      findWithSaver: findTaskAndSaver,
      replaceUnchanged: makeReplaceUnchanged({
        runner,
        findWithSaver: findTaskAndSaver,
        findTask,
        readGrant,
        upsert,
        remove: deleteTask,
      }),
    });
  }),
).pipe(Layer.provide(ProjectAdmission.layer));

/** RoutineCopies, served by this service, for the project link and the lease loop. */
export const layerRoutineCopies = Layer.effect(
  RoutineCopies,
  Effect.gen(function* () {
    const copies = (yield* ScheduledTaskService).routineCopies;
    if (copies === undefined) return yield* Effect.die("This scheduler keeps no routine copies.");
    return yield* copies();
  }),
);
