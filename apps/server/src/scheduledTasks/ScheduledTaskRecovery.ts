import type {
  OrchestrationV2ThreadShell,
  Project,
  ServerProvider,
  RuntimeMode,
} from "@specweave-studio/contracts";
import { fallbackSelectionKey, normalizeModelKey } from "@specweave-studio/shared/providerFallback";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type { StudioWorkGrantAccounts } from "@specweave-studio/contracts/studioFleet";
import { exceededDispatchModeLimit } from "../orchestration-v2/DispatchModeLimit.ts";
import { effectiveGrant, WorkGrants } from "../fleet/WorkGrants.ts";
import { accountInGrant, projectInGrant } from "../fleet/workGrantPolicy.ts";
import { decodeRunPolicyJson } from "./ScheduledTaskStorage.ts";
import { readRoutineOutcomes, routineCooldowns } from "./ScheduledTaskRouting.ts";

export type RecoveryFilter = (provider: ServerProvider, model: string) => boolean;

/**
 * Recheck the saved routine and the thread's grant, including bound threads
 * that predate their routine. Missing evidence never authorizes a switch.
 * Match the actual start message, not a task id parsed out of a colon-rich key.
 */
export const routineRecoveryFilter = Effect.fn("routineRecoveryFilter")(
  function* (
    thread: Pick<OrchestrationV2ThreadShell, "id"> &
      Partial<Pick<OrchestrationV2ThreadShell, "lineage" | "runtimeMode">>,
    project: Pick<Project, "id" | "workspaceSettings">,
    messageId: string,
    nowMs: number,
    history: ReturnType<typeof readRoutineOutcomes> = readRoutineOutcomes(nowMs),
  ) {
    const connection = yield* Effect.serviceOption(SqlClient.SqlClient);
    if (Option.isNone(connection)) return null;
    const sql = connection.value;
    const [row] = yield* sql<{
      run_policy_json: string | null;
      instanceId: string;
      model: string;
      runtime_mode: RuntimeMode;
    }>`
    SELECT task.run_policy_json, task.runtime_mode, json_extract(task.model_selection_json,'$.instanceId') AS instanceId,
           json_extract(task.model_selection_json,'$.model') AS model
    FROM orchestration_v2_projection_messages m
    JOIN scheduled_tasks task ON task.task_id=json_extract(m.payload_json,'$.scheduledTaskId')
    WHERE m.thread_id=${thread.id} AND m.message_id=${messageId} AND task.project_id=${project.id}
      AND task.thread_id=m.thread_id AND task.created_at<=m.created_at
    LIMIT 1`;
    if (!row) return null;
    const policy = yield* decodeRunPolicyJson(row.run_policy_json);

    const grants = yield* WorkGrants;
    if (policy.grantedBy && !grants.enabled) return null;
    const origin = grants.enabled ? yield* grants.originOf(thread) : undefined;
    const accounts: StudioWorkGrantAccounts[] = [];
    const owners = new Set([
      policy.grantedBy?.coordinatorEnvironmentId,
      origin?.coordinatorEnvironmentId,
    ]);
    // Read existing policies only. Settling a new pairing here could turn a
    // missing grant into an authorization, or erase a narrower runtime cap.
    if (policy.grantedBy || origin) {
      const policies = yield* grants.policies;
      const managers = yield* grants.managers;
      for (const coordinator of owners) {
        if (!coordinator) continue;
        const record = policies.find((entry) => entry.coordinatorEnvironmentId === coordinator);
        if (!record) return null;
        const grant = effectiveGrant(record, managers, nowMs);
        const recorded =
          coordinator === policy.grantedBy?.coordinatorEnvironmentId ? policy.grantedBy : undefined;
        const cap = record.runtimeCap ?? recorded?.runtimeCap;
        if (
          grant.revoked ||
          !projectInGrant(grant.projects, grant.coordinatorEnvironmentId, project) ||
          (recorded && !grant.routines && !grant.legacy) ||
          (cap &&
            exceededDispatchModeLimit(
              { runtimeMode: cap, interactionMode: "default" },
              { runtimeMode: thread.runtimeMode ?? row.runtime_mode, interactionMode: "default" },
            ))
        )
          return null;
        accounts.push(grant.accounts);
      }
    }
    const outcomes = yield* history.pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const holds = routineCooldowns(outcomes, nowMs);
    const allows: RecoveryFilter = (provider, model) =>
      (!policy.modelPinned || (row.instanceId === provider.instanceId && row.model === model)) &&
      accounts.every((scope) => accountInGrant(scope, provider.instanceId)) &&
      !holds.has(
        fallbackSelectionKey({ instanceId: provider.instanceId, model: normalizeModelKey(model) }),
      );
    return allows;
  },
  Effect.catchCause(() => Effect.succeed(null)),
);
