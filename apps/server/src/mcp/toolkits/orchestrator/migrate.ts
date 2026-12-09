import {
  isPersonalAssistantProject,
  PERSONAL_ASSISTANT_PRIVATE_MESSAGE,
} from "@specweave-studio/shared/personalAssistant";
import {
  type EnvironmentId,
  type HandoffBatchRun,
  type HandoffModeError,
  type HandoffModeSnapshot,
  isProjectCoordinatorThreadId,
  ORCHESTRATOR_MCP_MIGRATE_MAX_THREADS,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  type OrchestratorMcpThreadMigrateInput,
  type OrchestratorMcpThreadMigrateResult,
  type OrchestratorMcpThreadMigrateThreadResult,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import * as HandoffMode from "../../../handoff/HandoffMode.ts";
import { effectiveHandoffMode } from "../../../handoff/handoffState.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { bulkStopTargets } from "../../OrchestratorMcpBulkThreads.ts";
import {
  assertTargetWithinLimits,
  type Caller,
  loadCaller,
  unavailable,
} from "../../threadAccess.ts";
import { mayReturnToOrigin } from "../../../fleet/workGrantPolicy.ts";
import { refuseNarrowWorkerThreadControl } from "../../../project/assistantAccess.ts";
import { assertThreadInGrant, assertThreadWritable, workGrantOf } from "../../workGrantAccess.ts";

type FailureCode = OrchestratorMcpFailure["code"];

const failure = (code: FailureCode, message: string) =>
  new OrchestratorMcpFailure({ code, message });

const HANDOFF_FAILURE_CODES: Partial<Record<HandoffModeError["code"], FailureCode>> = {
  not_found: "thread_not_found",
  invalid: "invalid_request",
  unreachable: "machine_unreachable",
  needs_grant: "machine_not_authorized",
  fenced: "thread_fenced",
};

/** The handoff service's own code and message, verbatim: never a substitute outcome. */
export const handoffFailure = (error: HandoffModeError) =>
  failure(
    HANDOFF_FAILURE_CODES[error.code] ?? "orchestration_error",
    `Handoff failed (${error.code}): ${error.message}`,
  );

export function migrateSummary(
  label: string,
  results: ReadonlyArray<Pick<OrchestratorMcpThreadMigrateThreadResult, "outcome">>,
): string {
  const counts = (["moved", "stayed", "skipped"] as const)
    .map((outcome) => [outcome, results.filter((row) => row.outcome === outcome).length] as const)
    .filter(([, count]) => count > 0)
    .map(([outcome, count]) => `${count} ${outcome}`);
  return counts.length === 0
    ? `${label}: no running handoff-mode threads to move.`
    : `${label}: ${counts.join(", ")}.`;
}

/** Only this project's coordinator, or a caller in full-access/default mode, moves its threads. */
export const assertMayMigrate = (context: Caller, caller: OrchestrationV2ThreadShell) =>
  Effect.gen(function* () {
    // Moving or continuing threads is thread control (1687 AC-05).
    yield* refuseNarrowWorkerThreadControl(caller);
    if (
      context.limits.runtimeMode === "full-access" &&
      context.limits.interactionMode === "default"
    ) {
      return;
    }
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects
      .getById(caller.projectId)
      .pipe(Effect.map(Option.getOrUndefined), Effect.mapError(unavailable));
    if (project !== undefined && isProjectCoordinatorThreadId(caller.id, project)) return;
    return yield* failure(
      "capability_denied",
      "Only this project's coordinator, or a thread in full-access mode, moves threads between machines.",
    );
  });

/** A thread of the caller's project on this machine, other than the caller, it may write. */
const loadTarget = (context: Caller, caller: OrchestrationV2ThreadShell, threadId: string) =>
  Effect.gen(function* () {
    const workers = yield* RemoteWorkers.RemoteWorkers;
    const resolved = yield* workers.resolveThread({ machine: undefined, threadId });
    if (resolved.target.kind === "remote") {
      return yield* failure(
        "invalid_request",
        `Thread ${resolved.threadId} runs on ${resolved.target.machine.label}; only threads running on this machine can be moved from here.`,
      );
    }
    const shell = yield* context.threads
      .getThreadShell(resolved.threadId)
      .pipe(Effect.mapError(unavailable));
    if (shell === null || shell.deletedAt !== null) {
      return yield* failure("thread_not_found", `Thread ${resolved.threadId} was not found.`);
    }
    if (shell.id === caller.id) {
      return yield* failure(
        "invalid_request",
        "A thread cannot move itself; the user moves the coordinator.",
      );
    }
    if (shell.projectId !== caller.projectId) {
      return yield* failure(
        "capability_denied",
        `Thread ${shell.id} belongs to another project; a coordinator moves only its own project's threads.`,
      );
    }
    const work = yield* workGrantOf(context);
    yield* assertThreadInGrant(work, shell);
    yield* assertThreadWritable(work, shell);
    return shell;
  });

const isHandoffModeThread = (snapshot: HandoffModeSnapshot, shell: OrchestrationV2ThreadShell) => {
  const record = snapshot.threads.find((thread) => thread.threadId === shell.id);
  if (record?.continuedOn != null) return false;
  return (
    (record?.effectiveMode ?? effectiveHandoffMode(snapshot, shell.projectId, "inherit")) === "on"
  );
};

const skipped = (
  shell: OrchestrationV2ThreadShell,
  detail: string,
): OrchestratorMcpThreadMigrateThreadResult => ({
  threadId: shell.id,
  title: shell.title,
  outcome: "skipped",
  detail,
  continuedThreadId: null,
  resumed: null,
});

/**
 * Omitted threadIds mean this project's running handoff-mode threads. The
 * service would take every project's, so the tool names them itself; a
 * thread outside the caller's modes or grant is reported as skipped.
 */
const selectProjectThreads = (
  context: Caller,
  caller: OrchestrationV2ThreadShell,
  handoff: HandoffMode.HandoffMode["Service"],
) =>
  Effect.gen(function* () {
    const snapshot = yield* handoff.snapshot.pipe(Effect.mapError(handoffFailure));
    const shells = yield* context.threads
      .listProjectThreads({ projectId: caller.projectId, includeSubagents: false })
      .pipe(Effect.mapError(unavailable));
    const work = yield* workGrantOf(context);
    const movable: Array<OrchestrationV2ThreadShell> = [];
    const refused: Array<OrchestratorMcpThreadMigrateThreadResult> = [];
    for (const { shell } of bulkStopTargets(shells, caller.id)) {
      if (!isHandoffModeThread(snapshot, shell)) continue;
      const admitted = yield* assertTargetWithinLimits(context.limits, shell).pipe(
        Effect.mapError(() => "This thread runs in broader modes than the caller."),
        Effect.andThen(
          Effect.all([assertThreadInGrant(work, shell), assertThreadWritable(work, shell)]).pipe(
            Effect.mapError((error) => error.message),
          ),
        ),
        Effect.result,
      );
      if (admitted._tag === "Success") movable.push(shell);
      else refused.push(skipped(shell, admitted.failure));
    }
    if (movable.length > ORCHESTRATOR_MCP_MIGRATE_MAX_THREADS) {
      return yield* failure(
        "invalid_request",
        `This project has ${movable.length} running handoff-mode threads; name at most ${ORCHESTRATOR_MCP_MIGRATE_MAX_THREADS} in threadIds.`,
      );
    }
    return { movable, refused } as const;
  });

/**
 * Each row of the batch, in the tool's words: a thread the destination took
 * moved; one still waiting for that machine's answer stays paused here and is
 * reported as stayed, with that said.
 *
 * One named thread reads the same way as many. A thread the destination or
 * this machine refuses is a "stayed" row with the reason, not a failed call:
 * the call fails only when the batch itself could not start. A thread that had
 * already moved there is "moved" again, with the same thread id on the destination.
 */
export function migrateResults(
  run: HandoffBatchRun,
): ReadonlyArray<OrchestratorMcpThreadMigrateThreadResult> {
  return run.rows
    .filter((row) => row.kind === "thread")
    .map((row): OrchestratorMcpThreadMigrateThreadResult => {
      const moved = row.state === "resumed" || row.state === "ready";
      const waiting = !moved && row.state !== "stayed" && row.state !== "failed";
      const detail = waiting
        ? `Waiting for ${run.destination.label} to confirm; the thread stays paused here until it answers.${
            row.detail === null ? "" : ` ${row.detail}`
          }`
        : row.detail;
      return {
        threadId: row.id as ThreadId,
        title: row.title,
        outcome: moved ? "moved" : "stayed",
        detail: detail === null ? null : detail.slice(0, 500),
        continuedThreadId: row.continuedThreadId,
        resumed: row.state === "resumed",
      };
    });
}

const moveMany = (
  handoff: HandoffMode.HandoffMode["Service"],
  destinationEnvironmentId: EnvironmentId,
  fallbackLabel: string,
  shells: ReadonlyArray<OrchestrationV2ThreadShell>,
  modelSelection?: OrchestratorMcpThreadMigrateInput["modelSelection"],
) =>
  shells.length === 0
    ? Effect.succeed({ label: fallbackLabel, results: [] })
    : handoff
        .handOffBatch({
          destinationEnvironmentId,
          start: "manual",
          threads: shells.map((shell) => ({
            threadId: shell.id,
            ...(modelSelection === undefined ? {} : { modelSelection }),
          })),
        })
        .pipe(
          Effect.mapError(handoffFailure),
          Effect.map((run) => ({ label: run.destination.label, results: migrateResults(run) })),
        );

/**
 * Moves threads of the caller's project to another machine through the hand
 * off batch (1390). Each thread keeps its owner; only its execution moves, and
 * no coordinator, routine or project memory moves with it.
 */
export const migrateThreads = (input: OrchestratorMcpThreadMigrateInput) =>
  Effect.gen(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    yield* McpInvocationContext.requireThreadScope(scope, "studio_thread_migrate");
    const context = yield* loadCaller();
    const caller = context.caller;
    if (caller === undefined) return yield* unavailable();
    yield* assertMayMigrate(context, caller);
    // A moved thread runs on the other machine as this machine's own work, past
    // the grant's path, hop limit and revocation, so only a legacy grant (the
    // owner's own machines, from before grants) may migrate anywhere. Other
    // work of the owner's own machine may move back to the machine that sent it,
    // through the grant the user gave this machine there.
    const work = yield* workGrantOf(context);
    const workers = yield* RemoteWorkers.RemoteWorkers;
    const outsideScope = () =>
      failure(
        "outside_grant_scope",
        `This machine does not let ${work!.coordinatorLabel}'s work move threads to other machines than ${work!.coordinatorLabel}. Ask this machine's coordinator to migrate them.`,
      );
    const destination = yield* workers
      .resolveMachine(input.machine)
      .pipe(
        Effect.mapError((error) =>
          work === undefined ||
          work.grant.legacy === true ||
          error.code === "machine_not_authorized"
            ? error
            : outsideScope(),
        ),
      );
    if (
      work !== undefined &&
      // A single-hop worker moves nothing to a further machine, whatever the grant.
      (work.grant.legacy !== true || work.origin?.singleHop === true) &&
      destination.kind === "remote" &&
      !mayReturnToOrigin({
        grant: work.grant,
        origin: work.origin,
        targetEnvironmentId: destination.machine.environmentId,
      })
    )
      return yield* outsideScope();
    // A personal assistant's threads never move, named or not; every thread
    // moved belongs to the caller's project.
    const project = yield* ProjectService.ProjectService.pipe(
      Effect.flatMap((projects) => projects.getById(caller.projectId)),
      Effect.map(Option.getOrUndefined),
      Effect.mapError(unavailable),
    );
    if (isPersonalAssistantProject(project))
      return yield* failure("capability_denied", PERSONAL_ASSISTANT_PRIVATE_MESSAGE);

    const threadIds = input.threadIds === undefined ? undefined : [...new Set(input.threadIds)];
    if (input.modelSelection !== undefined && threadIds?.length !== 1) {
      return yield* failure(
        "invalid_request",
        "modelSelection needs exactly one thread in threadIds.",
      );
    }
    const targets: Array<OrchestrationV2ThreadShell> = [];
    for (const threadId of threadIds ?? []) {
      targets.push(yield* loadTarget(context, caller, threadId));
    }

    if (destination.kind === "local") {
      return yield* failure(
        "invalid_request",
        "studio_thread_migrate moves threads to another machine; name one from studio_machine_list.",
      );
    }
    const { environmentId } = destination.machine;
    const handoff = yield* HandoffMode.HandoffMode;

    const selection =
      threadIds === undefined
        ? yield* selectProjectThreads(context, caller, handoff)
        : { movable: targets, refused: [] };
    // One thread or many, named or not: the same batch moves them.
    const run = yield* moveMany(
      handoff,
      environmentId,
      destination.machine.label,
      selection.movable,
      input.modelSelection,
    );
    const results = [...run.results, ...selection.refused];
    return {
      destination: { environmentId, label: run.label },
      reason: "manual",
      results,
      summary: migrateSummary(run.label, results),
    } satisfies OrchestratorMcpThreadMigrateResult;
  });
